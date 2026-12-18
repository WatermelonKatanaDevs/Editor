'use strict';

const punycode = require('punycode');
const path = require('path');

const url = module.exports = {};

const SLASHED_PROTOCOLS = new Set([
  'http:', 'https:', 'ftp:', 'gopher:', 'file:', 'ws:', 'wss:'
]);

function parseQuery(query) {
  const result = Object.create(null);
  const params = new URLSearchParams(query || '');

  for (const [key, value] of params) {
    if (Object.prototype.hasOwnProperty.call(result, key)) {
      if (!Array.isArray(result[key])) result[key] = [result[key]];
      result[key].push(value);
    } else {
      result[key] = value;
    }
  }

  return result;
}

function splitUrl(raw) {
  const hashIndex = raw.indexOf('#');
  const hash = hashIndex >= 0 ? raw.slice(hashIndex) : null;
  const withoutHash = hashIndex >= 0 ? raw.slice(0, hashIndex) : raw;
  const queryIndex = withoutHash.indexOf('?');

  return {
    hash,
    search: queryIndex >= 0 ? withoutHash.slice(queryIndex) : null,
    pathname: queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash
  };
}

function parseAuthority(authority, protocol) {
  let auth = null;
  let host = authority;
  const authIndex = authority.lastIndexOf('@');

  if (authIndex >= 0) {
    auth = authority.slice(0, authIndex);
    host = authority.slice(authIndex + 1);
    try {
      auth = decodeURIComponent(auth);
    } catch (_) {
      // Legacy URL parsing preserves malformed authentication text.
    }
  }

  let hostname = host;
  let port = null;

  try {
    const parsed = new URL(protocol + '//' + host + '/');
    hostname = parsed.hostname || null;
    port = parsed.port || null;
    host = parsed.host || null;
  } catch (_) {
    const ipv6Match = host.match(/^(\[[^\]]+\])(?::(\d+))?$/);
    const hostMatch = ipv6Match || host.match(/^([^:]*)(?::(\d+))?$/);

    if (hostMatch) {
      hostname = hostMatch[1] || null;
      port = hostMatch[2] || null;
    }
  }

  return { auth, host: host || null, hostname, port };
}

url.parse = function parse(urlString, parseQueryString = false, slashesDenoteHost = false) {
  const raw = String(urlString);
  const protocolMatch = raw.match(/^([a-z][a-z0-9+.-]*:)/i);
  const protocol = protocolMatch ? protocolMatch[1].toLowerCase() : null;
  const rest = protocol ? raw.slice(protocolMatch[0].length) : raw;
  const hasSlashes = rest.startsWith('//');
  const parseHost = hasSlashes && (!!protocol || !!slashesDenoteHost);
  const parts = splitUrl(raw);

  let auth = null;
  let host = null;
  let hostname = null;
  let port = null;
  let pathname = parts.pathname || null;
  let search = parts.search;
  let hash = parts.hash;
  let slashes = hasSlashes ? true : null;

  if (parseHost) {
    const authorityStart = (protocol ? protocolMatch[0].length : 0) + 2;
    const remainder = raw.slice(authorityStart);
    const authorityEnd = remainder.search(/[/?#]/);
    const authority = authorityEnd < 0 ? remainder : remainder.slice(0, authorityEnd);
    const authorityParts = parseAuthority(authority, protocol || 'http:');
    const pathAndQuery = authorityEnd < 0 ? '' : remainder.slice(authorityEnd);
    const authorityPartsOfUrl = splitUrl(pathAndQuery);

    auth = authorityParts.auth;
    host = authorityParts.host;
    hostname = authorityParts.hostname;
    port = authorityParts.port;
    pathname = authorityPartsOfUrl.pathname || null;
    search = authorityPartsOfUrl.search;
    hash = authorityPartsOfUrl.hash;
  } else {
    pathname = parts.pathname || null;
  }

  const queryString = search ? search.slice(1) : '';
  const query = parseQueryString ? parseQuery(queryString) : (search ? queryString : null);
  const pathnameValue = pathname || null;
  const pathValue = pathname ? pathname + (search || '') : (search || null);

  return {
    href: raw,
    protocol,
    slashes,
    auth,
    host,
    port,
    hostname,
    hash,
    search,
    query,
    pathname: pathnameValue,
    path: pathValue
  };
};

function stringifyQuery(query) {
  const params = new URLSearchParams();

  for (const key of Object.keys(query)) {
    const values = Array.isArray(query[key]) ? query[key] : [query[key]];
    for (const value of values) {
      if (value !== undefined) params.append(key, value === null ? '' : String(value));
    }
  }

  return params.toString();
}

url.format = function format(value) {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') {
    throw new TypeError('The URL object must be a string or an object.');
  }

  const protocol = value.protocol || '';
  let host = value.host || value.hostname || '';

  if (host && value.port && !String(host).endsWith(':' + value.port)) {
    host += ':' + value.port;
  }

  const auth = value.auth
    ? encodeURIComponent(value.auth).replace(/%3A/gi, ':') + '@'
    : '';
  let pathname = value.pathname || '';

  if (host && pathname && pathname.charAt(0) !== '/') pathname = '/' + pathname;

  let search = value.search || '';
  if (!search && value.query && typeof value.query === 'object') {
    const queryString = stringifyQuery(value.query);
    if (queryString) search = '?' + queryString;
  } else if (!search && typeof value.query === 'string' && value.query) {
    search = '?' + value.query.replace(/^\?/, '');
  }

  if (search && search.charAt(0) !== '?') search = '?' + search;
  const hash = value.hash ? (value.hash.charAt(0) === '#' ? value.hash : '#' + value.hash) : '';
  const slashes = value.slashes || (host && SLASHED_PROTOCOLS.has(protocol.toLowerCase()));

  return protocol + (slashes ? '//' : '') + auth + host + pathname + search + hash;
};

url.resolve = function resolve(from, to) {
  const source = String(from);
  const destination = String(to);

  if (!source) return destination;
  if (!destination) return source;

  try {
    const sourceHasProtocol = /^[a-z][a-z0-9+.-]*:/i.test(source);
    const base = sourceHasProtocol
      ? source
      : new URL(source, 'http://localhost/').href;
    const resolved = new URL(destination, base);

    if (sourceHasProtocol) return resolved.href;

    const result = resolved.pathname + resolved.search + resolved.hash;
    return source.startsWith('/') ? result : result.replace(/^\//, '');
  } catch (_) {
    return destination;
  }
};

url.URL = globalThis.URL;
url.URLSearchParams = globalThis.URLSearchParams;

url.domainToASCII = function domainToASCII(domain) {
  if (typeof URL.domainToASCII === 'function') return URL.domainToASCII(domain);
  return punycode.toASCII(domain);
};

url.domainToUnicode = function domainToUnicode(domain) {
  if (typeof URL.domainToUnicode === 'function') return URL.domainToUnicode(domain);
  return punycode.toUnicode(domain);
};

url.pathToFileURL = function pathToFileURL(filePath) {
  const absolutePath = path.resolve(String(filePath));
  const pathname = absolutePath.split(path.sep).map((segment, index) =>
    index === 0 ? segment : encodeURIComponent(segment)
  ).join('/');
  return new URL('file://' + (pathname.startsWith('/') ? '' : '/') + pathname);
};

url.fileURLToPath = function fileURLToPath(fileURL) {
  const parsed = fileURL instanceof URL ? fileURL : new URL(String(fileURL));

  if (parsed.protocol !== 'file:') {
    throw new TypeError('The URL must be a file URL.');
  }
  if (parsed.hostname && parsed.hostname !== 'localhost') {
    throw new TypeError('File URL host must be empty or "localhost".');
  }

  return decodeURIComponent(parsed.pathname);
};

'use strict';

module.exports = (function() {
        const module = { exports: {} };
        const exports = module.exports;

        exports.parse = function(urlString, parseQueryString, slashesDenoteHost) {
          try {
            // Use standard browser URL parser as underlying engine
            const base = 'http://localhost';
            const parsed = new URL(urlString, base);

            const queryObj = {};
            if (parseQueryString) {
              parsed.searchParams.forEach((val, key) => {
                if (queryObj[key]) {
                  if (Array.isArray(queryObj[key])) {
                    queryObj[key].push(val);
                  } else {
                    queryObj[key] = [queryObj[key], val];
                  }
                } else {
                  queryObj[key] = val;
                }
              });
            }

            return {
              href: urlString,
              protocol: urlString.includes('://') ? parsed.protocol : null,
              slashes: urlString.includes('://'),
              auth: parsed.username ? `${parsed.username}:${parsed.password}` : null,
              host: parsed.host,
              hostname: parsed.hostname,
              port: parsed.port || null,
              search: parsed.search || null,
              query: parseQueryString ? queryObj : (parsed.search ? parsed.search.slice(1) : null),
              pathname: parsed.pathname,
              path: parsed.pathname + parsed.search,
              hash: parsed.hash || null
            };
          } catch (e) {
            // Fallback for relative or partial paths
            const queryIdx = urlString.indexOf('?');
            const pathname = queryIdx !== -1 ? urlString.slice(0, queryIdx) : urlString;
            const search = queryIdx !== -1 ? urlString.slice(queryIdx) : null;

            return {
              href: urlString,
              pathname: pathname,
              search: search,
              path: urlString,
              query: parseQueryString && search ? parseSearchParams(search.slice(1)) : (search ? search.slice(1) : null)
            };
          }
        };

        function parseSearchParams(searchStr) {
          const obj = {};
          const params = new URLSearchParams(searchStr);
          params.forEach((val, key) => {
            obj[key] = val;
          });
          return obj;
        }

        exports.format = function(urlObj) {
          if (typeof urlObj === 'string') return urlObj;
          let out = urlObj.pathname || '';
          if (urlObj.search) {
            out += urlObj.search;
          } else if (urlObj.query && typeof urlObj.query === 'object') {
            const params = new URLSearchParams(urlObj.query).toString();
            if (params) out += '?' + params;
          }
          return out;
        };

        exports.resolve = function(from, to) {
          try {
            const base = new URL(from, 'http://localhost');
            const resolved = new URL(to, base);
            return resolved.pathname + resolved.search;
          } catch (e) {
            return to;
          }
        };

        exports.URL = globalThis.URL;
        exports.URLSearchParams = globalThis.URLSearchParams;

        return module.exports;
      })();

const punycode = require('punycode');
const path = require('path');
const url = module.exports;
url.domainToASCII = domain => punycode.toASCII(domain);
url.domainToUnicode = domain => punycode.toUnicode(domain);
url.pathToFileURL = filePath => new URL('file://' + encodeURI(path.resolve(filePath)));
url.fileURLToPath = fileURL => {
  const parsed = new URL(fileURL);
  if (parsed.protocol !== 'file:') throw new TypeError('The URL must be a file URL.');
  return decodeURIComponent(parsed.pathname);
};


// Legacy URL.parse and Node-style URL formatting live with the URL module.

(function improveLegacyUrlBehavior() {
        const parseQuery = query => {
          const result = Object.create(null);
          for (const pair of String(query || '').split('&')) {
            if (!pair) continue;
            const separator = pair.indexOf('=');
            const key = decodeURIComponent((separator < 0 ? pair : pair.slice(0, separator)).replace(/\+/g, ' '));
            const value = decodeURIComponent((separator < 0 ? '' : pair.slice(separator + 1)).replace(/\+/g, ' '));
            if (Object.prototype.hasOwnProperty.call(result, key)) {
              if (!Array.isArray(result[key])) result[key] = [result[key]];
              result[key].push(value);
            } else result[key] = value;
          }
          return result;
        };
        url.parse = function(urlString, parseQueryString = false, slashesDenoteHost = false) {
          const raw = String(urlString);
          const protocolMatch = raw.match(/^([a-z][a-z0-9+.-]*:)/i);
          const protocol = protocolMatch ? protocolMatch[1].toLowerCase() : null;
          const rest = protocol ? raw.slice(protocolMatch[0].length) : raw;
          const hasSlashes = rest.startsWith('//');
          const parseAuthority = hasSlashes && (!!protocol || !!slashesDenoteHost);
          if (!parseAuthority) {
            const hashIndex = raw.indexOf('#');
            const hash = hashIndex >= 0 ? raw.slice(hashIndex) : null;
            const withoutHash = hashIndex >= 0 ? raw.slice(0, hashIndex) : raw;
            const queryIndex = withoutHash.indexOf('?');
            const pathname = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
            const search = queryIndex >= 0 ? withoutHash.slice(queryIndex) : null;
            return {
              href: raw, protocol, slashes: hasSlashes ? true : null,
              auth: null, host: null, hostname: null, port: null,
              pathname: pathname || null, search,
              query: parseQueryString ? parseQuery(search ? search.slice(1) : '') : (search ? search.slice(1) : null),
              path: pathname ? pathname + (search || '') : (search || null),
              hash
            };
          }
          const parsed = new URL(raw, protocol ? undefined : 'http://localhost');
          const search = parsed.search || null;
          const auth = parsed.username ? decodeURIComponent(parsed.username) +
            (parsed.password ? ':' + decodeURIComponent(parsed.password) : '') : null;
          return {
            href: raw, protocol, slashes: true, auth,
            host: parsed.host || null, hostname: parsed.hostname || null,
            port: parsed.port || null, pathname: parsed.pathname || null,
            search,
            query: parseQueryString ? parseQuery(search ? search.slice(1) : '') : (search ? search.slice(1) : null),
            path: (parsed.pathname || '') + (search || ''),
            hash: parsed.hash || null
          };
        };
  url.resolve = function(from, to) {
    try { return new URL(to, from).href; }
    catch (_) { return String(to); }
  };
  url.format = function(value) {
    if (typeof value === 'string') return value;
    const protocol = value.protocol || '';
    let host = value.host || value.hostname || '';
    if (host && value.port && !String(host).endsWith(':' + value.port)) host += ':' + value.port;
    const auth = value.auth ? encodeURIComponent(value.auth).replace(/%3A/gi, ':') + '@' : '';
    const pathname = value.pathname || '';
    const search = value.search || (value.query && typeof value.query === 'object'
      ? '?' + new URLSearchParams(value.query).toString()
      : (typeof value.query === 'string' && value.query ? '?' + value.query : ''));
    const hash = value.hash || '';
    return protocol + (value.slashes || host ? '//' : '') + auth + host + pathname + search + hash;
  };
})();

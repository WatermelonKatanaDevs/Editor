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

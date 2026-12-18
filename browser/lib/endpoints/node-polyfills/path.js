'use strict';

module.exports = (function() {
        const module = { exports: {} };
        const exports = module.exports;

        function normalizePath(pathStr) {
          if (typeof pathStr !== 'string') {
            throw new TypeError('Path must be a string. Received ' + JSON.stringify(pathStr));
          }
          if (pathStr === '') return '.';

          const isAbsolute = pathStr.startsWith('/');
          const trailingSlash = pathStr.endsWith('/') && pathStr.length > 1;
          const parts = pathStr.split('/').filter(Boolean);
          const stack = [];

          for (const part of parts) {
            if (part === '.') continue;
            if (part === '..') {
              if (stack.length > 0 && stack[stack.length - 1] !== '..') {
                stack.pop();
              } else if (!isAbsolute) {
                stack.push('..');
              }
            } else {
              stack.push(part);
            }
          }

          let res = stack.join('/');
          if (isAbsolute) {
            res = '/' + res;
          }
          if (trailingSlash && !res.endsWith('/')) {
            res += '/';
          }
          return res === '' ? (isAbsolute ? '/' : '.') : res;
        }

        exports.normalize = normalizePath;

        exports.join = function(...args) {
          const combined = args.filter(Boolean).join('/');
          return normalizePath(combined);
        };

        exports.dirname = function(p) {
          if (typeof p !== 'string' || p.length === 0) return '.';
          const normalized = normalizePath(p);
          const lastIndex = normalized.lastIndexOf('/');
          if (lastIndex === -1) return '.';
          if (lastIndex === 0) return '/';
          return normalized.substring(0, lastIndex);
        };

        exports.extname = function(p) {
          if (typeof p !== 'string') return '';
          const base = exports.basename(p);
          const index = base.lastIndexOf('.');
          if (index <= 0) return '';
          return base.substring(index);
        };

        exports.basename = function(p, ext) {
          if (typeof p !== 'string') return '';
          const normalized = normalizePath(p);
          let base = normalized.substring(normalized.lastIndexOf('/') + 1);
          if (ext && typeof ext === 'string' && base.endsWith(ext)) {
            base = base.slice(0, -ext.length);
          }
          return base;
        };

        exports.resolve = function(...args) {
          let resolvedPath = '';
          let resolvedAbsolute = false;

          for (let i = args.length - 1; i >= 0 && !resolvedAbsolute; i--) {
            const path = args[i];
            if (typeof path !== 'string' || !path) continue;
            resolvedPath = path + (resolvedPath ? '/' + resolvedPath : '');
            resolvedAbsolute = path.startsWith('/');
          }

          resolvedPath = normalizePath(resolvedPath);
          if (resolvedAbsolute) {
            return resolvedPath.replace(/\/+$/, '') || '/';
          }
          return normalizePath('/' + resolvedPath).replace(/\/+$/, '') || '/';
        };

        exports.isAbsolute = function(p) {
          return typeof p === 'string' && p.startsWith('/');
        };

        exports.relative = function(from, to) {
          const resolvedFrom = exports.resolve(from);
          const resolvedTo = exports.resolve(to);
          
          const fromParts = resolvedFrom.split('/').filter(Boolean);
          const toParts = resolvedTo.split('/').filter(Boolean);

          let commonLength = 0;
          for (let i = 0; i < Math.min(fromParts.length, toParts.length); i++) {
            if (fromParts[i] === toParts[i]) {
              commonLength++;
            } else {
              break;
            }
          }

          let outputParts = [];
          for (let i = commonLength; i < fromParts.length; i++) {
            outputParts.push('..');
          }
          outputParts = outputParts.concat(toParts.slice(commonLength));
          return outputParts.join('/');
        };

        exports.parse = function(p) {
          const root = (p && p.startsWith('/')) ? '/' : '';
          const dir = exports.dirname(p);
          const base = exports.basename(p);
          const ext = exports.extname(p);
          const name = base.slice(0, base.length - ext.length);
          return { root, dir, base, ext, name };
        };

        exports.sep = '/';
        exports.delimiter = ':';

        return module.exports;
      })();

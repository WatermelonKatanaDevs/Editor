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

const path = module.exports;

      path.resolve = function(...parts) {
        let resolved = '';
        let absolute = false;
        for (let index = parts.length - 1; index >= 0 && !absolute; index--) {
          const part = String(parts[index] ?? '');
          if (!part) continue;
          resolved = part + (resolved ? '/' + resolved : '');
          absolute = part.startsWith('/');
        }
        if (!absolute) resolved = (globalThis.process?.cwd?.() || '/') + (resolved ? '/' + resolved : '');
        return path.normalize(resolved).replace(/\/+$/g, '') || '/';
      };
      path.toNamespacedPath = value => value;
      path.posix = path;

    // Match Node's POSIX path edge cases.
    (function finalizePathCompatibility() {
      const path = module.exports;

      path.basename = function(input, suffix) {
        if (typeof input !== 'string' || input.length === 0) return '';
        const normalized = path.normalize(input).replace(/\/+$/g, '');
        if (!normalized) return '';
        let base = normalized.slice(normalized.lastIndexOf('/') + 1);
        if (suffix && typeof suffix === 'string' && base.endsWith(suffix)) base = base.slice(0, -suffix.length);
        return base;
      };
      path.dirname = function(input) {
        if (typeof input !== 'string' || input.length === 0) return '.';
        const normalized = path.normalize(input).replace(/\/+$/g, '');
        if (!normalized) return '/';
        const index = normalized.lastIndexOf('/');
        if (index < 0) return '.';
        if (index === 0) return '/';
        return normalized.slice(0, index);
      };
      path.extname = function(input) {
        const base = path.basename(input);
        if (!base || base === '.' || base === '..') return '';
        const index = base.lastIndexOf('.');
        return index <= 0 ? '' : base.slice(index);
      };
      path.parse = function(input) {
        const value = String(input || '');
        const root = value.startsWith('/') ? '/' : '';
        const base = path.basename(value);
        const ext = path.extname(base);
        const name = ext ? base.slice(0, -ext.length) : base;
        let dir = path.dirname(value);
        if (dir === '.') dir = '';
        return { root, dir, base, ext, name };
      };
      path.format = function(value = {}) {
        const dir = value.dir || value.root || '';
        const base = value.base || ((value.name || '') + (value.ext || ''));
        if (!dir) return base;
        if (!base) return dir;
        return dir === value.root ? dir + base : dir + path.sep + base;
      };
      path.toNamespacedPath = value => value;
      path.posix = path;


    })();
    // Restore a distinct win32 path implementation after the POSIX finalizer.
    (function completeWin32Path() {
      const path = module.exports;
      const win32 = {};
      win32.sep = '\\';
      win32.delimiter = ';';

      function normalizeSeparators(value) {
        if (typeof value !== 'string') throw new TypeError('Path must be a string.');
        return value.replace(/\//g, '\\');
      }
      function parseRoot(value) {
        const input = normalizeSeparators(value);
        const unc = input.match(/^(\\\\[^\\]+\\[^\\]+)(?:\\|$)/);
        if (unc) return { root: unc[1] + '\\', device: unc[1], absolute: true };
        const drive = input.match(/^([A-Za-z]:)(\\*)/);
        if (drive) return { root: drive[1] + (drive[2] ? '\\' : ''), device: drive[1], absolute: !!drive[2] };
        if (input.startsWith('\\')) return { root: '\\', device: '', absolute: true };
        return { root: '', device: '', absolute: false };
      }
      function normalize(value) {
        const input = normalizeSeparators(value);
        if (!input) return '.';
        const trailingSeparator = input.endsWith('\\');
        const parsed = parseRoot(input);
        let rest = parsed.device && input.startsWith(parsed.device)
          ? input.slice(parsed.device.length)
          : input;
        if (parsed.root && rest.startsWith('\\')) rest = rest.replace(/^\\+/, '');
        const stack = [];
        for (const part of rest.split(/\\+/)) {
          if (!part || part === '.') continue;
          if (part === '..') {
            if (stack.length && stack[stack.length - 1] !== '..') stack.pop();
            else if (!parsed.absolute) stack.push('..');
          } else stack.push(part);
        }
        let result = (parsed.root || '') + stack.join('\\');
        if (!result) result = parsed.absolute ? (parsed.root || '\\') : '.';
        if (trailingSeparator && result !== '.' && !result.endsWith('\\')) result += '\\';
        return result;
      }
      function resolve(...parts) {
        let resolvedDevice = '';
        let resolvedTail = '';
        let absolute = false;
        const cwd = normalizeSeparators(globalThis.process?.cwd?.() || 'C:\\');
        const inputs = parts.length ? parts : ['.'];
        for (let index = inputs.length - 1; index >= -1 && !absolute; index--) {
          const part = index >= 0 ? inputs[index] : cwd;
          if (typeof part !== 'string') throw new TypeError('Path must be a string.');
          if (!part) continue;
          const value = normalizeSeparators(part);
          const root = parseRoot(value);
          if (root.device) {
            if (resolvedDevice && root.device.toLowerCase() !== resolvedDevice.toLowerCase()) continue;
            if (!resolvedDevice) resolvedDevice = root.device;
          }
          const tail = root.device ? value.slice(root.device.length) : value;
          if (!resolvedTail) resolvedTail = tail;
          else resolvedTail = tail.replace(/\\+$/, '') + '\\' + resolvedTail.replace(/^\\+/, '');
          absolute = root.absolute;
        }
        if (!absolute) {
          if (resolvedDevice) {
            const cwdRoot = parseRoot(cwd);
            if (cwdRoot.device && cwdRoot.device.toLowerCase() === resolvedDevice.toLowerCase()) {
              const cwdTail = cwd.slice(cwdRoot.device.length);
              resolvedTail = cwdTail.replace(/\\+$/, '') + '\\' + resolvedTail.replace(/^\\+/, '');
            } else {
              resolvedTail = '\\' + resolvedTail.replace(/^\\+/, '');
            }
          } else {
            resolvedTail = cwd.replace(/\\+$/, '') + '\\' + resolvedTail.replace(/^\\+/, '');
          }
          absolute = true;
        } else if (!resolvedDevice) {
          resolvedDevice = parseRoot(cwd).device;
        }
        const combined = resolvedDevice + (resolvedTail.startsWith('\\') ? '' : '\\') + resolvedTail;
        return normalize(combined).replace(/\\+$/, '') || (resolvedDevice ? resolvedDevice + '\\' : '\\');
      }
      function basename(value, suffix) {
        const input = normalizeSeparators(value).replace(/\\+$/, '');
        const root = parseRoot(input);
        if (!input || input === root.root) return '';
        if (root.device && input.toLowerCase() === root.device.toLowerCase() && root.device.startsWith('\\\\')) return '';
        let result = input.slice(input.lastIndexOf('\\') + 1);
        if (root.device && !root.absolute && result.toLowerCase().startsWith(root.device.toLowerCase())) {
          result = result.slice(root.device.length);
        }
        if (suffix && result.endsWith(suffix)) result = result.slice(0, -suffix.length);
        return result;
      }
      function dirname(value) {
        const raw = normalizeSeparators(value);
        const root = parseRoot(raw);
        const input = raw.replace(/\\+$/, '');
        if (!input) return root.root || '.';
        if (root.device && raw.toLowerCase() === root.device.toLowerCase()) return root.device;
        if (root.device && raw.toLowerCase() === (root.device + '\\').toLowerCase()) return root.root;
        const index = input.lastIndexOf('\\');
        if (index < 0) return root.device ? root.device : '.';
        if (index === 0) return '\\';
        if (root.device && root.absolute && index <= root.device.length) return root.root;
        if (root.device && !root.absolute && index < root.device.length) return root.device;
        const parent = input.slice(0, index);
        if (root.device && root.device.startsWith('\\\\') && parent.toLowerCase() === root.device.toLowerCase()) return root.root;
        return parent || root.root || '.';
      }
      function extname(value) {
        const base = basename(value);
        if (!base || base === '.' || base === '..') return '';
        const index = base.lastIndexOf('.');
        return index <= 0 ? '' : base.slice(index);
      }

      win32.normalize = normalize;
      win32.isAbsolute = value => parseRoot(normalizeSeparators(value)).absolute;
      win32.join = (...parts) => normalize(parts.filter(part => part !== '').join('\\'));
      win32.resolve = resolve;
      win32.basename = basename;
      win32.dirname = dirname;
      win32.extname = extname;
      win32.relative = function(from, to) {
        const left = resolve(from);
        const right = resolve(to);
        const leftRoot = parseRoot(left);
        const rightRoot = parseRoot(right);
        if (leftRoot.device.toLowerCase() !== rightRoot.device.toLowerCase()) return right;
        const leftParts = left.slice(leftRoot.root.length).split('\\').filter(Boolean);
        const rightParts = right.slice(rightRoot.root.length).split('\\').filter(Boolean);
        let common = 0;
        while (common < leftParts.length && common < rightParts.length &&
          leftParts[common].toLowerCase() === rightParts[common].toLowerCase()) common++;
        return [...Array(leftParts.length - common).fill('..'), ...rightParts.slice(common)].join('\\');
      };
      win32.parse = function(value) {
        const input = normalizeSeparators(value);
        const rootInfo = parseRoot(input);
        const uncRootOnly = rootInfo.device.startsWith('\\\\') && input.toLowerCase() === rootInfo.device.toLowerCase();
        const root = uncRootOnly ? rootInfo.device : rootInfo.root;
        const dir = dirname(input);
        const base = uncRootOnly ? '' : basename(input);
        const ext = extname(base);
        return {
          root,
          dir,
          base,
          ext,
          name: ext ? base.slice(0, -ext.length) : base
        };
      };
      win32.format = function(value = {}) {
        const dir = value.dir || value.root || '';
        const base = value.base || ((value.name || '') + (value.ext || ''));
        if (!dir) return base;
        if (!base) return dir;
        return dir === value.root ? dir + base : dir.replace(/[\\/]$/, '') + '\\' + base;
      };
      win32.toNamespacedPath = function(value) {
        if (typeof value !== 'string' || !value) return value;
        const absolute = resolve(value);
        if (absolute.startsWith('\\\\')) return '\\\\?\\UNC\\' + absolute.slice(2);
        if (/^[A-Za-z]:\\/.test(absolute)) return '\\\\?\\' + absolute;
        return value;
      };

      path.win32 = win32;

    })();

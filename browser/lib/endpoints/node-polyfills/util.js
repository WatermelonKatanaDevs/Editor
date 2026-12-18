'use strict';

module.exports = (function() {
        const module = { exports: {} };
        const exports = module.exports;

        exports.TextDecoder = globalThis.TextDecoder;
        exports.TextEncoder = globalThis.TextEncoder;

        exports.inherits = function(ctor, superCtor) {
          if (ctor === undefined || ctor === null)
            throw new TypeError('The constructor to "inherits" must not be null or undefined');
          if (superCtor === undefined || superCtor === null)
            throw new TypeError('The constructor to "superCtor" must not be null or undefined');
          if (superCtor.prototype === undefined)
            throw new TypeError('The "superCtor" to "inherits" must have a prototype property');

          ctor.super_ = superCtor;
          Object.setPrototypeOf(ctor.prototype, superCtor.prototype);
        };

        exports.inspect = function(obj, options) {
          try {
            return JSON.stringify(obj, null, 2);
          } catch (e) {
            return String(obj);
          }
        };

        exports.format = function(f, ...args) {
          let i = 0;
          if (typeof f !== 'string') {
            let objects = [f, ...args];
            return objects.map(o => exports.inspect(o)).join(' ');
          }
          return f.replace(/%[sdjifoO%]/g, (match) => {
            if (match === '%%') return '%';
            if (i >= args.length) return match;
            switch (match) {
              case '%s': return String(args[i++]);
              case '%d':
              case '%i': return Number(args[i++]);
              case '%f': return parseFloat(args[i++]);
              case '%j':
              case '%o':
              case '%O':
                try {
                  return JSON.stringify(args[i++]);
                } catch (_) {
                  return String(args[i-1]);
                }
              default:
                return match;
            }
          });
        };

        exports.isArray = Array.isArray;
        exports.isBoolean = (arg) => typeof arg === 'boolean';
        exports.isNull = (arg) => arg === null;
        exports.isNullOrUndefined = (arg) => arg == null;
        exports.isNumber = (arg) => typeof arg === 'number';
        exports.isString = (arg) => typeof arg === 'string';
        exports.isSymbol = (arg) => typeof arg === 'symbol';
        exports.isUndefined = (arg) => arg === undefined;
        exports.isObject = (arg) => arg !== null && typeof arg === 'object';
        exports.isFunction = (arg) => typeof arg === 'function';

        return module.exports;
      })();

const util = module.exports;
util.promisify = function(original) {
  if (typeof original !== 'function') {
    throw new TypeError('The "original" argument must be of type Function.');
  }
  const customPromisified = original[util.promisify.custom];
  if (customPromisified) return customPromisified;
  return function(...args) {
    return new Promise((resolve, reject) => {
      original.call(this, ...args, (error, result) => {
        if (error) reject(error);
        else resolve(result);
      });
    });
  };
};
util.promisify.custom = Symbol.for('nodejs.util.promisify.custom');
util.deprecate = function(original) {
  if (typeof original !== 'function') throw new TypeError('The "fn" argument must be of type function.');
  return function(...args) { return original.apply(this, args); };
};

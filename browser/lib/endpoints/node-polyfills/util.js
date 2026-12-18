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


// Complete the Node utility API on its module export, rather than the runtime bootstrap.
const NATIVE_PROMISE = Promise;
const TYPED_ARRAY_TAG_GETTER = Object.getOwnPropertyDescriptor(
  Object.getPrototypeOf(Uint8Array.prototype),
  Symbol.toStringTag
)?.get;
const BUFFER_CLASS = require('buffer').Buffer;
const isNativePromise = value => value instanceof NATIVE_PROMISE;
const isTypedArrayOfType = (value, typeName) => {
  if (!ArrayBuffer.isView(value) || typeof TYPED_ARRAY_TAG_GETTER !== 'function') return false;
  const actualType = TYPED_ARRAY_TAG_GETTER.call(value);
  return typeName === undefined ? actualType !== undefined : actualType === typeName;
};

(function completeUtilityModule() {
  const util = module.exports;
      util.parseArgs ||= function parseArgs(config = {}) {
        if (config === null || typeof config !== 'object') {
          throw new TypeError('The "config" argument must be of type object.');
        }
      
        const args = config.args === undefined ? (globalThis.process?.argv || []).slice(2) : config.args;
        const options = config.options === undefined ? {} : config.options;
        const strict = config.strict === undefined ? true : config.strict;
        const allowPositionals = config.allowPositionals === undefined ? !strict : config.allowPositionals;
        const includeTokens = config.tokens === undefined ? false : config.tokens;
      
        const invalidType = (name, expected, received) => {
          const error = new TypeError(`The "${name}" argument must be ${expected}. Received ${typeof received}.`);
          error.code = 'ERR_INVALID_ARG_TYPE';
          throw error;
        };
        const parseError = (code, message) => {
          const error = new TypeError(message);
          error.code = code;
          return error;
        };
      
        if (!Array.isArray(args)) invalidType('args', 'an instance of Array', args);
        if (!options || typeof options !== 'object' || Array.isArray(options)) invalidType('options', 'of type object', options);
        if (typeof strict !== 'boolean') invalidType('strict', 'of type boolean', strict);
        if (typeof allowPositionals !== 'boolean') invalidType('allowPositionals', 'of type boolean', allowPositionals);
        if (typeof includeTokens !== 'boolean') invalidType('tokens', 'of type boolean', includeTokens);
      
        const definitions = Object.create(null);
        const shortOptions = new Map();
        for (const [name, definition] of Object.entries(options)) {
          if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
            invalidType(`options.${name}`, 'of type object', definition);
          }
          if (definition.type !== 'boolean' && definition.type !== 'string') {
            const error = new TypeError(`The "options.${name}.type" property must be ('string|boolean'). Received ${String(definition.type)}.`);
            error.code = 'ERR_INVALID_ARG_TYPE';
            throw error;
          }
          if (definition.multiple !== undefined && typeof definition.multiple !== 'boolean') {
            invalidType(`options.${name}.multiple`, 'of type boolean', definition.multiple);
          }
          if (definition.short !== undefined) {
            if (typeof definition.short !== 'string') invalidType(`options.${name}.short`, 'of type string', definition.short);
            if (definition.short.length !== 1) {
              const error = new TypeError(`The property 'options.${name}.short' must be a single character. Received '${definition.short}'.`);
              error.code = 'ERR_INVALID_ARG_VALUE';
              throw error;
            }
            if (!shortOptions.has(definition.short)) shortOptions.set(definition.short, name);
          }
          if (Object.prototype.hasOwnProperty.call(definition, 'default')) {
            const defaultValue = definition.default;
            if (definition.multiple) {
              if (!Array.isArray(defaultValue)) invalidType(`options.${name}.default`, 'an instance of Array', defaultValue);
              if (defaultValue.some(value => typeof value !== definition.type)) invalidType(`options.${name}.default`, `an array of ${definition.type}`, defaultValue);
            } else if (typeof defaultValue !== definition.type) {
              invalidType(`options.${name}.default`, `of type ${definition.type}`, defaultValue);
            }
          }
          definitions[name] = definition;
        }
      
        const values = Object.create(null);
        const seenOptions = new Set();
        const positionals = [];
        const tokens = [];
        for (const [name, definition] of Object.entries(definitions)) {
          if (Object.prototype.hasOwnProperty.call(definition, 'default')) {
            values[name] = Array.isArray(definition.default) ? [...definition.default] : definition.default;
          }
        }
      
        const optionLabel = (name, rawName, definition, includeValue = false) => {
          let label = rawName;
          if (includeValue && definition?.short) label = `-${definition.short}, --${name}`;
          return `Option '${label}${includeValue ? ' <value>' : ''}'`;
        };
        const unknownOption = rawName => parseError(
          'ERR_PARSE_ARGS_UNKNOWN_OPTION',
          `Unknown option '${rawName}'${allowPositionals ? `. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- "${rawName}"` : ''}`
        );
        const setValue = (name, definition, value) => {
          if (!seenOptions.has(name)) {
            seenOptions.add(name);
            if (definition?.multiple) values[name] = [];
          }
          if (definition?.multiple) {
            if (!Array.isArray(values[name])) values[name] = [];
            values[name].push(value);
          } else {
            values[name] = value;
          }
        };
        const addPositional = (value, index) => {
          if (!allowPositionals) {
            throw parseError('ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL', `Unexpected argument '${value}'. This command does not take positional arguments`);
          }
          positionals.push(value);
          if (includeTokens) tokens.push({ kind: 'positional', index, value });
        };
        const parseOption = (name, rawName, index, inlineValue, optionValue) => {
          const definition = definitions[name];
          if (!definition && strict) throw unknownOption(rawName);
      
          const type = definition?.type || (inlineValue ? 'string' : 'boolean');
          let value;
          if (type === 'boolean') {
            if (inlineValue) {
              throw parseError('ERR_PARSE_ARGS_INVALID_OPTION_VALUE', `${optionLabel(name, rawName, definition)} does not take an argument`);
            }
            value = true;
          } else if (inlineValue) {
            value = optionValue;
          } else {
            const next = args[index + 1];
            if (typeof next !== 'string') {
              if (!strict) {
                value = true;
                setValue(name, definition, value);
                if (includeTokens) tokens.push({ kind: 'option', name, rawName, index });
                return { value, consumed: false };
              }
              throw parseError('ERR_PARSE_ARGS_INVALID_OPTION_VALUE', `${optionLabel(name, rawName, definition, true)} argument missing`);
            }
            if (strict && next !== '-' && next.startsWith('-')) {
              const label = rawName.length === 2 && rawName[0] === '-' ? rawName : `--${name}`;
              throw parseError('ERR_PARSE_ARGS_INVALID_OPTION_VALUE', `Option '${label}' argument is ambiguous.`);
            }
            value = next;
            setValue(name, definition, value);
            if (includeTokens) tokens.push({ kind: 'option', name, rawName, index, value, inlineValue: false });
            return { value, consumed: true };
          }
      
          setValue(name, definition, value);
          if (includeTokens) {
            const token = { kind: 'option', name, rawName, index };
            if (type === 'string' && inlineValue) {
              token.value = value;
              token.inlineValue = true;
            } else if (type === 'string') {
              token.value = value;
              token.inlineValue = false;
            }
            tokens.push(token);
          }
          return { value, consumed: false };
        };
      
        for (let index = 0; index < args.length; index++) {
          const arg = args[index];
          if (typeof arg !== 'string') invalidType(`args[${index}]`, 'of type string', arg);
      
          if (arg === '--') {
            if (includeTokens) tokens.push({ kind: 'option-terminator', index });
            for (let rest = index + 1; rest < args.length; rest++) addPositional(args[rest], rest);
            break;
          }
      
          if (arg.startsWith('--') && arg.length > 2) {
            const equals = arg.indexOf('=');
            const rawName = equals === -1 ? arg : arg.slice(0, equals);
            let name = rawName.slice(2);
            const inlineValue = equals !== -1;
            const optionValue = inlineValue ? arg.slice(equals + 1) : undefined;
            const result = parseOption(name, rawName, index, inlineValue, optionValue);
            if (result.consumed) index++;
            continue;
          }
      
          if (arg.startsWith('-') && arg !== '-') {
            const group = arg.slice(1);
            for (let offset = 0; offset < group.length; offset++) {
              const rawName = '-' + group[offset];
              const name = shortOptions.get(group[offset]) || group[offset];
              const definition = definitions[name];
              const remainder = group.slice(offset + 1);
              const inlineValue = !!definition && definition.type === 'string' && remainder.length > 0;
              const result = parseOption(name, rawName, index, inlineValue, inlineValue ? remainder : undefined);
              if (result.consumed) index++;
              if (definition?.type === 'string') break;
            }
            continue;
          }
      
          addPositional(arg, index);
        }
      
        return includeTokens ? { values, positionals, tokens } : { values, positionals };
      }

      util.callbackify = util.callbackify || function(fn) {
        return function(...args) {
          const callback = args.pop();
          if (typeof callback !== 'function') throw new TypeError('The last argument must be a callback.');
          let result;
          try { result = fn.apply(this, args); } catch (error) { queueMicrotask(() => callback(error)); return; }
          Promise.resolve(result).then(value => callback(null, value), reason => {
            const error = reason || new Error('Promise was rejected with a falsy value.');
            if (error !== reason) error.reason = reason;
            callback(error);
          });
        };
      };
      util.promisify = util.promisify || function(fn) {
        return function(...args) {
          return new Promise((resolve, reject) => fn.call(this, ...args, (error, value) => error ? reject(error) : resolve(value)));
        };
      };
      util.promisify.custom ||= Symbol.for('nodejs.util.promisify.custom');
      util.deprecate ||= fn => function(...args) { return fn.apply(this, args); };
      util.debuglog ||= () => () => {};
      util.types = util.types || {
        isDate: value => Object.prototype.toString.call(value) === '[object Date]',
        isRegExp: value => Object.prototype.toString.call(value) === '[object RegExp]',
        isNativeError: value => value instanceof Error,
        isPromise: isNativePromise,
        isArrayBuffer: value => value instanceof ArrayBuffer,
        isArrayBufferView: value => ArrayBuffer.isView(value),
        isTypedArray: value => isTypedArrayOfType(value),
        isUint8Array: value => isTypedArrayOfType(value, 'Uint8Array'),
        isMap: value => value instanceof Map,
        isSet: value => value instanceof Set
      };

      util.inspect = function(value, options = {}) {
        const seen = new WeakSet();
        const depthLimit = Number.isFinite(options.depth) ? options.depth : 4;
        const quote = input => JSON.stringify(input);
        function format(input, depth) {
          if (typeof input === 'string') return quote(input);
          if (typeof input === 'bigint') return input.toString() + 'n';
          if (typeof input === 'function') return '[Function' + (input.name ? ': ' + input.name : '') + ']';
          if (typeof input === 'symbol') return input.toString();
          if (input === undefined) return 'undefined';
          if (input === null || typeof input !== 'object') return String(input);
          if (seen.has(input)) return '[Circular]';
          if (depth > depthLimit) return Array.isArray(input) ? '[Array]' : '[Object]';
          seen.add(input);
          if (input instanceof Error) return input.name + ': ' + input.message;
          if (input instanceof Date) return input.toISOString();
          if (input instanceof RegExp) return input.toString();
          if (BUFFER_CLASS.isBuffer(input)) return '<Buffer ' + input.toString('hex').replace(/(..)/g, '$1 ').trim() + '>';
          if (input instanceof Map) return 'Map(' + input.size + ') { ' + Array.from(input, ([key, item]) => format(key, depth + 1) + ' => ' + format(item, depth + 1)).join(', ') + ' }';
          if (input instanceof Set) return 'Set(' + input.size + ') { ' + Array.from(input, item => format(item, depth + 1)).join(', ') + ' }';
          const entries = Reflect.ownKeys(input).filter(key => Object.prototype.propertyIsEnumerable.call(input, key)).map(key => {
            const label = typeof key === 'symbol' ? '[' + key.toString() + ']' : (/^[A-Za-z_$][\w$]*$/.test(key) ? key : quote(key));
            return label + ': ' + format(input[key], depth + 1);
          });
          return Array.isArray(input) ? '[ ' + entries.join(', ') + ' ]' : '{ ' + entries.join(', ') + ' }';
        }
        return format(value, 0);
      };


      util.formatWithOptions = function(options, ...args) {
        if (!args.length) return '';
        const inspectValue = value => util.inspect(value, options || {});
        if (typeof args[0] !== 'string') return args.map(inspectValue).join(' ');
        let index = 1;
        const format = args[0].replace(/%[sdifjoOc%]/g, token => {
          if (token === '%%') return '%';
          if (index >= args.length) return token;
          const value = args[index++];
          switch (token) {
            case '%s': return typeof value === 'string' ? value : String(value);
            case '%d': return Number(value).toString();
            case '%i': return String(parseInt(value, 10));
            case '%f': return String(parseFloat(value));
            case '%j':
              try { return JSON.stringify(value); }
              catch (_) { return '[Circular]'; }
            case '%o':
            case '%O': return inspectValue(value);
            case '%c': return '';
            default: return token;
          }
        });
        return [format, ...args.slice(index).map(inspectValue)].join(' ');
      };
      util.format = (...args) => util.formatWithOptions({}, ...args);
      util.stripVTControlCharacters = value =>
        String(value).replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '').replace(/\x1B\][^\x07]*(?:\x07|\x1B\\)/g, '');
      util.toUSVString = value => {
        const input = String(value);
        if (typeof input.toWellFormed === 'function') return input.toWellFormed();
        return input.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
      };
      util.isDeepStrictEqual = function(left, right) {
        const compared = new Map();
        function equal(a, b) {
          if (Object.is(a, b)) return true;
          if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
          if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
          if (compared.get(a) === b) return true;
          compared.set(a, b);
          if (a instanceof Date) return a.getTime() === b.getTime();
          if (a instanceof RegExp) return a.source === b.source && a.flags === b.flags;
          if (a instanceof ArrayBuffer) return equal(new Uint8Array(a), new Uint8Array(b));
          if (ArrayBuffer.isView(a)) {
            if (a.byteLength !== b.byteLength) return false;
            const aa = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
            const bb = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
            return aa.every((value, index) => value === bb[index]);
          }
          if (a instanceof Map) {
            if (!(b instanceof Map) || a.size !== b.size) return false;
            for (const [key, value] of a) {
              let matched = false;
              for (const [otherKey, otherValue] of b) {
                if (equal(key, otherKey) && equal(value, otherValue)) { matched = true; break; }
              }
              if (!matched) return false;
            }
            return true;
          }
          if (a instanceof Set) {
            if (!(b instanceof Set) || a.size !== b.size) return false;
            for (const value of a) {
              let matched = false;
              for (const otherValue of b) if (equal(value, otherValue)) { matched = true; break; }
              if (!matched) return false;
            }
            return true;
          }
          if (a instanceof Error) {
            if (!(b instanceof Error) || a.name !== b.name || a.message !== b.message) return false;
          }
          const keysA = Reflect.ownKeys(a);
          const keysB = Reflect.ownKeys(b);
          return keysA.length === keysB.length &&
            keysA.every(key => keysB.includes(key) && equal(a[key], b[key]));
        }
        return equal(left, right);
      };

      util.types ||= {};
      Object.assign(util.types, {
        isArgumentsObject: value => Object.prototype.toString.call(value) === '[object Arguments]',
        isArrayBuffer: value => value instanceof ArrayBuffer,
        isArrayBufferView: value => ArrayBuffer.isView(value),
        isAnyArrayBuffer: value => value instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer),
        isSharedArrayBuffer: value => typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer,
        isBigInt64Array: value => value instanceof BigInt64Array,
        isBigIntObject: value => {
          if (value === null || typeof value !== 'object' || typeof BigInt !== 'function') return false;
          try { BigInt.prototype.valueOf.call(value); return true; }
          catch (_) { return false; }
        },
        isBigUint64Array: value => value instanceof BigUint64Array,
        isBooleanObject: value => value instanceof Boolean,
        isBoxedPrimitive: value => value instanceof Boolean || value instanceof Number || value instanceof String || (typeof BigInt === 'function' && Object.prototype.toString.call(value) === '[object BigInt]') || Object.prototype.toString.call(value) === '[object Symbol]',
        isDataView: value => value instanceof DataView,
        isFloat32Array: value => value instanceof Float32Array,
        isFloat64Array: value => value instanceof Float64Array,
        isInt8Array: value => value instanceof Int8Array,
        isInt16Array: value => value instanceof Int16Array,
        isInt32Array: value => value instanceof Int32Array,
        isMapIterator: value => Object.prototype.toString.call(value) === '[object Map Iterator]',
        isSetIterator: value => Object.prototype.toString.call(value) === '[object Set Iterator]',
        isNumberObject: value => value instanceof Number,
        isStringObject: value => value instanceof String,
        isSymbolObject: value => Object.prototype.toString.call(value) === '[object Symbol]',
        isWeakMap: value => value instanceof WeakMap,
        isWeakSet: value => value instanceof WeakSet,
        isMap: value => value instanceof Map,
        isSet: value => value instanceof Set,
        isDate: value => value instanceof Date,
        isRegExp: value => value instanceof RegExp,
        isNativeError: value => value instanceof Error,
        isPromise: isNativePromise,
        isTypedArray: value => isTypedArrayOfType(value),
        isUint8Array: value => isTypedArrayOfType(value, 'Uint8Array'),
        isUint8ClampedArray: value => isTypedArrayOfType(value, 'Uint8ClampedArray'),
        isUint16Array: value => isTypedArrayOfType(value, 'Uint16Array'),
        isUint32Array: value => isTypedArrayOfType(value, 'Uint32Array'),
        isGeneratorFunction: value => {
          if (typeof value !== 'function') return false;
          try {
            return /^(?:async\s+)?(?:function\s*\*|\*)/.test(Function.prototype.toString.call(value));
          } catch (_) {
            return false;
          }
        },
        isAsyncFunction: value => typeof value === 'function' && Object.prototype.toString.call(value) === '[object AsyncFunction]',
        isProxy: () => false
      });



  util.promisify.custom ||= Symbol.for('nodejs.util.promisify.custom');
  util.promisify = function(original) {
    if (typeof original !== 'function') {
      throw new TypeError('The "original" argument must be a function.');
    }
    if (original[util.promisify.custom]) return original[util.promisify.custom];
    return function(...args) {
      return new Promise((resolve, reject) => {
        original.call(this, ...args, (error, ...values) => {
          if (error) reject(error);
          else resolve(values[0]);
        });
      });
    };
  };

})();

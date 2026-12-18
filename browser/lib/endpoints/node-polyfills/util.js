'use strict';

const runtimeBridge = require('editor:runtime-bridge');
const NATIVE_PROMISE = Promise;
const BUFFER_CLASS = require('buffer').Buffer;
const INSPECT_CUSTOM = Symbol.for('nodejs.util.inspect.custom');
const PROMISIFY_CUSTOM = Symbol.for('nodejs.util.promisify.custom');

const TYPED_ARRAY_TAG_GETTER = Object.getOwnPropertyDescriptor(
  Object.getPrototypeOf(Uint8Array.prototype),
  Symbol.toStringTag
)?.get;

const util = module.exports;

function bindPromiseHandler(callback, domain = runtimeBridge.domainContext.active) {
  if (!domain) return callback;

  if (typeof runtimeBridge.domainContext.bindPromiseHandler === 'function') {
    return runtimeBridge.domainContext.bindPromiseHandler(domain, callback);
  }

  return function(...args) {
    return runtimeBridge.domainContext.runInScope(domain, callback, this, args);
  };
}

function invalidType(name, expected, received) {
  const error = new TypeError(
    `The "${name}" argument must be ${expected}. Received ${typeof received}.`
  );
  error.code = 'ERR_INVALID_ARG_TYPE';
  throw error;
}

function createParseError(code, message) {
  const error = new TypeError(message);
  error.code = code;
  return error;
}

function isNativePromise(value) {
  return value instanceof NATIVE_PROMISE;
}

function isTypedArrayOfType(value, typeName) {
  if (!ArrayBuffer.isView(value) || typeof TYPED_ARRAY_TAG_GETTER !== 'function') {
    return false;
  }

  const actualType = TYPED_ARRAY_TAG_GETTER.call(value);
  return typeName === undefined ? actualType !== undefined : actualType === typeName;
}

function formatInspectValue(input, options, seen, depth) {
  const depthLimit = Number.isFinite(options.depth) ? options.depth : 4;
  const quote = value => JSON.stringify(value);

  if (typeof input === 'string') return quote(input);
  if (typeof input === 'bigint') return input.toString() + 'n';
  if (typeof input === 'function') {
    return '[Function' + (input.name ? ': ' + input.name : '') + ']';
  }
  if (typeof input === 'symbol') return input.toString();
  if (input === undefined) return 'undefined';
  if (input === null || typeof input !== 'object') return String(input);

  if (seen.has(input)) return '[Circular]';
  if (depth > depthLimit) return Array.isArray(input) ? '[Array]' : '[Object]';

  seen.add(input);

  try {
    const customInspect = options.customInspect !== false && input[INSPECT_CUSTOM];
    if (typeof customInspect === 'function') {
      try {
        const customValue = customInspect.call(
          input,
          depthLimit - depth,
          options,
          util.inspect
        );

        if (typeof customValue === 'string') return customValue;
        if (customValue !== undefined && customValue !== input) {
          return formatInspectValue(customValue, options, seen, depth);
        }
      } catch (error) {
        return '[Inspection threw (' + error + ')]';
      }
    }

    if (input instanceof Error) return input.name + ': ' + input.message;
    if (input instanceof Date) return input.toISOString();
    if (input instanceof RegExp) return input.toString();

    if (BUFFER_CLASS.isBuffer(input)) {
      return '<Buffer ' + input.toString('hex').replace(/(..)/g, '$1 ').trim() + '>';
    }

    if (input instanceof Map) {
      return 'Map(' + input.size + ') { ' +
        Array.from(input, ([key, value]) =>
          formatInspectValue(key, options, seen, depth + 1) + ' => ' +
          formatInspectValue(value, options, seen, depth + 1)
        ).join(', ') + ' }';
    }

    if (input instanceof Set) {
      return 'Set(' + input.size + ') { ' +
        Array.from(input, value =>
          formatInspectValue(value, options, seen, depth + 1)
        ).join(', ') + ' }';
    }

    const entries = Reflect.ownKeys(input)
      .filter(key => Object.prototype.propertyIsEnumerable.call(input, key))
      .map(key => {
        const label = typeof key === 'symbol'
          ? '[' + key.toString() + ']'
          : (/^[A-Za-z_$][\w$]*$/.test(key) ? key : quote(key));

        return label + ': ' + formatInspectValue(input[key], options, seen, depth + 1);
      });

    return Array.isArray(input)
      ? '[ ' + entries.join(', ') + ' ]'
      : '{ ' + entries.join(', ') + ' }';
  } finally {
    seen.delete(input);
  }
}

function inspect(value, options = {}) {
  const inspectOptions = { ...inspect.defaultOptions, ...(options || {}) };
  return formatInspectValue(value, inspectOptions, new WeakSet(), 0);
}

function formatWithOptions(options, ...args) {
  if (!args.length) return '';

  const inspectValue = value => inspect(value, options || {});
  if (typeof args[0] !== 'string') {
    return args.map(inspectValue).join(' ');
  }

  let index = 1;
  const formatted = args[0].replace(/%[sdifjoOc%]/g, token => {
    if (token === '%%') return '%';
    if (index >= args.length) return token;

    const value = args[index++];
    switch (token) {
      case '%s':
        return typeof value === 'string' ? value : String(value);
      case '%d':
        return Number(value).toString();
      case '%i':
        return String(parseInt(value, 10));
      case '%f':
        return String(parseFloat(value));
      case '%j':
        try {
          return JSON.stringify(value);
        } catch (_) {
          return '[Circular]';
        }
      case '%o':
      case '%O':
        return inspectValue(value);
      case '%c':
        return '';
      default:
        return token;
    }
  });

  return [formatted, ...args.slice(index).map(inspectValue)].join(' ');
}

function deepStrictEqual(left, right) {
  const compared = new Map();

  function equal(a, b) {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
    if (compared.get(a) === b) return true;

    compared.set(a, b);

    if (a instanceof Date) return a.getTime() === b.getTime();
    if (a instanceof RegExp) return a.source === b.source && a.flags === b.flags;

    if (a instanceof ArrayBuffer) {
      return equal(new Uint8Array(a), new Uint8Array(b));
    }

    if (ArrayBuffer.isView(a)) {
      if (a.byteLength !== b.byteLength) return false;

      const bytesA = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
      const bytesB = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
      return bytesA.every((value, index) => value === bytesB[index]);
    }

    if (a instanceof Map) {
      if (!(b instanceof Map) || a.size !== b.size) return false;

      for (const [key, value] of a) {
        let matched = false;

        for (const [otherKey, otherValue] of b) {
          if (equal(key, otherKey) && equal(value, otherValue)) {
            matched = true;
            break;
          }
        }

        if (!matched) return false;
      }

      return true;
    }

    if (a instanceof Set) {
      if (!(b instanceof Set) || a.size !== b.size) return false;

      for (const value of a) {
        let matched = false;

        for (const otherValue of b) {
          if (equal(value, otherValue)) {
            matched = true;
            break;
          }
        }

        if (!matched) return false;
      }

      return true;
    }

    if (a instanceof Error) {
      if (!(b instanceof Error) || a.name !== b.name || a.message !== b.message) {
        return false;
      }
    }

    const keysA = Reflect.ownKeys(a);
    const keysB = Reflect.ownKeys(b);

    return keysA.length === keysB.length &&
      keysA.every(key => keysB.includes(key) && equal(a[key], b[key]));
  }

  return equal(left, right);
}

function parseArgs(config = {}) {
  if (config === null || typeof config !== 'object') {
    throw new TypeError('The "config" argument must be of type object.');
  }

  const args = config.args === undefined
    ? (globalThis.process?.argv || []).slice(2)
    : config.args;
  const options = config.options === undefined ? {} : config.options;
  const strict = config.strict === undefined ? true : config.strict;
  const allowPositionals = config.allowPositionals === undefined
    ? !strict
    : config.allowPositionals;
  const includeTokens = config.tokens === undefined ? false : config.tokens;

  if (!Array.isArray(args)) invalidType('args', 'an instance of Array', args);
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    invalidType('options', 'of type object', options);
  }
  if (typeof strict !== 'boolean') invalidType('strict', 'of type boolean', strict);
  if (typeof allowPositionals !== 'boolean') {
    invalidType('allowPositionals', 'of type boolean', allowPositionals);
  }
  if (typeof includeTokens !== 'boolean') {
    invalidType('tokens', 'of type boolean', includeTokens);
  }

  const definitions = Object.create(null);
  const shortOptions = new Map();

  for (const [name, definition] of Object.entries(options)) {
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
      invalidType(`options.${name}`, 'of type object', definition);
    }

    if (definition.type !== 'boolean' && definition.type !== 'string') {
      const error = new TypeError(
        `The "options.${name}.type" property must be ('string|boolean'). Received ${String(definition.type)}.`
      );
      error.code = 'ERR_INVALID_ARG_TYPE';
      throw error;
    }

    if (definition.multiple !== undefined && typeof definition.multiple !== 'boolean') {
      invalidType(`options.${name}.multiple`, 'of type boolean', definition.multiple);
    }

    if (definition.short !== undefined) {
      if (typeof definition.short !== 'string') {
        invalidType(`options.${name}.short`, 'of type string', definition.short);
      }

      if (definition.short.length !== 1) {
        const error = new TypeError(
          `The property 'options.${name}.short' must be a single character. Received '${definition.short}'.`
        );
        error.code = 'ERR_INVALID_ARG_VALUE';
        throw error;
      }

      if (!shortOptions.has(definition.short)) {
        shortOptions.set(definition.short, name);
      }
    }

    if (Object.prototype.hasOwnProperty.call(definition, 'default')) {
      const defaultValue = definition.default;

      if (definition.multiple) {
        if (!Array.isArray(defaultValue)) {
          invalidType(`options.${name}.default`, 'an instance of Array', defaultValue);
        }
        if (defaultValue.some(value => typeof value !== definition.type)) {
          invalidType(`options.${name}.default`, `an array of ${definition.type}`, defaultValue);
        }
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
      values[name] = Array.isArray(definition.default)
        ? [...definition.default]
        : definition.default;
    }
  }

  function optionLabel(name, rawName, definition, includeValue = false) {
    let label = rawName;
    if (includeValue && definition?.short) {
      label = `-${definition.short}, --${name}`;
    }
    return `Option '${label}${includeValue ? ' <value>' : ''}'`;
  }

  function unknownOption(rawName) {
    return createParseError(
      'ERR_PARSE_ARGS_UNKNOWN_OPTION',
      `Unknown option '${rawName}'${allowPositionals
        ? `. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- "${rawName}"`
        : ''}`
    );
  }

  function setValue(name, definition, value) {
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
  }

  function addPositional(value, index) {
    if (!allowPositionals) {
      throw createParseError(
        'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL',
        `Unexpected argument '${value}'. This command does not take positional arguments`
      );
    }

    positionals.push(value);
    if (includeTokens) tokens.push({ kind: 'positional', index, value });
  }

  function parseOption(name, rawName, index, inlineValue, optionValue) {
    const definition = definitions[name];
    if (!definition && strict) throw unknownOption(rawName);

    const type = definition?.type || (inlineValue ? 'string' : 'boolean');
    let value;

    if (type === 'boolean') {
      if (inlineValue) {
        throw createParseError(
          'ERR_PARSE_ARGS_INVALID_OPTION_VALUE',
          `${optionLabel(name, rawName, definition)} does not take an argument`
        );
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

          if (includeTokens) {
            tokens.push({ kind: 'option', name, rawName, index });
          }

          return { value, consumed: false };
        }

        throw createParseError(
          'ERR_PARSE_ARGS_INVALID_OPTION_VALUE',
          `${optionLabel(name, rawName, definition, true)} argument missing`
        );
      }

      if (strict && next !== '-' && next.startsWith('-')) {
        const label = rawName.length === 2 && rawName[0] === '-'
          ? rawName
          : `--${name}`;

        throw createParseError(
          'ERR_PARSE_ARGS_INVALID_OPTION_VALUE',
          `Option '${label}' argument is ambiguous.`
        );
      }

      value = next;
      setValue(name, definition, value);

      if (includeTokens) {
        tokens.push({
          kind: 'option',
          name,
          rawName,
          index,
          value,
          inlineValue: false
        });
      }

      return { value, consumed: true };
    }

    setValue(name, definition, value);

    if (includeTokens) {
      const token = { kind: 'option', name, rawName, index };

      if (type === 'string') {
        token.value = value;
        token.inlineValue = !!inlineValue;
      }

      tokens.push(token);
    }

    return { value, consumed: false };
  }

  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (typeof arg !== 'string') {
      invalidType(`args[${index}]`, 'of type string', arg);
    }

    if (arg === '--') {
      if (includeTokens) tokens.push({ kind: 'option-terminator', index });
      for (let rest = index + 1; rest < args.length; rest++) {
        addPositional(args[rest], rest);
      }
      break;
    }

    if (arg.startsWith('--') && arg.length > 2) {
      const equals = arg.indexOf('=');
      const rawName = equals === -1 ? arg : arg.slice(0, equals);
      const name = rawName.slice(2);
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
        const inlineValue = !!definition &&
          definition.type === 'string' &&
          remainder.length > 0;
        const result = parseOption(
          name,
          rawName,
          index,
          inlineValue,
          inlineValue ? remainder : undefined
        );

        if (result.consumed) index++;
        if (definition?.type === 'string') break;
      }

      continue;
    }

    addPositional(arg, index);
  }

  return includeTokens
    ? { values, positionals, tokens }
    : { values, positionals };
}

function callbackify(original) {
  if (typeof original !== 'function') {
    throw new TypeError('The "original" argument must be of type Function.');
  }

  return function(...args) {
    const callback = args.pop();
    if (typeof callback !== 'function') {
      throw new TypeError('The last argument must be a callback.');
    }

    let result;
    try {
      result = original.apply(this, args);
    } catch (error) {
      queueMicrotask(() => callback(error));
      return;
    }

    const callbackDomain = runtimeBridge.domainContext.active;
    const boundCallback = bindPromiseHandler(callback, callbackDomain);

    Promise.resolve(result).then(
      value => boundCallback(null, value),
      reason => {
        const error = reason || new Error('Promise was rejected with a falsy value.');
        if (error !== reason) error.reason = reason;
        boundCallback(error);
      }
    );
  };
}

function promisify(original) {
  if (typeof original !== 'function') {
    throw new TypeError('The "original" argument must be a function.');
  }

  const customPromisified = original[PROMISIFY_CUSTOM];
  if (customPromisified) return customPromisified;

  return function(...args) {
    return new Promise((resolve, reject) => {
      original.call(this, ...args, (error, ...values) => {
        if (error) reject(error);
        else resolve(values[0]);
      });
    });
  };
}

function deprecate(original) {
  if (typeof original !== 'function') {
    throw new TypeError('The "fn" argument must be of type function.');
  }

  return function(...args) {
    return original.apply(this, args);
  };
}

function debuglog() {
  return function() {};
}

function createUtilTypes() {
  return {
    isArgumentsObject: value => Object.prototype.toString.call(value) === '[object Arguments]',
    isArrayBuffer: value => value instanceof ArrayBuffer,
    isArrayBufferView: value => ArrayBuffer.isView(value),
    isAnyArrayBuffer: value =>
      value instanceof ArrayBuffer ||
      (typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer),
    isSharedArrayBuffer: value =>
      typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer,
    isBigInt64Array: value => isTypedArrayOfType(value, 'BigInt64Array'),
    isBigIntObject: value => {
      if (value === null || typeof value !== 'object' || typeof BigInt !== 'function') {
        return false;
      }
      try {
        BigInt.prototype.valueOf.call(value);
        return true;
      } catch (_) {
        return false;
      }
    },
    isBigUint64Array: value => isTypedArrayOfType(value, 'BigUint64Array'),
    isBooleanObject: value => value instanceof Boolean,
    isBoxedPrimitive: value =>
      value instanceof Boolean ||
      value instanceof Number ||
      value instanceof String ||
      (typeof BigInt === 'function' &&
        Object.prototype.toString.call(value) === '[object BigInt]') ||
      Object.prototype.toString.call(value) === '[object Symbol]',
    isDataView: value => value instanceof DataView,
    isFloat32Array: value => isTypedArrayOfType(value, 'Float32Array'),
    isFloat64Array: value => isTypedArrayOfType(value, 'Float64Array'),
    isInt8Array: value => isTypedArrayOfType(value, 'Int8Array'),
    isInt16Array: value => isTypedArrayOfType(value, 'Int16Array'),
    isInt32Array: value => isTypedArrayOfType(value, 'Int32Array'),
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
        return /^(?:async\s+)?(?:function\s*\*|\*)/.test(
          Function.prototype.toString.call(value)
        );
      } catch (_) {
        return false;
      }
    },
    isAsyncFunction: value =>
      typeof value === 'function' &&
      Object.prototype.toString.call(value) === '[object AsyncFunction]',
    isProxy: () => false
  };
}

util.TextDecoder = globalThis.TextDecoder;
util.TextEncoder = globalThis.TextEncoder;

util.inherits = function(ctor, superCtor) {
  if (ctor === undefined || ctor === null) {
    throw new TypeError('The constructor to "inherits" must not be null or undefined');
  }
  if (superCtor === undefined || superCtor === null) {
    throw new TypeError('The "superCtor" to "inherits" must not be null or undefined');
  }
  if (superCtor.prototype === undefined) {
    throw new TypeError('The "superCtor" to "inherits" must have a prototype property');
  }

  ctor.super_ = superCtor;
  Object.setPrototypeOf(ctor.prototype, superCtor.prototype);
};

util.inspect = inspect;
util.inspect.custom = INSPECT_CUSTOM;
util.inspect.defaultOptions = {};

util.formatWithOptions = formatWithOptions;
util.format = (...args) => formatWithOptions({}, ...args);

util.isArray = Array.isArray;
util.isBoolean = value => typeof value === 'boolean';
util.isNull = value => value === null;
util.isNullOrUndefined = value => value == null;
util.isNumber = value => typeof value === 'number';
util.isString = value => typeof value === 'string';
util.isSymbol = value => typeof value === 'symbol';
util.isUndefined = value => value === undefined;
util.isObject = value => value !== null && typeof value === 'object';
util.isFunction = value => typeof value === 'function';

util.parseArgs = parseArgs;
util.callbackify = callbackify;

util.promisify = promisify;
util.promisify.custom = PROMISIFY_CUSTOM;

util.deprecate = deprecate;
util.debuglog = debuglog;

const types = util.types || {};
Object.assign(types, createUtilTypes());
util.types = types;

util.stripVTControlCharacters = value =>
  String(value)
    .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1B\][^\x07]*(?:\x07|\x1B\\)/g, '');

util.toUSVString = value => {
  const input = String(value);
  if (typeof input.toWellFormed === 'function') return input.toWellFormed();

  return input.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    '\uFFFD'
  );
};

util.isDeepStrictEqual = deepStrictEqual;

'use strict';

const appliedBufferTargets = new WeakSet();

function describeValue(value) {
  try {
    return String(value);
  } catch (_) {
    return Object.prototype.toString.call(value);
  }
}

function validateSize(size) {
  if (typeof size !== 'number') {
    throw new TypeError('The "size" argument must be of type number. Received ' + typeof size);
  }
  if (!Number.isInteger(size) || size < 0 || size > 0x7fffffff) {
    throw new RangeError('The "size" argument is out of range. Received ' + describeValue(size));
  }
  return size;
}

function isSharedArrayBuffer(value) {
  return typeof SharedArrayBuffer === 'function' && value instanceof SharedArrayBuffer;
}

function isArrayBuffer(value) {
  return value instanceof ArrayBuffer || isSharedArrayBuffer(value);
}

function createBufferConstructor() {
  function Buffer(arg, encodingOrOffset, length) {
    if (typeof arg === 'number') {
      const output = new Uint8Array(validateSize(arg));
      Object.setPrototypeOf(output, Buffer.prototype);
      return output;
    }
    if (typeof arg === 'string') return Buffer.from(arg, encodingOrOffset);
    if (arg == null) {
      if (arguments.length === 0) {
        const output = new Uint8Array(0);
        Object.setPrototypeOf(output, Buffer.prototype);
        return output;
      }
      throw new TypeError('The first argument must be of type string or an instance of Buffer, ArrayBuffer, or Array-like object. Received ' + describeValue(arg));
    }
    return Buffer.from(arg, encodingOrOffset, length);
  }

  Object.setPrototypeOf(Buffer.prototype, Uint8Array.prototype);
  Object.setPrototypeOf(Buffer, Uint8Array);
  return Buffer;
}

function applyTo(BufferClass) {
  if (typeof BufferClass !== 'function' || !BufferClass.prototype) {
    throw new TypeError('A Buffer constructor is required.');
  }
  if (appliedBufferTargets.has(BufferClass)) return BufferClass;

  if (!(BufferClass.prototype instanceof Uint8Array) && BufferClass.prototype !== Uint8Array.prototype) {
    Object.setPrototypeOf(BufferClass.prototype, Uint8Array.prototype);
  }
  if (Object.getPrototypeOf(BufferClass) !== Uint8Array) {
    Object.setPrototypeOf(BufferClass, Uint8Array);
  }

  const prototype = BufferClass.prototype;
  const HEX_DIGITS = '0123456789abcdef';
  const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

  function createBuffer(bytes) {
    const output = new Uint8Array(bytes);
    Object.setPrototypeOf(output, prototype);
    return output;
  }

  function createBufferView(buffer, byteOffset, byteLength) {
    const output = new Uint8Array(buffer, byteOffset, byteLength);
    Object.setPrototypeOf(output, prototype);
    return output;
  }

  function normalizeEncoding(encoding) {
    if (encoding === undefined || encoding === null || encoding === '') return 'utf8';
    if (typeof encoding !== 'string') {
      throw new TypeError('The "encoding" argument must be of type string. Received ' + typeof encoding);
    }

    const normalized = encoding.toLowerCase().replace(/[-_]/g, '');
    switch (normalized) {
      case 'utf8': return 'utf8';
      case 'hex': return 'hex';
      case 'base64': return 'base64';
      case 'base64url': return 'base64url';
      case 'ascii': return 'ascii';
      case 'latin1':
      case 'binary': return 'latin1';
      case 'ucs2':
      case 'utf16le': return 'utf16le';
      default: throw new TypeError('Unknown encoding: ' + encoding);
    }
  }

  function isEncoding(encoding) {
    if (typeof encoding !== 'string' || encoding.length === 0) return false;
    try {
      normalizeEncoding(encoding);
      return true;
    } catch (_) {
      return false;
    }
  }

  function encodeHex(value) {
    let byteLength = 0;
    while (byteLength + 1 < value.length) {
      const high = HEX_DIGITS.indexOf(value[byteLength].toLowerCase());
      const low = HEX_DIGITS.indexOf(value[byteLength + 1].toLowerCase());
      if (high === -1 || low === -1) break;
      byteLength += 2;
    }

    const output = new Uint8Array(byteLength / 2);
    for (let index = 0; index < output.length; index++) {
      const offset = index * 2;
      output[index] = parseInt(value.slice(offset, offset + 2), 16);
    }
    return output;
  }

  function encodeBase64(value) {
    let input = String(value).replace(/-/g, '+').replace(/_/g, '/');
    const paddingIndex = input.indexOf('=');
    if (paddingIndex !== -1) input = input.slice(0, paddingIndex);
    input = input.replace(/[^A-Za-z0-9+/]/g, '');
    if (input.length % 4 === 1) input = input.slice(0, -1);

    const output = new Uint8Array(Math.floor(input.length * 6 / 8));
    let accumulator = 0;
    let bitCount = 0;
    let outputOffset = 0;

    for (let index = 0; index < input.length; index++) {
      accumulator = (accumulator << 6) | BASE64_ALPHABET.indexOf(input[index]);
      bitCount += 6;
      if (bitCount >= 8) {
        bitCount -= 8;
        output[outputOffset++] = (accumulator >> bitCount) & 0xff;
      }
    }

    return output;
  }

  function encodeString(value, encoding) {
    switch (encoding) {
      case 'hex':
        return encodeHex(value);
      case 'base64':
      case 'base64url':
        return encodeBase64(value);
      case 'ascii':
      case 'latin1': {
        const output = new Uint8Array(value.length);
        for (let index = 0; index < value.length; index++) {
          output[index] = value.charCodeAt(index) & 0xff;
        }
        return output;
      }
      case 'utf16le': {
        const output = new Uint8Array(value.length * 2);
        for (let index = 0; index < value.length; index++) {
          const code = value.charCodeAt(index);
          output[index * 2] = code & 0xff;
          output[index * 2 + 1] = code >>> 8;
        }
        return output;
      }
      case 'utf8':
      default:
        return new TextEncoder().encode(value);
    }
  }

  function bytesToBase64(bytes, urlSafe) {
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
    }
    const encoded = btoa(binary);
    return urlSafe
      ? encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
      : encoded;
  }

  function clampIndex(value, length, fallback) {
    if (value === undefined) return fallback;
    let index = Number(value);
    if (!Number.isFinite(index)) index = 0;
    index = Math.trunc(index);
    if (index < 0) return Math.max(length + index, 0);
    return Math.min(index, length);
  }

  function checkOffset(buffer, offset, byteLength) {
    if (typeof offset !== 'number') {
      throw new TypeError('The "offset" argument must be of type number. Received ' + typeof offset);
    }
    if (!Number.isInteger(offset) || offset < 0 || offset + byteLength > buffer.length) {
      const maximum = Math.max(0, buffer.length - byteLength);
      throw new RangeError('The value of "offset" is out of range. It must be >= 0 and <= ' + maximum + '. Received ' + describeValue(offset));
    }
  }

  function checkByteLength(byteLength, maximum = 6) {
    if (!Number.isInteger(byteLength) || byteLength < 1 || byteLength > maximum) {
      throw new RangeError('The "byteLength" argument must be between 1 and ' + maximum + '. Received ' + describeValue(byteLength));
    }
  }

  function checkNumber(value, name = 'value') {
    if (typeof value !== 'number') {
      throw new TypeError('The "' + name + '" argument must be of type number. Received ' + typeof value);
    }
    return value;
  }

  function checkIntegerRange(value, minimum, maximum) {
    checkNumber(value);
    if (!Number.isInteger(value) || value < minimum || value > maximum) {
      throw new RangeError('The value of "value" is out of range. It must be >= ' + minimum + ' and <= ' + maximum + '. Received ' + describeValue(value));
    }
    return value;
  }

  function checkUnsigned(value, byteLength) {
    return checkIntegerRange(value, 0, (2 ** (byteLength * 8)) - 1);
  }

  function checkSigned(value, byteLength) {
    const limit = 2 ** (byteLength * 8 - 1);
    return checkIntegerRange(value, -limit, limit - 1);
  }

  function getDataView(buffer) {
    return new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  }

  function compareBytes(left, right) {
    const sharedLength = Math.min(left.length, right.length);
    for (let index = 0; index < sharedLength; index++) {
      if (left[index] !== right[index]) return left[index] < right[index] ? -1 : 1;
    }
    return Math.sign(left.length - right.length);
  }

  function readVariableInteger(buffer, offset, byteLength, littleEndian, signed) {
    checkByteLength(byteLength);
    checkOffset(buffer, offset, byteLength);

    let value = 0;
    if (littleEndian) {
      for (let index = byteLength - 1; index >= 0; index--) {
        value = value * 256 + buffer[offset + index];
      }
    } else {
      for (let index = 0; index < byteLength; index++) {
        value = value * 256 + buffer[offset + index];
      }
    }

    if (signed) {
      const limit = 2 ** (byteLength * 8 - 1);
      if (value >= limit) value -= 2 ** (byteLength * 8);
    }
    return value;
  }

  function writeVariableInteger(buffer, value, offset, byteLength, littleEndian, signed) {
    checkByteLength(byteLength);
    checkOffset(buffer, offset, byteLength);
    let number = signed ? checkSigned(value, byteLength) : checkUnsigned(value, byteLength);
    if (number < 0) number += 2 ** (byteLength * 8);

    for (let index = 0; index < byteLength; index++) {
      const targetIndex = littleEndian ? index : byteLength - 1 - index;
      buffer[offset + targetIndex] = number % 256;
      number = Math.floor(number / 256);
    }
    return offset + byteLength;
  }

  function readBigInteger(buffer, offset, littleEndian, signed) {
    checkOffset(buffer, offset, 8);
    let value = 0n;

    if (littleEndian) {
      for (let index = 7; index >= 0; index--) {
        value = (value << 8n) | BigInt(buffer[offset + index]);
      }
    } else {
      for (let index = 0; index < 8; index++) {
        value = (value << 8n) | BigInt(buffer[offset + index]);
      }
    }

    if (signed && (value & (1n << 63n))) value -= 1n << 64n;
    return value;
  }

  function writeBigInteger(buffer, value, offset, littleEndian, signed) {
    checkOffset(buffer, offset, 8);
    if (typeof value !== 'bigint') {
      throw new TypeError('The "value" argument must be of type bigint. Received ' + typeof value);
    }

    const minimum = signed ? -(1n << 63n) : 0n;
    const maximum = signed ? (1n << 63n) - 1n : (1n << 64n) - 1n;
    if (value < minimum || value > maximum) {
      throw new RangeError('The value of "value" is out of range.');
    }

    let bits = value < 0n ? (1n << 64n) + value : value;
    if (littleEndian) {
      for (let index = 0; index < 8; index++) {
        buffer[offset + index] = Number(bits & 0xffn);
        bits >>= 8n;
      }
    } else {
      for (let index = 7; index >= 0; index--) {
        buffer[offset + index] = Number(bits & 0xffn);
        bits >>= 8n;
      }
    }
    return offset + 8;
  }

  BufferClass.from = function from(value, encodingOrOffset, length) {
    if (typeof value === 'string') {
      return createBuffer(encodeString(value, normalizeEncoding(encodingOrOffset)));
    }

    if (isArrayBuffer(value)) {
      const byteOffset = encodingOrOffset === undefined ? 0 : Number(encodingOrOffset);
      if (!Number.isInteger(byteOffset) || byteOffset < 0 || byteOffset > value.byteLength) {
        throw new RangeError('The "offset" is out of range. It must be >= 0 and <= ' + value.byteLength + '. Received ' + describeValue(encodingOrOffset));
      }

      const byteLength = length === undefined ? value.byteLength - byteOffset : Number(length);
      if (!Number.isInteger(byteLength) || byteLength < 0 || byteOffset + byteLength > value.byteLength) {
        throw new RangeError('The "length" is out of range. It must be >= 0 and <= ' + (value.byteLength - byteOffset) + '. Received ' + describeValue(length));
      }

      return createBufferView(value, byteOffset, byteLength);
    }

    if (ArrayBuffer.isView(value)) {
      // Node copies typed-array elements (rather than their underlying bytes).
      // DataView has no indexed elements, so converting it produces an empty Buffer.
      return createBuffer(Uint8Array.from(value));
    }

    if (Array.isArray(value)) return createBuffer(Uint8Array.from(value));
    if (value && value.type === 'Buffer' && Array.isArray(value.data)) {
      return createBuffer(Uint8Array.from(value.data));
    }
    if (value && Array.isArray(value.data)) return createBuffer(Uint8Array.from(value.data));
    if (value && typeof value.length === 'number') return createBuffer(Uint8Array.from(value));

    throw new TypeError('The first argument must be of type string or an instance of Buffer, ArrayBuffer, or Array-like object. Received ' + describeValue(value));
  };

  BufferClass.alloc = function alloc(size, fill = 0, encoding) {
    const output = createBuffer(new Uint8Array(validateSize(size)));
    if (fill === 0 || fill === undefined || fill === null) return output;

    if (typeof fill === 'number') {
      output.fill(fill & 0xff);
      return output;
    }

    const pattern = typeof fill === 'string'
      ? BufferClass.from(fill, encoding)
      : BufferClass.from(fill);
    if (pattern.length) {
      for (let index = 0; index < output.length; index++) {
        output[index] = pattern[index % pattern.length];
      }
    }
    return output;
  };
  BufferClass.allocUnsafe = BufferClass.alloc;
  BufferClass.allocUnsafeSlow = BufferClass.alloc;

  BufferClass.isBuffer = function isBuffer(value) {
    return value != null && (value._isBuffer === true || value instanceof BufferClass);
  };
  BufferClass.isEncoding = isEncoding;
  BufferClass.byteLength = function byteLength(value, encoding) {
    if (typeof value === 'string') return BufferClass.from(value, encoding).byteLength;
    if (isArrayBuffer(value)) return value.byteLength;
    if (ArrayBuffer.isView(value)) return value.byteLength;
    if (value && typeof value.byteLength === 'number') return value.byteLength;
    if (value && typeof value.length === 'number') return value.length;
    throw new TypeError('The "string" argument must be of type string, Buffer, or ArrayBuffer. Received ' + describeValue(value));
  };

  BufferClass.concat = function concat(list, totalLength) {
    if (!Array.isArray(list)) {
      throw new TypeError('The "list" argument must be an instance of Array. Received ' + describeValue(list));
    }
    const expectedLength = totalLength === undefined
      ? list.reduce((sum, item) => sum + BufferClass.from(item).length, 0)
      : validateSize(totalLength);
    const output = BufferClass.alloc(expectedLength);
    let offset = 0;

    for (const item of list) {
      const source = BufferClass.from(item);
      if (offset >= output.length) break;
      const count = Math.min(source.length, output.length - offset);
      output.set(source.subarray(0, count), offset);
      offset += count;
    }
    return output;
  };

  BufferClass.compare = function compare(left, right) {
    return compareBytes(BufferClass.from(left), BufferClass.from(right));
  };

  prototype.toString = function toString(encoding, start = 0, end = this.length) {
    const format = normalizeEncoding(encoding);
    const from = clampIndex(start, this.length, 0);
    const to = Math.max(from, clampIndex(end, this.length, this.length));
    const bytes = Uint8Array.prototype.subarray.call(this, from, to);

    switch (format) {
      case 'hex':
        return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
      case 'base64':
        return bytesToBase64(bytes, false);
      case 'base64url':
        return bytesToBase64(bytes, true);
      case 'ascii':
        return Array.from(bytes, byte => String.fromCharCode(byte & 0x7f)).join('');
      case 'latin1':
        return Array.from(bytes, byte => String.fromCharCode(byte)).join('');
      case 'utf16le': {
        let output = '';
        for (let index = 0; index + 1 < bytes.length; index += 2) {
          output += String.fromCharCode(bytes[index] | (bytes[index + 1] << 8));
        }
        return output;
      }
      case 'utf8':
      default:
        return new TextDecoder('utf-8').decode(bytes);
    }
  };
  prototype.toLocaleString = prototype.toString;

  prototype.subarray = function subarray(start, end) {
    const view = Uint8Array.prototype.subarray.call(this, start, end);
    Object.setPrototypeOf(view, prototype);
    return view;
  };
  prototype.slice = function slice(start, end) {
    return this.subarray(start, end);
  };

  prototype.write = function write(value, offset, length, encoding) {
    if (typeof value !== 'string') {
      throw new TypeError('The "string" argument must be of type string. Received ' + typeof value);
    }

    if (typeof offset === 'string') {
      encoding = offset;
      offset = 0;
      length = this.length;
    } else if (typeof length === 'string') {
      encoding = length;
      length = undefined;
    }

    offset = offset === undefined ? 0 : offset;
    if (typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0 || offset > this.length) {
      throw new RangeError('The value of "offset" is out of range. It must be >= 0 and <= ' + this.length + '. Received ' + describeValue(offset));
    }

    length = length === undefined ? this.length - offset : length;
    if (typeof length !== 'number' || !Number.isInteger(length) || length < 0) {
      throw new RangeError('The value of "length" is out of range. Received ' + describeValue(length));
    }

    const bytes = encodeString(value, normalizeEncoding(encoding));
    const count = Math.min(length, bytes.length, this.length - offset);
    this.set(bytes.subarray(0, count), offset);
    return count;
  };

  prototype.copy = function copy(target, targetStart = 0, sourceStart = 0, sourceEnd = this.length) {
    if (!(target instanceof Uint8Array)) {
      throw new TypeError('The "target" argument must be an instance of Buffer or Uint8Array. Received ' + describeValue(target));
    }

    const values = [targetStart, sourceStart, sourceEnd];
    if (values.some(value => typeof value !== 'number' || !Number.isInteger(value))) {
      throw new TypeError('The "targetStart", "sourceStart", and "sourceEnd" arguments must be integers.');
    }
    if (targetStart < 0 || sourceStart < 0 || sourceEnd < 0) {
      throw new RangeError('Index out of range');
    }

    const from = Math.min(sourceStart, this.length);
    const to = Math.min(Math.max(sourceEnd, from), this.length);
    const destination = Math.min(targetStart, target.length);
    const count = Math.max(0, Math.min(to - from, target.length - destination));
    target.set(this.subarray(from, from + count), destination);
    return count;
  };

  prototype.equals = function equals(other) {
    const target = BufferClass.from(other);
    return compareBytes(this, target) === 0;
  };

  prototype.compare = function compare(target, targetStart = 0, targetEnd, sourceStart = 0, sourceEnd) {
    const other = BufferClass.from(target);
    const normalizedTargetEnd = targetEnd === undefined ? other.length : targetEnd;
    const normalizedSourceEnd = sourceEnd === undefined ? this.length : sourceEnd;
    return compareBytes(
      this.subarray(sourceStart, normalizedSourceEnd),
      other.subarray(targetStart, normalizedTargetEnd)
    );
  };

  function findBytes(buffer, value, offset, encoding, reverse) {
    let start = offset;
    let format = encoding;
    if (typeof start === 'string') {
      format = start;
      start = reverse ? buffer.length : 0;
    }
    if (start === undefined) start = reverse ? buffer.length : 0;
    start = Number(start);
    if (Number.isNaN(start)) start = reverse ? buffer.length : 0;
    start = Math.trunc(start);
    if (start < 0) start = Math.max(buffer.length + start, 0);
    else start = Math.min(start, buffer.length);

    let needle;
    if (typeof value === 'number') {
      if (!Number.isInteger(value) || value < 0 || value > 255) return -1;
      needle = Uint8Array.of(value);
    } else if (typeof value === 'string') {
      needle = BufferClass.from(value, format);
    } else {
      needle = BufferClass.from(value);
    }

    if (needle.length === 0) return start;
    if (needle.length > buffer.length) return -1;

    if (reverse) {
      const lastStart = Math.min(start, buffer.length - needle.length);
      for (let index = lastStart; index >= 0; index--) {
        let matched = true;
        for (let byte = 0; byte < needle.length; byte++) {
          if (buffer[index + byte] !== needle[byte]) {
            matched = false;
            break;
          }
        }
        if (matched) return index;
      }
    } else {
      for (let index = start; index <= buffer.length - needle.length; index++) {
        let matched = true;
        for (let byte = 0; byte < needle.length; byte++) {
          if (buffer[index + byte] !== needle[byte]) {
            matched = false;
            break;
          }
        }
        if (matched) return index;
      }
    }
    return -1;
  }

  prototype.indexOf = function indexOf(value, offset, encoding) {
    return findBytes(this, value, offset, encoding, false);
  };
  prototype.lastIndexOf = function lastIndexOf(value, offset, encoding) {
    return findBytes(this, value, offset, encoding, true);
  };
  prototype.includes = function includes(value, offset, encoding) {
    return this.indexOf(value, offset, encoding) !== -1;
  };

  prototype.fill = function fill(value, start, end, encoding) {
    let from = start;
    let to = end;
    let format = encoding;

    if (typeof from === 'string') {
      format = from;
      from = 0;
      to = this.length;
    } else if (typeof to === 'string') {
      format = to;
      to = this.length;
    }

    from = from === undefined ? 0 : from;
    to = to === undefined ? this.length : to;
    if (!Number.isInteger(from) || !Number.isInteger(to)) {
      throw new TypeError('The "start" and "end" arguments must be integers.');
    }
    if (from < 0 || from > this.length || to < 0 || to > this.length) {
      throw new RangeError('The value of "offset" is out of range.');
    }
    if (to <= from) return this;

    let pattern;
    if (value === undefined || value === null) {
      pattern = Uint8Array.of(0);
    } else if (typeof value === 'number') {
      pattern = Uint8Array.of(value & 0xff);
    } else if (typeof value === 'string') {
      pattern = encodeString(value, normalizeEncoding(format));
    } else {
      pattern = BufferClass.from(value);
    }

    if (pattern.length === 0) pattern = Uint8Array.of(0);
    for (let index = from; index < to; index++) {
      this[index] = pattern[(index - from) % pattern.length];
    }
    return this;
  };

  prototype.toJSON = function toJSON() {
    return { type: 'Buffer', data: Array.from(this) };
  };
  prototype.inspect = function inspect() {
    const preview = this.subarray(0, 50).toString('hex').replace(/(..)/g, '$1 ').trim();
    return '<Buffer ' + preview + (this.length > 50 ? ' ...' : '') + '>';
  };

  for (const [name, width] of [['swap16', 2], ['swap32', 4], ['swap64', 8]]) {
    prototype[name] = function swap() {
      if (this.length % width !== 0) {
        throw new RangeError('Buffer size must be a multiple of ' + width);
      }
      for (let offset = 0; offset < this.length; offset += width) {
        for (let left = 0, right = width - 1; left < right; left++, right--) {
          const value = this[offset + left];
          this[offset + left] = this[offset + right];
          this[offset + right] = value;
        }
      }
      return this;
    };
  }

  for (const signed of [false, true]) {
    for (const bits of [8, 16, 32]) {
      const byteLength = bits / 8;
      const name = (signed ? 'Int' : 'UInt') + bits;
      const endianVariants = bits === 8 ? [''] : ['LE', 'BE'];

      for (const endian of endianVariants) {
        const suffix = name + endian;
        const littleEndian = endian === 'LE';
        const readMethod = function readNumeric(offset = 0) {
          checkOffset(this, offset, byteLength);
          const view = getDataView(this);
          const getter = (signed ? 'getInt' : 'getUint') + bits;
          return view[getter](offset, littleEndian);
        };
        const writeMethod = function writeNumeric(value, offset = 0) {
          checkOffset(this, offset, byteLength);
          const minimum = signed ? -(2 ** (bits - 1)) : 0;
          const maximum = signed ? (2 ** (bits - 1)) - 1 : (2 ** bits) - 1;
          checkIntegerRange(value, minimum, maximum);
          const view = getDataView(this);
          const setter = (signed ? 'setInt' : 'setUint') + bits;
          view[setter](offset, value, littleEndian);
          return offset + byteLength;
        };

        prototype['read' + suffix] = readMethod;
        prototype['write' + suffix] = writeMethod;
        if (!signed) {
          const alias = 'Uint' + bits + endian;
          prototype['read' + alias] = readMethod;
          prototype['write' + alias] = writeMethod;
        }
      }
    }
  }

  for (const signed of [false, true]) {
    for (const endian of ['LE', 'BE']) {
      const suffix = (signed ? 'Int' : 'UInt') + endian;
      prototype['read' + suffix] = function readVariable(offset, byteLength) {
        return readVariableInteger(this, offset, byteLength, endian === 'LE', signed);
      };
      prototype['write' + suffix] = function writeVariable(value, offset, byteLength) {
        return writeVariableInteger(this, value, offset, byteLength, endian === 'LE', signed);
      };
    }
  }

  for (const [suffix, byteLength, getter, setter] of [
    ['FloatLE', 4, 'getFloat32', 'setFloat32'],
    ['FloatBE', 4, 'getFloat32', 'setFloat32'],
    ['DoubleLE', 8, 'getFloat64', 'setFloat64'],
    ['DoubleBE', 8, 'getFloat64', 'setFloat64']
  ]) {
    const littleEndian = suffix.endsWith('LE');
    prototype['read' + suffix] = function readFloat(offset = 0) {
      checkOffset(this, offset, byteLength);
      return getDataView(this)[getter](offset, littleEndian);
    };
    prototype['write' + suffix] = function writeFloat(value, offset = 0) {
      checkOffset(this, offset, byteLength);
      checkNumber(value);
      getDataView(this)[setter](offset, value, littleEndian);
      return offset + byteLength;
    };
  }

  if (typeof BigInt === 'function') {
    for (const signed of [false, true]) {
      for (const endian of ['LE', 'BE']) {
        const suffix = (signed ? 'BigInt64' : 'BigUInt64') + endian;
        const readMethod = function readBig(offset = 0) {
          return readBigInteger(this, offset, endian === 'LE', signed);
        };
        const writeMethod = function writeBig(value, offset = 0) {
          return writeBigInteger(this, value, offset, endian === 'LE', signed);
        };

        prototype['read' + suffix] = readMethod;
        prototype['write' + suffix] = writeMethod;
        if (!signed) {
          const alias = 'BigUint64' + endian;
          prototype['read' + alias] = readMethod;
          prototype['write' + alias] = writeMethod;
        }
      }
    }
  }

  prototype._isBuffer = true;
  appliedBufferTargets.add(BufferClass);
  return BufferClass;
}

const BufferClass = typeof globalThis !== 'undefined' && typeof globalThis.Buffer === 'function'
  ? globalThis.Buffer
  : createBufferConstructor();

applyTo(BufferClass);

if (typeof globalThis !== 'undefined' && typeof globalThis.Buffer !== 'function') {
  globalThis.Buffer = BufferClass;
}

module.exports = { Buffer: BufferClass };

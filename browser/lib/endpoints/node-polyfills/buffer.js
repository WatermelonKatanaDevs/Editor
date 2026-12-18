'use strict';

module.exports = (function() {
        const module = { exports: {} };

        // ES5 Function constructor to allow calling with or without 'new'
        function Buffer(arg, encodingOrOffset, length) {
          let arr;
          
          if (typeof arg === 'number') {
            arr = new Uint8Array(arg);
          } else if (typeof arg === 'string') {
            arr = new TextEncoder().encode(arg);
          } else if (arg && arg.buffer instanceof ArrayBuffer) {
            arr = new Uint8Array(arg.buffer, arg.byteOffset, arg.byteLength);
          } else {
            arr = new Uint8Array(arg || 0);
          }

          // Bind prototype chain so `instanceof Buffer` works
          Object.setPrototypeOf(arr, Buffer.prototype);
          return arr;
        }

        // Inherit standard Uint8Array prototype methods (slice, set, etc.)
        Object.setPrototypeOf(Buffer.prototype, Uint8Array.prototype);
        Object.setPrototypeOf(Buffer, Uint8Array);

        // Instance methods
        Buffer.prototype.toString = function(encoding) {
          return new TextDecoder().decode(this);
        };
        Buffer.prototype._isBuffer = true;

        // Static methods
        Buffer.from = function(data, encoding) {
          return Buffer(data, encoding);
        };

        Buffer.alloc = function(size) {
          return Buffer(size);
        };

        Buffer.allocUnsafe = Buffer.alloc;

        Buffer.prototype.writeUInt8 = function(value, offset = 0) {
          this[offset] = value & 0xff;
          return offset + 1;
        };

        Buffer.prototype.writeUInt16BE = function(value, offset = 0) {
          this[offset] = (value >>> 8) & 0xff;
          this[offset + 1] = value & 0xff;
          return offset + 2;
        };

        Buffer.prototype.writeUInt16LE = function(value, offset = 0) {
          this[offset] = value & 0xff;
          this[offset + 1] = (value >>> 8) & 0xff;
          return offset + 2;
        };

        Buffer.prototype.writeUInt32BE = function(value, offset = 0) {
          this[offset] = (value >>> 24) & 0xff;
          this[offset + 1] = (value >>> 16) & 0xff;
          this[offset + 2] = (value >>> 8) & 0xff;
          this[offset + 3] = value & 0xff;
          return offset + 4;
        };

        Buffer.prototype.writeUInt32LE = function(value, offset = 0) {
          this[offset] = value & 0xff;
          this[offset + 1] = (value >>> 8) & 0xff;
          this[offset + 2] = (value >>> 16) & 0xff;
          this[offset + 3] = (value >>> 24) & 0xff;
          return offset + 4;
        };

        Buffer.prototype.writeUIntBE = function(value, offset, byteLength) {
          for (let i = 0; i < byteLength; i++) {
            this[offset + byteLength - 1 - i] = value & 0xff;
            value = Math.floor(value / 256);
          }
          return offset + byteLength;
        };

        Buffer.concat = function(list, totalLength) {
          if (totalLength === undefined) {
            totalLength = list.reduce((acc, val) => acc + val.length, 0);
          }
          let result = Buffer(totalLength);
          let offset = 0;
          for (let buf of list) {
            result.set(buf, offset);
            offset += buf.length;
          }
          return result;
        };

        Buffer.isBuffer = function(obj) {
          return obj != null && (obj._isBuffer === true || obj instanceof Buffer);
        };

        Buffer.byteLength = function(str, encoding) {
          if (typeof str !== 'string') {
            return str.buffer ? str.byteLength : (str.length || 0);
          }
          return new TextEncoder().encode(str).length;
        };

        // Expose globally
        if (typeof globalThis !== 'undefined' && !globalThis.Buffer) {
          globalThis.Buffer = Buffer;
        }
        if (typeof globalThis !== 'undefined' && !globalThis.Buffer) {
          globalThis.Buffer = Buffer;
        }

        module.exports = { Buffer: Buffer };
        return module.exports;
      })();

// Apply the runtime's complete Buffer API to its pre-loader constructor. Keeping
// that constructor preserves references captured by the filesystem and endpoint
// bootstrap before the CommonJS asset loader is ready.
const appliedBufferTargets = new WeakSet();

function applyTo(BufferClass) {
  if (typeof BufferClass !== 'function') {
    throw new TypeError('A Buffer constructor is required.');
  }
  if (appliedBufferTargets.has(BufferClass)) return BufferClass;

  function normalizeEncoding(encoding) {
        const value = String(encoding || 'utf8').toLowerCase().replace(/[-_]/g, '');
        const aliases = {utf8:'utf8',hex:'hex',base64:'base64',base64url:'base64url',ascii:'ascii',latin1:'latin1',binary:'latin1',ucs2:'utf16le',utf16le:'utf16le'};
        if (!aliases[value]) throw new TypeError('Unknown encoding: ' + encoding);
        return aliases[value];
      }
      function bytesToBase64(bytes, urlSafe) {
        let binary = '';
        for (let index = 0; index < bytes.length; index += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(index, Math.min(index + 0x8000, bytes.length)));
        }
        const encoded = btoa(binary);
        return urlSafe ? encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '') : encoded;
      }
      function base64ToBytes(value) {
        let encoded = String(value).replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/=]/g, '');
        while (encoded.length % 4) encoded += '=';
        const binary = atob(encoded);
        const output = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index++) output[index] = binary.charCodeAt(index);
        return output;
      }
      const originalFrom = BufferClass.from.bind(BufferClass);
      BufferClass.from = function(value, encodingOrOffset, length) {
        if (typeof value === 'string') {
          const encoding = normalizeEncoding(encodingOrOffset);
          let bytes;
          if (encoding === 'hex') {
            const clean = value.trim();
            if (clean.length % 2 || !/^(?:[0-9a-fA-F]{2})*$/.test(clean)) throw new TypeError('Invalid hex string.');
            bytes = new Uint8Array(clean.length / 2);
            for (let index = 0; index < bytes.length; index++) bytes[index] = parseInt(clean.slice(index * 2, index * 2 + 2), 16);
          } else if (encoding === 'base64' || encoding === 'base64url') bytes = base64ToBytes(value);
          else if (encoding === 'ascii' || encoding === 'latin1') {
            bytes = new Uint8Array(value.length);
            for (let index = 0; index < value.length; index++) bytes[index] = value.charCodeAt(index) & (encoding === 'ascii' ? 0x7f : 0xff);
          } else if (encoding === 'utf16le') {
            bytes = new Uint8Array(value.length * 2);
            for (let index = 0; index < value.length; index++) {
              const code = value.charCodeAt(index);
              bytes[index * 2] = code & 255;
              bytes[index * 2 + 1] = code >>> 8;
            }
          } else bytes = new TextEncoder().encode(value);
          return originalFrom(bytes);
        }
        if (value instanceof ArrayBuffer) {
          const offset = Number(encodingOrOffset) || 0;
          const byteLength = length == null ? value.byteLength - offset : Number(length);
          return originalFrom(new Uint8Array(value, offset, byteLength));
        }
        if (ArrayBuffer.isView(value)) return originalFrom(Uint8Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)));
        if (Array.isArray(value)) return originalFrom(Uint8Array.from(value));
        if (value && Array.isArray(value.data)) return originalFrom(Uint8Array.from(value.data));
        if (value && typeof value.length === 'number') return originalFrom(Uint8Array.from(value));
        throw new TypeError('The first argument must be a string, Buffer, ArrayBuffer, Array, or array-like object.');
      };
      BufferClass.prototype.toString = function(encoding, start = 0, end = this.length) {
        const bytes = this.subarray(Math.max(0, start), Math.min(this.length, end));
        const format = normalizeEncoding(encoding);
        if (format === 'hex') return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
        if (format === 'base64' || format === 'base64url') return bytesToBase64(bytes, format === 'base64url');
        if (format === 'ascii' || format === 'latin1') {
          return Array.from(bytes, byte => String.fromCharCode(format === 'ascii' ? byte & 0x7f : byte)).join('');
        }
        if (format === 'utf16le') {
          let output = '';
          for (let index = 0; index + 1 < bytes.length; index += 2) output += String.fromCharCode(bytes[index] | (bytes[index + 1] << 8));
          return output;
        }
        return new TextDecoder('utf-8').decode(bytes);
      };
      BufferClass.alloc = function(size, fill = 0, encoding) {
        const output = originalFrom(new Uint8Array(Math.max(0, Number(size) || 0)));
        if (typeof fill === 'string') {
          const pattern = BufferClass.from(fill, encoding);
          if (pattern.length) for (let index = 0; index < output.length; index++) output[index] = pattern[index % pattern.length];
        } else if (fill !== 0 && fill !== undefined) output.fill(Number(fill) & 255);
        return output;
      };
      BufferClass.allocUnsafe = BufferClass.alloc;
      BufferClass.allocUnsafeSlow = BufferClass.alloc;
      BufferClass.isEncoding = encoding => { try { normalizeEncoding(encoding); return true; } catch (_) { return false; } };
      BufferClass.byteLength = function(value, encoding) {
        return typeof value === 'string' ? BufferClass.from(value, encoding).byteLength : (value?.byteLength ?? value?.length ?? 0);
      };
      BufferClass.concat = function(list, totalLength) {
        if (!Array.isArray(list)) throw new TypeError('The list argument must be an Array of Buffers.');
        const output = BufferClass.alloc(totalLength == null ? list.reduce((sum, item) => sum + item.length, 0) : totalLength);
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
      BufferClass.prototype.copy = function(target, targetStart = 0, sourceStart = 0, sourceEnd = this.length) {
        const count = Math.max(0, Math.min(sourceEnd - sourceStart, target.length - targetStart));
        target.set(this.subarray(sourceStart, sourceStart + count), targetStart);
        return count;
      };
      BufferClass.prototype.equals = function(value) {
        const other = BufferClass.from(value);
        if (this.length !== other.length) return false;
        for (let index = 0; index < this.length; index++) if (this[index] !== other[index]) return false;
        return true;
      };
      BufferClass.prototype.compare = function(value) {
        const other = BufferClass.from(value);
        const length = Math.min(this.length, other.length);
        for (let index = 0; index < length; index++) if (this[index] !== other[index]) return this[index] < other[index] ? -1 : 1;
        return Math.sign(this.length - other.length);
      };
      BufferClass.prototype.indexOf = function(value, offset = 0, encoding) {
        const needle = typeof value === 'number' ? Uint8Array.of(value & 255) : BufferClass.from(value, encoding);
        const start = Math.max(0, Number(offset) || 0);
        if (!needle.length) return Math.min(start, this.length);
        for (let index = start; index <= this.length - needle.length; index++) {
          let found = true;
          for (let byte = 0; byte < needle.length; byte++) if (this[index + byte] !== needle[byte]) { found = false; break; }
          if (found) return index;
        }
        return -1;
      };
      BufferClass.prototype.includes = function(value, offset, encoding) { return this.indexOf(value, offset, encoding) !== -1; };
      BufferClass.prototype.lastIndexOf = function(value, offset = this.length - 1, encoding) {
        const needle = typeof value === 'number' ? Uint8Array.of(value & 255) : BufferClass.from(value, encoding);
        for (let index = Math.min(Number(offset), this.length - needle.length); index >= 0; index--) {
          let found = true;
          for (let byte = 0; byte < needle.length; byte++) if (this[index + byte] !== needle[byte]) { found = false; break; }
          if (found) return index;
        }
        return -1;
      };
      BufferClass.prototype.write = function(value, offset = 0, length, encoding) {
        if (typeof length === 'string') { encoding = length; length = undefined; }
        const bytes = BufferClass.from(String(value), encoding);
        const count = Math.max(0, Math.min(bytes.length, length == null ? this.length - offset : length, this.length - offset));
        this.set(bytes.subarray(0, count), offset);
        return count;
      };
      BufferClass.prototype.toJSON = function() { return { type: 'Buffer', data: Array.from(this) }; };
      for (const [name, size, signed, littleEndian] of [
        ['UInt16LE',2,false,true],['UInt16BE',2,false,false],['UInt32LE',4,false,true],['UInt32BE',4,false,false],
        ['Int16LE',2,true,true],['Int16BE',2,true,false],['Int32LE',4,true,true],['Int32BE',4,true,false]
      ]) {
        BufferClass.prototype['read' + name] = function(offset = 0) {
          if (offset < 0 || offset + size > this.length) throw new RangeError('Offset is outside the bounds of the Buffer.');
          const view = new DataView(this.buffer, this.byteOffset, this.byteLength);
          return view[(signed ? 'getInt' : 'getUint') + (size * 8)](offset, littleEndian);
        };
        BufferClass.prototype['write' + name] = function(value, offset = 0) {
          if (offset < 0 || offset + size > this.length) throw new RangeError('Offset is outside the bounds of the Buffer.');
          const view = new DataView(this.buffer, this.byteOffset, this.byteLength);
          view[(signed ? 'setInt' : 'setUint') + (size * 8)](offset, value, littleEndian);
          return offset + size;
        };
      }
      BufferClass.prototype.readUInt8 = function(offset = 0) {
        if (offset < 0 || offset >= this.length) throw new RangeError('Offset is outside the bounds of the Buffer.');
        return this[offset];
      };
      BufferClass.prototype.readInt8 = function(offset = 0) {
        const value = this.readUInt8(offset);
        return value & 128 ? value - 256 : value;
      };
      BufferClass.prototype.writeUInt8 = function(value, offset = 0) {
        if (offset < 0 || offset >= this.length) throw new RangeError('Offset is outside the bounds of the Buffer.');
        this[offset] = value & 255;
        return offset + 1;
      };
      BufferClass.prototype.writeInt8 = BufferClass.prototype.writeUInt8;
      BufferClass.prototype.readUIntLE = function(offset, byteLength) {
        let value = 0;
        for (let index = byteLength - 1; index >= 0; index--) value = value * 256 + this[offset + index];
        return value;
      };
      BufferClass.prototype.readUIntBE = function(offset, byteLength) {
        let value = 0;
        for (let index = 0; index < byteLength; index++) value = value * 256 + this[offset + index];
        return value;
      };
      BufferClass.prototype.readIntLE = function(offset, byteLength) {
        const value = this.readUIntLE(offset, byteLength);
        const limit = 2 ** (byteLength * 8 - 1);
        return value >= limit ? value - 2 ** (byteLength * 8) : value;
      };
      BufferClass.prototype.readIntBE = function(offset, byteLength) {
        const value = this.readUIntBE(offset, byteLength);
        const limit = 2 ** (byteLength * 8 - 1);
        return value >= limit ? value - 2 ** (byteLength * 8) : value;
      };
      BufferClass.prototype.writeUIntLE = function(value, offset, byteLength) {
        let number = Number(value);
        for (let index = 0; index < byteLength; index++) { this[offset + index] = number & 255; number = Math.floor(number / 256); }
        return offset + byteLength;
      };
      BufferClass.prototype.writeUIntBE = function(value, offset, byteLength) {
        let number = Number(value);
        for (let index = byteLength - 1; index >= 0; index--) { this[offset + index] = number & 255; number = Math.floor(number / 256); }
        return offset + byteLength;
      };
      BufferClass.prototype.writeIntLE = function(value, offset, byteLength) {
        let number = Number(value);
        if (number < 0) number += 2 ** (byteLength * 8);
        return this.writeUIntLE(number, offset, byteLength);
      };
      BufferClass.prototype.writeIntBE = function(value, offset, byteLength) {
        let number = Number(value);
        if (number < 0) number += 2 ** (byteLength * 8);
        return this.writeUIntBE(number, offset, byteLength);
      };

      

        BufferClass.compare = function(left, right) { return BufferClass.from(left).compare(right); };
      BufferClass.prototype.fill = function(value, start = 0, end = this.length, encoding) {
        if (typeof start === 'string') { encoding = start; start = 0; end = this.length; }
        else if (typeof end === 'string') { encoding = end; end = this.length; }
        const from = Math.max(0, Number(start) || 0);
        const to = Math.max(from, Math.min(this.length, Number(end)));
        if (typeof value === 'string' || ArrayBuffer.isView(value) || Array.isArray(value)) {
          const pattern = BufferClass.from(value, encoding);
          if (!pattern.length) throw new TypeError('The value argument is an empty string or Buffer.');
          for (let index = from; index < to; index++) this[index] = pattern[(index - from) % pattern.length];
        } else Uint8Array.prototype.fill.call(this, Number(value) & 255, from, to);
        return this;
      };
      for (const [name, size, setter, getter] of [
        ['FloatLE',4,'setFloat32','getFloat32'],['FloatBE',4,'setFloat32','getFloat32'],
        ['DoubleLE',8,'setFloat64','getFloat64'],['DoubleBE',8,'setFloat64','getFloat64']
      ]) {
        const littleEndian = name.endsWith('LE');
        BufferClass.prototype['read' + name] = function(offset = 0) {
          if (offset < 0 || offset + size > this.length) throw new RangeError('Offset is outside the bounds of the Buffer.');
          return new DataView(this.buffer, this.byteOffset, this.byteLength)[getter](offset, littleEndian);
        };
        BufferClass.prototype['write' + name] = function(value, offset = 0) {
          if (offset < 0 || offset + size > this.length) throw new RangeError('Offset is outside the bounds of the Buffer.');
          new DataView(this.buffer, this.byteOffset, this.byteLength)[setter](offset, value, littleEndian);
          return offset + size;
        };
      }
      if (typeof BigInt === 'function') {
        for (const [name, littleEndian, signed] of [
          ['BigUInt64LE',true,false],['BigUInt64BE',false,false],
          ['BigInt64LE',true,true],['BigInt64BE',false,true]
        ]) {
          BufferClass.prototype['read' + name] = function(offset = 0) {
            if (offset < 0 || offset + 8 > this.length) throw new RangeError('Offset is outside the bounds of the Buffer.');
            const view = new DataView(this.buffer, this.byteOffset, this.byteLength);
            return view[(signed ? 'getBigInt64' : 'getBigUint64')](offset, littleEndian);
          };
          BufferClass.prototype['write' + name] = function(value, offset = 0) {
            if (offset < 0 || offset + 8 > this.length) throw new RangeError('Offset is outside the bounds of the Buffer.');
            const view = new DataView(this.buffer, this.byteOffset, this.byteLength);
            view[(signed ? 'setBigInt64' : 'setBigUint64')](offset, BigInt(value), littleEndian);
            return offset + 8;
          };
        }
      }
      for (const [name, width] of [['swap16',2],['swap32',4],['swap64',8]]) {
        BufferClass.prototype[name] = function() {
          if (this.length % width) throw new RangeError('Buffer size must be a multiple of ' + width);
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



  // Buffer view semantics and encoding edge cases.
    (function refineBufferViews() {
      const originalSubarray = Uint8Array.prototype.subarray;

      BufferClass.prototype.subarray = function(start, end) {
        const byteLength = this.length;
        let from = start == null ? 0 : Math.trunc(Number(start) || 0);
        let to = end == null ? byteLength : Math.trunc(Number(end) || 0);
        from = from < 0 ? Math.max(byteLength + from, 0) : Math.min(from, byteLength);
        to = to < 0 ? Math.max(byteLength + to, 0) : Math.min(to, byteLength);
        const view = new Uint8Array(
          this.buffer,
          this.byteOffset + from,
          Math.max(0, to - from)
        );
        Object.setPrototypeOf(view, BufferClass.prototype);
        return view;
      };
      BufferClass.prototype.slice = BufferClass.prototype.subarray;
      BufferClass.prototype.inspect ||= function() {
        return '<Buffer ' + this.toString('hex').replace(/(..)/g, '$1 ').trim() + '>';
      };

      // Node's hex decoder stops at the first invalid/incomplete byte pair.
      const originalBufferFrom = BufferClass.from;
      const normalizeEncoding = encoding => String(encoding || 'utf8').toLowerCase().replace(/[-_]/g, '');
      BufferClass.from = function(value, encodingOrOffset, length) {
        if (typeof value === 'string' && normalizeEncoding(encodingOrOffset) === 'hex') {
          let count = 0;
          while (count + 1 < value.length && /^[0-9a-fA-F]{2}$/.test(value.slice(count, count + 2))) count += 2;
          const bytes = new Uint8Array(count / 2);
          for (let index = 0; index < bytes.length; index++) bytes[index] = parseInt(value.slice(index * 2, index * 2 + 2), 16);
          return originalBufferFrom(bytes);
        }
        return originalBufferFrom(value, encodingOrOffset, length);
      };

    })();

  // Finish Node Buffer typed-array conversion and integer read/write methods.
    (function completeBufferNumerics() {
      const originalFrom = BufferClass.from.bind(BufferClass);

      BufferClass.from = function(value, encodingOrOffset, length) {
        if (ArrayBuffer.isView(value)) {
          if (value instanceof DataView) return originalFrom(new Uint8Array(0));
          return originalFrom(Uint8Array.from(value));
        }
        return originalFrom(value, encodingOrOffset, length);
      };

      function checkRange(buffer, offset, byteLength) {
        if (!Number.isInteger(offset) || offset < 0 || offset + byteLength > buffer.length) {
          throw new RangeError('The value of "offset" is out of range. It must be >= 0 and <= ' + Math.max(0, buffer.length - byteLength) + '. Received ' + offset);
        }
      }
      function checkByteLength(byteLength, maximum = 6) {
        if (!Number.isInteger(byteLength) || byteLength < 1 || byteLength > maximum) {
          throw new RangeError('The "byteLength" argument must be between 1 and ' + maximum + '. Received ' + byteLength);
        }
      }
      function checkUnsigned(value, byteLength) {
        const number = Number(value);
        const maximum = 2 ** (byteLength * 8) - 1;
        if (!Number.isInteger(number) || number < 0 || number > maximum) {
          throw new RangeError('The value of "value" is out of range. It must be >= 0 and <= ' + maximum + '. Received ' + value);
        }
        return number;
      }
      function checkSigned(value, byteLength) {
        const number = Number(value);
        const limit = 2 ** (byteLength * 8 - 1);
        if (!Number.isInteger(number) || number < -limit || number >= limit) {
          throw new RangeError('The value of "value" is out of range. It must be >= ' + (-limit) + ' and < ' + limit + '. Received ' + value);
        }
        return number;
      }

      BufferClass.prototype.readUIntLE = function(offset, byteLength) {
        checkByteLength(byteLength);
        checkRange(this, offset, byteLength);
        let value = 0;
        for (let index = byteLength - 1; index >= 0; index--) value = value * 256 + this[offset + index];
        return value;
      };
      BufferClass.prototype.readUIntBE = function(offset, byteLength) {
        checkByteLength(byteLength);
        checkRange(this, offset, byteLength);
        let value = 0;
        for (let index = 0; index < byteLength; index++) value = value * 256 + this[offset + index];
        return value;
      };
      BufferClass.prototype.readIntLE = function(offset, byteLength) {
        const value = this.readUIntLE(offset, byteLength);
        const limit = 2 ** (byteLength * 8 - 1);
        return value >= limit ? value - 2 ** (byteLength * 8) : value;
      };
      BufferClass.prototype.readIntBE = function(offset, byteLength) {
        const value = this.readUIntBE(offset, byteLength);
        const limit = 2 ** (byteLength * 8 - 1);
        return value >= limit ? value - 2 ** (byteLength * 8) : value;
      };
      BufferClass.prototype.writeUIntLE = function(value, offset, byteLength) {
        checkByteLength(byteLength);
        checkRange(this, offset, byteLength);
        let number = checkUnsigned(value, byteLength);
        for (let index = 0; index < byteLength; index++) {
          this[offset + index] = number & 255;
          number = Math.floor(number / 256);
        }
        return offset + byteLength;
      };
      BufferClass.prototype.writeUIntBE = function(value, offset, byteLength) {
        checkByteLength(byteLength);
        checkRange(this, offset, byteLength);
        let number = checkUnsigned(value, byteLength);
        for (let index = byteLength - 1; index >= 0; index--) {
          this[offset + index] = number & 255;
          number = Math.floor(number / 256);
        }
        return offset + byteLength;
      };
      BufferClass.prototype.writeIntLE = function(value, offset, byteLength) {
        checkByteLength(byteLength);
        const number = checkSigned(value, byteLength);
        return this.writeUIntLE(number < 0 ? number + 2 ** (byteLength * 8) : number, offset, byteLength);
      };
      BufferClass.prototype.writeIntBE = function(value, offset, byteLength) {
        checkByteLength(byteLength);
        const number = checkSigned(value, byteLength);
        return this.writeUIntBE(number < 0 ? number + 2 ** (byteLength * 8) : number, offset, byteLength);
      };

      if (typeof BigInt === 'function') {
        const readBig = (buffer, offset, littleEndian, signed) => {
          checkRange(buffer, offset, 8);
          let value = 0n;
          if (littleEndian) {
            for (let index = 7; index >= 0; index--) value = (value << 8n) | BigInt(buffer[offset + index]);
          } else {
            for (let index = 0; index < 8; index++) value = (value << 8n) | BigInt(buffer[offset + index]);
          }
          if (signed && (value & (1n << 63n))) value -= 1n << 64n;
          return value;
        };
        const writeBig = (buffer, value, offset, littleEndian, signed) => {
          checkRange(buffer, offset, 8);
          const number = BigInt(value);
          const minimum = signed ? -(1n << 63n) : 0n;
          const maximum = signed ? (1n << 63n) - 1n : (1n << 64n) - 1n;
          if (number < minimum || number > maximum) throw new RangeError('The value of "value" is out of range.');
          let bits = number < 0 ? (1n << 64n) + number : number;
          if (littleEndian) {
            for (let index = 0; index < 8; index++) {
              buffer[offset + index] = Number(bits & 255n);
              bits >>= 8n;
            }
          } else {
            for (let index = 7; index >= 0; index--) {
              buffer[offset + index] = Number(bits & 255n);
              bits >>= 8n;
            }
          }
          return offset + 8;
        };
        BufferClass.prototype.readBigUInt64LE = function(offset = 0) { return readBig(this, offset, true, false); };
        BufferClass.prototype.readBigUInt64BE = function(offset = 0) { return readBig(this, offset, false, false); };
        BufferClass.prototype.readBigInt64LE = function(offset = 0) { return readBig(this, offset, true, true); };
        BufferClass.prototype.readBigInt64BE = function(offset = 0) { return readBig(this, offset, false, true); };
        BufferClass.prototype.writeBigUInt64LE = function(value, offset = 0) { return writeBig(this, value, offset, true, false); };
        BufferClass.prototype.writeBigUInt64BE = function(value, offset = 0) { return writeBig(this, value, offset, false, false); };
        BufferClass.prototype.writeBigInt64LE = function(value, offset = 0) { return writeBig(this, value, offset, true, true); };
        BufferClass.prototype.writeBigInt64BE = function(value, offset = 0) { return writeBig(this, value, offset, false, true); };
        BufferClass.prototype.readBigUint64LE = BufferClass.prototype.readBigUInt64LE;
        BufferClass.prototype.readBigUint64BE = BufferClass.prototype.readBigUInt64BE;
        BufferClass.prototype.writeBigUint64LE = BufferClass.prototype.writeBigUInt64LE;
        BufferClass.prototype.writeBigUint64BE = BufferClass.prototype.writeBigUInt64BE;
      }

      BufferClass.prototype.readUint8 = BufferClass.prototype.readUInt8;
      BufferClass.prototype.writeUint8 = BufferClass.prototype.writeUInt8;
      for (const size of [16,32]) {
        for (const endian of ['LE','BE']) {
          const suffix = String(size) + endian;
          BufferClass.prototype['readUint' + suffix] = BufferClass.prototype['readUInt' + suffix];
          BufferClass.prototype['writeUint' + suffix] = BufferClass.prototype['writeUInt' + suffix];
        }
      }
    })();

  module.exports.Buffer = BufferClass;
  appliedBufferTargets.add(BufferClass);
  return BufferClass;
}

module.exports.applyTo = applyTo;


// Complete the exported Buffer constructor before other Node modules consume it.
applyTo(module.exports.Buffer);
delete module.exports.applyTo;

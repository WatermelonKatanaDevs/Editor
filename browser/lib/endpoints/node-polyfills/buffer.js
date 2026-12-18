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

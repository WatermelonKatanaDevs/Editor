'use strict';

module.exports = (function() {
        const module = { exports: {} };
        const exports = module.exports;

        // Simple hashing fallback for browser environments
        function simpleHash(str) {
          let hash = 0;
          for (let i = 0; i < str.length; i++) {
            const char = str.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash |= 0; // Convert to 32bit integer
          }
          return Math.abs(hash).toString(16);
        }

        function Hash(algorithm) {
          this.algorithm = algorithm;
          this.buffer = [];
        }

        Hash.prototype.update = function(data) {
          if (data) {
            if (typeof data !== 'string') {
              data = new TextDecoder().decode(data);
            }
            this.buffer.push(data);
          }
          return this;
        };

        Hash.prototype.digest = function(encoding) {
          const combined = this.buffer.join('');
          const rawHash = simpleHash(combined);
          
          // Pad out to resemble standard hex output length
          const hex = (rawHash + '1234567890abcdef1234567890abcdef').slice(0, 32);

          if (encoding === 'base64') {
            try {
              return btoa(hex);
            } catch (e) {
              return hex;
            }
          }
          return hex;
        };

        exports.createHash = function(algorithm) {
          return new Hash(algorithm || 'sha1');
        };

        exports.createHmac = function(algorithm, key) {
          return exports.createHash(algorithm);
        };

        exports.randomBytes = function(size, callback) {
          const bytes = new Uint8Array(size);
          if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
            crypto.getRandomValues(bytes);
          } else {
            for (let i = 0; i < size; i++) {
              bytes[i] = Math.floor(Math.random() * 256);
            }
          }

          if (callback) {
            callback(null, bytes);
            return;
          }

          // Support Node's buffer/object output wrapper if needed
          return {
            toString: (enc) => {
              let hex = Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
              return enc === 'base64' ? btoa(hex) : hex;
            },
            buffer: bytes
          };
        };

        exports.randomFillSync = function(buffer, offset, size) {
          const target = buffer.subarray ? buffer.subarray(offset, offset + size) : buffer;
          if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
            crypto.getRandomValues(target);
          }
          return buffer;
        };

        return module.exports;
      })();

const cryptoModule = module.exports;
cryptoModule.webcrypto = globalThis.crypto;
cryptoModule.randomUUID ||= () => {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return hex.slice(0,8) + '-' + hex.slice(8,12) + '-' + hex.slice(12,16) + '-' + hex.slice(16,20) + '-' + hex.slice(20);
};

// Attach the runtime's secure randomness and synchronous digest implementations
// to the existing crypto object so previously captured references remain valid.
function applyTo(targetCrypto) {
  if (!targetCrypto || typeof targetCrypto !== 'object') {
    throw new TypeError('A runtime crypto object is required.');
  }
  const cryptoModule = targetCrypto;
  const BufferClass = require('buffer').Buffer;
  const util = require('util');

  (function addRandomBytesAndFill() {
    // Correctly reject algorithms the browser layer cannot synchronously emulate.
      const cryptoModule = targetCrypto;
      if (cryptoModule) {
        cryptoModule.randomBytes = function(size, callback) {
          const output = BufferClass.alloc(size);
          if (!globalThis.crypto?.getRandomValues) throw new Error('Secure random generation is unavailable.');
          for (let offset = 0; offset < output.length; offset += 65536) {
            globalThis.crypto.getRandomValues(output.subarray(offset, Math.min(offset + 65536, output.length)));
          }
          if (callback) { queueMicrotask(() => callback(null, output)); return; }
          return output;
        };
        function getRandomFillBytes(buffer, offset, size) {
          const isArrayBuffer = buffer instanceof ArrayBuffer;
          const isView = ArrayBuffer.isView(buffer);
          if (!isArrayBuffer && !isView) {
            const error = new TypeError('The "buffer" argument must be an ArrayBuffer or an instance of TypedArray or DataView.');
            error.code = 'ERR_INVALID_ARG_TYPE';
            throw error;
          }

          const isDataView = isView && Object.prototype.toString.call(buffer) === '[object DataView]';
          const isTypedArray = isView && !isDataView;
          const unitSize = isTypedArray ? buffer.BYTES_PER_ELEMENT : 1;
          const length = isTypedArray ? buffer.length : buffer.byteLength;
          if (length * unitSize > 0x7fffffff) {
            const error = new RangeError('"buffer" exceeds the maximum supported size.');
            error.code = 'ERR_OUT_OF_RANGE';
            throw error;
          }
          const start = offset === undefined ? 0 : offset;
          if (!Number.isInteger(start) || start < 0 || start > length) {
            const error = new RangeError('"offset" is out of range.');
            error.code = 'ERR_OUT_OF_RANGE';
            throw error;
          }

          const count = size === undefined ? length - start : size;
          if (!Number.isInteger(count) || count < 0 || count > length - start) {
            const error = new RangeError('"size" is out of range.');
            error.code = 'ERR_OUT_OF_RANGE';
            throw error;
          }

          const byteOffset = start * unitSize;
          const byteLength = count * unitSize;
          if (byteLength > 0x7fffffff) {
            const error = new RangeError('"size" exceeds the maximum supported size.');
            error.code = 'ERR_OUT_OF_RANGE';
            throw error;
          }

          return isArrayBuffer
            ? new Uint8Array(buffer, byteOffset, byteLength)
            : new Uint8Array(buffer.buffer, buffer.byteOffset + byteOffset, byteLength);
        }

        cryptoModule.randomFillSync = function(buffer, offset, size) {
          const bytes = getRandomFillBytes(buffer, offset, size);
          if (!globalThis.crypto?.getRandomValues) throw new Error('Secure random generation is unavailable.');
          for (let position = 0; position < bytes.length; position += 65536) {
            globalThis.crypto.getRandomValues(bytes.subarray(position, Math.min(position + 65536, bytes.length)));
          }
          return buffer;
        };
        cryptoModule.createHash = cryptoModule.createHmac = function() {
          const error = new Error('Synchronous Node hash and HMAC APIs are not implemented. Use crypto.subtle.digest() for asynchronous hashing.');
          error.code = 'ERR_CRYPTO_UNSUPPORTED_OPERATION';
          throw error;
        };
      }

  })();

  (function addWebCryptoMetadata() {
          // Native browser crypto is secure; never substitute a fake digest.
      if (cryptoModule) {
        cryptoModule.webcrypto = globalThis.crypto;
        cryptoModule.randomUUID ||= () => {
          if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
          const bytes = new Uint8Array(16);
          globalThis.crypto.getRandomValues(bytes);
          bytes[6] = (bytes[6] & 15) | 64;
          bytes[8] = (bytes[8] & 63) | 128;
          const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
          return hex.slice(0,8) + '-' + hex.slice(8,12) + '-' + hex.slice(12,16) + '-' + hex.slice(16,20) + '-' + hex.slice(20);
        };
      }

  })();

  // Real synchronous hashes and HMAC for the common Node crypto algorithms.
    (function implementCommonCryptoHashes() {
      const cryptoModule = targetCrypto;
      const BufferClass = require('buffer').Buffer;
      const util = require('util');
      const PROMISIFY = util.promisify?.custom || Symbol.for('nodejs.util.promisify.custom');

      function toBytes(value, encoding) {
        if (typeof value === 'string') return BufferClass.from(value, encoding || 'utf8');
        if (value instanceof ArrayBuffer) return BufferClass.from(new Uint8Array(value));
        if (ArrayBuffer.isView(value)) return BufferClass.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
        if (Array.isArray(value)) return BufferClass.from(value);
        throw new TypeError('Data must be a string, Buffer, ArrayBuffer, or TypedArray.');
      }

      function paddedBytes(input, littleEndianLength = false) {
        const length = Math.ceil((input.length + 9) / 64) * 64;
        const bytes = new Uint8Array(length);
        bytes.set(input);
        bytes[input.length] = 0x80;
        const bitLength = BigInt(input.length) * 8n;
        for (let index = 0; index < 8; index++) {
          const shift = BigInt(littleEndianLength ? index : 7 - index) * 8n;
          bytes[length - 8 + index] = Number((bitLength >> shift) & 255n);
        }
        return bytes;
      }

      function wordsToBytes(words, littleEndian = false) {
        const output = new Uint8Array(words.length * 4);
        for (let index = 0; index < words.length; index++) {
          const value = words[index] >>> 0;
          const offset = index * 4;
          if (littleEndian) {
            output[offset] = value & 255;
            output[offset + 1] = (value >>> 8) & 255;
            output[offset + 2] = (value >>> 16) & 255;
            output[offset + 3] = (value >>> 24) & 255;
          } else {
            output[offset] = (value >>> 24) & 255;
            output[offset + 1] = (value >>> 16) & 255;
            output[offset + 2] = (value >>> 8) & 255;
            output[offset + 3] = value & 255;
          }
        }
        return output;
      }

      function sha1(input) {
        const bytes = paddedBytes(input);
        const state = new Uint32Array([0x67452301,0xefcdab89,0x98badcfe,0x10325476,0xc3d2e1f0]);
        const schedule = new Uint32Array(80);
        const rotateLeft = (value, count) => (value << count) | (value >>> (32 - count));
        for (let offset = 0; offset < bytes.length; offset += 64) {
          for (let index = 0; index < 16; index++) {
            const at = offset + index * 4;
            schedule[index] = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
          }
          for (let index = 16; index < 80; index++) {
            schedule[index] = rotateLeft(schedule[index - 3] ^ schedule[index - 8] ^ schedule[index - 14] ^ schedule[index - 16], 1) >>> 0;
          }
          let a = state[0], b = state[1], c = state[2], d = state[3], e = state[4];
          for (let index = 0; index < 80; index++) {
            let f, k;
            if (index < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
            else if (index < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
            else if (index < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
            else { f = b ^ c ^ d; k = 0xca62c1d6; }
            const temp = (rotateLeft(a, 5) + f + e + k + schedule[index]) >>> 0;
            e = d; d = c; c = rotateLeft(b, 30) >>> 0; b = a; a = temp;
          }
          state[0] = (state[0] + a) >>> 0;
          state[1] = (state[1] + b) >>> 0;
          state[2] = (state[2] + c) >>> 0;
          state[3] = (state[3] + d) >>> 0;
          state[4] = (state[4] + e) >>> 0;
        }
        return wordsToBytes(state);
      }

      const SHA256_K = new Uint32Array([
        0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
        0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
        0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
        0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
        0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
        0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
        0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
        0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
      ]);

      function sha256(input) {
        const bytes = paddedBytes(input);
        const state = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
        const schedule = new Uint32Array(64);
        const rotateRight = (value, count) => (value >>> count) | (value << (32 - count));
        for (let offset = 0; offset < bytes.length; offset += 64) {
          for (let index = 0; index < 16; index++) {
            const at = offset + index * 4;
            schedule[index] = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
          }
          for (let index = 16; index < 64; index++) {
            const x = schedule[index - 15], y = schedule[index - 2];
            const small0 = rotateRight(x, 7) ^ rotateRight(x, 18) ^ (x >>> 3);
            const small1 = rotateRight(y, 17) ^ rotateRight(y, 19) ^ (y >>> 10);
            schedule[index] = (schedule[index - 16] + small0 + schedule[index - 7] + small1) >>> 0;
          }
          let [a,b,c,d,e,f,g,h] = state;
          for (let index = 0; index < 64; index++) {
            const big1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
            const choose = (e & f) ^ (~e & g);
            const t1 = (h + big1 + choose + SHA256_K[index] + schedule[index]) >>> 0;
            const big0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
            const majority = (a & b) ^ (a & c) ^ (b & c);
            const t2 = (big0 + majority) >>> 0;
            h = g; g = f; f = e; e = (d + t1) >>> 0;
            d = c; c = b; b = a; a = (t1 + t2) >>> 0;
          }
          state[0] = (state[0] + a) >>> 0; state[1] = (state[1] + b) >>> 0;
          state[2] = (state[2] + c) >>> 0; state[3] = (state[3] + d) >>> 0;
          state[4] = (state[4] + e) >>> 0; state[5] = (state[5] + f) >>> 0;
          state[6] = (state[6] + g) >>> 0; state[7] = (state[7] + h) >>> 0;
        }
        return wordsToBytes(state);
      }

      const MD5_SHIFT = [
        7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,
        5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,
        4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,
        6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21
      ];
      const MD5_K = new Uint32Array(Array.from({ length: 64 }, (_, index) =>
        Math.floor(Math.abs(Math.sin(index + 1)) * 0x100000000) >>> 0
      ));

      function md5(input) {
        const bytes = paddedBytes(input, true);
        const state = new Uint32Array([0x67452301,0xefcdab89,0x98badcfe,0x10325476]);
        const rotateLeft = (value, count) => (value << count) | (value >>> (32 - count));
        for (let offset = 0; offset < bytes.length; offset += 64) {
          const words = new Uint32Array(16);
          for (let index = 0; index < 16; index++) {
            const at = offset + index * 4;
            words[index] = (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
          }
          let [a,b,c,d] = state;
          for (let index = 0; index < 64; index++) {
            let f, g;
            if (index < 16) { f = (b & c) | (~b & d); g = index; }
            else if (index < 32) { f = (d & b) | (~d & c); g = (5 * index + 1) % 16; }
            else if (index < 48) { f = b ^ c ^ d; g = (3 * index + 5) % 16; }
            else { f = c ^ (b | ~d); g = (7 * index) % 16; }
            const oldD = d;
            d = c;
            c = b;
            const sum = (a + f + MD5_K[index] + words[g]) >>> 0;
            b = (b + rotateLeft(sum, MD5_SHIFT[index])) >>> 0;
            a = oldD;
          }
          state[0] = (state[0] + a) >>> 0;
          state[1] = (state[1] + b) >>> 0;
          state[2] = (state[2] + c) >>> 0;
          state[3] = (state[3] + d) >>> 0;
        }
        return wordsToBytes(state, true);
      }

      function normalizeAlgorithm(algorithm) {
        const name = String(algorithm || 'sha256').toLowerCase().replace(/[-_]/g, '');
        if (name === 'sha' || name === 'sha1') return 'sha1';
        if (name === 'sha256') return 'sha256';
        if (name === 'md5') return 'md5';
        const error = new Error('Digest method not supported: ' + algorithm);
        error.code = 'ERR_OSSL_EVP_UNSUPPORTED';
        throw error;
      }

      function digestBytes(algorithm, bytes) {
        if (algorithm === 'sha1') return sha1(bytes);
        if (algorithm === 'sha256') return sha256(bytes);
        return md5(bytes);
      }

      class Hash {
        constructor(algorithm) {
          this.algorithm = normalizeAlgorithm(algorithm);
          this.chunks = [];
          this.finalized = false;
        }
        update(data, encoding) {
          if (this.finalized) {
            const error = new Error('Digest already called');
            error.code = 'ERR_CRYPTO_HASH_FINALIZED';
            throw error;
          }
          this.chunks.push(toBytes(data, encoding));
          return this;
        }
        digest(encoding) {
          if (this.finalized) {
            const error = new Error('Digest already called');
            error.code = 'ERR_CRYPTO_HASH_FINALIZED';
            throw error;
          }
          this.finalized = true;
          const input = BufferClass.concat(this.chunks);
          const output = BufferClass.from(digestBytes(this.algorithm, input));
          return encoding ? output.toString(encoding) : output;
        }
        copy() {
          if (this.finalized) {
            const error = new Error('Cannot copy a finalized hash');
            error.code = 'ERR_CRYPTO_HASH_FINALIZED';
            throw error;
          }
          const clone = new Hash(this.algorithm);
          clone.chunks = this.chunks.map(chunk => BufferClass.from(chunk));
          return clone;
        }
      }

      class Hmac {
        constructor(algorithm, key) {
          this.algorithm = normalizeAlgorithm(algorithm);
          let keyBytes = toBytes(key);
          if (keyBytes.length > 64) keyBytes = digestBytes(this.algorithm, keyBytes);
          const normalizedKey = new Uint8Array(64);
          normalizedKey.set(keyBytes);
          this.innerPad = new Uint8Array(64);
          this.outerPad = new Uint8Array(64);
          for (let index = 0; index < 64; index++) {
            this.innerPad[index] = normalizedKey[index] ^ 0x36;
            this.outerPad[index] = normalizedKey[index] ^ 0x5c;
          }
          this.chunks = [];
          this.finalized = false;
        }
        update(data, encoding) {
          if (this.finalized) {
            const error = new Error('Digest already called');
            error.code = 'ERR_CRYPTO_HASH_FINALIZED';
            throw error;
          }
          this.chunks.push(toBytes(data, encoding));
          return this;
        }
        digest(encoding) {
          if (this.finalized) {
            const error = new Error('Digest already called');
            error.code = 'ERR_CRYPTO_HASH_FINALIZED';
            throw error;
          }
          this.finalized = true;
          const inner = BufferClass.concat([this.innerPad, ...this.chunks]);
          const innerDigest = digestBytes(this.algorithm, inner);
          const outer = BufferClass.concat([this.outerPad, innerDigest]);
          const output = BufferClass.from(digestBytes(this.algorithm, outer));
          return encoding ? output.toString(encoding) : output;
        }
      }

      cryptoModule.createHash = algorithm => new Hash(algorithm);
      cryptoModule.createHmac = (algorithm, key) => new Hmac(algorithm, key);
      cryptoModule.getHashes = () => ['md5','sha','sha1','sha256'];
      cryptoModule.getCiphers = () => [];
      cryptoModule.timingSafeEqual = function(left, right) {
        const a = toBytes(left), b = toBytes(right);
        if (a.length !== b.length) {
          const error = new RangeError('Input buffers must have the same byte length');
          error.code = 'ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH';
          throw error;
        }
        let difference = 0;
        for (let index = 0; index < a.length; index++) difference |= a[index] ^ b[index];
        return difference === 0;
      };
      cryptoModule.randomFill = function(buffer, offset, size, callback) {
        if (typeof offset === 'function') {
          callback = offset;
          offset = undefined;
          size = undefined;
        } else if (typeof size === 'function') {
          callback = size;
          size = undefined;
        }
        if (typeof callback !== 'function') {
          const error = new TypeError('The "callback" argument must be of type function.');
          error.code = 'ERR_INVALID_ARG_TYPE';
          throw error;
        }

        queueMicrotask(() => {
          let result;
          try {
            result = cryptoModule.randomFillSync(buffer, offset, size);
          } catch (error) {
            callback(error);
            return;
          }
          callback(null, result);
        });
      };
      cryptoModule.randomFill[PROMISIFY] = (buffer, offset, size) =>
        new Promise((resolve, reject) => {
          cryptoModule.randomFill(buffer, offset, size, (error, result) => error ? reject(error) : resolve(result));
        });
      cryptoModule.randomInt = function(min, max, callback) {
        if (typeof max === 'function') { callback = max; max = min; min = 0; }
        if (max === undefined) { max = min; min = 0; }
        min = Number(min); max = Number(max);
        if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || max <= min || max - min > 0x100000000) {
          throw new RangeError('The "min" and "max" arguments must define a positive safe-integer range no larger than 2^32.');
        }
        const range = max - min;
        const limit = Math.floor(0x100000000 / range) * range;
        let value;
        do {
          const bytes = cryptoModule.randomBytes(4);
          value = (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0;
        } while (value >= limit);
        const result = min + (value % range);
        if (callback) { queueMicrotask(() => callback(null, result)); return; }
        return result;
      };

      cryptoModule.pbkdf2 = function(password, salt, iterations, keyLength, digest, callback) {
        if (typeof digest === 'function') { callback = digest; digest = 'sha256'; }
        const algorithm = normalizeAlgorithm(digest || 'sha1');
        const work = async () => {
          if (!globalThis.crypto?.subtle) throw new Error('Web Crypto PBKDF2 is unavailable in this browser.');
          const key = await globalThis.crypto.subtle.importKey(
            'raw',
            toBytes(password),
            'PBKDF2',
            false,
            ['deriveBits']
          );
          const bits = await globalThis.crypto.subtle.deriveBits({
            name: 'PBKDF2',
            salt: toBytes(salt),
            iterations: Number(iterations),
            hash: algorithm.toUpperCase().replace('SHA', 'SHA-')
          }, key, Number(keyLength) * 8);
          return BufferClass.from(new Uint8Array(bits));
        };
        if (callback) { work().then(value => callback(null, value), callback); return; }
        return work();
      };
      cryptoModule.pbkdf2Sync = function() {
        const error = new Error('pbkdf2Sync() is unavailable in the browser runtime. Use the asynchronous pbkdf2() API.');
        error.code = 'ERR_CRYPTO_SYNC_UNAVAILABLE';
        throw error;
      };
      cryptoModule.scrypt = cryptoModule.scryptSync = function() {
        const error = new Error('scrypt is not implemented by the browser crypto APIs.');
        error.code = 'ERR_CRYPTO_UNSUPPORTED_OPERATION';
        throw error;
      };
      cryptoModule.createCipher = cryptoModule.createCipheriv =
        cryptoModule.createDecipher = cryptoModule.createDecipheriv = function() {
          const error = new Error('Synchronous cipher APIs are unavailable in this browser runtime.');
          error.code = 'ERR_CRYPTO_UNSUPPORTED_OPERATION';
          throw error;
        };
      cryptoModule.KeyObject ||= class KeyObject {
        constructor() {
          const error = new Error('Node KeyObject is not available in the browser crypto compatibility layer.');
          error.code = 'ERR_CRYPTO_UNSUPPORTED_OPERATION';
          throw error;
        }
      };
    })();


    

  Object.assign(module.exports, targetCrypto);
  return targetCrypto;
}

module.exports.applyTo = applyTo;


// Apply crypto compatibility to this module's own exports.
applyTo(module.exports);
delete module.exports.applyTo;

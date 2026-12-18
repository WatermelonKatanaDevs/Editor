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

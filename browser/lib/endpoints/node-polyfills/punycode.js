'use strict';

module.exports = (function() {
        const module = { exports: {} };
        const exports = module.exports;

        // Basic ASCII/Unicode fallback converters
        exports.decode = function(input) {
          return input;
        };

        exports.encode = function(input) {
          return input;
        };

        exports.toUnicode = function(input) {
          return input;
        };

        exports.toASCII = function(input) {
          return input;
        };

        exports.ucs2 = {
          decode: function(string) {
            const output = [];
            let counter = 0;
            while (counter < string.length) {
              const value = string.charCodeAt(counter++);
              if (value >= 0xD800 && value <= 0xDBFF && counter < string.length) {
                const extra = string.charCodeAt(counter++);
                if ((extra & 0xFC00) === 0xDC00) {
                  output.push(((value & 0x3FF) << 10) + (extra & 0x3FF) + 0x10000);
                } else {
                  output.push(value);
                  counter--;
                }
              } else {
                output.push(value);
              }
            }
            return output;
          },
          encode: function(array) {
            return String.fromCodePoint(...array);
          }
        };

        exports.version = '2.1.1';

        return module.exports;
      })();

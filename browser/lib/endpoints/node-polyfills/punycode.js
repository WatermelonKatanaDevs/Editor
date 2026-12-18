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

const punycode = module.exports;
              const BASE = 36, TMIN = 1, TMAX = 26, SKEW = 38, DAMP = 700, INITIAL_BIAS = 72, INITIAL_N = 128;
              const adapt = (deltaValue, pointCount, firstTime) => {
                let delta = firstTime ? Math.floor(deltaValue / DAMP) : Math.floor(deltaValue / 2);
                delta += Math.floor(delta / pointCount);
                let k = 0;
                while (delta > Math.floor(((BASE - TMIN) * TMAX) / 2)) {
                  delta = Math.floor(delta / (BASE - TMIN));
                  k += BASE;
                }
                return k + Math.floor(((BASE - TMIN + 1) * delta) / (delta + SKEW));
              };
              const digitToBasic = digit => String.fromCharCode(digit + 22 + 75 * (digit < 26));
              const basicToDigit = code => {
                if (code >= 48 && code <= 57) return code - 22;
                if (code >= 65 && code <= 90) return code - 65;
                if (code >= 97 && code <= 122) return code - 97;
                return BASE;
              };
              punycode.encode = function(input) {
                const points = Array.from(String(input), character => character.codePointAt(0));
                let output = points.filter(point => point < 0x80).map(point => String.fromCharCode(point)).join('');
                const basicLength = output.length;
                let handled = basicLength;
                let n = INITIAL_N;
                let delta = 0;
                let bias = INITIAL_BIAS;
                if (basicLength && handled < points.length) output += '-';
                while (handled < points.length) {
                  let minimum = Infinity;
                  for (const point of points) if (point >= n && point < minimum) minimum = point;
                  if (!Number.isFinite(minimum)) throw new RangeError('Invalid Punycode input.');
                  delta += (minimum - n) * (handled + 1);
                  n = minimum;
                  for (const point of points) {
                    if (point < n) delta++;
                    if (point !== n) continue;
                    let q = delta;
                    for (let k = BASE; ; k += BASE) {
                      const threshold = k <= bias ? TMIN : (k >= bias + TMAX ? TMAX : k - bias);
                      if (q < threshold) break;
                      const code = threshold + ((q - threshold) % (BASE - threshold));
                      output += digitToBasic(code);
                      q = Math.floor((q - threshold) / (BASE - threshold));
                    }
                    output += digitToBasic(q);
                    bias = adapt(delta, handled + 1, handled === basicLength);
                    delta = 0;
                    handled++;
                  }
                  delta++;
                  n++;
                }
                return output;
              };
              punycode.decode = function(input) {
                const value = String(input);
                const output = [];
                const delimiter = value.lastIndexOf('-');
                let index = 0;
                if (delimiter >= 0) {
                  for (let cursor = 0; cursor < delimiter; cursor++) output.push(value.charCodeAt(cursor));
                  index = delimiter + 1;
                }
                let n = INITIAL_N, bias = INITIAL_BIAS, insertion = 0;
                while (index < value.length) {
                  const oldInsertion = insertion;
                  let weight = 1;
                  for (let k = BASE; ; k += BASE) {
                    if (index >= value.length) throw new RangeError('Invalid Punycode input.');
                    const digit = basicToDigit(value.charCodeAt(index++));
                    if (digit >= BASE) throw new RangeError('Invalid Punycode input.');
                    insertion += digit * weight;
                    const threshold = k <= bias ? TMIN : (k >= bias + TMAX ? TMAX : k - bias);
                    if (digit < threshold) break;
                    weight *= BASE - threshold;
                  }
                  const count = output.length + 1;
                  bias = adapt(insertion - oldInsertion, count, oldInsertion === 0);
                  n += Math.floor(insertion / count);
                  insertion %= count;
                  if (n > 0x10ffff) throw new RangeError('Invalid Punycode code point.');
                  output.splice(insertion, 0, n);
                  insertion++;
                }
                return String.fromCodePoint(...output);
              };
              punycode.toASCII = function(domain) {
                return String(domain).split('.').map(label =>
                  /[^\x00-\x7f]/.test(label) ? 'xn--' + punycode.encode(label) : label
                ).join('.');
              };
              punycode.toUnicode = function(domain) {
                return String(domain).split('.').map(label =>
                  /^xn--/i.test(label) ? punycode.decode(label.slice(4)) : label
                ).join('.');
              };


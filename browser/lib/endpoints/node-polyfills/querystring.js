'use strict';

const querystring = {};

const decodePart = value => {
  try {
    return decodeURIComponent(String(value).replace(/\+/g, ' '));
  } catch (_) {
    return String(value).replace(/\+/g, ' ').replace(/%(?![0-9a-fA-F]{2})/g, '%25')
      .replace(/%[0-9a-fA-F]{2}/g, escapeSequence => {
        try {
          return decodeURIComponent(escapeSequence);
        } catch (_) {
          return escapeSequence;
        }
      });
  }
};

querystring.escape = value => encodeURIComponent(String(value));
querystring.unescape = decodePart;

querystring.parse = function(input, separator = '&', equals = '=', options = {}) {
  const result = Object.create(null);
  if (typeof input !== 'string' || !input) return result;

  const maxKeys = options && Number.isFinite(options.maxKeys) ? options.maxKeys : 1000;
  const pairs = input.split(separator);
  const count = maxKeys > 0 ? Math.min(pairs.length, maxKeys) : pairs.length;

  for (let index = 0; index < count; index++) {
    const pair = pairs[index];
    if (!pair) continue;

    const splitAt = pair.indexOf(equals);
    const key = decodePart(splitAt < 0 ? pair : pair.slice(0, splitAt));
    const value = decodePart(splitAt < 0 ? '' : pair.slice(splitAt + equals.length));

    if (Object.prototype.hasOwnProperty.call(result, key)) {
      if (!Array.isArray(result[key])) result[key] = [result[key]];
      result[key].push(value);
    } else {
      result[key] = value;
    }
  }

  return result;
};

querystring.stringify = function(value, separator = '&', equals = '=', options = {}) {
  if (value == null || typeof value !== 'object') return '';

  const encode = options && typeof options.encodeURIComponent === 'function'
    ? options.encodeURIComponent
    : querystring.escape;
  const parts = [];

  for (const key of Object.keys(value)) {
    const values = Array.isArray(value[key]) ? value[key] : [value[key]];
    for (const item of values) {
      if (item === undefined) continue;
      parts.push(encode(key) + equals + encode(item == null ? '' : String(item)));
    }
  }

  return parts.join(separator);
};

querystring.encode = querystring.stringify;
querystring.decode = querystring.parse;

module.exports = querystring;

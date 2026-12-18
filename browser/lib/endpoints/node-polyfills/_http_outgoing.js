'use strict';

const Stream = require('stream');
const {
  validateHeaderName,
  validateHeaderValue,
  normalizeHeaderName
} = require('_http_common');

class OutgoingMessage extends Stream.Writable {
  constructor(options = {}) {
    super(options);

    this._headers = Object.create(null);
    this.headersSent = false;
  }

  setHeader(name, value) {
    validateHeaderName(name);
    validateHeaderValue(name, value);
    this._headers[normalizeHeaderName(name)] = value;
    return this;
  }

  getHeader(name) {
    return this._headers[normalizeHeaderName(name)];
  }

  getHeaders() {
    return { ...this._headers };
  }

  getHeaderNames() {
    return Object.keys(this._headers);
  }

  hasHeader(name) {
    return Object.prototype.hasOwnProperty.call(this._headers, normalizeHeaderName(name));
  }

  removeHeader(name) {
    delete this._headers[normalizeHeaderName(name)];
  }

  appendHeader(name, value) {
    validateHeaderName(name);
    validateHeaderValue(name, value);

    const key = normalizeHeaderName(name);
    const current = this._headers[key];
    this._headers[key] = current === undefined
      ? value
      : (Array.isArray(current) ? current : [current]).concat(value);
    return this;
  }

  flushHeaders() {
    this.headersSent = true;
    return this;
  }
}

module.exports = {
  OutgoingMessage
};

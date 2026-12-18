'use strict';

const EventEmitter = require('events');
const Stream = require('stream');
const BufferClass = require('buffer').Buffer;

class IncomingMessage extends Stream.Readable {
  _read() {}

  constructor(url, method = 'GET', headers = {}, body = null, deferBodyEnd = false) {
    super({ autoDestroy: true });

    this.url = url || '/';
    this.method = method.toUpperCase();
    this.headers = {};

    if (headers) {
      for (const name of Object.keys(headers)) {
        this.headers[name.toLowerCase()] = headers[name];
      }
    }

    this.rawHeaders = [];
    this.statusCode = 200;
    this.statusMessage = 'OK';

    // Express and body-parser inspect both socket and connection.
    this.connection = new EventEmitter();
    this.connection.readable = true;
    this.connection.writable = true;
    this.socket = this.connection;

    this.complete = false;
    this.upgrade = false;

    // The browser transport constructs the request before the application has
    // attached data/end listeners. Defer delivery to preserve that ordering.
    const payload = body === null || body === undefined
      ? null
      : (body instanceof ArrayBuffer || ArrayBuffer.isView(body) || BufferClass.isBuffer(body)
        ? BufferClass.from(body)
        : (typeof body === 'object' ? JSON.stringify(body) : String(body)));

    if (!deferBodyEnd) {
      setTimeout(() => {
        if (this.destroyed) return;
        if (payload !== null) this.push(payload);
        this.push(null);
        this.complete = true;
      }, 0);
    }
  }
}

module.exports = {
  IncomingMessage
};

'use strict';

const runtimeBridge = require('editor:runtime-bridge');
const EventEmitter = require('events');
const BufferClass = require('buffer').Buffer;
const {
  STATUS_CODES,
  createWebHeaders,
  isBodyAllowed
} = require('_http_common');
const { IncomingMessage } = require('_http_incoming');
const { OutgoingMessage } = require('_http_outgoing');

class Server extends EventEmitter {
  constructor(requestListener) {
    super();

    if (requestListener) this.on('request', requestListener);
    this.listening = false;
    this.timeout = 0;
  }

  listen(port, host, callback) {
    const listenCallback = typeof port === 'function'
      ? port
      : (typeof host === 'function' ? host : callback);
    const portNumber = typeof port === 'number' || typeof port === 'string'
      ? String(port)
      : '3000';

    this.listening = true;
    this._port = Number(portNumber) || 3000;
    runtimeBridge.serverRegistry.register(portNumber, this);

    try {
      runtimeBridge.events.dispatch('serverstart', this, portNumber);
    } catch (_) {}

    if (listenCallback) listenCallback();
    return this;
  }

  close(callback) {
    const ports = runtimeBridge.serverRegistry.unregister(this);
    this.listening = false;

    try {
      runtimeBridge.events.dispatch('serverclose', this, ports[0] ?? null);
    } catch (_) {}

    if (callback) callback();
    return this;
  }

  address() {
    return this.listening
      ? { port: this._port || 3000, family: 'IPv4', address: '127.0.0.1' }
      : null;
  }

  setTimeout(milliseconds, callback) {
    this.timeout = Math.max(0, Number(milliseconds) || 0);
    if (callback) this.on('timeout', callback);
    return this;
  }

  closeAllConnections() {
    this.close();
  }

  closeIdleConnections() {}
}

class ServerResponse extends OutgoingMessage {
  constructor(onComplete) {
    super();

    this._onComplete = onComplete;
    this.statusCode = 200;
    this.statusMessage = 'OK';
    this._response = null;
    this._bodyController = null;
    this._pendingWriteCallbacks = [];
    this._responseCancelled = false;

    // Express and finalhandler inspect both socket and connection.
    this.connection = new EventEmitter();
    this.connection.writable = true;
    this.connection.readable = true;
    this.socket = this.connection;

    this.finished = false;
  }

  writeHead(statusCode, statusMessage, headers) {
    if (statusMessage !== null && typeof statusMessage === 'object') {
      headers = statusMessage;
      statusMessage = STATUS_CODES[statusCode] || 'OK';
    }

    this.statusCode = statusCode;
    this.statusMessage = statusMessage || STATUS_CODES[statusCode] || 'OK';

    if (headers) {
      for (const [name, value] of Object.entries(headers)) {
        this.setHeader(name, value);
      }
    }

    this.headersSent = true;
    return this;
  }

  writeContinue(callback) {
    this.emit('continue');
    if (callback) callback();
    return this;
  }

  writeProcessing(callback) {
    this.emit('information', { statusCode: 102 });
    if (callback) callback();
    return this;
  }

  addTrailers(headers) {
    this._trailers = { ...(this._trailers || {}), ...headers };
    return this;
  }

  _ensureResponse() {
    if (this._response) return this._response;

    let body = null;
    if (isBodyAllowed(this.statusCode)) {
      const response = this;
      body = new ReadableStream({
        start(controller) {
          response._bodyController = controller;
        },
        pull() {
          const callbacks = response._pendingWriteCallbacks.splice(0);
          for (const callback of callbacks) callback();
        },
        cancel() {
          response._responseCancelled = true;
          response._bodyController = null;
          const callbacks = response._pendingWriteCallbacks.splice(0);
          for (const callback of callbacks) callback();
        }
      }, { highWaterMark: 0 });
    }

    this._response = new Response(body, {
      status: this.statusCode,
      statusText: this.statusMessage,
      headers: createWebHeaders(this._headers)
    });
    if (this._onComplete) this._onComplete(this._response);
    return this._response;
  }

  _write(chunk, encoding, callback) {
    try {
      if (this._responseCancelled) {
        const error = new Error('The HTTP response body was cancelled.');
        error.code = 'ERR_STREAM_DESTROYED';
        callback(error);
        return;
      }

      const bytes = typeof chunk === 'string'
        ? BufferClass.from(chunk, encoding || 'utf8')
        : BufferClass.from(chunk);

      this.headersSent = true;
      const response = this._ensureResponse();
      if (bytes.length && response.body && this._bodyController) {
        this._bodyController.enqueue(bytes);
        if (this._bodyController.desiredSize <= 0) {
          this._pendingWriteCallbacks.push(callback);
          return;
        }
      }
      callback();
    } catch (error) {
      callback(error);
    }
  }

  _destroy(error, callback) {
    const streamError = error || Object.assign(
      new Error('HTTP response was destroyed before completion.'),
      { code: 'ERR_STREAM_PREMATURE_CLOSE' }
    );

    if (this._bodyController) {
      try {
        this._bodyController.error(streamError);
      } catch (_) {}
      this._bodyController = null;
    }

    const callbacks = this._pendingWriteCallbacks.splice(0);
    for (const pendingCallback of callbacks) pendingCallback(streamError);
    callback(error);
  }

  _final(callback) {
    try {
      if (this.socket) this.socket.writable = false;

      const response = this._ensureResponse();
      if (response.body && this._bodyController) {
        this._bodyController.close();
        this._bodyController = null;
      }

      const callbacks = this._pendingWriteCallbacks.splice(0);
      for (const pendingCallback of callbacks) pendingCallback();
      callback();
    } catch (error) {
      callback(error);
    }
  }
}

function createServer(requestListener) {
  return new Server(requestListener);
}

module.exports = {
  Server,
  ServerResponse,
  createServer,
  IncomingMessage
};

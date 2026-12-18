'use strict';

const runtimeBridge = require('editor:runtime-bridge');

module.exports = (function() {
  const module = { exports: {} };
  const exports = module.exports;
  const EventEmitter = require('events');
  const Stream = require('stream');

  /**
   * Simulated Socket class bridging Node streams to WebSockets.
   */
  class Socket extends Stream.Duplex {
    constructor(options = {}) {
      super(options);
      this.connecting = false;
      this.remoteAddress = '127.0.0.1';
      this.remoteFamily = 'IPv4';
      this.remotePort = 3000;
      this.localAddress = '127.0.0.1';
      this.localFamily = 'IPv4';
      this.localPort = 80;
      this.bytesRead = 0;
      this.bytesWritten = 0;
      this.encrypted = false;

      this._ws = null;
      this._pendingWrites = [];
      this._socketTimeout = 0;
      this._socketTimeoutHandle = null;
    }

    connect(options, callback) {
      let port;
      let host;

      if (typeof options === 'number' || typeof options === 'string') {
        port = options;
        host = arguments[1];
        if (typeof host === 'function') {
          callback = host;
          host = 'localhost';
        }
      } else {
        const connectionOptions = options || {};
        port = connectionOptions.port;
        host = connectionOptions.host || 'localhost';
        callback = arguments[1] || callback;
      }

      this.remotePort = port;
      this.remoteAddress = host || '127.0.0.1';
      this.connecting = true;

      if (callback) this.once('connect', callback);

      // Map TCP connections to WebSockets so network interceptors can catch them.
      const protocol = String(port) === '443' || String(port) === '8443' ? 'wss:' : 'ws:';
      const wsUrl = protocol + '//' + this.remoteAddress + ':' + this.remotePort;
      this._ws = runtimeBridge.network.createWebSocket(wsUrl, 'tcp-tunnel');
      this._ws.binaryType = 'arraybuffer';

      const bindDomainCallback = handler => this.domain ? this.domain.bind(handler) : handler;

      this._ws.onopen = bindDomainCallback(() => {
        this.connecting = false;
        this._resetTimeout();
        this.emit('connect');

        while (this._pendingWrites.length > 0) {
          const { chunk, callback: writeCallback } = this._pendingWrites.shift();
          this._ws.send(chunk);
          if (writeCallback) writeCallback();
        }
      });

      this._ws.onmessage = bindDomainCallback(event => {
        let data = event.data;
        if (data instanceof ArrayBuffer) {
          data = typeof Buffer !== 'undefined' ? Buffer.from(data) : new Uint8Array(data);
        }
        this.bytesRead += data.length;
        this._resetTimeout();
        this.push(data);
      });

      this._ws.onclose = bindDomainCallback(() => {
        this._ws = null;
        this.destroy();
      });

      this._ws.onerror = bindDomainCallback(error => {
        this.emit('error', error);
      });

      return this;
    }

    _write(chunk, encoding, callback) {
      this.bytesWritten += chunk.length;
      this._resetTimeout();

      if (this._ws && runtimeBridge.network.isWebSocketOpen(this._ws)) {
        this._ws.send(chunk);
        if (callback) callback();
      } else {
        this._pendingWrites.push({ chunk, callback });
      }
    }

    _read(size) {
      // Data is pushed into the readable buffer reactively by the WebSocket.
    }

    setEncoding(encoding) {
      return super.setEncoding(encoding);
    }

    cork() {
      return super.cork();
    }

    uncork() {
      return super.uncork();
    }

    _resetTimeout() {
      if (this._socketTimeoutHandle !== null) {
        globalThis.clearTimeout(this._socketTimeoutHandle);
        this._socketTimeoutHandle = null;
      }

      if (this._socketTimeout > 0 && !this.destroyed) {
        this._socketTimeoutHandle = globalThis.setTimeout(() => {
          this._socketTimeoutHandle = null;
          if (!this.destroyed) this.emit('timeout');
        }, this._socketTimeout);
      }

      return this;
    }

    setTimeout(timeout, callback) {
      if (callback) this.on('timeout', callback);
      this._socketTimeout = Math.max(0, Number(timeout) || 0);
      return this._resetTimeout();
    }

    setNoDelay(noDelay) {
      return this;
    }

    setKeepAlive(enable, initialDelay) {
      return this;
    }

    address() {
      return {
        port: this.localPort,
        family: this.localFamily,
        address: this.localAddress
      };
    }

    destroy(error, callback) {
      if (this.destroyed) {
        if (callback) callback(error);
        return this;
      }

      const socket = this._ws;
      this._ws = null;

      if (this._socketTimeoutHandle !== null) {
        globalThis.clearTimeout(this._socketTimeoutHandle);
        this._socketTimeoutHandle = null;
      }

      const pendingWrites = this._pendingWrites.splice(0);
      for (const pending of pendingWrites) {
        if (pending.callback) {
          pending.callback(error || new Error('Socket closed before the write completed.'));
        }
      }

      const result = super.destroy(error, callback);
      if (socket && !runtimeBridge.network.isWebSocketClosed(socket)) socket.close();
      return result;
    }
  }

  /**
   * Simulated Server registered with the runtime bridge.
   */
  class Server extends EventEmitter {
    constructor(options, connectionListener) {
      super();

      if (typeof options === 'function') {
        connectionListener = options;
      }

      if (typeof connectionListener === 'function') {
        this.on('connection', connectionListener);
      }

      this.listening = false;
      this._port = null;
    }

    listen(port, host, callback) {
      const listenOptions = port !== null && typeof port === 'object'
        ? port
        : { port, host };
      const listenCallback = typeof port === 'function'
        ? port
        : (typeof host === 'function' ? host : callback);
      const requestedPort = listenOptions.port;
      const numericPort = Number(requestedPort);
      const portNumber = Number.isInteger(numericPort) &&
        numericPort > 0 && numericPort <= 65535
        ? numericPort
        : 3000;
      const portKey = String(portNumber);

      if (this.listening) {
        const error = new Error('Listen method has been called more than once without closing.');
        error.code = 'ERR_SERVER_ALREADY_LISTEN';
        throw error;
      }

      this._port = portNumber;
      this.listening = true;

      try {
        runtimeBridge.serverRegistry.register(portKey, this);
      } catch (error) {
        this.listening = false;
        this._port = null;
        throw error;
      }

      try {
        runtimeBridge.events.dispatch('serverstart', this, portKey);
      } catch (_) {}

      if (listenCallback) listenCallback();
      return this;
    }

    address() {
      return this.listening
        ? {
            port: this._port,
            family: 'IPv4',
            address: '127.0.0.1'
          }
        : null;
    }

    close(callback) {
      let ports;

      try {
        ports = runtimeBridge.serverRegistry.unregister(this);
      } finally {
        this.listening = false;
        this._port = null;
      }

      const closedPort = ports && ports.length > 0 ? ports[0] : null;
      try {
        runtimeBridge.events.dispatch('serverclose', this, closedPort);
      } catch (_) {}

      if (callback) callback();
      return this;
    }
  }

  function isIPv4(value) {
    if (typeof value !== 'string') return false;
    const parts = value.split('.');
    return parts.length === 4 && parts.every(part =>
      /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255
    );
  }

  function isIPv6(value) {
    if (typeof value !== 'string' || !value.includes(':') || value.includes(':::')) {
      return false;
    }

    let address = value.toLowerCase();
    if (address.includes('.')) {
      const separator = address.lastIndexOf(':');
      if (separator < 0 || !isIPv4(address.slice(separator + 1))) return false;
      address = address.slice(0, separator) + ':0:0';
    }

    const compressionIndex = address.indexOf('::');
    const compressed = compressionIndex >= 0;
    if (compressed && compressionIndex !== address.lastIndexOf('::')) return false;

    const parts = (compressed ? address.replace('::', ':__zero__:') : address)
      .split(':')
      .filter(part => part && part !== '__zero__');

    if (parts.some(part => !/^[0-9a-f]{1,4}$/.test(part))) return false;
    return compressed ? parts.length < 8 : parts.length === 8;
  }

  exports.Socket = Socket;
  exports.Server = Server;

  exports.createServer = function(options, connectionListener) {
    if (typeof options === 'function') {
      connectionListener = options;
      options = {};
    }
    return new Server(options, connectionListener);
  };

  exports.connect = function(...args) {
    const socket = new Socket();
    return socket.connect(...args);
  };
  exports.createConnection = exports.connect;

  exports.isIP = function(input) {
    return isIPv4(input) ? 4 : (isIPv6(input) ? 6 : 0);
  };
  exports.isIPv4 = input => exports.isIP(input) === 4;
  exports.isIPv6 = input => exports.isIP(input) === 6;

  return module.exports;
})();

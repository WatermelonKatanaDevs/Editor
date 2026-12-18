'use strict';

const runtimeBridge = require('editor:runtime-bridge');
module.exports = (function() {
        const module = { exports: {} };
        const exports = module.exports;
        const EventEmitter = require('events');
        const Stream = require('stream');

        /**
         * Simulated Socket class bridging Node streams to WebSockets
         */
        class Socket extends Stream.Duplex {
          constructor(options = {}) {
            super(options);
            this.connecting = false;
            this.remoteAddress = '127.0.0.1';
            this.remoteFamily = 'IPv4';
            this.remotePort = 3000;
            this.localAddress = '127.0.0.1';
            this.localPort = 80;
            this.bytesRead = 0;
            this.bytesWritten = 0;
            this.encrypted = false;
            
            this._ws = null;
            this._pendingWrites = [];
            this._socketTimeout = 0;
            this._socketTimeoutHandle = null;
          }

          connect(options, cb) {
            // Normalize arguments: connect(port, host, cb) vs connect(options, cb)
            let port, host;
            if (typeof options === 'number' || typeof options === 'string') {
              port = options;
              host = arguments[1];
              if (typeof host === 'function') {
                cb = host;
                host = 'localhost';
              }
            } else {
              port = options.port;
              host = options.host || 'localhost';
              cb = arguments[1] || cb;
            }

            this.remotePort = port;
            this.remoteAddress = host || '127.0.0.1';

            this.connecting = true;
            if (cb) this.once('connect', cb);

            // Map TCP connection to a WebSocket URL so networkInterceptors can catch it
            const protocol = (String(port) === '443' || String(port) === '8443') ? 'wss:' : 'ws:';
            const wsUrl = `${protocol}//${this.remoteAddress}:${this.remotePort}`;

            // Instantiate our InterceptableWebSocket
            this._ws = runtimeBridge.network.createWebSocket(wsUrl, 'tcp-tunnel');
            this._ws.binaryType = 'arraybuffer'; // Crucial for raw byte streams
            const bindDomainCallback = callback => this.domain ? this.domain.bind(callback) : callback;

            this._ws.onopen = bindDomainCallback(() => {
              this.connecting = false;
              this._resetTimeout();
              this.emit('connect');

              // Flush any data written while the connection was establishing
              while (this._pendingWrites.length > 0) {
                const { chunk, callback } = this._pendingWrites.shift();
                this._ws.send(chunk);
                if (callback) callback();
              }
            });

            this._ws.onmessage = bindDomainCallback((e) => {
              let data = e.data;
              if (data instanceof ArrayBuffer) {
                // Fallback to Uint8Array if Buffer isn't polyfilled globally
                data = typeof Buffer !== 'undefined' ? Buffer.from(data) : new Uint8Array(data);
              }
              this.bytesRead += data.length;
              this._resetTimeout();
              this.push(data); // Push into the Node stream readable buffer
            });

            this._ws.onclose = bindDomainCallback(() => {
              this._ws = null;
              this.destroy();
            });

            this._ws.onerror = bindDomainCallback((err) => {
              this.emit('error', err);
            });

            return this;
          }

          // Node Stream implementation for writing data
          _write(chunk, encoding, callback) {
            this.bytesWritten += chunk.length;
            this._resetTimeout();
            
            if (this._ws && runtimeBridge.network.isWebSocketOpen(this._ws)) {
              this._ws.send(chunk);
              if (callback) callback();
            } else {
              // Queue until connected
              this._pendingWrites.push({ chunk, callback });
            }
          }
          
          // Node Stream implementation for reading data (handled reactively via push)
          _read(size) {
            // No-op: Data is pushed to the stream buffer reactively from ws.onmessage
          }

          setEncoding(encoding) { return super.setEncoding(encoding); }

          cork() { return super.cork(); }
          uncork() { return super.uncork(); }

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
          setNoDelay(noDelay) { return this; }
          setKeepAlive(enable, initialDelay) { return this; }
          
          address() {
            return { port: this.localPort, family: this.localFamily, address: this.localAddress };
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
              if (pending.callback) pending.callback(error || new Error('Socket closed before the write completed.'));
            }
            const result = super.destroy(error, callback);
            if (socket && !runtimeBridge.network.isWebSocketClosed(socket)) socket.close();
            return result;
          }
        }

        /**
         * Simulated Server class
         */
        class Server extends EventEmitter {
          constructor(connectionListener) {
            super();
            if (connectionListener) {
              this.on('connection', connectionListener);
            }
            this.listening = false;
          }

          listen(port, host, callback) {
            const cb = typeof port === 'function' ? port : (typeof host === 'function' ? host : callback);
            const portNum = typeof port === 'number' || typeof port === 'string' ? String(port) : '3000';
            
            this.listening = true;
            runtimeBridge.serverRegistry.register(portNum, this);
            try { runtimeBridge.events.dispatch('serverstart', this, portNum); } catch (_) {}
            if (cb) cb();
            return this;
          }

          close(cb) {
            const ports = runtimeBridge.serverRegistry.unregister(this);
            this.listening = false;
            try { runtimeBridge.events.dispatch('serverclose', this, ports[0] ?? null); } catch (_) {}
            if (cb) cb();
            return this;
          }

          address() {
            return this.listening
              ? { port: this._port || 3000, family: 'IPv4', address: '127.0.0.1' }
              : null;
          }
        }

        exports.Socket = Socket;
        exports.Server = Server;

        exports.createServer = function(options, connectionListener) {
          if (typeof options === 'function') {
            connectionListener = options;
            options = {};
          }
          return new Server(connectionListener);
        };

        exports.connect = function(...args) {
          const socket = new Socket();
          return socket.connect(...args);
        };
        exports.createConnection = exports.connect;

        exports.isIP = function(input) {
          if (typeof input !== 'string') return 0;
          const parts = input.split('.');
          if (parts.length === 4 && parts.every(part => /^(0|[1-9]\\d{0,2})$/.test(part) && Number(part) <= 255)) return 4;
          if (!input.includes(':')) return 0;
          try {
            new URL('http://[' + input + ']/');
            return 6;
          } catch (_) { return 0; }
        };

        exports.isIPv4 = function(input) { return exports.isIP(input) === 4; };
        exports.isIPv6 = function(input) { return exports.isIP(input) === 6; };

        return module.exports;
      })();

(function() {
  
      const net = module.exports;
      const Socket = net.Socket;
      const Server = net.Server;
      if (Socket?.prototype) {
        Socket.prototype.localFamily ||= 'IPv4';
      }
      if (Server?.prototype) {
        const originalListen = Server.prototype.listen;
        Server.prototype.listen = function(port, host, callback) {
          const portValue = port && typeof port === 'object' ? port.port : port;
          this._port = Number(portValue) || 3000;
          return originalListen.call(this, port, host, callback);
        };
        Server.prototype.address = function() {
          return this.listening
            ? { port: this._port || 3000, family: 'IPv4', address: '127.0.0.1' }
            : null;
        };
        Server.prototype.close = function(callback) {
          const ports = runtimeBridge.serverRegistry.unregister(this);
          this.listening = false;
          try { runtimeBridge.events.dispatch('serverclose', this, ports[0] ?? null); } catch (_) {}
          if (callback) callback();
          return this;
        };
      }

      const isIPv4 = value => {
        if (typeof value !== 'string') return false;
        const parts = value.split('.');
        return parts.length === 4 && parts.every(part =>
          /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255
        );
      };
      const isIPv6 = value => {
        if (typeof value !== 'string' || !value.includes(':') || value.includes(':::')) return false;
        let address = value.toLowerCase();
        if (address.includes('.')) {
          const separator = address.lastIndexOf(':');
          if (separator < 0 || !isIPv4(address.slice(separator + 1))) return false;
          address = address.slice(0, separator) + ':0:0';
        }
        const compressionIndex = address.indexOf('::');
        const compressed = compressionIndex >= 0;
        if (compressed && compressionIndex !== address.lastIndexOf('::')) return false;
        const parts = (compressed ? address.replace('::', ':__zero__:') : address).split(':')
          .filter(part => part && part !== '__zero__');
        if (parts.some(part => !/^[0-9a-f]{1,4}$/.test(part))) return false;
        return compressed ? parts.length < 8 : parts.length === 8;
      };
      net.isIP = value => isIPv4(value) ? 4 : (isIPv6(value) ? 6 : 0);
      net.isIPv4 = value => net.isIP(value) === 4;
      net.isIPv6 = value => net.isIP(value) === 6;
      net.connect = function(...args) {
        const socket = new Socket();
        return socket.connect(...args);
      };
      net.createConnection = net.connect;
    
})();

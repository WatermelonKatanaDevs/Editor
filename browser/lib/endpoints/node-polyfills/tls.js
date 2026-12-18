'use strict';

module.exports = (function() {
        const module = { exports: {} };
        const exports = module.exports;
        const EventEmitter = require('events');
        const net = require('net');

        if (!net) {
          throw new Error("[Polyfill Error] 'net' module must be defined before 'tls'");
        }

        /**
         * Simulated TLS SecurePair / TLSSocket wrapper extending net.Socket
         */
        class TLSSocket extends net.Socket {
          constructor(socket, options = {}) {
            super(options);
            this.encrypted = true;
            this.authorized = false;
            this.authorizationError = 'ERR_TLS_VALIDATION_UNAVAILABLE';
            if (socket) {
              this.remoteAddress = socket.remoteAddress;
              this.remotePort = socket.remotePort;
            }
          }

          getPeerCertificate(detailed) { return {}; }

          getCipher() { return null; }

          getProtocol() { return null; }

          getEphemeralKeyInfo() { return null; }

          getFinished() { return undefined; }

          getPeerFinished() { return undefined; }

          getSharedSigalgs() { return []; }

          getSession() { return null; }

          getTLSTicket() { return null; }

          getX509Certificate() { return undefined; }

          isSessionReused() { return false; }

          exportKeyingMaterial() {
            const error = new Error('TLS keying material is unavailable in the simulated browser socket.');
            error.code = 'ERR_TLS_UNAVAILABLE';
            throw error;
          }

          negotiatedProtocol() { return null; }
        }

        /**
         * Simulated TLS Server extending net.Server
         */
        class TLSServer extends net.Server {
          constructor(options, connectionListener) {
            if (typeof options === 'function') {
              connectionListener = options;
              options = {};
            }
            super(connectionListener);
            this.secure = true;
          }
        }

        exports.TLSSocket = TLSSocket;
        exports.Server = TLSServer;

        exports.createServer = function(options, connectionListener) {
          if (typeof options === 'function') {
            connectionListener = options;
            options = {};
          }
          return new TLSServer(options, connectionListener);
        };

        exports.connect = function(port, host, options, cb) {
          if (typeof host === 'function') {
            cb = host;
            host = undefined;
            options = {};
          } else if (typeof options === 'function') {
            cb = options;
            options = {};
          }
          const socket = new TLSSocket(null, options);
          socket.connect(port, host, cb);
          return socket;
        };

        exports.CLIENT_RENEG_LIMIT = 3;
        exports.DEFAULT_ECDH_CURVE = 'auto';

        return module.exports;
      })();

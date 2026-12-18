'use strict';

const runtimeBridge = require('editor:runtime-bridge');
module.exports = (function() {
        const module = { exports: {} };
        const exports = module.exports;
        const EventEmitter = require('events');
        const Stream = require('stream');

        // Node standard HTTP methods list required by the 'methods' npm package
        exports.METHODS = [
          'ACL', 'BIND', 'CHECKOUT', 'CONNECT', 'COPY', 'DELETE', 'GET', 'HEAD',
          'LINK', 'LOCK', 'M-SEARCH', 'MERGE', 'MKACTIVITY', 'MKCALENDAR', 'MKCOL',
          'MOVE', 'NOTIFY', 'OPTIONS', 'PATCH', 'POST', 'PROPFIND', 'PROPPATCH',
          'PURGE', 'PUT', 'REBIND', 'REPORT', 'SEARCH', 'SOURCE', 'SUBSCRIBE',
          'TRACE', 'UNBIND', 'UNLINK', 'UNLOCK', 'UNSUBSCRIBE'
        ];

        exports.STATUS_CODES = {
          100: 'Continue', 101: 'Switching Protocols',
          200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content',
          301: 'Moved Permanently', 302: 'Found', 304: 'Not Modified',
          400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed',
          500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Unavailable'
        };

        /**
         * Simulated HTTP Server (implements listen/emit request)
         */
        class Server extends EventEmitter {
          constructor(requestListener) {
            super();
            if (requestListener) {
              this.on('request', requestListener);
            }
            this.listening = false;
          }

          listen(port, host, callback) {
            const cb = typeof port === 'function' ? port : (typeof host === 'function' ? host : callback);
            const portNum = typeof port === 'number' || typeof port === 'string' ? String(port) : '3000';
            
            this.listening = true;
            this._port = Number(portNum) || 3000;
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
        }

        /**
         * IncomingMessage stream wrapper for request handling in Express
         */
        class IncomingMessage extends Stream.Readable {
          constructor(url, method = 'GET', headers = {}, body = null, deferBodyEnd = false) {
            super();
            this.url = url || '/';
            this.method = method.toUpperCase();
            this.headers = {};
            
            if (headers) {
              for (const k of Object.keys(headers)) {
                this.headers[k.toLowerCase()] = headers[k];
              }
            }

            this.rawHeaders = [];
            this.statusCode = 200;
            this.statusMessage = 'OK';
            
            // Setup socket/connection properties required by isFinished
            this.connection = new EventEmitter();
            this.connection.readable = true;
            this.connection.writable = true;
            this.socket = this.connection;

            this.complete = false;
            this.upgrade = false;

            // The lightweight Readable polyfill emits pushed chunks synchronously.
            // A real Node IncomingMessage, however, buffers request data until the
            // server/transport has had a chance to attach its data/end listeners.
            // Engine.IO polling POSTs rely on exactly that behavior: it installs
            // req.on("data") and req.on("end") after the request object is created.
            // Defer delivery one turn so those listeners cannot miss the body/end.
            const payload = (body !== null && body !== undefined)
              ? (typeof body === 'object' ? JSON.stringify(body) : String(body))
              : null;

            if (!deferBodyEnd) {
              setTimeout(() => {
                if (this.destroyed) return;
                if (payload !== null) this.push(payload);
                this.push(null);
                this.complete = true;
              }, 0);
            }
          }

          resume() {
            // Match Readable semantics closely enough for body-parser/finalhandler.
            this.readableFlowing = true;
            if (this._readableState) this._readableState.flowing = true;
            return this;
          }

          pause() {
            this.readableFlowing = false;
            if (this._readableState) this._readableState.flowing = false;
            return this;
          }

          setEncoding(encoding) {
            this._encoding = encoding;
            return this;
          }
        }

        /**
         * ServerResponse mock used to bridge res.send()/res.end() to frontend Promises
         */
        class ServerResponse extends Stream.Writable {
          constructor(onComplete) {
            super();
            this._onComplete = onComplete;
            this.statusCode = 200;
            this.statusMessage = 'OK';
            this._headers = {};
            this.headersSent = false;
            this.chunks = [];

            // Setup socket/connection properties required by isFinished
            this.connection = new EventEmitter();
            this.connection.writable = true;
            this.connection.readable = true;
            this.socket = this.connection;

            // Stream completion flags
            this.finished = false;
            this.writableEnded = false;
          }

          setHeader(name, value) {
            this._headers[name.toLowerCase()] = value;
            return this;
          }

          getHeader(name) {
            return this._headers[name.toLowerCase()];
          }

          removeHeader(name) {
            delete this._headers[name.toLowerCase()];
            return this;
          }

          writeHead(statusCode, statusMessage, headers) {
            if (typeof statusMessage === 'object') {
              headers = statusMessage;
              statusMessage = exports.STATUS_CODES[statusCode] || 'OK';
            }
            this.statusCode = statusCode;
            this.statusMessage = statusMessage || exports.STATUS_CODES[statusCode] || 'OK';

            if (headers) {
              for (const k of Object.keys(headers)) {
                this.setHeader(k, headers[k]);
              }
            }
            this.headersSent = true;
            return this;
          }

          write(chunk, encoding, callback) {
            if (this.finished || this.writableEnded) {
              if (callback) callback(new Error('write after end'));
              return false;
            }
            if (chunk) {
              if (typeof chunk === 'string') {
                this.chunks.push(new TextEncoder().encode(chunk));
              } else {
                this.chunks.push(chunk);
              }
            }
            if (callback) callback();
            return true;
          }

          end(data, encoding, callback) {
            if (typeof data === 'function') {
              callback = data;
              data = null;
            } else if (typeof encoding === 'function') {
              callback = encoding;
              encoding = null;
            }

            if (this.finished || this.writableEnded) {
              if (callback) callback();
              return this;
            }

            if (data) {
              this.write(data, encoding);
            }

            // Mark finished flags immediately
            this.finished = true;
            this.writableEnded = true;
            if (this.socket) {
              this.socket.writable = false;
            }

            // Consolidate response buffer
            let totalLength = this.chunks.reduce((acc, c) => acc + (c ? c.length : 0), 0);
            let combined = new Uint8Array(totalLength);
            let offset = 0;
            for (const chunk of this.chunks) {
              if (chunk) {
                combined.set(chunk, offset);
                offset += chunk.length;
              }
            }

            if (this._onComplete) {
              const responseHeaders = new Headers();
              for (const [key, val] of Object.entries(this._headers)) {
                // Normalize array headers (like set-cookie) for the Web API
                if (Array.isArray(val)) {
                  val.forEach(v => responseHeaders.append(key, v));
                } else {
                  responseHeaders.set(key, val);
                }
              }

              // Generate the native Response
              const webResponse = new Response(combined, {
                status: this.statusCode,
                statusText: this.statusMessage,
                headers: responseHeaders
              });

              // Fire the callback synchronously with the Response object
              this._onComplete(webResponse);
            }

            this.emit('finish');
            if (callback) callback();
            return this;
          }
        }

        exports.Server = Server;
        exports.IncomingMessage = IncomingMessage;
        exports.ServerResponse = ServerResponse;

        exports.createServer = function(requestListener) {
          return new Server(requestListener);
        };

        return module.exports;
      })();

// Node.js HTTP built-in module.

// The runtime loads this file through its ordinary CommonJS module loader.

const polyfills = globalThis.polyfills;

const activeServers = globalThis.activeServers;

const nodeEmulator = globalThis.nodeEmulator;

const HTTP_POLYFILL_HOOKS = Symbol.for('watermelonkatanadevs.httpPolyfillHooks');

if (!polyfills || !activeServers || !nodeEmulator) {

  throw new Error('The Node HTTP polyfill runtime is not initialized.');

}

function createCore({ polyfills, activeServers, nodeEmulator }) {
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
            if (typeof activeServers !== 'undefined' && activeServers.set) {
              activeServers.set(portNum, this);
            }
            try { nodeEmulator?.dispatchEvent?.('serverstart', this, portNum); } catch (_) {}
            if (cb) cb();
            return this;
          }

          close(cb) {
            const ports = [];
            try {
              if (typeof activeServers !== 'undefined' && activeServers?.entries) {
                for (const [port, server] of activeServers.entries()) {
                  if (server === this) { activeServers.delete(port); ports.push(port); }
                }
              }
            } catch (_) {}
            this.listening = false;
            try { nodeEmulator?.dispatchEvent?.('serverclose', this, ports[0] ?? null); } catch (_) {}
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

      }

function installClient({ polyfills }) {
        const http = polyfills.http;
        const https = polyfills.https;
        const BufferClass = polyfills.buffer.Buffer;
        const stream = polyfills.stream;
      function createClientRequest(urlValue, requestOptions = {}, callback) {
        const options = { ...requestOptions };
        const baseURL = globalThis.__hostURL || globalThis.__hostOrigin || 'http://127.0.0.1/';
        let requestURL;
        if (urlValue instanceof URL) requestURL = new URL(urlValue.href);
        else if (typeof urlValue === 'string') requestURL = new URL(urlValue, baseURL);
        else {
          const protocol = options.protocol || (options.port === 443 ? 'https:' : 'http:');
          const hostname = options.hostname || options.host || '127.0.0.1';
          const authority = hostname + (options.port ? ':' + options.port : '');
          requestURL = new URL((options.path || '/') + (options.search || ''), protocol + '//' + authority);
        }
        if (options.path && urlValue instanceof URL) requestURL = new URL(options.path, requestURL);
        if (options.pathname || options.search) {
          requestURL.pathname = options.pathname || requestURL.pathname;
          if (options.search !== undefined) requestURL.search = options.search;
        }
        const method = String(options.method || 'GET').toUpperCase();
        const headers = new Headers(options.headers || {});
        if (options.auth && !headers.has('authorization')) {
          const encoded = btoa(String(options.auth));
          headers.set('authorization', 'Basic ' + encoded);
        }

        class ClientRequest extends stream.Writable {
          constructor() {
            super({ highWaterMark: options.highWaterMark });
            this.method = method;
            this.path = requestURL.pathname + requestURL.search;
            this.protocol = requestURL.protocol;
            this.host = requestURL.host;
            this._requestHeaders = headers;
            this.headersSent = false;
            this.agent = options.agent || http.globalAgent;
            this.reusedSocket = false;
            this._requestChunks = [];
            this._abortController = new AbortController();
            this._sent = false;
            this.res = null;
            if (typeof callback === 'function') this.once('response', callback);
          }
          setHeader(name, value) { this._requestHeaders.set(name, Array.isArray(value) ? value.join(', ') : String(value)); return this; }
          getHeader(name) { return this._requestHeaders.get(name); }
          getHeaders() { return Object.fromEntries(this._requestHeaders.entries()); }
          getHeaderNames() { return Array.from(this._requestHeaders.keys()); }
          hasHeader(name) { return this._requestHeaders.has(name); }
          removeHeader(name) { this._requestHeaders.delete(name); }
          flushHeaders() { this.headersSent = true; return this; }
          setNoDelay() { return this; }
          setSocketKeepAlive() { return this; }
          setTimeout(milliseconds, callback) {
            if (callback) this.once('timeout', callback);
            if (this._timeout) globalThis.clearTimeout(this._timeout);
            if (milliseconds > 0) this._timeout = globalThis.setTimeout(() => this.emit('timeout'), milliseconds);
            return this;
          }
          abort() { this.destroy(new Error('The request was aborted.')); }
          destroy(error) {
            this._abortController.abort(error);
            return super.destroy(error);
          }
          _write(chunk, encoding, callback) {
            this._requestChunks.push(BufferClass.from(chunk));
            callback();
          }
          _final(callback) {
            if (this._sent) { callback(); return; }
            this._sent = true;
            const body = this._requestChunks.length ? BufferClass.concat(this._requestChunks) : undefined;
            const init = {
              method,
              headers: this._requestHeaders,
              body: method === 'GET' || method === 'HEAD' ? undefined : body,
              signal: this._abortController.signal,
              credentials: options.credentials || 'same-origin',
              redirect: options.redirect || 'follow'
            };
            let requestPromise;
            try { requestPromise = globalThis.fetch(requestURL.href, init); }
            catch (error) { callback(error); return; }
            this.headersSent = true;
            callback();
            Promise.resolve(requestPromise).then(response => {
              const incoming = new http.IncomingMessage(requestURL.pathname + requestURL.search, method,
                Object.fromEntries(response.headers.entries()), null, true);
              incoming.statusCode = response.status;
              incoming.statusMessage = response.statusText;
              incoming.headers = Object.fromEntries(response.headers.entries());
              incoming.rawHeaders = [];
              for (const [name, value] of response.headers.entries()) incoming.rawHeaders.push(name, value);
              incoming.httpVersion = '1.1';
              incoming.httpVersionMajor = 1;
              incoming.httpVersionMinor = 1;
              incoming.complete = false;
              incoming.url = requestURL.pathname + requestURL.search;
              incoming.method = method;
              incoming.headersSent = false;
              incoming.connection = this.socket || new polyfills.events();
              incoming.socket = incoming.connection;
              this.res = incoming;
              this.emit('response', incoming);
              if (!response.body) {
                incoming.complete = true;
                incoming.push(null);
                return;
              }
              const bodyStream = stream.Readable.fromWeb(response.body);
              bodyStream.on('data', chunk => incoming.push(chunk));
              bodyStream.once('end', () => { incoming.complete = true; incoming.push(null); });
              bodyStream.once('error', error => incoming.destroy(error));
            }).catch(error => {
              if (!this.destroyed) this.emit('error', error);
            });
          }
        }
        return new ClientRequest();
      }

      if (http) {
        http.Agent ||= class Agent {
          constructor(options = {}) { this.options = options; this.maxSockets = options.maxSockets || Infinity; }
          destroy() {}
          getName(options) { return (options.host || options.hostname || 'localhost') + ':' + (options.port || 80); }
        };
        http.globalAgent ||= new http.Agent();
        http.request = function(urlValue, options, callback) {
          if (typeof urlValue === 'function') { callback = urlValue; urlValue = undefined; options = {}; }
          else if (typeof options === 'function') { callback = options; options = {}; }
          if (urlValue && typeof urlValue === 'object' && !(urlValue instanceof URL)) {
            callback = typeof options === 'function' ? options : callback;
            options = { ...urlValue, ...(options || {}) };
            urlValue = undefined;
          }
          return createClientRequest(urlValue, options || {}, callback);
        };
        http.get = function(urlValue, options, callback) {
          const request = http.request(urlValue, options, callback);
          request.end();
          return request;
        };
      }
      if (https && http) {
        https.Agent = http.Agent;
        https.globalAgent = http.globalAgent;
        https.request = http.request;
        https.get = http.get;
      }
      }

function finalizeStreams({ polyfills }) {
      const http = polyfills.http;
      const stream = polyfills.stream;
      const IncomingMessage = http.IncomingMessage;
      const ServerResponse = http.ServerResponse;
      const Server = http.Server;

      if (IncomingMessage?.prototype) {
        IncomingMessage.prototype.resume = function() {
          return stream.Readable.prototype.resume.call(this);
        };
        IncomingMessage.prototype.pause = function() {
          return stream.Readable.prototype.pause.call(this);
        };
        IncomingMessage.prototype.setEncoding = function(encoding) {
          return stream.Readable.prototype.setEncoding.call(this, encoding);
        };
      }

      if (ServerResponse?.prototype) {
        ServerResponse.prototype._write = function(chunk, encoding, callback) {
          try {
            const bytes = typeof chunk === 'string'
              ? polyfills.buffer.Buffer.from(chunk, encoding || 'utf8')
              : polyfills.buffer.Buffer.from(chunk);
            if (bytes.length) this.chunks.push(bytes);
            this.headersSent = true;
            callback();
          } catch (error) { callback(error); }
        };
        ServerResponse.prototype._final = function(callback) {
          try {
            this.finished = true;
            this.writableEnded = true;
            if (this.socket) this.socket.writable = false;
            const body = polyfills.buffer.Buffer.concat(this.chunks);
            const responseHeaders = new Headers();
            for (const [name, value] of Object.entries(this._headers || {})) {
              if (Array.isArray(value)) value.forEach(item => responseHeaders.append(name, item));
              else responseHeaders.set(name, value);
            }
            const bodyNotAllowed = this.statusCode === 204 || this.statusCode === 304 || this.statusCode === 205;
            const webResponse = new Response(
              bodyNotAllowed || body.length === 0 ? null : body,
              {
                status: this.statusCode,
                statusText: this.statusMessage,
                headers: responseHeaders
              }
            );
            this._onComplete?.(webResponse);
            callback();
          } catch (error) { callback(error); }
        };
        ServerResponse.prototype.write = stream.Writable.prototype.write;
        ServerResponse.prototype.end = stream.Writable.prototype.end;
        ServerResponse.prototype.flushHeaders = function() {
          this.headersSent = true;
          return this;
        };
        ServerResponse.prototype.getHeaders = function() {
          return { ...this._headers };
        };
        ServerResponse.prototype.getHeaderNames = function() {
          return Object.keys(this._headers);
        };
        ServerResponse.prototype.hasHeader = function(name) {
          return Object.prototype.hasOwnProperty.call(this._headers, String(name).toLowerCase());
        };
        ServerResponse.prototype.appendHeader = function(name, value) {
          const key = String(name).toLowerCase();
          const current = this._headers[key];
          if (current === undefined) this._headers[key] = value;
          else this._headers[key] = (Array.isArray(current) ? current : [current]).concat(value);
          return this;
        };
        ServerResponse.prototype.writeContinue = function(callback) {
          this.emit('continue');
          callback?.();
          return this;
        };
        ServerResponse.prototype.writeProcessing = function(callback) {
          this.emit('information', { statusCode: 102 });
          callback?.();
          return this;
        };
        ServerResponse.prototype.addTrailers = function(headers) {
          this._trailers = { ...(this._trailers || {}), ...headers };
          return this;
        };
      }

      if (Server?.prototype) {
        Server.prototype.address = function() {
          return this.listening
            ? { port: this._port || 3000, family: 'IPv4', address: '127.0.0.1' }
            : null;
        };
        Server.prototype.setTimeout = function(milliseconds, callback) {
          this.timeout = Math.max(0, Number(milliseconds) || 0);
          if (callback) this.on('timeout', callback);
          return this;
        };
        Server.prototype.closeAllConnections = function() { this.close(); };
        Server.prototype.closeIdleConnections = function() {};
      }

      }

function installHeaderMetadata({ polyfills }) {
      const http = polyfills.http;
      if (http) {
        const TOKEN = new RegExp("^[!#$%&'*+.^_|~0-9A-Za-z-]+$");
        http.maxHeaderSize ||= 16384;
        http.validateHeaderName ||= function(name) {
          if (typeof name !== 'string' || !TOKEN.test(name.replace(/\x60/g, 'A'))) {
            const error = new TypeError('Header name must be a valid HTTP token ["' + name + '"]');
            error.code = 'ERR_INVALID_HTTP_TOKEN';
            error.field = name;
            throw error;
          }
        };
        http.validateHeaderValue ||= function(name, value) {
          if (value === undefined) {
            const error = new TypeError('The "' + name + '" header content must not be undefined');
            error.code = 'ERR_HTTP_INVALID_HEADER_VALUE';
            error.field = name;
            throw error;
          }
          const values = Array.isArray(value) ? value : [value];
          for (const item of values) {
            const textValue = String(item);
            if (/[\u0000-\u0008\u000A-\u001F\u007F]/.test(textValue)) {
              const error = new TypeError('Invalid value "' + textValue + '" for header "' + name + '"');
              error.code = 'ERR_INVALID_CHAR';
              error.field = name;
              throw error;
            }
          }
        };
        const response = http.ServerResponse?.prototype;
        if (response) {
          const setHeader = response.setHeader;
          response.setHeader = function(name, value) {
            http.validateHeaderName(name);
            http.validateHeaderValue(name, value);
            return setHeader.call(this, name, value);
          };
          const writeHead = response.writeHead;
          response.writeHead = function(statusCode, statusMessage, headers) {
            const supplied = typeof statusMessage === 'object' ? statusMessage : headers;
            if (supplied) {
              for (const [name, value] of Object.entries(supplied)) {
                http.validateHeaderName(name);
                http.validateHeaderValue(name, value);
              }
            }
            return writeHead.call(this, statusCode, statusMessage, headers);
          };
        }
      }

      }

function validateOutgoingHeaders({ polyfills }) {
      const http = polyfills.http;
      const https = polyfills.https;
      if (!http?.request || !http.validateHeaderName || !http.validateHeaderValue) return;
      const marker = Symbol.for('watermelonkatanadevs.httpHeaderValidation');
      function patchRequest(request) {
        if (!request || typeof request.setHeader !== 'function') return request;
        const prototype = Object.getPrototypeOf(request);
        if (prototype && !prototype[marker]) {
          const originalSetHeader = prototype.setHeader;
          prototype.setHeader = function(name, value) {
            http.validateHeaderName(name);
            http.validateHeaderValue(name, value);
            return originalSetHeader.call(this, name, value);
          };
          prototype.appendHeader ||= function(name, value) {
            http.validateHeaderName(name);
            http.validateHeaderValue(name, value);
            const existing = this.getHeader(name);
            return this.setHeader(name, existing === undefined
              ? value
              : (Array.isArray(existing) ? existing.concat(value) : [existing].concat(value)));
          };
          prototype.getHeaderNames ||= function() {
            return Object.keys(this.getHeaders?.() || {});
          };
          prototype.hasHeader ||= function(name) {
            return this.getHeader(name) !== undefined;
          };
          prototype[marker] = true;
        }
        return request;
      }
      const originalRequest = http.request;
      http.request = function(...args) {
        return patchRequest(originalRequest.apply(this, args));
      };
      if (typeof http.get === 'function') {
        http.get = function(...args) {
          const request = http.request(...args);
          request.end();
          return request;
        };
      }
      if (https) {
        https.request = http.request;
        https.get = http.get;
      }

      }

const http = createCore({ polyfills, activeServers, nodeEmulator });

polyfills.http = http;

Object.defineProperty(http, HTTP_POLYFILL_HOOKS, {

  value: { installClient, finalizeStreams, installHeaderMetadata, validateOutgoingHeaders }

});

module.exports = http;


'use strict';

const runtimeBridge = require('editor:runtime-bridge');
const EventEmitter = require('events');
const Stream = require('stream');
const BufferClass = require('buffer').Buffer;

function bindPromiseHandler(callback, domain = runtimeBridge.domainContext.active) {
  if (!domain) return callback;

  if (typeof runtimeBridge.domainContext.bindPromiseHandler === 'function') {
    return runtimeBridge.domainContext.bindPromiseHandler(domain, callback);
  }

  return function(...args) {
    return runtimeBridge.domainContext.runInScope(domain, callback, this, args);
  };
}

const http = module.exports = {};

http.METHODS = [
  'ACL', 'BIND', 'CHECKOUT', 'CONNECT', 'COPY', 'DELETE', 'GET', 'HEAD',
  'LINK', 'LOCK', 'M-SEARCH', 'MERGE', 'MKACTIVITY', 'MKCALENDAR', 'MKCOL',
  'MOVE', 'NOTIFY', 'OPTIONS', 'PATCH', 'POST', 'PROPFIND', 'PROPPATCH',
  'PURGE', 'PUT', 'REBIND', 'REPORT', 'SEARCH', 'SOURCE', 'SUBSCRIBE',
  'TRACE', 'UNBIND', 'UNLINK', 'UNLOCK', 'UNSUBSCRIBE'
];

http.STATUS_CODES = {
  100: 'Continue',
  101: 'Switching Protocols',
  102: 'Processing',
  103: 'Early Hints',
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  203: 'Non-Authoritative Information',
  204: 'No Content',
  205: 'Reset Content',
  206: 'Partial Content',
  207: 'Multi-Status',
  208: 'Already Reported',
  226: 'IM Used',
  300: 'Multiple Choices',
  301: 'Moved Permanently',
  302: 'Found',
  303: 'See Other',
  304: 'Not Modified',
  305: 'Use Proxy',
  307: 'Temporary Redirect',
  308: 'Permanent Redirect',
  400: 'Bad Request',
  401: 'Unauthorized',
  402: 'Payment Required',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  406: 'Not Acceptable',
  407: 'Proxy Authentication Required',
  408: 'Request Timeout',
  409: 'Conflict',
  410: 'Gone',
  411: 'Length Required',
  412: 'Precondition Failed',
  413: 'Payload Too Large',
  414: 'URI Too Long',
  415: 'Unsupported Media Type',
  416: 'Range Not Satisfiable',
  417: 'Expectation Failed',
  418: "I'm a Teapot",
  421: 'Misdirected Request',
  422: 'Unprocessable Entity',
  423: 'Locked',
  424: 'Failed Dependency',
  425: 'Too Early',
  426: 'Upgrade Required',
  428: 'Precondition Required',
  429: 'Too Many Requests',
  431: 'Request Header Fields Too Large',
  451: 'Unavailable For Legal Reasons',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
  505: 'HTTP Version Not Supported',
  506: 'Variant Also Negotiates',
  507: 'Insufficient Storage',
  508: 'Loop Detected',
  509: 'Bandwidth Limit Exceeded',
  510: 'Not Extended',
  511: 'Network Authentication Required'
};

const HEADER_TOKEN = /^[!#$%&'*+.^_|~0-9A-Za-z-]+$/;
const INVALID_HEADER_VALUE = /[\u0000-\u0008\u000A-\u001F\u007F]/;

http.maxHeaderSize = 16384;

http.validateHeaderName = function validateHeaderName(name) {
  if (typeof name !== 'string' || !HEADER_TOKEN.test(name.replace(/\x60/g, 'A'))) {
    const error = new TypeError('Header name must be a valid HTTP token ["' + name + '"]');
    error.code = 'ERR_INVALID_HTTP_TOKEN';
    error.field = name;
    throw error;
  }
};

http.validateHeaderValue = function validateHeaderValue(name, value) {
  if (value === undefined) {
    const error = new TypeError('The "' + name + '" header content must not be undefined');
    error.code = 'ERR_HTTP_INVALID_HEADER_VALUE';
    error.field = name;
    throw error;
  }

  const values = Array.isArray(value) ? value : [value];
  for (const item of values) {
    const textValue = String(item);
    if (INVALID_HEADER_VALUE.test(textValue)) {
      const error = new TypeError('Invalid value "' + textValue + '" for header "' + name + '"');
      error.code = 'ERR_INVALID_CHAR';
      error.field = name;
      throw error;
    }
  }
};

/**
 * Browser-backed HTTP server registered with the Editor runtime bridge.
 * The Editor dispatches requests through the shared server registry.
 */
class Server extends EventEmitter {
  constructor(requestListener) {
    super();
    if (requestListener) this.on('request', requestListener);
    this.listening = false;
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

class IncomingMessage extends Stream.Readable {
  constructor(url, method = 'GET', headers = {}, body = null, deferBodyEnd = false) {
    super();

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

    // The lightweight Readable implementation can emit pushed chunks
    // synchronously. Defer request bodies so consumers can attach listeners
    // after the request object has been constructed.
    const payload = body !== null && body !== undefined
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
}

class ServerResponse extends Stream.Writable {
  constructor(onComplete) {
    super();

    this._onComplete = onComplete;
    this.statusCode = 200;
    this.statusMessage = 'OK';
    this._headers = {};
    this.headersSent = false;
    this.chunks = [];

    // Express and finalhandler inspect both socket and connection.
    this.connection = new EventEmitter();
    this.connection.writable = true;
    this.connection.readable = true;
    this.socket = this.connection;

    this.finished = false;
    this.writableEnded = false;
  }

  setHeader(name, value) {
    http.validateHeaderName(name);
    http.validateHeaderValue(name, value);
    this._headers[name.toLowerCase()] = value;
    return this;
  }

  getHeader(name) {
    return this._headers[String(name).toLowerCase()];
  }

  getHeaders() {
    return { ...this._headers };
  }

  getHeaderNames() {
    return Object.keys(this._headers);
  }

  hasHeader(name) {
    return Object.prototype.hasOwnProperty.call(this._headers, String(name).toLowerCase());
  }

  removeHeader(name) {
    delete this._headers[String(name).toLowerCase()];
  }

  appendHeader(name, value) {
    http.validateHeaderName(name);
    http.validateHeaderValue(name, value);

    const key = name.toLowerCase();
    const current = this._headers[key];
    this._headers[key] = current === undefined
      ? value
      : (Array.isArray(current) ? current : [current]).concat(value);
    return this;
  }

  writeHead(statusCode, statusMessage, headers) {
    if (statusMessage && typeof statusMessage === 'object') {
      headers = statusMessage;
      statusMessage = http.STATUS_CODES[statusCode] || 'OK';
    }

    if (headers) {
      for (const [name, value] of Object.entries(headers)) {
        http.validateHeaderName(name);
        http.validateHeaderValue(name, value);
      }
    }

    this.statusCode = statusCode;
    this.statusMessage = statusMessage || http.STATUS_CODES[statusCode] || 'OK';

    if (headers) {
      for (const [name, value] of Object.entries(headers)) {
        this.setHeader(name, value);
      }
    }

    this.headersSent = true;
    return this;
  }

  flushHeaders() {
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

  _write(chunk, encoding, callback) {
    try {
      const bytes = typeof chunk === 'string'
        ? BufferClass.from(chunk, encoding || 'utf8')
        : BufferClass.from(chunk);

      if (bytes.length) this.chunks.push(bytes);
      this.headersSent = true;
      callback();
    } catch (error) {
      callback(error);
    }
  }

  _final(callback) {
    try {
      this.finished = true;
      this.writableEnded = true;
      if (this.socket) this.socket.writable = false;

      const body = BufferClass.concat(this.chunks);
      const responseHeaders = new Headers();

      for (const [name, value] of Object.entries(this._headers)) {
        if (Array.isArray(value)) {
          value.forEach(item => responseHeaders.append(name, item));
        } else {
          responseHeaders.set(name, value);
        }
      }

      const bodyNotAllowed = this.statusCode === 204 ||
        this.statusCode === 205 ||
        this.statusCode === 304;
      const webResponse = new Response(
        bodyNotAllowed || body.length === 0 ? null : body,
        {
          status: this.statusCode,
          statusText: this.statusMessage,
          headers: responseHeaders
        }
      );

      if (this._onComplete) this._onComplete(webResponse);
      callback();
    } catch (error) {
      callback(error);
    }
  }
}

http.Server = Server;
http.IncomingMessage = IncomingMessage;
http.ServerResponse = ServerResponse;

http.createServer = function createServer(requestListener) {
  return new Server(requestListener);
};

/**
 * Native-fetch-backed HTTP client transport.
 */
class ClientRequest extends Stream.Writable {
  constructor(requestURL, options, method, headers, callback) {
    super({ highWaterMark: options.highWaterMark });

    this._requestURL = requestURL;
    this._requestOptions = options;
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

  setHeader(name, value) {
    http.validateHeaderName(name);
    http.validateHeaderValue(name, value);
    this._requestHeaders.set(name, Array.isArray(value) ? value.join(', ') : String(value));
    return this;
  }

  getHeader(name) {
    return this._requestHeaders.get(name);
  }

  getHeaders() {
    return Object.fromEntries(this._requestHeaders.entries());
  }

  getHeaderNames() {
    return Array.from(this._requestHeaders.keys());
  }

  hasHeader(name) {
    return this._requestHeaders.has(name);
  }

  removeHeader(name) {
    this._requestHeaders.delete(name);
  }

  appendHeader(name, value) {
    http.validateHeaderName(name);
    http.validateHeaderValue(name, value);

    const existing = this.getHeader(name);
    return this.setHeader(name, existing === undefined
      ? value
      : (Array.isArray(existing) ? existing.concat(value) : [existing].concat(value)));
  }

  flushHeaders() {
    this.headersSent = true;
    return this;
  }

  setNoDelay() {
    return this;
  }

  setSocketKeepAlive() {
    return this;
  }

  setTimeout(milliseconds, callback) {
    if (callback) this.once('timeout', callback);
    if (this._timeout) globalThis.clearTimeout(this._timeout);
    if (milliseconds > 0) {
      this._timeout = globalThis.setTimeout(() => this.emit('timeout'), milliseconds);
    }
    return this;
  }

  abort() {
    this.destroy(new Error('The request was aborted.'));
  }

  destroy(error) {
    this._abortController.abort(error);
    return super.destroy(error);
  }

  _write(chunk, encoding, callback) {
    try {
      this._requestChunks.push(BufferClass.from(chunk, encoding));
      callback();
    } catch (error) {
      callback(error);
    }
  }

  _final(callback) {
    if (this._sent) {
      callback();
      return;
    }

    this._sent = true;

    const requestURL = this._requestURL;
    const options = this._requestOptions;
    const method = this.method;
    const body = this._requestChunks.length
      ? BufferClass.concat(this._requestChunks)
      : undefined;
    const requestInit = {
      method,
      headers: this._requestHeaders,
      body: method === 'GET' || method === 'HEAD' ? undefined : body,
      signal: this._abortController.signal,
      credentials: options.credentials || 'same-origin',
      redirect: options.redirect || 'follow'
    };

    let requestPromise;
    try {
      requestPromise = globalThis.fetch(requestURL.href, requestInit);
    } catch (error) {
      callback(error);
      return;
    }

    this.headersSent = true;
    callback();

    const requestDomain = runtimeBridge.domainContext.active;
    const onResponse = bindPromiseHandler(response => {
      const incoming = new http.IncomingMessage(
        requestURL.pathname + requestURL.search,
        method,
        Object.fromEntries(response.headers.entries()),
        null,
        true
      );

      incoming.statusCode = response.status;
      incoming.statusMessage = response.statusText;
      incoming.headers = Object.fromEntries(response.headers.entries());
      incoming.rawHeaders = [];

      for (const [name, value] of response.headers.entries()) {
        incoming.rawHeaders.push(name, value);
      }

      incoming.httpVersion = '1.1';
      incoming.httpVersionMajor = 1;
      incoming.httpVersionMinor = 1;
      incoming.complete = false;
      incoming.url = requestURL.pathname + requestURL.search;
      incoming.method = method;
      incoming.headersSent = false;
      incoming.connection = this.socket || new EventEmitter();
      incoming.socket = incoming.connection;

      this.res = incoming;
      this.emit('response', incoming);

      if (!response.body) {
        incoming.complete = true;
        incoming.push(null);
        return;
      }

      const bodyStream = Stream.Readable.fromWeb(response.body);
      bodyStream.on('data', chunk => incoming.push(chunk));
      bodyStream.once('end', () => {
        incoming.complete = true;
        incoming.push(null);
      });
      bodyStream.once('error', error => incoming.destroy(error));
    }, requestDomain);
    const onError = bindPromiseHandler(error => {
      if (!this.destroyed) this.emit('error', error);
    }, requestDomain);

    Promise.resolve(requestPromise).then(onResponse).catch(onError);
  }
}

function createClientRequest(urlValue, requestOptions = {}, callback) {
  const options = { ...requestOptions };
  const baseURL = globalThis.__hostURL || globalThis.__hostOrigin || 'http://127.0.0.1/';
  let requestURL;

  if (urlValue instanceof URL) {
    requestURL = new URL(urlValue.href);
  } else if (typeof urlValue === 'string') {
    requestURL = new URL(urlValue, baseURL);
  } else {
    const protocol = options.protocol || (options.port === 443 ? 'https:' : 'http:');
    const hostname = options.hostname || options.host || '127.0.0.1';
    const authority = hostname + (options.port ? ':' + options.port : '');
    requestURL = new URL((options.path || '/') + (options.search || ''), protocol + '//' + authority);
  }

  if (options.path && urlValue instanceof URL) {
    requestURL = new URL(options.path, requestURL);
  }

  if (options.pathname || options.search) {
    requestURL.pathname = options.pathname || requestURL.pathname;
    if (options.search !== undefined) requestURL.search = options.search;
  }

  const method = String(options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});

  if (options.auth && !headers.has('authorization')) {
    headers.set('authorization', 'Basic ' + btoa(String(options.auth)));
  }

  return new ClientRequest(requestURL, options, method, headers, callback);
}

http.Agent = class Agent {
  constructor(options = {}) {
    this.options = options;
    this.maxSockets = options.maxSockets || Infinity;
  }

  destroy() {}

  getName(options) {
    return (options.host || options.hostname || 'localhost') + ':' + (options.port || 80);
  }
};

http.globalAgent = new http.Agent();
http.ClientRequest = ClientRequest;

http.request = function request(urlValue, options, callback) {
  if (typeof urlValue === 'function') {
    callback = urlValue;
    urlValue = undefined;
    options = {};
  } else if (typeof options === 'function') {
    callback = options;
    options = {};
  }

  if (urlValue && typeof urlValue === 'object' && !(urlValue instanceof URL)) {
    options = { ...urlValue, ...(options || {}) };
    urlValue = undefined;
  }

  return createClientRequest(urlValue, options || {}, callback);
};

http.get = function get(...args) {
  const request = http.request(...args);
  request.end();
  return request;
};

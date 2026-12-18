'use strict';

const runtimeBridge = require('editor:runtime-bridge');
const EventEmitter = require('events');
const Stream = require('stream');
const BufferClass = require('buffer').Buffer;
const { createWebHeaders } = require('_http_common');
const { IncomingMessage } = require('_http_incoming');
const { OutgoingMessage } = require('_http_outgoing');
const agentModule = require('_http_agent');

const domainContext = runtimeBridge.domainContext;

function bindPromiseHandler(callback, domain = domainContext.active) {
  if (!domain) return callback;

  if (typeof domainContext.bindPromiseHandler === 'function') {
    return domainContext.bindPromiseHandler(domain, callback);
  }

  return function(...args) {
    return domainContext.runInScope(domain, callback, this, args);
  };
}

class ClientRequest extends OutgoingMessage {
  constructor(requestURL, options, method, callback) {
    super({ highWaterMark: options.highWaterMark });

    this._requestURL = requestURL;
    this._requestOptions = options;
    this.method = method;
    this.path = requestURL.pathname + requestURL.search;
    this.protocol = requestURL.protocol;
    this.host = requestURL.host;
    this.agent = options.agent || agentModule.globalAgent;
    this.reusedSocket = false;
    this._requestChunks = [];
    this._abortController = new AbortController();
    this._sent = false;
    this.res = null;

    if (options.headers) {
      const headers = options.headers;
      const entries = typeof headers[Symbol.iterator] === 'function'
        ? headers
        : Object.entries(headers);
      for (const [name, value] of entries) this.setHeader(name, value);
    }

    if (options.auth && !this.hasHeader('authorization')) {
      this.setHeader('authorization', 'Basic ' + btoa(String(options.auth)));
    }

    if (typeof callback === 'function') this.once('response', callback);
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
      const onTimeout = bindPromiseHandler(() => this.emit('timeout'));
      this._timeout = globalThis.setTimeout(onTimeout, milliseconds);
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
    this._requestChunks.length = 0;
    const requestInit = {
      method,
      headers: createWebHeaders(this._headers),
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

    const requestDomain = domainContext.active;
    const onResponse = bindPromiseHandler(response => {
      const incoming = new IncomingMessage(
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

      // Couple the Web response reader to the Node readable's demand. Without
      // this, a slow consumer lets the IncomingMessage buffer grow without bound.
      incoming._read = () => bodyStream.resume();
      bodyStream.on('data', chunk => {
        if (!incoming.push(chunk)) bodyStream.pause();
      });
      bodyStream.once('end', () => {
        incoming.complete = true;
        incoming.push(null);
      });
      bodyStream.once('error', error => incoming.destroy(error));
      incoming.once('close', () => {
        if (!incoming.readableEnded && !bodyStream.destroyed) {
          bodyStream.destroy();
        }
      });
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
  return new ClientRequest(requestURL, options, method, callback);
}

function request(urlValue, options, callback) {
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
}

function get(...args) {
  const clientRequest = request(...args);
  clientRequest.end();
  return clientRequest;
}

module.exports = {
  ClientRequest,
  createClientRequest,
  request,
  get
};

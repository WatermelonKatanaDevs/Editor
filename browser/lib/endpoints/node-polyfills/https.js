'use strict';

const http = require('http');

if (!http) {
  throw new Error("[Polyfill Error] 'http' module must be defined before 'https'");
}

class HttpsServer extends http.Server {
  constructor(options, requestListener) {
    if (typeof options === 'function') {
      requestListener = options;
      options = {};
    }

    super(requestListener);
    this.secure = true;
  }
}

function createServer(options, requestListener) {
  if (typeof options === 'function') {
    requestListener = options;
    options = {};
  }

  return new HttpsServer(options, requestListener);
}

// The HTTPS client API shares HTTP's transport, request classes, and agents.
// Keep the other HTTP compatibility exports available without wrapping or
// replacing the shared client methods.
module.exports = {
  Agent: http.Agent,
  Server: HttpsServer,
  createServer,
  ClientRequest: http.ClientRequest,
  request: http.request,
  get: http.get,
  IncomingMessage: http.IncomingMessage,
  OutgoingMessage: http.OutgoingMessage,
  ServerResponse: http.ServerResponse,
  METHODS: http.METHODS,
  STATUS_CODES: http.STATUS_CODES,
  maxHeaderSize: http.maxHeaderSize,
  validateHeaderName: http.validateHeaderName,
  validateHeaderValue: http.validateHeaderValue
};

Object.defineProperty(module.exports, 'globalAgent', {
  enumerable: true,
  configurable: true,
  get() {
    return http.globalAgent;
  },
  set(value) {
    http.globalAgent = value;
  }
});

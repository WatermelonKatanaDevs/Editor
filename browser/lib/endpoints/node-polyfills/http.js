'use strict';

// Public HTTP API. Implementations live in their corresponding internal modules.
const common = require('_http_common');
const incoming = require('_http_incoming');
const outgoing = require('_http_outgoing');
const agent = require('_http_agent');
const client = require('_http_client');
const server = require('_http_server');

module.exports = {
  METHODS: common.METHODS,
  STATUS_CODES: common.STATUS_CODES,
  maxHeaderSize: common.maxHeaderSize,
  validateHeaderName: common.validateHeaderName,
  validateHeaderValue: common.validateHeaderValue,

  Agent: agent.Agent,

  IncomingMessage: incoming.IncomingMessage,
  OutgoingMessage: outgoing.OutgoingMessage,
  ServerResponse: server.ServerResponse,
  Server: server.Server,

  ClientRequest: client.ClientRequest,
  createServer: server.createServer,
  request: client.request,
  get: client.get
};

Object.defineProperty(module.exports, 'globalAgent', {
  enumerable: true,
  configurable: true,
  get() {
    return agent.globalAgent;
  },
  set(value) {
    agent.globalAgent = value;
  }
});

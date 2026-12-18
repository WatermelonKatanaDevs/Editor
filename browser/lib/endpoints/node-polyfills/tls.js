'use strict';

const tlsCommon = require('_tls_common');
const tlsWrap = require('_tls_wrap');

module.exports = {
  TLSSocket: tlsWrap.TLSSocket,
  Server: tlsWrap.Server,
  createServer: tlsWrap.createServer,
  connect: tlsWrap.connect,
  CLIENT_RENEG_LIMIT: tlsCommon.CLIENT_RENEG_LIMIT,
  DEFAULT_ECDH_CURVE: tlsCommon.DEFAULT_ECDH_CURVE
};

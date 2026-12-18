'use strict';

const net = require('net');

if (!net) {
  throw new Error("[Polyfill Error] 'net' module must be defined before 'tls'");
}

/**
 * Browser-runtime TLS compatibility layer.
 *
 * The browser runtime does not provide TLS handshakes, encrypted sockets, or
 * certificate parsing and validation. These classes preserve the TLS-facing
 * API shape over the simulated net socket/server; they do not provide actual
 * TLS security. Metadata methods therefore return unavailable placeholders,
 * and authorization is never reported as successful.
 */

/**
 * Simulated TLS SecurePair / TLSSocket wrapper extending net.Socket.
 */
class TLSSocket extends net.Socket {
  constructor(socket, options = {}) {
    super(options);
    // Compatibility marker only; this browser socket does not encrypt data.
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
 * Simulated TLS Server extending net.Server.
 */
class TLSServer extends net.Server {
  constructor(options, connectionListener) {
    if (typeof options === 'function') {
      connectionListener = options;
      options = {};
    }
    super(connectionListener);
    // Compatibility marker only; this server does not perform TLS handshakes.
    this.secure = true;
  }
}

function createServer(options, connectionListener) {
  if (typeof options === 'function') {
    connectionListener = options;
    options = {};
  }
  return new TLSServer(options, connectionListener);
}

function connect(port, host, options, cb) {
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
}

module.exports = {
  TLSSocket,
  Server: TLSServer,
  createServer,
  connect,
  CLIENT_RENEG_LIMIT: 3,
  DEFAULT_ECDH_CURVE: 'auto'
};

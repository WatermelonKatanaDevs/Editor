'use strict';

const net = require('net');
const {
  ERR_TLS_VALIDATION_UNAVAILABLE,
  createTlsUnavailableError,
  normalizeServerOptions,
  normalizeConnectOptions
} = require('_tls_common');

if (!net) {
  throw new Error("[Polyfill Error] 'net' module must be defined before '_tls_wrap'");
}

/**
 * Browser-runtime TLS compatibility implementation.
 *
 * This module preserves the TLS-facing socket and server APIs over the
 * simulated browser net implementation. It does not provide TLS handshakes,
 * encryption, certificate parsing, or certificate validation.
 */

/**
 * Simulated TLS socket wrapper extending the browser runtime's net.Socket.
 */
class TLSSocket extends net.Socket {
  constructor(socket, options = {}) {
    super(options);
    // Compatibility marker only; this browser socket does not encrypt data.
    this.encrypted = true;
    this.authorized = false;
    this.authorizationError = ERR_TLS_VALIDATION_UNAVAILABLE;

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
    throw createTlsUnavailableError();
  }

  negotiatedProtocol() { return null; }
}

/**
 * Simulated TLS server extending the browser runtime's net.Server.
 */
class TLSServer extends net.Server {
  constructor(options, connectionListener) {
    const normalized = normalizeServerOptions(options, connectionListener);
    super(normalized.connectionListener);

    // Compatibility marker only; this server does not perform TLS handshakes.
    this.secure = true;
  }
}

function createServer(options, connectionListener) {
  return new TLSServer(options, connectionListener);
}

function connect(port, host, options, callback) {
  const normalized = normalizeConnectOptions(port, host, options, callback);
  const socket = new TLSSocket(null, normalized.options);

  socket.connect(normalized.port, normalized.host, normalized.callback);
  return socket;
}

module.exports = {
  TLSSocket,
  Server: TLSServer,
  createServer,
  connect
};

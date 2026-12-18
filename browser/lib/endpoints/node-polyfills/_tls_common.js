'use strict';

const CLIENT_RENEG_LIMIT = 3;
const DEFAULT_ECDH_CURVE = 'auto';

const ERR_TLS_UNAVAILABLE = 'ERR_TLS_UNAVAILABLE';
const ERR_TLS_VALIDATION_UNAVAILABLE = 'ERR_TLS_VALIDATION_UNAVAILABLE';
const TLS_KEYING_MATERIAL_UNAVAILABLE_MESSAGE =
  'TLS keying material is unavailable in the simulated browser socket.';

function createTlsError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function createTlsUnavailableError(
  message = TLS_KEYING_MATERIAL_UNAVAILABLE_MESSAGE
) {
  return createTlsError(message, ERR_TLS_UNAVAILABLE);
}

function normalizeServerOptions(options, connectionListener) {
  if (typeof options === 'function') {
    return {
      options: {},
      connectionListener: options
    };
  }

  return { options, connectionListener };
}

function normalizeConnectOptions(port, host, options, callback) {
  if (typeof host === 'function') {
    return {
      port,
      host: undefined,
      options: {},
      callback: host
    };
  }

  if (typeof options === 'function') {
    return {
      port,
      host,
      options: {},
      callback: options
    };
  }

  return { port, host, options, callback };
}

module.exports = {
  CLIENT_RENEG_LIMIT,
  DEFAULT_ECDH_CURVE,
  ERR_TLS_UNAVAILABLE,
  ERR_TLS_VALIDATION_UNAVAILABLE,
  TLS_KEYING_MATERIAL_UNAVAILABLE_MESSAGE,
  createTlsError,
  createTlsUnavailableError,
  normalizeServerOptions,
  normalizeConnectOptions
};

'use strict';

const EventEmitter = require('events');

function unsupportedBuiltin(operation) {
  const error = new Error(
    "The Node.js '" + operation +
    "' operation is not available in the browser runtime because a V8 inspector backend is not provided."
  );
  error.code = 'ERR_UNSUPPORTED_BUILTIN';
  error.module = 'inspector';
  return error;
}

function notConnectedError() {
  const error = new Error(
    'The inspector session is not connected. Call session.connect() before posting messages.'
  );
  error.code = 'ERR_INSPECTOR_NOT_CONNECTED';
  return error;
}

function invalidArgumentType(name, expected, value) {
  const error = new TypeError(
    'The "' + name + '" argument must be ' + expected + '. Received ' + typeof value + '.'
  );
  error.code = 'ERR_INVALID_ARG_TYPE';
  return error;
}

class Session extends EventEmitter {
  constructor() {
    super();
    this._connected = false;
  }

  connect() {
    throw unsupportedBuiltin('inspector.Session.connect');
  }

  connectToMainThread() {
    throw unsupportedBuiltin('inspector.Session.connectToMainThread');
  }

  disconnect() {
    this._connected = false;
  }

  post(method, params, callback) {
    if (typeof method !== 'string') {
      throw invalidArgumentType('method', 'of type string', method);
    }

    if (typeof params === 'function' && callback === undefined) {
      callback = params;
      params = undefined;
    }

    if (params !== undefined && params !== null &&
        (typeof params !== 'object' || Array.isArray(params))) {
      throw invalidArgumentType('params', 'of type object', params);
    }

    if (callback !== undefined && typeof callback !== 'function') {
      throw invalidArgumentType('callback', 'of type function', callback);
    }

    if (!this._connected) throw notConnectedError();

    const error = unsupportedBuiltin('inspector protocol method ' + method);
    if (callback) {
      queueMicrotask(() => callback(error));
      return;
    }

    throw error;
  }

  _emitNotification(message) {
    if (!message || typeof message.method !== 'string') {
      throw invalidArgumentType('message.method', 'of type string', message?.method);
    }

    try {
      this.emit(message.method, message);
      this.emit('inspectorNotification', message);
    } catch (error) {
      if (typeof globalThis.process?.emitWarning === 'function') {
        globalThis.process.emitWarning(error);
      } else {
        throw error;
      }
    }
  }
}

const inspectorConsole = new Proxy(Object.create(null), {
  get(target, property) {
    if (property === 'then') return undefined;
    if (property === Symbol.toStringTag) return 'InspectorConsole';
    if (typeof property === 'symbol') return undefined;

    return function unsupportedInspectorConsoleMethod() {
      throw unsupportedBuiltin('inspector.console.' + String(property));
    };
  }
});

const networkMethods = [
  'requestWillBeSent',
  'responseReceived',
  'loadingFinished',
  'loadingFailed',
  'dataSent',
  'dataReceived'
];

const Network = Object.freeze(Object.fromEntries(
  networkMethods.map(method => [
    method,
    function unsupportedNetworkMethod() {
      throw unsupportedBuiltin('inspector.Network.' + method);
    }
  ])
));

const NetworkResources = Object.freeze({
  put() {
    throw unsupportedBuiltin('inspector.NetworkResources.put');
  }
});

module.exports = {
  url: () => undefined,
  console: inspectorConsole,
  Network,
  NetworkResources,
  open() {
    throw unsupportedBuiltin('inspector.open');
  },
  close() {},
  waitForDebugger() {
    throw unsupportedBuiltin('inspector.waitForDebugger');
  },
  Session
};

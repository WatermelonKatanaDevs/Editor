'use strict';

const assert = require('node:assert/strict');
const { existsSync, readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const EventEmitter = require('node:events');
const Stream = require('node:stream');
const { test } = require('node:test');

const polyfillDirectory = resolve(
  __dirname,
  '../../browser/lib/endpoints/node-polyfills'
);

function createHttpModule() {
  class HttpServer extends EventEmitter {
    constructor(requestListener) {
      super();
      this.requestListener = requestListener;
    }
  }

  class Agent {}
  class ClientRequest {}
  class IncomingMessage {}
  class ServerResponse {}

  return {
    Agent,
    globalAgent: new Agent(),
    Server: HttpServer,
    ClientRequest,
    request() {},
    get() {},
    IncomingMessage,
    ServerResponse,
    METHODS: ['GET', 'POST'],
    STATUS_CODES: { 200: 'OK' },
    maxHeaderSize: 16384,
    validateHeaderName() {},
    validateHeaderValue() {}
  };
}

function createRuntimeLoader(httpModule = createHttpModule()) {
  const moduleCache = new Map();
  const dependencies = [];
  const webSockets = [];
  const registeredServers = new Map();
  const dispatchedEvents = [];

  const runtimeBridge = {
    serverRegistry: {
      register(port, server) {
        registeredServers.set(port, server);
      },
      unregister(server) {
        const ports = [];
        for (const [port, registeredServer] of registeredServers) {
          if (registeredServer !== server) continue;
          registeredServers.delete(port);
          ports.push(port);
        }
        return ports;
      }
    },
    events: {
      dispatch(name, ...args) {
        dispatchedEvents.push({ name, args });
      }
    },
    network: {
      createWebSocket(url, protocol) {
        const socket = {
          url,
          protocol,
          readyState: 0,
          binaryType: '',
          sent: [],
          send(data) {
            this.sent.push(data);
          },
          close() {
            this.readyState = 3;
            if (typeof this.onclose === 'function') this.onclose();
          }
        };
        webSockets.push(socket);
        return socket;
      },
      isWebSocketOpen(socket) {
        return socket.readyState === 1;
      },
      isWebSocketClosed(socket) {
        return socket.readyState === 3;
      }
    }
  };

  function loadPolyfill(name) {
    if (moduleCache.has(name)) return moduleCache.get(name).exports;

    const filePath = resolve(polyfillDirectory, name + '.js');
    const source = readFileSync(filePath, 'utf8');
    const module = { exports: {} };
    moduleCache.set(name, module);

    function localRequire(specifier) {
      dependencies.push({ parent: name, specifier });

      if (specifier === 'editor:runtime-bridge') return runtimeBridge;
      if (specifier === 'events') return EventEmitter;
      if (specifier === 'stream') return Stream;
      if (specifier === 'http') return httpModule;

      if ([
        '_tls_common',
        '_tls_wrap',
        'https',
        'net',
        'tls'
      ].includes(specifier)) {
        return loadPolyfill(specifier);
      }

      throw new Error(
        'Unexpected test dependency "' + specifier + '" from "' + name + '".'
      );
    }

    const executeModule = new Function('require', 'module', 'exports', source);
    executeModule(localRequire, module, module.exports);
    return module.exports;
  }

  return {
    loadPolyfill,
    dependencies,
    webSockets,
    registeredServers,
    dispatchedEvents,
    runtimeBridge
  };
}

test('TLS internal modules can be imported directly before the public entry point', () => {
  const loader = createRuntimeLoader();
  const common = loader.loadPolyfill('_tls_common');
  const wrap = loader.loadPolyfill('_tls_wrap');
  const net = loader.loadPolyfill('net');

  assert.equal(typeof common.normalizeServerOptions, 'function');
  assert.equal(typeof common.normalizeConnectOptions, 'function');
  assert.equal(wrap.TLSSocket.prototype instanceof net.Socket, true);
  assert.equal(wrap.Server.prototype instanceof net.Server, true);

  const tls = loader.loadPolyfill('tls');
  assert.strictEqual(tls.TLSSocket, wrap.TLSSocket);
  assert.strictEqual(tls.Server, wrap.Server);
});

test('public TLS API preserves exports and internal constructor identity', () => {
  const loader = createRuntimeLoader();
  const tls = loader.loadPolyfill('tls');
  const common = loader.loadPolyfill('_tls_common');
  const wrap = loader.loadPolyfill('_tls_wrap');

  assert.deepEqual(
    Object.keys(tls).sort(),
    [
      'CLIENT_RENEG_LIMIT',
      'DEFAULT_ECDH_CURVE',
      'TLSSocket',
      'Server',
      'createServer',
      'connect'
    ].sort()
  );
  assert.strictEqual(tls.TLSSocket, wrap.TLSSocket);
  assert.strictEqual(tls.Server, wrap.Server);
  assert.strictEqual(tls.createServer, wrap.createServer);
  assert.strictEqual(tls.connect, wrap.connect);
  assert.equal(tls.CLIENT_RENEG_LIMIT, common.CLIENT_RENEG_LIMIT);
  assert.equal(tls.DEFAULT_ECDH_CURVE, common.DEFAULT_ECDH_CURVE);

  assert.equal(
    loader.dependencies.some(({ parent, specifier }) =>
      (parent === '_tls_common' || parent === '_tls_wrap') &&
      specifier === 'tls'
    ),
    false
  );
});

test('public TLS entry point can load first without circular initialization', () => {
  const loader = createRuntimeLoader();
  const tls = loader.loadPolyfill('tls');
  const wrap = loader.loadPolyfill('_tls_wrap');

  assert.strictEqual(tls.TLSSocket, wrap.TLSSocket);
  assert.strictEqual(tls.Server, wrap.Server);
});

test('shared TLS option normalization preserves supported overloads', () => {
  const common = createRuntimeLoader().loadPolyfill('_tls_common');
  const listener = () => {};
  const options = { requestCert: true };

  assert.deepEqual(common.normalizeServerOptions(listener), {
    options: {},
    connectionListener: listener
  });
  assert.deepEqual(common.normalizeServerOptions(options, listener), {
    options,
    connectionListener: listener
  });
  assert.deepEqual(common.normalizeConnectOptions(443, listener), {
    port: 443,
    host: undefined,
    options: {},
    callback: listener
  });
  assert.deepEqual(common.normalizeConnectOptions(443, 'example.test', listener), {
    port: 443,
    host: 'example.test',
    options: {},
    callback: listener
  });
  assert.deepEqual(common.normalizeConnectOptions(443, 'example.test', options), {
    port: 443,
    host: 'example.test',
    options,
    callback: undefined
  });
});

test('TLS socket and server retain net inheritance and simulated runtime behavior', () => {
  const loader = createRuntimeLoader();
  const tls = loader.loadPolyfill('tls');
  const net = loader.loadPolyfill('net');

  const connectionListener = () => {};
  const server = tls.createServer(connectionListener);
  assert.ok(server instanceof tls.Server);
  assert.ok(server instanceof net.Server);
  assert.strictEqual(server.listeners('connection')[0], connectionListener);
  assert.equal(server.secure, true);

  let listenCallbackCalled = false;
  server.listen(8443, () => {
    listenCallbackCalled = true;
  });

  assert.equal(listenCallbackCalled, true);
  assert.deepEqual(server.address(), {
    port: 8443,
    family: 'IPv4',
    address: '127.0.0.1'
  });
  assert.strictEqual(loader.registeredServers.get('8443'), server);
  assert.equal(loader.dispatchedEvents[0].name, 'serverstart');

  let closeCallbackCalled = false;
  server.close(() => {
    closeCallbackCalled = true;
  });
  assert.equal(closeCallbackCalled, true);
  assert.equal(server.address(), null);
  assert.equal(loader.registeredServers.has('8443'), false);
  assert.equal(loader.dispatchedEvents.at(-1).name, 'serverclose');

  const socket = tls.connect(443, 'example.test');
  assert.ok(socket instanceof tls.TLSSocket);
  assert.ok(socket instanceof net.Socket);
  assert.equal(socket.connecting, true);
  assert.equal(loader.webSockets.length, 1);
  assert.equal(loader.webSockets[0].url, 'wss://example.test:443');
  assert.equal(loader.webSockets[0].protocol, 'tcp-tunnel');

  let connectEventCalled = false;
  socket.once('connect', () => {
    connectEventCalled = true;
  });
  loader.webSockets[0].readyState = 1;
  loader.webSockets[0].onopen();

  assert.equal(socket.connecting, false);
  assert.equal(connectEventCalled, true);
  socket.destroy();
});

test('unsupported TLS capabilities remain explicitly unavailable', () => {
  const loader = createRuntimeLoader();
  const tls = loader.loadPolyfill('tls');
  const common = loader.loadPolyfill('_tls_common');
  const socket = new tls.TLSSocket();

  assert.equal(socket.encrypted, true);
  assert.equal(socket.authorized, false);
  assert.equal(socket.authorizationError, common.ERR_TLS_VALIDATION_UNAVAILABLE);
  assert.deepEqual(socket.getPeerCertificate(), {});
  assert.equal(socket.getCipher(), null);
  assert.equal(socket.getProtocol(), null);
  assert.equal(socket.getEphemeralKeyInfo(), null);
  assert.equal(socket.getFinished(), undefined);
  assert.equal(socket.getPeerFinished(), undefined);
  assert.deepEqual(socket.getSharedSigalgs(), []);
  assert.equal(socket.getSession(), null);
  assert.equal(socket.getTLSTicket(), null);
  assert.equal(socket.getX509Certificate(), undefined);
  assert.equal(socket.isSessionReused(), false);
  assert.equal(socket.negotiatedProtocol(), null);

  assert.throws(
    () => socket.exportKeyingMaterial(),
    error => error.code === common.ERR_TLS_UNAVAILABLE &&
      error.message === common.TLS_KEYING_MATERIAL_UNAVAILABLE_MESSAGE
  );
});

test('HTTPS continues to reuse HTTP classes and methods', () => {
  const http = createHttpModule();
  const loader = createRuntimeLoader(http);
  const https = loader.loadPolyfill('https');

  assert.deepEqual(
    Object.keys(https).sort(),
    [
      'Agent',
      'globalAgent',
      'Server',
      'createServer',
      'ClientRequest',
      'request',
      'get',
      'IncomingMessage',
      'ServerResponse',
      'METHODS',
      'STATUS_CODES',
      'maxHeaderSize',
      'validateHeaderName',
      'validateHeaderValue'
    ].sort()
  );

  for (const name of [
    'Agent',
    'globalAgent',
    'ClientRequest',
    'request',
    'get',
    'IncomingMessage',
    'ServerResponse',
    'METHODS',
    'STATUS_CODES',
    'maxHeaderSize',
    'validateHeaderName',
    'validateHeaderValue'
  ]) {
    assert.strictEqual(https[name], http[name], name + ' should be the HTTP export');
  }

  assert.notStrictEqual(https.Server, http.Server);
  assert.equal(https.Server.prototype instanceof http.Server, true);

  const requestListener = () => {};
  const server = https.createServer(requestListener);
  assert.ok(server instanceof https.Server);
  assert.ok(server instanceof http.Server);
  assert.strictEqual(server.requestListener, requestListener);
  assert.equal(server.secure, true);
  assert.equal(
    loader.dependencies.some(({ parent }) => parent === 'https'),
    true
  );
});

test('runtime builtin registry exposes both TLS internals as asset-backed polyfills', () => {
  const runtimeSource = readFileSync(
    resolve(__dirname, '../../browser/lib/endpoints/app.js'),
    'utf8'
  );

  assert.match(
    runtimeSource,
    /\["_tls_common", \{"asset":"_tls_common\.js","prefix":"optional","implementation":"polyfill","deprecated":false\}\]/
  );
  assert.match(
    runtimeSource,
    /\["_tls_wrap", \{"asset":"_tls_wrap\.js","prefix":"optional","implementation":"polyfill","deprecated":false\}\]/
  );

  assert.equal(existsSync(resolve(polyfillDirectory, '_tls_common.js')), true);
  assert.equal(existsSync(resolve(polyfillDirectory, '_tls_wrap.js')), true);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const polyfillDirectory = path.resolve(__dirname, '..');

function createRuntimeLoader() {
  const moduleCache = new Map();
  const registeredServers = new Map();
  const dispatchedEvents = [];
  const webSockets = [];
  const domainContext = {
    active: null,
    bindPromiseHandler(domain, callback) {
      return function(...args) {
        return domainContext.runInScope(domain, callback, this, args);
      };
    },
    runInScope(domain, callback, thisArg, args = []) {
      const previousDomain = domainContext.active;
      domainContext.active = domain;
      try {
        return Reflect.apply(callback, thisArg, args);
      } finally {
        domainContext.active = previousDomain;
      }
    }
  };

  const runtimeBridge = {
    domainContext,
    serverRegistry: {
      register(port, server) {
        registeredServers.set(String(port), server);
        return server;
      },
      unregister(server) {
        const ports = [];
        for (const [port, currentServer] of registeredServers) {
          if (currentServer !== server) continue;
          registeredServers.delete(port);
          ports.push(port);
        }
        return ports;
      },
      get(port) {
        return registeredServers.get(String(port));
      }
    },
    events: {
      dispatch(...args) {
        dispatchedEvents.push(args);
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

  function load(specifier) {
    if (specifier === 'editor:runtime-bridge') return runtimeBridge;

    const name = String(specifier).replace(/^node:/, '');
    if (name === 'buffer') return require('node:buffer');

    const modulePath = path.join(polyfillDirectory, name + '.js');
    if (!fs.existsSync(modulePath)) {
      return require(specifier.startsWith('node:') ? specifier : 'node:' + specifier);
    }

    if (moduleCache.has(name)) return moduleCache.get(name).exports;

    const module = { id: name, filename: modulePath, exports: {} };
    moduleCache.set(name, module);

    const localRequire = dependency => load(dependency);
    const source = fs.readFileSync(modulePath, 'utf8');
    const factory = new Function(
      'exports',
      'require',
      'module',
      '__filename',
      '__dirname',
      source
    );

    try {
      factory(module.exports, localRequire, module, modulePath, polyfillDirectory);
    } catch (error) {
      moduleCache.delete(name);
      throw error;
    }

    return module.exports;
  }

  return {
    load,
    runtimeBridge,
    registeredServers,
    dispatchedEvents,
    webSockets
  };
}

function assertTlsModuleIdentities(loader) {
  const common = loader.load('_tls_common');
  const wrap = loader.load('_tls_wrap');
  const net = loader.load('net');
  const tls = loader.load('tls');

  assert.strictEqual(loader.load('node:_tls_common'), common);
  assert.strictEqual(loader.load('node:_tls_wrap'), wrap);
  assert.strictEqual(tls.TLSSocket, wrap.TLSSocket);
  assert.strictEqual(tls.Server, wrap.Server);
  assert.strictEqual(tls.createServer, wrap.createServer);
  assert.strictEqual(tls.connect, wrap.connect);
  assert.strictEqual(tls.CLIENT_RENEG_LIMIT, common.CLIENT_RENEG_LIMIT);
  assert.strictEqual(tls.DEFAULT_ECDH_CURVE, common.DEFAULT_ECDH_CURVE);

  assert.ok(wrap.TLSSocket.prototype instanceof net.Socket);
  assert.ok(wrap.Server.prototype instanceof net.Server);

  return { common, wrap, net, tls };
}

test('TLS internals and public API are safe in different import orders', () => {
  const importOrders = [
    ['_tls_common', '_tls_wrap', 'tls'],
    ['_tls_wrap', '_tls_common', 'tls'],
    ['tls', '_tls_wrap', '_tls_common'],
    ['_tls_common', 'tls', '_tls_wrap']
  ];

  for (const importOrder of importOrders) {
    const loader = createRuntimeLoader();
    for (const specifier of importOrder) loader.load(specifier);
    assertTlsModuleIdentities(loader);
  }
});

test('public TLS entry point exposes the existing API without duplicate classes', () => {
  const loader = createRuntimeLoader();
  const { common, wrap, tls } = assertTlsModuleIdentities(loader);

  assert.deepStrictEqual(
    Object.keys(tls).sort(),
    [
      'TLSSocket',
      'Server',
      'createServer',
      'connect',
      'CLIENT_RENEG_LIMIT',
      'DEFAULT_ECDH_CURVE'
    ].sort()
  );

  assert.strictEqual(tls.TLSSocket, wrap.TLSSocket);
  assert.strictEqual(tls.Server, wrap.Server);
  assert.strictEqual(tls.createServer, wrap.createServer);
  assert.strictEqual(tls.connect, wrap.connect);
  assert.strictEqual(tls.CLIENT_RENEG_LIMIT, common.CLIENT_RENEG_LIMIT);
  assert.strictEqual(tls.DEFAULT_ECDH_CURVE, common.DEFAULT_ECDH_CURVE);

  const publicSource = fs.readFileSync(path.join(polyfillDirectory, 'tls.js'), 'utf8');
  assert.doesNotMatch(publicSource, /class\s+(?:TLSSocket|TLSServer|Server)\b/);
});

test('shared TLS option normalization preserves supported overloads', () => {
  const { common } = assertTlsModuleIdentities(createRuntimeLoader());
  const listener = () => {};
  const options = { requestCert: true };

  assert.deepStrictEqual(common.normalizeServerOptions(listener), {
    options: {},
    connectionListener: listener
  });
  assert.deepStrictEqual(common.normalizeServerOptions(options, listener), {
    options,
    connectionListener: listener
  });
  assert.deepStrictEqual(common.normalizeConnectOptions(443, listener), {
    port: 443,
    host: undefined,
    options: {},
    callback: listener
  });
  assert.deepStrictEqual(
    common.normalizeConnectOptions(443, 'example.test', listener),
    {
      port: 443,
      host: 'example.test',
      options: {},
      callback: listener
    }
  );
  assert.deepStrictEqual(
    common.normalizeConnectOptions(443, 'example.test', options),
    {
      port: 443,
      host: 'example.test',
      options,
      callback: undefined
    }
  );
});

test('TLS server and socket retain net inheritance and browser runtime integration', () => {
  const loader = createRuntimeLoader();
  const { net, tls } = assertTlsModuleIdentities(loader);
  const connectionListener = () => {};
  const server = tls.createServer(connectionListener);

  assert.ok(server instanceof tls.Server);
  assert.ok(server instanceof net.Server);
  assert.strictEqual(server.listeners('connection')[0], connectionListener);
  assert.strictEqual(server.secure, true);

  let listenCallbackCalled = false;
  server.listen(43129, () => {
    listenCallbackCalled = true;
  });

  assert.strictEqual(listenCallbackCalled, true);
  assert.strictEqual(server.listening, true);
  assert.deepStrictEqual(server.address(), {
    port: 43129,
    family: 'IPv4',
    address: '127.0.0.1'
  });
  assert.strictEqual(loader.registeredServers.get('43129'), server);

  server.close();
  assert.strictEqual(server.listening, false);
  assert.strictEqual(server.address(), null);
  assert.strictEqual(loader.registeredServers.has('43129'), false);
  assert.deepStrictEqual(
    loader.dispatchedEvents.map(event => event[0]),
    ['serverstart', 'serverclose']
  );

  const socket = tls.connect(443, 'example.test');
  assert.ok(socket instanceof tls.TLSSocket);
  assert.ok(socket instanceof net.Socket);
  assert.strictEqual(socket.connecting, true);
  assert.strictEqual(loader.webSockets.length, 1);
  assert.strictEqual(loader.webSockets[0].url, 'wss://example.test:443');
  assert.strictEqual(loader.webSockets[0].protocol, 'tcp-tunnel');

  let connectEventCalled = false;
  socket.once('connect', () => {
    connectEventCalled = true;
  });
  loader.webSockets[0].readyState = 1;
  loader.webSockets[0].onopen();

  assert.strictEqual(socket.connecting, false);
  assert.strictEqual(connectEventCalled, true);
  socket.destroy();
});

test('unsupported TLS capabilities stay unavailable and authorization stays false', () => {
  const loader = createRuntimeLoader();
  const { common, tls } = assertTlsModuleIdentities(loader);
  const socket = new tls.TLSSocket();

  assert.strictEqual(socket.encrypted, true);
  assert.strictEqual(socket.authorized, false);
  assert.strictEqual(socket.authorizationError, common.ERR_TLS_VALIDATION_UNAVAILABLE);

  assert.deepStrictEqual(socket.getPeerCertificate(), {});
  assert.strictEqual(socket.getCipher(), null);
  assert.strictEqual(socket.getProtocol(), null);
  assert.strictEqual(socket.getEphemeralKeyInfo(), null);
  assert.strictEqual(socket.getFinished(), undefined);
  assert.strictEqual(socket.getPeerFinished(), undefined);
  assert.deepStrictEqual(socket.getSharedSigalgs(), []);
  assert.strictEqual(socket.getSession(), null);
  assert.strictEqual(socket.getTLSTicket(), null);
  assert.strictEqual(socket.getX509Certificate(), undefined);
  assert.strictEqual(socket.isSessionReused(), false);
  assert.strictEqual(socket.negotiatedProtocol(), null);

  assert.throws(
    () => socket.exportKeyingMaterial(),
    error => error.code === common.ERR_TLS_UNAVAILABLE &&
      error.message === common.TLS_KEYING_MATERIAL_UNAVAILABLE_MESSAGE
  );
});

test('HTTPS continues to reuse the HTTP classes and client methods', () => {
  const loader = createRuntimeLoader();
  const http = loader.load('http');
  const https = loader.load('https');

  assert.strictEqual(https.Agent, http.Agent);
  assert.strictEqual(https.globalAgent, http.globalAgent);
  assert.strictEqual(https.ClientRequest, http.ClientRequest);
  assert.strictEqual(https.IncomingMessage, http.IncomingMessage);
  assert.strictEqual(https.ServerResponse, http.ServerResponse);
  assert.strictEqual(https.request, http.request);
  assert.strictEqual(https.get, http.get);
  assert.strictEqual(https.METHODS, http.METHODS);
  assert.strictEqual(https.STATUS_CODES, http.STATUS_CODES);
  assert.strictEqual(https.maxHeaderSize, http.maxHeaderSize);
  assert.strictEqual(https.validateHeaderName, http.validateHeaderName);
  assert.strictEqual(https.validateHeaderValue, http.validateHeaderValue);
  assert.ok(https.Server.prototype instanceof http.Server);

  const requestListener = () => {};
  const server = https.createServer(requestListener);
  assert.ok(server instanceof https.Server);
  assert.ok(server instanceof http.Server);
  assert.strictEqual(server.secure, true);
});

test('worker and legacy loaders expose both internal TLS modules as asset-backed builtins', () => {
  const workerSource = fs.readFileSync(
    path.resolve(polyfillDirectory, '../../app.js'),
    'utf8'
  );
  const legacySource = fs.readFileSync(
    path.resolve(polyfillDirectory, '../../app-old.js'),
    'utf8'
  );

  for (const name of ['_tls_common', '_tls_wrap']) {
    assert.match(
      workerSource,
      new RegExp(
        '\\["' + name +
        '"\\s*,\\s*\\{"asset":"' + name +
        '\\.js","prefix":"optional","implementation":"polyfill"'
      )
    );
    assert.match(
      legacySource,
      new RegExp("\\['" + name + "', '" + name + "\\.js'\\]")
    );
    assert.ok(fs.existsSync(path.join(polyfillDirectory, name + '.js')));
  }
});

test('TLS internal modules do not import the public TLS entry point', () => {
  for (const name of ['_tls_common', '_tls_wrap']) {
    const source = fs.readFileSync(
      path.join(polyfillDirectory, name + '.js'),
      'utf8'
    );
    assert.doesNotMatch(source, /require\s*\(\s*['"](?:node:)?tls['"]\s*\)/);
  }

  const loader = createRuntimeLoader();
  const { wrap, tls } = assertTlsModuleIdentities(loader);
  assert.strictEqual(tls.TLSSocket, wrap.TLSSocket);
  assert.strictEqual(tls.Server, wrap.Server);
});

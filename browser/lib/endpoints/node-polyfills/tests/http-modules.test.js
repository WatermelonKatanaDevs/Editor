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
  const workspaceFiles = new Map();
  const workspaceFilesystem = {
    existsSync(filePath) {
      return workspaceFiles.has(String(filePath).replace(/^\/+/, ''));
    },
    isDirectorySync() {
      return false;
    },
    getFileSize(filePath) {
      const data = workspaceFiles.get(String(filePath).replace(/^\/+/, ''));
      return data ? data.byteLength : null;
    },
    readFileRangeSync(filePath, position = 0, length = Infinity) {
      const data = workspaceFiles.get(String(filePath).replace(/^\/+/, ''));
      if (!data) return null;
      return data.subarray(position, length === Infinity ? data.byteLength : position + length);
    },
    readFileSync(filePath) {
      return workspaceFiles.get(String(filePath).replace(/^\/+/, '')) || null;
    }
  };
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
    fileSystem: {
      instance: workspaceFilesystem,
      rootfolder: '',
      cwd: '/'
    },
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
    setFile(filePath, data) {
      workspaceFiles.set(String(filePath).replace(/^\/+/, ''), Buffer.from(data));
    }
  };
}

function assertModuleIdentities(loader) {
  const common = loader.load('_http_common');
  const incoming = loader.load('_http_incoming');
  const outgoing = loader.load('_http_outgoing');
  const agent = loader.load('_http_agent');
  const client = loader.load('_http_client');
  const server = loader.load('_http_server');
  const http = loader.load('http');
  const https = loader.load('https');

  assert.strictEqual(loader.load('node:_http_common'), common);
  assert.strictEqual(http.METHODS, common.METHODS);
  assert.strictEqual(http.STATUS_CODES, common.STATUS_CODES);
  assert.strictEqual(http.maxHeaderSize, common.maxHeaderSize);
  assert.strictEqual(http.validateHeaderName, common.validateHeaderName);
  assert.strictEqual(http.validateHeaderValue, common.validateHeaderValue);

  assert.strictEqual(http.Agent, agent.Agent);
  assert.strictEqual(http.globalAgent, agent.globalAgent);
  assert.strictEqual(http.IncomingMessage, incoming.IncomingMessage);
  assert.strictEqual(http.OutgoingMessage, outgoing.OutgoingMessage);
  assert.strictEqual(http.ClientRequest, client.ClientRequest);
  assert.strictEqual(http.Server, server.Server);
  assert.strictEqual(http.ServerResponse, server.ServerResponse);
  assert.strictEqual(http.createServer, server.createServer);
  assert.strictEqual(http.request, client.request);
  assert.strictEqual(http.get, client.get);

  assert.strictEqual(https.Agent, http.Agent);
  assert.strictEqual(https.globalAgent, http.globalAgent);
  assert.strictEqual(https.ClientRequest, http.ClientRequest);
  assert.strictEqual(https.IncomingMessage, http.IncomingMessage);
  assert.strictEqual(https.OutgoingMessage, http.OutgoingMessage);
  assert.strictEqual(https.ServerResponse, http.ServerResponse);
  assert.strictEqual(https.request, http.request);
  assert.strictEqual(https.get, http.get);
  assert.strictEqual(https.METHODS, http.METHODS);
  assert.strictEqual(https.STATUS_CODES, http.STATUS_CODES);
  assert.ok(https.Server.prototype instanceof http.Server);

  const originalAgent = http.globalAgent;
  const replacementAgent = new agent.Agent({ maxSockets: 2 });
  http.globalAgent = replacementAgent;
  assert.strictEqual(agent.globalAgent, replacementAgent);
  assert.strictEqual(https.globalAgent, replacementAgent);

  const request = http.request('https://example.test/agent-check');
  assert.strictEqual(request.agent, replacementAgent);
  request.destroy();
  http.globalAgent = originalAgent;

  const httpsServer = https.createServer(() => {});
  assert.ok(httpsServer instanceof http.Server);
  assert.strictEqual(httpsServer.secure, true);

  return { common, incoming, outgoing, agent, client, server, http, https };
}

test('internal HTTP imports are safe in different valid import orders', () => {
  const importOrders = [
    [
      '_http_common',
      '_http_incoming',
      '_http_outgoing',
      '_http_agent',
      '_http_client',
      '_http_server',
      'http',
      'https'
    ],
    [
      'https',
      '_http_server',
      '_http_client',
      '_http_agent',
      '_http_outgoing',
      '_http_incoming',
      '_http_common'
    ],
    [
      '_http_server',
      '_http_common',
      '_http_incoming',
      '_http_outgoing',
      'http',
      'https'
    ],
    [
      '_http_client',
      '_http_agent',
      '_http_common',
      '_http_incoming',
      '_http_outgoing',
      'https'
    ]
  ];

  for (const importOrder of importOrders) {
    const loader = createRuntimeLoader();
    for (const specifier of importOrder) loader.load(specifier);
    assertModuleIdentities(loader);
  }
});

test('HTTP classes inherit from the shared stream polyfill constructors', () => {
  const loader = createRuntimeLoader();
  const { http, outgoing } = assertModuleIdentities(loader);
  const Stream = loader.load('stream');

  assert.ok(http.IncomingMessage.prototype instanceof Stream.Readable);
  assert.ok(http.ServerResponse.prototype instanceof Stream.Writable);
  assert.ok(http.ClientRequest.prototype instanceof Stream.Writable);
  assert.strictEqual(
    Object.getPrototypeOf(http.ServerResponse.prototype),
    outgoing.OutgoingMessage.prototype
  );
  assert.strictEqual(
    Object.getPrototypeOf(http.ClientRequest.prototype),
    outgoing.OutgoingMessage.prototype
  );
});

test('IncomingMessage preserves binary request bodies', async () => {
  const loader = createRuntimeLoader();
  const { IncomingMessage } = loader.load('_http_incoming');
  const expected = Buffer.from([0, 1, 127, 128, 254, 255]);
  const incoming = new IncomingMessage(
    '/upload',
    'POST',
    { 'content-type': 'application/octet-stream' },
    new Uint8Array(expected)
  );
  const chunks = [];

  incoming.on('data', chunk => chunks.push(Buffer.from(chunk)));
  await new Promise((resolve, reject) => {
    incoming.once('end', resolve);
    incoming.once('error', reject);
  });

  assert.deepEqual(Buffer.concat(chunks), expected);
  assert.equal(incoming.complete, true);
});

test('IncomingMessage keeps an unconsumed empty polling request open at EOF', async () => {
  const loader = createRuntimeLoader();
  const { IncomingMessage } = loader.load('_http_incoming');
  const request = new IncomingMessage('/socket.io/?EIO=4&transport=polling', 'GET', {}, null);
  const events = [];

  request.on('end', () => events.push('end'));
  request.on('close', () => events.push('close'));

  await new Promise(resolve => setImmediate(resolve));

  assert.equal(request.complete, true);
  assert.equal(request._readableState.ended, true);
  assert.equal(request.readableEnded, false);
  assert.equal(request.destroyed, false);
  assert.deepEqual(events, []);

  const closed = new Promise(resolve => request.once('close', resolve));
  request.resume();
  await closed;

  assert.deepEqual(events, ['end', 'close']);
  assert.equal(request.destroyed, true);
});

test('shared header validation is exposed and used by outgoing messages', () => {
  const loader = createRuntimeLoader();
  const { common, http } = assertModuleIdentities(loader);

  assert.doesNotThrow(() => http.validateHeaderName('x-example_token'));
  assert.doesNotThrow(() => http.validateHeaderValue('x-example', ['one', 'two']));

  assert.throws(
    () => http.validateHeaderName('invalid header'),
    error => error.code === 'ERR_INVALID_HTTP_TOKEN'
  );
  assert.throws(
    () => http.validateHeaderValue('x-example', 'bad\nvalue'),
    error => error.code === 'ERR_INVALID_CHAR'
  );
  assert.throws(
    () => http.validateHeaderValue('x-example', undefined),
    error => error.code === 'ERR_HTTP_INVALID_HEADER_VALUE'
  );

  const response = new http.ServerResponse();
  assert.throws(
    () => response.setHeader('invalid header', 'value'),
    error => error.code === 'ERR_INVALID_HTTP_TOKEN'
  );
  assert.throws(
    () => response.appendHeader('x-example', 'bad\rvalue'),
    error => error.code === 'ERR_INVALID_CHAR'
  );
  response.setHeader('X-Example', 'one');
  response.appendHeader('x-example', 'two');
  assert.deepStrictEqual(response.getHeader('X-EXAMPLE'), ['one', 'two']);
  assert.strictEqual(common.normalizeHeaderName('X-Example'), 'x-example');
});

test('IncomingMessage buffers its body and uses the shared Readable implementation', async () => {
  const loader = createRuntimeLoader();
  const { http } = assertModuleIdentities(loader);

  const incoming = new http.IncomingMessage('/submit', 'POST', { 'X-Example': 'yes' }, 'payload');
  incoming.setEncoding('utf8');

  const body = await new Promise((resolve, reject) => {
    let value = '';
    incoming.on('data', chunk => { value += chunk; });
    incoming.once('end', () => resolve(value));
    incoming.once('error', reject);
  });

  assert.strictEqual(body, 'payload');
  assert.strictEqual(incoming.method, 'POST');
  assert.strictEqual(incoming.headers['x-example'], 'yes');
  assert.strictEqual(incoming.complete, true);
});

test('ServerResponse reports response-construction failures instead of hanging', async () => {
  const loader = createRuntimeLoader();
  const { http } = assertModuleIdentities(loader);
  const response = new http.ServerResponse();
  response.statusCode = 0;

  const error = await new Promise(resolve => {
    response.once('error', resolve);
    response.end();
  });

  assert.ok(error instanceof Error);
  assert.equal(response.destroyed, true);
});

test('ServerResponse preserves null bodies for no-content statuses', async () => {
  const loader = createRuntimeLoader();
  const { http } = assertModuleIdentities(loader);

  for (const statusCode of [204, 304]) {
    const webResponse = await new Promise((resolve, reject) => {
      const response = new http.ServerResponse(resolve);
      response.on('error', reject);
      response.statusCode = statusCode;
      response.end();
    });

    assert.equal(webResponse.status, statusCode);
    assert.equal(webResponse.body, null);
    assert.equal(await webResponse.arrayBuffer().then(body => body.byteLength), 0);
  }
});

test('ServerResponse writes a Web Response through its inherited Writable implementation', async () => {
  const loader = createRuntimeLoader();
  const { http } = assertModuleIdentities(loader);

  const webResponse = await new Promise((resolve, reject) => {
    const response = new http.ServerResponse(resolve);
    response.on('error', reject);
    response.writeHead(201, {
      'content-type': 'text/plain',
      'x-result': 'created'
    });
    response.write('first ');
    response.end('second');
  });

  assert.strictEqual(webResponse.status, 201);
  assert.strictEqual(webResponse.headers.get('x-result'), 'created');
  assert.strictEqual(await webResponse.text(), 'first second');
});

test('ServerResponse streams chunks and waits for body reader demand', async () => {
  const loader = createRuntimeLoader();
  const { http } = assertModuleIdentities(loader);
  let serverResponse;

  const webResponse = await new Promise((resolve, reject) => {
    serverResponse = new http.ServerResponse(resolve);
    serverResponse.once('error', reject);
    serverResponse.write('first');
    serverResponse.end('second');
  });

  assert.equal(serverResponse.chunks, undefined);
  assert.equal(serverResponse.writableFinished, false);

  const reader = webResponse.body.getReader();
  const first = await reader.read();
  assert.equal(Buffer.from(first.value).toString(), 'first');

  const second = await reader.read();
  assert.equal(Buffer.from(second.value).toString(), 'second');

  const final = await reader.read();
  assert.equal(final.done, true);
  assert.equal(serverResponse.writableFinished, true);
});

test('ServerResponse streams large assets across repeated backpressure cycles', async () => {
  const loader = createRuntimeLoader();
  const { http } = assertModuleIdentities(loader);
  const expected = Buffer.alloc(384 * 1024);

  for (let index = 0; index < expected.length; index++) {
    expected[index] = (index * 31 + 17) & 0xff;
  }

  const webResponsePromise = new Promise((resolve, reject) => {
    const response = new http.ServerResponse(resolve);
    response.once('error', reject);

    for (let offset = 0; offset < expected.length; offset += 65536) {
      response.write(expected.subarray(offset, offset + 65536));
    }
    response.end();
  });

  const webResponse = await webResponsePromise;
  const actual = Buffer.from(await webResponse.arrayBuffer());

  assert.equal(actual.length, expected.length);
  assert.deepEqual(actual, expected);
});

test('filesystem ReadStream pipes a complete large asset through ServerResponse', async () => {
  const loader = createRuntimeLoader();
  const { http } = assertModuleIdentities(loader);
  const filesystem = loader.load('fs');
  const expected = Buffer.alloc(768 * 1024);

  for (let index = 0; index < expected.length; index++) {
    expected[index] = (index * 17 + 93) & 0xff;
  }
  loader.setFile('/large-asset.js', expected);

  let responseStream;
  const webResponsePromise = new Promise((resolve, reject) => {
    responseStream = new http.ServerResponse(resolve);
    responseStream.once('error', reject);
  });
  const source = filesystem.createReadStream('/large-asset.js', { highWaterMark: 65536 });
  source.once('error', error => responseStream.destroy(error));
  source.pipe(responseStream);

  const webResponse = await webResponsePromise;
  const actual = Buffer.from(await webResponse.arrayBuffer());

  assert.equal(actual.length, expected.length);
  assert.deepEqual(actual, expected);
  assert.equal(source.closed, true);
  assert.equal(filesystem._descriptors.size, 0);
});

test('destroying a partially written ServerResponse rejects its body stream', async () => {
  const loader = createRuntimeLoader();
  const { http } = assertModuleIdentities(loader);
  let serverResponse;
  const webResponsePromise = new Promise(resolve => {
    serverResponse = new http.ServerResponse(resolve);
  });
  serverResponse.on('error', () => {});
  serverResponse.write('partial response');

  const webResponse = await webResponsePromise;
  serverResponse.destroy(new Error('handler failed'));
  await assert.rejects(webResponse.text(), /handler failed/);
});

test('ClientRequest uses the browser fetch transport and preserves domain callbacks', async () => {
  const loader = createRuntimeLoader();
  const { http } = assertModuleIdentities(loader);
  const originalFetch = globalThis.fetch;
  const requestDomain = { name: 'http-client-test-domain' };
  let capturedRequest = null;

  globalThis.fetch = async (url, init) => {
    capturedRequest = { url, init };
    return new Response('client response', {
      status: 202,
      headers: { 'x-remote-result': 'ok' }
    });
  };

  try {
    const resultPromise = new Promise((resolve, reject) => {
      const request = http.request(
        'https://example.test/resource?mode=polyfill',
        {
          method: 'POST',
          headers: { 'x-request-header': 'present' }
        },
        incoming => {
          const callbackDomain = loader.runtimeBridge.domainContext.active;
          incoming.setEncoding('utf8');
          let body = '';
          incoming.on('data', chunk => { body += chunk; });
          incoming.once('end', () => resolve({ incoming, body, callbackDomain }));
        }
      );

      request.on('error', reject);
      loader.runtimeBridge.domainContext.active = requestDomain;
      request.end('request body');
      loader.runtimeBridge.domainContext.active = null;
    });

    const result = await resultPromise;
    assert.ok(capturedRequest);
    assert.strictEqual(capturedRequest.url, 'https://example.test/resource?mode=polyfill');
    assert.strictEqual(capturedRequest.init.method, 'POST');
    assert.strictEqual(String(capturedRequest.init.body), 'request body');
    assert.strictEqual(capturedRequest.init.headers.get('x-request-header'), 'present');
    assert.strictEqual(result.body, 'client response');
    assert.strictEqual(result.incoming.statusCode, 202);
    assert.strictEqual(result.incoming.headers['x-remote-result'], 'ok');
    assert.strictEqual(result.callbackDomain, requestDomain);
  } finally {
    globalThis.fetch = originalFetch;
    loader.runtimeBridge.domainContext.active = null;
  }
});

test('ClientRequest abort propagates to the Fetch AbortSignal', async () => {
  const loader = createRuntimeLoader();
  const { http } = assertModuleIdentities(loader);
  const originalFetch = globalThis.fetch;
  let capturedSignal;
  let fetchStartedResolve;
  let abortPromise;
  const fetchStarted = new Promise(resolve => { fetchStartedResolve = resolve; });

  globalThis.fetch = (url, init) => {
    capturedSignal = init.signal;
    fetchStartedResolve();
    abortPromise = new Promise(resolve => {
      capturedSignal.addEventListener('abort', resolve, { once: true });
    });
    return new Promise((resolve, reject) => {
      capturedSignal.addEventListener('abort', () => reject(capturedSignal.reason), { once: true });
    });
  };

  try {
    const request = http.get('https://example.test/abort');
    request.on('error', () => {});
    await fetchStarted;
    assert.ok(capturedSignal instanceof AbortSignal);

    request.destroy();
    await abortPromise;
    assert.equal(capturedSignal.aborted, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Worker WebSocket server socket configures stream watermarks through stream state', () => {
  const workerSource = fs.readFileSync(
    path.resolve(polyfillDirectory, '../app.js'),
    'utf8'
  );
  const socketStart = workerSource.indexOf('class ServerSideSocket extends netModule.Socket');
  const socketEnd = workerSource.indexOf('const serverSideSocket = new ServerSideSocket()', socketStart);

  assert.notEqual(socketStart, -1, 'Worker ServerSideSocket implementation should exist');
  assert.notEqual(socketEnd, -1, 'Worker ServerSideSocket construction should exist');

  const socketSource = workerSource.slice(socketStart, socketEnd);

  assert.equal(socketSource.includes('this.readableHighWaterMark ='), false);
  assert.equal(socketSource.includes('this.writableHighWaterMark ='), false);
  assert.ok(socketSource.includes('Object.assign(this._readableState, {'));
  assert.ok(socketSource.includes('Object.assign(this._writableState, {'));
  assert.equal(
    socketSource.split('highWaterMark: 16 * 1024').length - 1,
    2,
    'readable and writable watermarks should be configured on their internal states'
  );

  const { Socket } = createRuntimeLoader().load('net');
  const socket = new Socket();
  assert.equal(socket.readableHighWaterMark, socket._readableState.highWaterMark);
  assert.equal(socket.writableHighWaterMark, socket._writableState.highWaterMark);
  socket.destroy();
});

test('Server lifecycle continues to use the runtime registry and bridge events', () => {
  const loader = createRuntimeLoader();
  const { http } = assertModuleIdentities(loader);
  let listenCallbackCalled = false;
  let closeCallbackCalled = false;

  const server = http.createServer();
  server.listen(43127, () => { listenCallbackCalled = true; });

  assert.strictEqual(listenCallbackCalled, true);
  assert.strictEqual(server.listening, true);
  assert.deepStrictEqual(server.address(), {
    port: 43127,
    family: 'IPv4',
    address: '127.0.0.1'
  });
  assert.strictEqual(loader.registeredServers.get('43127'), server);

  server.setTimeout(250);
  assert.strictEqual(server.timeout, 250);
  server.close(() => { closeCallbackCalled = true; });

  assert.strictEqual(closeCallbackCalled, true);
  assert.strictEqual(server.listening, false);
  assert.strictEqual(loader.registeredServers.has('43127'), false);
  assert.deepStrictEqual(
    loader.dispatchedEvents.map(event => event[0]),
    ['serverstart', 'serverclose']
  );
});

test('worker and legacy loaders expose each internal HTTP module as an asset-backed builtin', () => {
  const workerSource = fs.readFileSync(
    path.resolve(polyfillDirectory, '../app.js'),
    'utf8'
  );
  const legacySource = fs.readFileSync(
    path.resolve(polyfillDirectory, '../app-old.js'),
    'utf8'
  );

  for (const name of [
    '_http_common',
    '_http_incoming',
    '_http_outgoing',
    '_http_agent',
    '_http_client',
    '_http_server'
  ]) {
    const workerEntry = '["' + name + '", {"asset":"' + name + '.js","prefix":"optional","implementation":"polyfill"';
    const legacyEntry = "['" + name + "', '" + name + ".js']";

    assert.ok(workerSource.includes(workerEntry), 'Worker loader is missing ' + name);
    assert.ok(legacySource.includes(legacyEntry), 'Legacy loader is missing ' + name);
  }
});

test('internal modules do not depend on the public http entry point', () => {
  for (const name of [
    '_http_common',
    '_http_incoming',
    '_http_outgoing',
    '_http_agent',
    '_http_client',
    '_http_server'
  ]) {
    const source = fs.readFileSync(path.join(polyfillDirectory, name + '.js'), 'utf8');
    assert.doesNotMatch(source, /require\s*\(\s*['"](?:node:)?http['"]\s*\)/);
  }

  const publicSource = fs.readFileSync(path.join(polyfillDirectory, 'http.js'), 'utf8');
  assert.doesNotMatch(publicSource, /class\s+(?:Server|IncomingMessage|OutgoingMessage|ServerResponse|ClientRequest)\b/);
});

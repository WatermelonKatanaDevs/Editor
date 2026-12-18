'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const networkSourcePath = path.resolve(__dirname, '../../../network.js');
const networkSource = fs.readFileSync(networkSourcePath, 'utf8');

function loadNetworkClass() {
  class TestRequest extends Request {}
  class TestResponse extends Response {}
  class TestWebSocket {}

  const windowObject = {
    fetch: globalThis.fetch,
    WebSocket: TestWebSocket,
    XMLHttpRequest: class TestXMLHttpRequest {},
    Request: TestRequest,
    Response: TestResponse,
    frames: []
  };
  windowObject.parent = windowObject;

  const context = {
    window: windowObject,
    Request: TestRequest,
    Response: TestResponse,
    Headers,
    URL,
    Blob,
    AbortController,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    ArrayBuffer,
    Set,
    Map,
    Promise,
    Object,
    String,
    Number,
    Math,
    RegExp,
    Error,
    TypeError,
    Symbol,
    Reflect,
    Date,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    wait: milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
    getReliablePageURL: () => 'https://editor.example/'
  };

  return vm.runInNewContext(networkSource + '\nNetwork;', context, {
    filename: 'browser/lib/network.js'
  });
}

test('runtime endpoint registration routes localhost asset requests through the emulator network', async () => {
  const Network = loadNetworkClass();
  const network = new Network();
  const requestedUrls = [];
  const runtimeEndpoint = {
    __editorRuntimeEndpoint: false,
    dispatchEvent() {},
    async handleRequest(request) {
      requestedUrls.push(request.url);
      return new Response('socket.io asset', {
        status: 200,
        headers: { 'content-type': 'text/javascript' }
      });
    }
  };

  network.replaceRuntimeEndpoint(runtimeEndpoint);

  assert.strictEqual(network.endpoints[0], runtimeEndpoint);
  assert.strictEqual(runtimeEndpoint.__editorRuntimeEndpoint, true);

  const response = await network.request(
    'https://localhost:3000/socket.io/socket.io.js',
    undefined,
    {},
    'script[src]'
  );

  assert.strictEqual(response.status, 200);
  assert.strictEqual(await response.text(), 'socket.io asset');
  assert.deepStrictEqual(requestedUrls, [
    'https://localhost:3000/socket.io/socket.io.js'
  ]);
});

test('destroying an older emulator endpoint does not remove its replacement', () => {
  const Network = loadNetworkClass();
  const network = new Network();
  const firstEndpoint = { __editorRuntimeEndpoint: false };
  const secondEndpoint = { __editorRuntimeEndpoint: false };

  network.replaceRuntimeEndpoint(firstEndpoint);
  network.replaceRuntimeEndpoint(secondEndpoint);

  assert.strictEqual(network.removeRuntimeEndpoint(firstEndpoint), false);
  assert.strictEqual(network.endpoints[0], secondEndpoint);
  assert.strictEqual(network.removeRuntimeEndpoint(secondEndpoint), true);
  assert.strictEqual(network.endpoints.length, 0);
});

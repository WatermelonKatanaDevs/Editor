'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const nativeCrypto = require('node:crypto');
const { PassThrough } = require('node:stream');

const polyfillDirectory = path.resolve(__dirname, '..');

test('crypto.pbkdf2Sync derives real keys with every supported digest', () => {
  const crypto = require('../crypto');

  for (const digest of ['md5', 'sha1', 'sha256']) {
    const expected = nativeCrypto.pbkdf2Sync('password', 'salt', 2, 40, digest);
    const actual = crypto.pbkdf2Sync('password', 'salt', 2, 40, digest);
    assert.deepStrictEqual(actual, expected);
  }

  assert.deepStrictEqual(
    crypto.pbkdf2Sync('password', 'salt', 1, 20, 'sha1'),
    Buffer.from('0c60c80f961f0e71f3a9b524af6012062fe037a6', 'hex')
  );
});

test('crypto.pbkdf2 preserves Node defaults and supports asynchronous derivation', async () => {
  const crypto = require('../crypto');

  for (const digest of ['md5', 'sha1', 'sha256']) {
    const expected = nativeCrypto.pbkdf2Sync('password', 'salt', 2, 40, digest);
    const actual = await crypto.pbkdf2('password', 'salt', 2, 40, digest);
    assert.deepStrictEqual(actual, expected);
  }

  const expectedDefault = nativeCrypto.pbkdf2Sync('password', 'salt', 1, 20, 'sha1');
  const promiseResult = await crypto.pbkdf2('password', 'salt', 1, 20);
  assert.deepStrictEqual(promiseResult, expectedDefault);

  const callbackResult = await new Promise((resolve, reject) => {
    crypto.pbkdf2('password', 'salt', 1, 20, (error, value) => {
      if (error) reject(error);
      else resolve(value);
    });
  });
  assert.deepStrictEqual(callbackResult, expectedDefault);
});

test('crypto.pbkdf2Sync validates parameters and rejects unsupported algorithms', () => {
  const crypto = require('../crypto');

  assert.throws(
    () => crypto.pbkdf2Sync('password', 'salt', 0, 16, 'sha256'),
    error => error instanceof RangeError && error.code === 'ERR_OUT_OF_RANGE'
  );
  assert.throws(
    () => crypto.pbkdf2Sync('password', 'salt', 1, -1, 'sha256'),
    error => error instanceof RangeError && error.code === 'ERR_OUT_OF_RANGE'
  );
  assert.throws(
    () => crypto.pbkdf2Sync('password', 'salt', 1, 16, {}),
    error => error instanceof TypeError && error.code === 'ERR_INVALID_ARG_TYPE'
  );
  assert.throws(
    () => crypto.pbkdf2Sync('password', 'salt', 1, 16, 'sha512'),
    error => error.code === 'ERR_OSSL_EVP_UNSUPPORTED'
  );
});

test('perf_hooks.monitorEventLoopDelay samples timer scheduling delay', async () => {
  const perfHooks = require('../perf_hooks');
  const histogram = perfHooks.monitorEventLoopDelay({ resolution: 2 });

  assert.strictEqual(histogram.enable(), true);
  assert.strictEqual(histogram.enable(), false);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.strictEqual(histogram.disable(), true);
  assert.strictEqual(histogram.disable(), false);

  assert.ok(histogram.count > 0);
  assert.ok(histogram.max >= histogram.min);
  assert.equal(typeof histogram.minBigInt, 'bigint');
  assert.equal(typeof histogram.maxBigInt, 'bigint');
  assert.ok(histogram.percentile(50) >= 0);

  histogram.reset();
  assert.strictEqual(histogram.count, 0);
  assert.strictEqual(histogram.exceeds, 0);
});

test('repl.start evaluates input and handles the exit command', async () => {
  const repl = require('../repl');
  const input = new PassThrough();
  const output = new PassThrough();
  output.setEncoding('utf8');

  let transcript = '';
  output.on('data', chunk => {
    transcript += chunk;
  });

  const server = repl.start({
    input,
    output,
    terminal: false,
    prompt: 'test> '
  });
  const exited = new Promise(resolve => server.once('exit', resolve));

  input.write('1 + 2\n.exit\n');
  await exited;

  assert.match(transcript, /3/);
  assert.match(transcript, /test> /);
  assert.strictEqual(server.closed, true);
});

function loadTestPolyfill() {
  const source = fs.readFileSync(path.join(polyfillDirectory, 'test.js'), 'utf8');
  const output = [];
  const processObject = {
    exitCode: 0,
    stdout: {
      write(value) {
        output.push(String(value));
      }
    }
  };
  const module = { exports: {} };
  const localRequire = specifier => {
    if (specifier === 'process') return processObject;
    if (specifier === 'assert') return require('node:assert');
    throw new Error('Unexpected test polyfill dependency: ' + specifier);
  };
  const factory = new Function(
    'module',
    'require',
    'queueMicrotask',
    'AbortController',
    source
  );

  factory(module, localRequire, queueMicrotask, AbortController);
  return {
    test: module.exports,
    output,
    process: processObject
  };
}

test('node:test runs tests, nested tests, hooks, skips, and todos', async () => {
  const runner = loadTestPolyfill();
  const { test: browserTest, output, process } = runner;
  const lifecycle = [];

  browserTest.before(() => lifecycle.push('before'));
  browserTest.after(() => lifecycle.push('after'));
  browserTest.beforeEach(() => lifecycle.push('beforeEach'));
  browserTest.afterEach(() => lifecycle.push('afterEach'));

  browserTest('synchronous test', context => {
    context.assert.strictEqual(2 + 2, 4);
    lifecycle.push('sync');
  });

  browserTest.suite('nested suite', async context => {
    browserTest.before(() => lifecycle.push('suite before'));
    browserTest.after(() => lifecycle.push('suite after'));
    browserTest.beforeEach(() => lifecycle.push('suite beforeEach'));
    browserTest.afterEach(() => lifecycle.push('suite afterEach'));

    await context.test('child test', child => {
      child.assert.ok(true);
      lifecycle.push('child');
    });
    await context.test('second child', () => lifecycle.push('second child'));
  });

  browserTest.skip('skipped test', () => {
    throw new Error('A skipped test must not execute.');
  });
  browserTest.todo('todo test');

  const summary = await browserTest.run();

  assert.deepStrictEqual(
    {
      ok: summary.ok,
      tests: summary.tests,
      passed: summary.passed,
      failed: summary.failed,
      skipped: summary.skipped,
      todo: summary.todo
    },
    {
      ok: true,
      tests: 6,
      passed: 4,
      failed: 0,
      skipped: 1,
      todo: 1
    }
  );
  assert.strictEqual(lifecycle[0], 'before');
  assert.strictEqual(lifecycle[lifecycle.length - 1], 'after');
  assert.ok(lifecycle.includes('child'));
  assert.ok(lifecycle.includes('second child'));
  assert.ok(lifecycle.indexOf('suite before') < lifecycle.indexOf('child'));
  assert.ok(lifecycle.indexOf('suite after') > lifecycle.indexOf('second child'));
  assert.ok(lifecycle.includes('suite beforeEach'));
  assert.ok(lifecycle.includes('suite afterEach'));
  assert.ok(output.join('').includes('TAP version 13'));
  assert.strictEqual(process.exitCode, 0);
});

test('node:test only filters top-level tests and their suites', async () => {
  const runner = loadTestPolyfill();
  const { test: browserTest } = runner;
  const executed = [];

  browserTest('unselected', () => executed.push('unselected'));
  browserTest.suite('selected suite', { only: true }, async context => {
    await context.test('selected child', () => executed.push('selected'));
    await context.test('another selected child', () => executed.push('also selected'));
  });
  browserTest('another unselected', () => executed.push('another unselected'));

  const summary = await browserTest.run();

  assert.strictEqual(summary.failed, 0);
  assert.deepStrictEqual(executed, ['selected', 'also selected']);
  assert.strictEqual(summary.passed, 3);
  assert.strictEqual(summary.skipped, 2);
});

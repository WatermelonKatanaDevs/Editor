'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const InternalReadable = require('./_stream_readable');
const InternalWritable = require('./_stream_writable');
const InternalDuplex = require('./_stream_duplex');
const InternalTransform = require('./_stream_transform');
const InternalPassThrough = require('./_stream_passthrough');
const stream = require('./stream');

const {
  Stream,
  Readable,
  Writable,
  Duplex,
  Transform,
  PassThrough
} = stream;

async function collect(readable) {
  const chunks = [];
  for await (const chunk of readable) chunks.push(chunk);
  return chunks;
}

function waitForFinish(writable) {
  return new Promise((resolve, reject) => {
    writable.once('error', reject);
    writable.end(resolve);
  });
}

test('public and internal entry points expose the same constructors', () => {
  assert.strictEqual(Readable, InternalReadable);
  assert.strictEqual(Writable, InternalWritable);
  assert.strictEqual(Duplex, InternalDuplex);
  assert.strictEqual(Transform, InternalTransform);
  assert.strictEqual(PassThrough, InternalPassThrough);
  assert.strictEqual(Stream, InternalReadable.Stream);
  assert.strictEqual(Stream, InternalWritable.Stream);
  assert.strictEqual(Stream, InternalDuplex.Stream);
});

test('constructors retain their intended prototype relationships', () => {
  assert.strictEqual(Object.getPrototypeOf(Readable.prototype), Stream.prototype);
  assert.strictEqual(Object.getPrototypeOf(Writable.prototype), Stream.prototype);
  assert.strictEqual(Object.getPrototypeOf(Duplex.prototype), Readable.prototype);
  assert.strictEqual(Object.getPrototypeOf(Transform.prototype), Duplex.prototype);
  assert.strictEqual(Object.getPrototypeOf(PassThrough.prototype), Transform.prototype);

  assert.strictEqual(Duplex.prototype.write, Writable.prototype.write);
  assert.strictEqual(Duplex.prototype.end, Writable.prototype.end);
  assert.strictEqual(Duplex.prototype.destroy, Writable.prototype.destroy);
  assert.strictEqual(Readable.prototype.pipe, Stream.prototype.pipe);
});

test('Readable.from preserves iteration and readable buffering', async () => {
  const readable = Readable.from(['first', 'second']);
  assert.deepEqual(await collect(readable), ['first', 'second']);
  assert.equal(readable.readableEnded, true);
});

test('Writable preserves queued writes and finalization', async () => {
  const written = [];
  const writable = new Writable({
    objectMode: true,
    write(chunk, encoding, callback) {
      written.push(chunk);
      callback();
    }
  });

  writable.write('one');
  writable.write('two');
  await waitForFinish(writable);
  assert.deepEqual(written, ['one', 'two']);
  assert.equal(writable.writableFinished, true);
});

test('Duplex keeps independent readable and writable behavior', async () => {
  const written = [];
  const duplex = new Duplex({
    objectMode: true,
    read() {
      this.push('read-side');
      this.push(null);
    },
    write(chunk, encoding, callback) {
      written.push(chunk);
      callback();
    }
  });

  duplex.end('write-side');
  assert.deepEqual(await collect(duplex), ['read-side']);
  assert.deepEqual(written, ['write-side']);
  assert.equal(duplex.writableFinished, true);
});

test('Transform and PassThrough remain usable in pipelines', async () => {
  const transform = new Transform({
    objectMode: true,
    transform(chunk, encoding, callback) {
      callback(null, String(chunk).toUpperCase());
    }
  });

  const transformed = collect(transform);
  Readable.from(['alpha', 'beta']).pipe(transform);
  assert.deepEqual(await transformed, ['ALPHA', 'BETA']);

  const passThrough = new PassThrough({ objectMode: true });
  const passed = collect(passThrough);
  Readable.from(['unchanged']).pipe(passThrough);
  assert.deepEqual(await passed, ['unchanged']);
});

test('Readable.fromWeb and Writable.fromWeb retain adapter behavior', async () => {
  let readIndex = 0;
  const reader = {
    async read() {
      if (readIndex++ === 0) return { value: 'web-readable', done: false };
      return { value: undefined, done: true };
    },
    async cancel() {},
    releaseLock() {}
  };

  const readable = Readable.fromWeb({
    getReader() {
      return reader;
    }
  }, { objectMode: true });

  assert.deepEqual(await collect(readable), ['web-readable']);

  const written = [];
  let writerReleased = false;
  const writer = {
    async write(chunk) {
      written.push(chunk);
    },
    async close() {},
    async abort() {},
    releaseLock() {
      writerReleased = true;
    }
  };

  const writable = Writable.fromWeb({
    getWriter() {
      return writer;
    }
  }, { objectMode: true });

  await waitForFinish(writable);
  assert.deepEqual(written, []);
  assert.equal(writerReleased, true);
});

test('Writable.fromWeb forwards writes before closing its writer', async () => {
  const written = [];
  const writer = {
    async write(chunk) {
      written.push(chunk);
    },
    async close() {},
    async abort() {},
    releaseLock() {}
  };

  const writable = Writable.fromWeb({
    getWriter() {
      return writer;
    }
  }, { objectMode: true });

  writable.write('web-write');
  await waitForFinish(writable);
  assert.deepEqual(written, ['web-write']);
});

test('Duplex.fromWeb composes the readable and writable adapters', async () => {
  let readIndex = 0;
  const reader = {
    async read() {
      if (readIndex++ === 0) return { value: 'duplex-input', done: false };
      return { value: undefined, done: true };
    },
    async cancel() {},
    releaseLock() {}
  };

  const written = [];
  const writer = {
    async write(chunk) {
      written.push(chunk);
    },
    async close() {},
    async abort() {},
    releaseLock() {}
  };

  const duplex = Duplex.fromWeb({
    readable: { getReader: () => reader },
    writable: { getWriter: () => writer }
  }, { objectMode: true });

  duplex.end('duplex-output');
  assert.deepEqual(await collect(duplex), ['duplex-input']);
  assert.deepEqual(written, ['duplex-output']);
});

test('stream entry point initializes in a fresh process without circular loading', () => {
  const entryPath = require.resolve('./stream');
  const script = [
    'const stream = require(' + JSON.stringify(entryPath) + ');',
    'const Readable = require(' + JSON.stringify(require.resolve('./_stream_readable')) + ');',
    'const Writable = require(' + JSON.stringify(require.resolve('./_stream_writable')) + ');',
    'const Duplex = require(' + JSON.stringify(require.resolve('./_stream_duplex')) + ');',
    'const Transform = require(' + JSON.stringify(require.resolve('./_stream_transform')) + ');',
    'const PassThrough = require(' + JSON.stringify(require.resolve('./_stream_passthrough')) + ');',
    'if (stream.Readable !== Readable || stream.Writable !== Writable ||',
    '    stream.Duplex !== Duplex || stream.Transform !== Transform ||',
    '    stream.PassThrough !== PassThrough) process.exit(1);'
  ].join('\n');

  execFileSync(process.execPath, ['-e', script], { stdio: 'pipe' });
});

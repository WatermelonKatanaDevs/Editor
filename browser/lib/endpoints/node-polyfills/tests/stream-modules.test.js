'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { EventEmitter } = require('node:events');

const shared = require('../_stream_shared');
const InternalReadable = require('../_stream_readable');
const InternalWritable = require('../_stream_writable');
const InternalDuplex = require('../_stream_duplex');
const InternalTransform = require('../_stream_transform');
const InternalPassThrough = require('../_stream_passthrough');
const wrapLegacyStream = require('../_stream_legacy_wrap');
const stream = require('../stream');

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
  assert.strictEqual(Readable.prototype.wrap, wrapLegacyStream);
  assert.strictEqual(Stream, stream);
  assert.strictEqual(Stream, shared.Stream);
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
  assert.equal(typeof stream.pipeline, 'function');
  assert.equal(typeof stream.finished, 'function');
  assert.equal(typeof stream.promises.pipeline, 'function');
  assert.equal(typeof stream.promises.finished, 'function');
  assert.equal(typeof stream.addAbortSignal, 'function');
  assert.equal(typeof stream.isDestroyed, 'function');
  assert.equal(typeof stream.isDisturbed, 'function');
  assert.equal(typeof stream.isErrored, 'function');
  assert.equal(typeof stream.isReadable, 'function');
  assert.equal(typeof stream.isWritable, 'function');
  assert.equal(typeof stream.isFinished, 'function');
});

test('Readable autoDestroy closes the stream after its end event', async () => {
  let destroyCalled = false;
  const readable = new Readable({
    autoDestroy: true,
    read() {
      this.push(null);
    },
    destroy(error, callback) {
      destroyCalled = true;
      callback(error);
    }
  });

  await collect(readable);
  await new Promise(resolve => readable.once('close', resolve));
  assert.equal(destroyCalled, true);
  assert.equal(readable.destroyed, true);
});

test('Readable does not auto-destroy an unconsumed empty stream at EOF', async () => {
  const events = [];
  const readable = new Readable({
    autoDestroy: true,
    read() {}
  });

  readable.on('end', () => events.push('end'));
  readable.on('close', () => events.push('close'));
  readable.push(null);

  await new Promise(resolve => setImmediate(resolve));

  assert.deepEqual(events, []);
  assert.equal(readable._readableState.ended, true);
  assert.equal(readable.readableEnded, false);
  assert.equal(readable.destroyed, false);

  const closed = new Promise(resolve => readable.once('close', resolve));
  readable.resume();
  await closed;

  assert.deepEqual(events, ['end', 'close']);
  assert.equal(readable.destroyed, true);
});

test('Duplex autoDestroy waits for both sides to finish', async () => {
  const duplex = new Duplex({
    autoDestroy: true,
    read() {
      this.push(null);
    },
    write(chunk, encoding, callback) {
      callback();
    }
  });

  await collect(duplex);
  assert.equal(duplex.destroyed, false);

  await waitForFinish(duplex);
  await new Promise(resolve => duplex.once('close', resolve));
  assert.equal(duplex.destroyed, true);
});

test('Readable async iterator return destroys its source and settles pending next calls', async () => {
  const readable = new Readable({
    read() {},
    autoDestroy: false
  });
  const iterator = readable[Symbol.asyncIterator]();
  const pendingNext = iterator.next();

  const returned = await iterator.return();
  const pendingResult = await pendingNext;

  assert.deepEqual(returned, { value: undefined, done: true });
  assert.deepEqual(pendingResult, { value: undefined, done: true });
  assert.equal(readable.destroyed, true);
});

test('Readable async iterator throw destroys its source without losing the error listener', async () => {
  const readable = new Readable({
    read() {},
    autoDestroy: false
  });
  const iterator = readable[Symbol.asyncIterator]();
  const error = new Error('iterator failed');

  await assert.rejects(iterator.throw(error), error);
  assert.equal(readable.destroyed, true);
});

test('pipe resumes buffered data after the source has already pushed EOF', async () => {
  const received = [];
  let releaseFirstWrite = null;

  const source = new Readable({
    objectMode: true,
    highWaterMark: 1,
    read() {
      if (this.sent) return;
      this.sent = true;
      this.push('first');
      this.push('second');
      this.push(null);
    }
  });

  const destination = new Writable({
    objectMode: true,
    highWaterMark: 1,
    write(chunk, encoding, callback) {
      received.push(chunk);
      if (chunk === 'first') releaseFirstWrite = callback;
      else callback();
    }
  });

  const finished = new Promise((resolve, reject) => {
    destination.once('finish', resolve);
    destination.once('error', reject);
  });

  source.pipe(destination);

  while (!releaseFirstWrite) {
    await new Promise(resolve => setImmediate(resolve));
  }

  assert.deepEqual(received, ['first']);
  assert.equal(source._readableState.ended, true);
  assert.equal(source._readableState.length, 1);

  releaseFirstWrite();
  await finished;

  assert.deepEqual(received, ['first', 'second']);
  assert.equal(source.readableEnded, true);
  assert.equal(destination.writableFinished, true);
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



test('pipeline and finished utilities retain their public behavior', async () => {
  const received = [];
  const transform = new Transform({
    objectMode: true,
    transform(chunk, encoding, callback) {
      callback(null, String(chunk).toUpperCase());
    }
  });
  const destination = new Writable({
    objectMode: true,
    write(chunk, encoding, callback) {
      received.push(chunk);
      callback();
    }
  });

  const result = await stream.promises.pipeline(
    Readable.from(['one', 'two']),
    transform,
    destination
  );

  assert.strictEqual(result, destination);
  assert.deepEqual(received, ['ONE', 'TWO']);

  const writable = new Writable({
    objectMode: true,
    write(chunk, encoding, callback) {
      callback();
    }
  });
  const completion = stream.promises.finished(writable, { readable: false });
  writable.end('complete');
  await completion;
  assert.equal(writable.writableFinished, true);
});

test('Readable.wrap retains legacy stream compatibility', async () => {
  const legacy = new EventEmitter();
  const readable = new Readable({ objectMode: true }).wrap(legacy);
  const collected = collect(readable);

  legacy.emit('data', 'legacy-data');
  legacy.emit('end');

  assert.deepEqual(await collected, ['legacy-data']);
});

test('readable, writable, and duplex toWeb adapters remain available', async () => {
  const { ReadableStream, WritableStream } = require('node:stream/web');
  const previousReadableStream = globalThis.ReadableStream;
  const previousWritableStream = globalThis.WritableStream;
  globalThis.ReadableStream = ReadableStream;
  globalThis.WritableStream = WritableStream;

  try {
    const readableWeb = Readable.toWeb(Readable.from(['readable-to-web']));
    assert.ok(readableWeb instanceof ReadableStream);
    const readableReader = readableWeb.getReader();
    assert.deepEqual(await readableReader.read(), { value: 'readable-to-web', done: false });
    assert.equal((await readableReader.read()).done, true);

    const written = [];
    const writable = new Writable({
      objectMode: true,
      write(chunk, encoding, callback) {
        written.push(chunk);
        callback();
      }
    });
    const writableWeb = Writable.toWeb(writable);
    assert.ok(writableWeb instanceof WritableStream);
    const writer = writableWeb.getWriter();
    await writer.write('writable-to-web');
    await writer.close();
    assert.deepEqual(written, ['writable-to-web']);

    const duplexWritten = [];
    const duplex = new Duplex({
      objectMode: true,
      read() {
        this.push('duplex-readable');
        this.push(null);
      },
      write(chunk, encoding, callback) {
        duplexWritten.push(chunk);
        callback();
      }
    });
    const pair = Duplex.toWeb(duplex);
    assert.ok(pair.readable instanceof ReadableStream);
    assert.ok(pair.writable instanceof WritableStream);

    const duplexReader = pair.readable.getReader();
    const duplexWriter = pair.writable.getWriter();
    await duplexWriter.write('duplex-writable');
    await duplexWriter.close();
    assert.deepEqual(await duplexReader.read(), { value: 'duplex-readable', done: false });
    assert.equal((await duplexReader.read()).done, true);
    assert.deepEqual(duplexWritten, ['duplex-writable']);
  } finally {
    if (previousReadableStream === undefined) delete globalThis.ReadableStream;
    else globalThis.ReadableStream = previousReadableStream;
    if (previousWritableStream === undefined) delete globalThis.WritableStream;
    else globalThis.WritableStream = previousWritableStream;
  }
});

test('stream entry point initializes in a fresh process without circular loading', () => {
  const entryPath = require.resolve('../stream');
  const script = [
    'const stream = require(' + JSON.stringify(entryPath) + ');',
    'const Readable = require(' + JSON.stringify(require.resolve('../_stream_readable')) + ');',
    'const Writable = require(' + JSON.stringify(require.resolve('../_stream_writable')) + ');',
    'const Duplex = require(' + JSON.stringify(require.resolve('../_stream_duplex')) + ');',
    'const Transform = require(' + JSON.stringify(require.resolve('../_stream_transform')) + ');',
    'const PassThrough = require(' + JSON.stringify(require.resolve('../_stream_passthrough')) + ');',
    'if (stream.Readable !== Readable || stream.Writable !== Writable ||',
    '    stream.Duplex !== Duplex || stream.Transform !== Transform ||',
    '    stream.PassThrough !== PassThrough) process.exit(1);'
  ].join('\n');

  execFileSync(process.execPath, ['-e', script], { stdio: 'pipe' });
});

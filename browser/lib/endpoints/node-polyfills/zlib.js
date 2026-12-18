'use strict';

const runtimeBridge = require('editor:runtime-bridge');
const stream = require('stream');
const BufferClass = require('buffer').Buffer;

function bindPromiseHandler(callback, domain = runtimeBridge.domainContext.active) {
  if (!domain) return callback;

  if (typeof runtimeBridge.domainContext.bindPromiseHandler === 'function') {
    return runtimeBridge.domainContext.bindPromiseHandler(domain, callback);
  }

  return function(...args) {
    return runtimeBridge.domainContext.runInScope(domain, callback, this, args);
  };
}

const CompressionStreamClass = () => globalThis.CompressionStream;
const DecompressionStreamClass = () => globalThis.DecompressionStream;

const DEFAULT_CONSTANTS = {
  Z_OK: 0,
  Z_STREAM_END: 1,
  Z_NEED_DICT: 2,
  Z_ERRNO: -1,
  Z_STREAM_ERROR: -2,
  Z_DATA_ERROR: -3,
  Z_MEM_ERROR: -4,
  Z_BUF_ERROR: -5,
  Z_VERSION_ERROR: -6,
  Z_NO_COMPRESSION: 0,
  Z_BEST_SPEED: 1,
  Z_BEST_COMPRESSION: 9,
  Z_DEFAULT_COMPRESSION: -1
};

const COMPRESSION_METHODS = {
  gzip: ['gzip', 'compress'],
  gunzip: ['gzip', 'decompress'],
  deflate: ['deflate', 'compress'],
  inflate: ['deflate', 'decompress'],
  deflateRaw: ['deflate-raw', 'compress'],
  inflateRaw: ['deflate-raw', 'decompress']
};

const STREAM_DEFINITIONS = {
  Gzip: ['gzip', 'compress'],
  Gunzip: ['gzip', 'decompress'],
  Deflate: ['deflate', 'compress'],
  Inflate: ['deflate', 'decompress'],
  DeflateRaw: ['deflate-raw', 'compress'],
  InflateRaw: ['deflate-raw', 'decompress'],
  Unzip: [null, 'decompress', true]
};

function createZlibError(message, code, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function createWebTransform(format, operation) {
  const Constructor = operation === 'compress'
    ? CompressionStreamClass()
    : DecompressionStreamClass();

  if (typeof Constructor !== 'function') {
    throw createZlibError(
      'Browser compression streams are unavailable.',
      'ERR_ZLIB_UNAVAILABLE'
    );
  }

  try {
    return new Constructor(format);
  } catch (cause) {
    throw createZlibError(
      'The browser does not support zlib format "' + format + '".',
      'ERR_ZLIB_FORMAT_UNAVAILABLE',
      cause
    );
  }
}

async function transformBuffer(input, format, operation) {
  const transformer = createWebTransform(format, operation);
  const writer = transformer.writable.getWriter();
  const reader = transformer.readable.getReader();
  const chunks = [];

  const writePromise = (async () => {
    await writer.write(BufferClass.from(input));
    await writer.close();
  })();

  const readPromise = (async () => {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      chunks.push(BufferClass.from(result.value));
    }
  })();

  try {
    await Promise.all([writePromise, readPromise]);
    return BufferClass.concat(chunks);
  } catch (error) {
    await Promise.allSettled([
      Promise.resolve().then(() => writer.abort(error)),
      Promise.resolve().then(() => reader.cancel(error))
    ]);
    throw error;
  } finally {
    try { writer.releaseLock(); } catch (_) {}
    try { reader.releaseLock(); } catch (_) {}
  }
}

function normalizeCallback(options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = undefined;
  }

  if (callback !== undefined && typeof callback !== 'function') {
    throw new TypeError('The callback argument must be a function.');
  }

  return callback;
}

function createAsyncMethod(name, format, operation) {
  return function(input, options, callback) {
    callback = normalizeCallback(options, callback);
    const promise = transformBuffer(input, format, operation);

    if (callback) {
      const callbackDomain = runtimeBridge.domainContext.active;
      const onSuccess = bindPromiseHandler(result => callback(null, result), callbackDomain);
      const onError = bindPromiseHandler(error => callback(error), callbackDomain);
      promise.then(onSuccess, onError);
      return undefined;
    }

    return promise;
  };
}

function detectUnzipFormat(input) {
  const bytes = BufferClass.from(input);
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b
    ? 'gzip'
    : 'deflate';
}

function unzipBuffer(input) {
  return transformBuffer(input, detectUnzipFormat(input), 'decompress');
}

function createUnzipMethod() {
  return function(input, options, callback) {
    callback = normalizeCallback(options, callback);
    const promise = unzipBuffer(input);

    if (callback) {
      const callbackDomain = runtimeBridge.domainContext.active;
      const onSuccess = bindPromiseHandler(result => callback(null, result), callbackDomain);
      const onError = bindPromiseHandler(error => callback(error), callbackDomain);
      promise.then(onSuccess, onError);
      return undefined;
    }

    return promise;
  };
}

function createSyncUnsupported(name) {
  return function() {
    throw createZlibError(
      name + '() is unavailable in this browser runtime; use the asynchronous API.',
      'ERR_ZLIB_SYNC_UNAVAILABLE'
    );
  };
}

function createBrotliUnsupportedError() {
  return createZlibError(
    'Brotli compression is not available through the browser Compression Streams API.',
    'ERR_ZLIB_BROTLI_UNAVAILABLE'
  );
}

function createBrotliAsyncUnsupported(name) {
  return function(input, options, callback) {
    callback = normalizeCallback(options, callback);
    const error = createBrotliUnsupportedError();

    if (callback) {
      if (typeof queueMicrotask === 'function') {
        queueMicrotask(() => callback(error));
      } else {
        const callbackDomain = runtimeBridge.domainContext.active;
        Promise.resolve().then(bindPromiseHandler(() => callback(error), callbackDomain));
      }
      return undefined;
    }

    return Promise.reject(error);
  };
}

function createStreamUnavailableError() {
  return createZlibError(
    'The stream module does not provide a compatible Duplex implementation.',
    'ERR_ZLIB_STREAM_UNAVAILABLE'
  );
}

function initializeZlibStream(output, format, operation, autoDetect) {
  let transformer = null;
  let writer = null;
  let reader = null;
  let writerClosed = false;
  let reading = false;
  let pendingChunks = [];
  let pendingLength = 0;

  output.bytesWritten = 0;
  output.bytesRead = 0;

  function pumpReadable() {
    if (!reader || reading || output.destroyed) return;

    reading = true;
    (async () => {
      try {
        while (!output.destroyed) {
          const result = await reader.read();
          if (result.done) {
            output.push(null);
            break;
          }

          const chunk = BufferClass.from(result.value);
          output.bytesRead += chunk.length;

          if (!output.push(chunk)) break;
        }
      } catch (error) {
        output.destroy(error);
      } finally {
        reading = false;
      }
    })();
  }

  function startTransform(selectedFormat) {
    transformer = createWebTransform(selectedFormat, operation);
    writer = transformer.writable.getWriter();
    reader = transformer.readable.getReader();
    pumpReadable();
  }

  function writeToTransform(chunk, bytesToCount, callback) {
    const callbackDomain = runtimeBridge.domainContext.active;
    const write = bindPromiseHandler(() => writer.write(chunk), callbackDomain);
    const onWrite = bindPromiseHandler(() => {
      output.bytesWritten += bytesToCount;
      callback();
    }, callbackDomain);
    const onError = bindPromiseHandler(callback, callbackDomain);

    Promise.resolve().then(write).then(onWrite, onError);
  }

  output._read = pumpReadable;

  output._write = function(chunk, encoding, callback) {
    let input;
    try {
      input = BufferClass.from(chunk, encoding);
    } catch (error) {
      callback(error);
      return;
    }

    if (autoDetect && !writer) {
      pendingChunks.push(input);
      pendingLength += input.length;

      if (pendingLength < 2) {
        output.bytesWritten += input.length;
        callback();
        return;
      }

      const firstBytes = BufferClass.concat(pendingChunks, pendingLength);
      const selectedFormat = detectUnzipFormat(firstBytes);
      pendingChunks = [];
      pendingLength = 0;

      try {
        startTransform(selectedFormat);
      } catch (error) {
        callback(error);
        return;
      }

      writeToTransform(firstBytes, input.length, callback);
      return;
    }

    if (!writer) {
      try {
        startTransform(format);
      } catch (error) {
        callback(error);
        return;
      }
    }

    writeToTransform(input, input.length, callback);
  };

  output._final = function(callback) {
    const callbackDomain = runtimeBridge.domainContext.active;
    const onSuccess = bindPromiseHandler(() => callback(), callbackDomain);
    const onError = bindPromiseHandler(callback, callbackDomain);

    (async () => {
      if (!writer) {
        const selectedFormat = autoDetect ? 'deflate' : format;
        startTransform(selectedFormat);

        if (pendingLength) {
          const pending = BufferClass.concat(pendingChunks, pendingLength);
          pendingChunks = [];
          pendingLength = 0;
          await writer.write(pending);
        }
      }

      await writer.close();
      writerClosed = true;
    })().then(onSuccess, onError);
  };

  output._destroy = function(error, callback) {
    const cleanupTasks = [];

    if (writer && !writerClosed) {
      writerClosed = true;
      cleanupTasks.push(
        Promise.resolve().then(() => writer.abort(error))
      );
    }

    if (reader) {
      cleanupTasks.push(
        Promise.resolve().then(() => reader.cancel(error))
      );
    }

    const callbackDomain = runtimeBridge.domainContext.active;
    const onCleanupComplete = bindPromiseHandler(results => {
      let cleanupError = null;

      for (const result of results) {
        if (result.status === 'rejected' && !cleanupError) {
          cleanupError = result.reason;
        }
      }

      try { if (writer) writer.releaseLock(); }
      catch (releaseError) { if (!cleanupError) cleanupError = releaseError; }

      try { if (reader) reader.releaseLock(); }
      catch (releaseError) { if (!cleanupError) cleanupError = releaseError; }

      callback(error || cleanupError);
    }, callbackDomain);

    Promise.allSettled(cleanupTasks).then(onCleanupComplete);
  };

  if (!autoDetect) startTransform(format);
}

let ZlibBase = null;

if (stream && typeof stream.Duplex === 'function') {
  ZlibBase = class ZlibBase extends stream.Duplex {
    constructor(format, operation, options, autoDetect) {
      super(options);
      initializeZlibStream(this, format, operation, autoDetect);
    }
  };
}

function createZlibStreamClass(name, format, operation, autoDetect = false) {
  if (!ZlibBase) {
    const UnavailableStream = function() {
      throw createStreamUnavailableError();
    };
    Object.defineProperty(UnavailableStream, 'name', { value: name });
    return UnavailableStream;
  }

  const StreamClass = class extends ZlibBase {
    constructor(options = {}) {
      super(format, operation, options, autoDetect);
    }
  };

  Object.defineProperty(StreamClass, 'name', { value: name });
  return StreamClass;
}

function createBrotliStreamClass(name) {
  const BrotliStream = function() {
    throw createBrotliUnsupportedError();
  };
  Object.defineProperty(BrotliStream, 'name', { value: name });
  return BrotliStream;
}

const methods = {};

for (const [name, [format, operation]] of Object.entries(COMPRESSION_METHODS)) {
  methods[name] = createAsyncMethod(name, format, operation);
  methods[name + 'Sync'] = createSyncUnsupported(name + 'Sync');
}

methods.unzip = createUnzipMethod();
methods.unzipSync = createSyncUnsupported('unzipSync');

const promises = {};
for (const name of Object.keys(COMPRESSION_METHODS)) {
  promises[name] = (input, options) => methods[name](input, options);
}
promises.unzip = (input, options) => methods.unzip(input, options);

const streamClasses = {};
for (const [name, [format, operation, autoDetect]] of Object.entries(STREAM_DEFINITIONS)) {
  streamClasses[name] = createZlibStreamClass(name, format, operation, !!autoDetect);
  methods[name] = streamClasses[name];
  methods['create' + name] = options => new streamClasses[name](options);
}

methods.BrotliCompress = createBrotliStreamClass('BrotliCompress');
methods.BrotliDecompress = createBrotliStreamClass('BrotliDecompress');
methods.createBrotliCompress = function() {
  throw createBrotliUnsupportedError();
};
methods.createBrotliDecompress = methods.createBrotliCompress;
methods.brotliCompress = createBrotliAsyncUnsupported('brotliCompress');
methods.brotliDecompress = createBrotliAsyncUnsupported('brotliDecompress');
methods.brotliCompressSync = createSyncUnsupported('brotliCompressSync');
methods.brotliDecompressSync = createSyncUnsupported('brotliDecompressSync');

promises.brotliCompress = (input, options) => methods.brotliCompress(input, options);
promises.brotliDecompress = (input, options) => methods.brotliDecompress(input, options);

function applyTo(targetZlib) {
  if (!targetZlib || typeof targetZlib !== 'object') {
    throw new TypeError('A runtime zlib object is required.');
  }

  const constants = targetZlib.constants && typeof targetZlib.constants === 'object'
    ? targetZlib.constants
    : {};

  for (const [name, value] of Object.entries(DEFAULT_CONSTANTS)) {
    if (!(name in constants)) constants[name] = value;
  }

  const promiseApi = targetZlib.promises && typeof targetZlib.promises === 'object'
    ? targetZlib.promises
    : {};

  Object.assign(targetZlib, methods);
  Object.assign(promiseApi, promises);

  targetZlib.constants = constants;
  targetZlib.promises = promiseApi;

  return targetZlib;
}

module.exports.applyTo = applyTo;
applyTo(module.exports);
delete module.exports.applyTo;

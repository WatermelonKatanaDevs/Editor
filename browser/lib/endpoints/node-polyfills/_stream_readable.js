'use strict';

const {
  EventEmitter,
  BufferClass,
  defer,
  createStreamError,
  normalizeEncoding,
  initializeReadableState,
  getReadableState,
  chunkLength,
  destroyStream,
  Stream,
  addAbortSignal
} = require('./_stream_shared');
const wrapLegacyStream = require('./_stream_legacy_wrap');

function maybeRead(target) {
  const state = getReadableState(target);

  if (state.ended || state.reading || state.destroyed || target.destroyed || target.readable === false ||
      typeof target._read !== 'function' ||
      (state.highWaterMark > 0 && state.length >= state.highWaterMark)) return;

  state.reading = true;

  try {
    const result = target._read(Math.max(1, state.highWaterMark - state.length));
    if (result && typeof result.then === 'function') {
      result.catch(error => {
        state.reading = false;
        if (!target.destroyed) target.destroy(error);
      });
    }
  } catch (error) {
    state.reading = false;
    target.destroy(error);
  }
}

function emitEndIfReady(target) {
  const state = getReadableState(target);
  if (!state.ended || state.length !== 0 || state.endEmitted || target.destroyed) return;

  state.endEmitted = true;
  target.readableEnded = true;
  target.readable = false;

  defer(() => {
    if (!target.destroyed) target.emit('end');

    const autoDestroy =
      target._readableOptions?.autoDestroy ||
      target._writableOptions?.autoDestroy;
    const readableFinished = !target._readableState || target._readableState.endEmitted;
    const writableFinished = !target._writableState || target._writableState.finished;

    if (autoDestroy && readableFinished && writableFinished && !target.destroyed) {
      target.destroy();
    }
  });
}

function emitReadable(target) {
  const state = getReadableState(target);
  if (state.emittedReadable || target.destroyed || (!state.readableListening && !state.needReadable)) return;

  state.emittedReadable = true;
  defer(() => {
    state.emittedReadable = false;
    if (target.destroyed) return;
    if (state.length > 0 || state.ended) target.emit('readable');
    // A readable listener is not itself consumption. Keep EOF pending until
    // read() drains the stream or flowing mode flushes it.
  });
}

function flushReadable(target) {
  const state = getReadableState(target);
  if (state.flowing !== true || target.destroyed) return;

  while (state.flowing === true && state.buffer.length > 0 && !target.destroyed) {
    const chunk = state.buffer.shift();
    state.length = Math.max(0, state.length - chunkLength(target, chunk));
    target.readableDidRead = true;
    target.emit('data', chunk);

    if (state.length < state.highWaterMark || state.highWaterMark === 0) maybeRead(target);
  }

  emitEndIfReady(target);
}

Stream.prototype.pipe = function pipe(destination, options) {
  if (!destination || typeof destination.write !== 'function') {
    throw new TypeError('The destination must be a writable stream.');
  }

  const source = this;
  const pipeOptions = options || {};
  let cleaned = false;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;

    source.removeListener('data', onData);
    source.removeListener('end', onEnd);
    source.removeListener('error', onSourceError);
    destination.removeListener?.('drain', onDrain);
    destination.removeListener?.('error', onDestinationError);
    destination.removeListener?.('close', onDestinationClose);

    const state = source._readableState;
    if (state?.pipes) state.pipes = state.pipes.filter(pipe => pipe.destination !== destination);
  };

  const onData = chunk => {
    if (destination.write(chunk) === false && typeof source.pause === 'function') source.pause();
  };
  const onDrain = () => {
    if (typeof source.resume === 'function' && !source.destroyed) source.resume();
  };
  const onEnd = () => {
    cleanup();
    if (pipeOptions.end !== false && typeof destination.end === 'function') destination.end();
  };
  const onSourceError = error => {
    cleanup();
    if (typeof destination.destroy === 'function') destination.destroy(error);
  };
  const onDestinationError = () => cleanup();
  const onDestinationClose = () => {
    cleanup();
    if (typeof source.unpipe === 'function') source.unpipe(destination);
  };

  source.on('data', onData);
  source.once('end', onEnd);
  source.once('error', onSourceError);
  destination.on?.('drain', onDrain);
  destination.on?.('error', onDestinationError);
  destination.once?.('close', onDestinationClose);

  if (source._readableState?.pipes) {
    source._readableState.pipes.push({
      destination,
      cleanup,
      onData,
      onDrain,
      onEnd,
      onSourceError,
      onDestinationError,
      onDestinationClose
    });
  }

  destination.emit?.('pipe', source);
  return destination;
};

function Readable(options) {
  Stream.call(this);
  options = options || {};
  initializeReadableState(this, options);
  this.destroyed = false;

  if (typeof options.read === 'function') this._read = options.read;
  this._destroy = typeof options.destroy === 'function'
    ? options.destroy
    : function(error, callback) { callback(error); };

  if (options.encoding) this.setEncoding(options.encoding);
}
Object.setPrototypeOf(Readable.prototype, Stream.prototype);

Readable.prototype._read = function() {};

Readable.prototype.on = function on(type, listener) {
  EventEmitter.prototype.on.call(this, type, listener);
  const state = getReadableState(this);

  if (type === 'data') {
    this.resume();
  } else if (type === 'readable') {
    state.readableListening = true;
    state.needReadable = true;
    state.flowing = false;
    this.readableFlowing = false;
    maybeRead(this);
  }

  return this;
};
Readable.prototype.addListener = Readable.prototype.on;

Readable.prototype.push = function push(chunk, encoding) {
  const state = getReadableState(this);
  if (this.destroyed || state.destroyed || state.ended) return false;

  state.reading = false;

  if (chunk === null) {
    if (state.decoder && !state.decoderEnded) {
      state.decoderEnded = true;
      const remainder = state.decoder.decode();
      if (remainder) {
        state.buffer.push(remainder);
        state.length += remainder.length;
      }
    }

    state.ended = true;
    this.readable = false;

    if (state.flowing === true) defer(() => flushReadable(this));
    else emitReadable(this);

    return false;
  }

  if (state.decoder && typeof chunk !== 'string') {
    chunk = state.decoder.decode(chunk, { stream: true });
    if (chunk.length === 0) {
      maybeRead(this);
      return true;
    }
  }

  state.buffer.push(chunk);
  state.length += chunkLength(this, chunk);
  state.needReadable = false;

  if (state.flowing === true) defer(() => flushReadable(this));
  else emitReadable(this);

  return state.length < state.highWaterMark;
};

Readable.prototype.unshift = function unshift(chunk) {
  const state = getReadableState(this);
  if (this.destroyed || state.endEmitted) return false;

  if (chunk !== null && chunk !== undefined) {
    state.buffer.unshift(chunk);
    state.length += chunkLength(this, chunk);
  }

  if (state.flowing === true) defer(() => flushReadable(this));
  else emitReadable(this);

  return state.length < state.highWaterMark;
};

Readable.prototype.read = function read(size) {
  const state = getReadableState(this);

  if (size === 0) {
    state.needReadable = true;
    maybeRead(this);
    emitReadable(this);
    return null;
  }

  if (state.length === 0) {
    maybeRead(this);
    emitEndIfReady(this);
    if (state.length === 0) return null;
  }

  let amount;

  if (state.objectMode) {
    amount = state.length > 0 ? 1 : 0;
  } else if (size === undefined || size === null) {
    amount = state.length;
  } else {
    const requested = Number(size);
    amount = Number.isFinite(requested) ? Math.max(0, Math.floor(requested)) : 0;

    if (amount === 0) {
      maybeRead(this);
      return null;
    }

    if (amount > state.length && !state.ended) {
      maybeRead(this);
      if (amount > state.length) return null;
    }

    amount = Math.min(amount, state.length);
  }

  if (amount === 0 || state.buffer.length === 0) {
    emitEndIfReady(this);
    return null;
  }

  const chunks = [];
  let remaining = amount;

  while (state.buffer.length > 0 && (state.objectMode ? chunks.length === 0 : remaining > 0)) {
    const current = state.buffer[0];
    const currentLength = chunkLength(this, current);

    if (!state.objectMode && currentLength > remaining) {
      if (typeof current === 'string') {
        chunks.push(current.slice(0, remaining));
        state.buffer[0] = current.slice(remaining);
      } else {
        const bytes = current && typeof current.subarray === 'function'
          ? current
          : BufferClass.from(current);
        chunks.push(bytes.subarray(0, remaining));
        state.buffer[0] = bytes.subarray(remaining);
      }

      state.length = Math.max(0, state.length - remaining);
      remaining = 0;
    } else {
      state.buffer.shift();
      chunks.push(current);
      state.length = Math.max(0, state.length - currentLength);
      remaining -= currentLength;
    }
  }

  let result = chunks[0];

  if (!state.objectMode && chunks.length > 1) {
    if (chunks.every(chunk => typeof chunk === 'string')) {
      result = chunks.join('');
    } else {
      const buffers = chunks.map(chunk =>
        typeof chunk === 'string'
          ? BufferClass.from(chunk, state.encoding || 'utf8')
          : BufferClass.from(chunk)
      );
      result = BufferClass.concat(buffers);
    }
  }

  this.readableDidRead = true;
  state.needReadable = state.length === 0;

  if (state.length < state.highWaterMark || state.highWaterMark === 0) maybeRead(this);
  emitReadable(this);
  emitEndIfReady(this);
  return result;
};

Readable.prototype.resume = function resume() {
  const state = getReadableState(this);
  // EOF prevents additional writes, but buffered chunks must still be emitted.
  // The end event is not emitted until that buffer has been drained.
  if (this.destroyed || state.endEmitted) return this;

  const wasFlowing = state.flowing;
  state.flowing = true;
  this.readableFlowing = true;

  defer(() => {
    if (this.destroyed || state.flowing !== true) return;
    if (wasFlowing !== true) this.emit('resume');
    flushReadable(this);
    maybeRead(this);
  });

  return this;
};

Readable.prototype.pause = function pause() {
  const state = getReadableState(this);
  const wasFlowing = state.flowing;
  state.flowing = false;
  this.readableFlowing = false;
  if (wasFlowing === true) this.emit('pause');
  return this;
};

Readable.prototype.isPaused = function isPaused() {
  return getReadableState(this).flowing === false;
};

Readable.prototype.setEncoding = function setEncoding(encoding) {
  if (typeof TextDecoder !== 'function') {
    throw new Error('TextDecoder is unavailable in this runtime.');
  }

  let decoder;
  try {
    decoder = new TextDecoder(normalizeEncoding(encoding));
  } catch (error) {
    throw new TypeError('Unknown encoding: ' + encoding);
  }

  const state = getReadableState(this);
  const converted = [];
  let length = 0;

  for (const chunk of state.buffer) {
    let value;

    if (typeof chunk === 'string') {
      const remainder = decoder.decode();
      if (remainder) {
        converted.push(remainder);
        length += remainder.length;
      }
      value = chunk;
    } else {
      value = decoder.decode(chunk, { stream: true });
    }

    if (value) {
      converted.push(value);
      length += value.length;
    }
  }

  state.buffer = converted;
  state.length = length;
  state.decoder = decoder;
  state.decoderEnded = false;
  state.encoding = encoding;
  this._encoding = encoding;
  return this;
};

Readable.prototype.destroy = destroyStream;

Readable.prototype.unpipe = function unpipe(destination) {
  const state = getReadableState(this);

  for (const pipe of state.pipes.slice()) {
    if (destination && pipe.destination !== destination) continue;
    pipe.cleanup();
    pipe.destination.emit?.('unpipe', this);
  }

  return this;
};

Readable.prototype.wrap = wrapLegacyStream;

Readable.from = function from(iterable, options) {
  if (!iterable ||
      (typeof iterable[Symbol.iterator] !== 'function' &&
       typeof iterable[Symbol.asyncIterator] !== 'function')) {
    throw new TypeError('Readable.from() expects an iterable.');
  }

  options = options || {};
  const readable = new Readable(Object.assign({ objectMode: true }, options));
  const iterator = typeof iterable[Symbol.asyncIterator] === 'function'
    ? iterable[Symbol.asyncIterator]()
    : iterable[Symbol.iterator]();

  let pulling = false;
  let iteratorDone = false;
  const originalDestroy = readable._destroy;

  readable._read = function readFromIterator() {
    if (pulling || iteratorDone || this.destroyed) return;

    pulling = true;
    const target = this;

    Promise.resolve().then(() => iterator.next()).then(item => {
      if (target.destroyed) return;

      if (item.done) {
        iteratorDone = true;
        target.push(null);
      } else {
        target.push(item.value);
      }
    }, error => {
      if (!target.destroyed) target.destroy(error);
    }).finally(() => {
      pulling = false;
      const state = getReadableState(target);
      state.reading = false;
      if (!target.destroyed && !iteratorDone && state.flowing === true) {
        defer(() => maybeRead(target));
      }
    });
  };

  readable._destroy = function destroyFromIterator(error, callback) {
    const finish = destroyError => {
      const finalError = destroyError || error;
      try {
        originalDestroy.call(this, finalError, callback);
      } catch (innerError) {
        callback(innerError);
      }
    };

    if (iteratorDone || typeof iterator.return !== 'function') {
      finish(error);
    } else {
      Promise.resolve().then(() => iterator.return()).then(
        () => finish(error),
        finish
      );
    }
  };

  return readable;
};

Readable.fromWeb = function fromWeb(webReadable, options) {
  if (!webReadable || typeof webReadable.getReader !== 'function') {
    throw new TypeError('Readable.fromWeb() expects a WHATWG ReadableStream.');
  }

  options = options || {};
  const reader = webReadable.getReader();
  const readable = new Readable(options);
  let reading = false;
  let ended = false;
  let released = false;
  let destroying = false;
  const originalDestroy = readable._destroy;

  const releaseReader = () => {
    if (released) return;
    released = true;
    reader.releaseLock();
  };

  readable._read = function readFromWeb() {
    if (reading || ended || destroying || this.destroyed) return;

    reading = true;
    Promise.resolve().then(() => reader.read()).then(result => {
      reading = false;
      if (destroying || this.destroyed) return;

      if (result.done) {
        ended = true;
        this.push(null);
        releaseReader();
        return;
      }

      const accepted = this.push(result.value);
      if (accepted && !this.destroyed) defer(() => maybeRead(this));
    }, error => {
      reading = false;
      if (!destroying && !this.destroyed) this.destroy(error);
    });
  };

  readable._destroy = function destroyWebReadable(error, callback) {
    destroying = true;

    const finish = destroyError => {
      const finalError = destroyError || error;

      try {
        releaseReader();
      } catch (releaseError) {
        destroyError = destroyError || releaseError;
      }

      try {
        originalDestroy.call(this, destroyError || finalError, callback);
      } catch (innerError) {
        callback(innerError);
      }
    };

    if (ended || released) {
      finish(error);
      return;
    }

    Promise.resolve().then(() => reader.cancel(error)).then(
      () => finish(error),
      cancelError => finish(error || cancelError)
    );
  };

  if (options.signal) addAbortSignal(options.signal, readable);
  return readable;
};

Readable.toWeb = function toWeb(readable) {
  if (typeof globalThis.ReadableStream !== 'function') {
    throw new Error('ReadableStream is unavailable in this browser.');
  }

  const iterator = readable[Symbol.asyncIterator]();

  return new globalThis.ReadableStream({
    async pull(controller) {
      try {
        const result = await iterator.next();
        if (result.done) controller.close();
        else controller.enqueue(result.value);
      } catch (error) {
        controller.error(error);
      }
    },

    async cancel(reason) {
      try {
        await iterator.return?.();
      } finally {
        if (!readable.destroyed) readable.destroy(reason);
      }
    }
  });
};

Readable.prototype[Symbol.asyncIterator] = function asyncIterator() {
  const source = this;
  const queued = [];
  const waiters = [];
  let ended = false;
  let failure = null;
  let returned = false;

  const cleanup = () => {
    source.removeListener('data', onData);
    source.removeListener('end', onEnd);
    source.removeListener('error', onError);
    source.removeListener('close', onClose);
  };

  const settleWaiters = () => {
    if (failure) {
      while (waiters.length) waiters.shift().reject(failure);
    } else if (ended || returned) {
      while (waiters.length) {
        waiters.shift().resolve({ value: undefined, done: true });
      }
    }
  };

  const onData = chunk => {
    if (waiters.length) waiters.shift().resolve({ value: chunk, done: false });
    else queued.push(chunk);
    source.pause();
  };
  const onEnd = () => {
    ended = true;
    settleWaiters();
    cleanup();
  };
  const onError = error => {
    failure = error;
    ended = true;
    settleWaiters();
    cleanup();
  };
  const onClose = () => {
    if (!ended && !failure) {
      ended = true;
      settleWaiters();
    }
    cleanup();
  };

  source.on('data', onData);
  source.once('end', onEnd);
  source.once('error', onError);
  source.once('close', onClose);

  return {
    next() {
      if (returned) return Promise.resolve({ value: undefined, done: true });
      if (queued.length) {
        const value = queued.shift();
        if (!ended) source.resume();
        return Promise.resolve({ value, done: false });
      }

      if (failure) return Promise.reject(failure);
      if (ended) return Promise.resolve({ value: undefined, done: true });

      return new Promise((resolve, reject) => {
        waiters.push({ resolve, reject });
        source.resume();
      });
    },

    return() {
      returned = true;
      queued.length = 0;
      settleWaiters();
      source.pause();

      if (ended || source._closeEmitted) {
        cleanup();
        return Promise.resolve({ value: undefined, done: true });
      }

      return new Promise(resolve => {
        const complete = () => {
          cleanup();
          resolve({ value: undefined, done: true });
        };

        // Use destroy's callback rather than waiting only for close emission.
        // Streams can disable close events with emitClose: false.
        source.destroy(undefined, complete);
      });
    },

    throw(error) {
      returned = true;
      queued.length = 0;
      failure = error;
      settleWaiters();

      if (!source.destroyed) source.destroy(error);
      else cleanup();

      return Promise.reject(error);
    },

    [Symbol.asyncIterator]() {
      return this;
    }
  };
};

if (typeof Symbol.asyncDispose === 'symbol') {
  Readable.prototype[Symbol.asyncDispose] = async function asyncDispose() {
    if (!this.destroyed) this.destroy();
  };
}

Object.defineProperties(Readable.prototype, {
  readableLength: {
    configurable: true,
    get: function() { return getReadableState(this).length; }
  },
  readableHighWaterMark: {
    configurable: true,
    get: function() { return getReadableState(this).highWaterMark; }
  }
});

Readable.Readable = Readable;
Readable.Stream = Stream;

module.exports = Readable;

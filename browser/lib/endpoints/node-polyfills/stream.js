'use strict';

const EventEmitter = require('events');
const BufferClass = require('buffer').Buffer;
const defer = typeof globalThis.queueMicrotask === 'function'
  ? globalThis.queueMicrotask.bind(globalThis)
  : callback => Promise.resolve().then(callback);

const DEFAULT_HIGH_WATER_MARK = 64 * 1024;
const DEFAULT_OBJECT_HIGH_WATER_MARK = 16;

function createStreamError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function normalizeEncoding(encoding) {
  const value = String(encoding || 'utf8').toLowerCase().replace(/[-_]/g, '');
  if (value === 'utf8') return 'utf-8';
  if (value === 'utf16le' || value === 'ucs2' || value === 'ucs2le') return 'utf-16le';
  if (value === 'latin1' || value === 'binary' || value === 'ascii') return 'windows-1252';
  return String(encoding || 'utf-8');
}

function getHighWaterMark(options, side, objectMode) {
  const key = side === 'readable' ? 'readableHighWaterMark' : 'writableHighWaterMark';
  const configured = options && (options[key] !== undefined ? options[key] : options.highWaterMark);
  const fallback = objectMode ? DEFAULT_OBJECT_HIGH_WATER_MARK : DEFAULT_HIGH_WATER_MARK;
  const value = configured === undefined ? fallback : Number(configured);
  if (!Number.isFinite(value) || value < 0) throw new RangeError('The highWaterMark option must be a non-negative number.');
  return Math.floor(value);
}

function initializeReadableState(target, options) {
  const objectMode = !!(options.objectMode || options.readableObjectMode);
  target._readableOptions = options;
  target._readableState = {
    objectMode, highWaterMark: getHighWaterMark(options, 'readable', objectMode),
    buffer: [], length: 0, pipes: [], flowing: null, ended: false, endEmitted: false,
    reading: false, needReadable: false, emittedReadable: false, readableListening: false,
    destroyed: false, errorEmitted: false, errored: null, encoding: null, decoder: null,
    decoderEnded: false, awaitDrain: 0
  };
  target.readable = options.readable !== false;
  target.readableEnded = false;
  target.readableFlowing = null;
  target.readableDidRead = false;
}

function initializeWritableState(target, options) {
  const objectMode = !!(options.objectMode || options.writableObjectMode);
  target._writableOptions = options;
  target._writableState = {
    objectMode, highWaterMark: getHighWaterMark(options, 'writable', objectMode),
    decodeStrings: options.decodeStrings !== false, defaultEncoding: options.defaultEncoding || 'utf8',
    buffered: [], length: 0, writing: false, currentWrite: null, corked: 0, needDrain: false,
    ending: false, ended: false, finalCalled: false, finalizing: false, finished: false,
    destroyed: false, errorEmitted: false, errored: null
  };
  target.writable = options.writable !== false;
  target.writableEnded = false;
  target.writableFinished = false;
  target.writableNeedDrain = false;
  target.finished = false;
}

function getReadableState(target) {
  const state = target._readableState || (target._readableState = {});
  if (!Array.isArray(state.buffer)) state.buffer = [];
  if (!Number.isFinite(state.length)) state.length = 0;
  if (typeof state.objectMode !== 'boolean') {
    const options = target._readableOptions || {};
    state.objectMode = !!(options.objectMode || options.readableObjectMode);
  }
  if (!Number.isFinite(state.highWaterMark)) state.highWaterMark = getHighWaterMark(target._readableOptions || {}, 'readable', state.objectMode);
  if (!Array.isArray(state.pipes)) state.pipes = [];
  if (state.flowing === undefined) state.flowing = target.readableFlowing ?? null;
  if (state.ended === undefined) state.ended = !!target.readableEnded;
  if (state.endEmitted === undefined) state.endEmitted = false;
  if (state.reading === undefined) state.reading = false;
  if (state.destroyed === undefined) state.destroyed = !!target.destroyed;
  if (state.errorEmitted === undefined) state.errorEmitted = false;
  if (state.decoderEnded === undefined) state.decoderEnded = false;
  return state;
}

function getWritableState(target) {
  const state = target._writableState || (target._writableState = {});
  if (!Array.isArray(state.buffered)) state.buffered = [];
  if (!Number.isFinite(state.length)) state.length = 0;
  if (typeof state.objectMode !== 'boolean') {
    const options = target._writableOptions || {};
    state.objectMode = !!(options.objectMode || options.writableObjectMode);
  }
  if (!Number.isFinite(state.highWaterMark)) state.highWaterMark = getHighWaterMark(target._writableOptions || {}, 'writable', state.objectMode);
  if (state.writing === undefined) state.writing = false;
  if (state.corked === undefined) state.corked = 0;
  if (state.ending === undefined) state.ending = !!target.writableEnded;
  if (state.finished === undefined) state.finished = !!target.writableFinished;
  if (state.destroyed === undefined) state.destroyed = !!target.destroyed;
  if (state.errorEmitted === undefined) state.errorEmitted = false;
  return state;
}

function chunkLength(target, chunk) {
  const state = getReadableState(target);
  if (state.objectMode) return 1;
  if (typeof chunk === 'string') return chunk.length;
  if (chunk && Number.isFinite(chunk.byteLength)) return chunk.byteLength;
  if (chunk && Number.isFinite(chunk.length)) return chunk.length;
  return 1;
}

function writableChunkLength(state, chunk) {
  if (state.objectMode) return 1;
  if (typeof chunk === 'string') return chunk.length;
  if (chunk && Number.isFinite(chunk.byteLength)) return chunk.byteLength;
  if (chunk && Number.isFinite(chunk.length)) return chunk.length;
  return 1;
}

function maybeRead(target) {
  const state = getReadableState(target);
  if (state.ended || state.reading || state.destroyed || target.destroyed || target.readable === false ||
      typeof target._read !== 'function' || (state.highWaterMark > 0 && state.length >= state.highWaterMark)) return;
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
    if (target._writableOptions?.autoDestroy && target._writableState?.finished) target.destroy();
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
    emitEndIfReady(target);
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

function destroyStream(error, callback) {
  const target = this;
  const readableState = target._readableState ? getReadableState(target) : null;
  const writableState = target._writableState ? getWritableState(target) : null;
  if (target.destroyed) {
    if (typeof callback === 'function') defer(() => callback(error));
    return target;
  }

  target.destroyed = true;
  if (readableState) {
    readableState.destroyed = true;
    readableState.ended = true;
    readableState.reading = false;
    readableState.buffer.length = 0;
    readableState.length = 0;
    target.readable = false;
  }
  if (writableState) {
    const pendingWrites = [];
    if (writableState.currentWrite) pendingWrites.push(writableState.currentWrite);
    pendingWrites.push(...writableState.buffered);
    writableState.destroyed = true;
    writableState.ending = true;
    writableState.buffered.length = 0;
    writableState.length = 0;
    writableState.needDrain = false;
    target.writable = false;
    target.writableNeedDrain = false;
    for (const item of pendingWrites) {
      if (!item || item.completed || typeof item.callback !== 'function') continue;
      item.completed = true;
      const writeError = error || createStreamError('Stream destroyed before the write completed.', 'ERR_STREAM_DESTROYED');
      defer(() => item.callback(writeError));
    }
    writableState.currentWrite = null;
    writableState.writing = false;
  }

  let destroyCalled = false;
  const complete = destroyError => {
    if (destroyCalled) return;
    destroyCalled = true;
    const finalError = destroyError || error || null;
    if (finalError) {
      if (readableState) {
        readableState.errored = finalError;
        readableState.errorEmitted = true;
      }
      if (writableState) {
        writableState.errored = finalError;
        writableState.errorEmitted = true;
      }
      if (!readableState && !writableState) target._streamErrored = finalError;
      target.emit('error', finalError);
    }
    const emitClose = target._writableOptions?.emitClose !== false && target._readableOptions?.emitClose !== false;
    defer(() => {
      if (emitClose) target.emit('close');
      if (typeof callback === 'function') callback(finalError || undefined);
    });
  };

  try {
    if (typeof target._destroy === 'function') target._destroy(error, complete);
    else complete(error);
  } catch (destroyError) {
    complete(destroyError);
  }
  return target;
}

function finishWritable(target) {
  const state = getWritableState(target);
  if (!state.ending || state.writing || state.buffered.length > 0 || state.finalizing || state.finished || target.destroyed) return;

  const complete = error => {
    if (target.destroyed || state.finished) return;
    if (error) {
      target.destroy(error);
      return;
    }
    state.finalizing = false;
    state.finished = true;
    state.ended = true;
    target.writableFinished = true;
    target.finished = true;
    target.emit('prefinish');
    target.emit('finish');
    if (target._writableOptions?.autoDestroy &&
        (!target._readableState || target._readableState.endEmitted || target.readable === false)) target.destroy();
  };

  if (typeof target._final === 'function' && !state.finalCalled) {
    state.finalCalled = true;
    state.finalizing = true;
    let called = false;
    const finalCallback = error => {
      if (called) return;
      called = true;
      defer(() => complete(error));
    };
    try {
      const result = target._final(finalCallback);
      if (result && typeof result.then === 'function') result.catch(finalCallback);
    } catch (error) {
      finalCallback(error);
    }
  } else complete();
}

function flushWritable(target) {
  const state = getWritableState(target);
  if (state.writing || state.corked > 0 || target.destroyed) return;
  const item = state.buffered.shift();
  if (!item) {
    finishWritable(target);
    return;
  }

  state.writing = true;
  state.currentWrite = item;
  let callbackCalled = false;
  const completeWrite = error => {
    if (callbackCalled || item.completed) return;
    callbackCalled = true;
    defer(() => {
      state.writing = false;
      state.currentWrite = null;
      state.length = Math.max(0, state.length - item.length);
      if (target.destroyed) {
        if (!item.completed && typeof item.callback === 'function') {
          item.completed = true;
          item.callback(error || createStreamError('Stream destroyed before the write completed.', 'ERR_STREAM_DESTROYED'));
        }
        return;
      }
      if (error) {
        if (typeof item.callback === 'function') {
          item.completed = true;
          item.callback(error);
        }
        target.destroy(error);
        return;
      }
      if (typeof item.callback === 'function') {
        item.completed = true;
        item.callback();
      }
      if (state.needDrain && (state.length < state.highWaterMark || state.length === 0)) {
        state.needDrain = false;
        target.writableNeedDrain = false;
        target.emit('drain');
      }
      flushWritable(target);
    });
  };

  try {
    const result = target._write(item.chunk, item.encoding, completeWrite);
    if (result && typeof result.then === 'function') result.catch(completeWrite);
  } catch (error) {
    completeWrite(error);
  }
}

function Stream() {
  EventEmitter.call(this);
}
Object.setPrototypeOf(Stream.prototype, EventEmitter.prototype);

Stream.prototype.pipe = function(destination, options) {
  if (!destination || typeof destination.write !== 'function') throw new TypeError('The destination must be a writable stream.');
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
    source._readableState.pipes.push({ destination, cleanup, onData, onDrain, onEnd, onSourceError, onDestinationError, onDestinationClose });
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
  this._destroy = typeof options.destroy === 'function' ? options.destroy : function(error, callback) { callback(error); };
  if (options.encoding) this.setEncoding(options.encoding);
}
Object.setPrototypeOf(Readable.prototype, Stream.prototype);
Readable.prototype._read = function() {};

Readable.prototype.on = function(type, listener) {
  EventEmitter.prototype.on.call(this, type, listener);
  const state = getReadableState(this);
  if (type === 'data') this.resume();
  else if (type === 'readable') {
    state.readableListening = true;
    state.needReadable = true;
    state.flowing = false;
    this.readableFlowing = false;
    maybeRead(this);
  }
  return this;
};
Readable.prototype.addListener = Readable.prototype.on;

Readable.prototype.push = function(chunk, encoding) {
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
    else {
      emitReadable(this);
      emitEndIfReady(this);
    }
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

Readable.prototype.unshift = function(chunk) {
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

Readable.prototype.read = function(size) {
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
  if (state.objectMode) amount = state.length > 0 ? 1 : 0;
  else if (size === undefined || size === null) amount = state.length;
  else {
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
        const bytes = current && typeof current.subarray === 'function' ? current : BufferClass.from(current);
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
    if (chunks.every(chunk => typeof chunk === 'string')) result = chunks.join('');
    else {
      const buffers = chunks.map(chunk => typeof chunk === 'string' ? BufferClass.from(chunk, state.encoding || 'utf8') : BufferClass.from(chunk));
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

Readable.prototype.resume = function() {
  const state = getReadableState(this);
  if (this.destroyed || (this.readable === false && state.ended)) return this;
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

Readable.prototype.pause = function() {
  const state = getReadableState(this);
  const wasFlowing = state.flowing;
  state.flowing = false;
  this.readableFlowing = false;
  if (wasFlowing === true) this.emit('pause');
  return this;
};
Readable.prototype.isPaused = function() { return getReadableState(this).flowing === false; };

Readable.prototype.setEncoding = function(encoding) {
  if (typeof TextDecoder !== 'function') throw new Error('TextDecoder is unavailable in this runtime.');
  let decoder;
  try { decoder = new TextDecoder(normalizeEncoding(encoding)); }
  catch (error) { throw new TypeError('Unknown encoding: ' + encoding); }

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
    } else value = decoder.decode(chunk, { stream: true });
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
Readable.prototype.unpipe = function(destination) {
  const state = getReadableState(this);
  for (const pipe of state.pipes.slice()) {
    if (destination && pipe.destination !== destination) continue;
    pipe.cleanup();
    pipe.destination.emit?.('unpipe', this);
  }
  return this;
};

Readable.prototype.wrap = function(oldStream) {
  if (!oldStream || typeof oldStream.on !== 'function') throw new TypeError('Readable.wrap() expects a legacy stream.');
  this._wrappedStream = oldStream;
  const onData = chunk => { if (!this.push(chunk)) oldStream.pause?.(); };
  const onEnd = () => this.push(null);
  const onError = error => this.destroy(error);
  const onClose = () => {
    if (!this.destroyed && !this._readableState.endEmitted) this.emit('close');
  };
  oldStream.on('data', onData);
  oldStream.once('end', onEnd);
  oldStream.on('error', onError);
  oldStream.on('close', onClose);
  oldStream.on('pause', () => this.emit('pause'));
  oldStream.on('resume', () => this.emit('resume'));
  this._read = () => oldStream.resume?.();
  return this;
};

Readable.from = function(iterable, options) {
  if (!iterable || (typeof iterable[Symbol.iterator] !== 'function' && typeof iterable[Symbol.asyncIterator] !== 'function')) {
    throw new TypeError('Readable.from() expects an iterable.');
  }
  options = options || {};
  const readable = new Readable(Object.assign({ objectMode: true }, options));
  const iterator = typeof iterable[Symbol.asyncIterator] === 'function' ? iterable[Symbol.asyncIterator]() : iterable[Symbol.iterator]();
  let pulling = false;
  let iteratorDone = false;
  const originalDestroy = readable._destroy;

  readable._read = function() {
    if (pulling || iteratorDone || this.destroyed) return;
    pulling = true;
    const target = this;
    Promise.resolve().then(() => iterator.next()).then(item => {
      if (target.destroyed) return;
      if (item.done) {
        iteratorDone = true;
        target.push(null);
      } else target.push(item.value);
    }, error => {
      if (!target.destroyed) target.destroy(error);
    }).finally(() => {
      pulling = false;
      const state = getReadableState(target);
      state.reading = false;
      if (!target.destroyed && !iteratorDone && state.flowing === true) defer(() => maybeRead(target));
    });
  };

  readable._destroy = function(error, callback) {
    const finish = destroyError => {
      const finalError = destroyError || error;
      try { originalDestroy.call(this, finalError, callback); }
      catch (innerError) { callback(innerError); }
    };
    if (iteratorDone || typeof iterator.return !== 'function') finish(error);
    else Promise.resolve().then(() => iterator.return()).then(() => finish(error), finish);
  };
  return readable;
};

function Writable(options) {
  Stream.call(this);
  options = options || {};
  initializeWritableState(this, options);
  this.destroyed = false;
  if (typeof options.write === 'function') this._write = options.write;
  if (typeof options.final === 'function') this._final = options.final;
  this._destroy = typeof options.destroy === 'function' ? options.destroy : function(error, callback) { callback(error); };
}
Object.setPrototypeOf(Writable.prototype, Stream.prototype);
Writable.prototype._write = function(chunk, encoding, callback) { callback(); };

Writable.prototype.write = function(chunk, encoding, callback) {
  if (typeof encoding === 'function') {
    callback = encoding;
    encoding = undefined;
  }
  const state = getWritableState(this);
  if (this.destroyed || state.destroyed || this.writableEnded || state.ending || this.writable === false) {
    const error = createStreamError('write after end', 'ERR_STREAM_WRITE_AFTER_END');
    if (typeof callback === 'function') defer(() => callback(error));
    else defer(() => this.emit('error', error));
    return false;
  }
  if (chunk === null || chunk === undefined) throw new TypeError('The chunk argument must not be null or undefined.');
  const actualEncoding = encoding || state.defaultEncoding || 'utf8';
  if (typeof chunk === 'string' && state.decodeStrings !== false && !state.objectMode) chunk = BufferClass.from(chunk, actualEncoding);
  const length = writableChunkLength(state, chunk);
  state.buffered.push({
    chunk, encoding: actualEncoding, callback: typeof callback === 'function' ? callback : null, length, completed: false
  });
  state.length += length;
  const accepted = state.length < state.highWaterMark;
  if (!accepted) {
    state.needDrain = true;
    this.writableNeedDrain = true;
  }
  flushWritable(this);
  return accepted;
};

Writable.prototype.end = function(chunk, encoding, callback) {
  if (typeof chunk === 'function') {
    callback = chunk;
    chunk = undefined;
    encoding = undefined;
  } else if (typeof encoding === 'function') {
    callback = encoding;
    encoding = undefined;
  }
  const state = getWritableState(this);
  if (state.ending || this.destroyed) {
    if (typeof callback === 'function') {
      if (state.finished || this.writableFinished) defer(() => callback());
      else this.once('finish', callback);
    }
    return this;
  }
  if (chunk !== undefined && chunk !== null) this.write(chunk, encoding);
  state.ending = true;
  state.ended = true;
  state.corked = 0;
  this.writableEnded = true;
  if (typeof callback === 'function') {
    if (state.finished || this.writableFinished) defer(() => callback());
    else this.once('finish', callback);
  }
  flushWritable(this);
  return this;
};

Writable.prototype.destroy = destroyStream;
Writable.prototype.cork = function() { getWritableState(this).corked++; return this; };
Writable.prototype.uncork = function() {
  const state = getWritableState(this);
  if (state.corked > 0) state.corked--;
  if (state.corked === 0) flushWritable(this);
  return this;
};
Writable.prototype.setDefaultEncoding = function(encoding) {
  if (typeof BufferClass.isEncoding === 'function') {
    if (!BufferClass.isEncoding(encoding)) throw new TypeError('Unknown encoding: ' + encoding);
  } else {
    try { if (typeof TextDecoder === 'function') new TextDecoder(normalizeEncoding(encoding)); }
    catch (error) { throw new TypeError('Unknown encoding: ' + encoding); }
  }
  getWritableState(this).defaultEncoding = encoding;
  return this;
};

function Duplex(options) {
  options = options || {};
  Readable.call(this, options);
  initializeWritableState(this, options);
  this.destroyed = false;
  if (typeof options.write === 'function') this._write = options.write;
  if (typeof options.final === 'function') this._final = options.final;
  this._destroy = typeof options.destroy === 'function' ? options.destroy : function(error, callback) { callback(error); };
  this.allowHalfOpen = options.allowHalfOpen !== false;
  if (!this.allowHalfOpen) this.once('end', () => {
    if (!this.writableEnded) defer(() => this.end());
  });
}
Object.setPrototypeOf(Duplex.prototype, Readable.prototype);
Object.assign(Duplex.prototype, {
  _write: Writable.prototype._write,
  write: Writable.prototype.write,
  end: Writable.prototype.end,
  cork: Writable.prototype.cork,
  uncork: Writable.prototype.uncork,
  setDefaultEncoding: Writable.prototype.setDefaultEncoding,
  destroy: destroyStream
});

function Transform(options) {
  options = options || {};
  Duplex.call(this, options);
  if (typeof options.transform === 'function') this._transform = options.transform;
  if (typeof options.flush === 'function') this._flush = options.flush;
  this._transformCallback = null;
}
Object.setPrototypeOf(Transform.prototype, Duplex.prototype);
Transform.prototype._transform = function(chunk, encoding, callback) { callback(null, chunk); };
Transform.prototype._read = function() {
  const state = getReadableState(this);
  state.reading = false;
  if (this._transformCallback && !this.destroyed && (state.length < state.highWaterMark || state.highWaterMark === 0)) {
    const callback = this._transformCallback;
    this._transformCallback = null;
    callback();
  }
};
Transform.prototype._write = function(chunk, encoding, callback) {
  let called = false;
  const complete = (error, output) => {
    if (called) return;
    called = true;
    if (error) {
      callback(error);
      return;
    }
    if (output !== undefined && output !== null && !this.push(output)) {
      this._transformCallback = callback;
      return;
    }
    callback();
  };
  try {
    const result = this._transform(chunk, encoding, complete);
    if (result && typeof result.then === 'function') result.then(output => complete(null, output), complete);
  } catch (error) { complete(error); }
};
Transform.prototype._final = function(callback) {
  const finish = (error, output) => {
    if (error) {
      callback(error);
      return;
    }
    if (output !== undefined && output !== null) this.push(output);
    this.push(null);
    callback();
  };
  if (typeof this._flush !== 'function') {
    this.push(null);
    callback();
    return;
  }
  let called = false;
  const complete = (error, output) => {
    if (called) return;
    called = true;
    finish(error, output);
  };
  try {
    const result = this._flush(complete);
    if (result && typeof result.then === 'function') result.then(output => complete(null, output), complete);
  } catch (error) { complete(error); }
};

function PassThrough(options) { Transform.call(this, options); }
Object.setPrototypeOf(PassThrough.prototype, Transform.prototype);

Readable.fromWeb = function(webReadable, options) {
  if (!webReadable || typeof webReadable.getReader !== 'function') throw new TypeError('Readable.fromWeb() expects a WHATWG ReadableStream.');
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

  readable._read = function() {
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

  readable._destroy = function(error, callback) {
    destroying = true;
    const finish = destroyError => {
      const finalError = destroyError || error;
      try { releaseReader(); }
      catch (releaseError) { destroyError = destroyError || releaseError; }
      try { originalDestroy.call(this, destroyError || finalError, callback); }
      catch (innerError) { callback(innerError); }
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

Writable.fromWeb = function(webWritable, options) {
  if (!webWritable || typeof webWritable.getWriter !== 'function') throw new TypeError('Writable.fromWeb() expects a WHATWG WritableStream.');
  options = options || {};
  const writer = webWritable.getWriter();
  const writable = new Writable(options);
  let writerClosed = false;
  const originalDestroy = writable._destroy;
  const releaseWriter = () => {
    if (writerClosed) return;
    writerClosed = true;
    writer.releaseLock();
  };

  writable._write = function(chunk, encoding, callback) {
    Promise.resolve().then(() => writer.write(chunk)).then(() => callback(), callback);
  };
  writable._final = function(callback) {
    Promise.resolve().then(() => writer.close()).then(() => {
      try { releaseWriter(); callback(); }
      catch (error) { callback(error); }
    }, error => {
      try { releaseWriter(); }
      catch (releaseError) { error = error || releaseError; }
      callback(error);
    });
  };
  writable._destroy = function(error, callback) {
    const finish = destroyError => {
      const finalError = destroyError || error;
      try { originalDestroy.call(this, finalError, callback); }
      catch (innerError) { callback(innerError); }
    };
    if (writerClosed) {
      finish(error);
      return;
    }
    Promise.resolve().then(() => writer.abort(error)).then(() => {
      try { releaseWriter(); finish(error); }
      catch (releaseError) { finish(error || releaseError); }
    }, abortError => {
      try { releaseWriter(); }
      catch (releaseError) { abortError = abortError || releaseError; }
      finish(error || abortError);
    });
  };
  if (options.signal) addAbortSignal(options.signal, writable);
  return writable;
};

Duplex.fromWeb = function(webPair, options) {
  if (!webPair || !webPair.readable || !webPair.writable) {
    throw new TypeError('Duplex.fromWeb() expects an object containing readable and writable streams.');
  }
  options = options || {};
  const readable = Readable.fromWeb(webPair.readable, options);
  const writable = Writable.fromWeb(webPair.writable, options);
  const duplex = new Duplex(options);
  const originalDestroy = duplex._destroy;
  readable.on('data', chunk => { if (!duplex.push(chunk)) readable.pause(); });
  readable.once('end', () => duplex.push(null));
  readable.once('error', error => duplex.destroy(error));
  writable.once('error', error => duplex.destroy(error));
  duplex._read = () => readable.resume();
  duplex._write = (chunk, encoding, callback) => writable.write(chunk, encoding, callback);
  duplex._final = callback => writable.end(callback);
  duplex._destroy = function(error, callback) {
    let pending = 2;
    let finalError = error;
    const complete = destroyError => {
      finalError = finalError || destroyError;
      if (--pending > 0) return;
      try { originalDestroy.call(this, finalError, callback); }
      catch (innerError) { callback(innerError); }
    };
    readable.destroy(error, complete);
    writable.destroy(error, complete);
  };
  return duplex;
};

Readable.toWeb = function(readable) {
  if (typeof globalThis.ReadableStream !== 'function') throw new Error('ReadableStream is unavailable in this browser.');
  const iterator = readable[Symbol.asyncIterator]();
  return new globalThis.ReadableStream({
    async pull(controller) {
      try {
        const result = await iterator.next();
        if (result.done) controller.close();
        else controller.enqueue(result.value);
      } catch (error) { controller.error(error); }
    },
    async cancel(reason) {
      try { await iterator.return?.(); }
      finally { if (!readable.destroyed) readable.destroy(reason); }
    }
  });
};

Writable.toWeb = function(writable) {
  if (typeof globalThis.WritableStream !== 'function') throw new Error('WritableStream is unavailable in this browser.');
  return new globalThis.WritableStream({
    write(chunk) {
      return new Promise((resolve, reject) => {
        let settled = false;
        const onError = error => {
          if (settled) return;
          settled = true;
          reject(error);
        };
        writable.once('error', onError);
        writable.write(chunk, error => {
          if (settled) return;
          settled = true;
          writable.removeListener('error', onError);
          if (error) reject(error);
          else resolve();
        });
      });
    },
    close() {
      return new Promise((resolve, reject) => {
        let settled = false;
        const onError = error => {
          if (settled) return;
          settled = true;
          reject(error);
        };
        writable.once('error', onError);
        writable.end(() => {
          if (settled) return;
          settled = true;
          writable.removeListener('error', onError);
          resolve();
        });
      });
    },
    abort(reason) { return new Promise(resolve => writable.destroy(reason, resolve)); }
  });
};
Duplex.toWeb = function(duplex) { return { readable: Readable.toWeb(duplex), writable: Writable.toWeb(duplex) }; };

Readable.prototype[Symbol.asyncIterator] = function() {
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
  };
  const settleWaiters = () => {
    if (failure) while (waiters.length) waiters.shift().reject(failure);
    else if (ended || returned) while (waiters.length) waiters.shift().resolve({ value: undefined, done: true });
  };
  const onData = chunk => {
    if (waiters.length) waiters.shift().resolve({ value: chunk, done: false });
    else queued.push(chunk);
    source.pause();
  };
  const onEnd = () => { ended = true; settleWaiters(); cleanup(); };
  const onError = error => { failure = error; ended = true; settleWaiters(); cleanup(); };

  source.on('data', onData);
  source.once('end', onEnd);
  source.once('error', onError);
  return {
    next() {
      if (queued.length) {
        const value = queued.shift();
        if (!returned && !ended) source.resume();
        return Promise.resolve({ value, done: false });
      }
      if (failure) return Promise.reject(failure);
      if (ended || returned) return Promise.resolve({ value: undefined, done: true });
      return new Promise((resolve, reject) => {
        waiters.push({ resolve, reject });
        source.resume();
      });
    },
    return() {
      returned = true;
      cleanup();
      source.pause();
      settleWaiters();
      return Promise.resolve({ value: undefined, done: true });
    },
    throw(error) {
      returned = true;
      cleanup();
      source.destroy(error);
      return Promise.reject(error);
    },
    [Symbol.asyncIterator]() { return this; }
  };
};

if (typeof Symbol.asyncDispose === 'symbol') {
  Readable.prototype[Symbol.asyncDispose] = async function() {
    if (!this.destroyed) this.destroy();
  };
  Writable.prototype[Symbol.asyncDispose] = async function() {
    if (this.destroyed || this.writableFinished) return;
    await new Promise((resolve, reject) => {
      const onError = error => { this.removeListener('finish', onFinish); reject(error); };
      const onFinish = () => { this.removeListener('error', onError); resolve(); };
      this.once('error', onError);
      this.once('finish', onFinish);
      this.end();
    });
  };
}

function addAbortSignal(signal, target) {
  if (!signal || !target || typeof target.destroy !== 'function') throw new TypeError('addAbortSignal expects an AbortSignal and a stream.');
  const abort = () => target.destroy(signal.reason || createStreamError('The operation was aborted.', 'ABORT_ERR'));
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  target.once('close', () => signal.removeEventListener('abort', abort));
  return target;
}

function pipeline() {
  const input = Array.from(arguments);
  let callback = null;
  if (typeof input[input.length - 1] === 'function') callback = input.pop();
  let options = {};
  const finalArgument = input[input.length - 1];
  if (finalArgument && typeof finalArgument === 'object' &&
      typeof finalArgument.on !== 'function' && typeof finalArgument.pipe !== 'function' && !Array.isArray(finalArgument)) options = input.pop();

  const streams = input.length === 1 && Array.isArray(input[0]) ? input[0].slice() : input;
  if (streams.length < 2 || streams.some((item, index) => !item ||
      typeof item.on !== 'function' || (index < streams.length - 1 && typeof item.pipe !== 'function'))) {
    throw new TypeError('pipeline requires at least two streams.');
  }

  const last = streams[streams.length - 1];
  let resolvePromise;
  let rejectPromise;
  let settled = false;
  let abortHandler = null;
  const removers = [];
  const promise = callback ? null : new Promise((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  const cleanup = () => {
    for (const remove of removers.splice(0)) remove();
    if (abortHandler && options.signal) options.signal.removeEventListener('abort', abortHandler);
    abortHandler = null;
  };
  const destroyAll = error => {
    const noop = () => {};
    for (const item of streams) {
      if (typeof item.destroy !== 'function' || item.destroyed) continue;
      item.on('error', noop);
      item.once('close', () => item.removeListener('error', noop));
      try { item.destroy(error); }
      catch (destroyError) { if (!error) error = destroyError; }
    }
  };
  const complete = error => {
    if (settled) return;
    settled = true;
    if (error) destroyAll(error);
    cleanup();
    if (callback) callback(error || null);
    else if (error) rejectPromise(error);
    else resolvePromise(last);
  };
  const onError = error => complete(error);
  const onClose = index => {
    const item = streams[index];
    const needsReadable = index < streams.length - 1 && item.readable !== false;
    const needsWritable = index > 0 && item.writable !== false;
    if ((needsReadable && !item.readableEnded) || (needsWritable && !item.writableFinished)) {
      complete(createStreamError('Premature close', 'ERR_STREAM_PREMATURE_CLOSE'));
    }
  };
  streams.forEach((item, index) => {
    item.once('error', onError);
    removers.push(() => item.removeListener('error', onError));
    const closeHandler = () => onClose(index);
    item.once('close', closeHandler);
    removers.push(() => item.removeListener('close', closeHandler));
  });

  const terminalEvent = last.writable !== false ? 'finish' : 'end';
  const onTerminal = () => complete();
  last.once(terminalEvent, onTerminal);
  removers.push(() => last.removeListener(terminalEvent, onTerminal));
  if (options.signal) {
    abortHandler = () => complete(options.signal.reason || createStreamError('The operation was aborted.', 'ABORT_ERR'));
    if (options.signal.aborted) {
      abortHandler();
      return callback ? last : promise;
    }
    options.signal.addEventListener('abort', abortHandler, { once: true });
  }
  for (let index = 0; index < streams.length - 1; index++) streams[index].pipe(streams[index + 1], { end: options.end !== false });
  if ((terminalEvent === 'finish' && last.writableFinished) || (terminalEvent === 'end' && last.readableEnded)) defer(() => complete());
  return callback ? last : promise;
}

function finished(target, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  } else if (options == null) options = {};
  if (!target || typeof target.once !== 'function') throw new TypeError('finished expects a stream.');
  let resolvePromise;
  let rejectPromise;
  const result = callback ? null : new Promise((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  let settled = false;
  const removers = [];
  const cleanup = () => {
    for (const remove of removers.splice(0)) remove();
    if (options.signal) options.signal.removeEventListener('abort', onAbort);
  };
  const complete = error => {
    if (settled) return;
    settled = true;
    cleanup();
    if (callback) callback(error || null);
    else if (error) rejectPromise(error);
    else resolvePromise();
  };
  const onError = error => complete(error);
  const onEnd = () => {
    if (options.writable === false || target.writable === false || target.writableFinished) complete();
  };
  const onFinish = () => {
    if (options.readable === false || target.readable === false || target.readableEnded) complete();
  };
  const onClose = () => {
    const needsReadable = options.readable !== false && target.readable !== false;
    const needsWritable = options.writable !== false && target.writable !== false;
    if ((needsReadable && !target.readableEnded) || (needsWritable && !target.writableFinished)) {
      complete(createStreamError('Premature close', 'ERR_STREAM_PREMATURE_CLOSE'));
    } else complete();
  };
  const onAbort = () => complete(options.signal?.reason || createStreamError('The operation was aborted.', 'ABORT_ERR'));
  target.once('error', onError);
  removers.push(() => target.removeListener('error', onError));
  if (options.readable !== false) {
    target.once('end', onEnd);
    removers.push(() => target.removeListener('end', onEnd));
  }
  if (options.writable !== false) {
    target.once('finish', onFinish);
    removers.push(() => target.removeListener('finish', onFinish));
  }
  target.once('close', onClose);
  removers.push(() => target.removeListener('close', onClose));
  if (options.signal) {
    if (options.signal.aborted) onAbort();
    else options.signal.addEventListener('abort', onAbort, { once: true });
  }
  const readableDone = options.readable === false || target.readable === false || target.readableEnded;
  const writableDone = options.writable === false || target.writable === false || target.writableFinished;
  if (readableDone && writableDone) complete();
  return callback ? cleanup : result;
}

Stream.Stream = Stream;
Stream.Readable = Readable;
Stream.Writable = Writable;
Stream.Duplex = Duplex;
Stream.Transform = Transform;
Stream.PassThrough = PassThrough;
Stream.pipeline = pipeline;
Stream.finished = finished;
Stream.promises = {
  pipeline: function() { return pipeline.apply(null, arguments); },
  finished: function(target, options) { return finished(target, options); }
};
Stream.addAbortSignal = addAbortSignal;
Stream.isDestroyed = target => !!target?.destroyed;
Stream.isDisturbed = target => !!target?.readableDidRead;
Stream.isErrored = target => !!target?._readableState?.errorEmitted || !!target?._writableState?.errorEmitted;
Stream.isReadable = target => !!target?.readable && !target?.destroyed && !target?.readableEnded;
Stream.isWritable = target => !!target?.writable && !target?.destroyed && !target?.writableEnded;
Stream.isFinished = target => !!target?.readableEnded || !!target?.writableFinished;

Object.defineProperties(Readable.prototype, {
  readableLength: { configurable: true, get: function() { return getReadableState(this).length; } },
  readableHighWaterMark: { configurable: true, get: function() { return getReadableState(this).highWaterMark; } }
});
const writableGetters = {
  writableLength: { configurable: true, get: function() { return getWritableState(this).length; } },
  writableHighWaterMark: { configurable: true, get: function() { return getWritableState(this).highWaterMark; } },
  writableCorked: { configurable: true, get: function() { return getWritableState(this).corked; } }
};
Object.defineProperties(Writable.prototype, writableGetters);
Object.defineProperties(Duplex.prototype, writableGetters);

module.exports = Stream;

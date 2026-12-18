'use strict';

const {
  BufferClass,
  defer,
  createStreamError,
  normalizeEncoding,
  initializeWritableState,
  getWritableState,
  writableChunkLength,
  destroyStream,
  Stream,
  addAbortSignal
} = require('./_stream_shared');

function finishWritable(target) {
  const state = getWritableState(target);

  if (!state.ending || state.writing || state.buffered.length > 0 ||
      state.finalizing || state.finished || target.destroyed) return;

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
        (!target._readableState || target._readableState.endEmitted || target.readable === false)) {
      target.destroy();
    }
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
  } else {
    complete();
  }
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
          item.callback(error || createStreamError(
            'Stream destroyed before the write completed.',
            'ERR_STREAM_DESTROYED'
          ));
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

function Writable(options) {
  Stream.call(this);
  options = options || {};
  initializeWritableState(this, options);
  this.destroyed = false;

  if (typeof options.write === 'function') this._write = options.write;
  if (typeof options.final === 'function') this._final = options.final;

  this._destroy = typeof options.destroy === 'function'
    ? options.destroy
    : function(error, callback) { callback(error); };
}
Object.setPrototypeOf(Writable.prototype, Stream.prototype);

Writable.prototype._write = function _write(chunk, encoding, callback) {
  callback();
};

Writable.prototype.write = function write(chunk, encoding, callback) {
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

  if (chunk === null || chunk === undefined) {
    throw new TypeError('The chunk argument must not be null or undefined.');
  }

  const actualEncoding = encoding || state.defaultEncoding || 'utf8';
  if (typeof chunk === 'string' && state.decodeStrings !== false && !state.objectMode) {
    chunk = BufferClass.from(chunk, actualEncoding);
  }

  const length = writableChunkLength(state, chunk);
  state.buffered.push({
    chunk,
    encoding: actualEncoding,
    callback: typeof callback === 'function' ? callback : null,
    length,
    completed: false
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

Writable.prototype.end = function end(chunk, encoding, callback) {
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

Writable.prototype.cork = function cork() {
  getWritableState(this).corked++;
  return this;
};

Writable.prototype.uncork = function uncork() {
  const state = getWritableState(this);
  if (state.corked > 0) state.corked--;
  if (state.corked === 0) flushWritable(this);
  return this;
};

Writable.prototype.setDefaultEncoding = function setDefaultEncoding(encoding) {
  if (typeof BufferClass.isEncoding === 'function') {
    if (!BufferClass.isEncoding(encoding)) throw new TypeError('Unknown encoding: ' + encoding);
  } else {
    try {
      if (typeof TextDecoder === 'function') new TextDecoder(normalizeEncoding(encoding));
    } catch (error) {
      throw new TypeError('Unknown encoding: ' + encoding);
    }
  }

  getWritableState(this).defaultEncoding = encoding;
  return this;
};

Writable.fromWeb = function fromWeb(webWritable, options) {
  if (!webWritable || typeof webWritable.getWriter !== 'function') {
    throw new TypeError('Writable.fromWeb() expects a WHATWG WritableStream.');
  }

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

  writable._write = function writeToWeb(chunk, encoding, callback) {
    Promise.resolve().then(() => writer.write(chunk)).then(() => callback(), callback);
  };

  writable._final = function closeWebWriter(callback) {
    Promise.resolve().then(() => writer.close()).then(() => {
      try {
        releaseWriter();
        callback();
      } catch (error) {
        callback(error);
      }
    }, error => {
      try {
        releaseWriter();
      } catch (releaseError) {
        error = error || releaseError;
      }
      callback(error);
    });
  };

  writable._destroy = function destroyWebWritable(error, callback) {
    const finish = destroyError => {
      const finalError = destroyError || error;
      try {
        originalDestroy.call(this, finalError, callback);
      } catch (innerError) {
        callback(innerError);
      }
    };

    if (writerClosed) {
      finish(error);
      return;
    }

    Promise.resolve().then(() => writer.abort(error)).then(() => {
      try {
        releaseWriter();
        finish(error);
      } catch (releaseError) {
        finish(error || releaseError);
      }
    }, abortError => {
      try {
        releaseWriter();
      } catch (releaseError) {
        abortError = abortError || releaseError;
      }
      finish(error || abortError);
    });
  };

  if (options.signal) addAbortSignal(options.signal, writable);
  return writable;
};

Writable.toWeb = function toWeb(writable) {
  if (typeof globalThis.WritableStream !== 'function') {
    throw new Error('WritableStream is unavailable in this browser.');
  }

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

    abort(reason) {
      return new Promise(resolve => writable.destroy(reason, resolve));
    }
  });
};

if (typeof Symbol.asyncDispose === 'symbol') {
  Writable.prototype[Symbol.asyncDispose] = async function asyncDispose() {
    if (this.destroyed || this.writableFinished) return;

    await new Promise((resolve, reject) => {
      const onError = error => {
        this.removeListener('finish', onFinish);
        reject(error);
      };
      const onFinish = () => {
        this.removeListener('error', onError);
        resolve();
      };

      this.once('error', onError);
      this.once('finish', onFinish);
      this.end();
    });
  };
}

Object.defineProperties(Writable.prototype, {
  writableLength: {
    configurable: true,
    get: function() { return getWritableState(this).length; }
  },
  writableHighWaterMark: {
    configurable: true,
    get: function() { return getWritableState(this).highWaterMark; }
  },
  writableCorked: {
    configurable: true,
    get: function() { return getWritableState(this).corked; }
  }
});

Writable.Writable = Writable;
Writable.Stream = Stream;

module.exports = Writable;

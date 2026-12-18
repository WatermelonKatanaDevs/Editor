'use strict';

module.exports = (function() {
        const module = { exports: {} };
        const EventEmitter = require('events');
        const runtimeBridge = require('editor:runtime-bridge');

        function bindPromiseHandler(callback, domain = runtimeBridge.domainContext.active) {
          if (!domain) return callback;

          if (typeof runtimeBridge.domainContext.bindPromiseHandler === 'function') {
            return runtimeBridge.domainContext.bindPromiseHandler(domain, callback);
          }

          return function(...args) {
            return runtimeBridge.domainContext.runInScope(domain, callback, this, args);
          };
        }

        function Stream() {
          EventEmitter.call(this);
        }
        Object.setPrototypeOf(Stream.prototype, EventEmitter.prototype);

        Stream.prototype.pipe = function(dest, options) {
          const source = this;
          source.on('data', chunk => {
            dest.write(chunk);
          });
          source.on('end', () => {
            if (!options || options.end !== false) {
              dest.end();
            }
          });
          source.on('error', err => {
            if (typeof dest.destroy === 'function') dest.destroy(err);
          });
          return dest;
        };

        function Readable(options) {
          Stream.call(this);
          options = options || {};
          this._readableOptions = options;
          this.readable = options.readable !== false;
          this.readableEnded = false;
          this.destroyed = false;
          this.readableFlowing = null;
          this._readableState = {
            endEmitted: false,
            ended: false,
            destroyed: false,
            flowing: null,
            objectMode: !!(options.objectMode || options.readableObjectMode),
            encoding: null
          };
          if (typeof options.read === 'function') this._read = options.read;
          if (typeof options.destroy === 'function') this._destroy = options.destroy;
          if (options.encoding) this.setEncoding(options.encoding);
        }
        Object.setPrototypeOf(Readable.prototype, Stream.prototype);

        // Adapt a WHATWG ReadableStream into the Node-style Readable interface.
        // Keep the reader locked for the lifetime of the adapter and release it
        // when the source finishes, errors, or the Node stream is destroyed.
        Readable.fromWeb = function(webStream, options) {
          if (!webStream || typeof webStream.getReader !== 'function') {
            throw new TypeError('Readable.fromWeb() expects a WHATWG ReadableStream');
          }

          const reader = webStream.getReader();
          const readable = new Readable(options);
          let reading = false;
          let finished = false;

          const releaseReader = function() {
            if (finished) return;
            finished = true;
            try { reader.releaseLock(); } catch (_) {}
          };

          const pump = async function() {
            if (reading || finished || readable.destroyed) return;
            reading = true;
            try {
              while (!finished && !readable.destroyed) {
                const result = await reader.read();
                if (result.done) {
                  releaseReader();
                  readable.push(null);
                  break;
                }
                if (!readable.push(result.value)) break;
              }
            } catch (error) {
              releaseReader();
              readable.destroy(error);
            } finally {
              reading = false;
            }
          };

          readable._read = function() { pump(); };
          readable.on('end', releaseReader);
          const originalDestroy = readable.destroy;
          readable.destroy = function(error, callback) {
            if (!finished) {
              finished = true;
              try {
                const cancelResult = reader.cancel(error);
                if (cancelResult && typeof cancelResult.catch === 'function') {
                  cancelResult.catch(function(){});
                }
              } catch (_) {}
              try { reader.releaseLock(); } catch (_) {}
            }
            return originalDestroy.call(this, error, callback);
          };

          // Start reading asynchronously so callers can attach data/end handlers.
          Promise.resolve().then(pump);
          return readable;
        };

        Readable.prototype.push = function(chunk) {
          if (chunk === null) {
            if (this._readableState.endEmitted) return false;
            this._readableState.ended = true;
            this.readableEnded = true;
            this._readableState.endEmitted = true;
            this.emit('end');
            return false;
          }
          if (this.destroyed) return false;
          if (typeof this._encoding === 'string' && typeof chunk === 'string') {
            // Keep the original chunk type; setEncoding is primarily a compatibility hint here.
          }
          this.emit('data', chunk);
          return true;
        };

        Readable.prototype.destroy = function(err, cb) {
          if (this.destroyed) {
            if (typeof cb === 'function') cb(err);
            return this;
          }
          this.destroyed = true;
          this._readableState.destroyed = true;
          this._readableState.ended = true;
          if (err) {
            this._readableState.errorEmitted = true;
            this.emit('error', err);
          }
          this.emit('close');
          if (typeof cb === 'function') cb(err);
          return this;
        };

        Readable.prototype.resume = function() {
          this.readableFlowing = true;
          this._readableState.flowing = true;
          return this;
        };
        Readable.prototype.pause = function() {
          this.readableFlowing = false;
          this._readableState.flowing = false;
          return this;
        };
        Readable.prototype.isPaused = function() { return this.readableFlowing === false; };
        Readable.prototype.read = function(size) { return null; };
        Readable.prototype.setEncoding = function(encoding) {
          this._encoding = encoding;
          this._readableState.encoding = encoding;
          return this;
        };
        Readable.prototype.unpipe = function() { return this; };

        function Writable(options) {
          Stream.call(this);
          options = options || {};
          this._writableOptions = options;
          this.writable = options.writable !== false;
          this.writableEnded = false;
          this.writableFinished = false;
          this.destroyed = false;
          this.writableNeedDrain = false;
          this._writableState = {
            errorEmitted: false,
            ended: false,
            finished: false,
            destroyed: false,
            writing: false,
            corked: 0,
            length: 0,
            needDrain: false,
            decodeStrings: true,
            defaultEncoding: 'utf8',
            writing: false,
            buffered: [],
            bufferedIndex: 0,
            pendingcb: 0,
            sync: false,
            objectMode: !!(options.objectMode || options.writableObjectMode),
            decodeStrings: options.decodeStrings !== false,
            defaultEncoding: options.defaultEncoding || 'utf8'
          };
          if (typeof options.write === 'function') this._write = options.write;
          if (typeof options.final === 'function') this._final = options.final;
          if (typeof options.destroy === 'function') this._destroy = options.destroy;
        }
        Object.setPrototypeOf(Writable.prototype, Stream.prototype);

        Writable.prototype._write = function(chunk, encoding, cb) {
          if (cb) cb();
        };

        Writable.prototype.write = function(data, encoding, cb) {
          if (typeof encoding === 'function') { cb = encoding; encoding = null; }
          if (this.writableEnded || this.destroyed || this.writable === false) {
            const err = new Error('write after end');
            if (typeof cb === 'function') cb(err);
            else this.emit('error', err);
            return false;
          }

          const done = typeof cb === 'function' ? cb : function(){};
          this._writableState.writing = true;
          try {
            // Node's Writable.write delegates to _write(). The old polyfill skipped it,
            // which broke libraries (notably ws) that install their behavior there.
            this._write(data, encoding || 'utf8', (err) => {
              this._writableState.writing = false;
              if (err) {
                this._writableState.errorEmitted = true;
                this.emit('error', err);
              }
              done(err);
            });
          } catch (err) {
            this._writableState.writing = false;
            this._writableState.errorEmitted = true;
            this.emit('error', err);
            done(err);
            return false;
          }
          return true;
        };

        Writable.prototype.end = function(data, encoding, cb) {
          if (typeof data === 'function') { cb = data; data = null; encoding = null; }
          else if (typeof encoding === 'function') { cb = encoding; encoding = null; }

          if (this.writableEnded || this.destroyed) {
            if (typeof cb === 'function') cb();
            return this;
          }

          if (data !== undefined && data !== null) this.write(data, encoding);
          this.writableEnded = true;
          this._writableState.ended = true;
          this.writableFinished = true;
          this._writableState.finished = true;
          this.finished = true;
          this.emit('finish');
          this.emit('close');
          if (typeof cb === 'function') cb();
          return this;
        };

        Writable.prototype.destroy = function(err, cb) {
          if (this.destroyed) {
            if (typeof cb === 'function') cb(err);
            return this;
          }
          this.destroyed = true;
          this.writable = false;
          this._writableState.destroyed = true;
          if (err) {
            this._writableState.errorEmitted = true;
            this.emit('error', err);
          }
          this.emit('close');
          if (typeof cb === 'function') cb(err);
          return this;
        };
        Writable.prototype.cork = function() { this._writableState.corked++; };
        Writable.prototype.uncork = function() { if (this._writableState.corked) this._writableState.corked--; };

        function Duplex(options) {
          options = options || {};
          // Initialize the two stream states without calling Stream/EventEmitter twice.
          Readable.call(this, options);
          this._writableOptions = options;
          this.writable = options.writable !== false;
          this.writableEnded = false;
          this.writableFinished = false;
          this.writableNeedDrain = false;
          this._writableState = {
            errorEmitted: false, ended: false, finished: false, destroyed: false,
            writing: false, corked: 0, length: 0, needDrain: false,
            decodeStrings: true, defaultEncoding: 'utf8', buffered: [],
            bufferedIndex: 0, pendingcb: 0, sync: false,
            objectMode: !!(options.objectMode || options.writableObjectMode),
            decodeStrings: options.decodeStrings !== false,
            defaultEncoding: options.defaultEncoding || 'utf8'
          };
          if (typeof options.write === 'function') this._write = options.write;
          if (typeof options.final === 'function') this._final = options.final;
          if (typeof options.destroy === 'function') this._destroy = options.destroy;
          this.allowHalfOpen = options.allowHalfOpen !== false;
          this.destroyed = false;
          this.readable = options.readable !== false;
        }
        Object.setPrototypeOf(Duplex.prototype, Readable.prototype);
        // Copy only Writable methods that are not already supplied by Readable/EventEmitter.
        ['write','end','_write','cork','uncork'].forEach(key => {
          Duplex.prototype[key] = Writable.prototype[key];
        });
        Duplex.prototype.destroy = function(err, cb) {
          if (this.destroyed) {
            if (typeof cb === 'function') cb(err);
            return this;
          }
          this.destroyed = true;
          this.readable = false;
          this.writable = false;
          this.readableEnded = true;
          this.writableEnded = true;
          this._readableState.destroyed = true;
          this._writableState.destroyed = true;
          if (err) {
            this.emit('error', err);
          }
          this.emit('close');
          if (typeof cb === 'function') cb(err);
          return this;
        };

        function Transform(options) {
          Duplex.call(this, options);
          if (typeof options?.transform === 'function') this._transform = options.transform;
          if (typeof options?.flush === 'function') this._flush = options.flush;
        }
        Object.setPrototypeOf(Transform.prototype, Duplex.prototype);
        Transform.prototype._transform = function(chunk, encoding, cb) { cb(null, chunk); };

        function PassThrough(options) {
          Transform.call(this, options);
        }
        Object.setPrototypeOf(PassThrough.prototype, Transform.prototype);

        // Node stream pipeline helper utility
        function pipeline(...streams) {
          let callback = streams[streams.length - 1];
          if (typeof callback === 'function') {
            streams.pop();
          } else {
            callback = (err) => { if (err) console.error("Pipeline error:", err); };
          }

          let current = streams[0];
          for (let i = 1; i < streams.length; i++) {
            current = current.pipe(streams[i]);
          }

          let finishedCount = 0;
          const checkDone = (err) => {
            if (err) return callback(err);
            finishedCount++;
            if (finishedCount >= streams.length) {
              callback(null);
            }
          };

          streams.forEach(s => {
            s.on('error', checkDone);
            s.on('finish', () => checkDone());
            s.on('end', () => checkDone());
          });

          return streams[streams.length - 1];
        }

        // Node stream finished helper utility
        function finished(stream, cb) {
          let ended = false;
          const done = (err) => {
            if (ended) return;
            ended = true;
            cb(err || null);
          };
          stream.on('end', () => done());
          stream.on('finish', () => done());
          stream.on('error', (err) => done(err));
          return () => {};
        }

        // Attach all stream classes and utilities
        Stream.Stream = Stream;
        Stream.Readable = Readable;
        Stream.Writable = Writable;
        Stream.Duplex = Duplex;
        Stream.Transform = Transform;
        Stream.PassThrough = PassThrough;
        Stream.pipeline = pipeline;
        Stream.finished = finished;

        module.exports = Stream;
        module.exports.Stream = Stream;
        module.exports.Readable = Readable;
        module.exports.Writable = Writable;
        module.exports.Duplex = Duplex;
        module.exports.Transform = Transform;
        module.exports.PassThrough = PassThrough;
        module.exports.pipeline = pipeline;
        module.exports.finished = finished;

        return module.exports;
      })();


// Runtime bootstraps may have closures that already captured their initial
// stream object. Apply the module's full behavior to that object, then publish
// the same constructors through this module's cache before dependent modules load.
const appliedStreamTargets = new WeakSet();

function applyTo(targetStream, BufferClass = require('buffer').Buffer) {
  if (!targetStream || (typeof targetStream !== 'object' && typeof targetStream !== 'function')) {
    throw new TypeError('A stream compatibility target is required.');
  }
  if (appliedStreamTargets.has(targetStream)) return targetStream;

  // Stream compatibility layer: real readable buffering, writable queuing and backpressure.
    (function enhanceStreams() {
      const stream = targetStream;
      const EventEmitter = require('events');
      const Readable = stream.Readable;
      const Writable = stream.Writable;
      const Duplex = stream.Duplex;
      const Transform = stream.Transform;


      // Honor the standard constructor callbacks passed in Node stream options.
      Readable.prototype._read = Readable.prototype._read || function() {};
      Readable.prototype._destroy = Readable.prototype._destroy || function(error, callback) { callback(error); };
      Writable.prototype._destroy = Writable.prototype._destroy || function(error, callback) { callback(error); };
      Writable.prototype.setDefaultEncoding = function(encoding) {
        if (!BufferClass.isEncoding(encoding)) throw new TypeError('Unknown encoding: ' + encoding);
        getWritableState(this).defaultEncoding = encoding;
        return this;
      };
      Duplex.prototype.setDefaultEncoding = Writable.prototype.setDefaultEncoding;

      function getReadableState(target) {
        const state = target._readableState || (target._readableState = {});
        if (!Array.isArray(state.buffer)) state.buffer = [];
        if (!Number.isFinite(state.length)) state.length = 0;
        if (!Number.isFinite(state.highWaterMark)) state.highWaterMark =
          target._readableOptions?.highWaterMark ?? (state.objectMode ? 16 : 65536);
        if (state.flowing === undefined) state.flowing = target.readableFlowing ?? null;
        if (state.ended === undefined) state.ended = !!target.readableEnded;
        if (state.endEmitted === undefined) state.endEmitted = false;
        if (state.reading === undefined) state.reading = false;
        if (state.destroyed === undefined) state.destroyed = !!target.destroyed;
        return state;
      }

      function chunkLength(target, chunk) {
        const state = getReadableState(target);
        return state.objectMode ? 1 : (typeof chunk === 'string' ? chunk.length : (chunk?.byteLength ?? chunk?.length ?? 1));
      }

      function maybeRead(target) {
        const state = getReadableState(target);
        if (state.ended || state.reading || target.destroyed || typeof target._read !== 'function' ||
            state.length >= state.highWaterMark) return;
        state.reading = true;
        try {
          target._read(Math.max(1, state.highWaterMark - state.length));
        } catch (error) {
          state.reading = false;
          target.destroy(error);
        }
      }

      function emitEndIfReady(target) {
        const state = getReadableState(target);
        if (!state.ended || state.length || state.endEmitted || target.destroyed) return;
        state.endEmitted = true;
        target.readableEnded = true;
        queueMicrotask(() => { if (!target.destroyed) target.emit('end'); });
      }

      function flushReadable(target) {
        const state = getReadableState(target);
        if (state.flowing !== true || target.destroyed) return;
        while (state.flowing === true && state.buffer.length) {
          const chunk = state.buffer.shift();
          state.length = Math.max(0, state.length - chunkLength(target, chunk));
          target.emit('data', chunk);
          if (state.length < state.highWaterMark) maybeRead(target);
        }
        emitEndIfReady(target);
      }

      Readable.prototype.on = function(type, listener) {
        EventEmitter.prototype.on.call(this, type, listener);
        if (type === 'data') this.resume();
        if (type === 'readable') maybeRead(this);
        return this;
      };
      Readable.prototype.addListener = Readable.prototype.on;
      Readable.prototype.push = function(chunk) {
        const state = getReadableState(this);
        if (this.destroyed || state.ended) return false;
        state.reading = false;
        if (chunk === null) {
          state.ended = true;
          this.readable = false;
          if (state.flowing === true) queueMicrotask(() => flushReadable(this));
          else emitEndIfReady(this);
          return false;
        }
        if (state.decoder && typeof chunk !== 'string') chunk = state.decoder.decode(chunk, { stream: true });
        state.buffer.push(chunk);
        state.length += chunkLength(this, chunk);
        if (state.flowing === true) queueMicrotask(() => flushReadable(this));
        return state.length < state.highWaterMark;
      };
      Readable.prototype.unshift = function(chunk) {
        const state = getReadableState(this);
        if (this.destroyed || state.endEmitted) return false;
        if (chunk !== null) {
          state.buffer.unshift(chunk);
          state.length += chunkLength(this, chunk);
        }
        return state.length < state.highWaterMark;
      };
      Readable.prototype.read = function(size) {
        const state = getReadableState(this);
        if (!state.buffer.length) maybeRead(this);
        if (!state.buffer.length) { emitEndIfReady(this); return null; }
        const requested = state.objectMode ? 1 : (size == null ? state.length : Math.max(0, Number(size) || 0));
        if (!requested) return null;
        const chunks = [];
        let consumed = 0;
        while (state.buffer.length && (state.objectMode ? !chunks.length : consumed < requested)) {
          const current = state.buffer[0];
          const length = chunkLength(this, current);
          if (!state.objectMode && !chunks.length && typeof current !== 'string' && current?.subarray && requested < length) {
            chunks.push(current.subarray(0, requested));
            state.buffer[0] = current.subarray(requested);
            state.length -= requested;
            consumed = requested;
            break;
          }
          state.buffer.shift();
          chunks.push(current);
          consumed += length;
          state.length = Math.max(0, state.length - length);
        }
        let result = chunks[0];
        if (!state.objectMode && chunks.length > 1) {
          if (chunks.every(chunk => typeof chunk === 'string')) result = chunks.join('');
          else {
            const typed = chunks.map(chunk => typeof chunk === 'string' ? new TextEncoder().encode(chunk) :
              (chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk)));
            const output = new Uint8Array(typed.reduce((sum, part) => sum + part.byteLength, 0));
            let offset = 0;
            for (const part of typed) { output.set(part, offset); offset += part.byteLength; }
            result = BufferClass.from(output);
          }
        }
        if (state.length < state.highWaterMark) maybeRead(this);
        emitEndIfReady(this);
        return result;
      };
      Readable.prototype.resume = function() {
        const state = getReadableState(this);
        state.flowing = true;
        this.readableFlowing = true;
        queueMicrotask(() => { flushReadable(this); maybeRead(this); });
        return this;
      };
      Readable.prototype.pause = function() {
        getReadableState(this).flowing = false;
        this.readableFlowing = false;
        return this;
      };
      Readable.prototype.isPaused = function() { return getReadableState(this).flowing === false; };
      Readable.prototype.setEncoding = function(encoding) {
        const state = getReadableState(this);
        state.encoding = encoding;
        state.decoder = new TextDecoder(String(encoding || 'utf-8').replace(/^utf8$/i, 'utf-8'));
        return this;
      };
      Readable.prototype.destroy = function(error, callback) {
        const state = getReadableState(this);
        if (this.destroyed) { if (callback) callback(error); return this; }
        this.destroyed = true;
        this.readable = false;
        state.destroyed = true;
        state.buffer.length = 0;
        state.length = 0;
        const complete = destroyError => {
          const finalError = destroyError || error;
          if (finalError && !state.errorEmitted) {
            state.errorEmitted = true;
            this.emit('error', finalError);
          }
          queueMicrotask(() => { this.emit('close'); if (callback) callback(finalError); });
        };
        try {
          if (typeof this._destroy === 'function') this._destroy(error, complete);
          else complete(error);
        } catch (destroyError) { complete(destroyError); }
        return this;
      };
      Readable.prototype.unpipe = function(destination) {
        const state = getReadableState(this);
        if (destination) state.pipes = (state.pipes || []).filter(item => item !== destination);
        else state.pipes = [];
        return this;
      };
      Readable.from = function(iterable, options = {}) {
        if (!iterable || (!iterable[Symbol.iterator] && !iterable[Symbol.asyncIterator])) {
          throw new TypeError('Readable.from() expects an iterable.');
        }
        const result = new Readable(options);
        const iterator = iterable[Symbol.asyncIterator]?.() || iterable[Symbol.iterator]();
        let pulling = false;
        result._read = async function() {
          if (pulling) return;
          pulling = true;
          try {
            const item = await iterator.next();
            if (item.done) result.push(null);
            else result.push(item.value);
          } catch (error) { result.destroy(error); }
          finally { pulling = false; }
        };
        return result;
      };
      Readable.fromWeb = function(webStream, options = {}) {
        if (!webStream || typeof webStream.getReader !== 'function') {
          throw new TypeError('Readable.fromWeb() expects a WHATWG ReadableStream.');
        }
        const reader = webStream.getReader();
        const result = new Readable(options);
        let pulling = false;
        let released = false;
        const release = () => {
          if (released) return;
          released = true;
          reader.releaseLock();
        };
        result._read = async function() {
          if (pulling || released || result.destroyed) return;
          pulling = true;
          try {
            const item = await reader.read();
            if (item.done) { release(); result.push(null); }
            else result.push(item.value);
          } catch (error) { release(); result.destroy(error); }
          finally { pulling = false; }
        };
        const destroy = result.destroy;
        result.destroy = function(error, callback) {
          if (!released) {
            released = true;
            Promise.resolve(reader.cancel(error)).then(
              () => reader.releaseLock(),
              cancelError => { reader.releaseLock(); if (!error) queueMicrotask(() => destroy.call(result, cancelError)); }
            );
          }
          return destroy.call(this, error, callback);
        };
        result._read();
        return result;
      };

      function getWritableState(target) {
        const state = target._writableState || (target._writableState = {});
        if (!Array.isArray(state.buffered)) state.buffered = [];
        if (!Number.isFinite(state.length)) state.length = 0;
        if (!Number.isFinite(state.highWaterMark)) state.highWaterMark =
          target._writableOptions?.highWaterMark ?? (state.objectMode ? 16 : 65536);
        if (state.writing === undefined) state.writing = false;
        if (state.ending === undefined) state.ending = false;
        if (state.finished === undefined) state.finished = false;
        if (state.destroyed === undefined) state.destroyed = !!target.destroyed;
        return state;
      }

      function finishWritable(target) {
        const state = getWritableState(target);
        if (!state.ending || state.writing || state.buffered.length || state.finished || target.destroyed) return;
        const complete = error => {
          if (error) { target.destroy(error); return; }
          state.finished = true;
          target.writableFinished = true;
          target.finished = true;
          target.emit('prefinish');
          target.emit('finish');
          if (target._writableOptions?.autoDestroy) target.destroy();
        };
        if (typeof target._final === 'function' && !state.finalCalled) {
          state.finalCalled = true;
          try { target._final(complete); } catch (error) { complete(error); }
        } else complete();
      }

      function flushWritable(target) {
        const state = getWritableState(target);
        if (state.writing || state.corked > 0 || target.destroyed) return;
        const item = state.buffered.shift();
        if (!item) { finishWritable(target); return; }
        state.writing = true;
        let callbackCalled = false;
        const completeWrite = error => {
          if (callbackCalled) return;
          callbackCalled = true;
          queueMicrotask(() => {
            state.writing = false;
            state.length = Math.max(0, state.length - item.length);
            if (error) {
              item.callback?.(error);
              if (!state.errorEmitted) { state.errorEmitted = true; target.emit('error', error); }
              target.destroy(error);
              return;
            }
            item.callback?.();
            if (state.needDrain && state.length < state.highWaterMark) {
              state.needDrain = false;
              target.writableNeedDrain = false;
              target.emit('drain');
            }
            flushWritable(target);
          });
        };
        try { target._write(item.chunk, item.encoding, completeWrite); }
        catch (error) { completeWrite(error); }
      }
      Writable.prototype._write = function(chunk, encoding, callback) { callback(); };
      Writable.prototype.write = function(chunk, encoding, callback) {
        if (typeof encoding === 'function') { callback = encoding; encoding = undefined; }
        const state = getWritableState(this);
        if (this.destroyed || this.writableEnded || state.ending || this.writable === false) {
          const error = new Error('write after end');
          error.code = 'ERR_STREAM_WRITE_AFTER_END';
          if (callback) queueMicrotask(() => callback(error));
          else queueMicrotask(() => this.emit('error', error));
          return false;
        }
        if (chunk == null) throw new TypeError('The chunk argument must not be null or undefined.');
        const actualEncoding = encoding || state.defaultEncoding || 'utf8';
        if (typeof chunk === 'string' && state.decodeStrings !== false) chunk = BufferClass.from(chunk, actualEncoding);
        const length = state.objectMode ? 1 : (chunk?.byteLength ?? chunk?.length ?? 1);
        state.buffered.push({ chunk, encoding: actualEncoding, callback, length });
        state.length += length;
        const accepted = state.length < state.highWaterMark;
        if (!accepted) { state.needDrain = true; this.writableNeedDrain = true; }
        flushWritable(this);
        return accepted;
      };
      Writable.prototype.end = function(chunk, encoding, callback) {
        if (typeof chunk === 'function') { callback = chunk; chunk = undefined; encoding = undefined; }
        else if (typeof encoding === 'function') { callback = encoding; encoding = undefined; }
        const state = getWritableState(this);
        if (state.ending || this.destroyed) { if (callback) this.once('finish', callback); return this; }
        if (chunk !== undefined && chunk !== null) this.write(chunk, encoding);
        state.ending = true;
        state.corked = 0;
        this.writableEnded = true;
        if (callback) this.once('finish', callback);
        flushWritable(this);
        return this;
      };
      Writable.prototype.destroy = function(error, callback) {
        const state = getWritableState(this);
        if (this.destroyed) { if (callback) callback(error); return this; }
        this.destroyed = true;
        this.writable = false;
        state.destroyed = true;
        state.buffered.length = 0;
        state.length = 0;
        const complete = destroyError => {
          const finalError = destroyError || error;
          if (finalError && !state.errorEmitted) { state.errorEmitted = true; this.emit('error', finalError); }
          queueMicrotask(() => { this.emit('close'); if (callback) callback(finalError); });
        };
        try {
          if (typeof this._destroy === 'function') this._destroy(error, complete);
          else complete(error);
        } catch (destroyError) { complete(destroyError); }
        return this;
      };
      Writable.prototype.cork = function() { getWritableState(this).corked++; return this; };
      Writable.prototype.uncork = function() {
        const state = getWritableState(this);
        if (state.corked > 0) state.corked--;
        if (!state.corked) flushWritable(this);
        return this;
      };

      for (const method of ['write', 'end', '_write', 'cork', 'uncork']) Duplex.prototype[method] = Writable.prototype[method];
      Duplex.prototype.destroy = function(error, callback) {
        if (this.destroyed) { if (callback) callback(error); return this; }
        this.readable = false;
        this.writable = false;
        Readable.prototype.destroy.call(this, error, callback);
        if (this._writableState) this._writableState.destroyed = true;
        return this;
      };
      Transform.prototype._transform = function(chunk, encoding, callback) { callback(null, chunk); };
      Transform.prototype._write = function(chunk, encoding, callback) {
        try {
          this._transform(chunk, encoding, (error, output) => {
            if (!error && output !== undefined && output !== null) this.push(output);
            callback(error);
          });
        } catch (error) { callback(error); }
      };
      Transform.prototype._final = function(callback) {
        if (typeof this._flush !== 'function') { this.push(null); callback(); return; }
        this._flush((error, output) => {
          if (!error && output !== undefined && output !== null) this.push(output);
          if (!error) this.push(null);
          callback(error);
        });
      };

      stream.Stream.prototype.pipe = function(destination, options = {}) {
        const source = this;
        const onData = chunk => { if (destination.write(chunk) === false) source.pause(); };
        const onDrain = () => source.resume();
        const onEnd = () => { destination.removeListener?.('drain', onDrain); if (options.end !== false) destination.end(); };
        const onError = error => destination.destroy?.(error);
        source.on('data', onData);
        source.once('end', onEnd);
        source.once('error', onError);
        destination.on?.('drain', onDrain);
        destination.once?.('close', () => source.unpipe?.(destination));
        return destination;
      };

      stream.pipeline = function(...input) {
        let callback = null;
        if (typeof input[input.length - 1] === 'function') callback = input.pop();
        let options = {};
        if (input.length && input[input.length - 1] &&
            typeof input[input.length - 1] === 'object' &&
            typeof input[input.length - 1].on !== 'function' &&
            typeof input[input.length - 1].pipe !== 'function') {
          options = input.pop();
        }
        const streams = input;
        if (streams.length < 2 || streams.some(item => !item || typeof item.on !== 'function')) {
          throw new TypeError('pipeline requires at least two streams.');
        }

        const last = streams[streams.length - 1];
        let settled = false;
        let abortHandler = null;
        const removers = [];
        const cleanup = () => {
          for (const remove of removers.splice(0)) remove();
          if (abortHandler && options.signal) options.signal.removeEventListener('abort', abortHandler);
          abortHandler = null;
        };
        const promise = new Promise((resolve, reject) => {
          const destroyAll = error => {
            for (const item of streams) {
              if (typeof item.destroy === 'function' && !item.destroyed) {
                try { item.destroy(error); }
                catch (destroyError) {
                  if (!error) error = destroyError;
                }
              }
            }
          };
          const complete = error => {
            if (settled) return;
            settled = true;
            if (error) {
              destroyAll(error);
              cleanup();
              reject(error);
            } else {
              cleanup();
              resolve(last);
            }
          };
          const onError = error => complete(error);
          const onClose = index => {
            const item = streams[index];
            const needsReadable = index < streams.length - 1;
            const needsWritable = index > 0;
            const prematureReadable = needsReadable && item.readable !== false && !item.readableEnded;
            const prematureWritable = needsWritable && item.writable !== false && !item.writableFinished;
            if (prematureReadable || prematureWritable) {
              const error = new Error('Premature close');
              error.code = 'ERR_STREAM_PREMATURE_CLOSE';
              complete(error);
            }
          };
          streams.forEach((item, index) => {
            item.once('error', onError);
            removers.push(() => item.removeListener('error', onError));
            const closeHandler = () => onClose(index);
            item.once('close', closeHandler);
            removers.push(() => item.removeListener('close', closeHandler));
          });
          const terminalEvent = last.writable ? 'finish' : 'end';
          const onTerminal = () => complete();
          last.once(terminalEvent, onTerminal);
          removers.push(() => last.removeListener(terminalEvent, onTerminal));

          if (options.signal) {
            abortHandler = () => complete(options.signal.reason || new DOMException('The operation was aborted.', 'AbortError'));
            if (options.signal.aborted) {
              abortHandler();
              return;
            }
            options.signal.addEventListener('abort', abortHandler, { once: true });
          }

          for (let index = 0; index < streams.length - 1; index++) {
            streams[index].pipe(streams[index + 1], { end: options.end !== false });
          }
        });

        if (callback) {
          const callbackDomain = runtimeBridge.domainContext.active;
          const onSuccess = bindPromiseHandler(() => callback(null), callbackDomain);
          const onError = bindPromiseHandler(callback, callbackDomain);
          promise.then(onSuccess, onError);
          return last;
        }
        return promise;
      };

      stream.finished = function(target, options, callback) {
        if (typeof options === 'function') {
          callback = options;
          options = {};
        } else if (options == null) options = {};
        if (!target || typeof target.once !== 'function') throw new TypeError('finished expects a stream.');

        let settled = false;
        const removers = [];
        const cleanup = () => {
          for (const remove of removers.splice(0)) remove();
          options.signal?.removeEventListener('abort', onAbort);
        };
        const complete = error => {
          if (settled) return;
          settled = true;
          cleanup();
          callback?.(error || null);
          if (!callback) {
            if (error) rejectPromise(error);
            else resolvePromise();
          }
        };
        const onError = error => complete(error);
        const onEnd = () => {
          if (options.readable === false || target.writable === false || target.writableFinished) complete();
        };
        const onFinish = () => {
          if (options.writable === false || target.readable === false || target.readableEnded) complete();
        };
        const onClose = () => {
          const needsReadable = options.readable !== false && target.readable !== false;
          const needsWritable = options.writable !== false && target.writable !== false;
          if ((needsReadable && !target.readableEnded) || (needsWritable && !target.writableFinished)) {
            const error = new Error('Premature close');
            error.code = 'ERR_STREAM_PREMATURE_CLOSE';
            complete(error);
          } else complete();
        };
        const onAbort = () => complete(options.signal?.reason || new DOMException('The operation was aborted.', 'AbortError'));

        let resolvePromise;
        let rejectPromise;
        const result = callback ? null : new Promise((resolve, reject) => {
          resolvePromise = resolve;
          rejectPromise = reject;
        });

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
      };
      stream.promises = {
        pipeline: (...args) => stream.pipeline(...args),
        finished: (target, options) => stream.finished(target, options)
      };

      Readable.prototype.readable = true;
      Writable.prototype.writable = true;
  })();

  (function addStreamConveniences() {
    const stream = targetStream;
    // Fill out common stream convenience methods and remaining browser-supported zlib formats.
      stream.Readable.from = function(iterable, options = {}) {
        if (!iterable || (!iterable[Symbol.iterator] && !iterable[Symbol.asyncIterator])) {
          throw new TypeError('Readable.from() expects an iterable.');
        }
        const readable = new stream.Readable({ objectMode: true, ...options });
        const iterator = iterable[Symbol.asyncIterator]?.() || iterable[Symbol.iterator]();
        let pulling = false;
        readable._read = async function() {
          if (pulling) return;
          pulling = true;
          try {
            const item = await iterator.next();
            if (item.done) readable.push(null);
            else readable.push(item.value);
          } catch (error) { readable.destroy(error); }
          finally { pulling = false; }
        };
        return readable;
      };
      stream.Readable.prototype.wrap = function(oldStream) {
        this._wrappedStream = oldStream;
        oldStream.on('data', chunk => {
          if (!this.push(chunk)) oldStream.pause?.();
        });
        oldStream.once('end', () => this.push(null));
        oldStream.on('error', error => this.destroy(error));
        oldStream.on('close', () => this.emit('close'));
        oldStream.on('pause', () => this.emit('pause'));
        oldStream.on('resume', () => this.emit('resume'));
        this._read = () => oldStream.resume?.();
        return this;
      };


  })();

  (function refineStreamIteration() {
    const stream = targetStream;
    const Readable = stream.Readable;
    const Writable = stream.Writable;
          Readable.prototype[Symbol.asyncIterator] = function() {
        const source = this;
        const queued = [];
        const waiters = [];
        let ended = false;
        let failure = null;
        const cleanup = () => {
          source.removeListener('data', onData);
          source.removeListener('end', onEnd);
          source.removeListener('error', onError);
        };
        const onData = chunk => {
          if (waiters.length) waiters.shift().resolve({ value: chunk, done: false });
          else queued.push(chunk);
          source.pause();
        };
        const onEnd = () => {
          ended = true;
          while (waiters.length) waiters.shift().resolve({ value: undefined, done: true });
          cleanup();
        };
        const onError = error => {
          failure = error;
          ended = true;
          while (waiters.length) waiters.shift().reject(error);
          cleanup();
        };
        source.on('data', onData);
        source.once('end', onEnd);
        source.once('error', onError);
        return {
          next() {
            if (queued.length) {
              const value = queued.shift();
              source.resume();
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
            cleanup();
            source.pause();
            return Promise.resolve({ value: undefined, done: true });
          },
          [Symbol.asyncIterator]() { return this; }
        };
      };
      Readable.prototype[Symbol.asyncDispose] ||= async function() {
        if (!this.destroyed) this.destroy();
      };
      Writable.prototype[Symbol.asyncDispose] ||= async function() {
        if (this.destroyed || this.writableFinished) return;
        await new Promise((resolve, reject) => {
          this.once('finish', resolve);
          this.once('error', reject);
          this.end();
        });
      };

      stream.addAbortSignal ||= function(signal, target) {
        if (!signal || !target || typeof target.destroy !== 'function') throw new TypeError('addAbortSignal expects an AbortSignal and a stream.');
        const abort = () => target.destroy(signal.reason || new DOMException('The operation was aborted.', 'AbortError'));
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
        target.once('close', () => signal.removeEventListener('abort', abort));
        return target;
      };
      stream.isDestroyed ||= target => !!target?.destroyed;
      stream.isDisturbed ||= target => !!target?.readableDidRead;
      stream.isErrored ||= target => !!target?._readableState?.errorEmitted || !!target?._writableState?.errorEmitted;
      stream.isReadable ||= target => !!target?.readable && !target?.destroyed && !target?.readableEnded;
      stream.isWritable ||= target => !!target?.writable && !target?.destroyed && !target?.writableEnded;
      stream.isFinished ||= target => !!target?.readableEnded || !!target?.writableFinished;

      const consume = async readable => {
        const chunks = [];
        for await (const chunk of readable) chunks.push(BufferClass.from(chunk));
        return BufferClass.concat(chunks);
      };
      
      
  })();

  appliedStreamTargets.add(targetStream);
  Object.assign(module.exports, targetStream);
  return targetStream;
}

module.exports.applyTo = applyTo;


// Finish this stream module before dependent built-ins are evaluated.
applyTo(module.exports, require('buffer').Buffer);
delete module.exports.applyTo;


(function preserveReadablePushSemantics() {
  const stream = module.exports;
  const readablePush = stream.Readable.prototype.push;
  stream.Readable.prototype.push = function(chunk) {
    const state = this._readableState;
    if (chunk === null && state?.decoder) {
      const remainder = state.decoder.decode();
      if (remainder) {
        state.buffer ||= [];
        state.buffer.push(remainder);
        state.length = (state.length || 0) + remainder.length;
      }
    }
    const result = readablePush.call(this, chunk);
    if (chunk !== null && this._readableState?.flowing !== true) {
      queueMicrotask(() => {
        if (!this.destroyed && this._readableState?.length) this.emit('readable');
      });
    }
    return result;
  };
})();

    (function completeWebStreamAdapters() {
      const stream = module.exports;
      const Readable = stream.Readable;
      const Writable = stream.Writable;
      const Duplex = stream.Duplex;

      Readable.fromWeb = function(webReadable, options = {}) {
        if (!webReadable || typeof webReadable.getReader !== 'function') {
          throw new TypeError('Readable.fromWeb() expects a WHATWG ReadableStream.');
        }
        const reader = webReadable.getReader();
        const readable = new Readable(options);
        let reading = false;
        let ended = false;
        let released = false;
        let destroying = false;
        const release = () => {
          if (released) return;
          released = true;
          reader.releaseLock();
        };
        readable._read = async function() {
          if (reading || ended || destroying || readable.destroyed) return;
          reading = true;
          try {
            const result = await reader.read();
            if (destroying || readable.destroyed) return;
            if (result.done) {
              ended = true;
              release();
              readable.push(null);
            } else {
              readable.push(result.value);
            }
          } catch (error) {
            if (!destroying && !readable.destroyed) readable.destroy(error);
          } finally {
            reading = false;
          }
        };
        const originalDestroy = readable.destroy;
        readable.destroy = function(error, callback) {
          if (destroying || readable.destroyed) {
            if (callback) callback(error);
            return this;
          }
          if (ended || released) return originalDestroy.call(this, error, callback);
          destroying = true;
          this.destroyed = true;
          this.readable = false;
          if (this._readableState) {
            this._readableState.destroyed = true;
            this._readableState.buffer = [];
            this._readableState.length = 0;
          }
          let destroyError = error || null;
          let cancelResult;
          try { cancelResult = reader.cancel(error); }
          catch (cancelError) { destroyError ||= cancelError; }

          const destroyDomain = runtimeBridge.domainContext.active;
          const onCancelError = bindPromiseHandler(cancelError => {
            destroyError ||= cancelError;
          }, destroyDomain);
          const onRelease = bindPromiseHandler(() => {
            try { release(); }
            catch (releaseError) { destroyError ||= releaseError; }
          }, destroyDomain);
          const onComplete = bindPromiseHandler(() => {
            if (destroyError) {
              if (this._readableState) this._readableState.errorEmitted = true;
              this.emit('error', destroyError);
            }
            this.emit('close');
            callback?.(destroyError || undefined);
          }, destroyDomain);

          Promise.resolve(cancelResult)
            .catch(onCancelError)
            .then(onRelease)
            .then(onComplete);
          return this;
        };
        if (options.signal) {
          const abort = () => readable.destroy(options.signal.reason || new DOMException('Aborted', 'AbortError'));
          if (options.signal.aborted) abort();
          else options.signal.addEventListener('abort', abort, { once: true });
          readable.once('close', () => options.signal.removeEventListener('abort', abort));
        }
        readable._read();
        return readable;
      };

      Writable.fromWeb = function(webWritable, options = {}) {
        if (!webWritable || typeof webWritable.getWriter !== 'function') {
          throw new TypeError('Writable.fromWeb() expects a WHATWG WritableStream.');
        }
        const writer = webWritable.getWriter();
        const writable = new Writable(options);
        let closed = false;
        const releaseWriter = () => {
          if (closed) return;
          closed = true;
          writer.releaseLock();
        };
        writable._write = function(chunk, encoding, callback) {
          const callbackDomain = runtimeBridge.domainContext.active;
          const write = bindPromiseHandler(() => writer.write(chunk), callbackDomain);
          const onSuccess = bindPromiseHandler(() => callback(), callbackDomain);
          const onError = bindPromiseHandler(error => callback(error), callbackDomain);
          Promise.resolve().then(write).then(onSuccess, onError);
        };
        writable._final = function(callback) {
          const callbackDomain = runtimeBridge.domainContext.active;
          const closeWriter = bindPromiseHandler(() => writer.close(), callbackDomain);
          const onSuccess = bindPromiseHandler(() => {
            releaseWriter();
            callback();
          }, callbackDomain);
          const onError = bindPromiseHandler(error => {
            try { releaseWriter(); } catch (_) {}
            callback(error);
          }, callbackDomain);
          Promise.resolve().then(closeWriter).then(onSuccess, onError);
        };
        const originalDestroy = writable.destroy;
        writable.destroy = function(error, callback) {
          if (closed) return originalDestroy.call(this, error, callback);
          closed = true;

          const destroyDomain = runtimeBridge.domainContext.active;
          const abortWriter = bindPromiseHandler(() => writer.abort(error), destroyDomain);
          const onAbortError = bindPromiseHandler(abortError => {
            if (!error) error = abortError;
          }, destroyDomain);
          const releaseWriterLock = bindPromiseHandler(() => {
            try { writer.releaseLock(); }
            catch (releaseError) { if (!error) error = releaseError; }
          }, destroyDomain);
          const finishDestroy = bindPromiseHandler(
            () => originalDestroy.call(this, error, callback),
            destroyDomain
          );

          Promise.resolve()
            .then(abortWriter)
            .catch(onAbortError)
            .then(releaseWriterLock)
            .then(finishDestroy);
          return this;
        };
        if (options.signal) {
          const abort = () => writable.destroy(options.signal.reason || new DOMException('Aborted', 'AbortError'));
          if (options.signal.aborted) abort();
          else options.signal.addEventListener('abort', abort, { once: true });
          writable.once('close', () => options.signal.removeEventListener('abort', abort));
        }
        return writable;
      };

      Duplex.fromWeb = function(webPair, options = {}) {
        if (!webPair || !webPair.readable || !webPair.writable) {
          throw new TypeError('Duplex.fromWeb() expects an object containing readable and writable streams.');
        }
        const readable = Readable.fromWeb(webPair.readable, options);
        const writable = Writable.fromWeb(webPair.writable, options);
        const duplex = new Duplex(options);
        readable.on('data', chunk => duplex.push(chunk));
        readable.once('end', () => duplex.push(null));
        readable.once('error', error => duplex.destroy(error));
        duplex._write = (chunk, encoding, callback) => writable.write(chunk, encoding, callback);
        duplex._final = callback => writable.end(callback);
        const originalDestroy = duplex.destroy;
        duplex.destroy = function(error, callback) {
          readable.destroy(error);
          writable.destroy(error);
          return originalDestroy.call(this, error, callback);
        };
        return duplex;
      };

      Readable.toWeb = function(readable) {
        if (typeof globalThis.ReadableStream !== 'function') throw new Error('ReadableStream is unavailable in this browser.');
        return new globalThis.ReadableStream({
          start(controller) {
            readable.on('data', chunk => {
              controller.enqueue(chunk);
              if (controller.desiredSize !== null && controller.desiredSize <= 0) readable.pause();
            });
            readable.once('end', () => controller.close());
            readable.once('error', error => controller.error(error));
          },
          pull() { readable.resume(); },
          cancel(reason) { readable.destroy(reason); }
        });
      };
      Writable.toWeb = function(writable) {
        if (typeof globalThis.WritableStream !== 'function') throw new Error('WritableStream is unavailable in this browser.');
        return new globalThis.WritableStream({
          write(chunk) {
            return new Promise((resolve, reject) => {
              writable.write(chunk, error => error ? reject(error) : resolve());
            });
          },
          close() {
            return new Promise((resolve, reject) => {
              writable.end(error => error ? reject(error) : resolve());
            });
          },
          abort(reason) { writable.destroy(reason); }
        });
      };
      Duplex.toWeb = function(duplex) {
        return {
          readable: Readable.toWeb(duplex),
          writable: Writable.toWeb(duplex)
        };
      };

      
    })();

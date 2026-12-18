'use strict';

module.exports = (function() {
        const module = { exports: {} };
        const EventEmitter = require('events');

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

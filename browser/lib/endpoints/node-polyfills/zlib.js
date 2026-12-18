'use strict';

const stream = require('stream');
module.exports = (function() {
        const module = { exports: {} };
        const exports = module.exports;
        const Stream = stream;

        // Base Zlib class inheriting from stream.Transform (or fallback to stream.Stream)
        function ZlibBase() {
          const BaseStream = (Stream && Stream.Transform) ? Stream.Transform : Stream.Stream;
          if (BaseStream) {
            BaseStream.call(this);
          }
        }
        
        const BaseStreamProto = (Stream && Stream.Transform) ? Stream.Transform.prototype : (Stream ? Stream.Stream.prototype : null);
        if (BaseStreamProto) {
          Object.setPrototypeOf(ZlibBase.prototype, BaseStreamProto);
        }

        // Pass-through mock implementation for streams in case something tries to pipe to them
        ZlibBase.prototype._transform = function(chunk, encoding, callback) {
          if (typeof this.push === 'function') this.push(chunk);
          if (callback) callback();
        };
        ZlibBase.prototype.write = function(chunk, encoding, callback) {
          if (typeof this.push === 'function') this.push(chunk);
          if (callback) callback();
          return true;
        };
        ZlibBase.prototype.end = function(chunk, encoding, callback) {
          if (chunk) this.write(chunk, encoding);
          if (typeof this.emit === 'function') this.emit('end');
          if (callback) callback();
        };

        // Standard zlib stream classes used by Node
        const classNames = [
          'Gzip', 'Gunzip', 'Deflate', 'Inflate', 'DeflateRaw', 'InflateRaw', 'Unzip'
        ];

        classNames.forEach(name => {
          const Ctor = function(options) {
            ZlibBase.call(this);
          };
          Object.setPrototypeOf(Ctor.prototype, ZlibBase.prototype);
          
          // Export the class
          exports[name] = Ctor;
          
          // Export the factory method
          exports['create' + name] = function(options) {
            return new Ctor(options);
          };
        });

        // Common constants referenced by Express middlewares (like 'compression')
        exports.constants = {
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

        // Mock static methods
        exports.gzip = exports.gzipSync = function(buffer, options, callback) {
          const cb = typeof options === 'function' ? options : callback;
          if (cb) cb(null, buffer);
          return buffer;
        };
        exports.gunzip = exports.gunzipSync = exports.gzipSync;
        exports.deflate = exports.deflateSync = exports.gzipSync;
        exports.inflate = exports.inflateSync = exports.gzipSync;

        return module.exports;
      })();

// Preserve the runtime's bootstrap zlib object while replacing its pass-through
// methods with browser-backed compression and explicit unsupported operations.
function applyTo(targetZlib) {
  if (!targetZlib || typeof targetZlib !== 'object') {
    throw new TypeError('A runtime zlib object is required.');
  }
  const BufferClass = require('buffer').Buffer;

  (function addBufferCompressionMethods() {
    const zlib = targetZlib;
      if (zlib) {
        async function transformCompression(input, format, mode) {
          const Constructor = mode === 'compress' ? globalThis.CompressionStream : globalThis.DecompressionStream;
          if (typeof Constructor !== 'function') throw new Error('Browser compression streams are unavailable.');
          const transformer = new Constructor(format);
          const writer = transformer.writable.getWriter();
          await writer.write(BufferClass.from(input));
          await writer.close();
          return BufferClass.from(await new Response(transformer.readable).arrayBuffer());
        }
        for (const [name, format, mode] of [
          ['gzip','gzip','compress'], ['gunzip','gzip','decompress'],
          ['deflate','deflate','compress'], ['inflate','deflate','decompress']
        ]) {
          zlib[name] = function(input, options, callback) {
            if (typeof options === 'function') { callback = options; options = {}; }
            const promise = transformCompression(input, format, mode);
            if (callback) { promise.then(value => callback(null, value), error => callback(error)); return; }
            return promise;
          };
          zlib[name + 'Sync'] = function() {
            const error = new Error(name + 'Sync() is unavailable in this browser runtime; use the asynchronous API.');
            error.code = 'ERR_ZLIB_SYNC_UNAVAILABLE';
            throw error;
          };
        }
        for (const name of ['Gzip','Gunzip','Deflate','Inflate','DeflateRaw','InflateRaw','Unzip']) {
          const Constructor = function() {
            const error = new Error(name + ' stream compression is not implemented in this runtime.');
            error.code = 'ERR_ZLIB_STREAM_UNAVAILABLE';
            throw error;
          };
          zlib[name] = Constructor;
          zlib['create' + name] = () => new Constructor();
        }
      }


  })();

  (function addRawCompressionMethods() {
    const zlib = targetZlib;
      if (zlib && typeof globalThis.CompressionStream === 'function' &&
          typeof globalThis.DecompressionStream === 'function') {
        async function runZlibTransform(input, format, compress) {
          const Constructor = compress ? globalThis.CompressionStream : globalThis.DecompressionStream;
          const transform = new Constructor(format);
          const writer = transform.writable.getWriter();
          await writer.write(BufferClass.from(input));
          await writer.close();
          return BufferClass.from(await new Response(transform.readable).arrayBuffer());
        }
        for (const [name, format, compress] of [
          ['deflateRaw','deflate-raw',true], ['inflateRaw','deflate-raw',false]
        ]) {
          zlib[name] = function(input, options, callback) {
            if (typeof options === 'function') { callback = options; options = {}; }
            const promise = runZlibTransform(input, format, compress);
            if (callback) { promise.then(value => callback(null, value), error => callback(error)); return; }
            return promise;
          };
          zlib[name + 'Sync'] = function() {
            const error = new Error(name + 'Sync() is unavailable in the browser runtime.');
            error.code = 'ERR_ZLIB_SYNC_UNAVAILABLE';
            throw error;
          };
        }
        zlib.unzip = function(input, options, callback) {
          if (typeof options === 'function') { callback = options; options = {}; }
          const bytes = BufferClass.from(input);
          const format = bytes[0] === 0x1f && bytes[1] === 0x8b ? 'gzip' : 'deflate';
          const promise = runZlibTransform(bytes, format, false);
          if (callback) { promise.then(value => callback(null, value), error => callback(error)); return; }
          return promise;
        };
        zlib.unzipSync = function() {
          const error = new Error('unzipSync() is unavailable in the browser runtime.');
          error.code = 'ERR_ZLIB_SYNC_UNAVAILABLE';
          throw error;
        };
      }


    
  })();

  (function addPromiseMethods() {
    const zlib = targetZlib;
      if (zlib && typeof zlib.gzip === 'function') {
        zlib.promises = {
          gzip: input => zlib.gzip(input),
          gunzip: input => zlib.gunzip(input),
          deflate: input => zlib.deflate(input),
          inflate: input => zlib.inflate(input)
        };
      }
  })();

  // Replace pass-through zlib stream stubs with browser compression streams.
    (function implementZlibTransforms() {
      const zlib = targetZlib;
      const stream = require('stream');
      const Readable = stream.Readable;
      const Duplex = stream.Duplex;

      function createTransform(format, operation, options = {}) {
        const Constructor = operation === 'compress'
          ? globalThis.CompressionStream
          : globalThis.DecompressionStream;
        if (typeof Constructor !== 'function') {
          const error = new Error('The browser does not provide CompressionStream or DecompressionStream.');
          error.code = 'ERR_ZLIB_UNAVAILABLE';
          throw error;
        }

        let transformer;
        try {
          transformer = new Constructor(format);
        } catch (cause) {
          const error = new Error('The browser does not support zlib format "' + format + '".', { cause });
          error.code = 'ERR_ZLIB_FORMAT_UNAVAILABLE';
          throw error;
        }

        const output = new Duplex(options);
        const readable = Readable.fromWeb(transformer.readable, options);
        const writer = transformer.writable.getWriter();
        let writerClosed = false;
        let bytesWritten = 0;
        let bytesRead = 0;

        output.bytesWritten = 0;
        output.bytesRead = 0;
        output._write = function(chunk, encoding, callback) {
          const bytes = chunk?.byteLength ?? chunk?.length ?? 0;
          Promise.resolve().then(() => writer.write(chunk)).then(() => {
            bytesWritten += bytes;
            output.bytesWritten = bytesWritten;
            callback();
          }, callback);
        };
        output._final = function(callback) {
          if (writerClosed) { callback(); return; }
          writerClosed = true;
          Promise.resolve().then(() => writer.close()).then(() => {
            try { writer.releaseLock(); } catch (error) { callback(error); return; }
            callback();
          }, error => {
            try { writer.releaseLock(); } catch (_) {}
            callback(error);
          });
        };
        readable.on('data', chunk => {
          bytesRead += chunk?.byteLength ?? chunk?.length ?? 0;
          output.bytesRead = bytesRead;
          output.push(chunk);
        });
        readable.once('end', () => output.push(null));
        readable.once('error', error => output.destroy(error));

        const destroy = output.destroy;
        output.destroy = function(error, callback) {
          if (!writerClosed) {
            writerClosed = true;
            Promise.resolve().then(() => writer.abort(error)).then(
              () => writer.releaseLock(),
              abortError => {
                try { writer.releaseLock(); } catch (_) {}
                if (!error) error = abortError;
              }
            ).then(() => destroy.call(output, error, callback));
            readable.destroy(error);
            return output;
          }
          readable.destroy(error);
          return destroy.call(this, error, callback);
        };
        return output;
      }

      const definitions = {
        Gzip: ['gzip', 'compress'],
        Gunzip: ['gzip', 'decompress'],
        Deflate: ['deflate', 'compress'],
        Inflate: ['deflate', 'decompress'],
        DeflateRaw: ['deflate-raw', 'compress'],
        InflateRaw: ['deflate-raw', 'decompress'],
        Unzip: ['gzip', 'decompress']
      };
      for (const [name, [format, operation]] of Object.entries(definitions)) {
        const Constructor = class extends Duplex {
          constructor(options = {}) {
            const output = createTransform(format, operation, options);
            Object.setPrototypeOf(output, new.target.prototype);
            return output;
          }
        };
        Object.defineProperty(Constructor, 'name', { value: name });
        zlib[name] = Constructor;
        zlib['create' + name] = options => new Constructor(options);
      }
      zlib.createUnzip = options => new zlib.Unzip(options);
      zlib.createBrotliCompress = function() {
        const error = new Error('Brotli compression is not available through the browser Compression Streams API.');
        error.code = 'ERR_ZLIB_BROTLI_UNAVAILABLE';
        throw error;
      };
      zlib.createBrotliDecompress = zlib.createBrotliCompress;
      zlib.brotliCompress = zlib.brotliDecompress = zlib.brotliCompressSync = zlib.brotliDecompressSync = function(input, options, callback) {
        const error = new Error('Brotli compression is not available through the browser Compression Streams API.');
        error.code = 'ERR_ZLIB_BROTLI_UNAVAILABLE';
        if (typeof options === 'function') { callback = options; }
        if (callback) { queueMicrotask(() => callback(error)); return; }
        throw error;
      };
      zlib.BrotliCompress = zlib.BrotliDecompress = function() {
        const error = new Error('Brotli streams are not available through the browser Compression Streams API.');
        error.code = 'ERR_ZLIB_BROTLI_UNAVAILABLE';
        throw error;
      };
      zlib.constants ||= {};
    })();


    

  Object.assign(module.exports, targetZlib);
  return targetZlib;
}

module.exports.applyTo = applyTo;


// Apply zlib compatibility to this module's own exports.
applyTo(module.exports);
delete module.exports.applyTo;

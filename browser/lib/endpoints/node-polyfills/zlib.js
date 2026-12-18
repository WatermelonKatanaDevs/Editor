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

'use strict';

const {
  defer,
  initializeWritableState,
  getWritableState,
  destroyStream,
  Stream
} = require('./_stream_shared');
const Readable = require('./_stream_readable');
const Writable = require('./_stream_writable');

function Duplex(options) {
  options = options || {};
  Readable.call(this, options);
  initializeWritableState(this, options);
  this.destroyed = false;

  if (typeof options.write === 'function') this._write = options.write;
  if (typeof options.final === 'function') this._final = options.final;

  this._destroy = typeof options.destroy === 'function'
    ? options.destroy
    : function(error, callback) { callback(error); };

  this.allowHalfOpen = options.allowHalfOpen !== false;

  if (!this.allowHalfOpen) {
    this.once('end', () => {
      if (!this.writableEnded) defer(() => this.end());
    });
  }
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

Object.defineProperties(Duplex.prototype, {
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

Duplex.fromWeb = function fromWeb(webPair, options) {
  if (!webPair || !webPair.readable || !webPair.writable) {
    throw new TypeError('Duplex.fromWeb() expects an object containing readable and writable streams.');
  }

  options = options || {};
  const readable = Readable.fromWeb(webPair.readable, options);
  const writable = Writable.fromWeb(webPair.writable, options);
  const duplex = new Duplex(options);
  const originalDestroy = duplex._destroy;

  readable.on('data', chunk => {
    if (!duplex.push(chunk)) readable.pause();
  });
  readable.once('end', () => duplex.push(null));
  readable.once('error', error => duplex.destroy(error));
  writable.once('error', error => duplex.destroy(error));

  duplex._read = () => readable.resume();
  duplex._write = (chunk, encoding, callback) => writable.write(chunk, encoding, callback);
  duplex._final = callback => writable.end(callback);

  duplex._destroy = function destroyWebDuplex(error, callback) {
    let pending = 2;
    let finalError = error;

    const complete = destroyError => {
      finalError = finalError || destroyError;
      if (--pending > 0) return;

      try {
        originalDestroy.call(this, finalError, callback);
      } catch (innerError) {
        callback(innerError);
      }
    };

    readable.destroy(error, complete);
    writable.destroy(error, complete);
  };

  return duplex;
};

Duplex.toWeb = function toWeb(duplex) {
  return {
    readable: Readable.toWeb(duplex),
    writable: Writable.toWeb(duplex)
  };
};

Duplex.Duplex = Duplex;
Duplex.Stream = Stream;
Duplex.Readable = Readable;
Duplex.Writable = Writable;

module.exports = Duplex;

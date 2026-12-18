'use strict';

const Duplex = require('./_stream_duplex');
const { getReadableState } = require('./_stream_shared');

function Transform(options) {
  options = options || {};
  Duplex.call(this, options);

  if (typeof options.transform === 'function') this._transform = options.transform;
  if (typeof options.flush === 'function') this._flush = options.flush;

  this._transformCallback = null;
}
Object.setPrototypeOf(Transform.prototype, Duplex.prototype);

Transform.prototype._transform = function _transform(chunk, encoding, callback) {
  callback(null, chunk);
};

Transform.prototype._read = function _read() {
  const state = getReadableState(this);
  state.reading = false;

  if (this._transformCallback && !this.destroyed &&
      (state.length < state.highWaterMark || state.highWaterMark === 0)) {
    const callback = this._transformCallback;
    this._transformCallback = null;
    callback();
  }
};

Transform.prototype._write = function _write(chunk, encoding, callback) {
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
    if (result && typeof result.then === 'function') {
      result.then(output => complete(null, output), complete);
    }
  } catch (error) {
    complete(error);
  }
};

Transform.prototype._final = function _final(callback) {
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
    if (result && typeof result.then === 'function') {
      result.then(output => complete(null, output), complete);
    }
  } catch (error) {
    complete(error);
  }
};

Transform.Transform = Transform;
Transform.Duplex = Duplex;

module.exports = Transform;

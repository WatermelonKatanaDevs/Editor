'use strict';

function wrapLegacyStream(oldStream) {
  if (!oldStream || typeof oldStream.on !== 'function') {
    throw new TypeError('Readable.wrap() expects a legacy stream.');
  }

  this._wrappedStream = oldStream;

  const onData = chunk => {
    if (!this.push(chunk)) oldStream.pause?.();
  };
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
}

module.exports = wrapLegacyStream;

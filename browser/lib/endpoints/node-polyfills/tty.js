'use strict';

const Stream = require('stream');
const tty = {};

tty.isatty = function(fd) {
  return false; // Browser standard output stream is not a TTY terminal device.
};

function ReadStream() {
  if (Stream && Stream.Readable) {
    Stream.Readable.call(this);
  }
  this.isRaw = false;
  this.isTTY = false;
}

if (Stream && Stream.Readable) {
  Object.setPrototypeOf(ReadStream.prototype, Stream.Readable.prototype);
}

ReadStream.prototype.setRawMode = function(mode) {
  this.isRaw = !!mode;
  return this;
};

function WriteStream() {
  if (Stream && Stream.Writable) {
    Stream.Writable.call(this);
  }
  this.columns = 80;
  this.rows = 24;
  this.isTTY = false;
}

if (Stream && Stream.Writable) {
  Object.setPrototypeOf(WriteStream.prototype, Stream.Writable.prototype);
}

tty.ReadStream = ReadStream;
tty.WriteStream = WriteStream;

module.exports = tty;

'use strict';

class StringDecoder {
  constructor(encoding = 'utf8') {
    this.decoder = new TextDecoder(encoding, { ignoreBOM: true });
  }

  write(buffer) {
    if (typeof buffer === 'string') return buffer;
    return this.decoder.decode(buffer, { stream: true });
  }

  end(buffer) {
    return (buffer ? this.write(buffer) : '') + this.decoder.decode();
  }
}

module.exports = { StringDecoder };

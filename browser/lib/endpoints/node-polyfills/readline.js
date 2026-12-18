'use strict';

const EventEmitter = require('events');
const processObject = require('process');

class Interface extends EventEmitter {
  constructor(options = {}, output, completer, terminal) {
    super();

    const settings = options && typeof options.on === 'function'
      ? { input: options, output, completer, terminal }
      : (options || {});

    this.input = settings.input ?? processObject.stdin;
    this.output = settings.output ?? processObject.stdout;
    if (!this.input || typeof this.input.on !== 'function') {
      throw new TypeError('The "input" option must be a readable stream.');
    }

    this.completer = settings.completer ?? null;
    this.terminal = settings.terminal ?? !!(this.input.isTTY && this.output?.isTTY);
    this.closed = false;
    this.paused = false;
    this.promptText = '> ';
    this._lineBuffer = '';
    this._questionCallbacks = [];
    this._decoder = typeof TextDecoder === 'function' ? new TextDecoder() : null;

    this._onData = chunk => this._handleData(chunk);
    this._onEnd = () => {
      if (this._decoder) this._lineBuffer += this._decoder.decode();
      if (this._lineBuffer.length) {
        const line = this._lineBuffer;
        this._lineBuffer = '';
        this._emitLine(line);
      }
      this.close();
    };
    this._onInputClose = () => {
      if (!this.closed) this._onEnd();
    };
    this._onError = error => this.emit('error', error);

    this.input.on('data', this._onData);
    this.input.once('end', this._onEnd);
    this.input.once('close', this._onInputClose);
    this.input.on('error', this._onError);
  }

  _handleData(chunk) {
    if (this.closed) return;

    if (typeof chunk === 'string') {
      this._lineBuffer += chunk;
    } else if (this._decoder && (ArrayBuffer.isView(chunk) || chunk instanceof ArrayBuffer)) {
      this._lineBuffer += this._decoder.decode(chunk, { stream: true });
    } else {
      this._lineBuffer += String(chunk);
    }

    const lines = this._lineBuffer.split(/\r?\n/);
    this._lineBuffer = lines.pop();
    for (const line of lines) this._emitLine(line);
  }

  _emitLine(line) {
    this.emit('line', line);
    const callback = this._questionCallbacks.shift();
    if (callback) callback(line);
  }

  setPrompt(prompt) {
    this.promptText = String(prompt);
  }

  getPrompt() {
    return this.promptText;
  }

  prompt() {
    if (!this.closed) this.output?.write?.(this.getPrompt());
  }

  question(query, options, callback) {
    if (typeof options === 'function') {
      callback = options;
    } else if (options != null && typeof options !== 'object') {
      throw new TypeError('The "options" argument must be an object or a callback.');
    }

    this.output?.write?.(String(query));
    if (typeof callback === 'function' && !this.closed) {
      this._questionCallbacks.push(callback);
    }
  }

  write(data) {
    this._handleData(data);
    return this;
  }

  close() {
    if (this.closed) return this;

    this.closed = true;
    this.paused = true;
    this.input.removeListener?.('data', this._onData);
    this.input.removeListener?.('end', this._onEnd);
    this.input.removeListener?.('close', this._onInputClose);
    this.input.removeListener?.('error', this._onError);
    this.input.pause?.();
    this._questionCallbacks.length = 0;
    this.emit('close');
    return this;
  }

  pause() {
    if (this.closed || this.paused) return this;
    this.paused = true;
    this.input.pause?.();
    this.emit('pause');
    return this;
  }

  resume() {
    if (this.closed) return this;
    const wasPaused = this.paused;
    this.paused = false;
    this.input.resume?.();
    if (wasPaused) this.emit('resume');
    return this;
  }

  [Symbol.asyncIterator]() {
    const queue = [];
    const waiters = [];
    let done = this.closed;
    let listening = !done;

    const cleanup = () => {
      if (!listening) return;
      listening = false;
      this.removeListener('line', onLine);
      this.removeListener('close', onClose);
    };
    const onLine = line => {
      if (waiters.length) waiters.shift()({ value: line, done: false });
      else queue.push(line);
    };
    const onClose = () => {
      done = true;
      cleanup();
      while (waiters.length) waiters.shift()({ value: undefined, done: true });
    };

    if (listening) {
      this.on('line', onLine);
      this.once('close', onClose);
    }

    return {
      next() {
        if (queue.length) return Promise.resolve({ value: queue.shift(), done: false });
        if (done) return Promise.resolve({ value: undefined, done: true });
        return new Promise(resolve => waiters.push(resolve));
      },
      return: () => {
        this.close();
        onClose();
        return Promise.resolve({ value: undefined, done: true });
      },
      [Symbol.asyncIterator]() {
        return this;
      }
    };
  }
}

function createInterface(options, output, completer, terminal) {
  if (options && typeof options.on === 'function') {
    return new Interface(options, output, completer, terminal);
  }
  return new Interface(options || {});
}

module.exports = {
  Interface,
  createInterface
};

'use strict';

const readline = (function() {
        const EventEmitter = require('events');
        const readline = {};
        function Interface(options = {}) {
          EventEmitter.call(this);
          this.input = options.input;
          this.output = options.output;
          this.terminal = !!options.terminal;
          this.closed = false;
          this._lineBuffer = '';
          this._questionCallbacks = [];
          this._onData = chunk => {
            this._lineBuffer += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk, { stream: true });
            const lines = this._lineBuffer.split(/\r?\n/);
            this._lineBuffer = lines.pop();
            for (const line of lines) {
              this.emit('line', line);
              const callback = this._questionCallbacks.shift();
              if (callback) callback(line);
            }
          };
          this._onEnd = () => { if (this._lineBuffer) this.emit('line', this._lineBuffer); this.close(); };
          this.input?.on?.('data', this._onData);
          this.input?.once?.('end', this._onEnd);
        }
        Object.setPrototypeOf(Interface.prototype, EventEmitter.prototype);
        Interface.prototype.setPrompt = function(prompt) { this.promptText = String(prompt); };
        Interface.prototype.prompt = function() { this.output?.write?.(this.promptText || '> '); };
        Interface.prototype.question = function(query, callback) {
          this.output?.write?.(String(query));
          if (typeof callback === 'function') this._questionCallbacks.push(callback);
        };
        Interface.prototype.close = function() {
          if (this.closed) return;
          this.closed = true;
          this.input?.removeListener?.('data', this._onData);
          this.input?.removeListener?.('end', this._onEnd);
          this.emit('close');
        };
        Interface.prototype.pause = function() { this.input?.pause?.(); return this; };
        Interface.prototype.resume = function() { this.input?.resume?.(); return this; };
        readline.Interface = Interface;
        readline.createInterface = options => new Interface(options);
        return readline;
      })();
readline.Interface.prototype[Symbol.asyncIterator] = function() {
          const input = this;
          const queue = [];
          const waiters = [];
          let closed = input.closed;
          input.on('line', line => {
            if (waiters.length) waiters.shift()({ value: line, done: false });
            else queue.push(line);
          });
          input.once('close', () => {
            closed = true;
            while (waiters.length) waiters.shift()({ value: undefined, done: true });
          });
          return {
            next() {
              if (queue.length) return Promise.resolve({ value: queue.shift(), done: false });
              if (closed) return Promise.resolve({ value: undefined, done: true });
              return new Promise(resolve => waiters.push(resolve));
            },
            return() {
              input.close();
              return Promise.resolve({ value: undefined, done: true });
            },
            [Symbol.asyncIterator]() { return this; }
          };
      };

module.exports = readline;

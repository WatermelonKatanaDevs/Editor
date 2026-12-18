'use strict';

const readline = require('readline');

module.exports = (function() {
        function getAbortReason(signal) {
          if (signal && signal.reason !== undefined) return signal.reason;
          const error = new Error('The operation was aborted.');
          error.name = 'AbortError';
          error.code = 'ABORT_ERR';
          return error;
        }

        class Interface extends readline.Interface {
          question(query, options = {}) {
            if (typeof query !== 'string') {
              throw new TypeError('The "query" argument must be of type string.');
            }
            if (options === null || typeof options !== 'object') {
              throw new TypeError('The "options" argument must be of type object.');
            }
            if (this.closed) return Promise.reject(new Error('The readline interface is closed.'));

            const signal = options.signal;
            if (signal != null && (
              typeof signal.addEventListener !== 'function' ||
              typeof signal.removeEventListener !== 'function'
            )) {
              throw new TypeError('The "options.signal" argument must be an AbortSignal.');
            }
            if (signal?.aborted) return Promise.reject(getAbortReason(signal));

            return new Promise((resolve, reject) => {
              let settled = false;
              const onLine = answer => finish(resolve, answer);
              const onClose = () => finish(reject, new Error('The readline interface closed before the question was answered.'));
              const onAbort = () => finish(reject, getAbortReason(signal));

              const cleanup = () => {
                const callbacks = this._questionCallbacks || [];
                const callbackIndex = callbacks.indexOf(onLine);
                if (callbackIndex >= 0) callbacks.splice(callbackIndex, 1);
                signal?.removeEventListener('abort', onAbort);
                this.removeListener('close', onClose);
              };
              const finish = (callback, value) => {
                if (settled) return;
                settled = true;
                cleanup();
                callback(value);
              };

              this.once('close', onClose);
              signal?.addEventListener('abort', onAbort, { once: true });
              try {
                super.question(query, onLine);
                this.resume();
              } catch (error) {
                finish(reject, error);
              }
            });
          }
        }

        return {
          Interface,
          createInterface: options => new Interface(options)
        };
      })();

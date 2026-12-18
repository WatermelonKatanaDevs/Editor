'use strict';

const promises = {
        setTimeout: (delay, value, options = {}) => new Promise((resolve, reject) => {
          const signal = options.signal;
          let timer;
          let settled = false;
          const cleanup = () => signal?.removeEventListener?.('abort', onAbort);
          const onAbort = () => {
            if (settled) return;
            settled = true;
            if (timer !== undefined) globalThis.clearTimeout(timer);
            cleanup();
            const error = new Error('The operation was aborted');
            error.code = 'ABORT_ERR';
            error.name = 'AbortError';
            if (signal?.reason !== undefined) error.cause = signal.reason;
            reject(error);
          };
          const onTimeout = () => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(value);
          };

          if (signal?.aborted) {
            onAbort();
            return;
          }

          timer = globalThis.setTimeout(onTimeout, delay);
          signal?.addEventListener?.('abort', onAbort, { once: true });
          if (signal?.aborted) onAbort();
        }),
        setImmediate: (value, options = {}) => new Promise((resolve, reject) => {
          const signal = options.signal;
          let timer;
          let settled = false;
          const cleanup = () => signal?.removeEventListener?.('abort', onAbort);
          const createAbortError = () => {
            const error = new Error('The operation was aborted');
            error.code = 'ABORT_ERR';
            error.name = 'AbortError';
            if (signal?.reason !== undefined) error.cause = signal.reason;
            return error;
          };
          const onAbort = () => {
            if (settled) return;
            settled = true;
            if (timer !== undefined) globalThis.clearTimeout(timer);
            cleanup();
            reject(createAbortError());
          };
          const onImmediate = () => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(value);
          };

          if (signal?.aborted) {
            onAbort();
            return;
          }

          timer = globalThis.setTimeout(onImmediate, 0);
          signal?.addEventListener?.('abort', onAbort, { once: true });
          if (signal?.aborted) onAbort();
        }),
        setInterval: (delay, value, options = {}) => ({
          async *[Symbol.asyncIterator]() {
            const signal = options.signal;
            let timer;
            let abortHandler;
            let pendingResolve;
            let pendingReject;
            let notYielded = 0;

            const createAbortError = () => {
              const error = new Error('The operation was aborted');
              error.code = 'ABORT_ERR';
              error.name = 'AbortError';
              if (signal?.reason !== undefined) error.cause = signal.reason;
              return error;
            };
            const cleanup = () => {
              if (abortHandler) signal?.removeEventListener?.('abort', abortHandler);
              abortHandler = undefined;
            };
            const onAbort = () => {
              if (timer !== undefined) globalThis.clearInterval(timer);
              timer = undefined;
              cleanup();
              if (pendingReject) {
                const reject = pendingReject;
                pendingResolve = undefined;
                pendingReject = undefined;
                reject(createAbortError());
              }
            };

            try {
              if (signal?.aborted) throw createAbortError();

              timer = globalThis.setInterval(() => {
                notYielded++;
                if (pendingResolve) {
                  const resolve = pendingResolve;
                  pendingResolve = undefined;
                  pendingReject = undefined;
                  resolve();
                }
              }, delay);

              abortHandler = onAbort;
              signal?.addEventListener?.('abort', abortHandler, { once: true });
              if (signal?.aborted) onAbort();

              while (true) {
                if (signal?.aborted) throw createAbortError();
                if (notYielded === 0) {
                  await new Promise((resolve, reject) => {
                    pendingResolve = resolve;
                    pendingReject = reject;
                    if (notYielded > 0) {
                      pendingResolve = undefined;
                      pendingReject = undefined;
                      resolve();
                    } else if (signal?.aborted) {
                      onAbort();
                    }
                  });
                }
                while (notYielded > 0) {
                  notYielded--;
                  yield value;
                }
              }
            } finally {
              if (timer !== undefined) globalThis.clearInterval(timer);
              cleanup();
              pendingResolve = undefined;
              pendingReject = undefined;
            }
          }
        }),
        scheduler: {
          wait: (delay, options) =>
            promises.setTimeout(delay, undefined, options),
          yield: () => promises.setImmediate()
        }
      };

module.exports = promises;

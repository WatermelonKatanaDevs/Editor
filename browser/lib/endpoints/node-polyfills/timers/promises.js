'use strict';

function createAbortError(signal) {
  const error = new Error('The operation was aborted');
  error.code = 'ABORT_ERR';
  error.name = 'AbortError';
  if (signal?.reason !== undefined) error.cause = signal.reason;
  return error;
}

function validateSignal(signal) {
  if (signal == null) return;
  if (
    typeof signal.aborted !== 'boolean' ||
    typeof signal.addEventListener !== 'function' ||
    typeof signal.removeEventListener !== 'function'
  ) {
    throw new TypeError('The "signal" option must be an AbortSignal.');
  }
}

function addAbortListener(signal, callback) {
  if (!signal) return () => {};

  signal.addEventListener('abort', callback, { once: true });
  let active = true;

  return () => {
    if (!active) return;
    active = false;
    signal.removeEventListener('abort', callback);
  };
}

function createTimerPromise(scheduleTimer, clearTimer, delay, value, options) {
  return new Promise((resolve, reject) => {
    const signal = options?.signal;
    validateSignal(signal);

    let timer;
    let settled = false;
    let firedDuringScheduling = false;
    let removeAbortListener = () => {};

    const cleanup = () => {
      removeAbortListener();
      removeAbortListener = () => {};
    };

    const settle = callback => {
      if (settled) return false;
      settled = true;
      cleanup();
      callback();
      return true;
    };

    const onTimeout = () => {
      if (settled) return;
      firedDuringScheduling = timer === undefined;
      timer = undefined;
      settle(() => resolve(value));
    };

    const onAbort = () => {
      if (settled) return;
      if (timer !== undefined) {
        clearTimer(timer);
        timer = undefined;
      }
      settle(() => reject(createAbortError(signal)));
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }

    timer = scheduleTimer(onTimeout, delay);
    if (firedDuringScheduling) timer = undefined;
    if (settled) return;

    try {
      removeAbortListener = addAbortListener(signal, onAbort);
    } catch (error) {
      if (timer !== undefined) {
        clearTimer(timer);
        timer = undefined;
      }
      settled = true;
      cleanup();
      throw error;
    }

    if (settled) cleanup();
    else if (signal?.aborted) onAbort();
  });
}

function createIntervalIterator(delay, value, signal) {
  let timer;
  let started = false;
  let active = true;
  let abortError = null;
  let abortErrorDelivered = false;
  let queuedTicks = 0;
  let removeAbortListener = () => {};
  const pendingNext = [];

  function clearTimer() {
    if (timer === undefined) return;
    globalThis.clearInterval(timer);
    timer = undefined;
  }

  function cleanup() {
    removeAbortListener();
    removeAbortListener = () => {};
  }

  function onAbort() {
    if (!active) return;

    abortError = createAbortError(signal);
    active = false;
    clearTimer();
    cleanup();

    if (pendingNext.length) {
      abortErrorDelivered = true;
      for (const request of pendingNext.splice(0)) {
        request.reject(abortError);
      }
    }
  }

  function onInterval() {
    if (!active) return;

    const request = pendingNext.shift();
    if (request) {
      request.resolve({ value, done: false });
    } else {
      queuedTicks++;
    }
  }

  function start() {
    if (started || !active) return;
    started = true;

    try {
      validateSignal(signal);
      if (signal?.aborted) {
        onAbort();
        return;
      }

      timer = globalThis.setInterval(onInterval, delay);
      removeAbortListener = addAbortListener(signal, onAbort);

      if (!active) cleanup();
      else if (signal?.aborted) onAbort();
    } catch (error) {
      active = false;
      clearTimer();
      cleanup();
      throw error;
    }
  }

  function next() {
    if (abortError) {
      if (!abortErrorDelivered) {
        abortErrorDelivered = true;
        return Promise.reject(abortError);
      }
      return Promise.resolve({ value: undefined, done: true });
    }
    if (!active) return Promise.resolve({ value: undefined, done: true });

    try {
      start();
    } catch (error) {
      return Promise.reject(error);
    }

    if (abortError) return next();
    if (!active) return Promise.resolve({ value: undefined, done: true });

    if (queuedTicks > 0) {
      queuedTicks--;
      return Promise.resolve({ value, done: false });
    }

    return new Promise((resolve, reject) => {
      pendingNext.push({ resolve, reject });
      if (signal?.aborted) onAbort();
    });
  }

  function returnIterator(result) {
    if (active) {
      active = false;
      clearTimer();
      cleanup();
      for (const request of pendingNext.splice(0)) {
        request.resolve({ value: undefined, done: true });
      }
    }

    return Promise.resolve({ value: result, done: true });
  }

  function throwIterator(error) {
    if (active) {
      active = false;
      clearTimer();
      cleanup();
      for (const request of pendingNext.splice(0)) {
        request.reject(error);
      }
    }

    return Promise.reject(error);
  }

  return {
    next,
    return: returnIterator,
    throw: throwIterator,
    [Symbol.asyncIterator]() {
      return this;
    }
  };
}

const promises = {
  setTimeout(delay, value, options = {}) {
    return createTimerPromise(
      (callback, milliseconds) => globalThis.setTimeout(callback, milliseconds),
      timer => globalThis.clearTimeout(timer),
      delay,
      value,
      options
    );
  },

  setImmediate(value, options = {}) {
    return createTimerPromise(
      callback => globalThis.setTimeout(callback, 0),
      timer => globalThis.clearTimeout(timer),
      0,
      value,
      options
    );
  },

  setInterval(delay, value, options = {}) {
    return {
      [Symbol.asyncIterator]() {
        return createIntervalIterator(delay, value, options?.signal);
      }
    };
  },

  scheduler: {
    wait(delay, options) {
      return promises.setTimeout(delay, undefined, options);
    },
    yield() {
      return promises.setImmediate();
    }
  }
};

module.exports = promises;

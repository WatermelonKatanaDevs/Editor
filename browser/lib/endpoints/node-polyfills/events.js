'use strict';

const runtimeBridge = require('editor:runtime-bridge');

const EVENT_TARGET_MAX_LISTENERS = new WeakMap();

let defaultMaxListeners = 10;

function validateMaxListeners(value, argumentName) {
  if (typeof value !== 'number') {
    const error = new TypeError(`The "${argumentName}" argument must be of type number. Received type ${typeof value}`);
    error.code = 'ERR_INVALID_ARG_TYPE';
    throw error;
  }

  if (Number.isNaN(value) || value < 0) {
    const error = new RangeError(`The value of "${argumentName}" is out of range. It must be a non-negative number. Received ${value}`);
    error.code = 'ERR_OUT_OF_RANGE';
    throw error;
  }
}

function isEventTarget(value) {
  return typeof EventTarget === 'function' && value instanceof EventTarget;
}

function ensureEventStorage(emitter) {
  if (!emitter._events) {
    emitter._events = Object.create(null);
    emitter._eventsCount = 0;
  }
}

function getEventSource(emitter) {
  if (isEventTarget(emitter) &&
      typeof emitter.addEventListener === 'function' &&
      typeof emitter.removeEventListener === 'function') {
    return {
      kind: 'eventTarget',
      add: (eventName, listener) => emitter.addEventListener(eventName, listener),
      remove: (eventName, listener) => emitter.removeEventListener(eventName, listener)
    };
  }

  const addListener = typeof emitter?.on === 'function'
    ? emitter.on
    : emitter?.addListener;
  const removeListener = typeof emitter?.removeListener === 'function'
    ? emitter.removeListener
    : emitter?.off;

  if (typeof addListener === 'function' && typeof removeListener === 'function') {
    return {
      kind: 'eventEmitter',
      add: (eventName, listener) => addListener.call(emitter, eventName, listener),
      remove: (eventName, listener) => removeListener.call(emitter, eventName, listener)
    };
  }

  throw new TypeError('The "emitter" argument must be an EventEmitter or EventTarget.');
}

function createAbortError(signal, message) {
  if (signal && signal.reason !== undefined) return signal.reason;

  if (typeof DOMException === 'function') {
    return new DOMException(message, 'AbortError');
  }

  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

function emitMaxListenersWarning(emitter, eventName, listeners) {
  const maxListeners = emitter.getMaxListeners();
  if (maxListeners === 0 || listeners.length <= maxListeners || listeners.warned) return;

  listeners.warned = true;

  if (typeof process === 'undefined' || typeof process.emitWarning !== 'function') return;

  const warning = new Error(
    `Possible EventEmitter memory leak detected. ${listeners.length} ${String(eventName)} listeners added. ` +
    'Use emitter.setMaxListeners() to increase limit'
  );
  warning.name = 'MaxListenersExceededWarning';
  warning.emitter = emitter;
  warning.type = eventName;
  warning.count = listeners.length;
  process.emitWarning(warning);
}

function addListener(emitter, eventName, listener, prepend) {
  if (typeof listener !== 'function') {
    throw new TypeError('The "listener" argument must be of type Function. Received type ' + typeof listener);
  }

  ensureEventStorage(emitter);

  const hasEvent = Object.prototype.hasOwnProperty.call(emitter._events, eventName);
  const current = emitter._events[eventName];

  if (!hasEvent) {
    emitter._events[eventName] = listener;
    emitter._eventsCount++;
    return emitter;
  }

  if (typeof current === 'function') {
    const listeners = prepend ? [listener, current] : [current, listener];
    emitter._events[eventName] = listeners;
    emitMaxListenersWarning(emitter, eventName, listeners);
    return emitter;
  }

  if (prepend) current.unshift(listener);
  else current.push(listener);

  emitMaxListenersWarning(emitter, eventName, current);
  return emitter;
}

function createOnceWrapper(emitter, eventName, listener) {
  let fired = false;

  function onceWrapper(...args) {
    if (fired) return undefined;
    fired = true;
    emitter.removeListener(eventName, onceWrapper);
    return listener.apply(this, args);
  }

  onceWrapper.listener = listener;
  return onceWrapper;
}

function removeListener(emitter, eventName, listener) {
  if (typeof listener !== 'function') {
    throw new TypeError('The "listener" argument must be of type Function. Received type ' + typeof listener);
  }

  if (!emitter._events) return emitter;

  const listeners = emitter._events[eventName];
  if (!listeners) return emitter;

  if (listeners === listener || listeners.listener === listener) {
    if (--emitter._eventsCount === 0) {
      emitter._events = Object.create(null);
    } else {
      delete emitter._events[eventName];
    }
    return emitter;
  }

  if (!Array.isArray(listeners)) return emitter;

  for (let index = listeners.length - 1; index >= 0; index--) {
    const current = listeners[index];
    if (current !== listener && current.listener !== listener) continue;

    listeners.splice(index, 1);
    if (listeners.length === 1) {
      emitter._events[eventName] = listeners[0];
    } else if (listeners.length === 0) {
      delete emitter._events[eventName];
      emitter._eventsCount--;
      if (emitter._eventsCount === 0) emitter._events = Object.create(null);
    }
    break;
  }

  return emitter;
}

function EventEmitter() {
  this._events = Object.create(null);
  this._eventsCount = 0;
  this._maxListeners = undefined;
  this.domain = runtimeBridge.domainContext.active;
}

Object.defineProperty(EventEmitter, 'defaultMaxListeners', {
  enumerable: true,
  configurable: true,
  get: () => defaultMaxListeners,
  set: value => {
    validateMaxListeners(value, 'defaultMaxListeners');
    defaultMaxListeners = value;
  }
});

EventEmitter.prototype.setMaxListeners = function setMaxListeners(n) {
  validateMaxListeners(n, 'setMaxListeners');
  this._maxListeners = n;
  return this;
};

EventEmitter.prototype.getMaxListeners = function getMaxListeners() {
  return this._maxListeners === undefined ? EventEmitter.defaultMaxListeners : this._maxListeners;
};

EventEmitter.setMaxListeners = function setMaxListeners(n = EventEmitter.defaultMaxListeners, ...eventTargets) {
  validateMaxListeners(n, 'setMaxListeners');

  if (eventTargets.length === 0) {
    EventEmitter.defaultMaxListeners = n;
    return;
  }

  for (const target of eventTargets) {
    if (!(target instanceof EventEmitter) && !isEventTarget(target)) {
      throw new TypeError('The "eventTargets" argument must contain only EventEmitter or EventTarget instances.');
    }
  }

  for (const target of eventTargets) {
    if (target instanceof EventEmitter) target.setMaxListeners(n);
    else EVENT_TARGET_MAX_LISTENERS.set(target, n);
  }
};

EventEmitter.getMaxListeners = function getMaxListeners(emitterOrTarget) {
  if (emitterOrTarget instanceof EventEmitter) return emitterOrTarget.getMaxListeners();

  if (isEventTarget(emitterOrTarget)) {
    return EVENT_TARGET_MAX_LISTENERS.get(emitterOrTarget) ?? EventEmitter.defaultMaxListeners;
  }

  throw new TypeError('The "emitterOrTarget" argument must be an EventEmitter or EventTarget instance.');
};

EventEmitter.prototype.on = function on(eventName, listener) {
  return addListener(this, eventName, listener, false);
};

EventEmitter.prototype.addListener = EventEmitter.prototype.on;

EventEmitter.prototype.prependListener = function prependListener(eventName, listener) {
  return addListener(this, eventName, listener, true);
};

EventEmitter.prototype.once = function once(eventName, listener) {
  if (typeof listener !== 'function') {
    throw new TypeError('The "listener" argument must be of type Function. Received type ' + typeof listener);
  }

  return this.on(eventName, createOnceWrapper(this, eventName, listener));
};

EventEmitter.prototype.prependOnceListener = function prependOnceListener(eventName, listener) {
  if (typeof listener !== 'function') {
    throw new TypeError('The "listener" argument must be of type Function. Received type ' + typeof listener);
  }

  return this.prependListener(eventName, createOnceWrapper(this, eventName, listener));
};

EventEmitter.prototype.removeListener = function removeListenerMethod(eventName, listener) {
  return removeListener(this, eventName, listener);
};

EventEmitter.prototype.off = EventEmitter.prototype.removeListener;

EventEmitter.prototype.removeAllListeners = function removeAllListeners(eventName) {
  if (!this._events) return this;

  if (eventName === undefined) {
    this._events = Object.create(null);
    this._eventsCount = 0;
  } else if (Object.prototype.hasOwnProperty.call(this._events, eventName)) {
    delete this._events[eventName];
    this._eventsCount--;
    if (this._eventsCount === 0) this._events = Object.create(null);
  }

  return this;
};

EventEmitter.prototype.rawListeners = function rawListeners(eventName) {
  if (!this._events) return [];

  const listeners = this._events[eventName];
  if (!listeners) return [];
  return typeof listeners === 'function' ? [listeners] : listeners.slice();
};

EventEmitter.prototype.listeners = function listeners(eventName) {
  return this.rawListeners(eventName).map(listener => listener.listener || listener);
};

EventEmitter.prototype.eventNames = function eventNames() {
  return this._events ? Reflect.ownKeys(this._events) : [];
};

EventEmitter.prototype.emit = function emit(eventName, ...args) {
  const handler = this._events?.[eventName];
  const domain = this._isDomain ? null : (this.domain || null);

  if (eventName === 'error' && domain && !handler) {
    domain._handleError(args[0], this, null, false);
    return true;
  }

  if (!handler) {
    if (eventName === 'error') {
      if (args[0] instanceof Error) throw args[0];

      const error = new Error(args[0] === undefined
        ? 'Unhandled error event.'
        : 'Unhandled error event: ' + String(args[0]));
      error.code = 'ERR_UNHANDLED_ERROR';
      error.context = args[0];
      throw error;
    }

    return false;
  }

  const listeners = typeof handler === 'function' ? [handler] : handler.slice();
  for (const listener of listeners) {
    if (domain && typeof runtimeBridge.domainContext?.runInScope === 'function') {
      runtimeBridge.domainContext.runInScope(domain, listener, this, args);
    } else {
      listener.apply(this, args);
    }
  }

  return true;
};

EventEmitter.prototype.listenerCount = function listenerCount(eventName) {
  const listeners = this._events?.[eventName];
  if (!listeners) return 0;
  return typeof listeners === 'function' ? 1 : listeners.length;
};

EventEmitter.listenerCount = function listenerCount(emitter, eventName) {
  if (typeof emitter.listenerCount === 'function') return emitter.listenerCount(eventName);

  if (typeof emitter.listeners === 'function') {
    const listeners = emitter.listeners(eventName);
    return listeners ? listeners.length : 0;
  }

  return 0;
};

function once(emitter, eventName, options = {}) {
  return new Promise((resolve, reject) => {
    let source;
    let eventListenerAdded = false;
    let errorListenerAdded = false;
    let abortListenerAdded = false;
    let settled = false;
    const signal = options?.signal;

    const cleanup = () => {
      if (eventListenerAdded) {
        eventListenerAdded = false;
        source.remove(eventName, onEvent);
      }
      if (errorListenerAdded) {
        errorListenerAdded = false;
        source.remove('error', onError);
      }
      if (abortListenerAdded) {
        abortListenerAdded = false;
        signal.removeEventListener('abort', onAbort);
      }
    };

    const settle = (callback, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback(value);
    };

    const onEvent = (...args) => settle(resolve, args);
    const onError = error => settle(reject, error);
    const onAbort = () => settle(reject, createAbortError(signal, 'The operation was aborted.'));

    try {
      source = getEventSource(emitter);

      if (signal?.aborted) {
        settle(reject, createAbortError(signal, 'The operation was aborted.'));
        return;
      }

      eventListenerAdded = true;
      source.add(eventName, onEvent);

      if (settled) return;

      if (source.kind === 'eventEmitter' && eventName !== 'error') {
        errorListenerAdded = true;
        source.add('error', onError);
      }

      if (settled) return;

      if (signal) {
        abortListenerAdded = true;
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) onAbort();
      }
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

function on(emitter, eventName, options = {}) {
  const source = getEventSource(emitter);
  const signal = options?.signal;
  const queue = [];
  const waiters = [];
  let finished = false;
  let hasError = false;
  let failure;
  let eventListenerAdded = false;
  let errorListenerAdded = false;
  let abortListenerAdded = false;

  const cleanup = () => {
    if (eventListenerAdded) {
      eventListenerAdded = false;
      source.remove(eventName, onEvent);
    }
    if (errorListenerAdded) {
      errorListenerAdded = false;
      source.remove('error', onError);
    }
    if (abortListenerAdded) {
      abortListenerAdded = false;
      signal.removeEventListener('abort', onAbort);
    }
  };

  const onEvent = (...args) => {
    if (finished) return;

    if (waiters.length > 0) {
      waiters.shift().resolve({ value: args, done: false });
    } else {
      queue.push(args);
    }
  };

  const fail = error => {
    if (finished) return;

    finished = true;
    hasError = true;
    failure = error;
    cleanup();

    while (waiters.length > 0) waiters.shift().reject(error);
  };

  const onError = error => fail(error);
  const onAbort = () => fail(createAbortError(signal, 'The operation was aborted.'));

  const close = () => {
    if (finished && !hasError) return;

    finished = true;
    hasError = false;
    failure = undefined;
    queue.length = 0;
    cleanup();

    while (waiters.length > 0) waiters.shift().resolve({ value: undefined, done: true });
  };

  const iterator = {
    next() {
      if (queue.length > 0) {
        return Promise.resolve({ value: queue.shift(), done: false });
      }
      if (hasError) return Promise.reject(failure);
      if (finished) return Promise.resolve({ value: undefined, done: true });

      return new Promise((resolve, reject) => waiters.push({ resolve, reject }));
    },

    return() {
      close();
      return Promise.resolve({ value: undefined, done: true });
    },

    throw(error) {
      close();
      return Promise.reject(error);
    },

    [Symbol.asyncIterator]() {
      return this;
    }
  };

  if (signal?.aborted) {
    fail(createAbortError(signal, 'The operation was aborted.'));
    return iterator;
  }

  try {
    eventListenerAdded = true;
    source.add(eventName, onEvent);

    if (!finished && source.kind === 'eventEmitter' && eventName !== 'error') {
      errorListenerAdded = true;
      source.add('error', onError);
    }

    if (!finished && signal) {
      abortListenerAdded = true;
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();
    }
  } catch (error) {
    cleanup();
    throw error;
  }

  return iterator;
}

EventEmitter.once = once;
EventEmitter.on = on;
EventEmitter.errorMonitor = Symbol('events.errorMonitor');
EventEmitter.captureRejectionSymbol = Symbol.for('nodejs.rejection');
EventEmitter.EventEmitter = EventEmitter;

module.exports = EventEmitter;

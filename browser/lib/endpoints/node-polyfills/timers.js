'use strict';

function isTimerHandle(handle) {
  return handle !== null
    && typeof handle === 'object'
    && '_id' in handle
    && typeof handle.close === 'function';
}

function getTimerPrimitive(handle) {
  const id = handle._id;
  return id !== null && typeof id === 'object' ? Number(id) : id;
}

function clearNativeTimer(handle) {
  if (handle._timerType === 'interval') {
    globalThis.clearInterval(handle._id);
    return;
  }

  globalThis.clearTimeout(handle._id);
}

function scheduleNativeTimer(handle) {
  if (handle._timerType === 'interval') {
    return globalThis.setInterval(handle._callback, handle._delay, ...handle._args);
  }

  return globalThis.setTimeout(handle._callback, handle._delay, ...handle._args);
}

function createTimer(callback, delay, args, timerType) {
  const normalizedDelay = timerType === 'interval'
    ? Math.max(1, Number(delay) || 1)
    : delay;

  const handle = {
    _id: null,
    _callback: callback,
    _delay: normalizedDelay,
    _args: args,
    _active: true,
    _timerType: timerType,

    refresh() {
      if (!this._active) return this;

      if (this._id !== null) {
        clearNativeTimer(this);
      }

      this._id = scheduleNativeTimer(this);
      return this;
    },

    ref() {
      return this;
    },

    unref() {
      return this;
    },

    hasRef() {
      return false;
    },

    close() {
      if (this._id !== null) {
        clearNativeTimer(this);
      }

      this._id = null;
      this._active = false;
      return this;
    },

    valueOf() {
      return getTimerPrimitive(this);
    },

    [Symbol.toPrimitive]() {
      return getTimerPrimitive(this);
    }
  };

  return handle.refresh();
}

function clearTimer(handle, timerType) {
  if (isTimerHandle(handle)) {
    handle.close();
    return;
  }

  if (timerType === 'interval') {
    return globalThis.clearInterval(handle);
  }

  return globalThis.clearTimeout(handle);
}

function setTimeoutNode(callback, delay, ...args) {
  return createTimer(callback, delay, args, 'timeout');
}

function clearTimeoutNode(handle) {
  return clearTimer(handle, 'timeout');
}

function setIntervalNode(callback, delay, ...args) {
  if (typeof callback !== 'function') {
    throw new TypeError('The callback must be a function.');
  }

  return createTimer(callback, delay, args, 'interval');
}

function clearIntervalNode(handle) {
  return clearTimer(handle, 'interval');
}

function setImmediateNode(callback, ...args) {
  if (typeof callback !== 'function') {
    throw new TypeError('The callback must be a function.');
  }

  return setTimeoutNode(callback, 0, ...args);
}

function clearImmediateNode(handle) {
  return clearTimeoutNode(handle);
}

function clearIdleTimer(item) {
  if (item._idleTimer !== null && item._idleTimer !== undefined) {
    globalThis.clearTimeout(item._idleTimer);
  }

  item._idleTimer = null;
}

function enroll(item, milliseconds) {
  if (!item || typeof item !== 'object') {
    throw new TypeError('The item must be an object.');
  }

  unenroll(item);
  item._idleTimeout = Number(milliseconds);
  return item;
}

function active(item) {
  if (!item || typeof item._onTimeout !== 'function') {
    throw new TypeError('The item must have an _onTimeout function.');
  }

  clearIdleTimer(item);
  item._idleStart = null;

  const delay = Number(item._idleTimeout);
  if (!(delay >= 0)) return item;

  item._idleStart = Date.now();
  item._idleTimer = globalThis.setTimeout(() => {
    item._idleTimer = null;
    item._idleStart = null;
    item._idleTimeout = -1;
    item._onTimeout();
  }, delay);

  return item;
}

function unenroll(item) {
  if (!item || typeof item !== 'object') return item;

  clearIdleTimer(item);
  item._idleStart = null;
  item._idleTimeout = -1;
  return item;
}

const timersModule = {
  setTimeout: setTimeoutNode,
  clearTimeout: clearTimeoutNode,
  setInterval: setIntervalNode,
  clearInterval: clearIntervalNode,
  setImmediate: setImmediateNode,
  clearImmediate: clearImmediateNode,
  active,
  enroll,
  unenroll
};

timersModule._unrefActive = active;
timersModule._unrefTimeout = active;

module.exports = timersModule;

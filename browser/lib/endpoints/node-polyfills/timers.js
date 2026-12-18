'use strict';

const timersModule = (function() {
        const module = { exports: {} };
        const exports = module.exports;

        // Browser timers normally return numeric IDs, while Node's timers return
        // Timeout objects. engine.io uses Timeout.refresh() for its heartbeat timer.
        // Provide a small Node-compatible wrapper without replacing the browser's
        // global timer APIs.
        function nodeTimeout(callback, delay, ...args) {
          const handle = {
            _id: null,
            _callback: callback,
            _delay: delay,
            _args: args,
            _active: true,
            refresh() {
              if (!this._active) return this;
              if (this._id !== null) globalThis.clearTimeout(this._id);
              this._id = globalThis.setTimeout(this._callback, this._delay, ...this._args);
              return this;
            },
            ref() { return this; },
            unref() { return this; },
            hasRef() { return false; },
            close() {
              if (this._id !== null) globalThis.clearTimeout(this._id);
              this._active = false;
            },
            valueOf() { return this._id; }
          };
          handle.refresh();
          return handle;
        }

        function nodeClearTimeout(handle) {
          if (handle && typeof handle === 'object' && '_id' in handle) {
            handle._active = false;
            if (handle._id !== null) globalThis.clearTimeout(handle._id);
            return;
          }
          return globalThis.clearTimeout(handle);
        }

        exports.setTimeout = nodeTimeout;
        exports.clearTimeout = nodeClearTimeout;
        exports.setInterval = globalThis.setInterval;
        exports.clearInterval = globalThis.clearInterval;

        exports.setImmediate = function(callback, ...args) {
          return setTimeout(callback, 0, ...args);
        };

        exports.clearImmediate = function(id) {
          return clearTimeout(id);
        };

        exports.active = function(item) {
          // Legacy Node timer function stub
        };

        exports.unenroll = function(item) {
          // Legacy Node timer function stub
        };

        exports.enroll = function(item, msecs) {
          // Legacy Node timer function stub
        };

        return module.exports;
      })();;

(function improveNodeTimers() {
      const timers = timersModule;
      function createInterval(callback, delay, args) {
        const handle = {
          _id: null,
          _callback: callback,
          _delay: Math.max(1, Number(delay) || 1),
          _args: args,
          _active: true,
          refresh() {
            if (!this._active) return this;
            if (this._id !== null) globalThis.clearInterval(this._id);
            this._id = globalThis.setInterval(this._callback, this._delay, ...this._args);
            return this;
          },
          ref() { return this; },
          unref() { return this; },
          hasRef() { return false; },
          close() {
            if (this._id !== null) globalThis.clearInterval(this._id);
            this._id = null;
            this._active = false;
          },
          valueOf() { return this._id; },
          [Symbol.toPrimitive]() { return this._id; }
        };
        return handle.refresh();
      }
      timers.setInterval = function(callback, delay, ...args) {
        if (typeof callback !== 'function') throw new TypeError('The callback must be a function.');
        return createInterval(callback, delay, args);
      };
      timers.clearInterval = function(handle) {
        if (handle && typeof handle === 'object' && '_id' in handle) {
          handle.close();
          return;
        }
        globalThis.clearInterval(handle);
      };
      timers.setImmediate = function(callback, ...args) {
        if (typeof callback !== 'function') throw new TypeError('The callback must be a function.');
        return timers.setTimeout(callback, 0, ...args);
      };
      timers.clearImmediate = timers.clearTimeout;

      timers.enroll = function(item, milliseconds) {
        if (!item || typeof item !== 'object') throw new TypeError('The item must be an object.');
        timers.unenroll(item);
        item._idleTimeout = Number(milliseconds);
        item._idleStart = null;
        item._idleTimer = null;
        return item;
      };
      timers.active = function(item) {
        if (!item || typeof item._onTimeout !== 'function') {
          throw new TypeError('The item must have an _onTimeout function.');
        }
        const delay = Number(item._idleTimeout);
        if (item._idleTimer !== null && item._idleTimer !== undefined) {
          globalThis.clearTimeout(item._idleTimer);
        }
        item._idleStart = null;
        item._idleTimer = null;
        if (!(delay >= 0)) return item;
        item._idleStart = Date.now();
        item._idleTimer = globalThis.setTimeout(() => {
          item._idleTimer = null;
          item._idleStart = null;
          item._idleTimeout = -1;
          item._onTimeout();
        }, delay);
        return item;
      };
      timers.unenroll = function(item) {
        if (!item || typeof item !== 'object') return item;
        if (item._idleTimer !== null && item._idleTimer !== undefined) {
          globalThis.clearTimeout(item._idleTimer);
        }
        item._idleTimer = null;
        item._idleStart = null;
        item._idleTimeout = -1;
        return item;
      };
      timers._unrefActive = timers.active;
      timers._unrefTimeout = timers.active;
    })();

module.exports = timersModule;

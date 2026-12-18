'use strict';

const runtimeBridge = require('editor:runtime-bridge');
module.exports = (function() {
        const module = { exports: {} };

        function EventEmitter() {
          this._events = Object.create(null);
          this._eventsCount = 0;
          this._maxListeners = undefined;
          this.domain = runtimeBridge.domainContext.active;
        }

        let defaultMaxListeners = 10;
        const eventTargetMaxListeners = new WeakMap();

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

        Object.defineProperty(EventEmitter, 'defaultMaxListeners', {
          enumerable: true,
          configurable: true,
          get: () => defaultMaxListeners,
          set: value => {
            validateMaxListeners(value, 'defaultMaxListeners');
            defaultMaxListeners = value;
          }
        });

        EventEmitter.prototype.setMaxListeners = function(n) {
          validateMaxListeners(n, 'setMaxListeners');
          this._maxListeners = n;
          return this;
        };

        EventEmitter.prototype.getMaxListeners = function() {
          return this._maxListeners === undefined ? EventEmitter.defaultMaxListeners : this._maxListeners;
        };

        EventEmitter.setMaxListeners = function(n = EventEmitter.defaultMaxListeners, ...eventTargets) {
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
            else eventTargetMaxListeners.set(target, n);
          }
        };

        EventEmitter.getMaxListeners = function(emitterOrTarget) {
          if (emitterOrTarget instanceof EventEmitter) return emitterOrTarget.getMaxListeners();
          if (isEventTarget(emitterOrTarget)) {
            return eventTargetMaxListeners.get(emitterOrTarget) ?? EventEmitter.defaultMaxListeners;
          }
          throw new TypeError('The "emitterOrTarget" argument must be an EventEmitter or EventTarget instance.');
        };

        EventEmitter.prototype.on = function(type, listener) {
          if (typeof listener !== 'function') {
            throw new TypeError('The "listener" argument must be of type Function. Received type ' + typeof listener);
          }
          
          // Safety check: ensure target object has an _events map even if EventEmitter constructor wasn't explicitly called via super()
          if (!this._events) {
            this._events = Object.create(null);
            this._eventsCount = 0;
          }

          if (!this._events[type]) {
            this._events[type] = listener;
            this._eventsCount++;
          } else if (typeof this._events[type] === 'function') {
            this._events[type] = [this._events[type], listener];
          } else {
            this._events[type].push(listener);
          }
          return this;
        };

        EventEmitter.prototype.addListener = EventEmitter.prototype.on;

        EventEmitter.prototype.once = function(type, listener) {
          const g = (...args) => {
            this.removeListener(type, g);
            listener.apply(this, args);
          };
          g.listener = listener;
          this.on(type, g);
          return this;
        };

        EventEmitter.prototype.removeListener = function(type, listener) {
          if (typeof listener !== 'function') {
            throw new TypeError('The "listener" argument must be of type Function. Received type ' + typeof listener);
          }
          if (!this._events) return this;
          const list = this._events[type];
          if (!list) return this;

          if (list === listener || (list.listener && list.listener === listener)) {
            if (--this._eventsCount === 0) {
              this._events = Object.create(null);
            } else {
              delete this._events[type];
            }
          } else if (Array.isArray(list)) {
            for (let i = list.length - 1; i >= 0; i--) {
              if (list[i] === listener || (list[i].listener && list[i].listener === listener)) {
                list.splice(i, 1);
                break;
              }
            }
            if (list.length === 1) {
              this._events[type] = list[0];
            } else if (list.length === 0) {
              delete this._events[type];
              this._eventsCount--;
            }
          }
          return this;
        };

        EventEmitter.prototype.off = EventEmitter.prototype.removeListener;

        EventEmitter.prototype.removeAllListeners = function(type) {
          if (!this._events) return this;
          if (type === undefined) {
            this._events = Object.create(null);
            this._eventsCount = 0;
          } else if (this._events[type]) {
            if (--this._eventsCount === 0) {
              this._events = Object.create(null);
            } else {
              delete this._events[type];
            }
          }
          return this;
        };

        EventEmitter.prototype.listeners = function(type) {
          if (!this._events) return [];
          const evs = this._events[type];
          if (!evs) return [];
          return typeof evs === 'function' ? [evs] : [...evs];
        };

        EventEmitter.prototype.emit = function(type, ...args) {
          const handler = this._events?.[type];
          const domain = this._isDomain ? null : (this.domain || null);

          if (type === 'error' && domain && !handler) {
            domain._handleError(args[0], this, null, false);
            return true;
          }

          if (!handler) {
            if (type === 'error') {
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

          const listeners = typeof handler === 'function' ? [handler] : [...handler];
          for (const listener of listeners) {
            if (domain) runtimeBridge.domainContext.runInScope(domain, listener, this, args);
            else listener.apply(this, args);
          }
          return true;
        };

        EventEmitter.prototype.listenerCount = function(eventName) {
          const listeners = this.listeners(eventName);
          return listeners ? listeners.length : 0;
        };

        EventEmitter.listenerCount = function(emitter, type) {
          if (typeof emitter.listenerCount === 'function') {
            return emitter.listenerCount(type);
          }
          if (typeof emitter.listeners === 'function') {
            const listeners = emitter.listeners(type);
            return listeners ? listeners.length : 0;
          }
          return 0;
        };

        module.exports = EventEmitter;
        module.exports.EventEmitter = EventEmitter;
        return module.exports;
      })();

const EventEmitter = module.exports;
(function addEventEmitterCompatibility() {
      EventEmitter.prototype.prependListener = EventEmitter.prototype.prependListener || function(type, listener) {
        if (typeof listener !== 'function') throw new TypeError('The listener must be a function.');
        if (!this._events) { this._events = Object.create(null); this._eventsCount = 0; }
        const current = this._events[type];
        if (!current) { this._events[type] = listener; this._eventsCount++; }
        else if (typeof current === 'function') this._events[type] = [listener, current];
        else current.unshift(listener);
        return this;
      };
      EventEmitter.prototype.prependOnceListener = function(type, listener) {
        const wrapped = (...args) => { this.removeListener(type, wrapped); return listener.apply(this, args); };
        wrapped.listener = listener;
        return this.prependListener(type, wrapped);
      };
      EventEmitter.prototype.rawListeners = function(type) {
        const listeners = this._events?.[type];
        return !listeners ? [] : (typeof listeners === 'function' ? [listeners] : listeners.slice());
      };
      EventEmitter.prototype.eventNames = function() {
        return this._events ? Reflect.ownKeys(this._events).filter(key => this._events[key]) : [];
      };
      EventEmitter.prototype.listeners = function(type) {
        return this.rawListeners(type).map(listener => listener.listener || listener);
      };


})();
(function addModernEventAliases() {
      const events = module.exports;
      const EventEmitter = events;
      events.once ||= function(emitter, eventName, options = {}) {
        return new Promise((resolve, reject) => {
          const cleanup = () => {
            emitter.removeListener(eventName, onEvent);
            emitter.removeListener('error', onError);
            options.signal?.removeEventListener('abort', onAbort);
          };
          const onEvent = (...args) => { cleanup(); resolve(args); };
          const onError = error => { cleanup(); reject(error); };
          const onAbort = () => {
            cleanup();
            const error = options.signal.reason || new DOMException('The operation was aborted.', 'AbortError');
            reject(error);
          };
          emitter.once(eventName, onEvent);
          if (eventName !== 'error') emitter.once('error', onError);
          if (options.signal) {
            if (options.signal.aborted) onAbort();
            else options.signal.addEventListener('abort', onAbort, { once: true });
          }
        });
      };
      events.on ||= function(emitter, eventName, options = {}) {
        return {
          async *[Symbol.asyncIterator]() {
            const queue = [];
            const waiters = [];
            let finished = false;
            const onEvent = (...args) => {
              if (waiters.length) waiters.shift()({ value: args, done: false });
              else queue.push(args);
            };
            const onError = error => {
              finished = true;
              while (waiters.length) waiters.shift()({ error, done: true });
            };
            const cleanup = () => {
              emitter.removeListener(eventName, onEvent);
              emitter.removeListener('error', onError);
              options.signal?.removeEventListener('abort', onAbort);
            };
            const onAbort = () => { onError(options.signal.reason || new DOMException('Aborted', 'AbortError')); cleanup(); };
            emitter.on(eventName, onEvent);
            if (eventName !== 'error') emitter.on('error', onError);
            options.signal?.addEventListener('abort', onAbort, { once: true });
            try {
              while (!finished) {
                if (queue.length) { yield queue.shift(); continue; }
                const next = await new Promise(resolve => waiters.push(resolve));
                if (next.error) throw next.error;
                if (!next.done) yield next.value;
              }
            } finally { cleanup(); }
          }
        };
      };
      events.errorMonitor ||= Symbol('events.errorMonitor');
      events.captureRejectionSymbol ||= Symbol.for('nodejs.rejection');


})();

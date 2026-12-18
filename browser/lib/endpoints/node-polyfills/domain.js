'use strict';

const runtimeBridge = require('editor:runtime-bridge');
const domainContext = runtimeBridge.domainContext;
const EventEmitter = require('events');

      // Node's deprecated Domain API, backed by the shared callback context above.
      class Domain extends EventEmitter {
        constructor() {
          super();
          this.domain = null;
          this._isDomain = true;
          this.members = [];
        }

        add(emitter) {
          if (!(emitter instanceof EventEmitter)) {
            throw new TypeError('The "emitter" argument must be an instance of EventEmitter.');
          }
          if (emitter === this) throw new TypeError('A domain cannot be added to itself.');
          if (emitter.domain && emitter.domain !== this) emitter.domain.remove(emitter);
          emitter.domain = this;
          if (!this.members.includes(emitter)) this.members.push(emitter);
        }

        remove(emitter) {
          const memberIndex = this.members.indexOf(emitter);
          if (memberIndex !== -1) this.members.splice(memberIndex, 1);
          if (emitter?.domain === this) emitter.domain = null;
        }

        bind(callback) {
          if (typeof callback !== 'function') throw new TypeError('The "callback" argument must be of type function.');
          const domain = this;
          const boundCallback = function(...args) {
            return domainContext.invokeCallback(domain, callback, this, args, null, callback, true);
          };
          Object.defineProperty(boundCallback, 'domain', { value: this, configurable: true });
          Object.defineProperty(boundCallback, 'listener', { value: callback, configurable: true });
          return boundCallback;
        }

        intercept(callback) {
          if (typeof callback !== 'function') throw new TypeError('The "callback" argument must be of type function.');
          const domain = this;
          const interceptedCallback = function(...args) {
            if (args[0] instanceof Error) {
              return domain._handleError(args[0], null, callback, false);
            }
            return domainContext.invokeCallback(domain, callback, this, args.slice(1), null, callback, true);
          };
          Object.defineProperty(interceptedCallback, 'domain', { value: this, configurable: true });
          Object.defineProperty(interceptedCallback, 'listener', { value: callback, configurable: true });
          return interceptedCallback;
        }

        enter() {
          domainContext.enter(this);
        }

        exit() {
          domainContext.exit(this);
        }

        run(callback, ...args) {
          if (typeof callback !== 'function') throw new TypeError('The "fn" argument must be of type function.');
          return domainContext.runInScope(this, callback, this, args);
        }

        _handleError(error, emitter = null, bound = null, thrown = false) {
          if (error instanceof Error) {
            if (error.domain === undefined) error.domain = this;
            if (emitter && error.domainEmitter === undefined) error.domainEmitter = emitter;
            if (bound && error.domainBound === undefined) error.domainBound = bound;
            if (error.domainThrown === undefined) error.domainThrown = !!thrown;
          }

          if (this.listenerCount('error') === 0) throw error;

          domainContext.runInScope(this, () => this.emit('error', error), this);
        }
      }

      const domainModule = {
        create() { return new Domain(); },
        Domain
      };
      domainContext.setActive(domainContext.active);
      Object.defineProperty(domainModule, 'active', {
        enumerable: true,
        get() { return domainContext.active; }
      });
      module.exports = domainModule;

      // Capture domains for browser event-loop callbacks and Promise handlers.
      // Promise callbacks run in their registration domain, but thrown errors stay
      // Promise rejections, matching Node's domain/Promise contract.
      (function installDomainAsyncContext() {
        const callbackPatch = Symbol.for('watermelonkatanadevs.domain.callbackPatch');
        const callbackApis = ['setTimeout', 'setInterval', 'setImmediate', 'requestAnimationFrame', 'requestIdleCallback', 'queueMicrotask'];

        for (const apiName of callbackApis) {
          const original = globalThis[apiName];
          if (typeof original !== 'function' || original[callbackPatch]) continue;

          const wrapped = function(callback, ...args) {
            const domain = domainContext.active;
            if (!domain || typeof callback !== 'function') {
              return Reflect.apply(original, globalThis, [callback, ...args]);
            }
            const boundCallback = function(...callbackArgs) {
              return domainContext.invokeCallback(domain, callback, this, callbackArgs);
            };
            return Reflect.apply(original, globalThis, [boundCallback, ...args]);
          };
          Object.defineProperty(wrapped, callbackPatch, { value: true });
          Object.defineProperty(wrapped, 'name', { value: original.name, configurable: true });
          globalThis[apiName] = wrapped;
        }

        const promiseConstructorPatch = Symbol.for('watermelonkatanadevs.domain.promiseConstructorPatch');
        const nativePromise = globalThis.Promise;
        if (!nativePromise[promiseConstructorPatch]) {
          const domainAwarePromise = new Proxy(nativePromise, {
            construct(target, args, newTarget) {
              const promise = Reflect.construct(target, args, newTarget);
              if (domainContext.active && promise.domain === undefined) {
                Object.defineProperty(promise, 'domain', {
                  value: domainContext.active,
                  writable: true,
                  configurable: true
                });
              }
              return promise;
            }
          });
          Object.defineProperty(domainAwarePromise, promiseConstructorPatch, { value: true });
          Object.defineProperty(nativePromise.prototype, 'constructor', {
            value: domainAwarePromise,
            writable: true,
            configurable: true
          });
          globalThis.Promise = domainAwarePromise;
        }

        const promisePatch = Symbol.for('watermelonkatanadevs.domain.promiseThenPatch');
        const originalThen = Promise.prototype.then;
        if (!originalThen[promisePatch]) {
          const domainAwareThen = function(onFulfilled, onRejected) {
            const domain = domainContext.active;
            if (!domain) return Reflect.apply(originalThen, this, [onFulfilled, onRejected]);

            const bindContext = callback => {
              if (typeof callback !== 'function') return callback;
              return (function(callbackDomain, boundCallback) {
                'use strict';
                return function(...args) {
                  return domainContext.runInScope(callbackDomain, boundCallback, this, args);
                };
              })(domain, callback);
            };
            return Reflect.apply(originalThen, this, [
              bindContext(onFulfilled),
              bindContext(onRejected)
            ]);
          };
          Object.defineProperty(domainAwareThen, promisePatch, { value: true });
          Promise.prototype.then = domainAwareThen;
        }

      })();

      
      
      



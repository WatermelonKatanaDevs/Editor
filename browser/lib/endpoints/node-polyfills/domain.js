'use strict';

const runtimeBridge = require('editor:runtime-bridge');
const domainContext = runtimeBridge.domainContext;
const EventEmitter = require('events');

const CALLBACK_APIS = [
  'setTimeout',
  'setInterval',
  'setImmediate',
  'requestAnimationFrame',
  'requestIdleCallback',
  'queueMicrotask'
];

const DOMAIN_CALLBACK_PATCH = Symbol.for('watermelonkatanadevs.domain.callbackPatch');

function validateCallback(callback, argumentName = 'callback') {
  if (typeof callback !== 'function') {
    throw new TypeError('The "' + argumentName + '" argument must be of type function.');
  }
}

function markDomainCallback(boundCallback, domain, originalCallback) {
  Object.defineProperties(boundCallback, {
    domain: {
      value: domain,
      configurable: true
    },
    listener: {
      value: originalCallback,
      configurable: true
    }
  });

  return boundCallback;
}

function createDomainCallback(domain, callback, preservePromiseRejections = false) {
  validateCallback(callback);

  const boundCallback = preservePromiseRejections &&
      typeof domainContext.bindPromiseHandler === 'function'
    ? domainContext.bindPromiseHandler(domain, callback)
    : function(...args) {
      if (preservePromiseRejections) {
        return domainContext.runInScope(domain, callback, this, args);
      }

      return domainContext.invokeCallback(
        domain,
        callback,
        this,
        args,
        null,
        callback,
        true
      );
    };

  return markDomainCallback(boundCallback, domain, callback);
}

function installDomainCallbackPatches() {
  for (const apiName of CALLBACK_APIS) {
    const original = globalThis[apiName];

    if (typeof original !== 'function' || original[DOMAIN_CALLBACK_PATCH]) continue;

    const domainAwareCallbackApi = function(callback, ...args) {
      const domain = domainContext.active;

      if (!domain || typeof callback !== 'function') {
        return Reflect.apply(original, globalThis, [callback, ...args]);
      }

      const boundCallback = domain.bind(callback);
      return Reflect.apply(original, globalThis, [boundCallback, ...args]);
    };

    Object.defineProperty(domainAwareCallbackApi, DOMAIN_CALLBACK_PATCH, {
      value: true
    });
    Object.defineProperty(domainAwareCallbackApi, 'name', {
      value: original.name,
      configurable: true
    });

    globalThis[apiName] = domainAwareCallbackApi;
  }
}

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

    if (emitter === this) {
      throw new TypeError('A domain cannot be added to itself.');
    }

    if (emitter.domain && emitter.domain !== this) {
      emitter.domain.remove(emitter);
    }

    emitter.domain = this;

    if (!this.members.includes(emitter)) {
      this.members.push(emitter);
    }
  }

  remove(emitter) {
    const memberIndex = this.members.indexOf(emitter);

    if (memberIndex !== -1) {
      this.members.splice(memberIndex, 1);
    }

    if (emitter?.domain === this) {
      emitter.domain = null;
    }
  }

  bind(callback) {
    return createDomainCallback(this, callback);
  }

  bindPromiseHandler(callback) {
    // Promise reactions are explicitly bound so their callbacks enter this
    // domain, while thrown errors remain Promise rejections. Native Promise
    // behavior is left untouched; automatic propagation for arbitrary .then()
    // calls would require a global Promise.prototype.then replacement.
    return createDomainCallback(this, callback, true);
  }

  intercept(callback) {
    validateCallback(callback);

    const domain = this;
    const interceptedCallback = function(...args) {
      if (args[0] instanceof Error) {
        return domain._handleError(args[0], null, callback, false);
      }

      return domainContext.invokeCallback(
        domain,
        callback,
        this,
        args.slice(1),
        null,
        callback,
        true
      );
    };

    return markDomainCallback(interceptedCallback, domain, callback);
  }

  enter() {
    domainContext.enter(this);
  }

  exit() {
    domainContext.exit(this);
  }

  run(callback, ...args) {
    validateCallback(callback, 'fn');
    return domainContext.runInScope(this, callback, this, args);
  }

  _handleError(error, emitter = null, bound = null, thrown = false) {
    if (error instanceof Error) {
      if (error.domain === undefined) error.domain = this;
      if (emitter && error.domainEmitter === undefined) error.domainEmitter = emitter;
      if (bound && error.domainBound === undefined) error.domainBound = bound;
      if (error.domainThrown === undefined) error.domainThrown = !!thrown;
    }

    if (this.listenerCount('error') === 0) {
      throw error;
    }

    domainContext.runInScope(this, () => this.emit('error', error), this);
  }
}

const domainModule = {
  create() {
    return new Domain();
  },
  Domain
};

Object.defineProperty(domainModule, 'active', {
  enumerable: true,
  get() {
    return domainContext.active;
  }
});

installDomainCallbackPatches();

module.exports = domainModule;

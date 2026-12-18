'use strict';

const runtimeBridge = require('editor:runtime-bridge');
      function unsupportedBuiltin(name) {
        const error = new Error("The Node.js '" + name + "' module is not available in the browser runtime.");
        error.code = 'ERR_UNSUPPORTED_BUILTIN';
        error.module = name;
        return error;
      }
      module.exports = {
        createHook() { throw unsupportedBuiltin('async_hooks'); },
        executionAsyncId() { return runtimeBridge.asyncContext.currentResource?.asyncId() || 0; },
        triggerAsyncId() { return runtimeBridge.asyncContext.currentResource?.triggerAsyncId() || 0; },
        executionAsyncResource() { return runtimeBridge.asyncContext.currentResource || globalThis; },
        AsyncResource: runtimeBridge.asyncContext.AsyncResource,
        // AsyncLocalStorage is not implemented by the current Worker runtime.
        // Consumers that require async context propagation must not assume this
        // placeholder provides Node.js AsyncLocalStorage semantics.
        AsyncLocalStorage: class AsyncLocalStorage {
          constructor() { throw unsupportedBuiltin('async_hooks.AsyncLocalStorage'); }
        }
      };


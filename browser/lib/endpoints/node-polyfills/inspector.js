'use strict';
function unsupportedBuiltin(name) {
  const error = new Error("The Node.js '" + name + "' module is not available in the browser runtime.");
  error.code = 'ERR_UNSUPPORTED_BUILTIN';
  error.module = name;
  return error;
}
module.exports = {
  url: () => undefined,
  open() { throw unsupportedBuiltin('inspector.open'); },
  close() {},
  waitForDebugger() { throw unsupportedBuiltin('inspector.waitForDebugger'); },
  Session: class Session {
    connect() { throw unsupportedBuiltin('inspector.Session'); }
    disconnect() {}
    post(method, params, callback) {
      const error = unsupportedBuiltin('inspector.Session.post');
      if (callback) queueMicrotask(() => callback(error));
      else throw error;
    }
  }
};

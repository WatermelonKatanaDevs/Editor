'use strict';
function unsupportedBuiltin(name) {
  const error = new Error("The Node.js '" + name + "' module is not available in the browser runtime.");
  error.code = 'ERR_UNSUPPORTED_BUILTIN';
  error.module = name;
  return error;
}
module.exports = {
  isMaster: true, isPrimary: true, isWorker: false, worker: undefined,
  workers: Object.create(null),
  setupPrimary() { throw unsupportedBuiltin('cluster.setupPrimary'); },
  setupMaster() { throw unsupportedBuiltin('cluster.setupMaster'); },
  fork() { throw unsupportedBuiltin('cluster.fork'); },
  disconnect(callback) { callback?.(); }
};

'use strict';
function unsupportedModuleError(moduleName, operation) {
  const error = new Error(moduleName + (operation ? '.' + operation : '') + ' is unavailable in the browser runtime.');
  error.code = 'ERR_UNSUPPORTED_NODE_API';
  error.module = moduleName;
  return error;
}
module.exports = {
  connect() { throw unsupportedModuleError('http2', 'connect'); },
  createServer() { throw unsupportedModuleError('http2', 'createServer'); },
  createSecureServer() { throw unsupportedModuleError('http2', 'createSecureServer'); },
  constants: {}
};

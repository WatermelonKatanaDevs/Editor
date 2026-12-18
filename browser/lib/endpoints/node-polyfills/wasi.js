'use strict';
function unsupportedModuleError(moduleName, operation) {
  const error = new Error(moduleName + (operation ? '.' + operation : '') + ' is unavailable in the browser runtime.');
  error.code = 'ERR_UNSUPPORTED_NODE_API';
  error.module = moduleName;
  return error;
}
module.exports = {
  WASI: class WASI {
    constructor() { throw unsupportedModuleError('wasi', 'WASI'); }
  }
};

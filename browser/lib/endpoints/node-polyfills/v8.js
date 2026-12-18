'use strict';
function unsupportedModuleError(moduleName, operation) {
  const error = new Error(moduleName + (operation ? '.' + operation : '') + ' is unavailable in the browser runtime.');
  error.code = 'ERR_UNSUPPORTED_NODE_API';
  error.module = moduleName;
  return error;
}
module.exports = {
  cachedDataVersionTag() { throw unsupportedModuleError('v8', 'cachedDataVersionTag'); },
  getHeapStatistics() { throw unsupportedModuleError('v8', 'getHeapStatistics'); },
  getHeapSpaceStatistics() { throw unsupportedModuleError('v8', 'getHeapSpaceStatistics'); },
  getHeapCodeStatistics() { throw unsupportedModuleError('v8', 'getHeapCodeStatistics'); },
  serialize() { throw unsupportedModuleError('v8', 'serialize'); },
  deserialize() { throw unsupportedModuleError('v8', 'deserialize'); },
  setFlagsFromString() { throw unsupportedModuleError('v8', 'setFlagsFromString'); },
  writeHeapSnapshot() { throw unsupportedModuleError('v8', 'writeHeapSnapshot'); },
  promiseHooks: {
    createHook() { throw unsupportedModuleError('v8.promiseHooks', 'createHook'); },
    onInit() { throw unsupportedModuleError('v8.promiseHooks', 'onInit'); },
    onBefore() { throw unsupportedModuleError('v8.promiseHooks', 'onBefore'); },
    onAfter() { throw unsupportedModuleError('v8.promiseHooks', 'onAfter'); },
    onSettled() { throw unsupportedModuleError('v8.promiseHooks', 'onSettled'); }
  }
};

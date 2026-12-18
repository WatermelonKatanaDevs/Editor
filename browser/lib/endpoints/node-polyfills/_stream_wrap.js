'use strict';

const moduleName = '_stream_wrap';

require('process').emitWarning(
  'The _stream_wrap module is deprecated.',
  'DeprecationWarning',
  'DEP0125'
);

function unsupported(operation) {
  const error = new Error(
    "The Node.js builtin '" + moduleName + "'." + operation +
    " is unavailable in this browser runtime."
  );
  error.code = 'ERR_UNSUPPORTED_BUILTIN';
  error.module = moduleName;
  throw error;
}

function unsupportedMethod(operation) {
  return function() {
    return unsupported(operation);
  };
}

let shim;
shim = new Proxy(function unsupportedBuiltin() {
  return unsupported('call');
}, {
  get(target, property, receiver) {
    if (property === 'then') return undefined;
    if (property === 'default') return shim;
    if (property === Symbol.toStringTag) return 'UnsupportedBuiltin';
    if (property === 'name') return moduleName;
    if (Reflect.has(target, property)) return Reflect.get(target, property, receiver);
    if (typeof property === 'symbol') return undefined;
    return unsupportedMethod(String(property));
  },
  apply() {
    return unsupported('call');
  },
  construct() {
    return unsupported('construct');
  }
});

module.exports = shim;

'use strict';
function unsupportedBuiltin(name) {
  const error = new Error("The Node.js '" + name + "' module is not available in the browser runtime.");
  error.code = 'ERR_UNSUPPORTED_BUILTIN';
  error.module = name;
  return error;
}
module.exports = {
  start() { throw unsupportedBuiltin('repl.start'); }
};

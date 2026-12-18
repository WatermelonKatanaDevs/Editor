'use strict';

function createUnsupportedError(reporter) {
  const error = new Error(
    "The Node.js 'node:test/reporters' reporter '" + reporter +
    "' requires the native test runner, which is unavailable in this browser runtime."
  );
  error.code = 'ERR_UNSUPPORTED_BUILTIN';
  error.module = 'test/reporters';
  return error;
}

function createUnsupportedReporter(name) {
  const reporter = function unsupportedReporter() {
    throw createUnsupportedError(name);
  };
  Object.defineProperty(reporter, 'name', {
    configurable: true,
    value: name
  });
  return reporter;
}

module.exports = {
  dot: createUnsupportedReporter('dot'),
  junit: createUnsupportedReporter('junit'),
  spec: createUnsupportedReporter('spec'),
  tap: createUnsupportedReporter('tap'),
  lcov: createUnsupportedReporter('lcov')
};

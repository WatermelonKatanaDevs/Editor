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

let dot;
let junit;
let tap;

Object.defineProperties(module.exports, {
  dot: {
    configurable: true,
    enumerable: true,
    get() {
      dot ??= createUnsupportedReporter('dot');
      return dot;
    }
  },
  junit: {
    configurable: true,
    enumerable: true,
    get() {
      junit ??= createUnsupportedReporter('junit');
      return junit;
    }
  },
  spec: {
    configurable: true,
    enumerable: true,
    value: createUnsupportedReporter('spec')
  },
  tap: {
    configurable: true,
    enumerable: true,
    get() {
      tap ??= createUnsupportedReporter('tap');
      return tap;
    }
  },
  lcov: {
    configurable: true,
    enumerable: true,
    value: createUnsupportedReporter('lcov')
  }
});

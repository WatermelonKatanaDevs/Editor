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

class DotReporter {
  constructor() {
    throw createUnsupportedError('dot');
  }
}

class JUnitReporter {
  constructor() {
    throw createUnsupportedError('junit');
  }
}

class TapReporter {
  constructor() {
    throw createUnsupportedError('tap');
  }
}

function spec() {
  throw createUnsupportedError('spec');
}

function lcov() {
  throw createUnsupportedError('lcov');
}

module.exports = {
  dot: DotReporter,
  junit: JUnitReporter,
  spec,
  tap: TapReporter,
  lcov
};

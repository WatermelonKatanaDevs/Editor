'use strict';

function createUnsupportedError(feature) {
  const error = new Error(
    "The Node.js 'node:test' feature '" + feature +
    "' is not supported by this browser runtime."
  );
  error.code = 'ERR_UNSUPPORTED_BUILTIN';
  error.module = 'test';
  return error;
}

function createUnsupportedFunction(feature) {
  const unsupported = (...args) => {
    throw createUnsupportedError(feature);
  };
  Object.defineProperty(unsupported, 'name', {
    configurable: true,
    value: feature.split('.').pop()
  });
  return unsupported;
}

function createUnsupportedObject(feature) {
  return new Proxy(Object.create(null), {
    get(target, property) {
      if (property === 'then') return undefined;
      if (property === Symbol.toStringTag) return 'UnsupportedTestAPI';
      if (typeof property === 'symbol') return undefined;
      if (property === 'timers') return createUnsupportedObject(feature + '.timers');
      return createUnsupportedFunction(feature + '.' + property);
    }
  });
}

const test = createUnsupportedFunction('test');
const suite = createUnsupportedFunction('suite');

for (const [name, target] of [
  ['test', test],
  ['suite', suite]
]) {
  for (const modifier of ['skip', 'todo', 'only']) {
    target[modifier] = createUnsupportedFunction(name + '.' + modifier);
  }
}

const mock = createUnsupportedObject('mock');
const snapshot = {
  setDefaultSnapshotSerializers: createUnsupportedFunction('snapshot.setDefaultSnapshotSerializers'),
  setResolveSnapshotPath: createUnsupportedFunction('snapshot.setResolveSnapshotPath')
};
const assert = {
  register: createUnsupportedFunction('assert.register')
};

Object.assign(test, {
  after: createUnsupportedFunction('after'),
  afterEach: createUnsupportedFunction('afterEach'),
  before: createUnsupportedFunction('before'),
  beforeEach: createUnsupportedFunction('beforeEach'),
  describe: suite,
  it: test,
  run: createUnsupportedFunction('run'),
  suite,
  test
});

Object.defineProperties(test, {
  mock: {
    configurable: true,
    enumerable: true,
    get() {
      return mock;
    }
  },
  snapshot: {
    configurable: true,
    enumerable: true,
    get() {
      return snapshot;
    }
  },
  assert: {
    configurable: true,
    enumerable: true,
    get() {
      return assert;
    }
  }
});

module.exports = test;

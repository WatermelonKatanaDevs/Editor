'use strict';

const processObject = require('process');
const assert = require('assert');

const ROOT = {
  name: '',
  parent: null,
  hooks: { before: [], after: [], beforeEach: [], afterEach: [] },
  tests: []
};

let activeSuite = null;
let runPromise = null;
let runStarted = false;
let runFinished = false;
let autoRunScheduled = false;
let hasOnlyRootTests = false;
let nextTestId = 1;

class TestControl extends Error {
  constructor(kind, reason) {
    super(reason || kind);
    this.name = 'TestControl';
    this.kind = kind;
  }
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function normalizeArguments(name, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  } else if (options == null) {
    options = {};
  }

  if (typeof name !== 'string') {
    throw new TypeError('The \"name\" argument must be of type string.');
  }
  if (typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('The \"options\" argument must be an object.');
  }
  if (callback !== undefined && typeof callback !== 'function') {
    throw new TypeError('The \"fn\" argument must be of type function.');
  }

  return { name, options, callback };
}

function createTestNode(kind, name, options, callback) {
  const completion = createDeferred();
  return {
    id: nextTestId++,
    kind,
    name,
    options,
    callback,
    hooks: { before: [], after: [], beforeEach: [], afterEach: [] },
    childPromises: [],
    childNodes: [],
    beforePromise: null,
    completion,
    only: !!options.only,
    skip: options.skip || false,
    todo: options.todo || false
  };
}

function createUnsupportedError(feature) {
  const error = new Error(
    "The Node.js 'node:test' feature '" + feature +
    "' is not supported by this browser test runner."
  );
  error.code = 'ERR_UNSUPPORTED_BUILTIN';
  error.module = 'test';
  return error;
}

function createUnsupportedFunction(feature) {
  return function unsupportedTestFeature() {
    throw createUnsupportedError(feature);
  };
}

function createUnsupportedObject(feature) {
  return new Proxy(Object.create(null), {
    get(target, property) {
      if (property === 'then') return undefined;
      if (property === Symbol.toStringTag) return 'UnsupportedTestAPI';
      if (typeof property === 'symbol') return undefined;
      if (property === 'timers') return createUnsupportedObject(feature + '.timers');
      return createUnsupportedFunction(feature + '.' + String(property));
    }
  });
}

const mock = createUnsupportedObject('mock');
const snapshot = {
  setDefaultSnapshotSerializers: createUnsupportedFunction('snapshot.setDefaultSnapshotSerializers'),
  setResolveSnapshotPath: createUnsupportedFunction('snapshot.setResolveSnapshotPath')
};

function registerHook(name, callback) {
  if (typeof callback !== 'function') {
    throw new TypeError('The hook callback must be a function.');
  }
  const owner = activeSuite || ROOT;
  owner.hooks[name].push(callback);
  return callback;
}

function getAncestorSuites(node) {
  const ancestors = [];
  let current = node.parent;
  while (current && current !== ROOT) {
    ancestors.unshift(current);
    current = current.parent;
  }
  return ancestors;
}

function hasOnlyInTree(node) {
  if (node.only) return true;
  return node.childNodes.some(hasOnlyInTree);
}

function shouldRunNode(node, ancestors) {
  if (!hasOnlyRootTests) return true;
  return node.only || ancestors.some(ancestor => ancestor.only) ||
    hasOnlyInTree(node);
}

function writeLine(value) {
  const output = processObject.stdout;
  if (output && typeof output.write === 'function') {
    output.write(String(value) + '\n');
  } else {
    console.log(value);
  }
}

function createContext(node, ancestors) {
  const controller = new AbortController();
  const context = {
    name: node.name,
    signal: controller.signal,
    assert,
    test(name, options, callback) {
      return registerNestedTest(node, ancestors, 'test', name, options, callback);
    },
    it(name, options, callback) {
      return registerNestedTest(node, ancestors, 'test', name, options, callback);
    },
    suite(name, options, callback) {
      return registerNestedTest(node, ancestors, 'suite', name, options, callback);
    },
    skip(reason) {
      throw new TestControl('skip', reason);
    },
    todo(reason) {
      throw new TestControl('todo', reason);
    },
    diagnostic(message) {
      writeLine('# ' + String(message));
    },
    mock
  };
  return context;
}

function registerNestedTest(parent, ancestors, kind, name, options, callback) {
  const normalized = normalizeArguments(name, options, callback);
  const node = createTestNode(kind, normalized.name, normalized.options, normalized.callback);
  node.parent = parent;
  parent.childNodes.push(node);
  const promise = runTestNode(node, [...ancestors, ...(parent.kind === 'suite' ? [parent] : [])]);
  parent.childPromises.push(promise);
  return promise;
}

async function runHooks(hooks, context) {
  for (const hook of hooks) await hook(context);
}

function ensureSuiteBeforeHooks(suite) {
  if (!suite.beforePromise) {
    suite.beforePromise = runHooks(
      suite.hooks.before,
      createContext(suite, getAncestorSuites(suite))
    );
  }
  return suite.beforePromise;
}

async function runTestNode(node, ancestors = []) {
  const startedAt = Date.now();
  const parentSuites = ancestors;
  const context = createContext(node, parentSuites);
  const result = {
    id: node.id,
    name: node.name,
    kind: node.kind,
    status: 'passed',
    duration: 0,
    error: null,
    reason: '',
    children: []
  };

  if (!shouldRunNode(node, parentSuites)) {
    result.status = 'skipped';
    result.reason = 'filtered by only';
    result.duration = Date.now() - startedAt;
    node.completion.resolve(result);
    return result;
  }

  if (node.skip) {
    result.status = 'skipped';
    result.reason = typeof node.skip === 'string' ? node.skip : 'skipped';
    result.duration = Date.now() - startedAt;
    node.completion.resolve(result);
    return result;
  }

  if (node.todo && !node.callback) {
    result.status = 'todo';
    result.reason = typeof node.todo === 'string' ? node.todo : 'todo';
    result.duration = Date.now() - startedAt;
    node.completion.resolve(result);
    return result;
  }

  try {
    for (const suite of parentSuites) {
      await ensureSuiteBeforeHooks(suite);
    }
    if (node.kind === 'test') {
      await runHooks(ROOT.hooks.beforeEach, context);
      for (const suite of parentSuites) {
        await runHooks(suite.hooks.beforeEach, context);
      }
    }
    if (node.kind === 'suite') {
      const previousSuite = activeSuite;
      let suiteError = null;
      activeSuite = node;
      try {
        if (node.callback) await node.callback(context);
        await ensureSuiteBeforeHooks(node);
        if (node.childPromises.length) {
          result.children.push(...await Promise.all(node.childPromises));
        }
      } catch (error) {
        suiteError = error;
      } finally {
        activeSuite = previousSuite;
        try {
          await runHooks(node.hooks.after, context);
        } catch (error) {
          if (!suiteError) suiteError = error;
        }
      }
      if (suiteError) throw suiteError;
    } else if (node.callback) {
      const previousSuite = activeSuite;
      if (node.parent && node.parent.kind === 'suite') activeSuite = node.parent;
      try {
        await node.callback(context);
      } finally {
        activeSuite = previousSuite;
      }
      if (node.childPromises.length) {
        result.children.push(...await Promise.all(node.childPromises));
      }
    }
  } catch (error) {
    if (error instanceof TestControl) {
      result.status = error.kind === 'todo' ? 'todo' : 'skipped';
      result.reason = error.message;
    } else {
      result.status = node.todo ? 'todo' : 'failed';
      result.error = error;
    }
  } finally {
    if (node.kind === 'test') {
      for (const suite of parentSuites.slice().reverse()) {
        try {
          await runHooks(suite.hooks.afterEach, context);
        } catch (error) {
          if (result.status !== 'failed') {
            result.status = 'failed';
            result.error = error;
          }
        }
      }
      try {
        await runHooks(ROOT.hooks.afterEach, context);
      } catch (error) {
        if (result.status !== 'failed') {
          result.status = 'failed';
          result.error = error;
        }
      }
    }
    result.duration = Math.max(0, Date.now() - startedAt);
  }

  if (result.children.some(child => child.status === 'failed')) {
    result.status = node.todo ? 'todo' : 'failed';
    if (!result.error) result.error = result.children.find(child => child.status === 'failed').error;
  }
  node.completion.resolve(result);
  return result;
}

function scheduleAutoRun() {
  if (autoRunScheduled || runStarted || runFinished) return;
  autoRunScheduled = true;
  queueMicrotask(() => {
    autoRunScheduled = false;
    if (!runStarted && ROOT.tests.length) {
      runTests().catch(error => {
        writeLine('# Test runner failed: ' + (error?.stack || error?.message || String(error)));
      });
    }
  });
}

async function runTests(options = {}) {
  if (runPromise) return runPromise;
  runStarted = true;
  runPromise = (async () => {
    const results = [];
    const startedAt = Date.now();
    let rootFailure = null;

    writeLine('TAP version 13');

    try {
      await runHooks(ROOT.hooks.before, createContext({ name: '<before>' }, []));
    } catch (error) {
      rootFailure = error;
      results.push({
        id: nextTestId++,
        name: 'before hook',
        kind: 'test',
        status: 'failed',
        duration: 0,
        error,
        reason: '',
        children: []
      });
    }

    for (let index = 0; index < ROOT.tests.length; index++) {
      const node = ROOT.tests[index];
      results.push(await runTestNode(node, []));
    }

    try {
      await runHooks(ROOT.hooks.after, createContext({ name: '<after>' }, []));
    } catch (error) {
      results.push({
        id: nextTestId++,
        name: 'after hook',
        kind: 'test',
        status: 'failed',
        duration: 0,
        error,
        reason: '',
        children: []
      });
    }

    let testCount = 0;
    let failedCount = 0;
    let skippedCount = 0;
    let todoCount = 0;

    function report(result, depth = 0) {
      for (const child of result.children) report(child, depth + 1);
      testCount++;
      const indent = '  '.repeat(depth);
      const number = testCount;
      const label = result.name ? ' - ' + result.name : '';
      if (result.status === 'failed') {
        failedCount++;
        writeLine(indent + 'not ok ' + number + label);
        const message = result.error?.stack || result.error?.message || String(result.error || 'Test failed.');
        for (const line of String(message).split('\n')) writeLine(indent + '  # ' + line);
      } else if (result.status === 'skipped') {
        skippedCount++;
        writeLine(indent + 'ok ' + number + label + ' # SKIP ' + (result.reason || 'skipped'));
      } else if (result.status === 'todo') {
        todoCount++;
        writeLine(indent + 'not ok ' + number + label + ' # TODO ' + (result.reason || 'todo'));
      } else {
        writeLine(indent + 'ok ' + number + label);
      }
    }

    for (const result of results) report(result);
    const passedCount = testCount - failedCount - skippedCount - todoCount;
    writeLine('1..' + testCount);
    writeLine('# tests ' + testCount);
    writeLine('# pass ' + passedCount);
    writeLine('# fail ' + failedCount);
    writeLine('# skipped ' + skippedCount);
    writeLine('# todo ' + todoCount);
    writeLine('# duration_ms ' + Math.max(0, Date.now() - startedAt));

    if (failedCount && processObject) processObject.exitCode = 1;
    runFinished = true;

    const summary = {
      ok: failedCount === 0,
      tests: testCount,
      passed: passedCount,
      failed: failedCount,
      skipped: skippedCount,
      todo: todoCount,
      duration: Math.max(0, Date.now() - startedAt),
      results
    };

    if (rootFailure && options.throwOnHookError) throw rootFailure;
    return summary;
  })();

  return runPromise;
}

function registerTest(kind, name, options, callback) {
  const normalized = normalizeArguments(name, options, callback);
  const node = createTestNode(kind, normalized.name, normalized.options, normalized.callback);
  node.parent = activeSuite || ROOT;

  if (activeSuite) {
    activeSuite.childNodes.push(node);
    const ancestors = getAncestorSuites(activeSuite);
    const promise = runTestNode(node, [...ancestors, activeSuite]);
    activeSuite.childPromises.push(promise);
    return promise;
  }

  ROOT.tests.push(node);
  if (node.only) hasOnlyRootTests = true;
  scheduleAutoRun();

  if (runFinished) {
    runFinished = false;
    runPromise = null;
    return runTestNode(node, []);
  }

  return node.completion.promise;
}

function test(name, options, callback) {
  return registerTest('test', name, options, callback);
}

function suite(name, options, callback) {
  return registerTest('suite', name, options, callback);
}

test.skip = function skip(name, options, callback) {
  const normalized = normalizeArguments(name, options, callback);
  return registerTest('test', normalized.name, { ...normalized.options, skip: normalized.options.skip || true }, normalized.callback);
};
test.todo = function todo(name, options, callback) {
  const normalized = normalizeArguments(name, options, callback);
  return registerTest('test', normalized.name, { ...normalized.options, todo: normalized.options.todo || true }, normalized.callback);
};
test.only = function only(name, options, callback) {
  const normalized = normalizeArguments(name, options, callback);
  return registerTest('test', normalized.name, { ...normalized.options, only: true }, normalized.callback);
};

suite.skip = function skip(name, options, callback) {
  const normalized = normalizeArguments(name, options, callback);
  return registerTest('suite', normalized.name, { ...normalized.options, skip: normalized.options.skip || true }, normalized.callback);
};
suite.todo = function todo(name, options, callback) {
  const normalized = normalizeArguments(name, options, callback);
  return registerTest('suite', normalized.name, { ...normalized.options, todo: normalized.options.todo || true }, normalized.callback);
};
suite.only = function only(name, options, callback) {
  const normalized = normalizeArguments(name, options, callback);
  return registerTest('suite', normalized.name, { ...normalized.options, only: true }, normalized.callback);
};

test.test = test;
test.it = test;
test.describe = suite;
test.suite = suite;
test.before = callback => registerHook('before', callback);
test.after = callback => registerHook('after', callback);
test.beforeEach = callback => registerHook('beforeEach', callback);
test.afterEach = callback => registerHook('afterEach', callback);
test.run = runTests;
test.mock = mock;
test.snapshot = snapshot;
test.assert = assert;

suite.test = test;
suite.it = test;
suite.describe = suite;
suite.suite = suite;
suite.before = test.before;
suite.after = test.after;
suite.beforeEach = test.beforeEach;
suite.afterEach = test.afterEach;

module.exports = test;

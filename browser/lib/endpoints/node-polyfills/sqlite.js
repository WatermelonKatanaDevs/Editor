'use strict';

function createUnsupportedError(operation) {
  const error = new Error(
    "The Node.js 'node:sqlite' operation '" + operation +
    "' requires native SQLite support, which is unavailable in this browser runtime."
  );
  error.code = 'ERR_UNSUPPORTED_BUILTIN';
  error.module = 'sqlite';
  return error;
}

function createUnsupportedMethod(operation) {
  return function unsupportedSqliteOperation() {
    throw createUnsupportedError(operation);
  };
}

class DatabaseSync {
  constructor() {
    throw createUnsupportedError('DatabaseSync');
  }

  open() { throw createUnsupportedError('DatabaseSync.open'); }
  close() { throw createUnsupportedError('DatabaseSync.close'); }
  prepare() { throw createUnsupportedError('DatabaseSync.prepare'); }
  exec() { throw createUnsupportedError('DatabaseSync.exec'); }
  function() { throw createUnsupportedError('DatabaseSync.function'); }
  location() { throw createUnsupportedError('DatabaseSync.location'); }
  aggregate() { throw createUnsupportedError('DatabaseSync.aggregate'); }
  createSession() { throw createUnsupportedError('DatabaseSync.createSession'); }
  applyChangeset() { throw createUnsupportedError('DatabaseSync.applyChangeset'); }
  enableLoadExtension() { throw createUnsupportedError('DatabaseSync.enableLoadExtension'); }
  loadExtension() { throw createUnsupportedError('DatabaseSync.loadExtension'); }

  get isOpen() {
    throw createUnsupportedError('DatabaseSync.isOpen');
  }

  get isTransaction() {
    throw createUnsupportedError('DatabaseSync.isTransaction');
  }
}

class StatementSync {
  constructor() {
    throw createUnsupportedError('StatementSync');
  }

  iterate() { throw createUnsupportedError('StatementSync.iterate'); }
  all() { throw createUnsupportedError('StatementSync.all'); }
  get() { throw createUnsupportedError('StatementSync.get'); }
  run() { throw createUnsupportedError('StatementSync.run'); }
  columns() { throw createUnsupportedError('StatementSync.columns'); }
  setAllowBareNamedParameters() {
    throw createUnsupportedError('StatementSync.setAllowBareNamedParameters');
  }
  setAllowUnknownNamedParameters() {
    throw createUnsupportedError('StatementSync.setAllowUnknownNamedParameters');
  }
  setReadBigInts() {
    throw createUnsupportedError('StatementSync.setReadBigInts');
  }
  setReturnArrays() {
    throw createUnsupportedError('StatementSync.setReturnArrays');
  }

  get sourceSQL() {
    throw createUnsupportedError('StatementSync.sourceSQL');
  }

  get expandedSQL() {
    throw createUnsupportedError('StatementSync.expandedSQL');
  }
}

if (typeof Symbol.dispose === 'symbol') {
  Object.defineProperty(DatabaseSync.prototype, Symbol.dispose, {
    configurable: true,
    value: createUnsupportedMethod('DatabaseSync[Symbol.dispose]')
  });
}

function backup() {
  return Promise.reject(createUnsupportedError('backup'));
}

const constants = {
  SQLITE_CHANGESET_OMIT: 0,
  SQLITE_CHANGESET_REPLACE: 1,
  SQLITE_CHANGESET_ABORT: 2,
  SQLITE_CHANGESET_DATA: 1,
  SQLITE_CHANGESET_NOTFOUND: 2,
  SQLITE_CHANGESET_CONFLICT: 3,
  SQLITE_CHANGESET_CONSTRAINT: 4,
  SQLITE_CHANGESET_FOREIGN_KEY: 5
};

module.exports = {
  DatabaseSync,
  StatementSync,
  constants,
  backup
};

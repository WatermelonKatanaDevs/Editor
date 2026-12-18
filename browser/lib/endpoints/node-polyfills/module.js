'use strict';

const runtimeBridge = require('editor:runtime-bridge');
const moduleSystem = runtimeBridge.moduleSystem;

class Module {
  constructor(id = '') {
    this.id = id;
    this.filename = id;
    this.exports = {};
    this.loaded = false;
    this.children = [];
    this.parent = null;
    this.paths = [];
  }

  require(specifier) {
    return moduleSystem.createRequire(this.filename)(specifier);
  }
}

module.exports = {
  createRequire(filename) {
    return moduleSystem.createRequire(filename);
  },
  isBuiltin(specifier) {
    return moduleSystem.isBuiltin(specifier);
  },
  builtinModules: moduleSystem.builtinModules,
  syncBuiltinESMExports() {},
  Module
};

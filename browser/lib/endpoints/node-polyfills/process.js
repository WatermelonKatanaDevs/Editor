'use strict';

const EventEmitter = require('events');
const { Readable, Writable } = require('stream');
const { Buffer } = require('buffer');
const runtimeBridge = require('editor:runtime-bridge');

class TerminalInput extends Readable {
  constructor() {
    super();
    this.isTTY = true;
    this.isRaw = false;
    this._pendingRead = null;
  }

  _read() {
    if (this._pendingRead || this.destroyed) return;
    if (this.readableFlowing === false) {
      if (this._readableState) this._readableState.reading = false;
      return;
    }

    const controller = new AbortController();
    this._pendingRead = controller;

    runtimeBridge.terminal.readLine({ signal: controller.signal }).then(
      line => {
        if (this._pendingRead !== controller) return;
        this._pendingRead = null;
        if (!this.destroyed) this.push(String(line ?? '') + '\n');
      },
      error => {
        if (this._pendingRead === controller) this._pendingRead = null;
        if (this.destroyed) return;

        if (this._readableState) this._readableState.reading = false;
        if (error?.name !== 'AbortError') {
          this.destroy(error);
        } else if (this.readableFlowing !== false) {
          queueMicrotask(() => this._read());
        }
      }
    );
  }

  pause() {
    this._pendingRead?.abort();
    return super.pause();
  }

  _destroy(error, callback) {
    this._pendingRead?.abort();
    this._pendingRead = null;
    callback(error);
  }

  setRawMode(value) {
    this.isRaw = !!value;
    return this;
  }
}

class TerminalOutput extends Writable {
  constructor(stream) {
    super();
    this.channel = stream;
    this.isTTY = true;
    this.columns = 80;
    this.rows = 24;
    this.editorTerminalStream = true;
  }

  _write(chunk, encoding, callback) {
    try {
      const text = typeof chunk === 'string'
        ? chunk
        : Buffer.from(chunk).toString(encoding && encoding !== 'buffer' ? encoding : 'utf8');
      runtimeBridge.terminal.write(text, this.channel);
      callback();
    } catch (error) {
      callback(error);
    }
  }
}

function setFallback(target, property, value) {
  if (target[property] == null) target[property] = value;
}

function setFunctionFallback(target, property, implementation) {
  if (typeof target[property] !== 'function') {
    target[property] = implementation;
  }
}

function initializeEventEmitter(target) {
  if (typeof target.on === 'function' && typeof target.emit === 'function') return;

  EventEmitter.call(target);

  for (const property of Object.getOwnPropertyNames(EventEmitter.prototype)) {
    if (property === 'constructor' || typeof target[property] === 'function') continue;

    Object.defineProperty(target, property, {
      configurable: true,
      enumerable: false,
      writable: true,
      value: EventEmitter.prototype[property]
    });
  }
}

const existingProcess = globalThis.process;
const hasExistingProcess = existingProcess !== null &&
  (typeof existingProcess === 'object' || typeof existingProcess === 'function');
const processObject = hasExistingProcess ? existingProcess : {};

setFallback(processObject, 'argv', ['node', 'index.js']);
setFallback(processObject, 'execArgv', []);
setFallback(processObject, 'execPath', '/usr/bin/node');
setFallback(processObject, 'pid', 1);
setFallback(processObject, 'title', 'node');
setFallback(processObject, 'arch', 'x64');
// Match the version used for the audited builtin compatibility baseline.
processObject.version = 'v22.24.0';
const processVersions = processObject.versions && typeof processObject.versions === 'object'
  ? processObject.versions
  : {};
processVersions.node = '22.24.0';
setFallback(processVersions, 'v8', 'browser');
setFallback(processVersions, 'modules', '0');
processObject.versions = processVersions;
setFallback(processObject, 'release', { name: 'node' });
setFallback(processObject, 'browser', true);
setFallback(processObject, 'exitCode', 0);

setFunctionFallback(processObject, 'uptime', () =>
  (globalThis.performance?.now?.() || 0) / 1000
);

if (typeof processObject.hrtime !== 'function') {
  const hrtime = function(previous) {
    const nanoseconds = Math.floor((globalThis.performance?.now?.() || 0) * 1e6);
    const current = [Math.floor(nanoseconds / 1e9), nanoseconds % 1e9];
    if (!previous) return current;

    let seconds = current[0] - previous[0];
    let remainder = current[1] - previous[1];
    if (remainder < 0) {
      seconds--;
      remainder += 1e9;
    }
    return [seconds, remainder];
  };
  hrtime.bigint = () => BigInt(Math.floor((globalThis.performance?.now?.() || 0) * 1e6));
  processObject.hrtime = hrtime;
} else {
  setFunctionFallback(processObject.hrtime, 'bigint', () =>
    BigInt(Math.floor((globalThis.performance?.now?.() || 0) * 1e6))
  );
}

setFunctionFallback(processObject, 'memoryUsage', () => ({
  rss: 0,
  heapTotal: 0,
  heapUsed: 0,
  external: 0,
  arrayBuffers: 0
}));
setFunctionFallback(processObject, 'cpuUsage', () => ({ user: 0, system: 0 }));
setFunctionFallback(processObject, 'emitWarning', warning => console.warn(warning));
setFunctionFallback(processObject, 'umask', () => 0);
setFunctionFallback(processObject, 'getuid', () => 0);
setFunctionFallback(processObject, 'getgid', () => 0);
setFunctionFallback(processObject, 'geteuid', () => 0);
setFunctionFallback(processObject, 'getegid', () => 0);
setFunctionFallback(processObject, 'getgroups', () => []);
setFunctionFallback(processObject, 'binding', name => {
  const error = new Error("process.binding('" + name + "') is not supported by this browser runtime.");
  error.code = 'ERR_UNKNOWN_BUILTIN_MODULE';
  throw error;
});

setFunctionFallback(processObject, 'nextTick', (callback, ...args) => {
  if (typeof callback !== 'function') {
    throw new TypeError('The "callback" argument must be of type function.');
  }
  globalThis.queueMicrotask(() => Reflect.apply(callback, undefined, args));
});

  // Builtin assets are preloaded before user code runs. Keep this lookup
  // synchronous so callers never trigger network or asynchronous loading.
  setFunctionFallback(processObject, 'getBuiltinModule', specifier =>
    runtimeBridge.moduleSystem.getBuiltinModule(specifier)
  );

setFunctionFallback(processObject, 'exit', code => {
  processObject.exitCode = Number(code) || 0;
  processObject.emit?.('exit', processObject.exitCode);
});

initializeEventEmitter(processObject);

if (!processObject.stdin || typeof processObject.stdin.on !== 'function') {
  processObject.stdin = new TerminalInput();
}
if (!processObject.stdout || typeof processObject.stdout.write !== 'function') {
  processObject.stdout = new TerminalOutput('stdout');
}
if (!processObject.stderr || typeof processObject.stderr.write !== 'function') {
  processObject.stderr = new TerminalOutput('stderr');
}

if (!hasExistingProcess) {
  globalThis.process = processObject;
}

module.exports = processObject;

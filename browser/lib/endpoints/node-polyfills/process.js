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

const processObject = globalThis.process || {};
processObject.argv ||= ['node', 'index.js'];
processObject.execArgv ||= [];
processObject.execPath ||= '/usr/bin/node';
processObject.pid ||= 1;
processObject.title ||= 'node';
processObject.arch ||= 'x64';
processObject.version ||= 'v22.0.0';
processObject.versions ||= { node: '22.0.0', v8: 'browser', modules: '0' };
processObject.release ||= { name: 'node' };
processObject.browser = true;
processObject.exitCode ??= 0;
processObject.uptime ||= () => (globalThis.performance?.now?.() || 0) / 1000;
processObject.hrtime ||= function(previous) {
  const nanoseconds = Math.floor((globalThis.performance?.now?.() || 0) * 1e6);
  const current = [Math.floor(nanoseconds / 1e9), nanoseconds % 1e9];
  if (!previous) return current;
  let seconds = current[0] - previous[0];
  let remainder = current[1] - previous[1];
  if (remainder < 0) { seconds--; remainder += 1e9; }
  return [seconds, remainder];
};
processObject.hrtime.bigint ||= () => BigInt(Math.floor((globalThis.performance?.now?.() || 0) * 1e6));
processObject.memoryUsage ||= () => ({ rss:0, heapTotal:0, heapUsed:0, external:0, arrayBuffers:0 });
processObject.cpuUsage ||= () => ({ user:0, system:0 });
processObject.emitWarning ||= warning => console.warn(warning);
processObject.umask ||= () => 0;
processObject.getuid ||= () => 0;
processObject.getgid ||= () => 0;
processObject.geteuid ||= () => 0;
processObject.getegid ||= () => 0;
processObject.getgroups ||= () => [];
processObject.exit ||= code => { processObject.exitCode = Number(code) || 0; processObject.emit?.('exit', processObject.exitCode); };
processObject.binding ||= name => {
  const error = new Error("process.binding('" + name + "') is not supported by this browser runtime.");
  error.code = 'ERR_UNKNOWN_BUILTIN_MODULE';
  throw error;
};
processObject.nextTick = (callback, ...args) => queueMicrotask(() => callback(...args));

if (typeof processObject.on !== 'function') {
  EventEmitter.call(processObject);
  Object.setPrototypeOf(processObject, EventEmitter.prototype);
}

if (!processObject.stdin || typeof processObject.stdin.on !== 'function') {
  processObject.stdin = new TerminalInput();
}
if (!processObject.stdout?.editorTerminalStream) {
  processObject.stdout = new TerminalOutput('stdout');
}
if (!processObject.stderr?.editorTerminalStream) {
  processObject.stderr = new TerminalOutput('stderr');
}

globalThis.process = processObject;

module.exports = processObject;

'use strict';

      // The browser cannot launch operating-system processes. Keep Node's method
      // surface, but reject operations rather than fabricating successful processes.
      const finalChildProcess = {};
      const ChildEventEmitter = require('events');
      const ChildReadable = require('stream').Readable;
      function createUnavailableChild(method, callback) {
        const error = new Error(method + ' cannot launch operating-system processes from the browser runtime.');
        error.code = 'ERR_CHILD_PROCESS_UNAVAILABLE';
        const child = new ChildEventEmitter();
        child.pid = undefined;
        child.killed = false;
        child.exitCode = null;
        child.signalCode = null;
        child.stdin = null;
        child.stdout = new ChildReadable();
        child.stderr = new ChildReadable();
        child.kill = () => false;
        child.ref = () => child;
        child.unref = () => child;
        queueMicrotask(() => {
          child.stdout.push(null);
          child.stderr.push(null);
          if (callback) callback(error, '', error.message);
          else {
            try { child.emit('error', error); }
            catch (unhandledError) { globalThis.setTimeout(() => { throw unhandledError; }, 0); }
          }
          child.emit('close', -1, null);
        });
        return child;
      }
      finalChildProcess.exec = function(command, options, callback) {
        if (typeof options === 'function') callback = options;
        return createUnavailableChild('child_process.exec()', callback);
      };
      finalChildProcess.execFile = function(file, args, options, callback) {
        if (!Array.isArray(args)) callback = options || callback;
        else if (typeof options === 'function') callback = options;
        return createUnavailableChild('child_process.execFile()', callback);
      };
      finalChildProcess.spawn = function() {
        return createUnavailableChild('child_process.spawn()');
      };
      finalChildProcess.fork = function() {
        const error = new Error('child_process.fork() is unavailable in the browser runtime.');
        error.code = 'ERR_CHILD_PROCESS_UNAVAILABLE';
        throw error;
      };
      finalChildProcess.execSync = finalChildProcess.spawnSync = function() {
        const error = new Error('Synchronous child processes are unavailable in the browser runtime.');
        error.code = 'ERR_CHILD_PROCESS_UNAVAILABLE';
        throw error;
      };
      finalChildProcess.execFileSync = finalChildProcess.execSync;
      finalChildProcess.constants = { SIGTERM: 15, SIGKILL: 9, SIGINT: 2 };
      module.exports = finalChildProcess;



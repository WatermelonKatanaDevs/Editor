'use strict';

const EventEmitter = require('events');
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
      globalThis.process = processObject;


module.exports = processObject;

'use strict';
module.exports = {
  isMainThread: true, isInternalThread: false, threadId: 0,
  parentPort: null, workerData: undefined, SHARE_ENV: Object.freeze({}),
  Worker: class Worker {
    constructor() {
      const error = new Error('worker_threads.Worker is unavailable in the browser runtime.');
      error.code = 'ERR_WORKER_UNAVAILABLE';
      throw error;
    }
  },
  MessageChannel: globalThis.MessageChannel,
  MessagePort: globalThis.MessagePort,
  receiveMessageOnPort: () => undefined,
  resourceLimits: {}
};

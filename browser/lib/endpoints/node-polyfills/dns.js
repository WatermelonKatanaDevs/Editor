'use strict';

function createDnsError(hostname) {
  const error = new Error('DNS lookup is not exposed by the browser runtime: ' + hostname);
  error.code = 'ERR_DNS_UNAVAILABLE';
  error.hostname = hostname;
  return error;
}

module.exports = {
  lookup(hostname, options, callback) {
    if (typeof options === 'function') callback = options;
    queueMicrotask(() => callback?.(createDnsError(hostname)));
  },
  resolve(hostname, recordType, callback) {
    if (typeof recordType === 'function') callback = recordType;
    queueMicrotask(() => callback?.(createDnsError(hostname)));
  },
  resolve4(hostname, callback) { queueMicrotask(() => callback?.(createDnsError(hostname))); },
  resolve6(hostname, callback) { queueMicrotask(() => callback?.(createDnsError(hostname))); },
  reverse(address, callback) { queueMicrotask(() => callback?.(createDnsError(address))); },
  promises: {
    lookup: async hostname => { throw createDnsError(hostname); },
    resolve: async hostname => { throw createDnsError(hostname); },
    resolve4: async hostname => { throw createDnsError(hostname); },
    resolve6: async hostname => { throw createDnsError(hostname); },
    reverse: async address => { throw createDnsError(address); }
  }
};

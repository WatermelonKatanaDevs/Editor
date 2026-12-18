'use strict';

module.exports = (function() {
        const module = { exports: {} };
        const http = require('http');

        if (!http) {
          throw new Error("[Polyfill Error] 'http' module must be defined before 'https'");
        }

        // Copy standard http exports (Server, IncomingMessage, ServerResponse, METHODS, etc.)
        for (const key of Object.keys(http)) {
          module.exports[key] = http[key];
        }

        // Override createServer to denote HTTPS / secure contexts if needed
        const originalCreateServer = http.createServer;
        module.exports.createServer = function(options, requestListener) {
          if (typeof options === 'function') {
            requestListener = options;
            options = {};
          }
          const server = originalCreateServer(requestListener);
          server.secure = true;
          return server;
        };

        class HttpsServer extends http.Server {
          constructor(options, requestListener) {
            if (typeof options === 'function') {
              requestListener = options;
              options = {};
            }
            super(requestListener);
            this.secure = true;
          }
        }

        module.exports.Server = HttpsServer;

        // Mock global request wrapper for client-side libraries like node-fetch
        module.exports.request = function(url, options, cb) {
          if (typeof url === 'string') {
            url = new URL(url);
          } else {
            options = url;
            url = null;
          }
          if (typeof options === 'function') {
            cb = options;
            options = {};
          }
          // Fallback to fetch or standard client request mock
          const req = new http.IncomingMessage(url ? url.pathname : '/', options.method || 'GET', options.headers || {});
          if (cb) {
            const res = new http.ServerResponse((result) => {
              cb(res);
            });
            // simulate async response trigger
            setTimeout(() => cb(res), 0);
          }
          return req;
        };

        module.exports.get = function(url, options, cb) {
          const req = module.exports.request(url, options, cb);
          return req;
        };

        return module.exports;
      })();


// HTTPS uses the same ClientRequest implementation and agent as HTTP.
const HTTP_MODULE = require('http');
module.exports.Agent = HTTP_MODULE.Agent;
module.exports.globalAgent = HTTP_MODULE.globalAgent;
module.exports.ClientRequest = HTTP_MODULE.ClientRequest;
module.exports.request = HTTP_MODULE.request;
module.exports.get = HTTP_MODULE.get;

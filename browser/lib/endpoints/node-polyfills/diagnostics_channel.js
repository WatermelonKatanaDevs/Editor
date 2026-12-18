'use strict';

const channelCache = new Map();
        class Channel {
          constructor(name) { this.name = name; this._subscribers = new Set(); }
          get hasSubscribers() { return this._subscribers.size > 0; }
          subscribe(callback) {
            if (typeof callback !== 'function') throw new TypeError('The subscriber must be a function.');
            this._subscribers.add(callback);
          }
          unsubscribe(callback) { return this._subscribers.delete(callback); }
          publish(message) {
            for (const subscriber of [...this._subscribers]) subscriber(message, this.name);
          }
          bindStore(store, transform) {
            if (!this._stores) this._stores = new Map();
            this._stores.set(store, transform || (value => value));
          }
          unbindStore(store) { return this._stores?.delete(store) || false; }
          runStores(context, callback, ...args) {
            return callback.apply(context, args);
          }
        }
        const channel = name => {
          const key = String(name);
          if (!channelCache.has(key)) channelCache.set(key, new Channel(key));
          return channelCache.get(key);
        };
        module.exports = {
          Channel, channel,
          hasSubscribers: name => channel(name).hasSubscribers,
          subscribe: (name, callback) => channel(name).subscribe(callback),
          unsubscribe: (name, callback) => channel(name).unsubscribe(callback),
          tracingChannel(name) {
            const prefix = typeof name === 'string' ? name : name.name;
            const channels = {
              start: channel(prefix + '.start'),
              end: channel(prefix + '.end'),
              asyncStart: channel(prefix + '.asyncStart'),
              asyncEnd: channel(prefix + '.asyncEnd'),
              error: channel(prefix + '.error'),
              asyncError: channel(prefix + '.asyncError')
            };
            channels.traceSync = function(callback, context = {}) {
              channels.start.publish(context);
              try {
                const result = callback(context);
                channels.end.publish(context);
                return result;
              } catch (error) {
                channels.error.publish({ ...context, error });
                channels.end.publish(context);
                throw error;
              }
            };
            channels.tracePromise = function(callback, context = {}) {
              channels.start.publish(context);
              channels.asyncStart.publish(context);
              let result;
              try { result = callback(context); }
              catch (error) {
                channels.error.publish({ ...context, error });
                channels.asyncError.publish({ ...context, error });
                channels.asyncEnd.publish(context);
                channels.end.publish(context);
                return Promise.reject(error);
              }
              return Promise.resolve(result).then(
                value => {
                  channels.asyncEnd.publish(context);
                  channels.end.publish(context);
                  return value;
                },
                error => {
                  channels.error.publish({ ...context, error });
                  channels.asyncError.publish({ ...context, error });
                  channels.asyncEnd.publish(context);
                  channels.end.publish(context);
                  throw error;
                }
              );
            };
            return channels;
          }
        };

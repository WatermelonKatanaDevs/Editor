'use strict';

const channelCache = new Map();

class Channel {
  constructor(name) {
    this.name = name;
    this._subscribers = new Set();
    this._stores = new Map();
  }

  get hasSubscribers() {
    return this._subscribers.size > 0;
  }

  subscribe(callback) {
    if (typeof callback !== 'function') {
      throw new TypeError('The subscriber must be a function.');
    }
    this._subscribers.add(callback);
  }

  unsubscribe(callback) {
    return this._subscribers.delete(callback);
  }

  publish(message) {
    for (const subscriber of [...this._subscribers]) {
      subscriber(message, this.name);
    }
  }

  bindStore(store, transform) {
    if (!store || typeof store.run !== 'function') {
      throw new TypeError('The store must provide a run() method.');
    }
    if (transform !== undefined && typeof transform !== 'function') {
      throw new TypeError('The store transform must be a function.');
    }

    this._stores.set(store, transform === undefined ? value => value : transform);
  }

  unbindStore(store) {
    return this._stores.delete(store);
  }

  // Store propagation is delegated to each store's run() method. This module
  // does not provide AsyncLocalStorage itself; the current async_hooks polyfill
  // still throws when AsyncLocalStorage is constructed, so async context
  // propagation is limited to compatible store implementations supplied by consumers.
  runStores(context, callback, thisArg, ...args) {
    if (typeof callback !== 'function') {
      throw new TypeError('The callback must be a function.');
    }

    const stores = [...this._stores];
    const runStore = index => {
      if (index >= stores.length) {
        return Reflect.apply(callback, thisArg, args);
      }

      const [store, transform] = stores[index];
      const storeContext = transform(context);
      return Reflect.apply(store.run, store, [storeContext, () => runStore(index + 1)]);
    };

    return runStore(0);
  }
}

function channel(name) {
  const key = String(name);
  if (!channelCache.has(key)) channelCache.set(key, new Channel(key));
  return channelCache.get(key);
}

function createTracingChannel(name) {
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
    try {
      result = callback(context);
    } catch (error) {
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

module.exports = {
  Channel,
  channel,
  hasSubscribers: name => channel(name).hasSubscribers,
  subscribe: (name, callback) => channel(name).subscribe(callback),
  unsubscribe: (name, callback) => channel(name).unsubscribe(callback),
  tracingChannel: createTracingChannel
};

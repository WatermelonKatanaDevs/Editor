// Node.js emulator — Web Worker runtime
// Replaces the old hidden iframe runtime while preserving the CommonJS/polyfill/HTTP/WebSocket/terminal API.
// dependencies: network.js, filesystem.js
(function() {
  function normalizeNodePath(path) {
    const parts = String(path || "/").replace(/\\/g, "/").split("/").filter(Boolean);
    const out = [];
    for (const part of parts) {
      if (part === ".") continue;
      if (part === "..") { if (out.length) out.pop(); }
      else out.push(part);
    }
    return "/" + out.join("/");
  }

  const nodeExecution =   function nodeExecution(boot = {}) {
    const nodeEmulator = boot.nodeEmulator || {};
    const rpc = boot.rpc || (async () => { throw new Error("Worker RPC is not available"); });

    globalThis.global = globalThis;
    globalThis.__hostOrigin = String(boot.hostOrigin || "");
    globalThis.__hostURL = String(boot.hostURL || "");
    globalThis.nodeEmulator = nodeEmulator;
    function normalizeNodePath(path) {
      const parts = String(path || "/").replace(/\\/g, "/").split("/").filter(Boolean);
      const out = [];
      for (const part of parts) {
        if (part === ".") continue;
        if (part === "..") {
          if (out.length) out.pop();
        } else {
          out.push(part);
        }
      }
      return "/" + out.join("/");
    }

    (function() {
      const CURRENT_PAGE_URL = String(boot.currentPageUrl || "http://127.0.0.1/");
      const BASE_ORIGIN = String(boot.baseOrigin || "http://127.0.0.1/");
      const originalFetch = typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null;

      globalThis.fetch = async function(input, data = {}, type = 'fetch') {
        const fetchUrl = typeof input === 'string'
          ? input
          : (input && typeof input.url === 'string' ? input.url : String(input));
        const resolvedUrl = new URL(fetchUrl, CURRENT_PAGE_URL).href;

        let requestData = data;
        if (input && typeof input === 'object' && typeof input.method === 'string' &&
            typeof input.url === 'string' && input !== data) {
          try {
            requestData = {
              method: input.method,
              headers: Object.fromEntries(new Headers(input.headers || {}).entries()),
              body: input.body || undefined,
              credentials: input.credentials,
              mode: input.mode,
              cache: input.cache,
              redirect: input.redirect,
              referrer: input.referrer,
              referrerPolicy: input.referrerPolicy
            };
          } catch (_) {}
        }

        const response = await nodeEmulator.network.request(
          resolvedUrl,
          BASE_ORIGIN,
          requestData,
          type
        );
        if (response) return response;
        if (!originalFetch) throw new Error('fetch is unavailable in the Worker runtime');
        return await originalFetch(input, data);
      };

      // CommonJS modules resolve bare `fetch(...)` through the Worker global.
    })();

    Object.keys(console).forEach(method => {
      const original = console[method];
      if (typeof original != 'function') return;
      console[method] = function(...args) {
        nodeEmulator.dispatchEvent('console',method,args);
      };
    });
    console.logText = function(...args) {
      nodeEmulator.dispatchEvent('console','logText',args);
    };

    function addEventListener(e,p,f,t) {
      e.addEventListener(p,f,t);
      setTimeout(()=>e.addEventListener(p,f,t),0);
    }

    addEventListener(globalThis, 'error', function(e) {
      nodeEmulator.dispatchEvent('error',e,'[node runtime env]');
    });

    // --- Settings & Environment ---
    const ENV_SETTINGS = nodeEmulator.env;

    const domain = nodeEmulator.domain; 
    const rootfolder = nodeEmulator.rootfolder;
    const pathPrefix = nodeEmulator.pathPrefix || '/';
    // Runtime capabilities are owned by this execution context and shared by
    // endpoint dispatch and every Node polyfill loaded through the module loader.
    const serverRegistryMap = new Map();
    const serverRegistry = Object.freeze({
      register(port, server) {
        serverRegistryMap.set(String(port), server);
        return server;
      },
      unregister(server) {
        const ports = [];
        for (const [port, registeredServer] of serverRegistryMap.entries()) {
          if (registeredServer === server) {
            serverRegistryMap.delete(port);
            ports.push(port);
          }
        }
        return ports;
      },
      get(port) {
        return serverRegistryMap.get(String(port));
      },
      getListeningPorts() {
        const ports = [];
        for (const [port, server] of serverRegistryMap.entries()) {
          if (server && server.listening) ports.push(String(port));
        }
        return ports;
      }
    });
    const fileSystemCapability = Object.freeze({
      get instance() {
        return nodeEmulator.filesystem || globalThis.fileSystem || null;
      },
      get rootfolder() {
        return String(nodeEmulator.rootfolder || rootfolder || '').replace(/^\/+|\/+$/g, '');
      },
      get cwd() {
        return String(nodeEmulator.cwd || '/');
      },
      get nodeEmulator() {
        return nodeEmulator;
      }
    });
    const runtimeServices = Object.freeze({
      fileSystem: fileSystemCapability,
      serverRegistry
    });
    // Retain the historical global as a compatibility view of the same map.
    globalThis.activeServers = serverRegistryMap;

    ENV_SETTINGS.PWD = nodeEmulator.cwd || '/';

    function resolveWorkingPath(path = '.') {
      const raw = String(path ?? '.').trim();
      if (raw === '~') return '/';
      const base = nodeEmulator.cwd || '/';
      return normalizeNodePath(raw.startsWith('/') ? raw : `${base}/${raw}`);
    }

    function getPhysicalPath(virtualPath) {
      const root = String(nodeEmulator.rootfolder || '').replace(/^\/+|\/+$/g, '');
      const clean = normalizeNodePath(virtualPath).replace(/^\/+/, '');
      return root ? `${root}/${clean}` : clean;
    }

    function directoryExists(virtualPath) {
      const fsInstance = nodeEmulator.filesystem;
      if (!fsInstance || typeof fsInstance.listFilesSync !== 'function') return false;
      const clean = normalizeNodePath(virtualPath).replace(/^\/+|\/+$/g, '');
      if (!clean) return true;
      const physical = getPhysicalPath('/' + clean);
      if (fsInstance.existsSync(physical)) return false;
      const prefix = physical.replace(/\/+$/g, '') + '/';
      return fsInstance.listFilesSync().some(file => file.startsWith(prefix));
    }

    function listDirectory(virtualPath) {
      const target = normalizeNodePath(virtualPath);
      const physical = getPhysicalPath(target).replace(/\/+$/g, '');
      const prefix = physical ? physical + '/' : '';
      const entries = new Map();
      for (const file of nodeEmulator.filesystem.listFilesSync()) {
        if (!file.startsWith(prefix)) continue;
        const rest = file.slice(prefix.length);
        if (!rest) continue;
        const slash = rest.indexOf('/');
        entries.set(slash === -1 ? rest : rest.slice(0, slash), slash !== -1);
      }
      return Array.from(entries.entries())
        .sort((a,b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
        .map(([name, isDirectory]) => isDirectory ? `${name}/` : name);
    }

    function ensureDirectory(path, command = 'cd') {
      const target = resolveWorkingPath(path);
      if (!directoryExists(target)) throw new Error(`${command}: no such directory: ${path}`);
      return target;
    }

    // 1. Initialize Globals (Removed mockFileSystem per request)
    // The active server map is owned by serverRegistry above.
    
    // Standard Node Globals
    globalThis.global = globalThis;
    globalThis.process = {
      type: 'renderer',
      env: ENV_SETTINGS,
      cwd: () => nodeEmulator.cwd || '/',
      chdir: (path) => {
        const previous = nodeEmulator.cwd || '/';
        const target = ensureDirectory(path, 'chdir');
        nodeEmulator.previousCwd = previous;
        nodeEmulator.cwd = target;
        ENV_SETTINGS.OLDPWD = previous;
        ENV_SETTINGS.PWD = target;
        if (nodeEmulator.npm) nodeEmulator.npm.rootfolder = getRuntimeRootFolder();
      },
      nextTick: (cb, ...args) => Promise.resolve().then(() => cb(...args)),
      stdout: { write: (msg) => console.log(msg) },
      stderr: { write: (msg) => console.error(msg) },
      platform: 'browser'
    };

    if (typeof setImmediate === 'undefined') {
      global.setImmediate = function(callback, ...args) {
        return setTimeout(callback, 0, ...args);
      };
    }
    if (typeof clearImmediate === 'undefined') {
      global.clearImmediate = function(id) {
        clearTimeout(id);
      };
    }

    function inferMime(name) {
      if (name == "LICENSE")
        return "text/plain";
      const ext = name.split('.').pop()?.toLowerCase();
      const map = {
        'txt': 'text/plain',
        'md': 'text/markdown',
        'js': 'text/javascript',
        'ts': 'text/typescript',
        'json': 'application/json',
        'html': 'text/html',
        'css': 'text/css',
        'png': 'image/png',
        'jpg': 'image/jpeg',
        'jpeg': 'image/jpeg',
        'gif': 'image/gif',
        'webp': 'image/webp',
        'avif': 'image/avif',
        'hdr': 'image/vnd.radiance',
        'exr': 'image/x-exr',
        'svg': 'image/svg+xml',
        'mp3': 'audio/mpeg',
        'wav': 'audio/wav',
        'ogg': 'audio/ogg',
        'mp4': 'video/mp4',
        'webm': 'video/webm',
        'obj': 'model/obj',
        'fbx': 'model/x-fbx',
        'glb': 'model/gltf-binary',
        'gltf': 'model/gltf+json',
        'mtl': 'text/plain',
        'frag': 'text/x-hlsl',
        'vert': 'text/x-hlsl',
        'hlsl': 'text/x-hlsl',
        'fx': 'text/x-hlsl',
        'wgsl': 'text/wgsl',
        'py': 'text/x-python',
        'c': 'text/x-c',
        'cpp': 'text/x-c'
      };
      return map[ext] || 'application/octet-stream';
    }

    // --- Modular Polyfill Suite ---
    const polyfills = {};
    const typedArrayTagGetter = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(Uint8Array.prototype),
      Symbol.toStringTag
    )?.get;
    const NativePromise = Promise;
    const isNativePromise = value => value instanceof NativePromise;
    const isTypedArrayOfType = (value, typeName) => {
      if (!ArrayBuffer.isView(value) || typeof typedArrayTagGetter !== 'function') return false;
      const actualType = typedArrayTagGetter.call(value);
      return typeName === undefined ? actualType !== undefined : actualType === typeName;
    };
    globalThis.polyfills = polyfills;

    // Minimal synchronous AsyncResource support. Browser workers do not expose
    // Node's async_hooks machinery, so this preserves resource identity and
    // synchronous scope without claiming Promise/AsyncLocalStorage propagation.
    // Domain context is kept separate from AsyncResource identity. Async callbacks
    // re-enter the domain captured when the callback was registered.
    let activeDomain = null;
    const domainStack = [];

    function setActiveDomain(domain) {
      activeDomain = domain;
      if (globalThis.process) globalThis.process.domain = activeDomain;
    }

    function runInDomainScope(domain, callback, thisArg, args = []) {
      if (!domain) return Reflect.apply(callback, thisArg, args);
      const frame = { domain };
      domainStack.push(frame);
      setActiveDomain(domain);
      try {
        return Reflect.apply(callback, thisArg, args);
      } finally {
        const frameIndex = domainStack.indexOf(frame);
        if (frameIndex !== -1) {
          const previousDomain = frameIndex > 0 ? domainStack[frameIndex - 1].domain : undefined;
          domainStack.length = frameIndex;
          setActiveDomain(previousDomain);
        }
      }
    }

    function invokeDomainCallback(domain, callback, thisArg, args, emitter = null, bound = null, thrown = true) {
      return runInDomainScope(domain, () => {
        try {
          return Reflect.apply(callback, thisArg, args);
        } catch (error) {
          return domain._handleError(error, emitter, bound, thrown);
        }
      });
    }

    let nextAsyncResourceId = 1;
    let currentAsyncResource = null;
    class AsyncResource {
      constructor(type = 'AsyncResource', options = {}) {
        if (typeof type !== 'string') throw new TypeError('The "type" argument must be of type string.');
        this.type = type;
        this.domain = activeDomain;
        const triggerAsyncId = options?.triggerAsyncId;
        this._triggerAsyncId = triggerAsyncId == null
          ? (currentAsyncResource?.asyncId() || 0)
          : Number(triggerAsyncId);
        this._asyncId = nextAsyncResourceId++;
        this._destroyed = false;
      }
      runInAsyncScope(callback, thisArg, ...args) {
        if (typeof callback !== 'function') throw new TypeError('callback must be a function');
        const previousResource = currentAsyncResource;
        currentAsyncResource = this;
        try {
          return this.domain
            ? runInDomainScope(this.domain, callback, thisArg, args)
            : Reflect.apply(callback, thisArg, args);
        } finally {
          currentAsyncResource = previousResource;
        }
      }
      emitDestroy() {
        if (this._destroyed) throw new Error('AsyncResource has already been destroyed.');
        this._destroyed = true;
        return this;
      }
      asyncId() { return this._asyncId; }
      triggerAsyncId() { return this._triggerAsyncId; }
      bind(callback, thisArg) {
        if (typeof callback !== 'function') throw new TypeError('callback must be a function');
        const resource = this;
        const bound = function(...args) {
          return resource.runInAsyncScope(callback, thisArg === undefined ? this : thisArg, ...args);
        };
        Object.defineProperty(bound, 'asyncResource', { value: resource, configurable: true });
        return bound;
      }
      static bind(callback, type, thisArg) {
        if (typeof callback !== 'function') throw new TypeError('callback must be a function');
        if (type != null && typeof type !== 'string') throw new TypeError('The "type" argument must be of type string.');
        const resource = new this(type || 'bound-anonymous-fn');
        return resource.bind(callback, thisArg);
      }
    }

    {
      /**
       * events (Enhanced Robust EventEmitter Polyfill)
       */
      polyfills.events = (function() {
        const module = { exports: {} };

        function EventEmitter() {
          this._events = Object.create(null);
          this._eventsCount = 0;
          this._maxListeners = undefined;
          this.domain = activeDomain;
        }

        let defaultMaxListeners = 10;
        const eventTargetMaxListeners = new WeakMap();

        function validateMaxListeners(value, argumentName) {
          if (typeof value !== 'number') {
            const error = new TypeError(`The "${argumentName}" argument must be of type number. Received type ${typeof value}`);
            error.code = 'ERR_INVALID_ARG_TYPE';
            throw error;
          }
          if (Number.isNaN(value) || value < 0) {
            const error = new RangeError(`The value of "${argumentName}" is out of range. It must be a non-negative number. Received ${value}`);
            error.code = 'ERR_OUT_OF_RANGE';
            throw error;
          }
        }

        function isEventTarget(value) {
          return typeof EventTarget === 'function' && value instanceof EventTarget;
        }

        Object.defineProperty(EventEmitter, 'defaultMaxListeners', {
          enumerable: true,
          configurable: true,
          get: () => defaultMaxListeners,
          set: value => {
            validateMaxListeners(value, 'defaultMaxListeners');
            defaultMaxListeners = value;
          }
        });

        EventEmitter.prototype.setMaxListeners = function(n) {
          validateMaxListeners(n, 'setMaxListeners');
          this._maxListeners = n;
          return this;
        };

        EventEmitter.prototype.getMaxListeners = function() {
          return this._maxListeners === undefined ? EventEmitter.defaultMaxListeners : this._maxListeners;
        };

        EventEmitter.setMaxListeners = function(n = EventEmitter.defaultMaxListeners, ...eventTargets) {
          validateMaxListeners(n, 'setMaxListeners');
          if (eventTargets.length === 0) {
            EventEmitter.defaultMaxListeners = n;
            return;
          }

          for (const target of eventTargets) {
            if (!(target instanceof EventEmitter) && !isEventTarget(target)) {
              throw new TypeError('The "eventTargets" argument must contain only EventEmitter or EventTarget instances.');
            }
          }

          for (const target of eventTargets) {
            if (target instanceof EventEmitter) target.setMaxListeners(n);
            else eventTargetMaxListeners.set(target, n);
          }
        };

        EventEmitter.getMaxListeners = function(emitterOrTarget) {
          if (emitterOrTarget instanceof EventEmitter) return emitterOrTarget.getMaxListeners();
          if (isEventTarget(emitterOrTarget)) {
            return eventTargetMaxListeners.get(emitterOrTarget) ?? EventEmitter.defaultMaxListeners;
          }
          throw new TypeError('The "emitterOrTarget" argument must be an EventEmitter or EventTarget instance.');
        };

        EventEmitter.prototype.on = function(type, listener) {
          if (typeof listener !== 'function') {
            throw new TypeError('The "listener" argument must be of type Function. Received type ' + typeof listener);
          }
          
          // Safety check: ensure target object has an _events map even if EventEmitter constructor wasn't explicitly called via super()
          if (!this._events) {
            this._events = Object.create(null);
            this._eventsCount = 0;
          }

          if (!this._events[type]) {
            this._events[type] = listener;
            this._eventsCount++;
          } else if (typeof this._events[type] === 'function') {
            this._events[type] = [this._events[type], listener];
          } else {
            this._events[type].push(listener);
          }
          return this;
        };

        EventEmitter.prototype.addListener = EventEmitter.prototype.on;

        EventEmitter.prototype.once = function(type, listener) {
          const g = (...args) => {
            this.removeListener(type, g);
            listener.apply(this, args);
          };
          g.listener = listener;
          this.on(type, g);
          return this;
        };

        EventEmitter.prototype.removeListener = function(type, listener) {
          if (typeof listener !== 'function') {
            throw new TypeError('The "listener" argument must be of type Function. Received type ' + typeof listener);
          }
          if (!this._events) return this;
          const list = this._events[type];
          if (!list) return this;

          if (list === listener || (list.listener && list.listener === listener)) {
            if (--this._eventsCount === 0) {
              this._events = Object.create(null);
            } else {
              delete this._events[type];
            }
          } else if (Array.isArray(list)) {
            for (let i = list.length - 1; i >= 0; i--) {
              if (list[i] === listener || (list[i].listener && list[i].listener === listener)) {
                list.splice(i, 1);
                break;
              }
            }
            if (list.length === 1) {
              this._events[type] = list[0];
            } else if (list.length === 0) {
              delete this._events[type];
              this._eventsCount--;
            }
          }
          return this;
        };

        EventEmitter.prototype.off = EventEmitter.prototype.removeListener;

        EventEmitter.prototype.removeAllListeners = function(type) {
          if (!this._events) return this;
          if (type === undefined) {
            this._events = Object.create(null);
            this._eventsCount = 0;
          } else if (this._events[type]) {
            if (--this._eventsCount === 0) {
              this._events = Object.create(null);
            } else {
              delete this._events[type];
            }
          }
          return this;
        };

        EventEmitter.prototype.listeners = function(type) {
          if (!this._events) return [];
          const evs = this._events[type];
          if (!evs) return [];
          return typeof evs === 'function' ? [evs] : [...evs];
        };

        EventEmitter.prototype.emit = function(type, ...args) {
          const handler = this._events?.[type];
          const domain = this._isDomain ? null : (this.domain || null);

          if (type === 'error' && domain && !handler) {
            domain._handleError(args[0], this, null, false);
            return true;
          }

          if (!handler) {
            if (type === 'error') {
              if (args[0] instanceof Error) throw args[0];
              const error = new Error(args[0] === undefined
                ? 'Unhandled error event.'
                : 'Unhandled error event: ' + String(args[0]));
              error.code = 'ERR_UNHANDLED_ERROR';
              error.context = args[0];
              throw error;
            }
            return false;
          }

          const listeners = typeof handler === 'function' ? [handler] : [...handler];
          for (const listener of listeners) {
            if (domain) runInDomainScope(domain, listener, this, args);
            else listener.apply(this, args);
          }
          return true;
        };

        EventEmitter.prototype.listenerCount = function(eventName) {
          const listeners = this.listeners(eventName);
          return listeners ? listeners.length : 0;
        };

        EventEmitter.listenerCount = function(emitter, type) {
          if (typeof emitter.listenerCount === 'function') {
            return emitter.listenerCount(type);
          }
          if (typeof emitter.listeners === 'function') {
            const listeners = emitter.listeners(type);
            return listeners ? listeners.length : 0;
          }
          return 0;
        };

        module.exports = EventEmitter;
        module.exports.EventEmitter = EventEmitter;
        return module.exports;
      })();

      /**
       * path
       */
      polyfills.path = (function() {
        const module = { exports: {} };
        const exports = module.exports;

        function normalizePath(pathStr) {
          if (typeof pathStr !== 'string') {
            throw new TypeError('Path must be a string. Received ' + JSON.stringify(pathStr));
          }
          if (pathStr === '') return '.';

          const isAbsolute = pathStr.startsWith('/');
          const trailingSlash = pathStr.endsWith('/') && pathStr.length > 1;
          const parts = pathStr.split('/').filter(Boolean);
          const stack = [];

          for (const part of parts) {
            if (part === '.') continue;
            if (part === '..') {
              if (stack.length > 0 && stack[stack.length - 1] !== '..') {
                stack.pop();
              } else if (!isAbsolute) {
                stack.push('..');
              }
            } else {
              stack.push(part);
            }
          }

          let res = stack.join('/');
          if (isAbsolute) {
            res = '/' + res;
          }
          if (trailingSlash && !res.endsWith('/')) {
            res += '/';
          }
          return res === '' ? (isAbsolute ? '/' : '.') : res;
        }

        exports.normalize = normalizePath;

        exports.join = function(...args) {
          const combined = args.filter(Boolean).join('/');
          return normalizePath(combined);
        };

        exports.dirname = function(p) {
          if (typeof p !== 'string' || p.length === 0) return '.';
          const normalized = normalizePath(p);
          const lastIndex = normalized.lastIndexOf('/');
          if (lastIndex === -1) return '.';
          if (lastIndex === 0) return '/';
          return normalized.substring(0, lastIndex);
        };

        exports.extname = function(p) {
          if (typeof p !== 'string') return '';
          const base = exports.basename(p);
          const index = base.lastIndexOf('.');
          if (index <= 0) return '';
          return base.substring(index);
        };

        exports.basename = function(p, ext) {
          if (typeof p !== 'string') return '';
          const normalized = normalizePath(p);
          let base = normalized.substring(normalized.lastIndexOf('/') + 1);
          if (ext && typeof ext === 'string' && base.endsWith(ext)) {
            base = base.slice(0, -ext.length);
          }
          return base;
        };

        exports.resolve = function(...args) {
          let resolvedPath = '';
          let resolvedAbsolute = false;

          for (let i = args.length - 1; i >= 0 && !resolvedAbsolute; i--) {
            const path = args[i];
            if (typeof path !== 'string' || !path) continue;
            resolvedPath = path + (resolvedPath ? '/' + resolvedPath : '');
            resolvedAbsolute = path.startsWith('/');
          }

          resolvedPath = normalizePath(resolvedPath);
          if (resolvedAbsolute) {
            return resolvedPath.replace(/\/+$/, '') || '/';
          }
          return normalizePath('/' + resolvedPath).replace(/\/+$/, '') || '/';
        };

        exports.isAbsolute = function(p) {
          return typeof p === 'string' && p.startsWith('/');
        };

        exports.relative = function(from, to) {
          const resolvedFrom = exports.resolve(from);
          const resolvedTo = exports.resolve(to);
          
          const fromParts = resolvedFrom.split('/').filter(Boolean);
          const toParts = resolvedTo.split('/').filter(Boolean);

          let commonLength = 0;
          for (let i = 0; i < Math.min(fromParts.length, toParts.length); i++) {
            if (fromParts[i] === toParts[i]) {
              commonLength++;
            } else {
              break;
            }
          }

          let outputParts = [];
          for (let i = commonLength; i < fromParts.length; i++) {
            outputParts.push('..');
          }
          outputParts = outputParts.concat(toParts.slice(commonLength));
          return outputParts.join('/');
        };

        exports.parse = function(p) {
          const root = (p && p.startsWith('/')) ? '/' : '';
          const dir = exports.dirname(p);
          const base = exports.basename(p);
          const ext = exports.extname(p);
          const name = base.slice(0, base.length - ext.length);
          return { root, dir, base, ext, name };
        };

        exports.sep = '/';
        exports.delimiter = ':';

        return module.exports;
      })();

      /**
       * stream
       */
      polyfills.stream = (function() {
        const module = { exports: {} };
        const EventEmitter = polyfills.events;

        function Stream() {
          EventEmitter.call(this);
        }
        Object.setPrototypeOf(Stream.prototype, EventEmitter.prototype);

        Stream.prototype.pipe = function(dest, options) {
          const source = this;
          source.on('data', chunk => {
            dest.write(chunk);
          });
          source.on('end', () => {
            if (!options || options.end !== false) {
              dest.end();
            }
          });
          source.on('error', err => {
            if (typeof dest.destroy === 'function') dest.destroy(err);
          });
          return dest;
        };

        function Readable(options) {
          Stream.call(this);
          options = options || {};
          this._readableOptions = options;
          this.readable = options.readable !== false;
          this.readableEnded = false;
          this.destroyed = false;
          this.readableFlowing = null;
          this._readableState = {
            endEmitted: false,
            ended: false,
            destroyed: false,
            flowing: null,
            objectMode: !!(options.objectMode || options.readableObjectMode),
            encoding: null
          };
          if (typeof options.read === 'function') this._read = options.read;
          if (typeof options.destroy === 'function') this._destroy = options.destroy;
          if (options.encoding) this.setEncoding(options.encoding);
        }
        Object.setPrototypeOf(Readable.prototype, Stream.prototype);

        // Adapt a WHATWG ReadableStream into the Node-style Readable interface.
        // Keep the reader locked for the lifetime of the adapter and release it
        // when the source finishes, errors, or the Node stream is destroyed.
        Readable.fromWeb = function(webStream, options) {
          if (!webStream || typeof webStream.getReader !== 'function') {
            throw new TypeError('Readable.fromWeb() expects a WHATWG ReadableStream');
          }

          const reader = webStream.getReader();
          const readable = new Readable(options);
          let reading = false;
          let finished = false;

          const releaseReader = function() {
            if (finished) return;
            finished = true;
            try { reader.releaseLock(); } catch (_) {}
          };

          const pump = async function() {
            if (reading || finished || readable.destroyed) return;
            reading = true;
            try {
              while (!finished && !readable.destroyed) {
                const result = await reader.read();
                if (result.done) {
                  releaseReader();
                  readable.push(null);
                  break;
                }
                if (!readable.push(result.value)) break;
              }
            } catch (error) {
              releaseReader();
              readable.destroy(error);
            } finally {
              reading = false;
            }
          };

          readable._read = function() { pump(); };
          readable.on('end', releaseReader);
          const originalDestroy = readable.destroy;
          readable.destroy = function(error, callback) {
            if (!finished) {
              finished = true;
              try {
                const cancelResult = reader.cancel(error);
                if (cancelResult && typeof cancelResult.catch === 'function') {
                  cancelResult.catch(function(){});
                }
              } catch (_) {}
              try { reader.releaseLock(); } catch (_) {}
            }
            return originalDestroy.call(this, error, callback);
          };

          // Start reading asynchronously so callers can attach data/end handlers.
          Promise.resolve().then(pump);
          return readable;
        };

        Readable.prototype.push = function(chunk) {
          if (chunk === null) {
            if (this._readableState.endEmitted) return false;
            this._readableState.ended = true;
            this.readableEnded = true;
            this._readableState.endEmitted = true;
            this.emit('end');
            return false;
          }
          if (this.destroyed) return false;
          if (typeof this._encoding === 'string' && typeof chunk === 'string') {
            // Keep the original chunk type; setEncoding is primarily a compatibility hint here.
          }
          this.emit('data', chunk);
          return true;
        };

        Readable.prototype.destroy = function(err, cb) {
          if (this.destroyed) {
            if (typeof cb === 'function') cb(err);
            return this;
          }
          this.destroyed = true;
          this._readableState.destroyed = true;
          this._readableState.ended = true;
          if (err) {
            this._readableState.errorEmitted = true;
            this.emit('error', err);
          }
          this.emit('close');
          if (typeof cb === 'function') cb(err);
          return this;
        };

        Readable.prototype.resume = function() {
          this.readableFlowing = true;
          this._readableState.flowing = true;
          return this;
        };
        Readable.prototype.pause = function() {
          this.readableFlowing = false;
          this._readableState.flowing = false;
          return this;
        };
        Readable.prototype.isPaused = function() { return this.readableFlowing === false; };
        Readable.prototype.read = function(size) { return null; };
        Readable.prototype.setEncoding = function(encoding) {
          this._encoding = encoding;
          this._readableState.encoding = encoding;
          return this;
        };
        Readable.prototype.unpipe = function() { return this; };

        function Writable(options) {
          Stream.call(this);
          options = options || {};
          this._writableOptions = options;
          this.writable = options.writable !== false;
          this.writableEnded = false;
          this.writableFinished = false;
          this.destroyed = false;
          this.writableNeedDrain = false;
          this._writableState = {
            errorEmitted: false,
            ended: false,
            finished: false,
            destroyed: false,
            writing: false,
            corked: 0,
            length: 0,
            needDrain: false,
            decodeStrings: true,
            defaultEncoding: 'utf8',
            writing: false,
            buffered: [],
            bufferedIndex: 0,
            pendingcb: 0,
            sync: false,
            objectMode: !!(options.objectMode || options.writableObjectMode),
            decodeStrings: options.decodeStrings !== false,
            defaultEncoding: options.defaultEncoding || 'utf8'
          };
          if (typeof options.write === 'function') this._write = options.write;
          if (typeof options.final === 'function') this._final = options.final;
          if (typeof options.destroy === 'function') this._destroy = options.destroy;
        }
        Object.setPrototypeOf(Writable.prototype, Stream.prototype);

        Writable.prototype._write = function(chunk, encoding, cb) {
          if (cb) cb();
        };

        Writable.prototype.write = function(data, encoding, cb) {
          if (typeof encoding === 'function') { cb = encoding; encoding = null; }
          if (this.writableEnded || this.destroyed || this.writable === false) {
            const err = new Error('write after end');
            if (typeof cb === 'function') cb(err);
            else this.emit('error', err);
            return false;
          }

          const done = typeof cb === 'function' ? cb : function(){};
          this._writableState.writing = true;
          try {
            // Node's Writable.write delegates to _write(). The old polyfill skipped it,
            // which broke libraries (notably ws) that install their behavior there.
            this._write(data, encoding || 'utf8', (err) => {
              this._writableState.writing = false;
              if (err) {
                this._writableState.errorEmitted = true;
                this.emit('error', err);
              }
              done(err);
            });
          } catch (err) {
            this._writableState.writing = false;
            this._writableState.errorEmitted = true;
            this.emit('error', err);
            done(err);
            return false;
          }
          return true;
        };

        Writable.prototype.end = function(data, encoding, cb) {
          if (typeof data === 'function') { cb = data; data = null; encoding = null; }
          else if (typeof encoding === 'function') { cb = encoding; encoding = null; }

          if (this.writableEnded || this.destroyed) {
            if (typeof cb === 'function') cb();
            return this;
          }

          if (data !== undefined && data !== null) this.write(data, encoding);
          this.writableEnded = true;
          this._writableState.ended = true;
          this.writableFinished = true;
          this._writableState.finished = true;
          this.finished = true;
          this.emit('finish');
          this.emit('close');
          if (typeof cb === 'function') cb();
          return this;
        };

        Writable.prototype.destroy = function(err, cb) {
          if (this.destroyed) {
            if (typeof cb === 'function') cb(err);
            return this;
          }
          this.destroyed = true;
          this.writable = false;
          this._writableState.destroyed = true;
          if (err) {
            this._writableState.errorEmitted = true;
            this.emit('error', err);
          }
          this.emit('close');
          if (typeof cb === 'function') cb(err);
          return this;
        };
        Writable.prototype.cork = function() { this._writableState.corked++; };
        Writable.prototype.uncork = function() { if (this._writableState.corked) this._writableState.corked--; };

        function Duplex(options) {
          options = options || {};
          // Initialize the two stream states without calling Stream/EventEmitter twice.
          Readable.call(this, options);
          this._writableOptions = options;
          this.writable = options.writable !== false;
          this.writableEnded = false;
          this.writableFinished = false;
          this.writableNeedDrain = false;
          this._writableState = {
            errorEmitted: false, ended: false, finished: false, destroyed: false,
            writing: false, corked: 0, length: 0, needDrain: false,
            decodeStrings: true, defaultEncoding: 'utf8', buffered: [],
            bufferedIndex: 0, pendingcb: 0, sync: false,
            objectMode: !!(options.objectMode || options.writableObjectMode),
            decodeStrings: options.decodeStrings !== false,
            defaultEncoding: options.defaultEncoding || 'utf8'
          };
          if (typeof options.write === 'function') this._write = options.write;
          if (typeof options.final === 'function') this._final = options.final;
          if (typeof options.destroy === 'function') this._destroy = options.destroy;
          this.allowHalfOpen = options.allowHalfOpen !== false;
          this.destroyed = false;
          this.readable = options.readable !== false;
        }
        Object.setPrototypeOf(Duplex.prototype, Readable.prototype);
        // Copy only Writable methods that are not already supplied by Readable/EventEmitter.
        ['write','end','_write','cork','uncork'].forEach(key => {
          Duplex.prototype[key] = Writable.prototype[key];
        });
        Duplex.prototype.destroy = function(err, cb) {
          if (this.destroyed) {
            if (typeof cb === 'function') cb(err);
            return this;
          }
          this.destroyed = true;
          this.readable = false;
          this.writable = false;
          this.readableEnded = true;
          this.writableEnded = true;
          this._readableState.destroyed = true;
          this._writableState.destroyed = true;
          if (err) {
            this.emit('error', err);
          }
          this.emit('close');
          if (typeof cb === 'function') cb(err);
          return this;
        };

        function Transform(options) {
          Duplex.call(this, options);
          if (typeof options?.transform === 'function') this._transform = options.transform;
          if (typeof options?.flush === 'function') this._flush = options.flush;
        }
        Object.setPrototypeOf(Transform.prototype, Duplex.prototype);
        Transform.prototype._transform = function(chunk, encoding, cb) { cb(null, chunk); };

        function PassThrough(options) {
          Transform.call(this, options);
        }
        Object.setPrototypeOf(PassThrough.prototype, Transform.prototype);

        // Node stream pipeline helper utility
        function pipeline(...streams) {
          let callback = streams[streams.length - 1];
          if (typeof callback === 'function') {
            streams.pop();
          } else {
            callback = (err) => { if (err) console.error("Pipeline error:", err); };
          }

          let current = streams[0];
          for (let i = 1; i < streams.length; i++) {
            current = current.pipe(streams[i]);
          }

          let finishedCount = 0;
          const checkDone = (err) => {
            if (err) return callback(err);
            finishedCount++;
            if (finishedCount >= streams.length) {
              callback(null);
            }
          };

          streams.forEach(s => {
            s.on('error', checkDone);
            s.on('finish', () => checkDone());
            s.on('end', () => checkDone());
          });

          return streams[streams.length - 1];
        }

        // Node stream finished helper utility
        function finished(stream, cb) {
          let ended = false;
          const done = (err) => {
            if (ended) return;
            ended = true;
            cb(err || null);
          };
          stream.on('end', () => done());
          stream.on('finish', () => done());
          stream.on('error', (err) => done(err));
          return () => {};
        }

        // Attach all stream classes and utilities
        Stream.Stream = Stream;
        Stream.Readable = Readable;
        Stream.Writable = Writable;
        Stream.Duplex = Duplex;
        Stream.Transform = Transform;
        Stream.PassThrough = PassThrough;
        Stream.pipeline = pipeline;
        Stream.finished = finished;

        module.exports = Stream;
        module.exports.Stream = Stream;
        module.exports.Readable = Readable;
        module.exports.Writable = Writable;
        module.exports.Duplex = Duplex;
        module.exports.Transform = Transform;
        module.exports.PassThrough = PassThrough;
        module.exports.pipeline = pipeline;
        module.exports.finished = finished;

        return module.exports;
      })();

      /**
       * tty
       */
      polyfills.tty = (function() {
        const module = { exports: {} };
        const exports = module.exports;
        const Stream = polyfills.stream;

        exports.isatty = function(fd) {
          return false; // Browser standard output stream is not a TTY terminal device
        };

        function ReadStream() {
          if (Stream && Stream.Readable) {
            Stream.Readable.call(this);
          }
          this.isRaw = false;
          this.isTTY = false;
        }
        if (Stream && Stream.Readable) {
          Object.setPrototypeOf(ReadStream.prototype, Stream.Readable.prototype);
        }
        ReadStream.prototype.setRawMode = function(mode) {
          this.isRaw = !!mode;
          return this;
        };

        function WriteStream() {
          if (Stream && Stream.Writable) {
            Stream.Writable.call(this);
          }
          this.columns = 80;
          this.rows = 24;
          this.isTTY = false;
        }
        if (Stream && Stream.Writable) {
          Object.setPrototypeOf(WriteStream.prototype, Stream.Writable.prototype);
        }

        exports.ReadStream = ReadStream;
        exports.WriteStream = WriteStream;

        return module.exports;
      })();

      /**
       * util
       */
      polyfills.util = (function() {
        const module = { exports: {} };
        const exports = module.exports;

        exports.inherits = function(ctor, superCtor) {
          if (superCtor) {
            ctor.super_ = superCtor;
            Object.setPrototypeOf(ctor.prototype, superCtor.prototype);
          }
        };

        exports.promisify = function(fn) {
          if (typeof fn !== 'function') {
            throw new TypeError('The "original" argument must be of type Function.');
          }
          const customPromisified = fn[exports.promisify.custom];
          if (customPromisified) return customPromisified;
          return function(...args) {
            return new Promise((resolve, reject) => {
              fn.call(this, ...args, (err, result) => {
                if (err) reject(err);
                else resolve(result);
              });
            });
          };
        };
        exports.promisify.custom = Symbol.for('nodejs.util.promisify.custom');

        exports.deprecate = function(fn, msg) {
          return function(...args) {
            return fn.apply(this, args);
          };
        };

        exports.inspect = function(obj) {
          try {
            return JSON.stringify(obj, null, 2);
          } catch (e) {
            return String(obj);
          }
        };

        return module.exports;
      })();

      /**
       * buffer
       */
      polyfills.buffer = (function() {
        const module = { exports: {} };

        // ES5 Function constructor to allow calling with or without 'new'
        function Buffer(arg, encodingOrOffset, length) {
          let arr;
          
          if (typeof arg === 'number') {
            arr = new Uint8Array(arg);
          } else if (typeof arg === 'string') {
            arr = new TextEncoder().encode(arg);
          } else if (arg && arg.buffer instanceof ArrayBuffer) {
            arr = new Uint8Array(arg.buffer, arg.byteOffset, arg.byteLength);
          } else {
            arr = new Uint8Array(arg || 0);
          }

          // Bind prototype chain so `instanceof Buffer` works
          Object.setPrototypeOf(arr, Buffer.prototype);
          return arr;
        }

        // Inherit standard Uint8Array prototype methods (slice, set, etc.)
        Object.setPrototypeOf(Buffer.prototype, Uint8Array.prototype);
        Object.setPrototypeOf(Buffer, Uint8Array);

        // Instance methods
        Buffer.prototype.toString = function(encoding) {
          return new TextDecoder().decode(this);
        };
        Buffer.prototype._isBuffer = true;

        // Static methods
        Buffer.from = function(data, encoding) {
          return Buffer(data, encoding);
        };

        Buffer.alloc = function(size) {
          return Buffer(size);
        };

        Buffer.allocUnsafe = Buffer.alloc;

        Buffer.prototype.writeUInt8 = function(value, offset = 0) {
          this[offset] = value & 0xff;
          return offset + 1;
        };

        Buffer.prototype.writeUInt16BE = function(value, offset = 0) {
          this[offset] = (value >>> 8) & 0xff;
          this[offset + 1] = value & 0xff;
          return offset + 2;
        };

        Buffer.prototype.writeUInt16LE = function(value, offset = 0) {
          this[offset] = value & 0xff;
          this[offset + 1] = (value >>> 8) & 0xff;
          return offset + 2;
        };

        Buffer.prototype.writeUInt32BE = function(value, offset = 0) {
          this[offset] = (value >>> 24) & 0xff;
          this[offset + 1] = (value >>> 16) & 0xff;
          this[offset + 2] = (value >>> 8) & 0xff;
          this[offset + 3] = value & 0xff;
          return offset + 4;
        };

        Buffer.prototype.writeUInt32LE = function(value, offset = 0) {
          this[offset] = value & 0xff;
          this[offset + 1] = (value >>> 8) & 0xff;
          this[offset + 2] = (value >>> 16) & 0xff;
          this[offset + 3] = (value >>> 24) & 0xff;
          return offset + 4;
        };

        Buffer.prototype.writeUIntBE = function(value, offset, byteLength) {
          for (let i = 0; i < byteLength; i++) {
            this[offset + byteLength - 1 - i] = value & 0xff;
            value = Math.floor(value / 256);
          }
          return offset + byteLength;
        };

        Buffer.concat = function(list, totalLength) {
          if (totalLength === undefined) {
            totalLength = list.reduce((acc, val) => acc + val.length, 0);
          }
          let result = Buffer(totalLength);
          let offset = 0;
          for (let buf of list) {
            result.set(buf, offset);
            offset += buf.length;
          }
          return result;
        };

        Buffer.isBuffer = function(obj) {
          return obj != null && (obj._isBuffer === true || obj instanceof Buffer);
        };

        Buffer.byteLength = function(str, encoding) {
          if (typeof str !== 'string') {
            return str.buffer ? str.byteLength : (str.length || 0);
          }
          return new TextEncoder().encode(str).length;
        };

        // Expose globally
        if (typeof globalThis !== 'undefined' && !globalThis.Buffer) {
          globalThis.Buffer = Buffer;
        }
        if (typeof globalThis !== 'undefined' && !globalThis.Buffer) {
          globalThis.Buffer = Buffer;
        }

        module.exports = { Buffer: Buffer };
        return module.exports;
      })();

      /**
       * fs polyfill
       */
      polyfills.fs = (function() {
        const module = { exports: {} };
        const exports = module.exports;

        // Dynamically retrieve the resolved FileSystem instance
        function getFS() {
          const fsInstance = runtimeServices.fileSystem.instance;
          if (!fsInstance || typeof fsInstance.existsSync !== 'function') {
            throw new Error("FileSystem Error: globalThis.fileSystem is not ready or initialized.");
          }
          return fsInstance;
        }

        // --- Path Normalization & Resolution Helpers ---

        function normalizePath(pathStr) {
          const parts = pathStr.split('/').filter(Boolean);
          const stack = [];
          for (const part of parts) {
            if (part === '.') continue;
            if (part === '..') {
              stack.pop();
            } else {
              stack.push(part);
            }
          }
          return '/' + stack.join('/');
        }

        function getRootFolder() {
          let root = runtimeServices.fileSystem.rootfolder;
          if (root && !root.startsWith('/')) root = '/' + root;
          if (root && !root.endsWith('/')) root = root + '/';
          return root;
        }

        function resolveZipPath(p) {
          if (!p) return getRootFolder().slice(1).replace(/\/+$/, '');
          
          const rawPath = String(p ?? '.');
          const cwd = (globalThis.process && typeof globalThis.process.cwd === 'function') ? globalThis.process.cwd() : '/';
          const resolved = rawPath.startsWith('/') ? rawPath : `${cwd}/${rawPath}`;

          const normalized = normalizePath(resolved);
          const root = getRootFolder(); 

          let fullPath = normalized;
          if (root && !fullPath.startsWith(root)) {
            const cleanNorm = fullPath.startsWith('/') ? fullPath.slice(1) : fullPath;
            const cleanRoot = root.startsWith('/') ? root.slice(1) : root;
            fullPath = cleanRoot + cleanNorm;
          }

          return fullPath.replace(/^\/+/, "").replace(/\/+$/, "");
        }

        function resolveCacheTarget(p) {
          const fsInstance = getFS();
          const resolved = resolveZipPath(p);
          if (fsInstance.existsSync(resolved)) {
            return { path: resolved, isFallback: false };
          }
          const fallbackPath = resolved ? `${resolved}/index.html` : 'index.html';
          if (fsInstance.existsSync(fallbackPath)) {
            return { path: fallbackPath, isFallback: true };
          }
          return null;
        }

        // --- Synchronous Methods ---

        exports.existsSync = function(filePath) {
          try {
            const match = resolveCacheTarget(filePath);
            if (match) return true;

            const targetDir = resolveZipPath(filePath);
            const prefix = targetDir.endsWith('/') ? targetDir : targetDir + '/';
            return getFS().listFilesSync().some(file => file.startsWith(prefix));
          } catch (e) {
            return false;
          }
        };

        exports.readdirSync = function(dirPath = '.') {
          const fsInstance = getFS();
          const target = resolveZipPath(dirPath || '.');
          const prefix = target ? (target.endsWith('/') ? target : target + '/') : '';
          const entries = new Map();
          for (const file of fsInstance.listFilesSync()) {
            if (!file.startsWith(prefix)) continue;
            const rest = file.slice(prefix.length);
            if (!rest) continue;
            const slash = rest.indexOf('/');
            entries.set(slash === -1 ? rest : rest.slice(0, slash), slash !== -1);
          }
          return Array.from(entries.keys()).sort((a,b) => a.localeCompare(b, undefined, { numeric: true }));
        };

        exports.statSync = function(filePath) {
          const match = resolveCacheTarget(filePath);
          const exists = exports.existsSync(filePath);

          if (!exists && !match) {
            const err = new Error(`ENOENT: no such file or directory, stat '${filePath}'`);
            err.code = 'ENOENT';
            err.errno = -2;
            err.path = filePath;
            err.syscall = 'stat';
            throw err;
          }

          const isDir = !match && exists;
          let size = 1024;
          let mimeType = isDir ? 'inode/directory' : 'application/octet-stream';

          if (!isDir && match) {
            const fileData = getFS().readFileSync(match.path, 'binary');
            size = fileData ? (fileData.byteLength || fileData.length || 0) : 0;
            
            if (typeof inferMime === 'function') {
              mimeType = inferMime(match.path);
            }
          }

          return {
            isDirectory: () => isDir,
            isFile: () => !isDir,
            size: size,
            mime: mimeType,
            mtime: new Date(),
            ino: 0,
            mode: isDir ? 16877 : 33188,
            uid: 0,
            gid: 0,
            ctime: new Date(),
            birthtime: new Date()
          };
        };

        exports.lstatSync = function(filePath) {
          try {
            const stats = exports.statSync(filePath);
            stats.syscall = 'lstat';
            return stats;
          } catch (err) {
            if (err.message && err.message.includes('stat')) {
              err.message = err.message.replace('stat', 'lstat');
              err.syscall = 'lstat';
            }
            throw err;
          }
        };

        exports.readFileSync = function(filePath, options) {
          const match = resolveCacheTarget(filePath);
          if (!match) {
            throw new Error(`ENOENT: no such file or directory, open '${filePath}'`);
          }

          const encoding = typeof options === 'string' ? options : (options && options.encoding);
          const data = getFS().readFileSync(match.path, encoding === 'utf8' ? 'utf8' : 'binary');

          if (encoding) {
            return typeof data === 'string' ? data : new TextDecoder().decode(data);
          }

          return (typeof Buffer !== 'undefined') ? Buffer.from(data) : data;
        };

        exports.readdirSync = function(filePath, options) {
          const targetDir = resolveZipPath(filePath);
          const prefix = targetDir.endsWith('/') ? targetDir : targetDir + '/';
          const entries = new Set();

          const allFiles = getFS().listFilesSync();
          
          allFiles.forEach((relativePath) => {
            if (relativePath.startsWith(prefix)) {
              const subPath = relativePath.slice(prefix.length);
              if (subPath) {
                const firstSegment = subPath.split('/')[0];
                entries.add(firstSegment);
              }
            }
          });

          const resultArray = Array.from(entries);
          if (resultArray.length === 0 && !exports.existsSync(filePath)) {
            throw new Error(`ENOENT: no such file or directory, scandir '${filePath}'`);
          }
          return resultArray;
        };

        exports.writeFileSync = function(filePath, content, options) {
          const targetPath = resolveZipPath(filePath);
          getFS().writeFileSync(targetPath, content);
        };

        // --- Callback-Based Async Methods ---

        exports.stat = function(filePath, options, callback) {
          const cb = typeof options === 'function' ? options : callback;
          try {
            const stats = exports.statSync(filePath);
            if (cb) cb(null, stats);
          } catch (err) {
            if (cb) cb(err);
          }
        };

        exports.lstat = function(filePath, options, callback) {
          const cb = typeof options === 'function' ? options : callback;
          try {
            const stats = exports.lstatSync(filePath);
            if (cb) cb(null, stats);
          } catch (err) {
            if (cb) cb(err);
          }
        };

        exports.readFile = function(filePath, options, callback) {
          const cb = typeof options === 'function' ? options : (typeof callback === 'function' ? callback : null);
          try {
            const result = exports.readFileSync(filePath, options);
            if (cb) cb(null, result);
          } catch (err) {
            if (cb) cb(err);
          }
        };

        exports.readdir = function(filePath, options, callback) {
          const cb = typeof options === 'function' ? options : callback;
          try {
            const entries = exports.readdirSync(filePath);
            if (cb) cb(null, entries);
          } catch (err) {
            if (cb) cb(err);
          }
        };

        exports.writeFile = function(filePath, content, options, callback) {
          const cb = typeof options === 'function' ? options : callback;
          try {
            exports.writeFileSync(filePath, content, options);
            if (cb) cb(null);
          } catch (err) {
            if (cb) cb(err);
          }
        };

        // --- Streams ---

        exports.createReadStream = function(filePath, options) {
          const Readable = (typeof polyfills !== 'undefined' && polyfills.stream) 
            ? polyfills.stream.Readable 
            : class {
                constructor() { this._listeners = {}; }
                push(data) { if (this.onData) this.onData(data); }
                emit(event, err) { if (this._listeners[event]) this._listeners[event](err); }
                on(event, fn) { this._listeners[event] = fn; }
              };

          const stream = new Readable();
          
          // Defer read execution to allow event listener attachment (e.g. stream.on('error'))
          setTimeout(() => {
            try {
              const match = resolveCacheTarget(filePath);
              if (!match) {
                throw new Error(`ENOENT: no such file or directory, open '${filePath}'`);
              }
              
              const data = getFS().readFileSync(match.path, 'binary');
              if (stream.push) {
                stream.push(data instanceof Uint8Array ? data : new Uint8Array(data));
                stream.push(null);
              }
            } catch (err) {
              if (stream.emit) stream.emit('error', err);
            }
          }, 0);

          return stream;
        };

        // --- Promise API ---

        exports.promises = {
          readFile: async function(filePath, options) {
            return exports.readFileSync(filePath, options);
          },
          stat: async function(filePath) {
            return exports.statSync(filePath);
          },
          lstat: async function(filePath) {
            return exports.lstatSync(filePath);
          },
          readdir: async function(filePath, options) {
            return exports.readdirSync(filePath, options);
          },
          writeFile: async function(filePath, content, options) {
            return exports.writeFileSync(filePath, content, options);
          }
        };

        // --- Streams ---

        function ReadStream(filePath, options) {
          if (!(this instanceof ReadStream)) {
            return new ReadStream(filePath, options);
          }
          polyfills.stream.Readable.call(this, options);
          this.path = filePath;
        }
        Object.setPrototypeOf(ReadStream.prototype, polyfills.stream.Readable.prototype);

        // Expose ReadStream on exports for external 'instanceof' checks
        exports.ReadStream = ReadStream;

        exports.createReadStream = function(filePath, options) {
          const stream = new ReadStream(filePath, options);
          
          // Defer read execution to allow event listener attachment (e.g. stream.on('error'))
          setTimeout(() => {
            try {
              const match = resolveCacheTarget(filePath);
              if (!match) {
                throw new Error(`ENOENT: no such file or directory, open '${filePath}'`);
              }
              
              const data = getFS().readFileSync(match.path, 'binary');
              if (typeof stream.push === 'function') {
                stream.push(data instanceof Uint8Array ? data : new Uint8Array(data));
                stream.push(null);
              }
            } catch (err) {
              if (typeof stream.emit === 'function') stream.emit('error', err);
            }
          }, 0);

          return stream;
        };

        return module.exports;
      })();

      /**
       * os
       */
      polyfills.os = (function() {
        const module = { exports: {} };
        const exports = module.exports;

        exports.hostname = () => 'localhost';
        exports.platform = () => 'browser';
        exports.arch = () => 'x64';
        exports.release = () => '1.0.0';
        exports.uptime = () => 0;
        exports.loadavg = () => [0, 0, 0];
        exports.totalmem = () => 1024 * 1024 * 1024;
        exports.freemem = () => 512 * 1024 * 1024;
        exports.cpus = () => [{ model: 'Virtual Browser CPU', speed: 2000 }];
        exports.networkInterfaces = () => ({});
        exports.EOL = '\n';

        return module.exports;
      })();

      /**
       * vm (browser-compatible subset)
       *
       * ytdl-core uses vm.Script(code).runInNewContext({sig/ncode}) to
       * execute YouTube's signature and throttling transforms. The worker
       * cannot create a separate V8 isolate, so contexts are lightweight
       * scoped objects rather than security boundaries.
       */
      polyfills.vm = (function() {
        const module = { exports: {} };
        const contexts = new WeakSet();
        const blockedHostGlobals = new Set([
          'process', 'require', 'module', 'exports', 'Buffer',
          'fileSystem', 'nodeEmulator', 'network', 'polyfills',
          'window', 'document', 'self'
        ]);
        const executeInContext = new Function('code', 'with (this) { return eval(code); }');

        function normalizeOptions(options) {
          return typeof options === 'string' ? {filename:options} : (options || {});
        }

        function createContext(sandbox = {}) {
          if (sandbox == null || typeof sandbox !== 'object') {
            throw new TypeError('The sandbox argument must be an object.');
          }
          if (contexts.has(sandbox)) return sandbox;
          if (!Object.prototype.hasOwnProperty.call(sandbox, 'globalThis')) {
            Object.defineProperty(sandbox, 'globalThis', {value:sandbox, writable:true, configurable:true});
          }
          if (!Object.prototype.hasOwnProperty.call(sandbox, 'global')) {
            Object.defineProperty(sandbox, 'global', {value:sandbox, writable:true, configurable:true});
          }
          contexts.add(sandbox);
          return sandbox;
        }

        function createScope(context) {
          return new Proxy(context, {
            has(target, key) {
              return key !== Symbol.unscopables && key !== 'code';
            },
            get(target, key, receiver) {
              if (key === Symbol.unscopables) return undefined;
              if (Reflect.has(target, key)) return Reflect.get(target, key, receiver);
              if (typeof key === 'string' && blockedHostGlobals.has(key)) return undefined;
              return globalThis[key];
            },
            set(target, key, value) {
              target[key] = value;
              return true;
            }
          });
        }

        function withSourceURL(code, options) {
          const filename = String(options?.filename || '').replace(/[\r\n]/g, '');
          return filename ? String(code) + '\n//# sourceURL=' + filename : String(code);
        }

        function runInNewContext(code, sandbox = {}, options = {}) {
          const context = createContext(sandbox);
          return executeInContext.call(createScope(context), withSourceURL(code, normalizeOptions(options)));
        }

        function runInContext(code, context, options = {}) {
          if (!context || !contexts.has(context)) {
            throw new TypeError('The context argument must be a contextified object. Use vm.createContext() first.');
          }
          return executeInContext.call(createScope(context), withSourceURL(code, normalizeOptions(options)));
        }

        function runInThisContext(code, options = {}) {
          return (0, eval)(withSourceURL(code, normalizeOptions(options)));
        }

        class Script {
          constructor(code, options = {}) {
            if (typeof code !== 'string' && !(code instanceof String)) {
              throw new TypeError('The "code" argument must be of type string.');
            }
            this.code = String(code);
            this.options = normalizeOptions(options);
            // Compile at construction, like vm.Script, without executing it.
            new Function(this.code);
          }

          runInNewContext(sandbox = {}, options = {}) {
            return runInNewContext(this.code, sandbox, {...this.options, ...normalizeOptions(options)});
          }

          runInContext(context, options = {}) {
            return runInContext(this.code, context, {...this.options, ...normalizeOptions(options)});
          }

          runInThisContext(options = {}) {
            return runInThisContext(this.code, {...this.options, ...normalizeOptions(options)});
          }

          createCachedData() {
            return new Uint8Array(0);
          }
        }

        module.exports = {
          Script,
          createContext,
          isContext: context => !!context && contexts.has(context),
          runInNewContext,
          runInContext,
          runInThisContext,
          createScript: (code, options) => new Script(code, options)
        };
        return module.exports;
      })();

      /**
       * url
       */
      polyfills.url = (function() {
        const module = { exports: {} };
        const exports = module.exports;

        exports.parse = function(urlString, parseQueryString, slashesDenoteHost) {
          try {
            // Use standard browser URL parser as underlying engine
            const base = 'http://localhost';
            const parsed = new URL(urlString, base);

            const queryObj = {};
            if (parseQueryString) {
              parsed.searchParams.forEach((val, key) => {
                if (queryObj[key]) {
                  if (Array.isArray(queryObj[key])) {
                    queryObj[key].push(val);
                  } else {
                    queryObj[key] = [queryObj[key], val];
                  }
                } else {
                  queryObj[key] = val;
                }
              });
            }

            return {
              href: urlString,
              protocol: urlString.includes('://') ? parsed.protocol : null,
              slashes: urlString.includes('://'),
              auth: parsed.username ? `${parsed.username}:${parsed.password}` : null,
              host: parsed.host,
              hostname: parsed.hostname,
              port: parsed.port || null,
              search: parsed.search || null,
              query: parseQueryString ? queryObj : (parsed.search ? parsed.search.slice(1) : null),
              pathname: parsed.pathname,
              path: parsed.pathname + parsed.search,
              hash: parsed.hash || null
            };
          } catch (e) {
            // Fallback for relative or partial paths
            const queryIdx = urlString.indexOf('?');
            const pathname = queryIdx !== -1 ? urlString.slice(0, queryIdx) : urlString;
            const search = queryIdx !== -1 ? urlString.slice(queryIdx) : null;

            return {
              href: urlString,
              pathname: pathname,
              search: search,
              path: urlString,
              query: parseQueryString && search ? parseSearchParams(search.slice(1)) : (search ? search.slice(1) : null)
            };
          }
        };

        function parseSearchParams(searchStr) {
          const obj = {};
          const params = new URLSearchParams(searchStr);
          params.forEach((val, key) => {
            obj[key] = val;
          });
          return obj;
        }

        exports.format = function(urlObj) {
          if (typeof urlObj === 'string') return urlObj;
          let out = urlObj.pathname || '';
          if (urlObj.search) {
            out += urlObj.search;
          } else if (urlObj.query && typeof urlObj.query === 'object') {
            const params = new URLSearchParams(urlObj.query).toString();
            if (params) out += '?' + params;
          }
          return out;
        };

        exports.resolve = function(from, to) {
          try {
            const base = new URL(from, 'http://localhost');
            const resolved = new URL(to, base);
            return resolved.pathname + resolved.search;
          } catch (e) {
            return to;
          }
        };

        exports.URL = globalThis.URL;
        exports.URLSearchParams = globalThis.URLSearchParams;

        return module.exports;
      })();

      /**
       * http
       */
      polyfills.http = (function() {
        const module = { exports: {} };
        const exports = module.exports;
        const EventEmitter = polyfills.events;
        const Stream = polyfills.stream;

        // Node standard HTTP methods list required by the 'methods' npm package
        exports.METHODS = [
          'ACL', 'BIND', 'CHECKOUT', 'CONNECT', 'COPY', 'DELETE', 'GET', 'HEAD',
          'LINK', 'LOCK', 'M-SEARCH', 'MERGE', 'MKACTIVITY', 'MKCALENDAR', 'MKCOL',
          'MOVE', 'NOTIFY', 'OPTIONS', 'PATCH', 'POST', 'PROPFIND', 'PROPPATCH',
          'PURGE', 'PUT', 'REBIND', 'REPORT', 'SEARCH', 'SOURCE', 'SUBSCRIBE',
          'TRACE', 'UNBIND', 'UNLINK', 'UNLOCK', 'UNSUBSCRIBE'
        ];

        exports.STATUS_CODES = {
          100: 'Continue', 101: 'Switching Protocols',
          200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content',
          301: 'Moved Permanently', 302: 'Found', 304: 'Not Modified',
          400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed',
          500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Unavailable'
        };

        /**
         * Simulated HTTP Server (implements listen/emit request)
         */
        class Server extends EventEmitter {
          constructor(requestListener) {
            super();
            if (requestListener) {
              this.on('request', requestListener);
            }
            this.listening = false;
          }

          listen(port, host, callback) {
            const cb = typeof port === 'function' ? port : (typeof host === 'function' ? host : callback);
            const portNum = typeof port === 'number' || typeof port === 'string' ? String(port) : '3000';
            
            this.listening = true;
            this._port = Number(portNum) || 3000;
            serverRegistry.register(portNum, this);
            try { nodeEmulator?.dispatchEvent?.('serverstart', this, portNum); } catch (_) {}
            if (cb) cb();
            return this;
          }

          close(cb) {
            const ports = serverRegistry.unregister(this);
            this.listening = false;
            try { nodeEmulator?.dispatchEvent?.('serverclose', this, ports[0] ?? null); } catch (_) {}
            if (cb) cb();
            return this;
          }
        }

        /**
         * IncomingMessage stream wrapper for request handling in Express
         */
        class IncomingMessage extends Stream.Readable {
          constructor(url, method = 'GET', headers = {}, body = null, deferBodyEnd = false) {
            super();
            this.url = url || '/';
            this.method = method.toUpperCase();
            this.headers = {};
            
            if (headers) {
              for (const k of Object.keys(headers)) {
                this.headers[k.toLowerCase()] = headers[k];
              }
            }

            this.rawHeaders = [];
            this.statusCode = 200;
            this.statusMessage = 'OK';
            
            // Setup socket/connection properties required by isFinished
            this.connection = new EventEmitter();
            this.connection.readable = true;
            this.connection.writable = true;
            this.socket = this.connection;

            this.complete = false;
            this.upgrade = false;

            // The lightweight Readable polyfill emits pushed chunks synchronously.
            // A real Node IncomingMessage, however, buffers request data until the
            // server/transport has had a chance to attach its data/end listeners.
            // Engine.IO polling POSTs rely on exactly that behavior: it installs
            // req.on("data") and req.on("end") after the request object is created.
            // Defer delivery one turn so those listeners cannot miss the body/end.
            const payload = (body !== null && body !== undefined)
              ? (typeof body === 'object' ? JSON.stringify(body) : String(body))
              : null;

            if (!deferBodyEnd) {
              setTimeout(() => {
                if (this.destroyed) return;
                if (payload !== null) this.push(payload);
                this.push(null);
                this.complete = true;
              }, 0);
            }
          }

          resume() {
            // Match Readable semantics closely enough for body-parser/finalhandler.
            this.readableFlowing = true;
            if (this._readableState) this._readableState.flowing = true;
            return this;
          }

          pause() {
            this.readableFlowing = false;
            if (this._readableState) this._readableState.flowing = false;
            return this;
          }

          setEncoding(encoding) {
            this._encoding = encoding;
            return this;
          }
        }

        /**
         * ServerResponse mock used to bridge res.send()/res.end() to frontend Promises
         */
        class ServerResponse extends Stream.Writable {
          constructor(onComplete) {
            super();
            this._onComplete = onComplete;
            this.statusCode = 200;
            this.statusMessage = 'OK';
            this._headers = {};
            this.headersSent = false;
            this.chunks = [];

            // Setup socket/connection properties required by isFinished
            this.connection = new EventEmitter();
            this.connection.writable = true;
            this.connection.readable = true;
            this.socket = this.connection;

            // Stream completion flags
            this.finished = false;
            this.writableEnded = false;
          }

          setHeader(name, value) {
            this._headers[name.toLowerCase()] = value;
            return this;
          }

          getHeader(name) {
            return this._headers[name.toLowerCase()];
          }

          removeHeader(name) {
            delete this._headers[name.toLowerCase()];
            return this;
          }

          writeHead(statusCode, statusMessage, headers) {
            if (typeof statusMessage === 'object') {
              headers = statusMessage;
              statusMessage = exports.STATUS_CODES[statusCode] || 'OK';
            }
            this.statusCode = statusCode;
            this.statusMessage = statusMessage || exports.STATUS_CODES[statusCode] || 'OK';

            if (headers) {
              for (const k of Object.keys(headers)) {
                this.setHeader(k, headers[k]);
              }
            }
            this.headersSent = true;
            return this;
          }

          write(chunk, encoding, callback) {
            if (this.finished || this.writableEnded) {
              if (callback) callback(new Error('write after end'));
              return false;
            }
            if (chunk) {
              if (typeof chunk === 'string') {
                this.chunks.push(new TextEncoder().encode(chunk));
              } else {
                this.chunks.push(chunk);
              }
            }
            if (callback) callback();
            return true;
          }

          end(data, encoding, callback) {
            if (typeof data === 'function') {
              callback = data;
              data = null;
            } else if (typeof encoding === 'function') {
              callback = encoding;
              encoding = null;
            }

            if (this.finished || this.writableEnded) {
              if (callback) callback();
              return this;
            }

            if (data) {
              this.write(data, encoding);
            }

            // Mark finished flags immediately
            this.finished = true;
            this.writableEnded = true;
            if (this.socket) {
              this.socket.writable = false;
            }

            // Consolidate response buffer
            let totalLength = this.chunks.reduce((acc, c) => acc + (c ? c.length : 0), 0);
            let combined = new Uint8Array(totalLength);
            let offset = 0;
            for (const chunk of this.chunks) {
              if (chunk) {
                combined.set(chunk, offset);
                offset += chunk.length;
              }
            }

            if (this._onComplete) {
              const responseHeaders = new Headers();
              for (const [key, val] of Object.entries(this._headers)) {
                // Normalize array headers (like set-cookie) for the Web API
                if (Array.isArray(val)) {
                  val.forEach(v => responseHeaders.append(key, v));
                } else {
                  responseHeaders.set(key, val);
                }
              }

              // Generate the native Response
              const webResponse = new Response(combined, {
                status: this.statusCode,
                statusText: this.statusMessage,
                headers: responseHeaders
              });

              // Fire the callback synchronously with the Response object
              this._onComplete(webResponse);
            }

            this.emit('finish');
            if (callback) callback();
            return this;
          }
        }

        exports.Server = Server;
        exports.IncomingMessage = IncomingMessage;
        exports.ServerResponse = ServerResponse;

        exports.createServer = function(requestListener) {
          return new Server(requestListener);
        };

        return module.exports;
      })();

      /**
       * https
       */
      polyfills.https = (function() {
        const module = { exports: {} };
        const http = polyfills.http;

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

      /**
       * zlib
       */
      polyfills.zlib = (function() {
        const module = { exports: {} };
        const exports = module.exports;
        const Stream = polyfills.stream;

        // Base Zlib class inheriting from stream.Transform (or fallback to stream.Stream)
        function ZlibBase() {
          const BaseStream = (Stream && Stream.Transform) ? Stream.Transform : Stream.Stream;
          if (BaseStream) {
            BaseStream.call(this);
          }
        }
        
        const BaseStreamProto = (Stream && Stream.Transform) ? Stream.Transform.prototype : (Stream ? Stream.Stream.prototype : null);
        if (BaseStreamProto) {
          Object.setPrototypeOf(ZlibBase.prototype, BaseStreamProto);
        }

        // Pass-through mock implementation for streams in case something tries to pipe to them
        ZlibBase.prototype._transform = function(chunk, encoding, callback) {
          if (typeof this.push === 'function') this.push(chunk);
          if (callback) callback();
        };
        ZlibBase.prototype.write = function(chunk, encoding, callback) {
          if (typeof this.push === 'function') this.push(chunk);
          if (callback) callback();
          return true;
        };
        ZlibBase.prototype.end = function(chunk, encoding, callback) {
          if (chunk) this.write(chunk, encoding);
          if (typeof this.emit === 'function') this.emit('end');
          if (callback) callback();
        };

        // Standard zlib stream classes used by Node
        const classNames = [
          'Gzip', 'Gunzip', 'Deflate', 'Inflate', 'DeflateRaw', 'InflateRaw', 'Unzip'
        ];

        classNames.forEach(name => {
          const Ctor = function(options) {
            ZlibBase.call(this);
          };
          Object.setPrototypeOf(Ctor.prototype, ZlibBase.prototype);
          
          // Export the class
          exports[name] = Ctor;
          
          // Export the factory method
          exports['create' + name] = function(options) {
            return new Ctor(options);
          };
        });

        // Common constants referenced by Express middlewares (like 'compression')
        exports.constants = {
          Z_OK: 0,
          Z_STREAM_END: 1,
          Z_NEED_DICT: 2,
          Z_ERRNO: -1,
          Z_STREAM_ERROR: -2,
          Z_DATA_ERROR: -3,
          Z_MEM_ERROR: -4,
          Z_BUF_ERROR: -5,
          Z_VERSION_ERROR: -6,
          Z_NO_COMPRESSION: 0,
          Z_BEST_SPEED: 1,
          Z_BEST_COMPRESSION: 9,
          Z_DEFAULT_COMPRESSION: -1
        };

        // Mock static methods
        exports.gzip = exports.gzipSync = function(buffer, options, callback) {
          const cb = typeof options === 'function' ? options : callback;
          if (cb) cb(null, buffer);
          return buffer;
        };
        exports.gunzip = exports.gunzipSync = exports.gzipSync;
        exports.deflate = exports.deflateSync = exports.gzipSync;
        exports.inflate = exports.inflateSync = exports.gzipSync;

        return module.exports;
      })();

      /**
       * crypto
       */
      polyfills.crypto = (function() {
        const module = { exports: {} };
        const exports = module.exports;

        // Simple hashing fallback for browser environments
        function simpleHash(str) {
          let hash = 0;
          for (let i = 0; i < str.length; i++) {
            const char = str.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash |= 0; // Convert to 32bit integer
          }
          return Math.abs(hash).toString(16);
        }

        function Hash(algorithm) {
          this.algorithm = algorithm;
          this.buffer = [];
        }

        Hash.prototype.update = function(data) {
          if (data) {
            if (typeof data !== 'string') {
              data = new TextDecoder().decode(data);
            }
            this.buffer.push(data);
          }
          return this;
        };

        Hash.prototype.digest = function(encoding) {
          const combined = this.buffer.join('');
          const rawHash = simpleHash(combined);
          
          // Pad out to resemble standard hex output length
          const hex = (rawHash + '1234567890abcdef1234567890abcdef').slice(0, 32);

          if (encoding === 'base64') {
            try {
              return btoa(hex);
            } catch (e) {
              return hex;
            }
          }
          return hex;
        };

        exports.createHash = function(algorithm) {
          return new Hash(algorithm || 'sha1');
        };

        exports.createHmac = function(algorithm, key) {
          return exports.createHash(algorithm);
        };

        exports.randomBytes = function(size, callback) {
          const bytes = new Uint8Array(size);
          if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
            crypto.getRandomValues(bytes);
          } else {
            for (let i = 0; i < size; i++) {
              bytes[i] = Math.floor(Math.random() * 256);
            }
          }

          if (callback) {
            callback(null, bytes);
            return;
          }

          // Support Node's buffer/object output wrapper if needed
          return {
            toString: (enc) => {
              let hex = Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
              return enc === 'base64' ? btoa(hex) : hex;
            },
            buffer: bytes
          };
        };

        exports.randomFillSync = function(buffer, offset, size) {
          const target = buffer.subarray ? buffer.subarray(offset, offset + size) : buffer;
          if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
            crypto.getRandomValues(target);
          }
          return buffer;
        };

        return module.exports;
      })();

      /**
       * querystring
       */
      polyfills.querystring = (function() {
        const module = { exports: {} };
        const exports = module.exports;

        exports.stringify = function(obj, sep, eq, options) {
          sep = sep || '&';
          eq = eq || '=';
          if (!obj || typeof obj !== 'object') return '';

          return Object.keys(obj)
            .map(k => {
              const ks = encodeURIComponent(k);
              const val = obj[k];
              if (Array.isArray(val)) {
                return val.map(v => `${ks}${eq}${encodeURIComponent(v)}`).join(sep);
              }
              return `${ks}${eq}${encodeURIComponent(val !== undefined ? val : '')}`;
            })
            .filter(Boolean)
            .join(sep);
        };

        exports.parse = function(qs, sep, eq, options) {
          sep = sep || '&';
          eq = eq || '=';
          const obj = {};

          if (!qs || typeof qs !== 'string') return obj;

          const pairs = qs.split(sep);
          for (const pair of pairs) {
            const eqIdx = pair.indexOf(eq);
            const key = eqIdx === -1 ? pair : pair.slice(0, eqIdx);
            const val = eqIdx === -1 ? '' : pair.slice(eqIdx + eq.length);

            const decodedKey = decodeURIComponent(key.replace(/\+/g, ' '));
            const decodedVal = decodeURIComponent(val.replace(/\+/g, ' '));

            if (Object.prototype.hasOwnProperty.call(obj, decodedKey)) {
              if (!Array.isArray(obj[decodedKey])) {
                obj[decodedKey] = [obj[decodedKey]];
              }
              obj[decodedKey].push(decodedVal);
            } else {
              obj[decodedKey] = decodedVal;
            }
          }

          return obj;
        };

        exports.escape = function(str) {
          return encodeURIComponent(str);
        };

        exports.unescape = function(str) {
          return decodeURIComponent(str.replace(/\+/g, ' '));
        };

        return module.exports;
      })();

      /**
       * net
       */
      polyfills.net = (function() {
        const module = { exports: {} };
        const exports = module.exports;
        const EventEmitter = polyfills.events;
        const Stream = polyfills.stream;

        /**
         * Simulated Socket class bridging Node streams to WebSockets
         */
        class Socket extends Stream.Duplex {
          constructor(options = {}) {
            super(options);
            this.connecting = false;
            this.remoteAddress = '127.0.0.1';
            this.remoteFamily = 'IPv4';
            this.remotePort = 3000;
            this.localAddress = '127.0.0.1';
            this.localPort = 80;
            this.bytesRead = 0;
            this.bytesWritten = 0;
            this.encrypted = false;
            
            this._ws = null;
            this._pendingWrites = [];
            this._socketTimeout = 0;
            this._socketTimeoutHandle = null;
          }

          connect(options, cb) {
            // Normalize arguments: connect(port, host, cb) vs connect(options, cb)
            let port, host;
            if (typeof options === 'number' || typeof options === 'string') {
              port = options;
              host = arguments[1];
              if (typeof host === 'function') {
                cb = host;
                host = 'localhost';
              }
            } else {
              port = options.port;
              host = options.host || 'localhost';
              cb = arguments[1] || cb;
            }

            this.remotePort = port;
            this.remoteAddress = host || '127.0.0.1';

            this.connecting = true;
            if (cb) this.once('connect', cb);

            // Map TCP connection to a WebSocket URL so networkInterceptors can catch it
            const protocol = (String(port) === '443' || String(port) === '8443') ? 'wss:' : 'ws:';
            const wsUrl = `${protocol}//${this.remoteAddress}:${this.remotePort}`;

            // Instantiate our InterceptableWebSocket
            this._ws = new globalThis.WebSocket(wsUrl, 'tcp-tunnel');
            this._ws.binaryType = 'arraybuffer'; // Crucial for raw byte streams
            const bindDomainCallback = callback => this.domain ? this.domain.bind(callback) : callback;

            this._ws.onopen = bindDomainCallback(() => {
              this.connecting = false;
              this._resetTimeout();
              this.emit('connect');

              // Flush any data written while the connection was establishing
              while (this._pendingWrites.length > 0) {
                const { chunk, callback } = this._pendingWrites.shift();
                this._ws.send(chunk);
                if (callback) callback();
              }
            });

            this._ws.onmessage = bindDomainCallback((e) => {
              let data = e.data;
              if (data instanceof ArrayBuffer) {
                // Fallback to Uint8Array if Buffer isn't polyfilled globally
                data = typeof Buffer !== 'undefined' ? Buffer.from(data) : new Uint8Array(data);
              }
              this.bytesRead += data.length;
              this._resetTimeout();
              this.push(data); // Push into the Node stream readable buffer
            });

            this._ws.onclose = bindDomainCallback(() => {
              this._ws = null;
              this.destroy();
            });

            this._ws.onerror = bindDomainCallback((err) => {
              this.emit('error', err);
            });

            return this;
          }

          // Node Stream implementation for writing data
          _write(chunk, encoding, callback) {
            this.bytesWritten += chunk.length;
            this._resetTimeout();
            
            if (this._ws && this._ws.readyState === globalThis.WebSocket.OPEN) {
              this._ws.send(chunk);
              if (callback) callback();
            } else {
              // Queue until connected
              this._pendingWrites.push({ chunk, callback });
            }
          }
          
          // Node Stream implementation for reading data (handled reactively via push)
          _read(size) {
            // No-op: Data is pushed to the stream buffer reactively from ws.onmessage
          }

          setEncoding(encoding) { return super.setEncoding(encoding); }

          cork() { return super.cork(); }
          uncork() { return super.uncork(); }

          _resetTimeout() {
            if (this._socketTimeoutHandle !== null) {
              globalThis.clearTimeout(this._socketTimeoutHandle);
              this._socketTimeoutHandle = null;
            }
            if (this._socketTimeout > 0 && !this.destroyed) {
              this._socketTimeoutHandle = globalThis.setTimeout(() => {
                this._socketTimeoutHandle = null;
                if (!this.destroyed) this.emit('timeout');
              }, this._socketTimeout);
            }
            return this;
          }

          setTimeout(timeout, callback) {
            if (callback) this.on('timeout', callback);
            this._socketTimeout = Math.max(0, Number(timeout) || 0);
            return this._resetTimeout();
          }
          setNoDelay(noDelay) { return this; }
          setKeepAlive(enable, initialDelay) { return this; }
          
          address() {
            return { port: this.localPort, family: this.localFamily, address: this.localAddress };
          }

          destroy(error, callback) {
            if (this.destroyed) {
              if (callback) callback(error);
              return this;
            }
            const socket = this._ws;
            this._ws = null;
            if (this._socketTimeoutHandle !== null) {
              globalThis.clearTimeout(this._socketTimeoutHandle);
              this._socketTimeoutHandle = null;
            }
            const pendingWrites = this._pendingWrites.splice(0);
            for (const pending of pendingWrites) {
              if (pending.callback) pending.callback(error || new Error('Socket closed before the write completed.'));
            }
            const result = super.destroy(error, callback);
            if (socket && socket.readyState !== globalThis.WebSocket.CLOSED) socket.close();
            return result;
          }
        }

        /**
         * Simulated Server class
         */
        class Server extends EventEmitter {
          constructor(connectionListener) {
            super();
            if (connectionListener) {
              this.on('connection', connectionListener);
            }
            this.listening = false;
          }

          listen(port, host, callback) {
            const cb = typeof port === 'function' ? port : (typeof host === 'function' ? host : callback);
            const portNum = typeof port === 'number' || typeof port === 'string' ? String(port) : '3000';
            
            this.listening = true;
            serverRegistry.register(portNum, this);
            try { nodeEmulator?.dispatchEvent?.('serverstart', this, portNum); } catch (_) {}
            if (cb) cb();
            return this;
          }

          close(cb) {
            const ports = serverRegistry.unregister(this);
            this.listening = false;
            try { nodeEmulator?.dispatchEvent?.('serverclose', this, ports[0] ?? null); } catch (_) {}
            if (cb) cb();
            return this;
          }

          address() {
            return this.listening
              ? { port: this._port || 3000, family: 'IPv4', address: '127.0.0.1' }
              : null;
          }
        }

        exports.Socket = Socket;
        exports.Server = Server;

        exports.createServer = function(options, connectionListener) {
          if (typeof options === 'function') {
            connectionListener = options;
            options = {};
          }
          return new Server(connectionListener);
        };

        exports.connect = function(...args) {
          const socket = new Socket();
          return socket.connect(...args);
        };
        exports.createConnection = exports.connect;

        exports.isIP = function(input) {
          if (typeof input !== 'string') return 0;
          const parts = input.split('.');
          if (parts.length === 4 && parts.every(part => /^(0|[1-9]\\d{0,2})$/.test(part) && Number(part) <= 255)) return 4;
          if (!input.includes(':')) return 0;
          try {
            new URL('http://[' + input + ']/');
            return 6;
          } catch (_) { return 0; }
        };

        exports.isIPv4 = function(input) { return exports.isIP(input) === 4; };
        exports.isIPv6 = function(input) { return exports.isIP(input) === 6; };

        return module.exports;
      })();

      /**
       * punycode
       */
      polyfills.punycode = (function() {
        const module = { exports: {} };
        const exports = module.exports;

        // Basic ASCII/Unicode fallback converters
        exports.decode = function(input) {
          return input;
        };

        exports.encode = function(input) {
          return input;
        };

        exports.toUnicode = function(input) {
          return input;
        };

        exports.toASCII = function(input) {
          return input;
        };

        exports.ucs2 = {
          decode: function(string) {
            const output = [];
            let counter = 0;
            while (counter < string.length) {
              const value = string.charCodeAt(counter++);
              if (value >= 0xD800 && value <= 0xDBFF && counter < string.length) {
                const extra = string.charCodeAt(counter++);
                if ((extra & 0xFC00) === 0xDC00) {
                  output.push(((value & 0x3FF) << 10) + (extra & 0x3FF) + 0x10000);
                } else {
                  output.push(value);
                  counter--;
                }
              } else {
                output.push(value);
              }
            }
            return output;
          },
          encode: function(array) {
            return String.fromCodePoint(...array);
          }
        };

        exports.version = '2.1.1';

        return module.exports;
      })();

      /**
       * timers
       */
      polyfills.timers = (function() {
        const module = { exports: {} };
        const exports = module.exports;

        // Browser timers normally return numeric IDs, while Node's timers return
        // Timeout objects. engine.io uses Timeout.refresh() for its heartbeat timer.
        // Provide a small Node-compatible wrapper without replacing the browser's
        // global timer APIs.
        function nodeTimeout(callback, delay, ...args) {
          const handle = {
            _id: null,
            _callback: callback,
            _delay: delay,
            _args: args,
            _active: true,
            refresh() {
              if (!this._active) return this;
              if (this._id !== null) globalThis.clearTimeout(this._id);
              this._id = globalThis.setTimeout(this._callback, this._delay, ...this._args);
              return this;
            },
            ref() { return this; },
            unref() { return this; },
            hasRef() { return false; },
            close() {
              if (this._id !== null) globalThis.clearTimeout(this._id);
              this._active = false;
            },
            valueOf() { return this._id; }
          };
          handle.refresh();
          return handle;
        }

        function nodeClearTimeout(handle) {
          if (handle && typeof handle === 'object' && '_id' in handle) {
            handle._active = false;
            if (handle._id !== null) globalThis.clearTimeout(handle._id);
            return;
          }
          return globalThis.clearTimeout(handle);
        }

        exports.setTimeout = nodeTimeout;
        exports.clearTimeout = nodeClearTimeout;
        exports.setInterval = globalThis.setInterval;
        exports.clearInterval = globalThis.clearInterval;

        exports.setImmediate = function(callback, ...args) {
          return setTimeout(callback, 0, ...args);
        };

        exports.clearImmediate = function(id) {
          return clearTimeout(id);
        };

        exports.active = function(item) {
          // Legacy Node timer function stub
        };

        exports.unenroll = function(item) {
          // Legacy Node timer function stub
        };

        exports.enroll = function(item, msecs) {
          // Legacy Node timer function stub
        };

        return module.exports;
      })();

      /**
       * tls
       */
      polyfills.tls = (function() {
        const module = { exports: {} };
        const exports = module.exports;
        const EventEmitter = polyfills.events;
        const net = polyfills.net;

        if (!net) {
          throw new Error("[Polyfill Error] 'net' module must be defined before 'tls'");
        }

        /**
         * Simulated TLS SecurePair / TLSSocket wrapper extending net.Socket
         */
        class TLSSocket extends net.Socket {
          constructor(socket, options = {}) {
            super(options);
            this.encrypted = true;
            this.authorized = false;
            this.authorizationError = 'ERR_TLS_VALIDATION_UNAVAILABLE';
            if (socket) {
              this.remoteAddress = socket.remoteAddress;
              this.remotePort = socket.remotePort;
            }
          }

          getPeerCertificate(detailed) { return {}; }

          getCipher() { return null; }

          getProtocol() { return null; }

          getEphemeralKeyInfo() { return null; }

          getFinished() { return undefined; }

          getPeerFinished() { return undefined; }

          getSharedSigalgs() { return []; }

          getSession() { return null; }

          getTLSTicket() { return null; }

          getX509Certificate() { return undefined; }

          isSessionReused() { return false; }

          exportKeyingMaterial() {
            const error = new Error('TLS keying material is unavailable in the simulated browser socket.');
            error.code = 'ERR_TLS_UNAVAILABLE';
            throw error;
          }

          negotiatedProtocol() { return null; }
        }

        /**
         * Simulated TLS Server extending net.Server
         */
        class TLSServer extends net.Server {
          constructor(options, connectionListener) {
            if (typeof options === 'function') {
              connectionListener = options;
              options = {};
            }
            super(connectionListener);
            this.secure = true;
          }
        }

        exports.TLSSocket = TLSSocket;
        exports.Server = TLSServer;

        exports.createServer = function(options, connectionListener) {
          if (typeof options === 'function') {
            connectionListener = options;
            options = {};
          }
          return new TLSServer(options, connectionListener);
        };

        exports.connect = function(port, host, options, cb) {
          if (typeof host === 'function') {
            cb = host;
            host = undefined;
            options = {};
          } else if (typeof options === 'function') {
            cb = options;
            options = {};
          }
          const socket = new TLSSocket(null, options);
          socket.connect(port, host, cb);
          return socket;
        };

        exports.CLIENT_RENEG_LIMIT = 3;
        exports.DEFAULT_ECDH_CURVE = 'auto';

        return module.exports;
      })();

      /**
       * assert
       */
      polyfills.assert = (function() {
        const module = { exports: {} };

        function inspect(value) {
          try {
            const result = polyfills.util && polyfills.util.inspect ? polyfills.util.inspect(value) : JSON.stringify(value);
            if (result !== undefined) return result;
          } catch (_) {}
          try { return String(value); } catch (_) { return '<uninspectable value>'; }
        }

        class AssertionError extends Error {
          constructor(options = {}) {
            const message = options.message == null
              ? inspect(options.actual) + ' ' + (options.operator || '==') + ' ' + inspect(options.expected)
              : String(options.message);
            super(message);
            this.name = 'AssertionError';
            this.actual = options.actual;
            this.expected = options.expected;
            this.operator = options.operator || '==';
            this.generatedMessage = options.message == null;
            this.code = 'ERR_ASSERTION';
            if (Error.captureStackTrace) Error.captureStackTrace(this, options.stackStartFn || AssertionError);
          }
        }

        function assertionFailure(actual, expected, message, operator, stackStartFn) {
          throw new AssertionError({ actual, expected, message, operator, stackStartFn });
        }

        function enumerableKeys(value) {
          return Reflect.ownKeys(value).filter(key => {
            const descriptor = Object.getOwnPropertyDescriptor(value, key);
            return !!(descriptor && descriptor.enumerable);
          });
        }

        function bytesEqual(a, b) {
          if (a.byteLength !== b.byteLength) return false;
          const left = new Uint8Array(a.buffer || a, a.byteOffset || 0, a.byteLength);
          const right = new Uint8Array(b.buffer || b, b.byteOffset || 0, b.byteLength);
          for (let i = 0; i < left.length; i++) {
            if (left[i] !== right[i]) return false;
          }
          return true;
        }

        function deepEqual(actual, expected, strict, pairs = new Map()) {
          if (strict ? Object.is(actual, expected) : actual == expected) return true;
          if (actual === null || expected === null || typeof actual !== 'object' || typeof expected !== 'object') return false;
          if (typeof actual === 'function' || typeof expected === 'function') return false;

          const actualTag = Object.prototype.toString.call(actual);
          const expectedTag = Object.prototype.toString.call(expected);
          if (actualTag !== expectedTag) return false;
          if (strict && Object.getPrototypeOf(actual) !== Object.getPrototypeOf(expected)) return false;

          if (pairs.has(actual)) return pairs.get(actual) === expected;
          pairs.set(actual, expected);

          if (actualTag === '[object Date]') return actual.getTime() === expected.getTime();
          if (actualTag === '[object RegExp]') {
            return actual.source === expected.source && actual.flags === expected.flags && actual.lastIndex === expected.lastIndex;
          }
          if (actualTag === '[object Number]' || actualTag === '[object String]' ||
              actualTag === '[object Boolean]' || actualTag === '[object BigInt]' ||
              actualTag === '[object Symbol]') {
            if (!deepEqual(actual.valueOf(), expected.valueOf(), strict, pairs)) return false;
          }
          if (actualTag === '[object ArrayBuffer]' || actualTag === '[object SharedArrayBuffer]') {
            if (!bytesEqual(actual, expected)) return false;
          } else if (ArrayBuffer.isView(actual)) {
            if (actual.constructor !== expected.constructor || !bytesEqual(actual, expected)) return false;
          } else if (actualTag === '[object Map]') {
            if (actual.size !== expected.size) return false;
            const remaining = Array.from(expected.entries());
            for (const [key, value] of actual.entries()) {
              let found = -1;
              for (let i = 0; i < remaining.length; i++) {
                const trialPairs = new Map(pairs);
                if (deepEqual(key, remaining[i][0], strict, trialPairs) &&
                    deepEqual(value, remaining[i][1], strict, trialPairs)) {
                  found = i;
                  for (const [left, right] of trialPairs) pairs.set(left, right);
                  break;
                }
              }
              if (found < 0) return false;
              remaining.splice(found, 1);
            }
          } else if (actualTag === '[object Set]') {
            if (actual.size !== expected.size) return false;
            const remaining = Array.from(expected.values());
            for (const value of actual.values()) {
              let found = -1;
              for (let i = 0; i < remaining.length; i++) {
                const trialPairs = new Map(pairs);
                if (deepEqual(value, remaining[i], strict, trialPairs)) {
                  found = i;
                  for (const [left, right] of trialPairs) pairs.set(left, right);
                  break;
                }
              }
              if (found < 0) return false;
              remaining.splice(found, 1);
            }
          } else if (actualTag === '[object WeakMap]' || actualTag === '[object WeakSet]' || actualTag === '[object Promise]') {
            return false;
          } else if (actualTag === '[object Error]' || actual instanceof Error || expected instanceof Error) {
            if (actual.name !== expected.name || actual.message !== expected.message) return false;
            if (!deepEqual(actual.cause, expected.cause, strict, pairs)) return false;
          }

          const actualKeys = enumerableKeys(actual);
          const expectedKeys = enumerableKeys(expected);
          if (actualKeys.length !== expectedKeys.length) return false;
          for (const key of actualKeys) {
            if (!expectedKeys.includes(key)) return false;
            let left, right;
            try {
              left = actual[key];
              right = expected[key];
            } catch (_) {
              return false;
            }
            if (!deepEqual(left, right, strict, pairs)) return false;
          }
          return true;
        }

        function matchesError(error, expected) {
          if (expected == null) return true;
          if (expected instanceof RegExp) {
            expected.lastIndex = 0;
            return expected.test(String(error && error.message !== undefined ? error.message : error));
          }
          if (typeof expected === 'function') {
            if (expected.prototype instanceof Error || expected === Error || expected === TypeError ||
                expected === RangeError || expected === ReferenceError || expected === SyntaxError) {
              return error instanceof expected;
            }
            return expected(error) === true;
          }
          if (typeof expected === 'object') {
            for (const key of Reflect.ownKeys(expected)) {
              if (typeof key === 'symbol') continue;
              const expectedValue = expected[key];
              const actualValue = error == null ? undefined : error[key];
              if (typeof expectedValue === 'function') {
                if (expectedValue(actualValue) !== true) return false;
              } else if (!deepEqual(actualValue, expectedValue, true)) {
                return false;
              }
            }
            return true;
          }
          throw new TypeError('The "expected" argument must be a RegExp, function, or object.');
        }

        function createAssert(strictMode) {
          function assert(value, message) {
            if (!value) assertionFailure(value, true, message, '==', assert);
          }

          assert.ok = assert;
          assert.fail = function(actual, expected, message, operator) {
            if (arguments.length === 1) {
              message = actual;
              actual = undefined;
              expected = undefined;
              operator = 'fail';
            } else if (arguments.length === 2 && typeof expected === 'string') {
              message = expected;
              expected = undefined;
              operator = 'fail';
            }
            assertionFailure(actual, expected, message, operator || 'fail', assert.fail);
          };

          assert.equal = function(actual, expected, message) {
            if (!(strictMode ? Object.is(actual, expected) : actual == expected)) {
              assertionFailure(actual, expected, message, strictMode ? 'strictEqual' : '==', assert.equal);
            }
          };
          assert.notEqual = function(actual, expected, message) {
            if (strictMode ? Object.is(actual, expected) : actual == expected) {
              assertionFailure(actual, expected, message, strictMode ? 'notStrictEqual' : '!=', assert.notEqual);
            }
          };
          assert.strictEqual = function(actual, expected, message) {
            if (!Object.is(actual, expected)) assertionFailure(actual, expected, message, 'strictEqual', assert.strictEqual);
          };
          assert.notStrictEqual = function(actual, expected, message) {
            if (Object.is(actual, expected)) assertionFailure(actual, expected, message, 'notStrictEqual', assert.notStrictEqual);
          };
          assert.deepEqual = function(actual, expected, message) {
            if (!deepEqual(actual, expected, strictMode, new Map())) {
              assertionFailure(actual, expected, message, strictMode ? 'deepStrictEqual' : 'deepEqual', assert.deepEqual);
            }
          };
          assert.notDeepEqual = function(actual, expected, message) {
            if (deepEqual(actual, expected, strictMode, new Map())) {
              assertionFailure(actual, expected, message, strictMode ? 'notDeepStrictEqual' : 'notDeepEqual', assert.notDeepEqual);
            }
          };
          assert.deepStrictEqual = function(actual, expected, message) {
            if (!deepEqual(actual, expected, true, new Map())) {
              assertionFailure(actual, expected, message, 'deepStrictEqual', assert.deepStrictEqual);
            }
          };
          assert.notDeepStrictEqual = function(actual, expected, message) {
            if (deepEqual(actual, expected, true, new Map())) {
              assertionFailure(actual, expected, message, 'notDeepStrictEqual', assert.notDeepStrictEqual);
            }
          };

          assert.throws = function(block, expected, message) {
            if (typeof expected === 'string' && message === undefined) {
              message = expected;
              expected = undefined;
            }
            if (typeof block !== 'function') throw new TypeError('The "block" argument must be of type function.');
            let thrown = false;
            let error;
            try { block(); } catch (err) { thrown = true; error = err; }
            if (!thrown) assertionFailure(undefined, expected, message, 'throws', assert.throws);
            if (!matchesError(error, expected)) throw error;
            return error;
          };

          assert.doesNotThrow = function(block, expected, message) {
            if (typeof expected === 'string' && message === undefined) {
              message = expected;
              expected = undefined;
            }
            if (typeof block !== 'function') throw new TypeError('The "block" argument must be of type function.');
            try {
              return block();
            } catch (error) {
              if (expected != null && !matchesError(error, expected)) throw error;
              assertionFailure(error, undefined, message, 'doesNotThrow', assert.doesNotThrow);
            }
          };

          assert.rejects = async function(block, expected, message) {
            if (typeof expected === 'string' && message === undefined) {
              message = expected;
              expected = undefined;
            }
            let promise;
            try {
              promise = typeof block === 'function' ? block() : block;
              await Promise.resolve(promise);
            } catch (error) {
              if (!matchesError(error, expected)) throw error;
              return error;
            }
            assertionFailure(undefined, expected, message, 'rejects', assert.rejects);
          };

          assert.doesNotReject = async function(block, expected, message) {
            if (typeof expected === 'string' && message === undefined) {
              message = expected;
              expected = undefined;
            }
            try {
              const promise = typeof block === 'function' ? block() : block;
              return await Promise.resolve(promise);
            } catch (error) {
              if (expected != null && !matchesError(error, expected)) throw error;
              assertionFailure(error, undefined, message, 'doesNotReject', assert.doesNotReject);
            }
          };

          assert.ifError = function(error) {
            if (error !== null && error !== undefined) throw error;
          };

          assert.match = function(value, regexp, message) {
            if (typeof value !== 'string') throw new TypeError('The "string" argument must be of type string.');
            if (!(regexp instanceof RegExp)) throw new TypeError('The "regexp" argument must be an instance of RegExp.');
            regexp.lastIndex = 0;
            if (!regexp.test(value)) assertionFailure(value, regexp, message, 'match', assert.match);
          };
          assert.doesNotMatch = function(value, regexp, message) {
            if (typeof value !== 'string') throw new TypeError('The "string" argument must be of type string.');
            if (!(regexp instanceof RegExp)) throw new TypeError('The "regexp" argument must be an instance of RegExp.');
            regexp.lastIndex = 0;
            if (regexp.test(value)) assertionFailure(value, regexp, message, 'doesNotMatch', assert.doesNotMatch);
          };

          assert.AssertionError = AssertionError;
          return assert;
        }

        const assert = createAssert(false);
        const strict = createAssert(true);
        assert.strict = strict;
        return assert;
      })();

      /**
       * util (Updated with TextDecoder and TextEncoder support)
       */
      polyfills.util = (function() {
        const module = { exports: {} };
        const exports = module.exports;

        exports.TextDecoder = globalThis.TextDecoder;
        exports.TextEncoder = globalThis.TextEncoder;

        exports.inherits = function(ctor, superCtor) {
          if (ctor === undefined || ctor === null)
            throw new TypeError('The constructor to "inherits" must not be null or undefined');
          if (superCtor === undefined || superCtor === null)
            throw new TypeError('The constructor to "superCtor" must not be null or undefined');
          if (superCtor.prototype === undefined)
            throw new TypeError('The "superCtor" to "inherits" must have a prototype property');

          ctor.super_ = superCtor;
          Object.setPrototypeOf(ctor.prototype, superCtor.prototype);
        };

        exports.inspect = function(obj, options) {
          try {
            return JSON.stringify(obj, null, 2);
          } catch (e) {
            return String(obj);
          }
        };

        exports.format = function(f, ...args) {
          let i = 0;
          if (typeof f !== 'string') {
            let objects = [f, ...args];
            return objects.map(o => exports.inspect(o)).join(' ');
          }
          return f.replace(/%[sdjifoO%]/g, (match) => {
            if (match === '%%') return '%';
            if (i >= args.length) return match;
            switch (match) {
              case '%s': return String(args[i++]);
              case '%d':
              case '%i': return Number(args[i++]);
              case '%f': return parseFloat(args[i++]);
              case '%j':
              case '%o':
              case '%O':
                try {
                  return JSON.stringify(args[i++]);
                } catch (_) {
                  return String(args[i-1]);
                }
              default:
                return match;
            }
          });
        };

        exports.isArray = Array.isArray;
        exports.isBoolean = (arg) => typeof arg === 'boolean';
        exports.isNull = (arg) => arg === null;
        exports.isNullOrUndefined = (arg) => arg == null;
        exports.isNumber = (arg) => typeof arg === 'number';
        exports.isString = (arg) => typeof arg === 'string';
        exports.isSymbol = (arg) => typeof arg === 'symbol';
        exports.isUndefined = (arg) => arg === undefined;
        exports.isObject = (arg) => arg !== null && typeof arg === 'object';
        exports.isFunction = (arg) => typeof arg === 'function';

        return module.exports;
      })();

      /**
       * diagnostics_channel (lightweight Node-compatible diagnostics channels)
       *
       * Express 5's router optionally uses tracingChannel() to publish lifecycle
       * events. The browser runtime does not provide Node's AsyncLocalStorage,
       * but it can still expose the channel contract. With no subscribers,
       * router's shouldTrace() fast path stays disabled and request handling
       * behaves normally.
       */
      polyfills.diagnostics_channel = (function() {
        const channels = new Map();
        const tracingEvents = ['start', 'end', 'asyncStart', 'asyncEnd', 'error'];

        function channel(name) {
          const key = typeof name === 'symbol' ? name : String(name);
          if (channels.has(key)) return channels.get(key);
          const listeners = new Set();
          const result = {
            name,
            get hasSubscribers() { return listeners.size > 0; },
            publish(message) {
              for (const listener of [...listeners]) {
                try { listener(message, name); }
                catch (error) { setTimeout(() => { throw error; }, 0); }
              }
            },
            subscribe(listener) {
              if (typeof listener !== 'function') throw new TypeError('A diagnostics channel subscriber must be a function.');
              listeners.add(listener);
              return this;
            },
            unsubscribe(listener) {
              listeners.delete(listener);
              return this;
            },
            // AsyncLocalStorage-backed store propagation is not available in
            // this browser runtime. Preserve the invocation contract so
            // diagnostics consumers can still observe synchronous events.
            runStores(context, callback, thisArg, ...args) {
              this.publish(context);
              return typeof callback === 'function' ? callback.apply(thisArg, args) : undefined;
            },
            bindStore() { return this; },
            unbindStore() { return this; }
          };
          channels.set(key, result);
          return result;
        }

        function tracingChannel(name) {
          const result = { name };
          for (const event of tracingEvents) result[event] = channel(String(name) + '.' + event);
          result.subscribe = subscribers => {
            if (!subscribers || typeof subscribers !== 'object') return result;
            for (const event of tracingEvents) if (typeof subscribers[event] === 'function') result[event].subscribe(subscribers[event]);
            return result;
          };
          result.unsubscribe = subscribers => {
            if (!subscribers || typeof subscribers !== 'object') return result;
            for (const event of tracingEvents) if (typeof subscribers[event] === 'function') result[event].unsubscribe(subscribers[event]);
            return result;
          };
          Object.defineProperty(result, 'hasSubscribers', {
            enumerable: true,
            get: () => tracingEvents.some(event => result[event].hasSubscribers)
          });
          result.traceSync = (callback, context = {}, thisArg, ...args) => {
            if (!result.hasSubscribers) return callback.apply(thisArg, args);
            try {
              const value = result.start.runStores(context, callback, thisArg, ...args);
              context.result = value;
              result.end.publish(context);
              return value;
            } catch (error) {
              context.error = error;
              result.error.publish(context);
              result.end.publish(context);
              throw error;
            }
          };
          result.tracePromise = (callback, context = {}, thisArg, ...args) => {
            if (!result.hasSubscribers) return callback.apply(thisArg, args);
            let value;
            try { value = result.start.runStores(context, callback, thisArg, ...args); }
            catch (error) {
              context.error = error;
              result.error.publish(context);
              result.end.publish(context);
              throw error;
            }
            if (!value || typeof value.then !== 'function') {
              result.end.publish(context);
              return value;
            }
            result.asyncStart.publish(context);
            return Promise.resolve(value).then(
              resolved => {
                context.result = resolved;
                result.asyncEnd.publish(context);
                result.end.publish(context);
                return resolved;
              },
              error => {
                context.error = error;
                result.error.publish(context);
                result.asyncEnd.publish(context);
                result.end.publish(context);
                throw error;
              }
            );
          };
          return result;
        }

        return {
          channel,
          hasSubscribers(name) { return channel(name).hasSubscribers; },
          subscribe(name, listener) { channel(name).subscribe(listener); },
          unsubscribe(name, listener) { channel(name).unsubscribe(listener); },
          tracingChannel
        };
      })();

    }


    // Stream compatibility layer: real readable buffering, writable queuing and backpressure.
    (function enhanceStreams() {
      const stream = polyfills.stream;
      const EventEmitter = polyfills.events;
      const Readable = stream.Readable;
      const Writable = stream.Writable;
      const Duplex = stream.Duplex;
      const Transform = stream.Transform;


      // Honor the standard constructor callbacks passed in Node stream options.
      Readable.prototype._read = Readable.prototype._read || function() {};
      Readable.prototype._destroy = Readable.prototype._destroy || function(error, callback) { callback(error); };
      Writable.prototype._destroy = Writable.prototype._destroy || function(error, callback) { callback(error); };
      Writable.prototype.setDefaultEncoding = function(encoding) {
        if (!polyfills.buffer.Buffer.isEncoding(encoding)) throw new TypeError('Unknown encoding: ' + encoding);
        getWritableState(this).defaultEncoding = encoding;
        return this;
      };
      Duplex.prototype.setDefaultEncoding = Writable.prototype.setDefaultEncoding;

      function getReadableState(target) {
        const state = target._readableState || (target._readableState = {});
        if (!Array.isArray(state.buffer)) state.buffer = [];
        if (!Number.isFinite(state.length)) state.length = 0;
        if (!Number.isFinite(state.highWaterMark)) state.highWaterMark =
          target._readableOptions?.highWaterMark ?? (state.objectMode ? 16 : 65536);
        if (state.flowing === undefined) state.flowing = target.readableFlowing ?? null;
        if (state.ended === undefined) state.ended = !!target.readableEnded;
        if (state.endEmitted === undefined) state.endEmitted = false;
        if (state.reading === undefined) state.reading = false;
        if (state.destroyed === undefined) state.destroyed = !!target.destroyed;
        return state;
      }

      function chunkLength(target, chunk) {
        const state = getReadableState(target);
        return state.objectMode ? 1 : (typeof chunk === 'string' ? chunk.length : (chunk?.byteLength ?? chunk?.length ?? 1));
      }

      function maybeRead(target) {
        const state = getReadableState(target);
        if (state.ended || state.reading || target.destroyed || typeof target._read !== 'function' ||
            state.length >= state.highWaterMark) return;
        state.reading = true;
        try {
          target._read(Math.max(1, state.highWaterMark - state.length));
        } catch (error) {
          state.reading = false;
          target.destroy(error);
        }
      }

      function emitEndIfReady(target) {
        const state = getReadableState(target);
        if (!state.ended || state.length || state.endEmitted || target.destroyed) return;
        state.endEmitted = true;
        target.readableEnded = true;
        queueMicrotask(() => { if (!target.destroyed) target.emit('end'); });
      }

      function flushReadable(target) {
        const state = getReadableState(target);
        if (state.flowing !== true || target.destroyed) return;
        while (state.flowing === true && state.buffer.length) {
          const chunk = state.buffer.shift();
          state.length = Math.max(0, state.length - chunkLength(target, chunk));
          target.emit('data', chunk);
          if (state.length < state.highWaterMark) maybeRead(target);
        }
        emitEndIfReady(target);
      }

      Readable.prototype.on = function(type, listener) {
        EventEmitter.prototype.on.call(this, type, listener);
        if (type === 'data') this.resume();
        if (type === 'readable') maybeRead(this);
        return this;
      };
      Readable.prototype.addListener = Readable.prototype.on;
      Readable.prototype.push = function(chunk) {
        const state = getReadableState(this);
        if (this.destroyed || state.ended) return false;
        state.reading = false;
        if (chunk === null) {
          state.ended = true;
          this.readable = false;
          if (state.flowing === true) queueMicrotask(() => flushReadable(this));
          else emitEndIfReady(this);
          return false;
        }
        if (state.decoder && typeof chunk !== 'string') chunk = state.decoder.decode(chunk, { stream: true });
        state.buffer.push(chunk);
        state.length += chunkLength(this, chunk);
        if (state.flowing === true) queueMicrotask(() => flushReadable(this));
        return state.length < state.highWaterMark;
      };
      Readable.prototype.unshift = function(chunk) {
        const state = getReadableState(this);
        if (this.destroyed || state.endEmitted) return false;
        if (chunk !== null) {
          state.buffer.unshift(chunk);
          state.length += chunkLength(this, chunk);
        }
        return state.length < state.highWaterMark;
      };
      Readable.prototype.read = function(size) {
        const state = getReadableState(this);
        if (!state.buffer.length) maybeRead(this);
        if (!state.buffer.length) { emitEndIfReady(this); return null; }
        const requested = state.objectMode ? 1 : (size == null ? state.length : Math.max(0, Number(size) || 0));
        if (!requested) return null;
        const chunks = [];
        let consumed = 0;
        while (state.buffer.length && (state.objectMode ? !chunks.length : consumed < requested)) {
          const current = state.buffer[0];
          const length = chunkLength(this, current);
          if (!state.objectMode && !chunks.length && typeof current !== 'string' && current?.subarray && requested < length) {
            chunks.push(current.subarray(0, requested));
            state.buffer[0] = current.subarray(requested);
            state.length -= requested;
            consumed = requested;
            break;
          }
          state.buffer.shift();
          chunks.push(current);
          consumed += length;
          state.length = Math.max(0, state.length - length);
        }
        let result = chunks[0];
        if (!state.objectMode && chunks.length > 1) {
          if (chunks.every(chunk => typeof chunk === 'string')) result = chunks.join('');
          else {
            const typed = chunks.map(chunk => typeof chunk === 'string' ? new TextEncoder().encode(chunk) :
              (chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk)));
            const output = new Uint8Array(typed.reduce((sum, part) => sum + part.byteLength, 0));
            let offset = 0;
            for (const part of typed) { output.set(part, offset); offset += part.byteLength; }
            result = polyfills.buffer.Buffer.from(output);
          }
        }
        if (state.length < state.highWaterMark) maybeRead(this);
        emitEndIfReady(this);
        return result;
      };
      Readable.prototype.resume = function() {
        const state = getReadableState(this);
        state.flowing = true;
        this.readableFlowing = true;
        queueMicrotask(() => { flushReadable(this); maybeRead(this); });
        return this;
      };
      Readable.prototype.pause = function() {
        getReadableState(this).flowing = false;
        this.readableFlowing = false;
        return this;
      };
      Readable.prototype.isPaused = function() { return getReadableState(this).flowing === false; };
      Readable.prototype.setEncoding = function(encoding) {
        const state = getReadableState(this);
        state.encoding = encoding;
        state.decoder = new TextDecoder(String(encoding || 'utf-8').replace(/^utf8$/i, 'utf-8'));
        return this;
      };
      Readable.prototype.destroy = function(error, callback) {
        const state = getReadableState(this);
        if (this.destroyed) { if (callback) callback(error); return this; }
        this.destroyed = true;
        this.readable = false;
        state.destroyed = true;
        state.buffer.length = 0;
        state.length = 0;
        const complete = destroyError => {
          const finalError = destroyError || error;
          if (finalError && !state.errorEmitted) {
            state.errorEmitted = true;
            this.emit('error', finalError);
          }
          queueMicrotask(() => { this.emit('close'); if (callback) callback(finalError); });
        };
        try {
          if (typeof this._destroy === 'function') this._destroy(error, complete);
          else complete(error);
        } catch (destroyError) { complete(destroyError); }
        return this;
      };
      Readable.prototype.unpipe = function(destination) {
        const state = getReadableState(this);
        if (destination) state.pipes = (state.pipes || []).filter(item => item !== destination);
        else state.pipes = [];
        return this;
      };
      Readable.from = function(iterable, options = {}) {
        if (!iterable || (!iterable[Symbol.iterator] && !iterable[Symbol.asyncIterator])) {
          throw new TypeError('Readable.from() expects an iterable.');
        }
        const result = new Readable(options);
        const iterator = iterable[Symbol.asyncIterator]?.() || iterable[Symbol.iterator]();
        let pulling = false;
        result._read = async function() {
          if (pulling) return;
          pulling = true;
          try {
            const item = await iterator.next();
            if (item.done) result.push(null);
            else result.push(item.value);
          } catch (error) { result.destroy(error); }
          finally { pulling = false; }
        };
        return result;
      };
      Readable.fromWeb = function(webStream, options = {}) {
        if (!webStream || typeof webStream.getReader !== 'function') {
          throw new TypeError('Readable.fromWeb() expects a WHATWG ReadableStream.');
        }
        const reader = webStream.getReader();
        const result = new Readable(options);
        let pulling = false;
        let released = false;
        const release = () => {
          if (released) return;
          released = true;
          reader.releaseLock();
        };
        result._read = async function() {
          if (pulling || released || result.destroyed) return;
          pulling = true;
          try {
            const item = await reader.read();
            if (item.done) { release(); result.push(null); }
            else result.push(item.value);
          } catch (error) { release(); result.destroy(error); }
          finally { pulling = false; }
        };
        const destroy = result.destroy;
        result.destroy = function(error, callback) {
          if (!released) {
            released = true;
            Promise.resolve(reader.cancel(error)).then(
              () => reader.releaseLock(),
              cancelError => { reader.releaseLock(); if (!error) queueMicrotask(() => destroy.call(result, cancelError)); }
            );
          }
          return destroy.call(this, error, callback);
        };
        result._read();
        return result;
      };

      function getWritableState(target) {
        const state = target._writableState || (target._writableState = {});
        if (!Array.isArray(state.buffered)) state.buffered = [];
        if (!Number.isFinite(state.length)) state.length = 0;
        if (!Number.isFinite(state.highWaterMark)) state.highWaterMark =
          target._writableOptions?.highWaterMark ?? (state.objectMode ? 16 : 65536);
        if (state.writing === undefined) state.writing = false;
        if (state.ending === undefined) state.ending = false;
        if (state.finished === undefined) state.finished = false;
        if (state.destroyed === undefined) state.destroyed = !!target.destroyed;
        return state;
      }

      function finishWritable(target) {
        const state = getWritableState(target);
        if (!state.ending || state.writing || state.buffered.length || state.finished || target.destroyed) return;
        const complete = error => {
          if (error) { target.destroy(error); return; }
          state.finished = true;
          target.writableFinished = true;
          target.finished = true;
          target.emit('prefinish');
          target.emit('finish');
          if (target._writableOptions?.autoDestroy) target.destroy();
        };
        if (typeof target._final === 'function' && !state.finalCalled) {
          state.finalCalled = true;
          try { target._final(complete); } catch (error) { complete(error); }
        } else complete();
      }

      function flushWritable(target) {
        const state = getWritableState(target);
        if (state.writing || state.corked > 0 || target.destroyed) return;
        const item = state.buffered.shift();
        if (!item) { finishWritable(target); return; }
        state.writing = true;
        let callbackCalled = false;
        const completeWrite = error => {
          if (callbackCalled) return;
          callbackCalled = true;
          queueMicrotask(() => {
            state.writing = false;
            state.length = Math.max(0, state.length - item.length);
            if (error) {
              item.callback?.(error);
              if (!state.errorEmitted) { state.errorEmitted = true; target.emit('error', error); }
              target.destroy(error);
              return;
            }
            item.callback?.();
            if (state.needDrain && state.length < state.highWaterMark) {
              state.needDrain = false;
              target.writableNeedDrain = false;
              target.emit('drain');
            }
            flushWritable(target);
          });
        };
        try { target._write(item.chunk, item.encoding, completeWrite); }
        catch (error) { completeWrite(error); }
      }
      Writable.prototype._write = function(chunk, encoding, callback) { callback(); };
      Writable.prototype.write = function(chunk, encoding, callback) {
        if (typeof encoding === 'function') { callback = encoding; encoding = undefined; }
        const state = getWritableState(this);
        if (this.destroyed || this.writableEnded || state.ending || this.writable === false) {
          const error = new Error('write after end');
          error.code = 'ERR_STREAM_WRITE_AFTER_END';
          if (callback) queueMicrotask(() => callback(error));
          else queueMicrotask(() => this.emit('error', error));
          return false;
        }
        if (chunk == null) throw new TypeError('The chunk argument must not be null or undefined.');
        const actualEncoding = encoding || state.defaultEncoding || 'utf8';
        if (typeof chunk === 'string' && state.decodeStrings !== false) chunk = polyfills.buffer.Buffer.from(chunk, actualEncoding);
        const length = state.objectMode ? 1 : (chunk?.byteLength ?? chunk?.length ?? 1);
        state.buffered.push({ chunk, encoding: actualEncoding, callback, length });
        state.length += length;
        const accepted = state.length < state.highWaterMark;
        if (!accepted) { state.needDrain = true; this.writableNeedDrain = true; }
        flushWritable(this);
        return accepted;
      };
      Writable.prototype.end = function(chunk, encoding, callback) {
        if (typeof chunk === 'function') { callback = chunk; chunk = undefined; encoding = undefined; }
        else if (typeof encoding === 'function') { callback = encoding; encoding = undefined; }
        const state = getWritableState(this);
        if (state.ending || this.destroyed) { if (callback) this.once('finish', callback); return this; }
        if (chunk !== undefined && chunk !== null) this.write(chunk, encoding);
        state.ending = true;
        state.corked = 0;
        this.writableEnded = true;
        if (callback) this.once('finish', callback);
        flushWritable(this);
        return this;
      };
      Writable.prototype.destroy = function(error, callback) {
        const state = getWritableState(this);
        if (this.destroyed) { if (callback) callback(error); return this; }
        this.destroyed = true;
        this.writable = false;
        state.destroyed = true;
        state.buffered.length = 0;
        state.length = 0;
        const complete = destroyError => {
          const finalError = destroyError || error;
          if (finalError && !state.errorEmitted) { state.errorEmitted = true; this.emit('error', finalError); }
          queueMicrotask(() => { this.emit('close'); if (callback) callback(finalError); });
        };
        try {
          if (typeof this._destroy === 'function') this._destroy(error, complete);
          else complete(error);
        } catch (destroyError) { complete(destroyError); }
        return this;
      };
      Writable.prototype.cork = function() { getWritableState(this).corked++; return this; };
      Writable.prototype.uncork = function() {
        const state = getWritableState(this);
        if (state.corked > 0) state.corked--;
        if (!state.corked) flushWritable(this);
        return this;
      };

      for (const method of ['write', 'end', '_write', 'cork', 'uncork']) Duplex.prototype[method] = Writable.prototype[method];
      Duplex.prototype.destroy = function(error, callback) {
        if (this.destroyed) { if (callback) callback(error); return this; }
        this.readable = false;
        this.writable = false;
        Readable.prototype.destroy.call(this, error, callback);
        if (this._writableState) this._writableState.destroyed = true;
        return this;
      };
      Transform.prototype._transform = function(chunk, encoding, callback) { callback(null, chunk); };
      Transform.prototype._write = function(chunk, encoding, callback) {
        try {
          this._transform(chunk, encoding, (error, output) => {
            if (!error && output !== undefined && output !== null) this.push(output);
            callback(error);
          });
        } catch (error) { callback(error); }
      };
      Transform.prototype._final = function(callback) {
        if (typeof this._flush !== 'function') { this.push(null); callback(); return; }
        this._flush((error, output) => {
          if (!error && output !== undefined && output !== null) this.push(output);
          if (!error) this.push(null);
          callback(error);
        });
      };

      stream.Stream.prototype.pipe = function(destination, options = {}) {
        const source = this;
        const onData = chunk => { if (destination.write(chunk) === false) source.pause(); };
        const onDrain = () => source.resume();
        const onEnd = () => { destination.removeListener?.('drain', onDrain); if (options.end !== false) destination.end(); };
        const onError = error => destination.destroy?.(error);
        source.on('data', onData);
        source.once('end', onEnd);
        source.once('error', onError);
        destination.on?.('drain', onDrain);
        destination.once?.('close', () => source.unpipe?.(destination));
        return destination;
      };

      stream.pipeline = function(...input) {
        let callback = null;
        if (typeof input[input.length - 1] === 'function') callback = input.pop();
        let options = {};
        if (input.length && input[input.length - 1] &&
            typeof input[input.length - 1] === 'object' &&
            typeof input[input.length - 1].on !== 'function' &&
            typeof input[input.length - 1].pipe !== 'function') {
          options = input.pop();
        }
        const streams = input;
        if (streams.length < 2 || streams.some(item => !item || typeof item.on !== 'function')) {
          throw new TypeError('pipeline requires at least two streams.');
        }

        const last = streams[streams.length - 1];
        let settled = false;
        let abortHandler = null;
        const removers = [];
        const cleanup = () => {
          for (const remove of removers.splice(0)) remove();
          if (abortHandler && options.signal) options.signal.removeEventListener('abort', abortHandler);
          abortHandler = null;
        };
        const promise = new Promise((resolve, reject) => {
          const destroyAll = error => {
            for (const item of streams) {
              if (typeof item.destroy === 'function' && !item.destroyed) {
                try { item.destroy(error); }
                catch (destroyError) {
                  if (!error) error = destroyError;
                }
              }
            }
          };
          const complete = error => {
            if (settled) return;
            settled = true;
            if (error) {
              destroyAll(error);
              cleanup();
              reject(error);
            } else {
              cleanup();
              resolve(last);
            }
          };
          const onError = error => complete(error);
          const onClose = index => {
            const item = streams[index];
            const needsReadable = index < streams.length - 1;
            const needsWritable = index > 0;
            const prematureReadable = needsReadable && item.readable !== false && !item.readableEnded;
            const prematureWritable = needsWritable && item.writable !== false && !item.writableFinished;
            if (prematureReadable || prematureWritable) {
              const error = new Error('Premature close');
              error.code = 'ERR_STREAM_PREMATURE_CLOSE';
              complete(error);
            }
          };
          streams.forEach((item, index) => {
            item.once('error', onError);
            removers.push(() => item.removeListener('error', onError));
            const closeHandler = () => onClose(index);
            item.once('close', closeHandler);
            removers.push(() => item.removeListener('close', closeHandler));
          });
          const terminalEvent = last.writable ? 'finish' : 'end';
          const onTerminal = () => complete();
          last.once(terminalEvent, onTerminal);
          removers.push(() => last.removeListener(terminalEvent, onTerminal));

          if (options.signal) {
            abortHandler = () => complete(options.signal.reason || new DOMException('The operation was aborted.', 'AbortError'));
            if (options.signal.aborted) {
              abortHandler();
              return;
            }
            options.signal.addEventListener('abort', abortHandler, { once: true });
          }

          for (let index = 0; index < streams.length - 1; index++) {
            streams[index].pipe(streams[index + 1], { end: options.end !== false });
          }
        });

        if (callback) {
          promise.then(() => callback(null), callback);
          return last;
        }
        return promise;
      };

      stream.finished = function(target, options, callback) {
        if (typeof options === 'function') {
          callback = options;
          options = {};
        } else if (options == null) options = {};
        if (!target || typeof target.once !== 'function') throw new TypeError('finished expects a stream.');

        let settled = false;
        const removers = [];
        const cleanup = () => {
          for (const remove of removers.splice(0)) remove();
          options.signal?.removeEventListener('abort', onAbort);
        };
        const complete = error => {
          if (settled) return;
          settled = true;
          cleanup();
          callback?.(error || null);
          if (!callback) {
            if (error) rejectPromise(error);
            else resolvePromise();
          }
        };
        const onError = error => complete(error);
        const onEnd = () => {
          if (options.readable === false || target.writable === false || target.writableFinished) complete();
        };
        const onFinish = () => {
          if (options.writable === false || target.readable === false || target.readableEnded) complete();
        };
        const onClose = () => {
          const needsReadable = options.readable !== false && target.readable !== false;
          const needsWritable = options.writable !== false && target.writable !== false;
          if ((needsReadable && !target.readableEnded) || (needsWritable && !target.writableFinished)) {
            const error = new Error('Premature close');
            error.code = 'ERR_STREAM_PREMATURE_CLOSE';
            complete(error);
          } else complete();
        };
        const onAbort = () => complete(options.signal?.reason || new DOMException('The operation was aborted.', 'AbortError'));

        let resolvePromise;
        let rejectPromise;
        const result = callback ? null : new Promise((resolve, reject) => {
          resolvePromise = resolve;
          rejectPromise = reject;
        });

        target.once('error', onError);
        removers.push(() => target.removeListener('error', onError));
        if (options.readable !== false) {
          target.once('end', onEnd);
          removers.push(() => target.removeListener('end', onEnd));
        }
        if (options.writable !== false) {
          target.once('finish', onFinish);
          removers.push(() => target.removeListener('finish', onFinish));
        }
        target.once('close', onClose);
        removers.push(() => target.removeListener('close', onClose));
        if (options.signal) {
          if (options.signal.aborted) onAbort();
          else options.signal.addEventListener('abort', onAbort, { once: true });
        }

        const readableDone = options.readable === false || target.readable === false || target.readableEnded;
        const writableDone = options.writable === false || target.writable === false || target.writableFinished;
        if (readableDone && writableDone) complete();
        return callback ? cleanup : result;
      };
      stream.promises = {
        pipeline: (...args) => stream.pipeline(...args),
        finished: (target, options) => stream.finished(target, options)
      };

      Readable.prototype.readable = true;
      Writable.prototype.writable = true;
    })();


    // Core API additions: Buffer encodings, Node path/process behavior, and filesystem mutations.
    (function enhanceCorePolyfills() {
      const BufferClass = polyfills.buffer.Buffer;
      const path = polyfills.path;
      const fs = polyfills.fs;
      const EventEmitter = polyfills.events;

      // EventEmitter's remaining inspection and listener-order helpers.
      EventEmitter.prototype.prependListener = EventEmitter.prototype.prependListener || function(type, listener) {
        if (typeof listener !== 'function') throw new TypeError('The listener must be a function.');
        if (!this._events) { this._events = Object.create(null); this._eventsCount = 0; }
        const current = this._events[type];
        if (!current) { this._events[type] = listener; this._eventsCount++; }
        else if (typeof current === 'function') this._events[type] = [listener, current];
        else current.unshift(listener);
        return this;
      };
      EventEmitter.prototype.prependOnceListener = function(type, listener) {
        const wrapped = (...args) => { this.removeListener(type, wrapped); return listener.apply(this, args); };
        wrapped.listener = listener;
        return this.prependListener(type, wrapped);
      };
      EventEmitter.prototype.rawListeners = function(type) {
        const listeners = this._events?.[type];
        return !listeners ? [] : (typeof listeners === 'function' ? [listeners] : listeners.slice());
      };
      EventEmitter.prototype.eventNames = function() {
        return this._events ? Reflect.ownKeys(this._events).filter(key => this._events[key]) : [];
      };
      EventEmitter.prototype.listeners = function(type) {
        return this.rawListeners(type).map(listener => listener.listener || listener);
      };

      function normalizeEncoding(encoding) {
        const value = String(encoding || 'utf8').toLowerCase().replace(/[-_]/g, '');
        const aliases = {utf8:'utf8',hex:'hex',base64:'base64',base64url:'base64url',ascii:'ascii',latin1:'latin1',binary:'latin1',ucs2:'utf16le',utf16le:'utf16le'};
        if (!aliases[value]) throw new TypeError('Unknown encoding: ' + encoding);
        return aliases[value];
      }
      function bytesToBase64(bytes, urlSafe) {
        let binary = '';
        for (let index = 0; index < bytes.length; index += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(index, Math.min(index + 0x8000, bytes.length)));
        }
        const encoded = btoa(binary);
        return urlSafe ? encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '') : encoded;
      }
      function base64ToBytes(value) {
        let encoded = String(value).replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/=]/g, '');
        while (encoded.length % 4) encoded += '=';
        const binary = atob(encoded);
        const output = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index++) output[index] = binary.charCodeAt(index);
        return output;
      }
      const originalFrom = BufferClass.from.bind(BufferClass);
      BufferClass.from = function(value, encodingOrOffset, length) {
        if (typeof value === 'string') {
          const encoding = normalizeEncoding(encodingOrOffset);
          let bytes;
          if (encoding === 'hex') {
            const clean = value.trim();
            if (clean.length % 2 || !/^(?:[0-9a-fA-F]{2})*$/.test(clean)) throw new TypeError('Invalid hex string.');
            bytes = new Uint8Array(clean.length / 2);
            for (let index = 0; index < bytes.length; index++) bytes[index] = parseInt(clean.slice(index * 2, index * 2 + 2), 16);
          } else if (encoding === 'base64' || encoding === 'base64url') bytes = base64ToBytes(value);
          else if (encoding === 'ascii' || encoding === 'latin1') {
            bytes = new Uint8Array(value.length);
            for (let index = 0; index < value.length; index++) bytes[index] = value.charCodeAt(index) & (encoding === 'ascii' ? 0x7f : 0xff);
          } else if (encoding === 'utf16le') {
            bytes = new Uint8Array(value.length * 2);
            for (let index = 0; index < value.length; index++) {
              const code = value.charCodeAt(index);
              bytes[index * 2] = code & 255;
              bytes[index * 2 + 1] = code >>> 8;
            }
          } else bytes = new TextEncoder().encode(value);
          return originalFrom(bytes);
        }
        if (value instanceof ArrayBuffer) {
          const offset = Number(encodingOrOffset) || 0;
          const byteLength = length == null ? value.byteLength - offset : Number(length);
          return originalFrom(new Uint8Array(value, offset, byteLength));
        }
        if (ArrayBuffer.isView(value)) return originalFrom(Uint8Array.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)));
        if (Array.isArray(value)) return originalFrom(Uint8Array.from(value));
        if (value && Array.isArray(value.data)) return originalFrom(Uint8Array.from(value.data));
        if (value && typeof value.length === 'number') return originalFrom(Uint8Array.from(value));
        throw new TypeError('The first argument must be a string, Buffer, ArrayBuffer, Array, or array-like object.');
      };
      BufferClass.prototype.toString = function(encoding, start = 0, end = this.length) {
        const bytes = this.subarray(Math.max(0, start), Math.min(this.length, end));
        const format = normalizeEncoding(encoding);
        if (format === 'hex') return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
        if (format === 'base64' || format === 'base64url') return bytesToBase64(bytes, format === 'base64url');
        if (format === 'ascii' || format === 'latin1') {
          return Array.from(bytes, byte => String.fromCharCode(format === 'ascii' ? byte & 0x7f : byte)).join('');
        }
        if (format === 'utf16le') {
          let output = '';
          for (let index = 0; index + 1 < bytes.length; index += 2) output += String.fromCharCode(bytes[index] | (bytes[index + 1] << 8));
          return output;
        }
        return new TextDecoder('utf-8').decode(bytes);
      };
      BufferClass.alloc = function(size, fill = 0, encoding) {
        const output = originalFrom(new Uint8Array(Math.max(0, Number(size) || 0)));
        if (typeof fill === 'string') {
          const pattern = BufferClass.from(fill, encoding);
          if (pattern.length) for (let index = 0; index < output.length; index++) output[index] = pattern[index % pattern.length];
        } else if (fill !== 0 && fill !== undefined) output.fill(Number(fill) & 255);
        return output;
      };
      BufferClass.allocUnsafe = BufferClass.alloc;
      BufferClass.allocUnsafeSlow = BufferClass.alloc;
      BufferClass.isEncoding = encoding => { try { normalizeEncoding(encoding); return true; } catch (_) { return false; } };
      BufferClass.byteLength = function(value, encoding) {
        return typeof value === 'string' ? BufferClass.from(value, encoding).byteLength : (value?.byteLength ?? value?.length ?? 0);
      };
      BufferClass.concat = function(list, totalLength) {
        if (!Array.isArray(list)) throw new TypeError('The list argument must be an Array of Buffers.');
        const output = BufferClass.alloc(totalLength == null ? list.reduce((sum, item) => sum + item.length, 0) : totalLength);
        let offset = 0;
        for (const item of list) {
          const source = BufferClass.from(item);
          if (offset >= output.length) break;
          const count = Math.min(source.length, output.length - offset);
          output.set(source.subarray(0, count), offset);
          offset += count;
        }
        return output;
      };
      BufferClass.prototype.copy = function(target, targetStart = 0, sourceStart = 0, sourceEnd = this.length) {
        const count = Math.max(0, Math.min(sourceEnd - sourceStart, target.length - targetStart));
        target.set(this.subarray(sourceStart, sourceStart + count), targetStart);
        return count;
      };
      BufferClass.prototype.equals = function(value) {
        const other = BufferClass.from(value);
        if (this.length !== other.length) return false;
        for (let index = 0; index < this.length; index++) if (this[index] !== other[index]) return false;
        return true;
      };
      BufferClass.prototype.compare = function(value) {
        const other = BufferClass.from(value);
        const length = Math.min(this.length, other.length);
        for (let index = 0; index < length; index++) if (this[index] !== other[index]) return this[index] < other[index] ? -1 : 1;
        return Math.sign(this.length - other.length);
      };
      BufferClass.prototype.indexOf = function(value, offset = 0, encoding) {
        const needle = typeof value === 'number' ? Uint8Array.of(value & 255) : BufferClass.from(value, encoding);
        const start = Math.max(0, Number(offset) || 0);
        if (!needle.length) return Math.min(start, this.length);
        for (let index = start; index <= this.length - needle.length; index++) {
          let found = true;
          for (let byte = 0; byte < needle.length; byte++) if (this[index + byte] !== needle[byte]) { found = false; break; }
          if (found) return index;
        }
        return -1;
      };
      BufferClass.prototype.includes = function(value, offset, encoding) { return this.indexOf(value, offset, encoding) !== -1; };
      BufferClass.prototype.lastIndexOf = function(value, offset = this.length - 1, encoding) {
        const needle = typeof value === 'number' ? Uint8Array.of(value & 255) : BufferClass.from(value, encoding);
        for (let index = Math.min(Number(offset), this.length - needle.length); index >= 0; index--) {
          let found = true;
          for (let byte = 0; byte < needle.length; byte++) if (this[index + byte] !== needle[byte]) { found = false; break; }
          if (found) return index;
        }
        return -1;
      };
      BufferClass.prototype.write = function(value, offset = 0, length, encoding) {
        if (typeof length === 'string') { encoding = length; length = undefined; }
        const bytes = BufferClass.from(String(value), encoding);
        const count = Math.max(0, Math.min(bytes.length, length == null ? this.length - offset : length, this.length - offset));
        this.set(bytes.subarray(0, count), offset);
        return count;
      };
      BufferClass.prototype.toJSON = function() { return { type: 'Buffer', data: Array.from(this) }; };
      for (const [name, size, signed, littleEndian] of [
        ['UInt16LE',2,false,true],['UInt16BE',2,false,false],['UInt32LE',4,false,true],['UInt32BE',4,false,false],
        ['Int16LE',2,true,true],['Int16BE',2,true,false],['Int32LE',4,true,true],['Int32BE',4,true,false]
      ]) {
        BufferClass.prototype['read' + name] = function(offset = 0) {
          if (offset < 0 || offset + size > this.length) throw new RangeError('Offset is outside the bounds of the Buffer.');
          const view = new DataView(this.buffer, this.byteOffset, this.byteLength);
          return view[(signed ? 'getInt' : 'getUint') + (size * 8)](offset, littleEndian);
        };
        BufferClass.prototype['write' + name] = function(value, offset = 0) {
          if (offset < 0 || offset + size > this.length) throw new RangeError('Offset is outside the bounds of the Buffer.');
          const view = new DataView(this.buffer, this.byteOffset, this.byteLength);
          view[(signed ? 'setInt' : 'setUint') + (size * 8)](offset, value, littleEndian);
          return offset + size;
        };
      }
      BufferClass.prototype.readUInt8 = function(offset = 0) {
        if (offset < 0 || offset >= this.length) throw new RangeError('Offset is outside the bounds of the Buffer.');
        return this[offset];
      };
      BufferClass.prototype.readInt8 = function(offset = 0) {
        const value = this.readUInt8(offset);
        return value & 128 ? value - 256 : value;
      };
      BufferClass.prototype.writeUInt8 = function(value, offset = 0) {
        if (offset < 0 || offset >= this.length) throw new RangeError('Offset is outside the bounds of the Buffer.');
        this[offset] = value & 255;
        return offset + 1;
      };
      BufferClass.prototype.writeInt8 = BufferClass.prototype.writeUInt8;
      BufferClass.prototype.readUIntLE = function(offset, byteLength) {
        let value = 0;
        for (let index = byteLength - 1; index >= 0; index--) value = value * 256 + this[offset + index];
        return value;
      };
      BufferClass.prototype.readUIntBE = function(offset, byteLength) {
        let value = 0;
        for (let index = 0; index < byteLength; index++) value = value * 256 + this[offset + index];
        return value;
      };
      BufferClass.prototype.readIntLE = function(offset, byteLength) {
        const value = this.readUIntLE(offset, byteLength);
        const limit = 2 ** (byteLength * 8 - 1);
        return value >= limit ? value - 2 ** (byteLength * 8) : value;
      };
      BufferClass.prototype.readIntBE = function(offset, byteLength) {
        const value = this.readUIntBE(offset, byteLength);
        const limit = 2 ** (byteLength * 8 - 1);
        return value >= limit ? value - 2 ** (byteLength * 8) : value;
      };
      BufferClass.prototype.writeUIntLE = function(value, offset, byteLength) {
        let number = Number(value);
        for (let index = 0; index < byteLength; index++) { this[offset + index] = number & 255; number = Math.floor(number / 256); }
        return offset + byteLength;
      };
      BufferClass.prototype.writeUIntBE = function(value, offset, byteLength) {
        let number = Number(value);
        for (let index = byteLength - 1; index >= 0; index--) { this[offset + index] = number & 255; number = Math.floor(number / 256); }
        return offset + byteLength;
      };
      BufferClass.prototype.writeIntLE = function(value, offset, byteLength) {
        let number = Number(value);
        if (number < 0) number += 2 ** (byteLength * 8);
        return this.writeUIntLE(number, offset, byteLength);
      };
      BufferClass.prototype.writeIntBE = function(value, offset, byteLength) {
        let number = Number(value);
        if (number < 0) number += 2 ** (byteLength * 8);
        return this.writeUIntBE(number, offset, byteLength);
      };

      // Use the runtime's process.cwd() for relative path resolution.
      path.resolve = function(...parts) {
        let resolved = '';
        let absolute = false;
        for (let index = parts.length - 1; index >= 0 && !absolute; index--) {
          const part = String(parts[index] ?? '');
          if (!part) continue;
          resolved = part + (resolved ? '/' + resolved : '');
          absolute = part.startsWith('/');
        }
        if (!absolute) resolved = (globalThis.process?.cwd?.() || '/') + (resolved ? '/' + resolved : '');
        return path.normalize(resolved).replace(/\/+$/g, '') || '/';
      };
      path.toNamespacedPath = value => value;
      path.posix = path;
      path.win32 = {
        sep: '\\', delimiter: ';',
        normalize: value => path.normalize(String(value).replace(/\\/g, '/')).replace(/\//g, '\\'),
        join: (...parts) => path.normalize(parts.join('/')).replace(/\//g, '\\'),
        resolve: (...parts) => path.resolve(...parts.map(part => String(part).replace(/\\/g, '/'))).replace(/\//g, '\\'),
        isAbsolute: value => /^[A-Za-z]:[\\/]|^[\\/]{2}/.test(value),
        basename: (value, ext) => path.basename(String(value).replace(/\\/g, '/'), ext),
        dirname: value => path.dirname(String(value).replace(/\\/g, '/')).replace(/\//g, '\\'),
        extname: value => path.extname(String(value).replace(/\\/g, '/')),
        relative: (from, to) => path.relative(String(from).replace(/\\/g, '/'), String(to).replace(/\\/g, '/')).replace(/\//g, '\\'),
        parse: value => path.parse(String(value).replace(/\\/g, '/'))
      };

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
      polyfills.process = processObject;

      // Expose the operations supported by the in-memory workspace filesystem.
      const getUnderlyingFS = () => {
        const instance = runtimeServices.fileSystem.instance;
        if (!instance) throw new Error('The workspace filesystem is not initialized.');
        return instance;
      };
      const resolvePhysicalPath = input => {
        const virtual = path.resolve(String(input ?? '.')).replace(/^\/+/, '');
        const root = String(runtimeServices.fileSystem.rootfolder).replace(/^\/+|\/+$/g, '');
        return root && virtual !== root && !virtual.startsWith(root + '/') ? root + '/' + virtual : virtual;
      };
      function fsError(code, syscall, input) {
        const error = new Error(code + ': ' + syscall + ", '" + input + "'");
        error.code = code;
        error.syscall = syscall;
        error.path = input;
        error.errno = code === 'ENOENT' ? -2 : (code === 'EEXIST' ? -17 : -1);
        return error;
      }
      fs.appendFileSync = function(filePath, data, options = {}) {
        const current = fs.existsSync(filePath) ? BufferClass.from(fs.readFileSync(filePath)) : BufferClass.alloc(0);
        const encoding = typeof options === 'string' ? options : options.encoding;
        const addition = typeof data === 'string' ? BufferClass.from(data, encoding || 'utf8') : BufferClass.from(data);
        fs.writeFileSync(filePath, BufferClass.concat([current, addition]));
      };
      fs.writeFileSync = function(filePath, data, options = {}) {
        const flag = typeof options === 'string' ? 'w' : (options.flag || 'w');
        if (flag.includes('x') && fs.existsSync(filePath)) throw fsError('EEXIST', 'open', filePath);
        if (flag.startsWith('a')) return fs.appendFileSync(filePath, data, options);
        const encoding = typeof options === 'string' ? options : options.encoding;
        const bytes = typeof data === 'string' ? BufferClass.from(data, encoding || 'utf8') : BufferClass.from(data);
        const underlying = getUnderlyingFS();
        if (typeof underlying.writeFileSync !== 'function') throw new Error('The workspace filesystem is read-only.');
        underlying.writeFileSync(resolvePhysicalPath(filePath), bytes);
      };
      fs.mkdirSync = function(dirPath, options = {}) {
        const underlying = getUnderlyingFS();
        if (fs.existsSync(dirPath) && !options.recursive) throw fsError('EEXIST', 'mkdir', dirPath);
        if (typeof underlying.mkdirSync !== 'function') throw new Error('Directory creation is unavailable.');
        underlying.mkdirSync(resolvePhysicalPath(dirPath));
      };
      fs.unlinkSync = function(filePath) {
        const underlying = getUnderlyingFS();
        if (!fs.existsSync(filePath)) throw fsError('ENOENT', 'unlink', filePath);
        if (typeof underlying.deleteFileSync !== 'function') throw new Error('File deletion is unavailable.');
        underlying.deleteFileSync(resolvePhysicalPath(filePath));
      };
      fs.rmdirSync = function(dirPath, options = {}) {
        const underlying = getUnderlyingFS();
        if (typeof underlying.deleteDirectorySync !== 'function') throw new Error('Directory deletion is unavailable.');
        const removed = underlying.deleteDirectorySync(resolvePhysicalPath(dirPath));
        if (!removed && !options.recursive) throw fsError('ENOENT', 'rmdir', dirPath);
      };
      fs.rmSync = function(targetPath, options = {}) {
        if (!fs.existsSync(targetPath)) { if (options.force) return; throw fsError('ENOENT', 'rm', targetPath); }
        if (fs.statSync(targetPath).isDirectory()) return fs.rmdirSync(targetPath, { recursive: options.recursive !== false });
        return fs.unlinkSync(targetPath);
      };
      fs.renameSync = function(oldPath, newPath) {
        const underlying = getUnderlyingFS();
        if (!fs.existsSync(oldPath)) throw fsError('ENOENT', 'rename', oldPath);
        if (typeof underlying.moveSync !== 'function') throw new Error('Rename is unavailable.');
        underlying.moveSync(resolvePhysicalPath(oldPath), resolvePhysicalPath(newPath));
      };
      fs.copyFileSync = function(sourcePath, destinationPath, flags = 0) {
        if (!fs.existsSync(sourcePath)) throw fsError('ENOENT', 'copyfile', sourcePath);
        if ((flags & 1) && fs.existsSync(destinationPath)) throw fsError('EEXIST', 'copyfile', destinationPath);
        fs.writeFileSync(destinationPath, fs.readFileSync(sourcePath));
      };
      fs.accessSync = function(filePath) { if (!fs.existsSync(filePath)) throw fsError('ENOENT', 'access', filePath); };
      fs.realpathSync = function(filePath) {
        if (!fs.existsSync(filePath)) throw fsError('ENOENT', 'realpath', filePath);
        return path.resolve(filePath);
      };
      fs.mkdir = function(dirPath, options, callback) {
        if (typeof options === 'function') { callback = options; options = {}; }
        queueMicrotask(() => { try { fs.mkdirSync(dirPath, options); callback?.(null, dirPath); } catch (error) { callback?.(error); } });
      };
      fs.appendFile = function(filePath, data, options, callback) {
        if (typeof options === 'function') { callback = options; options = {}; }
        queueMicrotask(() => { try { fs.appendFileSync(filePath, data, options); callback?.(null); } catch (error) { callback?.(error); } });
      };
      fs.unlink = function(filePath, callback) { queueMicrotask(() => { try { fs.unlinkSync(filePath); callback?.(null); } catch (error) { callback?.(error); } }); };
      fs.rmdir = function(dirPath, options, callback) {
        if (typeof options === 'function') { callback = options; options = {}; }
        queueMicrotask(() => { try { fs.rmdirSync(dirPath, options); callback?.(null); } catch (error) { callback?.(error); } });
      };
      fs.rm = function(targetPath, options, callback) {
        if (typeof options === 'function') { callback = options; options = {}; }
        queueMicrotask(() => { try { fs.rmSync(targetPath, options); callback?.(null); } catch (error) { callback?.(error); } });
      };
      fs.rename = function(oldPath, newPath, callback) { queueMicrotask(() => { try { fs.renameSync(oldPath, newPath); callback?.(null); } catch (error) { callback?.(error); } }); };
      fs.copyFile = function(sourcePath, destinationPath, flags, callback) {
        if (typeof flags === 'function') { callback = flags; flags = 0; }
        queueMicrotask(() => { try { fs.copyFileSync(sourcePath, destinationPath, flags); callback?.(null); } catch (error) { callback?.(error); } });
      };
      fs.access = function(filePath, mode, callback) {
        if (typeof mode === 'function') { callback = mode; mode = 0; }
        queueMicrotask(() => { try { fs.accessSync(filePath, mode); callback?.(null); } catch (error) { callback?.(error); } });
      };
      fs.realpath = function(filePath, options, callback) {
        if (typeof options === 'function') { callback = options; options = {}; }
        queueMicrotask(() => { try { callback?.(null, fs.realpathSync(filePath)); } catch (error) { callback?.(error); } });
      };
      fs.createWriteStream = function(filePath, options = {}) {
        const output = new polyfills.stream.Writable({ highWaterMark: options.highWaterMark });
        const chunks = [];
        output.path = filePath;
        output.bytesWritten = 0;
        output._write = (chunk, encoding, callback) => {
          const bytes = BufferClass.from(chunk);
          chunks.push(bytes);
          output.bytesWritten += bytes.length;
          callback();
        };
        output._final = callback => {
          try {
            const data = BufferClass.concat(chunks);
            if (options.flags === 'a' || options.flags === 'as') fs.appendFileSync(filePath, data, options);
            else fs.writeFileSync(filePath, data, options);
            callback();
          } catch (error) { callback(error); }
        };
        return output;
      };
      fs.constants ||= { F_OK:0, R_OK:4, W_OK:2, X_OK:1, COPYFILE_EXCL:1, COPYFILE_FICLONE:2, COPYFILE_FICLONE_FORCE:4 };
      fs.promises = {
        ...fs.promises,
        appendFile: async (filePath, data, options) => fs.appendFileSync(filePath, data, options),
        mkdir: async (dirPath, options) => fs.mkdirSync(dirPath, options),
        unlink: async filePath => fs.unlinkSync(filePath),
        rmdir: async (dirPath, options) => fs.rmdirSync(dirPath, options),
        rm: async (targetPath, options) => fs.rmSync(targetPath, options),
        rename: async (oldPath, newPath) => fs.renameSync(oldPath, newPath),
        copyFile: async (sourcePath, destinationPath, flags) => fs.copyFileSync(sourcePath, destinationPath, flags),
        access: async (filePath, mode) => fs.accessSync(filePath, mode),
        realpath: async filePath => fs.realpathSync(filePath)
      };

      // Keep methods from the earlier util implementation and fill common gaps.
      const util = polyfills.util;
      util.parseArgs ||= function parseArgs(config = {}) {
        if (config === null || typeof config !== 'object') {
          throw new TypeError('The "config" argument must be of type object.');
        }
      
        const args = config.args === undefined ? (polyfills.process?.argv || []).slice(2) : config.args;
        const options = config.options === undefined ? {} : config.options;
        const strict = config.strict === undefined ? true : config.strict;
        const allowPositionals = config.allowPositionals === undefined ? !strict : config.allowPositionals;
        const includeTokens = config.tokens === undefined ? false : config.tokens;
      
        const invalidType = (name, expected, received) => {
          const error = new TypeError(`The "${name}" argument must be ${expected}. Received ${typeof received}.`);
          error.code = 'ERR_INVALID_ARG_TYPE';
          throw error;
        };
        const parseError = (code, message) => {
          const error = new TypeError(message);
          error.code = code;
          return error;
        };
      
        if (!Array.isArray(args)) invalidType('args', 'an instance of Array', args);
        if (!options || typeof options !== 'object' || Array.isArray(options)) invalidType('options', 'of type object', options);
        if (typeof strict !== 'boolean') invalidType('strict', 'of type boolean', strict);
        if (typeof allowPositionals !== 'boolean') invalidType('allowPositionals', 'of type boolean', allowPositionals);
        if (typeof includeTokens !== 'boolean') invalidType('tokens', 'of type boolean', includeTokens);
      
        const definitions = Object.create(null);
        const shortOptions = new Map();
        for (const [name, definition] of Object.entries(options)) {
          if (!definition || typeof definition !== 'object' || Array.isArray(definition)) {
            invalidType(`options.${name}`, 'of type object', definition);
          }
          if (definition.type !== 'boolean' && definition.type !== 'string') {
            const error = new TypeError(`The "options.${name}.type" property must be ('string|boolean'). Received ${String(definition.type)}.`);
            error.code = 'ERR_INVALID_ARG_TYPE';
            throw error;
          }
          if (definition.multiple !== undefined && typeof definition.multiple !== 'boolean') {
            invalidType(`options.${name}.multiple`, 'of type boolean', definition.multiple);
          }
          if (definition.short !== undefined) {
            if (typeof definition.short !== 'string') invalidType(`options.${name}.short`, 'of type string', definition.short);
            if (definition.short.length !== 1) {
              const error = new TypeError(`The property 'options.${name}.short' must be a single character. Received '${definition.short}'.`);
              error.code = 'ERR_INVALID_ARG_VALUE';
              throw error;
            }
            if (!shortOptions.has(definition.short)) shortOptions.set(definition.short, name);
          }
          if (Object.prototype.hasOwnProperty.call(definition, 'default')) {
            const defaultValue = definition.default;
            if (definition.multiple) {
              if (!Array.isArray(defaultValue)) invalidType(`options.${name}.default`, 'an instance of Array', defaultValue);
              if (defaultValue.some(value => typeof value !== definition.type)) invalidType(`options.${name}.default`, `an array of ${definition.type}`, defaultValue);
            } else if (typeof defaultValue !== definition.type) {
              invalidType(`options.${name}.default`, `of type ${definition.type}`, defaultValue);
            }
          }
          definitions[name] = definition;
        }
      
        const values = Object.create(null);
        const seenOptions = new Set();
        const positionals = [];
        const tokens = [];
        for (const [name, definition] of Object.entries(definitions)) {
          if (Object.prototype.hasOwnProperty.call(definition, 'default')) {
            values[name] = Array.isArray(definition.default) ? [...definition.default] : definition.default;
          }
        }
      
        const optionLabel = (name, rawName, definition, includeValue = false) => {
          let label = rawName;
          if (includeValue && definition?.short) label = `-${definition.short}, --${name}`;
          return `Option '${label}${includeValue ? ' <value>' : ''}'`;
        };
        const unknownOption = rawName => parseError(
          'ERR_PARSE_ARGS_UNKNOWN_OPTION',
          `Unknown option '${rawName}'${allowPositionals ? `. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- "${rawName}"` : ''}`
        );
        const setValue = (name, definition, value) => {
          if (!seenOptions.has(name)) {
            seenOptions.add(name);
            if (definition?.multiple) values[name] = [];
          }
          if (definition?.multiple) {
            if (!Array.isArray(values[name])) values[name] = [];
            values[name].push(value);
          } else {
            values[name] = value;
          }
        };
        const addPositional = (value, index) => {
          if (!allowPositionals) {
            throw parseError('ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL', `Unexpected argument '${value}'. This command does not take positional arguments`);
          }
          positionals.push(value);
          if (includeTokens) tokens.push({ kind: 'positional', index, value });
        };
        const parseOption = (name, rawName, index, inlineValue, optionValue) => {
          const definition = definitions[name];
          if (!definition && strict) throw unknownOption(rawName);
      
          const type = definition?.type || (inlineValue ? 'string' : 'boolean');
          let value;
          if (type === 'boolean') {
            if (inlineValue) {
              throw parseError('ERR_PARSE_ARGS_INVALID_OPTION_VALUE', `${optionLabel(name, rawName, definition)} does not take an argument`);
            }
            value = true;
          } else if (inlineValue) {
            value = optionValue;
          } else {
            const next = args[index + 1];
            if (typeof next !== 'string') {
              if (!strict) {
                value = true;
                setValue(name, definition, value);
                if (includeTokens) tokens.push({ kind: 'option', name, rawName, index });
                return { value, consumed: false };
              }
              throw parseError('ERR_PARSE_ARGS_INVALID_OPTION_VALUE', `${optionLabel(name, rawName, definition, true)} argument missing`);
            }
            if (strict && next !== '-' && next.startsWith('-')) {
              const label = rawName.length === 2 && rawName[0] === '-' ? rawName : `--${name}`;
              throw parseError('ERR_PARSE_ARGS_INVALID_OPTION_VALUE', `Option '${label}' argument is ambiguous.`);
            }
            value = next;
            setValue(name, definition, value);
            if (includeTokens) tokens.push({ kind: 'option', name, rawName, index, value, inlineValue: false });
            return { value, consumed: true };
          }
      
          setValue(name, definition, value);
          if (includeTokens) {
            const token = { kind: 'option', name, rawName, index };
            if (type === 'string' && inlineValue) {
              token.value = value;
              token.inlineValue = true;
            } else if (type === 'string') {
              token.value = value;
              token.inlineValue = false;
            }
            tokens.push(token);
          }
          return { value, consumed: false };
        };
      
        for (let index = 0; index < args.length; index++) {
          const arg = args[index];
          if (typeof arg !== 'string') invalidType(`args[${index}]`, 'of type string', arg);
      
          if (arg === '--') {
            if (includeTokens) tokens.push({ kind: 'option-terminator', index });
            for (let rest = index + 1; rest < args.length; rest++) addPositional(args[rest], rest);
            break;
          }
      
          if (arg.startsWith('--') && arg.length > 2) {
            const equals = arg.indexOf('=');
            const rawName = equals === -1 ? arg : arg.slice(0, equals);
            let name = rawName.slice(2);
            const inlineValue = equals !== -1;
            const optionValue = inlineValue ? arg.slice(equals + 1) : undefined;
            const result = parseOption(name, rawName, index, inlineValue, optionValue);
            if (result.consumed) index++;
            continue;
          }
      
          if (arg.startsWith('-') && arg !== '-') {
            const group = arg.slice(1);
            for (let offset = 0; offset < group.length; offset++) {
              const rawName = '-' + group[offset];
              const name = shortOptions.get(group[offset]) || group[offset];
              const definition = definitions[name];
              const remainder = group.slice(offset + 1);
              const inlineValue = !!definition && definition.type === 'string' && remainder.length > 0;
              const result = parseOption(name, rawName, index, inlineValue, inlineValue ? remainder : undefined);
              if (result.consumed) index++;
              if (definition?.type === 'string') break;
            }
            continue;
          }
      
          addPositional(arg, index);
        }
      
        return includeTokens ? { values, positionals, tokens } : { values, positionals };
      }

      util.callbackify = util.callbackify || function(fn) {
        return function(...args) {
          const callback = args.pop();
          if (typeof callback !== 'function') throw new TypeError('The last argument must be a callback.');
          let result;
          try { result = fn.apply(this, args); } catch (error) { queueMicrotask(() => callback(error)); return; }
          Promise.resolve(result).then(value => callback(null, value), reason => {
            const error = reason || new Error('Promise was rejected with a falsy value.');
            if (error !== reason) error.reason = reason;
            callback(error);
          });
        };
      };
      util.promisify = util.promisify || function(fn) {
        return function(...args) {
          return new Promise((resolve, reject) => fn.call(this, ...args, (error, value) => error ? reject(error) : resolve(value)));
        };
      };
      util.promisify.custom ||= Symbol.for('nodejs.util.promisify.custom');
      util.deprecate ||= fn => function(...args) { return fn.apply(this, args); };
      util.debuglog ||= () => () => {};
      util.types = util.types || {
        isDate: value => Object.prototype.toString.call(value) === '[object Date]',
        isRegExp: value => Object.prototype.toString.call(value) === '[object RegExp]',
        isNativeError: value => value instanceof Error,
        isPromise: isNativePromise,
        isArrayBuffer: value => value instanceof ArrayBuffer,
        isArrayBufferView: value => ArrayBuffer.isView(value),
        isTypedArray: value => isTypedArrayOfType(value),
        isUint8Array: value => isTypedArrayOfType(value, 'Uint8Array'),
        isMap: value => value instanceof Map,
        isSet: value => value instanceof Set
      };

      polyfills['fs/promises'] = fs.promises;
      polyfills['assert/strict'] = polyfills.assert?.strict;
      polyfills['util/types'] = util.types;
      polyfills.string_decoder = {
        StringDecoder: class StringDecoder {
          constructor(encoding = 'utf-8') { this.decoder = new TextDecoder(encoding); }
          write(buffer) { return this.decoder.decode(buffer, { stream: true }); }
          end(buffer) { return (buffer ? this.write(buffer) : '') + this.decoder.decode(); }
        }
      };
    })();


    // Filesystem, utility, crypto and built-in module compatibility additions.
    (function completeRuntimePolyfills() {
      const fs = polyfills.fs;
      const path = polyfills.path;
      const BufferClass = polyfills.buffer.Buffer;
      const stream = polyfills.stream;

      const getUnderlyingFS = () => {
        const instance = runtimeServices.fileSystem.instance;
        if (!instance) throw new Error('The workspace filesystem is not initialized.');
        return instance;
      };
      const resolvePhysicalPath = input => {
        const virtual = path.resolve(String(input ?? '.')).replace(/^\/+/, '');
        const root = String(runtimeServices.fileSystem.rootfolder).replace(/^\/+|\/+$/g, '');
        return root && virtual !== root && !virtual.startsWith(root + '/') ? root + '/' + virtual : virtual;
      };
      const originalExistsSync = fs.existsSync.bind(fs);
      fs.existsSync = function(filePath) {
        try {
          const underlying = getUnderlyingFS();
          const physical = resolvePhysicalPath(filePath);
          if (underlying.existsSync(physical) || underlying.isDirectorySync?.(physical)) return true;
          return originalExistsSync(filePath);
        } catch (_) { return false; }
      };
      fs.readdirSync = function(dirPath = '.', options = {}) {
        if (typeof options === 'string') options = { encoding: options };
        const underlying = getUnderlyingFS();
        const physical = resolvePhysicalPath(dirPath);
        const names = underlying.readdirSync?.(physical);
        if (!names) {
          const error = new Error("ENOENT: no such directory, scandir '" + dirPath + "'");
          error.code = 'ENOENT';
          error.syscall = 'scandir';
          error.path = dirPath;
          throw error;
        }
        const values = names.slice().sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        if (!options.withFileTypes) return values;
        return values.map(name => {
          const fullPath = path.join(String(dirPath), name);
          const directory = underlying.isDirectorySync?.(resolvePhysicalPath(fullPath)) || false;
          return {
            name, parentPath: String(dirPath), path: String(dirPath),
            isFile: () => !directory, isDirectory: () => directory,
            isBlockDevice: () => false, isCharacterDevice: () => false,
            isSymbolicLink: () => false, isFIFO: () => false, isSocket: () => false
          };
        });
      };

      // Node's callback API is asynchronous. Keep callback execution outside
      // the filesystem try/catch so exceptions thrown by user callbacks are
      // not mistaken for filesystem failures or delivered a second time.
      fs.readdir = function(dirPath, options, callback) {
        if (typeof options === 'function') {
          callback = options;
          options = {};
        } else if (options == null) {
          options = {};
        }
        if (typeof callback !== 'function') {
          throw new TypeError('The "callback" argument must be of type function.');
        }
        queueMicrotask(() => {
          let entries;
          try {
            entries = fs.readdirSync(dirPath, options);
          } catch (error) {
            callback(error);
            return;
          }
          callback(null, entries);
        });
      };
      const originalStatSync = fs.statSync.bind(fs);
      fs.statSync = function(filePath) {
        const underlying = getUnderlyingFS();
        const physical = resolvePhysicalPath(filePath);
        if (underlying.isDirectorySync?.(physical)) {
          const now = new Date();
          return {
            dev: 0, ino: 0, mode: 16877, nlink: 1, uid: 0, gid: 0, rdev: 0,
            size: 0, blksize: 4096, blocks: 0, atime: now, mtime: now, ctime: now, birthtime: now,
            isFile: () => false, isDirectory: () => true, isBlockDevice: () => false,
            isCharacterDevice: () => false, isSymbolicLink: () => false, isFIFO: () => false, isSocket: () => false
          };
        }
        const stats = originalStatSync(filePath);
        stats.dev ??= 0; stats.nlink ??= 1; stats.blksize ??= 4096; stats.blocks ??= Math.ceil(stats.size / 512);
        stats.atime ??= stats.mtime; stats.atimeMs ??= stats.atime?.getTime?.() || 0;
        stats.mtimeMs ??= stats.mtime?.getTime?.() || 0; stats.ctimeMs ??= stats.ctime?.getTime?.() || 0;
        stats.birthtimeMs ??= stats.birthtime?.getTime?.() || 0;
        stats.isBlockDevice ||= () => false;
        stats.isCharacterDevice ||= () => false;
        stats.isSymbolicLink ||= () => false;
        stats.isFIFO ||= () => false;
        stats.isSocket ||= () => false;
        return stats;
      };
      fs.lstatSync = fs.statSync;
      fs.rmdirSync = function(dirPath, options = {}) {
        const underlying = getUnderlyingFS();
        const physical = resolvePhysicalPath(dirPath);
        if (!underlying.isDirectorySync?.(physical)) {
          const error = new Error("ENOENT: no such directory, rmdir '" + dirPath + "'");
          error.code = 'ENOENT';
          throw error;
        }
        const entries = underlying.readdirSync?.(physical) || [];
        if (entries.length && !options.recursive) {
          const error = new Error("ENOTEMPTY: directory not empty, rmdir '" + dirPath + "'");
          error.code = 'ENOTEMPTY';
          throw error;
        }
        if (typeof underlying.deleteDirectorySync !== 'function') throw new Error('Directory deletion is unavailable.');
        underlying.deleteDirectorySync(physical);
      };
      fs.rmSync = function(targetPath, options = {}) {
        if (!fs.existsSync(targetPath)) {
          if (options.force) return;
          const error = new Error("ENOENT: no such file or directory, rm '" + targetPath + "'");
          error.code = 'ENOENT';
          throw error;
        }
        if (fs.statSync(targetPath).isDirectory()) {
          if (!options.recursive) {
            const error = new Error("ERR_FS_EISDIR: Path is a directory; use recursive: true to remove it.");
            error.code = 'ERR_FS_EISDIR';
            throw error;
          }
          return fs.rmdirSync(targetPath, { recursive: true });
        }
        return fs.unlinkSync(targetPath);
      };
      fs.mkdirSync = function(dirPath, options = {}) {
        const underlying = getUnderlyingFS();
        if (fs.existsSync(dirPath)) {
          if (options.recursive) return undefined;
          const error = new Error("EEXIST: file already exists, mkdir '" + dirPath + "'");
          error.code = 'EEXIST';
          throw error;
        }
        if (typeof underlying.mkdirSync !== 'function') throw new Error('Directory creation is unavailable.');
        if (!options.recursive) {
          const parent = path.dirname(path.resolve(dirPath));
          if (parent !== '/' && !underlying.isDirectorySync?.(resolvePhysicalPath(parent))) {
            const error = new Error("ENOENT: no such directory, mkdir '" + dirPath + "'");
            error.code = 'ENOENT';
            throw error;
          }
        }
        underlying.mkdirSync(resolvePhysicalPath(dirPath));
        return undefined;
      };

      fs.mkdirSync = function(dirPath, options = {}) {
        const underlying = underlyingFS();
        const physical = resolvePhysicalPath(dirPath);
        if (underlying.existsSync(physical) || underlying.isDirectorySync?.(physical)) {
          if (options.recursive && underlying.isDirectorySync?.(physical)) return undefined;
          throw createFSError('EEXIST', 'mkdir', dirPath);
        }
        const parent = polyfills.path.dirname(physical);
        if (!options.recursive && parent && parent !== '.' && !underlying.isDirectorySync?.(parent)) {
          throw createFSError('ENOENT', 'mkdir', dirPath);
        }
        if (typeof underlying.mkdirSync !== 'function') throw new Error('Directory creation is unavailable.');
        underlying.mkdirSync(physical);
        return undefined;
      };
      fs.unlinkSync = function(filePath) {
        const underlying = underlyingFS();
        const physical = resolvePhysicalPath(filePath);
        if (underlying.isDirectorySync?.(physical)) throw createFSError('EISDIR', 'unlink', filePath);
        if (!underlying.existsSync(physical)) throw createFSError('ENOENT', 'unlink', filePath);
        if (typeof underlying.deleteFileSync !== 'function') throw new Error('File deletion is unavailable.');
        if (!underlying.deleteFileSync(physical)) throw createFSError('ENOENT', 'unlink', filePath);
      };

      fs.createReadStream = function(filePath, options = {}) {
        const output = new fs.ReadStream(filePath, options);
        output.path = filePath;
        output.bytesRead = 0;
        output.closed = false;
        output._read = function() {
          if (output._readingFile || output.destroyed) return;
          output._readingFile = true;
          try {
            if (!output._fileBytes) {
              if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
                const error = new Error("ENOENT: no such file, open '" + filePath + "'");
                error.code = 'ENOENT';
                throw error;
              }
              output._fileBytes = BufferClass.from(fs.readFileSync(filePath));
              output._fileOffset = Math.max(0, Number(options.start) || 0);
              output._fileEnd = options.end == null ? output._fileBytes.length - 1 : Math.min(output._fileBytes.length - 1, Number(options.end));
              queueMicrotask(() => { output.emit('open', null); output.emit('ready'); });
            }
            const chunkSize = Math.max(1, Number(options.highWaterMark) || 65536);
            if (output._fileOffset > output._fileEnd) {
              output.push(null);
              output.closed = true;
              queueMicrotask(() => output.emit('close'));
              return;
            }
            const end = Math.min(output._fileEnd + 1, output._fileOffset + chunkSize);
            let chunk = output._fileBytes.subarray(output._fileOffset, end);
            output._fileOffset = end;
            output.bytesRead += chunk.length;
            if (options.encoding) chunk = chunk.toString(options.encoding);
            output.push(chunk);
          } catch (error) {
            output.destroy(error);
          } finally {
            output._readingFile = false;
          }
        };
        return output;
      };
      fs.openSync = function(filePath, flags = 'r') {
        if (!fs.existsSync(filePath) && flags === 'r') {
          const error = new Error("ENOENT: no such file, open '" + filePath + "'");
          error.code = 'ENOENT';
          throw error;
        }
        const descriptors = fs._descriptors || (fs._descriptors = new Map());
        const fd = (fs._nextFd = (fs._nextFd || 100) + 1);
        descriptors.set(fd, { path: filePath, flags: String(flags), position: 0 });
        return fd;
      };
      fs.closeSync = function(fd) {
        if (!fs._descriptors?.delete(fd)) {
          const error = new Error('EBADF: bad file descriptor, close');
          error.code = 'EBADF';
          throw error;
        }
      };
      fs.readSync = function(fd, buffer, offset = 0, length = buffer.length - offset, position = null) {
        const descriptor = fs._descriptors?.get(fd);
        if (!descriptor) { const error = new Error('EBADF: bad file descriptor, read'); error.code = 'EBADF'; throw error; }
        const data = BufferClass.from(fs.readFileSync(descriptor.path));
        const start = position == null ? descriptor.position : position;
        const count = Math.max(0, Math.min(length, data.length - start));
        buffer.set(data.subarray(start, start + count), offset);
        if (position == null) descriptor.position += count;
        return count;
      };
      fs.writeSync = function(fd, data, offset, length, position) {
        const descriptor = fs._descriptors?.get(fd);
        if (!descriptor) { const error = new Error('EBADF: bad file descriptor, write'); error.code = 'EBADF'; throw error; }
        const bytes = typeof data === 'string' ? BufferClass.from(data, typeof offset === 'string' ? offset : 'utf8') : BufferClass.from(data);
        const source = typeof data === 'string' ? bytes : bytes.subarray(offset || 0, (offset || 0) + (length ?? bytes.length));
        const current = fs.existsSync(descriptor.path) ? BufferClass.from(fs.readFileSync(descriptor.path)) : BufferClass.alloc(0);
        const start = position == null ? descriptor.position : position;
        const output = BufferClass.alloc(Math.max(current.length, start + source.length));
        output.set(current);
        output.set(source, start);
        fs.writeFileSync(descriptor.path, output);
        if (position == null) descriptor.position += source.length;
        return source.length;
      };

      // Make callback-based APIs asynchronous and provide matching promise methods.
      fs.promises = {
        ...fs.promises,
        appendFile: async (filePath, data, options) => fs.appendFileSync(filePath, data, options),
        mkdir: async (dirPath, options) => fs.mkdirSync(dirPath, options),
        unlink: async filePath => fs.unlinkSync(filePath),
        rmdir: async (dirPath, options) => fs.rmdirSync(dirPath, options),
        rm: async (targetPath, options) => fs.rmSync(targetPath, options),
        rename: async (oldPath, newPath) => fs.renameSync(oldPath, newPath),
        copyFile: async (sourcePath, destinationPath, flags) => fs.copyFileSync(sourcePath, destinationPath, flags),
        access: async (filePath, mode) => fs.accessSync(filePath, mode),
        realpath: async filePath => fs.realpathSync(filePath),
        mkdtemp: async (prefix, options) => fs.mkdtempSync(prefix, options)
      };
      fs.constants ||= { F_OK:0, R_OK:4, W_OK:2, X_OK:1, COPYFILE_EXCL:1, COPYFILE_FICLONE:2, COPYFILE_FICLONE_FORCE:4 };

      // Match Node's mkdtemp contract: the parent must already exist, the
      // generated directory must be unique, and collisions must be retried.
      fs.mkdtempSync ||= function(prefix, options = {}) {
        if (typeof prefix !== 'string' && !BufferClass.isBuffer(prefix)) {
          throw new TypeError('The "prefix" argument must be of type string or an instance of Buffer.');
        }
        const prefixString = String(prefix);
        if (!prefixString) throw new TypeError('The "prefix" argument must not be empty.');
        const encoding = typeof options === 'string' ? options : options.encoding || 'utf8';
        const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
        const randomBytes = new Uint8Array(6);
        for (let attempt = 0; attempt < 128; attempt++) {
          globalThis.crypto.getRandomValues(randomBytes);
          let suffix = '';
          for (const byte of randomBytes) suffix += alphabet[byte % alphabet.length];
          const candidate = prefixString + suffix;
          try {
            fs.mkdirSync(candidate);
            return encoding === 'buffer' ? BufferClass.from(candidate) : BufferClass.from(candidate).toString(encoding);
          } catch (error) {
            if (error.code !== 'EEXIST') throw error;
          }
        }
        const error = new Error('EEXIST: too many attempts to create a unique temporary directory');
        error.code = 'EEXIST';
        error.syscall = 'mkdtemp';
        error.path = prefixString;
        throw error;
      };
      fs.mkdtemp = function(prefix, options, callback) {
        if (typeof options === 'function') { callback = options; options = undefined; }
        if (typeof callback !== 'function') throw new TypeError('The "callback" argument must be of type function.');
        queueMicrotask(() => {
          try { callback(null, fs.mkdtempSync(prefix, options)); }
          catch (error) { callback(error); }
        });
      };

      // Improve util.inspect without serializing away Maps, Sets, Errors or cycles.
      const util = polyfills.util;
      util.inspect = function(value, options = {}) {
        const seen = new WeakSet();
        const depthLimit = Number.isFinite(options.depth) ? options.depth : 4;
        const quote = input => JSON.stringify(input);
        function format(input, depth) {
          if (typeof input === 'string') return quote(input);
          if (typeof input === 'bigint') return input.toString() + 'n';
          if (typeof input === 'function') return '[Function' + (input.name ? ': ' + input.name : '') + ']';
          if (typeof input === 'symbol') return input.toString();
          if (input === undefined) return 'undefined';
          if (input === null || typeof input !== 'object') return String(input);
          if (seen.has(input)) return '[Circular]';
          if (depth > depthLimit) return Array.isArray(input) ? '[Array]' : '[Object]';
          seen.add(input);
          if (input instanceof Error) return input.name + ': ' + input.message;
          if (input instanceof Date) return input.toISOString();
          if (input instanceof RegExp) return input.toString();
          if (BufferClass.isBuffer(input)) return '<Buffer ' + input.toString('hex').replace(/(..)/g, '$1 ').trim() + '>';
          if (input instanceof Map) return 'Map(' + input.size + ') { ' + Array.from(input, ([key, item]) => format(key, depth + 1) + ' => ' + format(item, depth + 1)).join(', ') + ' }';
          if (input instanceof Set) return 'Set(' + input.size + ') { ' + Array.from(input, item => format(item, depth + 1)).join(', ') + ' }';
          const entries = Reflect.ownKeys(input).filter(key => Object.prototype.propertyIsEnumerable.call(input, key)).map(key => {
            const label = typeof key === 'symbol' ? '[' + key.toString() + ']' : (/^[A-Za-z_$][\w$]*$/.test(key) ? key : quote(key));
            return label + ': ' + format(input[key], depth + 1);
          });
          return Array.isArray(input) ? '[ ' + entries.join(', ') + ' ]' : '{ ' + entries.join(', ') + ' }';
        }
        return format(value, 0);
      };

      // Correctly reject algorithms the browser layer cannot synchronously emulate.
      const cryptoModule = polyfills.crypto;
      if (cryptoModule) {
        cryptoModule.randomBytes = function(size, callback) {
          const output = BufferClass.alloc(size);
          if (!globalThis.crypto?.getRandomValues) throw new Error('Secure random generation is unavailable.');
          for (let offset = 0; offset < output.length; offset += 65536) {
            globalThis.crypto.getRandomValues(output.subarray(offset, Math.min(offset + 65536, output.length)));
          }
          if (callback) { queueMicrotask(() => callback(null, output)); return; }
          return output;
        };
        function getRandomFillBytes(buffer, offset, size) {
          const isArrayBuffer = buffer instanceof ArrayBuffer;
          const isView = ArrayBuffer.isView(buffer);
          if (!isArrayBuffer && !isView) {
            const error = new TypeError('The "buffer" argument must be an ArrayBuffer or an instance of TypedArray or DataView.');
            error.code = 'ERR_INVALID_ARG_TYPE';
            throw error;
          }

          const isDataView = isView && Object.prototype.toString.call(buffer) === '[object DataView]';
          const isTypedArray = isView && !isDataView;
          const unitSize = isTypedArray ? buffer.BYTES_PER_ELEMENT : 1;
          const length = isTypedArray ? buffer.length : buffer.byteLength;
          if (length * unitSize > 0x7fffffff) {
            const error = new RangeError('"buffer" exceeds the maximum supported size.');
            error.code = 'ERR_OUT_OF_RANGE';
            throw error;
          }
          const start = offset === undefined ? 0 : offset;
          if (!Number.isInteger(start) || start < 0 || start > length) {
            const error = new RangeError('"offset" is out of range.');
            error.code = 'ERR_OUT_OF_RANGE';
            throw error;
          }

          const count = size === undefined ? length - start : size;
          if (!Number.isInteger(count) || count < 0 || count > length - start) {
            const error = new RangeError('"size" is out of range.');
            error.code = 'ERR_OUT_OF_RANGE';
            throw error;
          }

          const byteOffset = start * unitSize;
          const byteLength = count * unitSize;
          if (byteLength > 0x7fffffff) {
            const error = new RangeError('"size" exceeds the maximum supported size.');
            error.code = 'ERR_OUT_OF_RANGE';
            throw error;
          }

          return isArrayBuffer
            ? new Uint8Array(buffer, byteOffset, byteLength)
            : new Uint8Array(buffer.buffer, buffer.byteOffset + byteOffset, byteLength);
        }

        cryptoModule.randomFillSync = function(buffer, offset, size) {
          const bytes = getRandomFillBytes(buffer, offset, size);
          if (!globalThis.crypto?.getRandomValues) throw new Error('Secure random generation is unavailable.');
          for (let position = 0; position < bytes.length; position += 65536) {
            globalThis.crypto.getRandomValues(bytes.subarray(position, Math.min(position + 65536, bytes.length)));
          }
          return buffer;
        };
        cryptoModule.createHash = cryptoModule.createHmac = function() {
          const error = new Error('Synchronous Node hash and HMAC APIs are not implemented. Use crypto.subtle.digest() for asynchronous hashing.');
          error.code = 'ERR_CRYPTO_UNSUPPORTED_OPERATION';
          throw error;
        };
      }
      const zlib = polyfills.zlib;
      if (zlib) {
        async function transformCompression(input, format, mode) {
          const Constructor = mode === 'compress' ? globalThis.CompressionStream : globalThis.DecompressionStream;
          if (typeof Constructor !== 'function') throw new Error('Browser compression streams are unavailable.');
          const transformer = new Constructor(format);
          const writer = transformer.writable.getWriter();
          await writer.write(BufferClass.from(input));
          await writer.close();
          return BufferClass.from(await new Response(transformer.readable).arrayBuffer());
        }
        for (const [name, format, mode] of [
          ['gzip','gzip','compress'], ['gunzip','gzip','decompress'],
          ['deflate','deflate','compress'], ['inflate','deflate','decompress']
        ]) {
          zlib[name] = function(input, options, callback) {
            if (typeof options === 'function') { callback = options; options = {}; }
            const promise = transformCompression(input, format, mode);
            if (callback) { promise.then(value => callback(null, value), error => callback(error)); return; }
            return promise;
          };
          zlib[name + 'Sync'] = function() {
            const error = new Error(name + 'Sync() is unavailable in this browser runtime; use the asynchronous API.');
            error.code = 'ERR_ZLIB_SYNC_UNAVAILABLE';
            throw error;
          };
        }
        for (const name of ['Gzip','Gunzip','Deflate','Inflate','DeflateRaw','InflateRaw','Unzip']) {
          const Constructor = function() {
            const error = new Error(name + ' stream compression is not implemented in this runtime.');
            error.code = 'ERR_ZLIB_STREAM_UNAVAILABLE';
            throw error;
          };
          zlib[name] = Constructor;
          zlib['create' + name] = () => new Constructor();
        }
      }

      polyfills['fs/promises'] = fs.promises;
      polyfills['stream/promises'] = stream.promises;
      polyfills['assert/strict'] = polyfills.assert?.strict;
      polyfills['util/types'] = util.types || {};
      polyfills['timers/promises'] = {
        setTimeout: (delay, value, options = {}) => new Promise((resolve, reject) => {
          const signal = options.signal;
          let timer;
          let settled = false;
          const cleanup = () => signal?.removeEventListener?.('abort', onAbort);
          const onAbort = () => {
            if (settled) return;
            settled = true;
            if (timer !== undefined) globalThis.clearTimeout(timer);
            cleanup();
            const error = new Error('The operation was aborted');
            error.code = 'ABORT_ERR';
            error.name = 'AbortError';
            if (signal?.reason !== undefined) error.cause = signal.reason;
            reject(error);
          };
          const onTimeout = () => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(value);
          };

          if (signal?.aborted) {
            onAbort();
            return;
          }

          timer = globalThis.setTimeout(onTimeout, delay);
          signal?.addEventListener?.('abort', onAbort, { once: true });
          if (signal?.aborted) onAbort();
        }),
        setImmediate: (value, options = {}) => new Promise((resolve, reject) => {
          const signal = options.signal;
          let timer;
          let settled = false;
          const cleanup = () => signal?.removeEventListener?.('abort', onAbort);
          const createAbortError = () => {
            const error = new Error('The operation was aborted');
            error.code = 'ABORT_ERR';
            error.name = 'AbortError';
            if (signal?.reason !== undefined) error.cause = signal.reason;
            return error;
          };
          const onAbort = () => {
            if (settled) return;
            settled = true;
            if (timer !== undefined) globalThis.clearTimeout(timer);
            cleanup();
            reject(createAbortError());
          };
          const onImmediate = () => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(value);
          };

          if (signal?.aborted) {
            onAbort();
            return;
          }

          timer = globalThis.setTimeout(onImmediate, 0);
          signal?.addEventListener?.('abort', onAbort, { once: true });
          if (signal?.aborted) onAbort();
        }),
        setInterval: (delay, value, options = {}) => ({
          async *[Symbol.asyncIterator]() {
            const signal = options.signal;
            let timer;
            let abortHandler;
            let pendingResolve;
            let pendingReject;
            let notYielded = 0;

            const createAbortError = () => {
              const error = new Error('The operation was aborted');
              error.code = 'ABORT_ERR';
              error.name = 'AbortError';
              if (signal?.reason !== undefined) error.cause = signal.reason;
              return error;
            };
            const cleanup = () => {
              if (abortHandler) signal?.removeEventListener?.('abort', abortHandler);
              abortHandler = undefined;
            };
            const onAbort = () => {
              if (timer !== undefined) globalThis.clearInterval(timer);
              timer = undefined;
              cleanup();
              if (pendingReject) {
                const reject = pendingReject;
                pendingResolve = undefined;
                pendingReject = undefined;
                reject(createAbortError());
              }
            };

            try {
              if (signal?.aborted) throw createAbortError();

              timer = globalThis.setInterval(() => {
                notYielded++;
                if (pendingResolve) {
                  const resolve = pendingResolve;
                  pendingResolve = undefined;
                  pendingReject = undefined;
                  resolve();
                }
              }, delay);

              abortHandler = onAbort;
              signal?.addEventListener?.('abort', abortHandler, { once: true });
              if (signal?.aborted) onAbort();

              while (true) {
                if (signal?.aborted) throw createAbortError();
                if (notYielded === 0) {
                  await new Promise((resolve, reject) => {
                    pendingResolve = resolve;
                    pendingReject = reject;
                    if (notYielded > 0) {
                      pendingResolve = undefined;
                      pendingReject = undefined;
                      resolve();
                    } else if (signal?.aborted) {
                      onAbort();
                    }
                  });
                }
                while (notYielded > 0) {
                  notYielded--;
                  yield value;
                }
              }
            } finally {
              if (timer !== undefined) globalThis.clearInterval(timer);
              cleanup();
              pendingResolve = undefined;
              pendingReject = undefined;
            }
          }
        }),
        scheduler: {
          wait: (delay, options) =>
            polyfills['timers/promises'].setTimeout(delay, undefined, options),
          yield: () => polyfills['timers/promises'].setImmediate()
        }
      };
      polyfills.string_decoder ||= {
        StringDecoder: class StringDecoder {
          constructor(encoding = 'utf-8') { this.decoder = new TextDecoder(encoding); }
          write(buffer) { return this.decoder.decode(buffer, { stream: true }); }
          end(buffer) { return (buffer ? this.write(buffer) : '') + this.decoder.decode(); }
        }
      };
      polyfills.module ||= {
        createRequire: filename => createRequireSync(path.resolve(filename))
      };
      polyfills.perf_hooks ||= {
        performance: globalThis.performance,
        PerformanceObserver: globalThis.PerformanceObserver
      };
    })();


    // Remaining common Node APIs and explicit compatibility boundaries.
    (function addCommonNodeModules() {
      const EventEmitter = polyfills.events;
      const fs = polyfills.fs;

      // RFC 3492 Punycode encoder/decoder, used for internationalized hostnames.
      const punycode = polyfills.punycode;
      if (punycode) {
        const BASE = 36, TMIN = 1, TMAX = 26, SKEW = 38, DAMP = 700, INITIAL_BIAS = 72, INITIAL_N = 128;
        const adapt = (deltaValue, pointCount, firstTime) => {
          let delta = firstTime ? Math.floor(deltaValue / DAMP) : Math.floor(deltaValue / 2);
          delta += Math.floor(delta / pointCount);
          let k = 0;
          while (delta > Math.floor(((BASE - TMIN) * TMAX) / 2)) {
            delta = Math.floor(delta / (BASE - TMIN));
            k += BASE;
          }
          return k + Math.floor(((BASE - TMIN + 1) * delta) / (delta + SKEW));
        };
        const digitToBasic = digit => String.fromCharCode(digit + 22 + 75 * (digit < 26));
        const basicToDigit = code => {
          if (code >= 48 && code <= 57) return code - 22;
          if (code >= 65 && code <= 90) return code - 65;
          if (code >= 97 && code <= 122) return code - 97;
          return BASE;
        };
        punycode.encode = function(input) {
          const points = Array.from(String(input), character => character.codePointAt(0));
          let output = points.filter(point => point < 0x80).map(point => String.fromCharCode(point)).join('');
          const basicLength = output.length;
          let handled = basicLength;
          let n = INITIAL_N;
          let delta = 0;
          let bias = INITIAL_BIAS;
          if (basicLength && handled < points.length) output += '-';
          while (handled < points.length) {
            let minimum = Infinity;
            for (const point of points) if (point >= n && point < minimum) minimum = point;
            if (!Number.isFinite(minimum)) throw new RangeError('Invalid Punycode input.');
            delta += (minimum - n) * (handled + 1);
            n = minimum;
            for (const point of points) {
              if (point < n) delta++;
              if (point !== n) continue;
              let q = delta;
              for (let k = BASE; ; k += BASE) {
                const threshold = k <= bias ? TMIN : (k >= bias + TMAX ? TMAX : k - bias);
                if (q < threshold) break;
                const code = threshold + ((q - threshold) % (BASE - threshold));
                output += digitToBasic(code);
                q = Math.floor((q - threshold) / (BASE - threshold));
              }
              output += digitToBasic(q);
              bias = adapt(delta, handled + 1, handled === basicLength);
              delta = 0;
              handled++;
            }
            delta++;
            n++;
          }
          return output;
        };
        punycode.decode = function(input) {
          const value = String(input);
          const output = [];
          const delimiter = value.lastIndexOf('-');
          let index = 0;
          if (delimiter >= 0) {
            for (let cursor = 0; cursor < delimiter; cursor++) output.push(value.charCodeAt(cursor));
            index = delimiter + 1;
          }
          let n = INITIAL_N, bias = INITIAL_BIAS, insertion = 0;
          while (index < value.length) {
            const oldInsertion = insertion;
            let weight = 1;
            for (let k = BASE; ; k += BASE) {
              if (index >= value.length) throw new RangeError('Invalid Punycode input.');
              const digit = basicToDigit(value.charCodeAt(index++));
              if (digit >= BASE) throw new RangeError('Invalid Punycode input.');
              insertion += digit * weight;
              const threshold = k <= bias ? TMIN : (k >= bias + TMAX ? TMAX : k - bias);
              if (digit < threshold) break;
              weight *= BASE - threshold;
            }
            const count = output.length + 1;
            bias = adapt(insertion - oldInsertion, count, oldInsertion === 0);
            n += Math.floor(insertion / count);
            insertion %= count;
            if (n > 0x10ffff) throw new RangeError('Invalid Punycode code point.');
            output.splice(insertion, 0, n);
            insertion++;
          }
          return String.fromCodePoint(...output);
        };
        punycode.toASCII = function(domain) {
          return String(domain).split('.').map(label =>
            /[^\x00-\x7f]/.test(label) ? 'xn--' + punycode.encode(label) : label
          ).join('.');
        };
        punycode.toUnicode = function(domain) {
          return String(domain).split('.').map(label =>
            /^xn--/i.test(label) ? punycode.decode(label.slice(4)) : label
          ).join('.');
        };
      }

      // Add the small assert subset to the legacy runtime, which previously had none.
      if (!polyfills.assert) {
        const assert = function(value, message) {
          if (!value) {
            const error = new Error(message || 'The expression evaluated to a falsy value.');
            error.name = 'AssertionError';
            error.code = 'ERR_ASSERTION';
            error.actual = value;
            error.expected = true;
            throw error;
          }
        };
        assert.ok = assert;
        assert.equal = (actual, expected, message) => { if (actual != expected) throw new Error(message || 'Values are not equal.'); };
        assert.notEqual = (actual, expected, message) => { if (actual == expected) throw new Error(message || 'Values are equal.'); };
        assert.strictEqual = (actual, expected, message) => { if (!Object.is(actual, expected)) throw new Error(message || 'Values are not strictly equal.'); };
        assert.notStrictEqual = (actual, expected, message) => { if (Object.is(actual, expected)) throw new Error(message || 'Values are strictly equal.'); };
        assert.deepStrictEqual = (actual, expected, message) => {
          const equal = (left, right, seen = new Map()) => {
            if (Object.is(left, right)) return true;
            if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
            if (Object.getPrototypeOf(left) !== Object.getPrototypeOf(right)) return false;
            if (seen.get(left) === right) return true;
            seen.set(left, right);
            const leftKeys = Reflect.ownKeys(left), rightKeys = Reflect.ownKeys(right);
            return leftKeys.length === rightKeys.length && leftKeys.every(key =>
              rightKeys.includes(key) && equal(left[key], right[key], seen)
            );
          };
          if (!equal(actual, expected)) throw new Error(message || 'Values are not deeply equal.');
        };
        assert.throws = (callback, expected, message) => {
          let thrown;
          try { callback(); } catch (error) { thrown = error; }
          if (!thrown) throw new Error(message || 'Missing expected exception.');
          if (expected instanceof RegExp && !expected.test(thrown.message)) throw thrown;
          if (typeof expected === 'function' && !(thrown instanceof expected)) throw thrown;
          return thrown;
        };
        assert.rejects = async (value, expected) => {
          try { await (typeof value === 'function' ? value() : value); }
          catch (error) {
            if (expected instanceof RegExp && !expected.test(error.message)) throw error;
            if (typeof expected === 'function' && !(error instanceof expected)) throw error;
            return error;
          }
          throw new Error('Missing expected rejection.');
        };
        assert.ifError = error => { if (error) throw error; };
        assert.fail = message => { throw new Error(message || 'Failed'); };
        assert.AssertionError = Error;
        assert.strict = Object.assign(function(value, message) { if (!value) throw new Error(message || 'Assertion failed.'); }, assert);
        assert.strict.equal = assert.strict.strictEqual;
        assert.strict.notEqual = assert.strict.notStrictEqual;
        polyfills.assert = assert;
      }

      // Additional OS metadata expected by packages.
      const os = polyfills.os;
      if (os) {
        os.tmpdir ||= () => '/tmp';
        os.homedir ||= () => '/home/user';
        os.type ||= () => 'Browser';
        os.endianness ||= () => {
          const bytes = new Uint8Array(new Uint16Array([1]).buffer);
          return bytes[0] === 1 ? 'LE' : 'BE';
        };
        os.availableParallelism ||= () => 1;
        os.machine ||= () => 'x64';
      }

      // Timers and promise-based stream modules.
      polyfills['stream/promises'] = polyfills.stream.promises;
      polyfills['assert/strict'] = polyfills.assert.strict;
      polyfills['fs/promises'] = fs.promises;
      polyfills['util/types'] = polyfills.util.types || {};
      polyfills['readline'] = (function() {
        const readline = {};
        function Interface(options = {}) {
          EventEmitter.call(this);
          this.input = options.input;
          this.output = options.output;
          this.terminal = !!options.terminal;
          this.closed = false;
          this._lineBuffer = '';
          this._questionCallbacks = [];
          this._onData = chunk => {
            this._lineBuffer += typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk, { stream: true });
            const lines = this._lineBuffer.split(/\r?\n/);
            this._lineBuffer = lines.pop();
            for (const line of lines) {
              this.emit('line', line);
              const callback = this._questionCallbacks.shift();
              if (callback) callback(line);
            }
          };
          this._onEnd = () => { if (this._lineBuffer) this.emit('line', this._lineBuffer); this.close(); };
          this.input?.on?.('data', this._onData);
          this.input?.once?.('end', this._onEnd);
        }
        Object.setPrototypeOf(Interface.prototype, EventEmitter.prototype);
        Interface.prototype.setPrompt = function(prompt) { this.promptText = String(prompt); };
        Interface.prototype.prompt = function() { this.output?.write?.(this.promptText || '> '); };
        Interface.prototype.question = function(query, callback) {
          this.output?.write?.(String(query));
          if (typeof callback === 'function') this._questionCallbacks.push(callback);
        };
        Interface.prototype.close = function() {
          if (this.closed) return;
          this.closed = true;
          this.input?.removeListener?.('data', this._onData);
          this.input?.removeListener?.('end', this._onEnd);
          this.emit('close');
        };
        Interface.prototype.pause = function() { this.input?.pause?.(); return this; };
        Interface.prototype.resume = function() { this.input?.resume?.(); return this; };
        readline.Interface = Interface;
        readline.createInterface = options => new Interface(options);
        return readline;
      })();
      polyfills['readline/promises'] = (function() {
        function getAbortReason(signal) {
          if (signal && signal.reason !== undefined) return signal.reason;
          const error = new Error('The operation was aborted.');
          error.name = 'AbortError';
          error.code = 'ABORT_ERR';
          return error;
        }

        class Interface extends polyfills.readline.Interface {
          question(query, options = {}) {
            if (typeof query !== 'string') {
              throw new TypeError('The "query" argument must be of type string.');
            }
            if (options === null || typeof options !== 'object') {
              throw new TypeError('The "options" argument must be of type object.');
            }
            if (this.closed) return Promise.reject(new Error('The readline interface is closed.'));

            const signal = options.signal;
            if (signal != null && (
              typeof signal.addEventListener !== 'function' ||
              typeof signal.removeEventListener !== 'function'
            )) {
              throw new TypeError('The "options.signal" argument must be an AbortSignal.');
            }
            if (signal?.aborted) return Promise.reject(getAbortReason(signal));

            return new Promise((resolve, reject) => {
              let settled = false;
              const onLine = answer => finish(resolve, answer);
              const onClose = () => finish(reject, new Error('The readline interface closed before the question was answered.'));
              const onAbort = () => finish(reject, getAbortReason(signal));

              const cleanup = () => {
                const callbacks = this._questionCallbacks || [];
                const callbackIndex = callbacks.indexOf(onLine);
                if (callbackIndex >= 0) callbacks.splice(callbackIndex, 1);
                signal?.removeEventListener('abort', onAbort);
                this.removeListener('close', onClose);
              };
              const finish = (callback, value) => {
                if (settled) return;
                settled = true;
                cleanup();
                callback(value);
              };

              this.once('close', onClose);
              signal?.addEventListener('abort', onAbort, { once: true });
              try {
                super.question(query, onLine);
                this.resume();
              } catch (error) {
                finish(reject, error);
              }
            });
          }
        }

        return {
          Interface,
          createInterface: options => new Interface(options)
        };
      })();

      // Native browser crypto is secure; never substitute a fake digest.
      if (polyfills.crypto) {
        polyfills.crypto.webcrypto = globalThis.crypto;
        polyfills.crypto.randomUUID ||= () => {
          if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
          const bytes = new Uint8Array(16);
          globalThis.crypto.getRandomValues(bytes);
          bytes[6] = (bytes[6] & 15) | 64;
          bytes[8] = (bytes[8] & 63) | 128;
          const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
          return hex.slice(0,8) + '-' + hex.slice(8,12) + '-' + hex.slice(12,16) + '-' + hex.slice(16,20) + '-' + hex.slice(20);
        };
      }
    })();


    // Path edge cases, complete file-handle helpers, watch APIs and utility aliases.
    (function finishNodeCompatibility() {
      const path = polyfills.path;

      function resolvePhysicalPath(input) {
        const virtualPath = path.resolve(String(input ?? '.')).replace(/^\/+/, '');
        const root = String(typeof rootfolder !== 'undefined' ? rootfolder || '' :
          (globalThis.nodeEmulator?.rootfolder || '')).replace(/^\/+|\/+$/g, '');
        return root && virtualPath !== root && !virtualPath.startsWith(root + '/') ?
          root + '/' + virtualPath : virtualPath;
      }

      const fs = polyfills.fs;
      const BufferClass = polyfills.buffer.Buffer;
      const util = polyfills.util;

      path.basename = function(input, suffix) {
        let value = path.normalize(String(input || '.')).replace(/\/+$/g, '');
        if (!value) return '/';
        const base = value.slice(value.lastIndexOf('/') + 1);
        return suffix && base.endsWith(suffix) ? base.slice(0, -suffix.length) : base;
      };
      path.dirname = function(input) {
        const value = path.normalize(String(input || '.')).replace(/\/+$/g, '');
        if (!value || value === '/') return value || '.';
        const index = value.lastIndexOf('/');
        if (index < 0) return '.';
        if (index === 0) return '/';
        return value.slice(0, index);
      };
      path.format = function(value = {}) {
        const dir = value.dir || value.root || '';
        const base = value.base || ((value.name || '') + (value.ext || ''));
        return dir ? dir + (dir === value.root ? '' : path.sep) + base : base;
      };

      // Descriptor-backed APIs. FileHandle methods remain asynchronous like Node's.
      const descriptors = fs._descriptors || (fs._descriptors = new Map());
      fs.openSync = function(filePath, flags = 'r') {
        const mode = String(flags);
        const exists = fs.existsSync(filePath);
        if (mode.includes('x') && exists) {
          const error = new Error("EEXIST: file already exists, open '" + filePath + "'");
          error.code = 'EEXIST';
          throw error;
        }
        if (!exists && mode.includes('r') && !mode.includes('+') && !mode.includes('w') && !mode.includes('a')) {
          const error = new Error("ENOENT: no such file, open '" + filePath + "'");
          error.code = 'ENOENT';
          throw error;
        }
        if (!exists && (mode.includes('w') || mode.includes('a'))) fs.writeFileSync(filePath, BufferClass.alloc(0));
        else if (exists && mode.includes('w')) fs.writeFileSync(filePath, BufferClass.alloc(0));
        const fd = (fs._nextFd = Math.max(99, fs._nextFd || 99) + 1);
        descriptors.set(fd, { path: filePath, flags: mode, position: 0 });
        return fd;
      };
      fs.closeSync = function(fd) {
        if (!descriptors.delete(fd)) {
          const error = new Error('EBADF: bad file descriptor, close');
          error.code = 'EBADF';
          throw error;
        }
      };
      fs.fstatSync = function(fd) {
        const descriptor = descriptors.get(fd);
        if (!descriptor) { const error = new Error('EBADF: bad file descriptor, fstat'); error.code = 'EBADF'; throw error; }
        return fs.statSync(descriptor.path);
      };
      fs.readSync = function(fd, buffer, offset = 0, length = buffer.length - offset, position = null) {
        const descriptor = descriptors.get(fd);
        if (!descriptor) { const error = new Error('EBADF: bad file descriptor, read'); error.code = 'EBADF'; throw error; }
        if (!descriptor.flags.includes('r') && !descriptor.flags.includes('+')) {
          const error = new Error('EBADF: file descriptor is not open for reading');
          error.code = 'EBADF';
          throw error;
        }
        const bytes = BufferClass.from(fs.readFileSync(descriptor.path));
        const start = position == null ? descriptor.position : Number(position);
        const count = Math.max(0, Math.min(Number(length), bytes.length - start));
        buffer.set(bytes.subarray(start, start + count), offset);
        if (position == null) descriptor.position += count;
        return count;
      };
      fs.writeSync = function(fd, value, offset, length, position) {
        const descriptor = descriptors.get(fd);
        if (!descriptor) { const error = new Error('EBADF: bad file descriptor, write'); error.code = 'EBADF'; throw error; }
        if (!descriptor.flags.includes('w') && !descriptor.flags.includes('a') && !descriptor.flags.includes('+')) {
          const error = new Error('EBADF: file descriptor is not open for writing');
          error.code = 'EBADF';
          throw error;
        }
        let bytes, start;
        if (typeof value === 'string') {
          bytes = BufferClass.from(value, typeof length === 'string' ? length : (typeof offset === 'string' ? offset : 'utf8'));
          start = Number.isFinite(offset) ? offset : (position == null ? descriptor.position : Number(position));
        } else {
          const input = BufferClass.from(value);
          const sourceOffset = Number(offset) || 0;
          bytes = input.subarray(sourceOffset, sourceOffset + (length == null ? input.length - sourceOffset : Number(length)));
          start = position == null ? descriptor.position : Number(position);
        }
        const current = fs.existsSync(descriptor.path) ? BufferClass.from(fs.readFileSync(descriptor.path)) : BufferClass.alloc(0);
        const output = BufferClass.alloc(Math.max(current.length, start + bytes.length));
        output.set(current);
        output.set(bytes, start);
        fs.writeFileSync(descriptor.path, output);
        if (position == null) descriptor.position = start + bytes.length;
        return bytes.length;
      };
      fs.fstat = function(fd, callback) {
        queueMicrotask(() => { try { callback?.(null, fs.fstatSync(fd)); } catch (error) { callback?.(error); } });
      };
      fs.open = function(filePath, flags, mode, callback) {
        if (typeof mode === 'function') { callback = mode; mode = undefined; }
        if (typeof flags === 'function') { callback = flags; flags = 'r'; }
        queueMicrotask(() => { try { callback?.(null, fs.openSync(filePath, flags)); } catch (error) { callback?.(error); } });
      };
      fs.close = function(fd, callback) {
        queueMicrotask(() => { try { fs.closeSync(fd); callback?.(null); } catch (error) { callback?.(error); } });
      };
      fs.read = function(fd, buffer, offset, length, position, callback) {
        if (typeof position === 'function') { callback = position; position = null; }
        queueMicrotask(() => { try { const bytesRead = fs.readSync(fd, buffer, offset, length, position); callback?.(null, bytesRead, buffer); } catch (error) { callback?.(error); } });
      };
      fs.write = function(fd, value, ...args) {
        const callback = args[args.length - 1];
        const parameters = args.slice(0, -1);
        queueMicrotask(() => {
          try {
            const bytesWritten = fs.writeSync(fd, value, ...parameters);
            callback?.(null, bytesWritten, value);
          } catch (error) { callback?.(error); }
        });
      };

      class FileHandle {
        constructor(fd) { this.fd = fd; this.closed = false; }
        async appendFile(data, options) {
          const descriptor = descriptors.get(this.fd);
          if (!descriptor) throw new Error('FileHandle is closed.');
          fs.appendFileSync(descriptor.path, data, options);
        }
        async chmod() { throw new Error('File permissions are not supported by the workspace filesystem.'); }
        async chown() { throw new Error('File ownership is not supported by the workspace filesystem.'); }
        async close() { if (!this.closed) { fs.closeSync(this.fd); this.closed = true; } }
        async datasync() {}
        async sync() {}
        async stat() { return fs.fstatSync(this.fd); }
        async truncate(length = 0) {
          const descriptor = descriptors.get(this.fd);
          if (!descriptor) throw new Error('FileHandle is closed.');
          const data = BufferClass.from(fs.readFileSync(descriptor.path)).subarray(0, length);
          fs.writeFileSync(descriptor.path, data);
        }
        async readFile(options) {
          const descriptor = descriptors.get(this.fd);
          if (!descriptor) throw new Error('FileHandle is closed.');
          return fs.readFileSync(descriptor.path, options);
        }
        async writeFile(data, options) {
          const descriptor = descriptors.get(this.fd);
          if (!descriptor) throw new Error('FileHandle is closed.');
          fs.writeFileSync(descriptor.path, data, options);
        }
        async read(buffer, offset = 0, length = buffer.length - offset, position = null) {
          const bytesRead = fs.readSync(this.fd, buffer, offset, length, position);
          return { bytesRead, buffer };
        }
        async write(value, offset, length, position) {
          const bytesWritten = fs.writeSync(this.fd, value, offset, length, position);
          return { bytesWritten, buffer: value };
        }
        createReadStream(options = {}) {
          const descriptor = descriptors.get(this.fd);
          if (!descriptor) throw new Error('FileHandle is closed.');
          return fs.createReadStream(descriptor.path, { ...options, fd: this.fd, autoClose: false });
        }
        createWriteStream(options = {}) {
          const descriptor = descriptors.get(this.fd);
          if (!descriptor) throw new Error('FileHandle is closed.');
          return fs.createWriteStream(descriptor.path, { ...options, fd: this.fd, autoClose: false });
        }
        [Symbol.asyncDispose]() { return this.close(); }
      }
      fs.promises.open = async (filePath, flags, mode) => new FileHandle(fs.openSync(filePath, flags));

      // A polling watch implementation is appropriate for the virtual workspace.
      fs._watchers ||= new Set();
      fs.watch = function(targetPath, options, listener) {
        if (typeof options === 'function') { listener = options; options = {}; }
        options ||= {};
        const watcher = new polyfills.events();
        const snapshot = () => {
          const underlying = runtimeServices.fileSystem.instance;
          if (!underlying) return new Map();
          const prefix = resolvePhysicalPath(targetPath);
          const directory = underlying.isDirectorySync?.(prefix);
          const files = directory
            ? underlying.listFilesSync().filter(file => file.startsWith(prefix.replace(/\/+$/g, '') + '/'))
            : [prefix].filter(file => underlying.existsSync(file));
          return new Map(files.map(file => [file, underlying.getModifiedTime?.(file) || 0]));
        };
        let previous = snapshot();
        let currentRevision = (runtimeServices.fileSystem.instance)?.revision || 0;
        const timer = globalThis.setInterval(() => {
          const underlying = runtimeServices.fileSystem.instance;
          if (!underlying || (underlying.revision || 0) === currentRevision) return;
          currentRevision = underlying.revision || 0;
          const next = snapshot();
          const prefixLength = resolvePhysicalPath(targetPath).replace(/\/+$/g, '').length + 1;
          for (const [file, modifiedAt] of next) {
            const type = !previous.has(file) ? 'rename' : (previous.get(file) !== modifiedAt ? 'change' : null);
            if (type) watcher.emit('change', type, file.slice(prefixLength));
          }
          for (const file of previous.keys()) if (!next.has(file)) watcher.emit('change', 'rename', file.slice(prefixLength));
          previous = next;
        }, Math.max(50, Number(options.interval) || 100));
        watcher.close = function() { globalThis.clearInterval(timer); fs._watchers.delete(watcher); watcher.emit('close'); };
        watcher.ref = function() { return this; };
        watcher.unref = function() { return this; };
        if (typeof listener === 'function') watcher.on('change', listener);
        watcher.path = targetPath;
        watcher.listener = listener;
        fs._watchers.add(watcher);
        return watcher;
      };
      fs.unwatchFile = function(filePath, listener) {
        for (const watcher of [...fs._watchers]) {
          if (watcher.path === filePath && (!listener || watcher.listener === listener)) watcher.close();
        }
      };
      fs.watchFile = function(filePath, options, listener) {
        if (typeof options === 'function') { listener = options; options = {}; }
        let previous = fs.existsSync(filePath) ? fs.statSync(filePath) : null;
        const watcher = fs.watch(filePath, options, () => {
          const current = fs.existsSync(filePath) ? fs.statSync(filePath) : null;
          listener?.(current, previous);
          previous = current;
        });
        watcher.path = filePath;
        watcher.listener = listener;
        return watcher;
      };

      // Keep promisify's custom callback symbol functional.
      util.promisify.custom ||= Symbol.for('nodejs.util.promisify.custom');
      util.promisify = function(fn) {
        if (typeof fn !== 'function') throw new TypeError('The "original" argument must be a function.');
        if (fn[util.promisify.custom]) return fn[util.promisify.custom];
        return function(...args) {
          return new Promise((resolve, reject) => {
            fn.call(this, ...args, (error, ...values) => {
              if (error) reject(error);
              else resolve(values[0]);
            });
          });
        };
      };
    })();


    // Final stream, EventEmitter, Buffer and URL compatibility corrections.
    (function finalizeCoreSemantics() {
      const EventEmitter = polyfills.events;
      const BufferClass = polyfills.buffer.Buffer;
      const stream = polyfills.stream;

      BufferClass.compare = function(left, right) { return BufferClass.from(left).compare(right); };
      BufferClass.prototype.fill = function(value, start = 0, end = this.length, encoding) {
        if (typeof start === 'string') { encoding = start; start = 0; end = this.length; }
        else if (typeof end === 'string') { encoding = end; end = this.length; }
        const from = Math.max(0, Number(start) || 0);
        const to = Math.max(from, Math.min(this.length, Number(end)));
        if (typeof value === 'string' || ArrayBuffer.isView(value) || Array.isArray(value)) {
          const pattern = BufferClass.from(value, encoding);
          if (!pattern.length) throw new TypeError('The value argument is an empty string or Buffer.');
          for (let index = from; index < to; index++) this[index] = pattern[(index - from) % pattern.length];
        } else this.subarray(from, to).fill(Number(value) & 255);
        return this;
      };
      for (const [name, size, setter, getter] of [
        ['FloatLE',4,'setFloat32','getFloat32'],['FloatBE',4,'setFloat32','getFloat32'],
        ['DoubleLE',8,'setFloat64','getFloat64'],['DoubleBE',8,'setFloat64','getFloat64']
      ]) {
        const littleEndian = name.endsWith('LE');
        BufferClass.prototype['read' + name] = function(offset = 0) {
          if (offset < 0 || offset + size > this.length) throw new RangeError('Offset is outside the bounds of the Buffer.');
          return new DataView(this.buffer, this.byteOffset, this.byteLength)[getter](offset, littleEndian);
        };
        BufferClass.prototype['write' + name] = function(value, offset = 0) {
          if (offset < 0 || offset + size > this.length) throw new RangeError('Offset is outside the bounds of the Buffer.');
          new DataView(this.buffer, this.byteOffset, this.byteLength)[setter](offset, value, littleEndian);
          return offset + size;
        };
      }
      if (typeof BigInt === 'function') {
        for (const [name, littleEndian, signed] of [
          ['BigUInt64LE',true,false],['BigUInt64BE',false,false],
          ['BigInt64LE',true,true],['BigInt64BE',false,true]
        ]) {
          BufferClass.prototype['read' + name] = function(offset = 0) {
            if (offset < 0 || offset + 8 > this.length) throw new RangeError('Offset is outside the bounds of the Buffer.');
            const view = new DataView(this.buffer, this.byteOffset, this.byteLength);
            return view[(signed ? 'getBigInt64' : 'getBigUint64')](offset, littleEndian);
          };
          BufferClass.prototype['write' + name] = function(value, offset = 0) {
            if (offset < 0 || offset + 8 > this.length) throw new RangeError('Offset is outside the bounds of the Buffer.');
            const view = new DataView(this.buffer, this.byteOffset, this.byteLength);
            view[(signed ? 'setBigInt64' : 'setBigUint64')](offset, BigInt(value), littleEndian);
            return offset + 8;
          };
        }
      }
      for (const [name, width] of [['swap16',2],['swap32',4],['swap64',8]]) {
        BufferClass.prototype[name] = function() {
          if (this.length % width) throw new RangeError('Buffer size must be a multiple of ' + width);
          for (let offset = 0; offset < this.length; offset += width) {
            for (let left = 0, right = width - 1; left < right; left++, right--) {
              const value = this[offset + left];
              this[offset + left] = this[offset + right];
              this[offset + right] = value;
            }
          }
          return this;
        };
      }

      const readablePush = stream.Readable.prototype.push;
      stream.Readable.prototype.push = function(chunk) {
        const state = this._readableState;
        if (chunk === null && state?.decoder) {
          const remainder = state.decoder.decode();
          if (remainder) {
            state.buffer ||= [];
            state.buffer.push(remainder);
            state.length = (state.length || 0) + remainder.length;
          }
        }
        const result = readablePush.call(this, chunk);
        if (chunk !== null && this._readableState?.flowing !== true) {
          queueMicrotask(() => {
            if (!this.destroyed && this._readableState?.length) this.emit('readable');
          });
        }
        return result;
      };

      const url = polyfills.url;
      if (url) {
        url.resolve = function(from, to) {
          try { return new URL(to, from).href; }
          catch (_) { return String(to); }
        };
        url.format = function(value) {
          if (typeof value === 'string') return value;
          const protocol = value.protocol || '';
          let host = value.host || value.hostname || '';
          if (host && value.port && !String(host).endsWith(':' + value.port)) host += ':' + value.port;
          const auth = value.auth ? encodeURIComponent(value.auth).replace(/%3A/gi, ':') + '@' : '';
          const pathname = value.pathname || '';
          const search = value.search || (value.query && typeof value.query === 'object'
            ? '?' + new URLSearchParams(value.query).toString()
            : (typeof value.query === 'string' && value.query ? '?' + value.query : ''));
          const hash = value.hash || '';
          return protocol + (value.slashes || host ? '//' : '') + auth + host + pathname + search + hash;
        };
        url.domainToASCII = domain => polyfills.punycode.toASCII(domain);
        url.domainToUnicode = domain => polyfills.punycode.toUnicode(domain);
        url.pathToFileURL = filePath => new URL('file://' + encodeURI(polyfills.path.resolve(filePath)));
        url.fileURLToPath = fileURL => {
          const parsed = new URL(fileURL);
          if (parsed.protocol !== 'file:') throw new TypeError('The URL must be a file URL.');
          return decodeURIComponent(parsed.pathname);
        };
      }

      // Mark the emulated process version as a compatibility target, not a native Node binary.
      if (globalThis.process) {
        globalThis.process.browser = true;
        globalThis.process.release ||= { name: 'node' };
        globalThis.process.versions ||= {};
        globalThis.process.versions.node ||= '22.0.0';
        globalThis.process.version ||= 'v22.0.0';
      }
    })();


    // Native-fetch-backed Node HTTP client and final filesystem API corrections.
    (function addHttpClientAndFixFilesystem() {
      const fs = polyfills.fs;
      const path = polyfills.path;

      function resolvePhysicalPath(input) {
        const virtualPath = path.resolve(String(input ?? '.')).replace(/^\/+/, '');
        const root = String(typeof rootfolder !== 'undefined' ? rootfolder || '' :
          (globalThis.nodeEmulator?.rootfolder || '')).replace(/^\/+|\/+$/g, '');
        return root && virtualPath !== root && !virtualPath.startsWith(root + '/') ?
          root + '/' + virtualPath : virtualPath;
      }

      const http = polyfills.http;
      const https = polyfills.https;
      const BufferClass = polyfills.buffer.Buffer;
      const stream = polyfills.stream;

      // Read exact files from the workspace; never turn a directory into its index.html.
      fs.readFileSync = function(filePath, options) {
        const underlying = runtimeServices.fileSystem.instance;
        if (!underlying) throw new Error('The workspace filesystem is not initialized.');
        const physicalPath = resolvePhysicalPath(filePath);
        const raw = underlying.readFileSync(physicalPath, 'binary');
        if (raw == null) {
          const error = new Error("ENOENT: no such file or directory, open '" + filePath + "'");
          error.code = 'ENOENT';
          error.errno = -2;
          error.syscall = 'open';
          error.path = filePath;
          throw error;
        }
        const encoding = typeof options === 'string' ? options : options?.encoding;
        const bytes = BufferClass.from(raw);
        return encoding ? bytes.toString(encoding) : bytes;
      };
      // Keep callback invocation outside filesystem-operation try/catch blocks.
      // A callback exception belongs to the caller and must never be reinterpreted
      // as an I/O failure or cause the callback to run a second time.
      fs.readFile = function(filePath, options, callback) {
        if (typeof options === 'function') { callback = options; options = undefined; }
        if (typeof callback !== 'function') throw new TypeError('The "callback" argument must be of type function.');
        queueMicrotask(() => {
          let result;
          try { result = fs.readFileSync(filePath, options); }
          catch (error) { callback(error); return; }
          callback(null, result);
        });
      };
      fs.writeFile = function(filePath, data, options, callback) {
        if (typeof options === 'function') { callback = options; options = {}; }
        if (callback != null && typeof callback !== 'function') throw new TypeError('The "callback" argument must be of type function.');
        queueMicrotask(() => {
          try { fs.writeFileSync(filePath, data, options); }
          catch (error) { callback?.(error); return; }
          callback?.(null);
        });
      };
      fs.stat = function(filePath, options, callback) {
        if (typeof options === 'function') { callback = options; options = undefined; }
        if (typeof callback !== 'function') throw new TypeError('The "callback" argument must be of type function.');
        queueMicrotask(() => {
          let result;
          try { result = fs.statSync(filePath); }
          catch (error) { callback(error); return; }
          callback(null, result);
        });
      };
      fs.lstat = function(filePath, options, callback) {
        if (typeof options === 'function') { callback = options; options = undefined; }
        if (typeof callback !== 'function') throw new TypeError('The "callback" argument must be of type function.');
        queueMicrotask(() => {
          let result;
          try { result = fs.lstatSync(filePath); }
          catch (error) { callback(error); return; }
          callback(null, result);
        });
      };
      fs.readdir = function(dirPath, options, callback) {
        if (typeof options === 'function') { callback = options; options = undefined; }
        if (typeof callback !== 'function') throw new TypeError('The "callback" argument must be of type function.');
        queueMicrotask(() => {
          let entries;
          try { entries = fs.readdirSync(dirPath, options); }
          catch (error) { callback(error); return; }
          callback(null, entries);
        });
      };
      const originalOpen = fs.openSync;
      fs.openSync = function(filePath, flags = 'r') {
        const mode = String(flags);
        const exists = fs.existsSync(filePath);
        if (!exists && mode.includes('r') && !mode.includes('w') && !mode.includes('a')) {
          const error = new Error("ENOENT: no such file, open '" + filePath + "'");
          error.code = 'ENOENT';
          throw error;
        }
        return originalOpen(filePath, flags);
      };
      const originalWriteSync = fs.writeSync;
      fs.writeSync = function(fd, value, offset, length, position) {
        const descriptor = fs._descriptors?.get(fd);
        if (descriptor?.flags.includes('a')) {
          const currentSize = fs.existsSync(descriptor.path) ? BufferClass.from(fs.readFileSync(descriptor.path)).length : 0;
          if (typeof value === 'string') return originalWriteSync(fd, value, currentSize, length, currentSize);
          return originalWriteSync(fd, value, offset, length, currentSize);
        }
        return originalWriteSync(fd, value, offset, length, position);
      };
      fs.truncateSync = function(filePath, length = 0) {
        const bytes = BufferClass.from(fs.readFileSync(filePath)).subarray(0, Math.max(0, length));
        fs.writeFileSync(filePath, bytes);
      };
      fs.ftruncateSync = function(fd, length = 0) {
        const descriptor = fs._descriptors?.get(fd);
        if (!descriptor) { const error = new Error('EBADF: bad file descriptor, ftruncate'); error.code = 'EBADF'; throw error; }
        fs.truncateSync(descriptor.path, length);
      };
      fs.truncate = function(filePath, length, callback) {
        if (typeof length === 'function') { callback = length; length = 0; }
        queueMicrotask(() => { try { fs.truncateSync(filePath, length); callback?.(null); } catch (error) { callback?.(error); } });
      };
      fs.ftruncate = function(fd, length, callback) {
        if (typeof length === 'function') { callback = length; length = 0; }
        queueMicrotask(() => { try { fs.ftruncateSync(fd, length); callback?.(null); } catch (error) { callback?.(error); } });
      };
      fs.promises.truncate = async (filePath, length) => fs.truncateSync(filePath, length);
      fs.promises.stat = async filePath => fs.statSync(filePath);
      fs.promises.lstat = async filePath => fs.lstatSync(filePath);
      fs.promises.readdir = async (dirPath, options) => fs.readdirSync(dirPath, options);
      fs.promises.readFile = async (filePath, options) => fs.readFileSync(filePath, options);
      fs.promises.writeFile = async (filePath, data, options) => fs.writeFileSync(filePath, data, options);


      // Correct stat/readdir behavior for directories and provide bounded read streams.
      const underlyingFS = () => {
        const instance = runtimeServices.fileSystem.instance;
        if (!instance) throw new Error('The workspace filesystem is not initialized.');
        return instance;
      };
      const createFSError = (code, syscall, input) => {
        const error = new Error(code + ': ' + syscall + ", '" + input + "'");
        error.code = code;
        error.syscall = syscall;
        error.path = input;
        error.errno = code === 'ENOENT' ? -2 : -1;
        return error;
      };
      fs.existsSync = function(filePath) {
        const underlying = underlyingFS();
        const physical = resolvePhysicalPath(filePath);
        return !!(underlying.existsSync(physical) || underlying.isDirectorySync?.(physical));
      };
      fs.statSync = function(filePath) {
        const underlying = underlyingFS();
        const physical = resolvePhysicalPath(filePath);
        const isDirectory = !!underlying.isDirectorySync?.(physical);
        const data = isDirectory ? null : underlying.readFileSync(physical, 'binary');
        if (!isDirectory && data == null) throw createFSError('ENOENT', 'stat', filePath);
        const size = data == null ? 0 : (data.byteLength ?? data.length ?? 0);
        const modifiedAt = underlying.getModifiedTime?.(physical) || Date.now();
        const mtime = new Date(modifiedAt);
        const stats = {
          dev: 0, ino: 0, mode: isDirectory ? 16877 : 33188, nlink: 1,
          uid: 0, gid: 0, rdev: 0, size, blksize: 4096, blocks: Math.ceil(size / 512),
          atime: mtime, mtime, ctime: mtime, birthtime: mtime,
          atimeMs: mtime.getTime(), mtimeMs: mtime.getTime(),
          ctimeMs: mtime.getTime(), birthtimeMs: mtime.getTime(),
          isFile: () => !isDirectory,
          isDirectory: () => isDirectory,
          isBlockDevice: () => false,
          isCharacterDevice: () => false,
          isSymbolicLink: () => false,
          isFIFO: () => false,
          isSocket: () => false
        };
        return stats;
      };
      fs.lstatSync = fs.statSync;
      fs.readdirSync = function(dirPath = '.', options = {}) {
        if (typeof options === 'string') options = { encoding: options };
        const underlying = underlyingFS();
        const physical = resolvePhysicalPath(dirPath);
        const entries = underlying.readdirSync?.(physical);
        if (!entries) {
          const error = createFSError(
            underlying.existsSync(physical) ? 'ENOTDIR' : 'ENOENT',
            'scandir',
            dirPath
          );
          throw error;
        }
        const names = entries.slice().sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
        if (!options.withFileTypes) return names;
        return names.map(name => {
          const childPath = polyfills.path.join(String(dirPath), name);
          const childDirectory = !!underlying.isDirectorySync?.(resolvePhysicalPath(childPath));
          return {
            name,
            parentPath: String(dirPath),
            path: String(dirPath),
            isFile: () => !childDirectory,
            isDirectory: () => childDirectory,
            isBlockDevice: () => false,
            isCharacterDevice: () => false,
            isSymbolicLink: () => false,
            isFIFO: () => false,
            isSocket: () => false
          };
        });
      };
      fs.createReadStream = function(filePath, options = {}) {
        const output = new stream.Readable({
          highWaterMark: options.highWaterMark || 65536,
          objectMode: false
        });
        output.path = filePath;
        output.bytesRead = 0;
        output.bytesWritten = 0;
        output.closed = false;
        output.fd = options.fd ?? null;
        let bytes = null;
        let offset = Math.max(0, Number(options.start) || 0);
        let end = options.end == null ? Infinity : Math.max(offset, Number(options.end));
        let opened = false;
        let closed = false;
        const autoClose = options.autoClose !== false;
        const closeStream = callback => {
          if (closed) { callback?.(); return; }
          closed = true;
          if (autoClose && output.fd != null && options.fd == null) {
            try { fs.closeSync(output.fd); } catch (error) { callback?.(error); }
          }
          output.closed = true;
          output.emit('close');
          callback?.();
        };
        output.close = callback => {
          if (!output.destroyed && !output.readableEnded) output.destroy();
          closeStream(callback);
          return output;
        };
        output.once('end', () => {
          if (autoClose) queueMicrotask(() => closeStream());
        });
        output.once('close', () => {
          if (autoClose && output.fd != null && options.fd == null && !closed) closeStream();
        });
        output._read = function(size) {
          if (output.destroyed || closed) return;
          try {
            if (bytes === null) {
              const underlying = underlyingFS();
              const physical = resolvePhysicalPath(filePath);
              if (!underlying.existsSync(physical) || underlying.isDirectorySync?.(physical)) {
                throw createFSError('ENOENT', 'open', filePath);
              }
              if (output.fd == null) output.fd = fs.openSync(filePath, options.flags || 'r');
              bytes = BufferClass.from(fs.readFileSync(filePath));
              if (end === Infinity) end = bytes.length - 1;
              else end = Math.min(end, bytes.length - 1);
              if (!opened) {
                opened = true;
                output.emit('open', output.fd);
                output.emit('ready');
              }
            }
            if (offset > end) {
              output.push(null);
              return;
            }
            const chunkEnd = Math.min(end + 1, offset + Math.max(1, Number(size) || output._readableState.highWaterMark || 65536));
            let chunk = bytes.subarray(offset, chunkEnd);
            offset = chunkEnd;
            output.bytesRead += chunk.length;
            if (options.encoding) chunk = chunk.toString(options.encoding);
            output.push(chunk);
          } catch (error) {
            output.destroy(error);
          }
        };
        return output;
      };
      if (typeof fs.createWriteStream === 'function') {
        const originalCreateWriteStream = fs.createWriteStream;
        fs.createWriteStream = function(filePath, options = {}) {
          const output = originalCreateWriteStream(filePath, options);
          output.path = filePath;
          output.bytesWritten ||= 0;
          output.closed = false;
          output.once('finish', () => {
            if (options.autoClose === false) return;
            queueMicrotask(() => {
              output.closed = true;
              output.emit('close');
            });
          });
          return output;
        };
      }

      function createClientRequest(urlValue, requestOptions = {}, callback) {
        const options = { ...requestOptions };
        const baseURL = globalThis.__hostURL || globalThis.__hostOrigin || 'http://127.0.0.1/';
        let requestURL;
        if (urlValue instanceof URL) requestURL = new URL(urlValue.href);
        else if (typeof urlValue === 'string') requestURL = new URL(urlValue, baseURL);
        else {
          const protocol = options.protocol || (options.port === 443 ? 'https:' : 'http:');
          const hostname = options.hostname || options.host || '127.0.0.1';
          const authority = hostname + (options.port ? ':' + options.port : '');
          requestURL = new URL((options.path || '/') + (options.search || ''), protocol + '//' + authority);
        }
        if (options.path && urlValue instanceof URL) requestURL = new URL(options.path, requestURL);
        if (options.pathname || options.search) {
          requestURL.pathname = options.pathname || requestURL.pathname;
          if (options.search !== undefined) requestURL.search = options.search;
        }
        const method = String(options.method || 'GET').toUpperCase();
        const headers = new Headers(options.headers || {});
        if (options.auth && !headers.has('authorization')) {
          const encoded = btoa(String(options.auth));
          headers.set('authorization', 'Basic ' + encoded);
        }

        class ClientRequest extends stream.Writable {
          constructor() {
            super({ highWaterMark: options.highWaterMark });
            this.method = method;
            this.path = requestURL.pathname + requestURL.search;
            this.protocol = requestURL.protocol;
            this.host = requestURL.host;
            this._requestHeaders = headers;
            this.headersSent = false;
            this.agent = options.agent || http.globalAgent;
            this.reusedSocket = false;
            this._requestChunks = [];
            this._abortController = new AbortController();
            this._sent = false;
            this.res = null;
            if (typeof callback === 'function') this.once('response', callback);
          }
          setHeader(name, value) { this._requestHeaders.set(name, Array.isArray(value) ? value.join(', ') : String(value)); return this; }
          getHeader(name) { return this._requestHeaders.get(name); }
          getHeaders() { return Object.fromEntries(this._requestHeaders.entries()); }
          getHeaderNames() { return Array.from(this._requestHeaders.keys()); }
          hasHeader(name) { return this._requestHeaders.has(name); }
          removeHeader(name) { this._requestHeaders.delete(name); }
          flushHeaders() { this.headersSent = true; return this; }
          setNoDelay() { return this; }
          setSocketKeepAlive() { return this; }
          setTimeout(milliseconds, callback) {
            if (callback) this.once('timeout', callback);
            if (this._timeout) globalThis.clearTimeout(this._timeout);
            if (milliseconds > 0) this._timeout = globalThis.setTimeout(() => this.emit('timeout'), milliseconds);
            return this;
          }
          abort() { this.destroy(new Error('The request was aborted.')); }
          destroy(error) {
            this._abortController.abort(error);
            return super.destroy(error);
          }
          _write(chunk, encoding, callback) {
            this._requestChunks.push(BufferClass.from(chunk));
            callback();
          }
          _final(callback) {
            if (this._sent) { callback(); return; }
            this._sent = true;
            const body = this._requestChunks.length ? BufferClass.concat(this._requestChunks) : undefined;
            const init = {
              method,
              headers: this._requestHeaders,
              body: method === 'GET' || method === 'HEAD' ? undefined : body,
              signal: this._abortController.signal,
              credentials: options.credentials || 'same-origin',
              redirect: options.redirect || 'follow'
            };
            let requestPromise;
            try { requestPromise = globalThis.fetch(requestURL.href, init); }
            catch (error) { callback(error); return; }
            this.headersSent = true;
            callback();
            Promise.resolve(requestPromise).then(response => {
              const incoming = new http.IncomingMessage(requestURL.pathname + requestURL.search, method,
                Object.fromEntries(response.headers.entries()), null, true);
              incoming.statusCode = response.status;
              incoming.statusMessage = response.statusText;
              incoming.headers = Object.fromEntries(response.headers.entries());
              incoming.rawHeaders = [];
              for (const [name, value] of response.headers.entries()) incoming.rawHeaders.push(name, value);
              incoming.httpVersion = '1.1';
              incoming.httpVersionMajor = 1;
              incoming.httpVersionMinor = 1;
              incoming.complete = false;
              incoming.url = requestURL.pathname + requestURL.search;
              incoming.method = method;
              incoming.headersSent = false;
              incoming.connection = this.socket || new polyfills.events();
              incoming.socket = incoming.connection;
              this.res = incoming;
              this.emit('response', incoming);
              if (!response.body) {
                incoming.complete = true;
                incoming.push(null);
                return;
              }
              const bodyStream = stream.Readable.fromWeb(response.body);
              bodyStream.on('data', chunk => incoming.push(chunk));
              bodyStream.once('end', () => { incoming.complete = true; incoming.push(null); });
              bodyStream.once('error', error => incoming.destroy(error));
            }).catch(error => {
              if (!this.destroyed) this.emit('error', error);
            });
          }
        }
        return new ClientRequest();
      }

      if (http) {
        http.Agent ||= class Agent {
          constructor(options = {}) { this.options = options; this.maxSockets = options.maxSockets || Infinity; }
          destroy() {}
          getName(options) { return (options.host || options.hostname || 'localhost') + ':' + (options.port || 80); }
        };
        http.globalAgent ||= new http.Agent();
        http.request = function(urlValue, options, callback) {
          if (typeof urlValue === 'function') { callback = urlValue; urlValue = undefined; options = {}; }
          else if (typeof options === 'function') { callback = options; options = {}; }
          if (urlValue && typeof urlValue === 'object' && !(urlValue instanceof URL)) {
            callback = typeof options === 'function' ? options : callback;
            options = { ...urlValue, ...(options || {}) };
            urlValue = undefined;
          }
          return createClientRequest(urlValue, options || {}, callback);
        };
        http.get = function(urlValue, options, callback) {
          const request = http.request(urlValue, options, callback);
          request.end();
          return request;
        };
      }
      if (https && http) {
        https.Agent = http.Agent;
        https.globalAgent = http.globalAgent;
        https.request = http.request;
        https.get = http.get;
      }
    })();


    // Finalize built-in module contracts and mark unsupported host capabilities explicitly.
    (function finalizeBuiltinModules() {
      const EventEmitter = polyfills.events;
      const Readable = polyfills.stream.Readable;
      const Writable = polyfills.stream.Writable;

      // module.createRequire must use the same resolver and cache as ordinary require().
      polyfills.module ||= {};
      polyfills.module.createRequire = filename => createRequireSync(polyfills.path.resolve(filename));
      polyfills.module.isBuiltin = specifier => !!getBuiltinPolyfill(String(specifier).replace(/^node:/, ''));
      polyfills.module.builtinModules = Object.keys(polyfills);
      polyfills.module.syncBuiltinESMExports ||= function() {};
      polyfills.module.Module ||= class Module {
        constructor(id = '') {
          this.id = id;
          this.filename = id;
          this.exports = {};
          this.loaded = false;
          this.children = [];
          this.parent = null;
          this.paths = [];
        }
        require(specifier) { return createRequireSync(this.filename)(specifier); }
      };

      // readline promises interfaces need a real async iterator over line events.
      if (polyfills.readline?.Interface) {
        polyfills.readline.Interface.prototype[Symbol.asyncIterator] = function() {
          const input = this;
          const queue = [];
          const waiters = [];
          let closed = input.closed;
          input.on('line', line => {
            if (waiters.length) waiters.shift()({ value: line, done: false });
            else queue.push(line);
          });
          input.once('close', () => {
            closed = true;
            while (waiters.length) waiters.shift()({ value: undefined, done: true });
          });
          return {
            next() {
              if (queue.length) return Promise.resolve({ value: queue.shift(), done: false });
              if (closed) return Promise.resolve({ value: undefined, done: true });
              return new Promise(resolve => waiters.push(resolve));
            },
            return() {
              input.close();
              return Promise.resolve({ value: undefined, done: true });
            },
            [Symbol.asyncIterator]() { return this; }
          };
        };
      }


      // child_process supports the runtime's virtual terminal, not host OS processes.
      function unsupportedProcessOperation(operation) {
        const error = new Error(operation + ' cannot launch operating-system processes from the browser runtime.');
        error.code = 'ERR_CHILD_PROCESS_UNAVAILABLE';
        return error;
      }
      const childProcess = {
        exec(command, options, callback) {
          if (typeof options === 'function') { callback = options; options = {}; }
          const runner = globalThis.terminalCommand;
          if (typeof runner !== 'function') {
            const error = unsupportedProcessOperation('child_process.exec()');
            if (callback) { queueMicrotask(() => callback(error, '', error.message)); return null; }
            throw error;
          }
          const child = new EventEmitter();
          child.pid = undefined;
          child.stdout = new Readable();
          child.stderr = new Readable();
          child.stdin = null;
          child.kill = () => false;
          child.ref = () => child;
          child.unref = () => child;
          Promise.resolve().then(() => runner(String(command))).then(
            result => {
              const stdout = result == null ? '' : (typeof result === 'string' ? result : JSON.stringify(result));
              if (stdout) child.stdout.push(Buffer.from(stdout));
              child.stdout.push(null);
              child.stderr.push(null);
              child.exitCode = 0;
              child.emit('exit', 0, null);
              child.emit('close', 0, null);
              callback?.(null, stdout, '');
            },
            error => {
              const stderr = String(error?.message || error);
              child.stderr.push(Buffer.from(stderr));
              child.stderr.push(null);
              child.stdout.push(null);
              child.exitCode = 1;
              if (callback) {
                callback(error, '', stderr);
              } else {
                child.emit('error', error);
              }
              child.emit('exit', 1, null);
              child.emit('close', 1, null);
            }
          );
          return child;
        },
        execFile(file, args, options, callback) {
          if (!Array.isArray(args)) { callback = options || callback; options = args || {}; args = []; }
          if (typeof options === 'function') { callback = options; options = {}; }
          const quote = value => '"' + String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
          return childProcess.exec([file, ...args].map(quote).join(' '), options, callback);
        },
        spawn(command, args, options = {}) {
          if (!Array.isArray(args)) { options = args || {}; args = []; }
          const child = new EventEmitter();
          child.pid = undefined;
          child.killed = false;
          child.exitCode = null;
          child.signalCode = null;
          child.stdin = options.stdio === 'ignore' ? null : new Writable();
          child.stdout = options.stdio === 'ignore' ? null : new Readable();
          child.stderr = options.stdio === 'ignore' ? null : new Readable();
          child.kill = () => { child.killed = true; child.emit('close', null, 'SIGTERM'); return true; };
          child.ref = () => child;
          child.unref = () => child;
          queueMicrotask(() => child.emit('spawn'));
          Promise.resolve().then(() => {
            if (child.killed) return;
            if (typeof globalThis.terminalCommand !== 'function') throw unsupportedProcessOperation('child_process.spawn()');
            return globalThis.terminalCommand([command, ...args].map(String).join(' '));
          }).then(
            result => {
              if (child.killed) return;
              if (child.stdout && result != null) child.stdout.push(Buffer.from(typeof result === 'string' ? result : JSON.stringify(result)));
              child.stdout?.push(null);
              child.stderr?.push(null);
              child.exitCode = 0;
              child.emit('exit', 0, null);
              child.emit('close', 0, null);
            },
            error => {
              if (child.stderr) child.stderr.push(Buffer.from(String(error?.message || error)));
              child.stderr?.push(null);
              child.stdout?.push(null);
              child.exitCode = 1;
              child.emit('error', error);
              child.emit('exit', 1, null);
              child.emit('close', 1, null);
            }
          );
          return child;
        },
        fork() { throw unsupportedProcessOperation('child_process.fork()'); },
        execSync(command) {
          if (typeof globalThis.terminalCommand !== 'function') throw unsupportedProcessOperation('child_process.execSync()');
          throw new Error('child_process.execSync() is unavailable because the virtual terminal is asynchronous.');
        },
        spawnSync() {
          throw new Error('child_process.spawnSync() is unavailable because the virtual terminal is asynchronous.');
        },
        constants: { SIGTERM: 15, SIGKILL: 9, SIGINT: 2 }
      };
      polyfills.child_process = childProcess;

      // Reuse the runtime Buffer explicitly; workers do not necessarily expose window.Buffer globally.
      const RuntimeBuffer = polyfills.buffer.Buffer;
      const originalSpawn = childProcess.spawn;
      childProcess.exec = function(command, options, callback) {
        if (typeof options === 'function') { callback = options; options = {}; }
        const runner = globalThis.terminalCommand;
        if (typeof runner !== 'function') {
          const error = unsupportedProcessOperation('child_process.exec()');
          if (callback) { queueMicrotask(() => callback(error, '', error.message)); return null; }
          throw error;
        }
        const child = new EventEmitter();
        child.pid = undefined;
        child.stdout = new Readable();
        child.stderr = new Readable();
        child.stdin = null;
        child.kill = () => false;
        child.ref = () => child;
        child.unref = () => child;
        Promise.resolve().then(() => runner(String(command))).then(result => {
          const stdout = result == null ? '' : (typeof result === 'string' ? result : String(result));
          child.stdout.push(RuntimeBuffer.from(stdout));
          child.stdout.push(null);
          child.stderr.push(null);
          child.exitCode = 0;
          child.signalCode = null;
          child.emit('exit', 0, null);
          child.emit('close', 0, null);
          callback?.(null, stdout, '');
        }, error => {
          const stderr = String(error?.message || error);
          child.stderr.push(RuntimeBuffer.from(stderr));
          child.stderr.push(null);
          child.stdout.push(null);
          child.exitCode = 1;
          child.signalCode = null;
          if (callback) callback(error, '', stderr);
          else child.emit('error', error);
          child.emit('exit', 1, null);
          child.emit('close', 1, null);
        });
        return child;
      };
      childProcess.spawn = function(command, args, options = {}) {
        if (!Array.isArray(args)) { options = args || {}; args = []; }
        const runner = globalThis.terminalCommand;
        const child = new EventEmitter();
        child.pid = undefined;
        child.killed = false;
        child.exitCode = null;
        child.signalCode = null;
        child.stdin = options.stdio === 'ignore' ? null : new Writable();
        child.stdout = options.stdio === 'ignore' ? null : new Readable();
        child.stderr = options.stdio === 'ignore' ? null : new Readable();
        child.kill = signal => {
          if (child.killed || child.exitCode !== null) return false;
          child.killed = true;
          child.signalCode = signal || 'SIGTERM';
          child.exitCode = null;
          child.stdout?.push(null);
          child.stderr?.push(null);
          child.emit('exit', null, child.signalCode);
          child.emit('close', null, child.signalCode);
          return true;
        };
        child.ref = () => child;
        child.unref = () => child;
        queueMicrotask(() => child.emit('spawn'));
        if (typeof runner !== 'function') {
          queueMicrotask(() => {
            const error = unsupportedProcessOperation('child_process.spawn()');
            child.exitCode = 1;
            child.stderr?.push(RuntimeBuffer.from(error.message));
            child.stderr?.push(null);
            child.stdout?.push(null);
            if (child.listenerCount?.('error')) child.emit('error', error);
            child.emit('exit', 1, null);
            child.emit('close', 1, null);
          });
          return child;
        }
        Promise.resolve().then(() => runner([command, ...args].map(String).join(' '))).then(result => {
          if (child.killed) return;
          const stdout = result == null ? '' : (typeof result === 'string' ? result : String(result));
          child.stdout?.push(RuntimeBuffer.from(stdout));
          child.stdout?.push(null);
          child.stderr?.push(null);
          child.exitCode = 0;
          child.emit('exit', 0, null);
          child.emit('close', 0, null);
        }, error => {
          if (child.killed) return;
          const stderr = String(error?.message || error);
          child.stderr?.push(RuntimeBuffer.from(stderr));
          child.stderr?.push(null);
          child.stdout?.push(null);
          child.exitCode = 1;
          if (child.listenerCount?.('error')) child.emit('error', error);
          child.emit('exit', 1, null);
          child.emit('close', 1, null);
        });
        return child;
      };
      childProcess.execFile = function(file, args, options, callback) {
        if (!Array.isArray(args)) { callback = options || callback; options = args || {}; args = []; }
        if (typeof options === 'function') { callback = options; options = {}; }
        const quote = value => '"' + String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
        return childProcess.exec([file, ...args].map(quote).join(' '), options, callback);
      };
      childProcess.fork = function() { throw unsupportedProcessOperation('child_process.fork()'); };
      childProcess.execSync = function() {
        throw new Error('child_process.execSync() is unavailable because the virtual terminal is asynchronous.');
      };
      childProcess.spawnSync = function() {
        throw new Error('child_process.spawnSync() is unavailable because the virtual terminal is asynchronous.');
      };
      childProcess.constants = { SIGTERM: 15, SIGKILL: 9, SIGINT: 2 };



      // The browser cannot launch operating-system processes. Keep Node's method
      // surface, but reject operations rather than fabricating successful processes.
      const finalChildProcess = polyfills.child_process;
      const ChildEventEmitter = polyfills.events;
      const ChildReadable = polyfills.stream.Readable;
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

      // Built-ins which cannot be meaningfully emulated are still resolvable and
      // fail with an intentional capability error instead of MODULE_NOT_FOUND.
      function unsupportedBuiltin(name) {
        const error = new Error("The Node.js '" + name + "' module is not available in the browser runtime.");
        error.code = 'ERR_UNSUPPORTED_BUILTIN';
        error.module = name;
        return error;
      }
      polyfills.async_hooks = {
        createHook() { throw unsupportedBuiltin('async_hooks'); },
        executionAsyncId() { return currentAsyncResource?.asyncId() || 0; },
        triggerAsyncId() { return currentAsyncResource?.triggerAsyncId() || 0; },
        executionAsyncResource() { return currentAsyncResource || globalThis; },
        AsyncResource,
        AsyncLocalStorage: class AsyncLocalStorage {
          constructor() { throw unsupportedBuiltin('async_hooks.AsyncLocalStorage'); }
        }
      };
      // Node's deprecated Domain API, backed by the shared callback context above.
      class Domain extends EventEmitter {
        constructor() {
          super();
          this.domain = null;
          this._isDomain = true;
          this.members = [];
        }

        add(emitter) {
          if (!(emitter instanceof EventEmitter)) {
            throw new TypeError('The "emitter" argument must be an instance of EventEmitter.');
          }
          if (emitter === this) throw new TypeError('A domain cannot be added to itself.');
          if (emitter.domain && emitter.domain !== this) emitter.domain.remove(emitter);
          emitter.domain = this;
          if (!this.members.includes(emitter)) this.members.push(emitter);
        }

        remove(emitter) {
          const memberIndex = this.members.indexOf(emitter);
          if (memberIndex !== -1) this.members.splice(memberIndex, 1);
          if (emitter?.domain === this) emitter.domain = null;
        }

        bind(callback) {
          if (typeof callback !== 'function') throw new TypeError('The "callback" argument must be of type function.');
          const domain = this;
          const boundCallback = function(...args) {
            return invokeDomainCallback(domain, callback, this, args, null, callback, true);
          };
          Object.defineProperty(boundCallback, 'domain', { value: this, configurable: true });
          Object.defineProperty(boundCallback, 'listener', { value: callback, configurable: true });
          return boundCallback;
        }

        intercept(callback) {
          if (typeof callback !== 'function') throw new TypeError('The "callback" argument must be of type function.');
          const domain = this;
          const interceptedCallback = function(...args) {
            if (args[0] instanceof Error) {
              return domain._handleError(args[0], null, callback, false);
            }
            return invokeDomainCallback(domain, callback, this, args.slice(1), null, callback, true);
          };
          Object.defineProperty(interceptedCallback, 'domain', { value: this, configurable: true });
          Object.defineProperty(interceptedCallback, 'listener', { value: callback, configurable: true });
          return interceptedCallback;
        }

        enter() {
          domainStack.push({ domain: this, previousDomain: activeDomain });
          setActiveDomain(this);
        }

        exit() {
          let frameIndex = -1;
          for (let index = domainStack.length - 1; index >= 0; index--) {
            if (domainStack[index].domain === this) {
              frameIndex = index;
              break;
            }
          }
          if (frameIndex === -1) {
            if (activeDomain === this) setActiveDomain(undefined);
            return;
          }
          const previousDomain = frameIndex > 0 ? domainStack[frameIndex - 1].domain : undefined;
          domainStack.length = frameIndex;
          setActiveDomain(previousDomain);
        }

        run(callback, ...args) {
          if (typeof callback !== 'function') throw new TypeError('The "fn" argument must be of type function.');
          return runInDomainScope(this, callback, this, args);
        }

        _handleError(error, emitter = null, bound = null, thrown = false) {
          if (error instanceof Error) {
            if (error.domain === undefined) error.domain = this;
            if (emitter && error.domainEmitter === undefined) error.domainEmitter = emitter;
            if (bound && error.domainBound === undefined) error.domainBound = bound;
            if (error.domainThrown === undefined) error.domainThrown = !!thrown;
          }

          if (this.listenerCount('error') === 0) throw error;

          runInDomainScope(this, () => this.emit('error', error), this);
        }
      }

      const domainModule = {
        create() { return new Domain(); },
        Domain
      };
      setActiveDomain(activeDomain);
      Object.defineProperty(domainModule, 'active', {
        enumerable: true,
        get() { return activeDomain; }
      });
      polyfills.domain = domainModule;

      // Capture domains for browser event-loop callbacks and Promise handlers.
      // Promise callbacks run in their registration domain, but thrown errors stay
      // Promise rejections, matching Node's domain/Promise contract.
      (function installDomainAsyncContext() {
        const callbackPatch = Symbol.for('watermelonkatanadevs.domain.callbackPatch');
        const callbackApis = ['setTimeout', 'setInterval', 'setImmediate', 'requestAnimationFrame', 'requestIdleCallback', 'queueMicrotask'];

        for (const apiName of callbackApis) {
          const original = globalThis[apiName];
          if (typeof original !== 'function' || original[callbackPatch]) continue;

          const wrapped = function(callback, ...args) {
            const domain = activeDomain;
            if (!domain || typeof callback !== 'function') {
              return Reflect.apply(original, globalThis, [callback, ...args]);
            }
            const boundCallback = function(...callbackArgs) {
              return invokeDomainCallback(domain, callback, this, callbackArgs);
            };
            return Reflect.apply(original, globalThis, [boundCallback, ...args]);
          };
          Object.defineProperty(wrapped, callbackPatch, { value: true });
          Object.defineProperty(wrapped, 'name', { value: original.name, configurable: true });
          globalThis[apiName] = wrapped;
        }

        const promiseConstructorPatch = Symbol.for('watermelonkatanadevs.domain.promiseConstructorPatch');
        const nativePromise = globalThis.Promise;
        if (!nativePromise[promiseConstructorPatch]) {
          const domainAwarePromise = new Proxy(nativePromise, {
            construct(target, args, newTarget) {
              const promise = Reflect.construct(target, args, newTarget);
              if (activeDomain && promise.domain === undefined) {
                Object.defineProperty(promise, 'domain', {
                  value: activeDomain,
                  writable: true,
                  configurable: true
                });
              }
              return promise;
            }
          });
          Object.defineProperty(domainAwarePromise, promiseConstructorPatch, { value: true });
          Object.defineProperty(nativePromise.prototype, 'constructor', {
            value: domainAwarePromise,
            writable: true,
            configurable: true
          });
          globalThis.Promise = domainAwarePromise;
        }

        const promisePatch = Symbol.for('watermelonkatanadevs.domain.promiseThenPatch');
        const originalThen = Promise.prototype.then;
        if (!originalThen[promisePatch]) {
          const domainAwareThen = function(onFulfilled, onRejected) {
            const domain = activeDomain;
            if (!domain) return Reflect.apply(originalThen, this, [onFulfilled, onRejected]);

            const bindContext = callback => {
              if (typeof callback !== 'function') return callback;
              return (function(callbackDomain, boundCallback) {
                'use strict';
                return function(...args) {
                  return runInDomainScope(callbackDomain, boundCallback, this, args);
                };
              })(domain, callback);
            };
            return Reflect.apply(originalThen, this, [
              bindContext(onFulfilled),
              bindContext(onRejected)
            ]);
          };
          Object.defineProperty(domainAwareThen, promisePatch, { value: true });
          Promise.prototype.then = domainAwareThen;
        }

        if (polyfills.timers && typeof globalThis.setInterval === 'function') {
          polyfills.timers.setInterval = globalThis.setInterval;
        }
      })();

      polyfills.inspector = {
        url: () => undefined,
        open() { throw unsupportedBuiltin('inspector.open'); },
        close() {},
        waitForDebugger() { throw unsupportedBuiltin('inspector.waitForDebugger'); },
        Session: class Session {
          connect() { throw unsupportedBuiltin('inspector.Session'); }
          disconnect() {}
          post(method, params, callback) {
            const error = unsupportedBuiltin('inspector.Session.post');
            if (callback) queueMicrotask(() => callback(error));
            else throw error;
          }
        }
      };
      polyfills.cluster = {
        isMaster: true,
        isPrimary: true,
        isWorker: false,
        worker: undefined,
        workers: Object.create(null),
        setupPrimary() { throw unsupportedBuiltin('cluster.setupPrimary'); },
        setupMaster() { throw unsupportedBuiltin('cluster.setupMaster'); },
        fork() { throw unsupportedBuiltin('cluster.fork'); },
        disconnect(callback) { callback?.(); }
      };
      polyfills.repl = {
        start() { throw unsupportedBuiltin('repl.start'); }
      };

      // Worker threads do not exist here. Expose safe main-thread metadata and reject creation.
      polyfills.worker_threads = {
        isMainThread: true,
        isInternalThread: false,
        threadId: 0,
        parentPort: null,
        workerData: undefined,
        SHARE_ENV: Object.freeze({}),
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

      // DNS and datagram sockets cannot be exposed as native browser capabilities.
      const dnsError = hostname => {
        const error = new Error('DNS lookup is not exposed by the browser runtime: ' + hostname);
        error.code = 'ERR_DNS_UNAVAILABLE';
        error.hostname = hostname;
        return error;
      };
      polyfills.dns = {
        lookup(hostname, options, callback) {
          if (typeof options === 'function') callback = options;
          queueMicrotask(() => callback?.(dnsError(hostname)));
        },
        resolve(hostname, recordType, callback) {
          if (typeof recordType === 'function') callback = recordType;
          queueMicrotask(() => callback?.(dnsError(hostname)));
        },
        resolve4(hostname, callback) { queueMicrotask(() => callback?.(dnsError(hostname))); },
        resolve6(hostname, callback) { queueMicrotask(() => callback?.(dnsError(hostname))); },
        reverse(address, callback) { queueMicrotask(() => callback?.(dnsError(address))); },
        promises: {
          lookup: async hostname => { throw dnsError(hostname); },
          resolve: async hostname => { throw dnsError(hostname); },
          resolve4: async hostname => { throw dnsError(hostname); },
          resolve6: async hostname => { throw dnsError(hostname); },
          reverse: async address => { throw dnsError(address); }
        }
      };
      polyfills.dgram = {
        createSocket() {
          const error = new Error('UDP datagram sockets are unavailable in the browser runtime.');
          error.code = 'ERR_DGRAM_UNAVAILABLE';
          throw error;
        }
      };
    })();


    // Additional built-in compatibility aliases.
    (function addModernBuiltinAliases() {
      const events = polyfills.events;
      const EventEmitter = events;
      events.once ||= function(emitter, eventName, options = {}) {
        return new Promise((resolve, reject) => {
          const cleanup = () => {
            emitter.removeListener(eventName, onEvent);
            emitter.removeListener('error', onError);
            options.signal?.removeEventListener('abort', onAbort);
          };
          const onEvent = (...args) => { cleanup(); resolve(args); };
          const onError = error => { cleanup(); reject(error); };
          const onAbort = () => {
            cleanup();
            const error = options.signal.reason || new DOMException('The operation was aborted.', 'AbortError');
            reject(error);
          };
          emitter.once(eventName, onEvent);
          if (eventName !== 'error') emitter.once('error', onError);
          if (options.signal) {
            if (options.signal.aborted) onAbort();
            else options.signal.addEventListener('abort', onAbort, { once: true });
          }
        });
      };
      events.on ||= function(emitter, eventName, options = {}) {
        return {
          async *[Symbol.asyncIterator]() {
            const queue = [];
            const waiters = [];
            let finished = false;
            const onEvent = (...args) => {
              if (waiters.length) waiters.shift()({ value: args, done: false });
              else queue.push(args);
            };
            const onError = error => {
              finished = true;
              while (waiters.length) waiters.shift()({ error, done: true });
            };
            const cleanup = () => {
              emitter.removeListener(eventName, onEvent);
              emitter.removeListener('error', onError);
              options.signal?.removeEventListener('abort', onAbort);
            };
            const onAbort = () => { onError(options.signal.reason || new DOMException('Aborted', 'AbortError')); cleanup(); };
            emitter.on(eventName, onEvent);
            if (eventName !== 'error') emitter.on('error', onError);
            options.signal?.addEventListener('abort', onAbort, { once: true });
            try {
              while (!finished) {
                if (queue.length) { yield queue.shift(); continue; }
                const next = await new Promise(resolve => waiters.push(resolve));
                if (next.error) throw next.error;
                if (!next.done) yield next.value;
              }
            } finally { cleanup(); }
          }
        };
      };
      events.errorMonitor ||= Symbol('events.errorMonitor');
      events.captureRejectionSymbol ||= Symbol.for('nodejs.rejection');

      // Web-standard stream constructors are available natively in current browsers.
      polyfills['stream/web'] ||= {
        ReadableStream: globalThis.ReadableStream,
        WritableStream: globalThis.WritableStream,
        TransformStream: globalThis.TransformStream,
        ByteLengthQueuingStrategy: globalThis.ByteLengthQueuingStrategy,
        CountQueuingStrategy: globalThis.CountQueuingStrategy,
        ReadableStreamDefaultReader: globalThis.ReadableStreamDefaultReader,
        WritableStreamDefaultWriter: globalThis.WritableStreamDefaultWriter
      };
      polyfills['dns/promises'] = polyfills.dns.promises;
      polyfills.module.builtinModules = Object.keys(polyfills);
    })();


    // Node Buffer view semantics, async iteration and stream consumer helpers.
    (function refineNodeBufferAndStreams() {
      const BufferClass = polyfills.buffer.Buffer;
      const stream = polyfills.stream;
      const Readable = stream.Readable;
      const Writable = stream.Writable;
      const originalSubarray = Uint8Array.prototype.subarray;

      BufferClass.prototype.subarray = function(start, end) {
        const byteLength = this.length;
        let from = start == null ? 0 : Math.trunc(Number(start) || 0);
        let to = end == null ? byteLength : Math.trunc(Number(end) || 0);
        from = from < 0 ? Math.max(byteLength + from, 0) : Math.min(from, byteLength);
        to = to < 0 ? Math.max(byteLength + to, 0) : Math.min(to, byteLength);
        const view = new Uint8Array(
          this.buffer,
          this.byteOffset + from,
          Math.max(0, to - from)
        );
        Object.setPrototypeOf(view, BufferClass.prototype);
        return view;
      };
      BufferClass.prototype.slice = BufferClass.prototype.subarray;
      BufferClass.prototype.inspect ||= function() {
        return '<Buffer ' + this.toString('hex').replace(/(..)/g, '$1 ').trim() + '>';
      };

      // Node's hex decoder stops at the first invalid/incomplete byte pair.
      const originalBufferFrom = BufferClass.from;
      const normalizeEncoding = encoding => String(encoding || 'utf8').toLowerCase().replace(/[-_]/g, '');
      BufferClass.from = function(value, encodingOrOffset, length) {
        if (typeof value === 'string' && normalizeEncoding(encodingOrOffset) === 'hex') {
          let count = 0;
          while (count + 1 < value.length && /^[0-9a-fA-F]{2}$/.test(value.slice(count, count + 2))) count += 2;
          const bytes = new Uint8Array(count / 2);
          for (let index = 0; index < bytes.length; index++) bytes[index] = parseInt(value.slice(index * 2, index * 2 + 2), 16);
          return originalBufferFrom(bytes);
        }
        return originalBufferFrom(value, encodingOrOffset, length);
      };

      Readable.prototype[Symbol.asyncIterator] = function() {
        const source = this;
        const queued = [];
        const waiters = [];
        let ended = false;
        let failure = null;
        const cleanup = () => {
          source.removeListener('data', onData);
          source.removeListener('end', onEnd);
          source.removeListener('error', onError);
        };
        const onData = chunk => {
          if (waiters.length) waiters.shift().resolve({ value: chunk, done: false });
          else queued.push(chunk);
          source.pause();
        };
        const onEnd = () => {
          ended = true;
          while (waiters.length) waiters.shift().resolve({ value: undefined, done: true });
          cleanup();
        };
        const onError = error => {
          failure = error;
          ended = true;
          while (waiters.length) waiters.shift().reject(error);
          cleanup();
        };
        source.on('data', onData);
        source.once('end', onEnd);
        source.once('error', onError);
        return {
          next() {
            if (queued.length) {
              const value = queued.shift();
              source.resume();
              return Promise.resolve({ value, done: false });
            }
            if (failure) return Promise.reject(failure);
            if (ended) return Promise.resolve({ value: undefined, done: true });
            return new Promise((resolve, reject) => {
              waiters.push({ resolve, reject });
              source.resume();
            });
          },
          return() {
            cleanup();
            source.pause();
            return Promise.resolve({ value: undefined, done: true });
          },
          [Symbol.asyncIterator]() { return this; }
        };
      };
      Readable.prototype[Symbol.asyncDispose] ||= async function() {
        if (!this.destroyed) this.destroy();
      };
      Writable.prototype[Symbol.asyncDispose] ||= async function() {
        if (this.destroyed || this.writableFinished) return;
        await new Promise((resolve, reject) => {
          this.once('finish', resolve);
          this.once('error', reject);
          this.end();
        });
      };

      stream.addAbortSignal ||= function(signal, target) {
        if (!signal || !target || typeof target.destroy !== 'function') throw new TypeError('addAbortSignal expects an AbortSignal and a stream.');
        const abort = () => target.destroy(signal.reason || new DOMException('The operation was aborted.', 'AbortError'));
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
        target.once('close', () => signal.removeEventListener('abort', abort));
        return target;
      };
      stream.isDestroyed ||= target => !!target?.destroyed;
      stream.isDisturbed ||= target => !!target?.readableDidRead;
      stream.isErrored ||= target => !!target?._readableState?.errorEmitted || !!target?._writableState?.errorEmitted;
      stream.isReadable ||= target => !!target?.readable && !target?.destroyed && !target?.readableEnded;
      stream.isWritable ||= target => !!target?.writable && !target?.destroyed && !target?.writableEnded;
      stream.isFinished ||= target => !!target?.readableEnded || !!target?.writableFinished;

      const consume = async readable => {
        const chunks = [];
        for await (const chunk of readable) chunks.push(BufferClass.from(chunk));
        return BufferClass.concat(chunks);
      };
      polyfills['stream/consumers'] = {
        buffer: consume,
        bytes: async readable => {
          const data = await consume(readable);
          return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        },
        arrayBuffer: async readable => {
          const bytes = await consume(readable);
          return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        },
        text: async readable => (await consume(readable)).toString('utf8'),
        json: async readable => JSON.parse((await consume(readable)).toString('utf8')),
        blob: async readable => new Blob([await consume(readable)])
      };
      polyfills['stream/web'] ||= {
        ReadableStream: globalThis.ReadableStream,
        WritableStream: globalThis.WritableStream,
        TransformStream: globalThis.TransformStream,
        ByteLengthQueuingStrategy: globalThis.ByteLengthQueuingStrategy,
        CountQueuingStrategy: globalThis.CountQueuingStrategy,
        ReadableStreamDefaultReader: globalThis.ReadableStreamDefaultReader,
        WritableStreamDefaultWriter: globalThis.WritableStreamDefaultWriter
      };
    })();


    // Finish frequently imported Node built-ins and expose unsupported host APIs explicitly.
    (function finishBuiltinCoverage() {
      const path = polyfills.path;
      const fs = polyfills.fs;
      const util = polyfills.util;

      polyfills['path/posix'] = path.posix || path;
      polyfills['path/win32'] = path.win32 || path;
      polyfills.sys = util;
      polyfills.console = globalThis.console;
      polyfills.constants ||= {};
      Object.assign(polyfills.constants, fs.constants || {});


      if (polyfills.url) {
        const parseQuery = query => {
          const result = Object.create(null);
          for (const pair of String(query || '').split('&')) {
            if (!pair) continue;
            const separator = pair.indexOf('=');
            const key = decodeURIComponent((separator < 0 ? pair : pair.slice(0, separator)).replace(/\+/g, ' '));
            const value = decodeURIComponent((separator < 0 ? '' : pair.slice(separator + 1)).replace(/\+/g, ' '));
            if (Object.prototype.hasOwnProperty.call(result, key)) {
              if (!Array.isArray(result[key])) result[key] = [result[key]];
              result[key].push(value);
            } else result[key] = value;
          }
          return result;
        };
        polyfills.url.parse = function(urlString, parseQueryString = false, slashesDenoteHost = false) {
          const raw = String(urlString);
          const protocolMatch = raw.match(/^([a-z][a-z0-9+.-]*:)/i);
          const protocol = protocolMatch ? protocolMatch[1].toLowerCase() : null;
          const rest = protocol ? raw.slice(protocolMatch[0].length) : raw;
          const hasSlashes = rest.startsWith('//');
          const parseAuthority = hasSlashes && (!!protocol || !!slashesDenoteHost);
          if (!parseAuthority) {
            const hashIndex = raw.indexOf('#');
            const hash = hashIndex >= 0 ? raw.slice(hashIndex) : null;
            const withoutHash = hashIndex >= 0 ? raw.slice(0, hashIndex) : raw;
            const queryIndex = withoutHash.indexOf('?');
            const pathname = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
            const search = queryIndex >= 0 ? withoutHash.slice(queryIndex) : null;
            return {
              href: raw, protocol, slashes: hasSlashes ? true : null,
              auth: null, host: null, hostname: null, port: null,
              pathname: pathname || null, search,
              query: parseQueryString ? parseQuery(search ? search.slice(1) : '') : (search ? search.slice(1) : null),
              path: pathname ? pathname + (search || '') : (search || null),
              hash
            };
          }
          const parsed = new URL(raw, protocol ? undefined : 'http://localhost');
          const search = parsed.search || null;
          const auth = parsed.username ? decodeURIComponent(parsed.username) +
            (parsed.password ? ':' + decodeURIComponent(parsed.password) : '') : null;
          return {
            href: raw, protocol, slashes: true, auth,
            host: parsed.host || null, hostname: parsed.hostname || null,
            port: parsed.port || null, pathname: parsed.pathname || null,
            search,
            query: parseQueryString ? parseQuery(search ? search.slice(1) : '') : (search ? search.slice(1) : null),
            path: (parsed.pathname || '') + (search || ''),
            hash: parsed.hash || null
          };
        };
      }

      // Recursive copy uses only operations exposed by the virtual filesystem.
      fs.cpSync = function(sourcePath, destinationPath, options = {}) {
        if (typeof options === 'number') options = {};
        if (!fs.existsSync(sourcePath)) {
          const error = new Error("ENOENT: no such file or directory, cp '" + sourcePath + "'");
          error.code = 'ENOENT';
          throw error;
        }
        const stats = fs.statSync(sourcePath);
        if (!stats.isDirectory()) {
          if (fs.existsSync(destinationPath) && options.errorOnExist && !options.force) {
            const error = new Error("EEXIST: file already exists, cp '" + destinationPath + "'");
            error.code = 'EEXIST';
            throw error;
          }
          if (fs.existsSync(destinationPath) && options.force === false) return;
          return fs.copyFileSync(sourcePath, destinationPath, options.force === false ? 1 : 0);
        }
        if (!options.recursive) {
          const error = new Error("ERR_FS_EISDIR: source is a directory; use recursive: true");
          error.code = 'ERR_FS_EISDIR';
          throw error;
        }
        if (fs.existsSync(destinationPath) && !fs.statSync(destinationPath).isDirectory()) {
          const error = new Error("ENOTDIR: destination is not a directory, cp '" + destinationPath + "'");
          error.code = 'ENOTDIR';
          throw error;
        }
        fs.mkdirSync(destinationPath, { recursive: true });
        for (const name of fs.readdirSync(sourcePath)) {
          fs.cpSync(path.join(String(sourcePath), name), path.join(String(destinationPath), name), options);
        }
      };
      fs.cp = function(sourcePath, destinationPath, options, callback) {
        if (typeof options === 'function') { callback = options; options = {}; }
        queueMicrotask(() => { try { fs.cpSync(sourcePath, destinationPath, options); callback?.(null); } catch (error) { callback?.(error); } });
      };
      fs.promises.cp = async (sourcePath, destinationPath, options) => fs.cpSync(sourcePath, destinationPath, options);
      polyfills['fs/promises'] = fs.promises;
      fs.constants ||= {};
      Object.assign(fs.constants, {
        F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1,
        O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 64, O_EXCL: 128,
        O_TRUNC: 512, O_APPEND: 1024, O_DIRECTORY: 65536, O_NOFOLLOW: 131072,
        COPYFILE_EXCL: 1, COPYFILE_FICLONE: 2, COPYFILE_FICLONE_FORCE: 4
      });
      if (fs.realpath) fs.realpath.native = fs.realpath;
      if (fs.realpathSync) fs.realpathSync.native = fs.realpathSync;

      // diagnostics_channel is available in both runtime generations.
      {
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
        polyfills.diagnostics_channel = {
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
      }

      // These modules require host capabilities that a web worker cannot provide.
      // Export explicit errors instead of allowing a misleading partial implementation.
      function unsupportedModuleError(moduleName, operation) {
        const error = new Error(moduleName + (operation ? '.' + operation : '') + ' is unavailable in the browser runtime.');
        error.code = 'ERR_UNSUPPORTED_NODE_API';
        error.module = moduleName;
        return error;
      }
      polyfills.async_hooks ||= {
        createHook() { throw unsupportedModuleError('async_hooks', 'createHook'); },
        executionAsyncId() { return currentAsyncResource?.asyncId() || 0; },
        triggerAsyncId() { return currentAsyncResource?.triggerAsyncId() || 0; },
        executionAsyncResource() { return currentAsyncResource || globalThis; },
        AsyncLocalStorage: class AsyncLocalStorage {
          constructor() { throw unsupportedModuleError('async_hooks', 'AsyncLocalStorage'); }
        },
        AsyncResource
      };
      polyfills.inspector ||= {
        open() { throw unsupportedModuleError('inspector', 'open'); },
        close() {},
        url() { return undefined; },
        waitForDebugger() { throw unsupportedModuleError('inspector', 'waitForDebugger'); },
        Session: class Session {
          constructor() { throw unsupportedModuleError('inspector', 'Session'); }
        }
      };
      polyfills.http2 ||= {
        connect() { throw unsupportedModuleError('http2', 'connect'); },
        createServer() { throw unsupportedModuleError('http2', 'createServer'); },
        createSecureServer() { throw unsupportedModuleError('http2', 'createSecureServer'); },
        constants: {}
      };
      polyfills.cluster ||= {
        isMaster: true,
        isPrimary: true,
        isWorker: false,
        worker: undefined,
        workers: {},
        setupPrimary() { throw unsupportedModuleError('cluster', 'setupPrimary'); },
        fork() { throw unsupportedModuleError('cluster', 'fork'); },
        disconnect() {},
        on() { return this; },
        once() { return this; },
        removeListener() { return this; }
      };
      polyfills.trace_events ||= {
        createTracing() { throw unsupportedModuleError('trace_events', 'createTracing'); }
      };
      polyfills.repl ||= {
        start() { throw unsupportedModuleError('repl', 'start'); }
      };


      // Native V8 heap/serialization and WASI runtimes cannot be emulated here.
      polyfills.v8 ||= {
        cachedDataVersionTag() { throw unsupportedModuleError('v8', 'cachedDataVersionTag'); },
        getHeapStatistics() { throw unsupportedModuleError('v8', 'getHeapStatistics'); },
        getHeapSpaceStatistics() { throw unsupportedModuleError('v8', 'getHeapSpaceStatistics'); },
        getHeapCodeStatistics() { throw unsupportedModuleError('v8', 'getHeapCodeStatistics'); },
        serialize() { throw unsupportedModuleError('v8', 'serialize'); },
        deserialize() { throw unsupportedModuleError('v8', 'deserialize'); },
        setFlagsFromString() { throw unsupportedModuleError('v8', 'setFlagsFromString'); },
        writeHeapSnapshot() { throw unsupportedModuleError('v8', 'writeHeapSnapshot'); },
        promiseHooks: {
          createHook() { throw unsupportedModuleError('v8.promiseHooks', 'createHook'); },
          onInit() { throw unsupportedModuleError('v8.promiseHooks', 'onInit'); },
          onBefore() { throw unsupportedModuleError('v8.promiseHooks', 'onBefore'); },
          onAfter() { throw unsupportedModuleError('v8.promiseHooks', 'onAfter'); },
          onSettled() { throw unsupportedModuleError('v8.promiseHooks', 'onSettled'); }
        }
      };
      polyfills.wasi ||= {
        WASI: class WASI {
          constructor() { throw unsupportedModuleError('wasi', 'WASI'); }
        }
      };

      if (polyfills.module) {
        polyfills.module.builtinModules = Object.keys(polyfills);
      }
    })();


      // Fill out common stream convenience methods and remaining browser-supported zlib formats.
      polyfills.stream.Readable.from = function(iterable, options = {}) {
        if (!iterable || (!iterable[Symbol.iterator] && !iterable[Symbol.asyncIterator])) {
          throw new TypeError('Readable.from() expects an iterable.');
        }
        const readable = new polyfills.stream.Readable({ objectMode: true, ...options });
        const iterator = iterable[Symbol.asyncIterator]?.() || iterable[Symbol.iterator]();
        let pulling = false;
        readable._read = async function() {
          if (pulling) return;
          pulling = true;
          try {
            const item = await iterator.next();
            if (item.done) readable.push(null);
            else readable.push(item.value);
          } catch (error) { readable.destroy(error); }
          finally { pulling = false; }
        };
        return readable;
      };
      polyfills.stream.Readable.prototype.wrap = function(oldStream) {
        this._wrappedStream = oldStream;
        oldStream.on('data', chunk => {
          if (!this.push(chunk)) oldStream.pause?.();
        });
        oldStream.once('end', () => this.push(null));
        oldStream.on('error', error => this.destroy(error));
        oldStream.on('close', () => this.emit('close'));
        oldStream.on('pause', () => this.emit('pause'));
        oldStream.on('resume', () => this.emit('resume'));
        this._read = () => oldStream.resume?.();
        return this;
      };

      const zlib = polyfills.zlib;
      if (zlib && typeof globalThis.CompressionStream === 'function' &&
          typeof globalThis.DecompressionStream === 'function') {
        async function runZlibTransform(input, format, compress) {
          const Constructor = compress ? globalThis.CompressionStream : globalThis.DecompressionStream;
          const transform = new Constructor(format);
          const writer = transform.writable.getWriter();
          await writer.write(polyfills.buffer.Buffer.from(input));
          await writer.close();
          return polyfills.buffer.Buffer.from(await new Response(transform.readable).arrayBuffer());
        }
        for (const [name, format, compress] of [
          ['deflateRaw','deflate-raw',true], ['inflateRaw','deflate-raw',false]
        ]) {
          zlib[name] = function(input, options, callback) {
            if (typeof options === 'function') { callback = options; options = {}; }
            const promise = runZlibTransform(input, format, compress);
            if (callback) { promise.then(value => callback(null, value), error => callback(error)); return; }
            return promise;
          };
          zlib[name + 'Sync'] = function() {
            const error = new Error(name + 'Sync() is unavailable in the browser runtime.');
            error.code = 'ERR_ZLIB_SYNC_UNAVAILABLE';
            throw error;
          };
        }
        zlib.unzip = function(input, options, callback) {
          if (typeof options === 'function') { callback = options; options = {}; }
          const bytes = polyfills.buffer.Buffer.from(input);
          const format = bytes[0] === 0x1f && bytes[1] === 0x8b ? 'gzip' : 'deflate';
          const promise = runZlibTransform(bytes, format, false);
          if (callback) { promise.then(value => callback(null, value), error => callback(error)); return; }
          return promise;
        };
        zlib.unzipSync = function() {
          const error = new Error('unzipSync() is unavailable in the browser runtime.');
          error.code = 'ERR_ZLIB_SYNC_UNAVAILABLE';
          throw error;
        };
      }


    // Node timer handles, including legacy enroll/active helpers.
    (function improveNodeTimers() {
      const timers = polyfills.timers;
      function createInterval(callback, delay, args) {
        const handle = {
          _id: null,
          _callback: callback,
          _delay: Math.max(1, Number(delay) || 1),
          _args: args,
          _active: true,
          refresh() {
            if (!this._active) return this;
            if (this._id !== null) globalThis.clearInterval(this._id);
            this._id = globalThis.setInterval(this._callback, this._delay, ...this._args);
            return this;
          },
          ref() { return this; },
          unref() { return this; },
          hasRef() { return false; },
          close() {
            if (this._id !== null) globalThis.clearInterval(this._id);
            this._id = null;
            this._active = false;
          },
          valueOf() { return this._id; },
          [Symbol.toPrimitive]() { return this._id; }
        };
        return handle.refresh();
      }
      timers.setInterval = function(callback, delay, ...args) {
        if (typeof callback !== 'function') throw new TypeError('The callback must be a function.');
        return createInterval(callback, delay, args);
      };
      timers.clearInterval = function(handle) {
        if (handle && typeof handle === 'object' && '_id' in handle) {
          handle.close();
          return;
        }
        globalThis.clearInterval(handle);
      };
      timers.setImmediate = function(callback, ...args) {
        if (typeof callback !== 'function') throw new TypeError('The callback must be a function.');
        return timers.setTimeout(callback, 0, ...args);
      };
      timers.clearImmediate = timers.clearTimeout;

      timers.enroll = function(item, milliseconds) {
        if (!item || typeof item !== 'object') throw new TypeError('The item must be an object.');
        timers.unenroll(item);
        item._idleTimeout = Number(milliseconds);
        item._idleStart = null;
        item._idleTimer = null;
        return item;
      };
      timers.active = function(item) {
        if (!item || typeof item._onTimeout !== 'function') {
          throw new TypeError('The item must have an _onTimeout function.');
        }
        const delay = Number(item._idleTimeout);
        if (item._idleTimer !== null && item._idleTimer !== undefined) {
          globalThis.clearTimeout(item._idleTimer);
        }
        item._idleStart = null;
        item._idleTimer = null;
        if (!(delay >= 0)) return item;
        item._idleStart = Date.now();
        item._idleTimer = globalThis.setTimeout(() => {
          item._idleTimer = null;
          item._idleStart = null;
          item._idleTimeout = -1;
          item._onTimeout();
        }, delay);
        return item;
      };
      timers.unenroll = function(item) {
        if (!item || typeof item !== 'object') return item;
        if (item._idleTimer !== null && item._idleTimer !== undefined) {
          globalThis.clearTimeout(item._idleTimer);
        }
        item._idleTimer = null;
        item._idleStart = null;
        item._idleTimeout = -1;
        return item;
      };
      timers._unrefActive = timers.active;
      timers._unrefTimeout = timers.active;
    })();


    // Web Streams adapters for the Node stream classes.
    (function completeWebStreamAdapters() {
      const stream = polyfills.stream;
      const Readable = stream.Readable;
      const Writable = stream.Writable;
      const Duplex = stream.Duplex;

      Readable.fromWeb = function(webReadable, options = {}) {
        if (!webReadable || typeof webReadable.getReader !== 'function') {
          throw new TypeError('Readable.fromWeb() expects a WHATWG ReadableStream.');
        }
        const reader = webReadable.getReader();
        const readable = new Readable(options);
        let reading = false;
        let ended = false;
        let released = false;
        let destroying = false;
        const release = () => {
          if (released) return;
          released = true;
          reader.releaseLock();
        };
        readable._read = async function() {
          if (reading || ended || destroying || readable.destroyed) return;
          reading = true;
          try {
            const result = await reader.read();
            if (destroying || readable.destroyed) return;
            if (result.done) {
              ended = true;
              release();
              readable.push(null);
            } else {
              readable.push(result.value);
            }
          } catch (error) {
            if (!destroying && !readable.destroyed) readable.destroy(error);
          } finally {
            reading = false;
          }
        };
        const originalDestroy = readable.destroy;
        readable.destroy = function(error, callback) {
          if (destroying || readable.destroyed) {
            if (callback) callback(error);
            return this;
          }
          if (ended || released) return originalDestroy.call(this, error, callback);
          destroying = true;
          this.destroyed = true;
          this.readable = false;
          if (this._readableState) {
            this._readableState.destroyed = true;
            this._readableState.buffer = [];
            this._readableState.length = 0;
          }
          let destroyError = error || null;
          let cancelResult;
          try { cancelResult = reader.cancel(error); }
          catch (cancelError) { destroyError ||= cancelError; }
          Promise.resolve(cancelResult).catch(cancelError => {
            destroyError ||= cancelError;
          }).then(() => {
            try { release(); }
            catch (releaseError) { destroyError ||= releaseError; }
          }).then(() => {
            if (destroyError) {
              if (this._readableState) this._readableState.errorEmitted = true;
              this.emit('error', destroyError);
            }
            this.emit('close');
            callback?.(destroyError || undefined);
          });
          return this;
        };
        if (options.signal) {
          const abort = () => readable.destroy(options.signal.reason || new DOMException('Aborted', 'AbortError'));
          if (options.signal.aborted) abort();
          else options.signal.addEventListener('abort', abort, { once: true });
          readable.once('close', () => options.signal.removeEventListener('abort', abort));
        }
        readable._read();
        return readable;
      };

      Writable.fromWeb = function(webWritable, options = {}) {
        if (!webWritable || typeof webWritable.getWriter !== 'function') {
          throw new TypeError('Writable.fromWeb() expects a WHATWG WritableStream.');
        }
        const writer = webWritable.getWriter();
        const writable = new Writable(options);
        let closed = false;
        const releaseWriter = () => {
          if (closed) return;
          closed = true;
          writer.releaseLock();
        };
        writable._write = function(chunk, encoding, callback) {
          Promise.resolve().then(() => writer.write(chunk)).then(
            () => callback(),
            error => callback(error)
          );
        };
        writable._final = function(callback) {
          Promise.resolve().then(() => writer.close()).then(
            () => { releaseWriter(); callback(); },
            error => { try { releaseWriter(); } catch (_) {} callback(error); }
          );
        };
        const originalDestroy = writable.destroy;
        writable.destroy = function(error, callback) {
          if (closed) return originalDestroy.call(this, error, callback);
          closed = true;
          Promise.resolve().then(() => writer.abort(error)).catch(abortError => {
            if (!error) error = abortError;
          }).then(() => {
            try { writer.releaseLock(); }
            catch (releaseError) { if (!error) error = releaseError; }
          }).then(() => originalDestroy.call(this, error, callback));
          return this;
        };
        if (options.signal) {
          const abort = () => writable.destroy(options.signal.reason || new DOMException('Aborted', 'AbortError'));
          if (options.signal.aborted) abort();
          else options.signal.addEventListener('abort', abort, { once: true });
          writable.once('close', () => options.signal.removeEventListener('abort', abort));
        }
        return writable;
      };

      Duplex.fromWeb = function(webPair, options = {}) {
        if (!webPair || !webPair.readable || !webPair.writable) {
          throw new TypeError('Duplex.fromWeb() expects an object containing readable and writable streams.');
        }
        const readable = Readable.fromWeb(webPair.readable, options);
        const writable = Writable.fromWeb(webPair.writable, options);
        const duplex = new Duplex(options);
        readable.on('data', chunk => duplex.push(chunk));
        readable.once('end', () => duplex.push(null));
        readable.once('error', error => duplex.destroy(error));
        duplex._write = (chunk, encoding, callback) => writable.write(chunk, encoding, callback);
        duplex._final = callback => writable.end(callback);
        const originalDestroy = duplex.destroy;
        duplex.destroy = function(error, callback) {
          readable.destroy(error);
          writable.destroy(error);
          return originalDestroy.call(this, error, callback);
        };
        return duplex;
      };

      Readable.toWeb = function(readable) {
        if (typeof globalThis.ReadableStream !== 'function') throw new Error('ReadableStream is unavailable in this browser.');
        return new globalThis.ReadableStream({
          start(controller) {
            readable.on('data', chunk => {
              controller.enqueue(chunk);
              if (controller.desiredSize !== null && controller.desiredSize <= 0) readable.pause();
            });
            readable.once('end', () => controller.close());
            readable.once('error', error => controller.error(error));
          },
          pull() { readable.resume(); },
          cancel(reason) { readable.destroy(reason); }
        });
      };
      Writable.toWeb = function(writable) {
        if (typeof globalThis.WritableStream !== 'function') throw new Error('WritableStream is unavailable in this browser.');
        return new globalThis.WritableStream({
          write(chunk) {
            return new Promise((resolve, reject) => {
              writable.write(chunk, error => error ? reject(error) : resolve());
            });
          },
          close() {
            return new Promise((resolve, reject) => {
              writable.end(error => error ? reject(error) : resolve());
            });
          },
          abort(reason) { writable.destroy(reason); }
        });
      };
      Duplex.toWeb = function(duplex) {
        return {
          readable: Readable.toWeb(duplex),
          writable: Writable.toWeb(duplex)
        };
      };

      const zlib = polyfills.zlib;
      if (zlib && typeof zlib.gzip === 'function') {
        zlib.promises = {
          gzip: input => zlib.gzip(input),
          gunzip: input => zlib.gunzip(input),
          deflate: input => zlib.deflate(input),
          inflate: input => zlib.inflate(input)
        };
      }
    })();


    // Replace pass-through zlib stream stubs with browser compression streams.
    (function implementZlibTransforms() {
      const zlib = polyfills.zlib;
      const stream = polyfills.stream;
      const Readable = stream.Readable;
      const Duplex = stream.Duplex;

      function createTransform(format, operation, options = {}) {
        const Constructor = operation === 'compress'
          ? globalThis.CompressionStream
          : globalThis.DecompressionStream;
        if (typeof Constructor !== 'function') {
          const error = new Error('The browser does not provide CompressionStream or DecompressionStream.');
          error.code = 'ERR_ZLIB_UNAVAILABLE';
          throw error;
        }

        let transformer;
        try {
          transformer = new Constructor(format);
        } catch (cause) {
          const error = new Error('The browser does not support zlib format "' + format + '".', { cause });
          error.code = 'ERR_ZLIB_FORMAT_UNAVAILABLE';
          throw error;
        }

        const output = new Duplex(options);
        const readable = Readable.fromWeb(transformer.readable, options);
        const writer = transformer.writable.getWriter();
        let writerClosed = false;
        let bytesWritten = 0;
        let bytesRead = 0;

        output.bytesWritten = 0;
        output.bytesRead = 0;
        output._write = function(chunk, encoding, callback) {
          const bytes = chunk?.byteLength ?? chunk?.length ?? 0;
          Promise.resolve().then(() => writer.write(chunk)).then(() => {
            bytesWritten += bytes;
            output.bytesWritten = bytesWritten;
            callback();
          }, callback);
        };
        output._final = function(callback) {
          if (writerClosed) { callback(); return; }
          writerClosed = true;
          Promise.resolve().then(() => writer.close()).then(() => {
            try { writer.releaseLock(); } catch (error) { callback(error); return; }
            callback();
          }, error => {
            try { writer.releaseLock(); } catch (_) {}
            callback(error);
          });
        };
        readable.on('data', chunk => {
          bytesRead += chunk?.byteLength ?? chunk?.length ?? 0;
          output.bytesRead = bytesRead;
          output.push(chunk);
        });
        readable.once('end', () => output.push(null));
        readable.once('error', error => output.destroy(error));

        const destroy = output.destroy;
        output.destroy = function(error, callback) {
          if (!writerClosed) {
            writerClosed = true;
            Promise.resolve().then(() => writer.abort(error)).then(
              () => writer.releaseLock(),
              abortError => {
                try { writer.releaseLock(); } catch (_) {}
                if (!error) error = abortError;
              }
            ).then(() => destroy.call(output, error, callback));
            readable.destroy(error);
            return output;
          }
          readable.destroy(error);
          return destroy.call(this, error, callback);
        };
        return output;
      }

      const definitions = {
        Gzip: ['gzip', 'compress'],
        Gunzip: ['gzip', 'decompress'],
        Deflate: ['deflate', 'compress'],
        Inflate: ['deflate', 'decompress'],
        DeflateRaw: ['deflate-raw', 'compress'],
        InflateRaw: ['deflate-raw', 'decompress'],
        Unzip: ['gzip', 'decompress']
      };
      for (const [name, [format, operation]] of Object.entries(definitions)) {
        const Constructor = class extends Duplex {
          constructor(options = {}) {
            const output = createTransform(format, operation, options);
            Object.setPrototypeOf(output, new.target.prototype);
            return output;
          }
        };
        Object.defineProperty(Constructor, 'name', { value: name });
        zlib[name] = Constructor;
        zlib['create' + name] = options => new Constructor(options);
      }
      zlib.createUnzip = options => new zlib.Unzip(options);
      zlib.createBrotliCompress = function() {
        const error = new Error('Brotli compression is not available through the browser Compression Streams API.');
        error.code = 'ERR_ZLIB_BROTLI_UNAVAILABLE';
        throw error;
      };
      zlib.createBrotliDecompress = zlib.createBrotliCompress;
      zlib.brotliCompress = zlib.brotliDecompress = zlib.brotliCompressSync = zlib.brotliDecompressSync = function(input, options, callback) {
        const error = new Error('Brotli compression is not available through the browser Compression Streams API.');
        error.code = 'ERR_ZLIB_BROTLI_UNAVAILABLE';
        if (typeof options === 'function') { callback = options; }
        if (callback) { queueMicrotask(() => callback(error)); return; }
        throw error;
      };
      zlib.BrotliCompress = zlib.BrotliDecompress = function() {
        const error = new Error('Brotli streams are not available through the browser Compression Streams API.');
        error.code = 'ERR_ZLIB_BROTLI_UNAVAILABLE';
        throw error;
      };
      zlib.constants ||= {};
    })();


    // Real synchronous hashes and HMAC for the common Node crypto algorithms.
    (function implementCommonCryptoHashes() {
      const cryptoModule = polyfills.crypto;
      const BufferClass = polyfills.buffer.Buffer;
      const util = polyfills.util;
      const PROMISIFY = util.promisify?.custom || Symbol.for('nodejs.util.promisify.custom');

      function toBytes(value, encoding) {
        if (typeof value === 'string') return BufferClass.from(value, encoding || 'utf8');
        if (value instanceof ArrayBuffer) return BufferClass.from(new Uint8Array(value));
        if (ArrayBuffer.isView(value)) return BufferClass.from(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
        if (Array.isArray(value)) return BufferClass.from(value);
        throw new TypeError('Data must be a string, Buffer, ArrayBuffer, or TypedArray.');
      }

      function paddedBytes(input, littleEndianLength = false) {
        const length = Math.ceil((input.length + 9) / 64) * 64;
        const bytes = new Uint8Array(length);
        bytes.set(input);
        bytes[input.length] = 0x80;
        const bitLength = BigInt(input.length) * 8n;
        for (let index = 0; index < 8; index++) {
          const shift = BigInt(littleEndianLength ? index : 7 - index) * 8n;
          bytes[length - 8 + index] = Number((bitLength >> shift) & 255n);
        }
        return bytes;
      }

      function wordsToBytes(words, littleEndian = false) {
        const output = new Uint8Array(words.length * 4);
        for (let index = 0; index < words.length; index++) {
          const value = words[index] >>> 0;
          const offset = index * 4;
          if (littleEndian) {
            output[offset] = value & 255;
            output[offset + 1] = (value >>> 8) & 255;
            output[offset + 2] = (value >>> 16) & 255;
            output[offset + 3] = (value >>> 24) & 255;
          } else {
            output[offset] = (value >>> 24) & 255;
            output[offset + 1] = (value >>> 16) & 255;
            output[offset + 2] = (value >>> 8) & 255;
            output[offset + 3] = value & 255;
          }
        }
        return output;
      }

      function sha1(input) {
        const bytes = paddedBytes(input);
        const state = new Uint32Array([0x67452301,0xefcdab89,0x98badcfe,0x10325476,0xc3d2e1f0]);
        const schedule = new Uint32Array(80);
        const rotateLeft = (value, count) => (value << count) | (value >>> (32 - count));
        for (let offset = 0; offset < bytes.length; offset += 64) {
          for (let index = 0; index < 16; index++) {
            const at = offset + index * 4;
            schedule[index] = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
          }
          for (let index = 16; index < 80; index++) {
            schedule[index] = rotateLeft(schedule[index - 3] ^ schedule[index - 8] ^ schedule[index - 14] ^ schedule[index - 16], 1) >>> 0;
          }
          let a = state[0], b = state[1], c = state[2], d = state[3], e = state[4];
          for (let index = 0; index < 80; index++) {
            let f, k;
            if (index < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
            else if (index < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
            else if (index < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
            else { f = b ^ c ^ d; k = 0xca62c1d6; }
            const temp = (rotateLeft(a, 5) + f + e + k + schedule[index]) >>> 0;
            e = d; d = c; c = rotateLeft(b, 30) >>> 0; b = a; a = temp;
          }
          state[0] = (state[0] + a) >>> 0;
          state[1] = (state[1] + b) >>> 0;
          state[2] = (state[2] + c) >>> 0;
          state[3] = (state[3] + d) >>> 0;
          state[4] = (state[4] + e) >>> 0;
        }
        return wordsToBytes(state);
      }

      const SHA256_K = new Uint32Array([
        0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
        0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
        0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
        0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
        0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
        0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
        0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
        0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
      ]);

      function sha256(input) {
        const bytes = paddedBytes(input);
        const state = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
        const schedule = new Uint32Array(64);
        const rotateRight = (value, count) => (value >>> count) | (value << (32 - count));
        for (let offset = 0; offset < bytes.length; offset += 64) {
          for (let index = 0; index < 16; index++) {
            const at = offset + index * 4;
            schedule[index] = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
          }
          for (let index = 16; index < 64; index++) {
            const x = schedule[index - 15], y = schedule[index - 2];
            const small0 = rotateRight(x, 7) ^ rotateRight(x, 18) ^ (x >>> 3);
            const small1 = rotateRight(y, 17) ^ rotateRight(y, 19) ^ (y >>> 10);
            schedule[index] = (schedule[index - 16] + small0 + schedule[index - 7] + small1) >>> 0;
          }
          let [a,b,c,d,e,f,g,h] = state;
          for (let index = 0; index < 64; index++) {
            const big1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
            const choose = (e & f) ^ (~e & g);
            const t1 = (h + big1 + choose + SHA256_K[index] + schedule[index]) >>> 0;
            const big0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
            const majority = (a & b) ^ (a & c) ^ (b & c);
            const t2 = (big0 + majority) >>> 0;
            h = g; g = f; f = e; e = (d + t1) >>> 0;
            d = c; c = b; b = a; a = (t1 + t2) >>> 0;
          }
          state[0] = (state[0] + a) >>> 0; state[1] = (state[1] + b) >>> 0;
          state[2] = (state[2] + c) >>> 0; state[3] = (state[3] + d) >>> 0;
          state[4] = (state[4] + e) >>> 0; state[5] = (state[5] + f) >>> 0;
          state[6] = (state[6] + g) >>> 0; state[7] = (state[7] + h) >>> 0;
        }
        return wordsToBytes(state);
      }

      const MD5_SHIFT = [
        7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,
        5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,
        4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,
        6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21
      ];
      const MD5_K = new Uint32Array(Array.from({ length: 64 }, (_, index) =>
        Math.floor(Math.abs(Math.sin(index + 1)) * 0x100000000) >>> 0
      ));

      function md5(input) {
        const bytes = paddedBytes(input, true);
        const state = new Uint32Array([0x67452301,0xefcdab89,0x98badcfe,0x10325476]);
        const rotateLeft = (value, count) => (value << count) | (value >>> (32 - count));
        for (let offset = 0; offset < bytes.length; offset += 64) {
          const words = new Uint32Array(16);
          for (let index = 0; index < 16; index++) {
            const at = offset + index * 4;
            words[index] = (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
          }
          let [a,b,c,d] = state;
          for (let index = 0; index < 64; index++) {
            let f, g;
            if (index < 16) { f = (b & c) | (~b & d); g = index; }
            else if (index < 32) { f = (d & b) | (~d & c); g = (5 * index + 1) % 16; }
            else if (index < 48) { f = b ^ c ^ d; g = (3 * index + 5) % 16; }
            else { f = c ^ (b | ~d); g = (7 * index) % 16; }
            const oldD = d;
            d = c;
            c = b;
            const sum = (a + f + MD5_K[index] + words[g]) >>> 0;
            b = (b + rotateLeft(sum, MD5_SHIFT[index])) >>> 0;
            a = oldD;
          }
          state[0] = (state[0] + a) >>> 0;
          state[1] = (state[1] + b) >>> 0;
          state[2] = (state[2] + c) >>> 0;
          state[3] = (state[3] + d) >>> 0;
        }
        return wordsToBytes(state, true);
      }

      function normalizeAlgorithm(algorithm) {
        const name = String(algorithm || 'sha256').toLowerCase().replace(/[-_]/g, '');
        if (name === 'sha' || name === 'sha1') return 'sha1';
        if (name === 'sha256') return 'sha256';
        if (name === 'md5') return 'md5';
        const error = new Error('Digest method not supported: ' + algorithm);
        error.code = 'ERR_OSSL_EVP_UNSUPPORTED';
        throw error;
      }

      function digestBytes(algorithm, bytes) {
        if (algorithm === 'sha1') return sha1(bytes);
        if (algorithm === 'sha256') return sha256(bytes);
        return md5(bytes);
      }

      class Hash {
        constructor(algorithm) {
          this.algorithm = normalizeAlgorithm(algorithm);
          this.chunks = [];
          this.finalized = false;
        }
        update(data, encoding) {
          if (this.finalized) {
            const error = new Error('Digest already called');
            error.code = 'ERR_CRYPTO_HASH_FINALIZED';
            throw error;
          }
          this.chunks.push(toBytes(data, encoding));
          return this;
        }
        digest(encoding) {
          if (this.finalized) {
            const error = new Error('Digest already called');
            error.code = 'ERR_CRYPTO_HASH_FINALIZED';
            throw error;
          }
          this.finalized = true;
          const input = BufferClass.concat(this.chunks);
          const output = BufferClass.from(digestBytes(this.algorithm, input));
          return encoding ? output.toString(encoding) : output;
        }
        copy() {
          if (this.finalized) {
            const error = new Error('Cannot copy a finalized hash');
            error.code = 'ERR_CRYPTO_HASH_FINALIZED';
            throw error;
          }
          const clone = new Hash(this.algorithm);
          clone.chunks = this.chunks.map(chunk => BufferClass.from(chunk));
          return clone;
        }
      }

      class Hmac {
        constructor(algorithm, key) {
          this.algorithm = normalizeAlgorithm(algorithm);
          let keyBytes = toBytes(key);
          if (keyBytes.length > 64) keyBytes = digestBytes(this.algorithm, keyBytes);
          const normalizedKey = new Uint8Array(64);
          normalizedKey.set(keyBytes);
          this.innerPad = new Uint8Array(64);
          this.outerPad = new Uint8Array(64);
          for (let index = 0; index < 64; index++) {
            this.innerPad[index] = normalizedKey[index] ^ 0x36;
            this.outerPad[index] = normalizedKey[index] ^ 0x5c;
          }
          this.chunks = [];
          this.finalized = false;
        }
        update(data, encoding) {
          if (this.finalized) {
            const error = new Error('Digest already called');
            error.code = 'ERR_CRYPTO_HASH_FINALIZED';
            throw error;
          }
          this.chunks.push(toBytes(data, encoding));
          return this;
        }
        digest(encoding) {
          if (this.finalized) {
            const error = new Error('Digest already called');
            error.code = 'ERR_CRYPTO_HASH_FINALIZED';
            throw error;
          }
          this.finalized = true;
          const inner = BufferClass.concat([this.innerPad, ...this.chunks]);
          const innerDigest = digestBytes(this.algorithm, inner);
          const outer = BufferClass.concat([this.outerPad, innerDigest]);
          const output = BufferClass.from(digestBytes(this.algorithm, outer));
          return encoding ? output.toString(encoding) : output;
        }
      }

      cryptoModule.createHash = algorithm => new Hash(algorithm);
      cryptoModule.createHmac = (algorithm, key) => new Hmac(algorithm, key);
      cryptoModule.getHashes = () => ['md5','sha','sha1','sha256'];
      cryptoModule.getCiphers = () => [];
      cryptoModule.timingSafeEqual = function(left, right) {
        const a = toBytes(left), b = toBytes(right);
        if (a.length !== b.length) {
          const error = new RangeError('Input buffers must have the same byte length');
          error.code = 'ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH';
          throw error;
        }
        let difference = 0;
        for (let index = 0; index < a.length; index++) difference |= a[index] ^ b[index];
        return difference === 0;
      };
      cryptoModule.randomFill = function(buffer, offset, size, callback) {
        if (typeof offset === 'function') {
          callback = offset;
          offset = undefined;
          size = undefined;
        } else if (typeof size === 'function') {
          callback = size;
          size = undefined;
        }
        if (typeof callback !== 'function') {
          const error = new TypeError('The "callback" argument must be of type function.');
          error.code = 'ERR_INVALID_ARG_TYPE';
          throw error;
        }

        queueMicrotask(() => {
          let result;
          try {
            result = cryptoModule.randomFillSync(buffer, offset, size);
          } catch (error) {
            callback(error);
            return;
          }
          callback(null, result);
        });
      };
      cryptoModule.randomFill[PROMISIFY] = (buffer, offset, size) =>
        new Promise((resolve, reject) => {
          cryptoModule.randomFill(buffer, offset, size, (error, result) => error ? reject(error) : resolve(result));
        });
      cryptoModule.randomInt = function(min, max, callback) {
        if (typeof max === 'function') { callback = max; max = min; min = 0; }
        if (max === undefined) { max = min; min = 0; }
        min = Number(min); max = Number(max);
        if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || max <= min || max - min > 0x100000000) {
          throw new RangeError('The "min" and "max" arguments must define a positive safe-integer range no larger than 2^32.');
        }
        const range = max - min;
        const limit = Math.floor(0x100000000 / range) * range;
        let value;
        do {
          const bytes = cryptoModule.randomBytes(4);
          value = (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0;
        } while (value >= limit);
        const result = min + (value % range);
        if (callback) { queueMicrotask(() => callback(null, result)); return; }
        return result;
      };

      cryptoModule.pbkdf2 = function(password, salt, iterations, keyLength, digest, callback) {
        if (typeof digest === 'function') { callback = digest; digest = 'sha256'; }
        const algorithm = normalizeAlgorithm(digest || 'sha1');
        const work = async () => {
          if (!globalThis.crypto?.subtle) throw new Error('Web Crypto PBKDF2 is unavailable in this browser.');
          const key = await globalThis.crypto.subtle.importKey(
            'raw',
            toBytes(password),
            'PBKDF2',
            false,
            ['deriveBits']
          );
          const bits = await globalThis.crypto.subtle.deriveBits({
            name: 'PBKDF2',
            salt: toBytes(salt),
            iterations: Number(iterations),
            hash: algorithm.toUpperCase().replace('SHA', 'SHA-')
          }, key, Number(keyLength) * 8);
          return BufferClass.from(new Uint8Array(bits));
        };
        if (callback) { work().then(value => callback(null, value), callback); return; }
        return work();
      };
      cryptoModule.pbkdf2Sync = function() {
        const error = new Error('pbkdf2Sync() is unavailable in the browser runtime. Use the asynchronous pbkdf2() API.');
        error.code = 'ERR_CRYPTO_SYNC_UNAVAILABLE';
        throw error;
      };
      cryptoModule.scrypt = cryptoModule.scryptSync = function() {
        const error = new Error('scrypt is not implemented by the browser crypto APIs.');
        error.code = 'ERR_CRYPTO_UNSUPPORTED_OPERATION';
        throw error;
      };
      cryptoModule.createCipher = cryptoModule.createCipheriv =
        cryptoModule.createDecipher = cryptoModule.createDecipheriv = function() {
          const error = new Error('Synchronous cipher APIs are unavailable in this browser runtime.');
          error.code = 'ERR_CRYPTO_UNSUPPORTED_OPERATION';
          throw error;
        };
      cryptoModule.KeyObject ||= class KeyObject {
        constructor() {
          const error = new Error('Node KeyObject is not available in the browser crypto compatibility layer.');
          error.code = 'ERR_CRYPTO_UNSUPPORTED_OPERATION';
          throw error;
        }
      };
    })();


    // Common util helpers expected by Node packages and HTTP status metadata.
    (function completeUtilAndHttpMetadata() {
      const util = polyfills.util;
      const http = polyfills.http;

      util.formatWithOptions = function(options, ...args) {
        if (!args.length) return '';
        const inspectValue = value => util.inspect(value, options || {});
        if (typeof args[0] !== 'string') return args.map(inspectValue).join(' ');
        let index = 1;
        const format = args[0].replace(/%[sdifjoOc%]/g, token => {
          if (token === '%%') return '%';
          if (index >= args.length) return token;
          const value = args[index++];
          switch (token) {
            case '%s': return typeof value === 'string' ? value : String(value);
            case '%d': return Number(value).toString();
            case '%i': return String(parseInt(value, 10));
            case '%f': return String(parseFloat(value));
            case '%j':
              try { return JSON.stringify(value); }
              catch (_) { return '[Circular]'; }
            case '%o':
            case '%O': return inspectValue(value);
            case '%c': return '';
            default: return token;
          }
        });
        return [format, ...args.slice(index).map(inspectValue)].join(' ');
      };
      util.format = (...args) => util.formatWithOptions({}, ...args);
      util.stripVTControlCharacters = value =>
        String(value).replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '').replace(/\x1B\][^\x07]*(?:\x07|\x1B\\)/g, '');
      util.toUSVString = value => {
        const input = String(value);
        if (typeof input.toWellFormed === 'function') return input.toWellFormed();
        return input.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
      };
      util.isDeepStrictEqual = function(left, right) {
        const compared = new Map();
        function equal(a, b) {
          if (Object.is(a, b)) return true;
          if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
          if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
          if (compared.get(a) === b) return true;
          compared.set(a, b);
          if (a instanceof Date) return a.getTime() === b.getTime();
          if (a instanceof RegExp) return a.source === b.source && a.flags === b.flags;
          if (a instanceof ArrayBuffer) return equal(new Uint8Array(a), new Uint8Array(b));
          if (ArrayBuffer.isView(a)) {
            if (a.byteLength !== b.byteLength) return false;
            const aa = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
            const bb = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
            return aa.every((value, index) => value === bb[index]);
          }
          if (a instanceof Map) {
            if (!(b instanceof Map) || a.size !== b.size) return false;
            for (const [key, value] of a) {
              let matched = false;
              for (const [otherKey, otherValue] of b) {
                if (equal(key, otherKey) && equal(value, otherValue)) { matched = true; break; }
              }
              if (!matched) return false;
            }
            return true;
          }
          if (a instanceof Set) {
            if (!(b instanceof Set) || a.size !== b.size) return false;
            for (const value of a) {
              let matched = false;
              for (const otherValue of b) if (equal(value, otherValue)) { matched = true; break; }
              if (!matched) return false;
            }
            return true;
          }
          if (a instanceof Error) {
            if (!(b instanceof Error) || a.name !== b.name || a.message !== b.message) return false;
          }
          const keysA = Reflect.ownKeys(a);
          const keysB = Reflect.ownKeys(b);
          return keysA.length === keysB.length &&
            keysA.every(key => keysB.includes(key) && equal(a[key], b[key]));
        }
        return equal(left, right);
      };

      util.types ||= {};
      Object.assign(util.types, {
        isArgumentsObject: value => Object.prototype.toString.call(value) === '[object Arguments]',
        isArrayBuffer: value => value instanceof ArrayBuffer,
        isArrayBufferView: value => ArrayBuffer.isView(value),
        isAnyArrayBuffer: value => value instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer),
        isSharedArrayBuffer: value => typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer,
        isBigInt64Array: value => value instanceof BigInt64Array,
        isBigIntObject: value => {
          if (value === null || typeof value !== 'object' || typeof BigInt !== 'function') return false;
          try { BigInt.prototype.valueOf.call(value); return true; }
          catch (_) { return false; }
        },
        isBigUint64Array: value => value instanceof BigUint64Array,
        isBooleanObject: value => value instanceof Boolean,
        isBoxedPrimitive: value => value instanceof Boolean || value instanceof Number || value instanceof String || (typeof BigInt === 'function' && Object.prototype.toString.call(value) === '[object BigInt]') || Object.prototype.toString.call(value) === '[object Symbol]',
        isDataView: value => value instanceof DataView,
        isFloat32Array: value => value instanceof Float32Array,
        isFloat64Array: value => value instanceof Float64Array,
        isInt8Array: value => value instanceof Int8Array,
        isInt16Array: value => value instanceof Int16Array,
        isInt32Array: value => value instanceof Int32Array,
        isMapIterator: value => Object.prototype.toString.call(value) === '[object Map Iterator]',
        isSetIterator: value => Object.prototype.toString.call(value) === '[object Set Iterator]',
        isNumberObject: value => value instanceof Number,
        isStringObject: value => value instanceof String,
        isSymbolObject: value => Object.prototype.toString.call(value) === '[object Symbol]',
        isWeakMap: value => value instanceof WeakMap,
        isWeakSet: value => value instanceof WeakSet,
        isMap: value => value instanceof Map,
        isSet: value => value instanceof Set,
        isDate: value => value instanceof Date,
        isRegExp: value => value instanceof RegExp,
        isNativeError: value => value instanceof Error,
        isPromise: isNativePromise,
        isTypedArray: value => isTypedArrayOfType(value),
        isUint8Array: value => isTypedArrayOfType(value, 'Uint8Array'),
        isUint8ClampedArray: value => isTypedArrayOfType(value, 'Uint8ClampedArray'),
        isUint16Array: value => isTypedArrayOfType(value, 'Uint16Array'),
        isUint32Array: value => isTypedArrayOfType(value, 'Uint32Array'),
        isGeneratorFunction: value => {
          if (typeof value !== 'function') return false;
          try {
            return /^(?:async\s+)?(?:function\s*\*|\*)/.test(Function.prototype.toString.call(value));
          } catch (_) {
            return false;
          }
        },
        isAsyncFunction: value => typeof value === 'function' && Object.prototype.toString.call(value) === '[object AsyncFunction]',
        isProxy: () => false
      });

      Object.assign(http.STATUS_CODES, {
        100:'Continue',101:'Switching Protocols',102:'Processing',103:'Early Hints',
        200:'OK',201:'Created',202:'Accepted',203:'Non-Authoritative Information',204:'No Content',205:'Reset Content',206:'Partial Content',207:'Multi-Status',208:'Already Reported',226:'IM Used',
        300:'Multiple Choices',301:'Moved Permanently',302:'Found',303:'See Other',304:'Not Modified',305:'Use Proxy',307:'Temporary Redirect',308:'Permanent Redirect',
        400:'Bad Request',401:'Unauthorized',402:'Payment Required',403:'Forbidden',404:'Not Found',405:'Method Not Allowed',406:'Not Acceptable',407:'Proxy Authentication Required',408:'Request Timeout',409:'Conflict',410:'Gone',411:'Length Required',412:'Precondition Failed',413:'Payload Too Large',414:'URI Too Long',415:'Unsupported Media Type',416:'Range Not Satisfiable',417:'Expectation Failed',418:"I'm a Teapot",421:'Misdirected Request',422:'Unprocessable Entity',423:'Locked',424:'Failed Dependency',425:'Too Early',426:'Upgrade Required',428:'Precondition Required',429:'Too Many Requests',431:'Request Header Fields Too Large',451:'Unavailable For Legal Reasons',
        500:'Internal Server Error',501:'Not Implemented',502:'Bad Gateway',503:'Service Unavailable',504:'Gateway Timeout',505:'HTTP Version Not Supported',506:'Variant Also Negotiates',507:'Insufficient Storage',508:'Loop Detected',509:'Bandwidth Limit Exceeded',510:'Not Extended',511:'Network Authentication Required'
      });
      const Server = http.Server;
      if (Server?.prototype) {
        Server.prototype.setTimeout = function(milliseconds, callback) {
          this.timeout = Math.max(0, Number(milliseconds) || 0);
          if (callback) this.on('timeout', callback);
          return this;
        };
        Server.prototype.closeAllConnections = function() { this.close(); };
        Server.prototype.closeIdleConnections = function() {};
      }
    })();


    // Normalize net.Socket/net.Server entry points after the base polyfill setup.
    (function finalizeNetModule() {
      const net = polyfills.net;
      const Socket = net.Socket;
      const Server = net.Server;
      if (Socket?.prototype) {
        Socket.prototype.localFamily ||= 'IPv4';
      }
      if (Server?.prototype) {
        const originalListen = Server.prototype.listen;
        Server.prototype.listen = function(port, host, callback) {
          const portValue = port && typeof port === 'object' ? port.port : port;
          this._port = Number(portValue) || 3000;
          return originalListen.call(this, port, host, callback);
        };
        Server.prototype.address = function() {
          return this.listening
            ? { port: this._port || 3000, family: 'IPv4', address: '127.0.0.1' }
            : null;
        };
        Server.prototype.close = function(callback) {
          const ports = serverRegistry.unregister(this);
          this.listening = false;
          try { nodeEmulator?.dispatchEvent?.('serverclose', this, ports[0] ?? null); } catch (_) {}
          if (callback) callback();
          return this;
        };
      }

      const isIPv4 = value => {
        if (typeof value !== 'string') return false;
        const parts = value.split('.');
        return parts.length === 4 && parts.every(part =>
          /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255
        );
      };
      const isIPv6 = value => {
        if (typeof value !== 'string' || !value.includes(':') || value.includes(':::')) return false;
        let address = value.toLowerCase();
        if (address.includes('.')) {
          const separator = address.lastIndexOf(':');
          if (separator < 0 || !isIPv4(address.slice(separator + 1))) return false;
          address = address.slice(0, separator) + ':0:0';
        }
        const compressionIndex = address.indexOf('::');
        const compressed = compressionIndex >= 0;
        if (compressed && compressionIndex !== address.lastIndexOf('::')) return false;
        const parts = (compressed ? address.replace('::', ':__zero__:') : address).split(':')
          .filter(part => part && part !== '__zero__');
        if (parts.some(part => !/^[0-9a-f]{1,4}$/.test(part))) return false;
        return compressed ? parts.length < 8 : parts.length === 8;
      };
      net.isIP = value => isIPv4(value) ? 4 : (isIPv6(value) ? 6 : 0);
      net.isIPv4 = value => net.isIP(value) === 4;
      net.isIPv6 = value => net.isIP(value) === 6;
      net.connect = function(...args) {
        const socket = new Socket();
        return socket.connect(...args);
      };
      net.createConnection = net.connect;
    })();


    // Route HTTP message objects through the shared stream implementation.
    (function finalizeHttpStreams() {
      const http = polyfills.http;
      const stream = polyfills.stream;
      const IncomingMessage = http.IncomingMessage;
      const ServerResponse = http.ServerResponse;
      const Server = http.Server;

      if (IncomingMessage?.prototype) {
        IncomingMessage.prototype.resume = function() {
          return stream.Readable.prototype.resume.call(this);
        };
        IncomingMessage.prototype.pause = function() {
          return stream.Readable.prototype.pause.call(this);
        };
        IncomingMessage.prototype.setEncoding = function(encoding) {
          return stream.Readable.prototype.setEncoding.call(this, encoding);
        };
      }

      if (ServerResponse?.prototype) {
        ServerResponse.prototype._write = function(chunk, encoding, callback) {
          try {
            const bytes = typeof chunk === 'string'
              ? polyfills.buffer.Buffer.from(chunk, encoding || 'utf8')
              : polyfills.buffer.Buffer.from(chunk);
            if (bytes.length) this.chunks.push(bytes);
            this.headersSent = true;
            callback();
          } catch (error) { callback(error); }
        };
        ServerResponse.prototype._final = function(callback) {
          try {
            this.finished = true;
            this.writableEnded = true;
            if (this.socket) this.socket.writable = false;
            const body = polyfills.buffer.Buffer.concat(this.chunks);
            const responseHeaders = new Headers();
            for (const [name, value] of Object.entries(this._headers || {})) {
              if (Array.isArray(value)) value.forEach(item => responseHeaders.append(name, item));
              else responseHeaders.set(name, value);
            }
            const bodyNotAllowed = this.statusCode === 204 || this.statusCode === 304 || this.statusCode === 205;
            const webResponse = new Response(
              bodyNotAllowed || body.length === 0 ? null : body,
              {
                status: this.statusCode,
                statusText: this.statusMessage,
                headers: responseHeaders
              }
            );
            this._onComplete?.(webResponse);
            callback();
          } catch (error) { callback(error); }
        };
        ServerResponse.prototype.write = stream.Writable.prototype.write;
        ServerResponse.prototype.end = stream.Writable.prototype.end;
        ServerResponse.prototype.flushHeaders = function() {
          this.headersSent = true;
          return this;
        };
        ServerResponse.prototype.getHeaders = function() {
          return { ...this._headers };
        };
        ServerResponse.prototype.getHeaderNames = function() {
          return Object.keys(this._headers);
        };
        ServerResponse.prototype.hasHeader = function(name) {
          return Object.prototype.hasOwnProperty.call(this._headers, String(name).toLowerCase());
        };
        ServerResponse.prototype.appendHeader = function(name, value) {
          const key = String(name).toLowerCase();
          const current = this._headers[key];
          if (current === undefined) this._headers[key] = value;
          else this._headers[key] = (Array.isArray(current) ? current : [current]).concat(value);
          return this;
        };
        ServerResponse.prototype.writeContinue = function(callback) {
          this.emit('continue');
          callback?.();
          return this;
        };
        ServerResponse.prototype.writeProcessing = function(callback) {
          this.emit('information', { statusCode: 102 });
          callback?.();
          return this;
        };
        ServerResponse.prototype.addTrailers = function(headers) {
          this._trailers = { ...(this._trailers || {}), ...headers };
          return this;
        };
      }

      if (Server?.prototype) {
        Server.prototype.address = function() {
          return this.listening
            ? { port: this._port || 3000, family: 'IPv4', address: '127.0.0.1' }
            : null;
        };
        Server.prototype.setTimeout = function(milliseconds, callback) {
          this.timeout = Math.max(0, Number(milliseconds) || 0);
          if (callback) this.on('timeout', callback);
          return this;
        };
        Server.prototype.closeAllConnections = function() { this.close(); };
        Server.prototype.closeIdleConnections = function() {};
      }
    })();


    // Match Node's POSIX path edge cases and querystring result semantics.
    (function finalizePathAndQuerystring() {
      const path = polyfills.path;
      const querystring = polyfills.querystring;

      path.basename = function(input, suffix) {
        if (typeof input !== 'string' || input.length === 0) return '';
        const normalized = path.normalize(input).replace(/\/+$/g, '');
        if (!normalized) return '';
        let base = normalized.slice(normalized.lastIndexOf('/') + 1);
        if (suffix && typeof suffix === 'string' && base.endsWith(suffix)) base = base.slice(0, -suffix.length);
        return base;
      };
      path.dirname = function(input) {
        if (typeof input !== 'string' || input.length === 0) return '.';
        const normalized = path.normalize(input).replace(/\/+$/g, '');
        if (!normalized) return '/';
        const index = normalized.lastIndexOf('/');
        if (index < 0) return '.';
        if (index === 0) return '/';
        return normalized.slice(0, index);
      };
      path.extname = function(input) {
        const base = path.basename(input);
        if (!base || base === '.' || base === '..') return '';
        const index = base.lastIndexOf('.');
        return index <= 0 ? '' : base.slice(index);
      };
      path.parse = function(input) {
        const value = String(input || '');
        const root = value.startsWith('/') ? '/' : '';
        const base = path.basename(value);
        const ext = path.extname(base);
        const name = ext ? base.slice(0, -ext.length) : base;
        let dir = path.dirname(value);
        if (dir === '.') dir = '';
        return { root, dir, base, ext, name };
      };
      path.format = function(value = {}) {
        const dir = value.dir || value.root || '';
        const base = value.base || ((value.name || '') + (value.ext || ''));
        if (!dir) return base;
        if (!base) return dir;
        return dir === value.root ? dir + base : dir + path.sep + base;
      };
      path.toNamespacedPath = value => value;
      path.posix = path;

      const decodePart = value => {
        try { return decodeURIComponent(String(value).replace(/\+/g, ' ')); }
        catch (_) {
          return String(value).replace(/\+/g, ' ').replace(/%(?![0-9a-fA-F]{2})/g, '%25')
            .replace(/%[0-9a-fA-F]{2}/g, escapeSequence => {
              try { return decodeURIComponent(escapeSequence); } catch (_) { return escapeSequence; }
            });
        }
      };
      querystring.escape = value => encodeURIComponent(String(value));
      querystring.unescape = decodePart;
      querystring.parse = function(input, separator = '&', equals = '=', options = {}) {
        const result = Object.create(null);
        if (typeof input !== 'string' || !input) return result;
        const maxKeys = options && Number.isFinite(options.maxKeys) ? options.maxKeys : 1000;
        const pairs = input.split(separator);
        const count = maxKeys > 0 ? Math.min(pairs.length, maxKeys) : pairs.length;
        for (let index = 0; index < count; index++) {
          const pair = pairs[index];
          if (!pair) continue;
          const splitAt = pair.indexOf(equals);
          const key = decodePart(splitAt < 0 ? pair : pair.slice(0, splitAt));
          const value = decodePart(splitAt < 0 ? '' : pair.slice(splitAt + equals.length));
          if (Object.prototype.hasOwnProperty.call(result, key)) {
            if (!Array.isArray(result[key])) result[key] = [result[key]];
            result[key].push(value);
          } else result[key] = value;
        }
        return result;
      };
      querystring.stringify = function(value, separator = '&', equals = '=', options = {}) {
        if (value == null || typeof value !== 'object') return '';
        const encode = options && typeof options.encodeURIComponent === 'function'
          ? options.encodeURIComponent
          : querystring.escape;
        const parts = [];
        for (const key of Object.keys(value)) {
          const values = Array.isArray(value[key]) ? value[key] : [value[key]];
          for (const item of values) {
            if (item === undefined) continue;
            parts.push(encode(key) + equals + encode(item == null ? '' : String(item)));
          }
        }
        return parts.join(separator);
      };
      querystring.encode = querystring.stringify;
      querystring.decode = querystring.parse;
    })();


    // Restore a distinct win32 path implementation after the POSIX finalizer.
    (function completeWin32Path() {
      const path = polyfills.path;
      const win32 = {};
      win32.sep = '\\';
      win32.delimiter = ';';

      function normalizeSeparators(value) {
        if (typeof value !== 'string') throw new TypeError('Path must be a string.');
        return value.replace(/\//g, '\\');
      }
      function parseRoot(value) {
        const input = normalizeSeparators(value);
        const unc = input.match(/^(\\\\[^\\]+\\[^\\]+)(?:\\|$)/);
        if (unc) return { root: unc[1] + '\\', device: unc[1], absolute: true };
        const drive = input.match(/^([A-Za-z]:)(\\*)/);
        if (drive) return { root: drive[1] + (drive[2] ? '\\' : ''), device: drive[1], absolute: !!drive[2] };
        if (input.startsWith('\\')) return { root: '\\', device: '', absolute: true };
        return { root: '', device: '', absolute: false };
      }
      function normalize(value) {
        const input = normalizeSeparators(value);
        if (!input) return '.';
        const trailingSeparator = input.endsWith('\\');
        const parsed = parseRoot(input);
        let rest = parsed.device && input.startsWith(parsed.device)
          ? input.slice(parsed.device.length)
          : input;
        if (parsed.root && rest.startsWith('\\')) rest = rest.replace(/^\\+/, '');
        const stack = [];
        for (const part of rest.split(/\\+/)) {
          if (!part || part === '.') continue;
          if (part === '..') {
            if (stack.length && stack[stack.length - 1] !== '..') stack.pop();
            else if (!parsed.absolute) stack.push('..');
          } else stack.push(part);
        }
        let result = (parsed.root || '') + stack.join('\\');
        if (!result) result = parsed.absolute ? (parsed.root || '\\') : '.';
        if (trailingSeparator && result !== '.' && !result.endsWith('\\')) result += '\\';
        return result;
      }
      function resolve(...parts) {
        let resolvedDevice = '';
        let resolvedTail = '';
        let absolute = false;
        const cwd = normalizeSeparators(globalThis.process?.cwd?.() || 'C:\\');
        const inputs = parts.length ? parts : ['.'];
        for (let index = inputs.length - 1; index >= -1 && !absolute; index--) {
          const part = index >= 0 ? inputs[index] : cwd;
          if (typeof part !== 'string') throw new TypeError('Path must be a string.');
          if (!part) continue;
          const value = normalizeSeparators(part);
          const root = parseRoot(value);
          if (root.device) {
            if (resolvedDevice && root.device.toLowerCase() !== resolvedDevice.toLowerCase()) continue;
            if (!resolvedDevice) resolvedDevice = root.device;
          }
          const tail = root.device ? value.slice(root.device.length) : value;
          if (!resolvedTail) resolvedTail = tail;
          else resolvedTail = tail.replace(/\\+$/, '') + '\\' + resolvedTail.replace(/^\\+/, '');
          absolute = root.absolute;
        }
        if (!absolute) {
          if (resolvedDevice) {
            const cwdRoot = parseRoot(cwd);
            if (cwdRoot.device && cwdRoot.device.toLowerCase() === resolvedDevice.toLowerCase()) {
              const cwdTail = cwd.slice(cwdRoot.device.length);
              resolvedTail = cwdTail.replace(/\\+$/, '') + '\\' + resolvedTail.replace(/^\\+/, '');
            } else {
              resolvedTail = '\\' + resolvedTail.replace(/^\\+/, '');
            }
          } else {
            resolvedTail = cwd.replace(/\\+$/, '') + '\\' + resolvedTail.replace(/^\\+/, '');
          }
          absolute = true;
        } else if (!resolvedDevice) {
          resolvedDevice = parseRoot(cwd).device;
        }
        const combined = resolvedDevice + (resolvedTail.startsWith('\\') ? '' : '\\') + resolvedTail;
        return normalize(combined).replace(/\\+$/, '') || (resolvedDevice ? resolvedDevice + '\\' : '\\');
      }
      function basename(value, suffix) {
        const input = normalizeSeparators(value).replace(/\\+$/, '');
        const root = parseRoot(input);
        if (!input || input === root.root) return '';
        if (root.device && input.toLowerCase() === root.device.toLowerCase() && root.device.startsWith('\\\\')) return '';
        let result = input.slice(input.lastIndexOf('\\') + 1);
        if (root.device && !root.absolute && result.toLowerCase().startsWith(root.device.toLowerCase())) {
          result = result.slice(root.device.length);
        }
        if (suffix && result.endsWith(suffix)) result = result.slice(0, -suffix.length);
        return result;
      }
      function dirname(value) {
        const raw = normalizeSeparators(value);
        const root = parseRoot(raw);
        const input = raw.replace(/\\+$/, '');
        if (!input) return root.root || '.';
        if (root.device && raw.toLowerCase() === root.device.toLowerCase()) return root.device;
        if (root.device && raw.toLowerCase() === (root.device + '\\').toLowerCase()) return root.root;
        const index = input.lastIndexOf('\\');
        if (index < 0) return root.device ? root.device : '.';
        if (index === 0) return '\\';
        if (root.device && root.absolute && index <= root.device.length) return root.root;
        if (root.device && !root.absolute && index < root.device.length) return root.device;
        const parent = input.slice(0, index);
        if (root.device && root.device.startsWith('\\\\') && parent.toLowerCase() === root.device.toLowerCase()) return root.root;
        return parent || root.root || '.';
      }
      function extname(value) {
        const base = basename(value);
        if (!base || base === '.' || base === '..') return '';
        const index = base.lastIndexOf('.');
        return index <= 0 ? '' : base.slice(index);
      }

      win32.normalize = normalize;
      win32.isAbsolute = value => parseRoot(normalizeSeparators(value)).absolute;
      win32.join = (...parts) => normalize(parts.filter(part => part !== '').join('\\'));
      win32.resolve = resolve;
      win32.basename = basename;
      win32.dirname = dirname;
      win32.extname = extname;
      win32.relative = function(from, to) {
        const left = resolve(from);
        const right = resolve(to);
        const leftRoot = parseRoot(left);
        const rightRoot = parseRoot(right);
        if (leftRoot.device.toLowerCase() !== rightRoot.device.toLowerCase()) return right;
        const leftParts = left.slice(leftRoot.root.length).split('\\').filter(Boolean);
        const rightParts = right.slice(rightRoot.root.length).split('\\').filter(Boolean);
        let common = 0;
        while (common < leftParts.length && common < rightParts.length &&
          leftParts[common].toLowerCase() === rightParts[common].toLowerCase()) common++;
        return [...Array(leftParts.length - common).fill('..'), ...rightParts.slice(common)].join('\\');
      };
      win32.parse = function(value) {
        const input = normalizeSeparators(value);
        const rootInfo = parseRoot(input);
        const uncRootOnly = rootInfo.device.startsWith('\\\\') && input.toLowerCase() === rootInfo.device.toLowerCase();
        const root = uncRootOnly ? rootInfo.device : rootInfo.root;
        const dir = dirname(input);
        const base = uncRootOnly ? '' : basename(input);
        const ext = extname(base);
        return {
          root,
          dir,
          base,
          ext,
          name: ext ? base.slice(0, -ext.length) : base
        };
      };
      win32.format = function(value = {}) {
        const dir = value.dir || value.root || '';
        const base = value.base || ((value.name || '') + (value.ext || ''));
        if (!dir) return base;
        if (!base) return dir;
        return dir === value.root ? dir + base : dir.replace(/[\\/]$/, '') + '\\' + base;
      };
      win32.toNamespacedPath = function(value) {
        if (typeof value !== 'string' || !value) return value;
        const absolute = resolve(value);
        if (absolute.startsWith('\\\\')) return '\\\\?\\UNC\\' + absolute.slice(2);
        if (/^[A-Za-z]:\\/.test(absolute)) return '\\\\?\\' + absolute;
        return value;
      };

      path.win32 = win32;
      polyfills['path/posix'] = path.posix || path;
      polyfills['path/win32'] = win32;
    })();


    // Complete browser-appropriate os and perf_hooks APIs, and validate HTTP headers.
    (function finalizeOsPerformanceAndHttp() {
      const os = polyfills.os;
      os.tmpdir ||= () => '/tmp';
      os.homedir ||= () => '/home/user';
      os.type ||= () => 'Browser';
      os.endianness ||= () => {
        const bytes = new Uint8Array(new Uint16Array([1]).buffer);
        return bytes[0] === 1 ? 'LE' : 'BE';
      };
      os.availableParallelism ||= () => Math.max(1, Number(globalThis.navigator?.hardwareConcurrency) || 1);
      os.machine ||= () => 'x64';
      os.devNull = '/dev/null';
      os.userInfo ||= () => ({
        uid: 0,
        gid: 0,
        username: 'browser',
        homedir: os.homedir(),
        shell: null
      });
      os.constants ||= {};
      os.constants.signals ||= {
        SIGINT: 2, SIGTERM: 15, SIGKILL: 9, SIGQUIT: 3, SIGABRT: 6,
        SIGHUP: 1, SIGPIPE: 13, SIGALRM: 14, SIGCHLD: 17
      };
      os.constants.errno ||= {
        EACCES: 13, EADDRINUSE: 98, ECONNREFUSED: 111, EEXIST: 17,
        EINVAL: 22, EISDIR: 21, ENOENT: 2, ENOTDIR: 20, EPERM: 1,
        EPIPE: 32, ETIMEDOUT: 110
      };

      const nativePerformance = globalThis.performance || null;
      const observers = new Set();
      const now = () => nativePerformance?.now?.() ?? Date.now();
      function publishEntry(entry) {
        for (const observer of observers) {
          if (!observer._entryTypes.has(entry.entryType)) continue;
          observer._records.push(entry);
          if (observer._scheduled) continue;
          observer._scheduled = true;
          queueMicrotask(() => {
            observer._scheduled = false;
            if (!observer._records.length || !observer._callback) return;
            const records = observer.takeRecords();
            observer._callback({
              getEntries: () => records,
              getEntriesByType: type => records.filter(item => item.entryType === type),
              getEntriesByName: name => records.filter(item => item.name === name)
            }, observer);
          });
        }
      }

      class Histogram {
        constructor(options = {}) {
          this._values = [];
          this._maxSamples = Math.max(1, Number(options.maxSamples) || 10000);
          this._lastDelta = null;
          this.reset();
        }
        record(value) {
          const sample = Number(value);
          if (!Number.isFinite(sample) || sample < 0) throw new RangeError('Histogram values must be finite non-negative numbers.');
          this._values.push(sample);
          if (this._values.length > this._maxSamples) this._values.shift();
          this.min = this.count ? Math.min(this.min, sample) : sample;
          this.max = Math.max(this.max, sample);
          this.count++;
          this.sum += sample;
          const delta = sample - this.mean;
          this.mean += delta / this.count;
          this._m2 += delta * (sample - this.mean);
          this.stddev = Math.sqrt(this._m2 / this.count);
        }
        recordDelta() {
          const current = now() * 1e6;
          if (this._lastDelta !== null) this.record(Math.max(0, current - this._lastDelta));
          this._lastDelta = current;
        }
        reset() {
          this._values = [];
          this.min = 0;
          this.max = 0;
          this.mean = 0;
          this.stddev = 0;
          this.count = 0;
          this.sum = 0;
          this._m2 = 0;
          this._lastDelta = null;
        }
        percentile(percentile) {
          if (!this._values.length) return 0;
          const sorted = this._values.slice().sort((a, b) => a - b);
          const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(Number(percentile) / 100 * sorted.length) - 1));
          return sorted[index];
        }
        percentileBigInt(percentile) { return BigInt(Math.max(0, Math.floor(this.percentile(percentile)))); }
        get percentiles() {
          const result = new Map();
          for (let value = 0; value <= 100; value++) result.set(value, this.percentile(value));
          return result;
        }
        get percentilesBigInt() {
          const result = new Map();
          for (let value = 0; value <= 100; value++) result.set(value, this.percentileBigInt(value));
          return result;
        }
        get percentileBigIntMap() { return this.percentilesBigInt; }
      }

      class PerformanceObserver {
        constructor(callback) {
          if (typeof callback !== 'function') throw new TypeError('PerformanceObserver callback must be a function.');
          this._callback = callback;
          this._entryTypes = new Set();
          this._records = [];
          this._scheduled = false;
        }
        observe(options = {}) {
          if (Array.isArray(options.entryTypes)) this._entryTypes = new Set(options.entryTypes);
          else if (options.type) this._entryTypes = new Set([options.type]);
          else throw new TypeError('PerformanceObserver.observe() requires type or entryTypes.');
          observers.add(this);
        }
        disconnect() {
          observers.delete(this);
          this._records.length = 0;
          this._entryTypes.clear();
        }
        takeRecords() {
          const records = this._records.slice();
          this._records.length = 0;
          return records;
        }
      }
      PerformanceObserver.supportedEntryTypes = ['function', 'measure', 'mark'];

      const performanceApi = Object.create(null);
      performanceApi.now = now;
      performanceApi.timeOrigin = nativePerformance?.timeOrigin ?? Date.now() - now();
      for (const method of ['getEntries','getEntriesByType','getEntriesByName','toJSON']) {
        if (typeof nativePerformance?.[method] === 'function') {
          performanceApi[method] = nativePerformance[method].bind(nativePerformance);
        }
      }
      performanceApi.mark = function(name, options) {
        if (typeof nativePerformance?.mark !== 'function') throw new Error('performance.mark() is unavailable.');
        const entry = nativePerformance.mark(name, options);
        publishEntry(entry);
        return entry;
      };
      performanceApi.measure = function(name, startOrOptions, endMark) {
        if (typeof nativePerformance?.measure !== 'function') throw new Error('performance.measure() is unavailable.');
        const entry = nativePerformance.measure(name, startOrOptions, endMark);
        publishEntry(entry);
        return entry;
      };
      performanceApi.clearMarks = name => nativePerformance?.clearMarks?.(name);
      performanceApi.clearMeasures = name => nativePerformance?.clearMeasures?.(name);
      performanceApi.timerify = function(fn, options = {}) {
        if (typeof fn !== 'function') throw new TypeError('The "fn" argument must be of type function.');
        const histogram = options.histogram;
        function record(startTime, error) {
          const duration = Math.max(0, now() - startTime);
          histogram?.record?.(duration * 1e6);
          publishEntry({
            name: fn.name || '<anonymous>',
            entryType: 'function',
            startTime,
            duration,
            detail: error ? { error } : null,
            toJSON() {
              return {
                name: this.name, entryType: this.entryType,
                startTime: this.startTime, duration: this.duration, detail: this.detail
              };
            }
          });
        }
        return function(...args) {
          const startTime = now();
          let result;
          try { result = Reflect.apply(fn, this, args); }
          catch (error) { record(startTime, error); throw error; }
          if (result && typeof result.then === 'function') {
            return Promise.resolve(result).then(
              value => { record(startTime); return value; },
              error => { record(startTime, error); throw error; }
            );
          }
          record(startTime);
          return result;
        };
      };
      performanceApi.eventLoopUtilization = function() {
        const error = new Error('eventLoopUtilization() is not measurable in the browser runtime.');
        error.code = 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM';
        throw error;
      };

      polyfills.perf_hooks = {
        performance: performanceApi,
        PerformanceObserver,
        PerformanceEntry: globalThis.PerformanceEntry,
        PerformanceMark: globalThis.PerformanceMark,
        PerformanceMeasure: globalThis.PerformanceMeasure,
        monitorEventLoopDelay() {
          const error = new Error('monitorEventLoopDelay() is unavailable in the browser runtime.');
          error.code = 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM';
          throw error;
        },
        createHistogram: options => new Histogram(options),
        constants: {
          NODE_PERFORMANCE_GC_MAJOR: 4,
          NODE_PERFORMANCE_GC_MINOR: 1,
          NODE_PERFORMANCE_GC_INCREMENTAL: 8,
          NODE_PERFORMANCE_GC_WEAKCB: 16,
          NODE_PERFORMANCE_GC_FLAGS_NO: 0,
          NODE_PERFORMANCE_GC_FLAGS_CONSTRUCT_RETAINED: 2,
          NODE_PERFORMANCE_GC_FLAGS_FORCED: 4,
          NODE_PERFORMANCE_GC_FLAGS_SYNCHRONOUS_PHANTOM_PROCESSING: 8,
          NODE_PERFORMANCE_GC_FLAGS_ALL_AVAILABLE_GARBAGE: 16,
          NODE_PERFORMANCE_GC_FLAGS_ALL_EXTERNAL_MEMORY: 32,
          NODE_PERFORMANCE_GC_FLAGS_SCHEDULE_IDLE: 64
        }
      };

      const http = polyfills.http;
      if (http) {
        const TOKEN = new RegExp("^[!#$%&'*+.^_|~0-9A-Za-z-]+$");
        http.maxHeaderSize ||= 16384;
        http.validateHeaderName ||= function(name) {
          if (typeof name !== 'string' || !TOKEN.test(name.replace(/\x60/g, 'A'))) {
            const error = new TypeError('Header name must be a valid HTTP token ["' + name + '"]');
            error.code = 'ERR_INVALID_HTTP_TOKEN';
            error.field = name;
            throw error;
          }
        };
        http.validateHeaderValue ||= function(name, value) {
          if (value === undefined) {
            const error = new TypeError('The "' + name + '" header content must not be undefined');
            error.code = 'ERR_HTTP_INVALID_HEADER_VALUE';
            error.field = name;
            throw error;
          }
          const values = Array.isArray(value) ? value : [value];
          for (const item of values) {
            const textValue = String(item);
            if (/[\u0000-\u0008\u000A-\u001F\u007F]/.test(textValue)) {
              const error = new TypeError('Invalid value "' + textValue + '" for header "' + name + '"');
              error.code = 'ERR_INVALID_CHAR';
              error.field = name;
              throw error;
            }
          }
        };
        const response = http.ServerResponse?.prototype;
        if (response) {
          const setHeader = response.setHeader;
          response.setHeader = function(name, value) {
            http.validateHeaderName(name);
            http.validateHeaderValue(name, value);
            return setHeader.call(this, name, value);
          };
          const writeHead = response.writeHead;
          response.writeHead = function(statusCode, statusMessage, headers) {
            const supplied = typeof statusMessage === 'object' ? statusMessage : headers;
            if (supplied) {
              for (const [name, value] of Object.entries(supplied)) {
                http.validateHeaderName(name);
                http.validateHeaderValue(name, value);
              }
            }
            return writeHead.call(this, statusCode, statusMessage, headers);
          };
        }
      }
    })();


    // Provide Node-style fs.globSync() and async-iterable fs.glob() for workspaces.
    (function addFilesystemGlob() {
      const fs = polyfills.fs;
      const path = polyfills.path;

      function escapeRegex(value) {
        return value.replace(/[|\\{}()[\]^$+?.]/g, '\\$&');
      }
      function splitBraceAlternatives(value) {
        const parts = [];
        let depth = 0;
        let start = 0;
        for (let index = 0; index < value.length; index++) {
          if (value[index] === '{') depth++;
          else if (value[index] === '}') depth--;
          else if (value[index] === ',' && depth === 0) {
            parts.push(value.slice(start, index));
            start = index + 1;
          }
        }
        parts.push(value.slice(start));
        return parts;
      }
      function compileGlob(pattern) {
        let source = '^';
        for (let index = 0; index < pattern.length; index++) {
          const character = pattern[index];
          if (character === '*') {
            if (pattern[index + 1] === '*') {
              index++;
              if (pattern[index + 1] === '/') {
                index++;
                source += '(?:.*/)?';
              } else source += '.*';
            } else source += '[^/]*';
            continue;
          }
          if (character === '?') {
            source += '[^/]';
            continue;
          }
          if (character === '[') {
            const close = pattern.indexOf(']', index + 1);
            if (close > index + 1) {
              let range = pattern.slice(index + 1, close);
              if (range[0] === '!') range = '^' + range.slice(1);
              source += '[' + range.replace(/\\/g, '\\\\') + ']';
              index = close;
            } else source += '\\[';
            continue;
          }
          if (character === '{') {
            let depth = 0;
            let close = -1;
            for (let cursor = index; cursor < pattern.length; cursor++) {
              if (pattern[cursor] === '{') depth++;
              else if (pattern[cursor] === '}' && --depth === 0) { close = cursor; break; }
            }
            if (close > index) {
              const alternatives = splitBraceAlternatives(pattern.slice(index + 1, close))
                .map(item => compileGlob(item).source.replace(/^\\^|\$$/g, ''));
              source += '(?:' + alternatives.join('|') + ')';
              index = close;
            } else source += '\\{';
            continue;
          }
          source += escapeRegex(character);
        }
        source += '$';
        return new RegExp(source);
      }

      function normalizeGlobList(value) {
        if (value == null) return [];
        return Array.isArray(value) ? value.map(String) : [String(value)];
      }

      fs.globSync = function(pattern, options = {}) {
        const patterns = normalizeGlobList(pattern);
        if (!patterns.length) return [];
        if (patterns.some(value => value.includes('\\0'))) throw new TypeError('Glob patterns must not contain null bytes.');
        const cwd = path.resolve(options.cwd || globalThis.process?.cwd?.() || '/');
        const matchers = patterns.map(value => {
          const absolutePattern = path.isAbsolute(value) ? path.normalize(value) : path.normalize(path.join(cwd, value));
          return {
            absolute: path.isAbsolute(value),
            source: value,
            regex: compileGlob((path.isAbsolute(value) ? absolutePattern : path.normalize(value)).replace(/\\/g, '/')),
            hasExplicitDot: absolutePattern.split('/').some(part => part.startsWith('.') && part.length > 1)
          };
        });
        const ignoreMatchers = normalizeGlobList(options.exclude || options.ignore).map(value =>
          compileGlob((path.isAbsolute(value) ? value : path.join(cwd, value)).replace(/\\/g, '/'))
        );
        const matches = [];
        const visited = new Set();
        const walk = directory => {
          const absoluteDirectory = path.resolve(directory);
          if (visited.has(absoluteDirectory)) return;
          visited.add(absoluteDirectory);
          const entries = fs.readdirSync(absoluteDirectory, { withFileTypes: true });
          for (const entry of entries) {
            const absolutePath = path.resolve(absoluteDirectory, entry.name);
            const relativePath = path.relative(cwd, absolutePath).replace(/\\/g, '/');
            const normalizedAbsolute = absolutePath.replace(/\\/g, '/');
            const isDirectory = entry.isDirectory();
            const candidate = options.absolute ? normalizedAbsolute : relativePath;
            const hidden = relativePath.split('/').some(part => part.startsWith('.') && part.length > 1);
            const dotAllowed = options.dot === true || matchers.some(item => item.hasExplicitDot);
            const excluded = typeof options.exclude === 'function'
              ? options.exclude(candidate)
              : ignoreMatchers.some(regex => regex.test(normalizedAbsolute));
            const matched = matchers.some(item => item.regex.test(
              item.absolute ? normalizedAbsolute : relativePath
            ));
            if (!excluded && matched && (!hidden || dotAllowed) && (!options.nodir || !isDirectory)) {
              if (options.withFileTypes) {
                matches.push({
                  name: entry.name,
                  parentPath: options.absolute ? path.dirname(absolutePath) : path.dirname(relativePath),
                  path: options.absolute ? path.dirname(absolutePath) : path.dirname(relativePath),
                  isFile: () => entry.isFile(),
                  isDirectory: () => entry.isDirectory(),
                  isBlockDevice: () => false,
                  isCharacterDevice: () => false,
                  isSymbolicLink: () => entry.isSymbolicLink?.() || false,
                  isFIFO: () => false,
                  isSocket: () => false
                });
              } else matches.push(candidate);
            }
            if (isDirectory && !excluded) walk(absolutePath);
          }
        };
        walk(cwd);
        matches.sort((left, right) => {
          const a = typeof left === 'string' ? left : path.join(left.parentPath, left.name);
          const b = typeof right === 'string' ? right : path.join(right.parentPath, right.name);
          return a.localeCompare(b, undefined, { numeric: true });
        });
        return matches;
      };

      fs.glob = function(pattern, options = {}) {
        const matches = fs.globSync(pattern, options);
        return {
          async *[Symbol.asyncIterator]() {
            for (const match of matches) yield match;
          }
        };
      };
      fs.promises.glob = function(pattern, options = {}) {
        return fs.glob(pattern, options);
      };
    })();


    // Apply Node HTTP header validation to outgoing ClientRequest instances too.
    (function validateOutgoingHttpHeaders() {
      const http = polyfills.http;
      const https = polyfills.https;
      if (!http?.request || !http.validateHeaderName || !http.validateHeaderValue) return;
      const marker = Symbol.for('watermelonkatanadevs.httpHeaderValidation');
      function patchRequest(request) {
        if (!request || typeof request.setHeader !== 'function') return request;
        const prototype = Object.getPrototypeOf(request);
        if (prototype && !prototype[marker]) {
          const originalSetHeader = prototype.setHeader;
          prototype.setHeader = function(name, value) {
            http.validateHeaderName(name);
            http.validateHeaderValue(name, value);
            return originalSetHeader.call(this, name, value);
          };
          prototype.appendHeader ||= function(name, value) {
            http.validateHeaderName(name);
            http.validateHeaderValue(name, value);
            const existing = this.getHeader(name);
            return this.setHeader(name, existing === undefined
              ? value
              : (Array.isArray(existing) ? existing.concat(value) : [existing].concat(value)));
          };
          prototype.getHeaderNames ||= function() {
            return Object.keys(this.getHeaders?.() || {});
          };
          prototype.hasHeader ||= function(name) {
            return this.getHeader(name) !== undefined;
          };
          prototype[marker] = true;
        }
        return request;
      }
      const originalRequest = http.request;
      http.request = function(...args) {
        return patchRequest(originalRequest.apply(this, args));
      };
      if (typeof http.get === 'function') {
        http.get = function(...args) {
          const request = http.request(...args);
          request.end();
          return request;
        };
      }
      if (https) {
        https.request = http.request;
        https.get = http.get;
      }
    })();


    // Finish Node Buffer typed-array conversion and integer read/write methods.
    (function completeBufferNumerics() {
      const BufferClass = polyfills.buffer.Buffer;
      const originalFrom = BufferClass.from.bind(BufferClass);

      BufferClass.from = function(value, encodingOrOffset, length) {
        if (ArrayBuffer.isView(value)) {
          if (value instanceof DataView) return originalFrom(new Uint8Array(0));
          return originalFrom(Uint8Array.from(value));
        }
        return originalFrom(value, encodingOrOffset, length);
      };

      function checkRange(buffer, offset, byteLength) {
        if (!Number.isInteger(offset) || offset < 0 || offset + byteLength > buffer.length) {
          throw new RangeError('The value of "offset" is out of range. It must be >= 0 and <= ' + Math.max(0, buffer.length - byteLength) + '. Received ' + offset);
        }
      }
      function checkByteLength(byteLength, maximum = 6) {
        if (!Number.isInteger(byteLength) || byteLength < 1 || byteLength > maximum) {
          throw new RangeError('The "byteLength" argument must be between 1 and ' + maximum + '. Received ' + byteLength);
        }
      }
      function checkUnsigned(value, byteLength) {
        const number = Number(value);
        const maximum = 2 ** (byteLength * 8) - 1;
        if (!Number.isInteger(number) || number < 0 || number > maximum) {
          throw new RangeError('The value of "value" is out of range. It must be >= 0 and <= ' + maximum + '. Received ' + value);
        }
        return number;
      }
      function checkSigned(value, byteLength) {
        const number = Number(value);
        const limit = 2 ** (byteLength * 8 - 1);
        if (!Number.isInteger(number) || number < -limit || number >= limit) {
          throw new RangeError('The value of "value" is out of range. It must be >= ' + (-limit) + ' and < ' + limit + '. Received ' + value);
        }
        return number;
      }

      BufferClass.prototype.readUIntLE = function(offset, byteLength) {
        checkByteLength(byteLength);
        checkRange(this, offset, byteLength);
        let value = 0;
        for (let index = byteLength - 1; index >= 0; index--) value = value * 256 + this[offset + index];
        return value;
      };
      BufferClass.prototype.readUIntBE = function(offset, byteLength) {
        checkByteLength(byteLength);
        checkRange(this, offset, byteLength);
        let value = 0;
        for (let index = 0; index < byteLength; index++) value = value * 256 + this[offset + index];
        return value;
      };
      BufferClass.prototype.readIntLE = function(offset, byteLength) {
        const value = this.readUIntLE(offset, byteLength);
        const limit = 2 ** (byteLength * 8 - 1);
        return value >= limit ? value - 2 ** (byteLength * 8) : value;
      };
      BufferClass.prototype.readIntBE = function(offset, byteLength) {
        const value = this.readUIntBE(offset, byteLength);
        const limit = 2 ** (byteLength * 8 - 1);
        return value >= limit ? value - 2 ** (byteLength * 8) : value;
      };
      BufferClass.prototype.writeUIntLE = function(value, offset, byteLength) {
        checkByteLength(byteLength);
        checkRange(this, offset, byteLength);
        let number = checkUnsigned(value, byteLength);
        for (let index = 0; index < byteLength; index++) {
          this[offset + index] = number & 255;
          number = Math.floor(number / 256);
        }
        return offset + byteLength;
      };
      BufferClass.prototype.writeUIntBE = function(value, offset, byteLength) {
        checkByteLength(byteLength);
        checkRange(this, offset, byteLength);
        let number = checkUnsigned(value, byteLength);
        for (let index = byteLength - 1; index >= 0; index--) {
          this[offset + index] = number & 255;
          number = Math.floor(number / 256);
        }
        return offset + byteLength;
      };
      BufferClass.prototype.writeIntLE = function(value, offset, byteLength) {
        checkByteLength(byteLength);
        const number = checkSigned(value, byteLength);
        return this.writeUIntLE(number < 0 ? number + 2 ** (byteLength * 8) : number, offset, byteLength);
      };
      BufferClass.prototype.writeIntBE = function(value, offset, byteLength) {
        checkByteLength(byteLength);
        const number = checkSigned(value, byteLength);
        return this.writeUIntBE(number < 0 ? number + 2 ** (byteLength * 8) : number, offset, byteLength);
      };

      if (typeof BigInt === 'function') {
        const readBig = (buffer, offset, littleEndian, signed) => {
          checkRange(buffer, offset, 8);
          let value = 0n;
          if (littleEndian) {
            for (let index = 7; index >= 0; index--) value = (value << 8n) | BigInt(buffer[offset + index]);
          } else {
            for (let index = 0; index < 8; index++) value = (value << 8n) | BigInt(buffer[offset + index]);
          }
          if (signed && (value & (1n << 63n))) value -= 1n << 64n;
          return value;
        };
        const writeBig = (buffer, value, offset, littleEndian, signed) => {
          checkRange(buffer, offset, 8);
          const number = BigInt(value);
          const minimum = signed ? -(1n << 63n) : 0n;
          const maximum = signed ? (1n << 63n) - 1n : (1n << 64n) - 1n;
          if (number < minimum || number > maximum) throw new RangeError('The value of "value" is out of range.');
          let bits = number < 0 ? (1n << 64n) + number : number;
          if (littleEndian) {
            for (let index = 0; index < 8; index++) {
              buffer[offset + index] = Number(bits & 255n);
              bits >>= 8n;
            }
          } else {
            for (let index = 7; index >= 0; index--) {
              buffer[offset + index] = Number(bits & 255n);
              bits >>= 8n;
            }
          }
          return offset + 8;
        };
        BufferClass.prototype.readBigUInt64LE = function(offset = 0) { return readBig(this, offset, true, false); };
        BufferClass.prototype.readBigUInt64BE = function(offset = 0) { return readBig(this, offset, false, false); };
        BufferClass.prototype.readBigInt64LE = function(offset = 0) { return readBig(this, offset, true, true); };
        BufferClass.prototype.readBigInt64BE = function(offset = 0) { return readBig(this, offset, false, true); };
        BufferClass.prototype.writeBigUInt64LE = function(value, offset = 0) { return writeBig(this, value, offset, true, false); };
        BufferClass.prototype.writeBigUInt64BE = function(value, offset = 0) { return writeBig(this, value, offset, false, false); };
        BufferClass.prototype.writeBigInt64LE = function(value, offset = 0) { return writeBig(this, value, offset, true, true); };
        BufferClass.prototype.writeBigInt64BE = function(value, offset = 0) { return writeBig(this, value, offset, false, true); };
        BufferClass.prototype.readBigUint64LE = BufferClass.prototype.readBigUInt64LE;
        BufferClass.prototype.readBigUint64BE = BufferClass.prototype.readBigUInt64BE;
        BufferClass.prototype.writeBigUint64LE = BufferClass.prototype.writeBigUInt64LE;
        BufferClass.prototype.writeBigUint64BE = BufferClass.prototype.writeBigUInt64BE;
      }

      BufferClass.prototype.readUint8 = BufferClass.prototype.readUInt8;
      BufferClass.prototype.writeUint8 = BufferClass.prototype.writeUInt8;
      for (const size of [16,32]) {
        for (const endian of ['LE','BE']) {
          const suffix = String(size) + endian;
          BufferClass.prototype['readUint' + suffix] = BufferClass.prototype['readUInt' + suffix];
          BufferClass.prototype['writeUint' + suffix] = BufferClass.prototype['writeUInt' + suffix];
        }
      }
    })();


    // Register Node built-in subpath imports against their implemented modules.
    (function registerBuiltinSubpaths() {
      polyfills['fs/promises'] = polyfills.fs.promises;
      polyfills['stream/promises'] = polyfills.stream.promises;
      polyfills['stream/web'] ||= {
        ReadableStream: globalThis.ReadableStream,
        WritableStream: globalThis.WritableStream,
        TransformStream: globalThis.TransformStream,
        ByteLengthQueuingStrategy: globalThis.ByteLengthQueuingStrategy,
        CountQueuingStrategy: globalThis.CountQueuingStrategy,
        ReadableStreamDefaultReader: globalThis.ReadableStreamDefaultReader,
        WritableStreamDefaultWriter: globalThis.WritableStreamDefaultWriter
      };
      polyfills['timers/promises'] ||= polyfills.timers.promises;
      polyfills['dns/promises'] ||= polyfills.dns.promises;
      polyfills['path/posix'] ||= polyfills.path.posix || polyfills.path;
      polyfills['path/win32'] ||= polyfills.path.win32;
      polyfills['util/types'] = polyfills.util.types;
      polyfills['assert/strict'] = polyfills.assert.strict || polyfills.assert;
      if (polyfills.module) polyfills.module.builtinModules = Object.keys(polyfills);
    })();

    // --- Node Module Resolver System ---

    const moduleCache = new Map(); // Canonical path -> { exports, loaded: boolean, moduleObj }
    const specifierMap = new Map(); // Key: "parentDir|specifier" -> Resolved Canonical Path
    const preloadErrors = new Map(); // Key: "parentDir|specifier" -> original preload failure

    /**
     * Helper to fetch a built-in module polyfill from available global namespaces
     */
    // Private module IDs expose runtime-owned capabilities to extracted
    // polyfills without binding them to globals or nodeExecution's lexical scope.
    const internalRuntimeModules = new Map([
      ['internal/filesystem', runtimeServices.fileSystem],
      ['internal/server-registry', runtimeServices.serverRegistry]
    ]);

    function getBuiltinPolyfill(specifier) {
      // Resolve private runtime capabilities before public Node built-ins.
      const cleanSpecifier = specifier.startsWith('node:') ? specifier.slice(5) : specifier;
      const internalModule = internalRuntimeModules.get(cleanSpecifier);
      if (internalModule) return internalModule;

      if (typeof polyfills !== 'undefined' && polyfills[cleanSpecifier]) {
        return polyfills[cleanSpecifier];
      }
      if (typeof globalThis !== 'undefined' && globalThis.polyfills && globalThis.polyfills[cleanSpecifier]) {
        return globalThis.polyfills[cleanSpecifier];
      }
      return null;
    }

    function normalizePath(path) {
      const parts = path.split('/').filter(Boolean);
      const stack = [];
      for (const part of parts) {
        if (part === '.') continue;
        if (part === '..') {
          stack.pop();
        } else {
          stack.push(part);
        }
      }
      return '/' + stack.join('/');
    }

    function dirname(filePath) {
      const normalized = normalizePath(filePath);
      const lastIndex = normalized.lastIndexOf('/');
      if (lastIndex <= 0) return '/';
      return normalized.substring(0, lastIndex);
    }

    function joinPaths(...parts) {
      return normalizePath(parts.join('/'));
    }

    /**
     * File System Reader over JSZip
     */
    async function resolveZipPath(absolutePath) {
      const filesystem = runtimeServices.fileSystem.instance;
      if (!filesystem) throw new Error("FileSystem not found on globalThis.fileSystem.");

      const root = String(runtimeServices.fileSystem.rootfolder)
        .replace(/^\/+|\/+$/g,'');

      let virtualPath = normalizePath(String(absolutePath || '/'));
      let relativePath = virtualPath.replace(/^\/+/,'');
      let physicalPath = relativePath;

      if (root && !physicalPath.startsWith(root + '/') && physicalPath !== root) {
        physicalPath = `${root}/${physicalPath}`;
      }

      const candidates = [
        physicalPath,
        `${physicalPath}.mjs`,
        `${physicalPath}.js`,
        `${physicalPath}.cjs`,
        `${physicalPath}.json`
      ];

      for (const candidate of candidates) {
        if (!filesystem.existsSync(candidate)) continue;

        // Package names commonly resolve to directories (for example,
        // node_modules/express). Do not return a directory as a module file:
        // continue to package.json/main and index.js resolution below.
        const isDirectory = typeof filesystem.isDirectorySync === 'function' &&
          filesystem.isDirectorySync(candidate);
        if (isDirectory) continue;

        let resolvedPath = candidate;

        if (root && candidate.startsWith(root + '/')) {
          resolvedPath = candidate.slice(root.length + 1);
        }

        return {
          zipPath: candidate,
          resolvedPath: '/' + resolvedPath.replace(/^\/+/,'')
        };
      }

      // Package resolution
      const packagePath = `${physicalPath}/package.json`;

      if (filesystem.existsSync(packagePath)) {
        try {
          const pkgJson = JSON.parse(
            filesystem.readFileSync(packagePath,'utf8')
          );

          const mainFile = pkgJson.main || 'index.js';

          const packageResult = await resolveZipPath(
            joinPaths(virtualPath,mainFile)
          );

          if (packageResult) return packageResult;
        } catch (e) {
          console.log('[resolveZipPath] package.json error:',packagePath,e);
        }
      }

      // Directory fallback
      const indexPath = `${physicalPath}/index.js`;

      if (filesystem.existsSync(indexPath)) {
        let resolvedPath = indexPath;

        if (root && indexPath.startsWith(root + '/')) {
          resolvedPath = indexPath.slice(root.length + 1);
        }

        return {
          zipPath: indexPath,
          resolvedPath: '/' + resolvedPath.replace(/^\/+/,'')
        };
      }

      return null;
    }

    /**
     * Resolves specifiers to canonical ZIP paths or built-ins
     */
    async function lookupFileInZip(moduleSpecifier, parentDir) {
      const builtin = getBuiltinPolyfill(moduleSpecifier);
      if (builtin) {
        return { isBuiltin: true, exports: builtin };
      }

      let targetPath = '';

      if (moduleSpecifier.startsWith('.') || moduleSpecifier.startsWith('/')) {
        targetPath = moduleSpecifier.startsWith('/')
          ? moduleSpecifier
          : joinPaths(parentDir, moduleSpecifier);

        const resolved = await resolveZipPath(targetPath);
        if (resolved) return resolved;
      } else {
        let currentLookupDir = parentDir;
        while (currentLookupDir) {
          targetPath = joinPaths(currentLookupDir, 'node_modules', moduleSpecifier);
          const resolved = await resolveZipPath(targetPath);
          if (resolved) return resolved;

          if (currentLookupDir === '/') break;
          currentLookupDir = dirname(currentLookupDir);
        }
      }

      throw new Error(`Cannot find module '${moduleSpecifier}' required from '${parentDir}'`);
    }

    // --- ES Module Support -------------------------------------------------
    // Mirrors the browser emulator's Acorn/Astring module rewriting model, but
    // resolves modules from the virtual filesystem instead of network URLs.

    const esmModuleRecords = new Map(); // canonical path -> { namespace, loading, promise }
    let esmImportCounter = 0;

    function getModuleTooling() {
      const ac = globalThis.acorn;
      const as = globalThis.astring;
      if (!ac || typeof ac.parse !== 'function' || !as || typeof as.generate !== 'function') {
        throw new Error('ES module support requires the Acorn and Astring parser runtimes.');
      }
      return { acorn: ac, astring: as };
    }

    function getPatternNames(pattern, names = []) {
      if (!pattern) return names;
      if (pattern.type === 'Identifier') {
        if (!names.includes(pattern.name)) names.push(pattern.name);
      } else if (pattern.type === 'ObjectPattern') {
        for (const prop of pattern.properties || []) {
          if (prop.type === 'RestElement') getPatternNames(prop.argument, names);
          else getPatternNames(prop.value || prop.argument, names);
        }
      } else if (pattern.type === 'ArrayPattern') {
        for (const element of pattern.elements || []) if (element) getPatternNames(element, names);
      } else if (pattern.type === 'RestElement') {
        getPatternNames(pattern.argument, names);
      } else if (pattern.type === 'AssignmentPattern') {
        getPatternNames(pattern.left, names);
      }
      return names;
    }

    function makeSafeModuleSnippet(code) {
      const { acorn } = getModuleTooling();
      const parsed = acorn.parse(code, {
        ecmaVersion: 'latest',
        allowAwaitOutsideFunction: true,
        sourceType: 'script'
      });
      return parsed.body.length === 1 ? parsed.body[0] : { type: 'BlockStatement', body: parsed.body };
    }

    function transformModuleNode(node) {
      if (!node || typeof node !== 'object') return node;

      if (node.type === 'ImportExpression') {
        node.type = 'CallExpression';
        node.callee = { type: 'Identifier', name: '__importModule' };
        node.arguments = [transformModuleNode(node.source)];
        delete node.source;
        return node;
      }

      if (node.type === 'MetaProperty' &&
          node.meta?.name === 'import' &&
          node.property?.name === 'meta') {
        return {
          type: 'MemberExpression',
          object: { type: 'Identifier', name: '__importModule' },
          property: { type: 'Identifier', name: 'meta' },
          computed: false,
          optional: false
        };
      }

      for (const key of Object.keys(node)) {
        if (key === 'parent' || key === 'start' || key === 'end' || key === 'loc') continue;
        const child = node[key];
        if (Array.isArray(child)) {
          child.forEach((item, i) => {
            if (item && typeof item === 'object' && item.type) child[i] = transformModuleNode(item);
          });
        } else if (child && typeof child === 'object' && child.type) {
          node[key] = transformModuleNode(child);
        }
      }
      return node;
    }

    function transformESModuleSource(sourceCode) {
      const { acorn, astring } = getModuleTooling();
      let ast = acorn.parse(sourceCode, {
        ecmaVersion: 'latest',
        sourceType: 'module',
        allowAwaitOutsideFunction: true
      });

      const newBody = [];
      for (const originalNode of ast.body) {
        const node = transformModuleNode(originalNode);

        if (node.type === 'ImportDeclaration') {
          const source = JSON.stringify(node.source.value);
          const importId = `__esmImport_${++esmImportCounter}`;
          const specifiers = node.specifiers || [];

          if (!specifiers.length) {
            newBody.push(makeSafeModuleSnippet(`await __importModule(${source});`));
            continue;
          }

          const statements = [`const ${importId} = await __importModule(${source});`];
          let namespaceImported = false;
          for (const spec of specifiers) {
            if (spec.type === 'ImportNamespaceSpecifier') {
              statements.push(`const ${spec.local.name} = ${importId};`);
              namespaceImported = true;
            } else if (spec.type === 'ImportDefaultSpecifier') {
              statements.push(`const ${spec.local.name} = ${importId}.default;`);
            } else if (spec.type === 'ImportSpecifier') {
              const imported = JSON.stringify(spec.imported.name || spec.imported.value);
              statements.push(`const ${spec.local.name} = ${importId}[${imported}];`);
            }
          }
          if (namespaceImported && specifiers.length === 1) {
            // The namespace case above already declared the local binding.
          }
          newBody.push(makeSafeModuleSnippet(statements.join('\n')));
          continue;
        }

        if (node.type === 'ExportDefaultDeclaration') {
          const declaration = node.declaration;
          if (declaration.type === 'FunctionDeclaration' || declaration.type === 'ClassDeclaration') {
            const name = declaration.id?.name || '__defaultExport';
            if (!declaration.id) declaration.id = { type: 'Identifier', name };
            newBody.push(declaration);
            newBody.push(makeSafeModuleSnippet(`__exportModule({ default: ${name} });`));
          } else {
            const { astring: gen } = getModuleTooling();
            const expr = gen.generate(declaration);
            newBody.push(makeSafeModuleSnippet(`__exportModule({ default: (${expr}) });`));
          }
          continue;
        }

        if (node.type === 'ExportNamedDeclaration') {
          if (node.declaration) {
            const decl = node.declaration;
            newBody.push(decl);
            if (decl.type === 'VariableDeclaration') {
              const names = [];
              for (const d of decl.declarations || []) getPatternNames(d.id, names);
              if (names.length) newBody.push(makeSafeModuleSnippet(`__exportModule({ ${names.map(n => `${JSON.stringify(n)}: ${n}`).join(', ')} });`));
            } else if (decl.type === 'FunctionDeclaration' || decl.type === 'ClassDeclaration') {
              if (decl.id?.name) newBody.push(makeSafeModuleSnippet(`__exportModule({ ${JSON.stringify(decl.id.name)}: ${decl.id.name} });`));
            }
            continue;
          }

          if (node.specifiers?.length) {
            if (node.source) {
              const source = JSON.stringify(node.source.value);
              const importId = `__esmReexport_${++esmImportCounter}`;
              const mappings = node.specifiers.map(spec => `${JSON.stringify(spec.exported.name || spec.exported.value)}: ${importId}[${JSON.stringify(spec.local.name || spec.local.value)}]`).join(', ');
              newBody.push(makeSafeModuleSnippet(`const ${importId} = await __importModule(${source});\n__exportModule({ ${mappings} });`));
            } else {
              const mappings = node.specifiers.map(spec => `${JSON.stringify(spec.exported.name || spec.exported.value)}: ${spec.local.name || spec.local.value}`).join(', ');
              newBody.push(makeSafeModuleSnippet(`__exportModule({ ${mappings} });`));
            }
          }
          continue;
        }

        if (node.type === 'ExportAllDeclaration') {
          const source = JSON.stringify(node.source.value);
          const importId = `__esmStar_${++esmImportCounter}`;
          if (node.exported) {
            const name = node.exported.name || node.exported.value;
            newBody.push(makeSafeModuleSnippet(`const ${name} = await __importModule(${source});\n__exportModule({ ${JSON.stringify(name)}: ${name} });`));
          } else {
            newBody.push(makeSafeModuleSnippet(`const ${importId} = await __importModule(${source});\n__exportModule(${importId});`));
          }
          continue;
        }

        newBody.push(node);
      }

      ast.body = newBody;
      return astring.generate(ast);
    }

    async function packageTypeFor(filePath) {
      let dir = dirname(filePath);
      while (true) {
        try {
          const pkg = await resolveZipPath(joinPaths(dir, 'package.json'));
          if (pkg?.zipPath) {
            const raw = runtimeServices.fileSystem.instance.readFileSync(pkg.zipPath, 'utf8');
            const parsed = JSON.parse(raw || '{}');
            if (parsed && typeof parsed.type === 'string') return parsed.type;
          }
        } catch (_) {}
        if (dir === '/') break;
        dir = dirname(dir);
      }
      return null;
    }

    async function isESModulePath(filePath) {
      const normalized = normalizePath(filePath);
      if (/\.mjs$/i.test(normalized)) return true;
      if (/\.cjs$/i.test(normalized)) return false;
      if (/\.js$/i.test(normalized)) return (await packageTypeFor(normalized)) === 'module';
      return false;
    }

    function namespaceFromExports(value) {
      const namespace = { default: value };
      if (value && (typeof value === 'object' || typeof value === 'function')) {
        for (const key of Object.keys(value)) {
          if (!(key in namespace)) namespace[key] = value[key];
        }
      }
      return namespace;
    }

    async function importModuleFrom(fileSpecifier, parentFilePath) {
      const parentDir = dirname(parentFilePath);
      const location = await lookupFileInZip(fileSpecifier, parentDir);

      if (location.isBuiltin) return namespaceFromExports(location.exports);

      const resolvedPath = location.resolvedPath;
      const existing = esmModuleRecords.get(resolvedPath);
      if (existing) return existing.loading ? existing.namespace : existing.promise;

      if (resolvedPath.endsWith('.json')) {
        const raw = runtimeServices.fileSystem.instance.readFileSync(location.zipPath, 'utf8');
        const parsed = JSON.parse(raw);
        const namespace = { default: parsed };
        const promise = Promise.resolve(namespace);
        esmModuleRecords.set(resolvedPath, { namespace, loading: false, promise });
        return namespace;
      }

      const esm = await isESModulePath(resolvedPath);
      if (!esm) {
        await preloadModule(fileSpecifier, parentFilePath);
        const commonjs = executeModuleSync(resolvedPath);
        const namespace = namespaceFromExports(commonjs);
        const promise = Promise.resolve(namespace);
        esmModuleRecords.set(resolvedPath, { namespace, loading: false, promise });
        return namespace;
      }

      const namespace = {};
      const record = { namespace, loading: true, promise: null };
      esmModuleRecords.set(resolvedPath, record);

      const rawSource = runtimeServices.fileSystem.instance.readFileSync(location.zipPath, 'utf8');
      // Preserve compatibility for occasional CommonJS-style requires embedded in ESM.
      for (const specifier of extractRequireSpecifiers(rawSource)) {
        try { await preloadModule(specifier, resolvedPath); } catch (_) {}
      }

      const transformed = transformESModuleSource(rawSource);
      const requireSync = createRequireSync(resolvedPath);
      const processForModule = {
        env: ENV_SETTINGS,
        cwd: () => nodeEmulator.cwd || '/',
        chdir: path => {
          const target = resolveWorkingPath(path);
          if (!directoryExists(target)) throw new Error(`chdir: no such directory: ${path}`);
          const previous = nodeEmulator.cwd || '/';
          nodeEmulator.previousCwd = previous;
          nodeEmulator.cwd = target;
          ENV_SETTINGS.PWD = target;
          ENV_SETTINGS.OLDPWD = previous;
        },
        nextTick: (cb, ...args) => setTimeout(() => cb(...args), 0),
        env: ENV_SETTINGS,
        platform: 'browser'
      };

      const importMeta = {
        url: new URL(resolvedPath.replace(/^\//, ''), CURRENT_PAGE_URL).href,
        resolve(specifier) {
          const candidate = String(specifier || '');
          try { return new URL(candidate, importMeta.url).href; } catch (_) { return candidate; }
        }
      };

      const __importModule = specifier => importModuleFrom(String(specifier), resolvedPath);
      __importModule.meta = importMeta;
      const __exportModule = exports => Object.assign(namespace, exports || {});

      record.promise = (async () => {
        try {
          const factory = new Function(
            '__importModule', '__exportModule', 'require', 'process', 'global', 'console', 'importMeta',
            `"use strict";\nreturn (async function(){\n${transformed}\n}).call(undefined);\n//# sourceURL=${resolvedPath}`
          );
          await factory(__importModule, __exportModule, requireSync, processForModule, globalThis, safeConsole, importMeta);
          record.loading = false;
          return namespace;
        } catch (error) {
          esmModuleRecords.delete(resolvedPath);
          throw error;
        }
      })();

      return record.promise;
    }

    /**
     * Extract require(...) targets from code via regex scan
     */
    function extractRequireSpecifiers(sourceCode) {
      const requireRegex = /\brequire\s*\(\s*(["'`])(.+?)\1\s*\)/g;
      const specifiers = new Set();
      let match;
      while ((match = requireRegex.exec(sourceCode)) !== null) {
        specifiers.add(match[2]);
      }
      return Array.from(specifiers);
    }

    /**
     * Phase 1: Pre-loader (Asynchronous Depth-First Pre-fetching)
     */
    var wait = t=>new Promise(r=>setTimeout(r,t));
    async function preloadModule(moduleSpecifier, currentFilePath) {
      await wait(0);
      //console.logText(moduleSpecifier,currentFilePath);
      const parentDir = dirname(currentFilePath);
      const location = await lookupFileInZip(moduleSpecifier, parentDir);

      if (location.isBuiltin) {
        return location;
      }

      const resolvedPath = location.resolvedPath;

      // Record mapping so synchronous lookup knows exact target path
      const mapKey = `${parentDir}|${moduleSpecifier}`;
      specifierMap.set(mapKey, resolvedPath);
      preloadErrors.delete(mapKey);

      if (moduleCache.has(resolvedPath)) {
        return location;
      }

      const filesystem = runtimeServices.fileSystem.instance;

      if (resolvedPath.endsWith('.json')) {
        const jsonText = filesystem.readFileSync(location.zipPath, 'utf8');
        const parsedJson = JSON.parse(jsonText);

        moduleCache.set(resolvedPath, {
          exports: parsedJson,
          moduleObj: { exports: parsedJson },
          loaded: true
        });

        return location;
      }

      const rawSource = filesystem.readFileSync(location.zipPath, 'utf8');
      const moduleIsESM = await isESModulePath(resolvedPath);

      // Reserve module container
      const moduleObj = { exports: {} };
      const cachedEntry = {
        exports: moduleObj.exports,
        moduleObj: moduleObj,
        loaded: false,
        rawSource,
        location,
        isESModule: moduleIsESM
      };
      moduleCache.set(resolvedPath, cachedEntry);

      // Recursively pre-fetch child dependencies
      const childSpecifiers = extractRequireSpecifiers(rawSource);
      for (const childSpec of childSpecifiers) {
        const childKey = `${dirname(resolvedPath)}|${childSpec}`;
        try {
          await preloadModule(childSpec, resolvedPath);
          preloadErrors.delete(childKey);
        } catch (e) {
          // Optional/dynamic dependencies may be absent, but keep the reason
          // so a later synchronous require reports the actual resolution error.
          preloadErrors.set(childKey, e);
        }
      }

      return location;
    }

    /**
     * Synchronous require handler used during module execution phase
     */
    function createRequireSync(currentFilePath) {
      return function requireSync(moduleSpecifier) {
        const parentDir = dirname(currentFilePath);

        // 1. Built-in polyfills check
        const builtin = getBuiltinPolyfill(moduleSpecifier);
        if (builtin) {
          return builtin;
        }

        // 2. Direct specifier map lookup
        const mapKey = `${parentDir}|${moduleSpecifier}`;
        const resolvedPath = specifierMap.get(mapKey);

        if (resolvedPath && moduleCache.has(resolvedPath)) {
          const cached = moduleCache.get(resolvedPath);
          if (cached?.isESModule || /\.mjs$/i.test(resolvedPath)) {
            throw new Error(`ERR_REQUIRE_ESM: Cannot synchronously require an ES module '${resolvedPath}'. Use import() instead.`);
          }
          return executeModuleSync(resolvedPath);
        }

        // 3. Fallback direct match search
        if (moduleCache.has(moduleSpecifier)) {
          return executeModuleSync(moduleSpecifier);
        }

        const preloadError = preloadErrors.get(mapKey);
        const detail = preloadError ? ` Preloading failed: ${preloadError.message || preloadError}` : '';
        throw new Error(`[Sync Require Error] Module '${moduleSpecifier}' was not preloaded or found in cache from '${currentFilePath}'.${detail}`);
      };
    }

    /**
     * Phase 2: Synchronous Execution Engine (Robust Debug & Console Binding)
     */
    function executeModuleSync(resolvedPath) {
      const cached = moduleCache.get(resolvedPath);
      if (!cached) {
        throw new Error(`Module ${resolvedPath} not found in memory cache.`);
      }

      if (cached.loaded) {
        return cached.moduleObj.exports !== undefined ? cached.moduleObj.exports : cached.exports;
      }

      // CRITICAL FIX FOR CIRCULAR DEPENDENCIES:
      // Mark as loaded and pre-cache the exports reference BEFORE executing the factory.
      // This allows any circular require() back to this module to receive its exports object mid-execution.
      cached.loaded = true;

      const requireSync = createRequireSync(resolvedPath);
      
      const moduleSource = String(cached.rawSource ?? '') + '\n//# sourceURL=' + String(resolvedPath).replace(/[\r\n]/g, '');
      const factory = new Function(
        'exports',
        'require',
        'module',
        '__filename',
        '__dirname',
        'global',
        'console',
        moduleSource
      );


      const safeConsole = {
        log: function(...args) {
          if (typeof console.logText === 'function') console.logText(`[Node App]`, ...args);
          else console.log(`[Node App]`, ...args);
        },
        logText: function(...args) {
          if (typeof console.logText === 'function') console.logText(`[Node App]`, ...args);
          else console.log(`[Node App]`, ...args);
        },
        error: function(...args) { console.error(`[Node Error ${resolvedPath}]`, ...args); },
        warn: function(...args) { console.warn(`[Node Warn]`, ...args); },
        info: function(...args) { console.info(`[Node Info]`, ...args); },
        dir: (obj) => console.dir(obj),
        time: (label) => console.time(label),
        timeEnd: (label) => console.timeEnd(label),
        assert: (cond, ...args) => { if (!cond) console.assert(cond, ...args); }
      };
      safeConsole.log.apply = safeConsole.log.apply || Function.prototype.apply;

      try {
        factory(
          cached.moduleObj.exports,
          requireSync,
          cached.moduleObj,
          resolvedPath,
          dirname(resolvedPath),
          globalThis,
          safeConsole
        );

        // Deep guard for modules like 'debug' or log-dependent packages
        const exp = cached.moduleObj.exports;
        if (resolvedPath.includes('debug') || typeof exp === 'function') {
          if (typeof exp.log !== 'function') {
            exp.log = safeConsole.log;
          }
        }
        if (exp && typeof exp.default === 'function' && typeof exp.default.log !== 'function') {
          exp.default.log = safeConsole.log;
        }
      } catch (err) {
        if (err && (typeof err === 'object' || typeof err === 'function')) {
          err.modulePath ||= resolvedPath;
          if (err.stack && !String(err.stack).includes(resolvedPath)) {
            err.stack = String(err.stack) + '\n    at module ' + resolvedPath;
          }
        }
        // If execution fails, reset loaded state so it doesn't leave a broken partial export cached permanently
        cached.loaded = false;
        moduleCache.delete(resolvedPath);
        console.error(`[Module Execution Error] at ${resolvedPath}:`, err);
        console.error(err.stack);
        throw err;
      }

      return cached.moduleObj.exports !== undefined ? cached.moduleObj.exports : cached.exports;
    }

    /**
     * Main Entrypoint Interface
     */
    async function requireModule(moduleSpecifier, currentFilePath = '/index.js') {
      const location = await preloadModule(moduleSpecifier, currentFilePath);

      if (location.isBuiltin) {
        return location.exports;
      }

      if (await isESModulePath(location.resolvedPath)) {
        const namespace = await importModuleFrom(moduleSpecifier, currentFilePath);
        return namespace?.default !== undefined && Object.keys(namespace).length === 1
          ? namespace.default
          : namespace;
      }

      return executeModuleSync(location.resolvedPath);
    }

    globalThis.getServer = function(urlObj) {
      // Safely parse your custom domain variable to get the target hostname
      const targetDomainObj = typeof domain !== 'undefined' ? new URL(domain) : null;
      const targetHostname = targetDomainObj ? targetDomainObj.hostname : 'localhost';
      if (urlObj.hostname !== targetHostname) return null;
      const targetPort = targetDomainObj?.port || ((targetDomainObj?.protocol || '') === 'https:' ? '443' : '80');
      if (targetPort && urlObj.port && urlObj.port !== targetPort) return null;

      // Find the active HTTP server.
      // Checks process.env.PORT first, falls back to 443 (as defined in your script), then 3000
      const envPort = typeof process !== 'undefined' && process.env ? process.env.PORT : null;
      const server = serverRegistry.get(String(envPort)) || serverRegistry.get('443') || serverRegistry.get('3000');
      return server;
    };

    globalThis.handleRequest = async function(request,type) {
      let urlObj;
      try { urlObj = new URL(request.url); } catch (e) {
        return null;
      }

      const server = getServer(urlObj);

      if (!server) {
        return null;
      }
      // ==========================================
      // 2. HANDLE STANDARD HTTP/EXPRESS TRAFFIC
      // ==========================================
      return await new Promise(async resolve => {
        const method = request.method || 'GET';
        const headers = request.headers || {};
        let body = null;
        if (request && request.body !== undefined && request.body !== null) {
          if (typeof request.body === 'string') body = request.body;
          else if (request.body instanceof ArrayBuffer) body = new TextDecoder().decode(new Uint8Array(request.body));
          else if (typeof Uint8Array !== 'undefined' && request.body instanceof Uint8Array) body = new TextDecoder().decode(request.body);
          else body = String(request.body);
        }
        
        const requestPath = urlObj.pathname + urlObj.search;
        const req = new polyfills.http.IncomingMessage(requestPath, method, headers, body);

        // When Express handles the response and calls res.end(), resolve the fetch Promise
        const res = new polyfills.http.ServerResponse((result) => {
          resolve(result);
        });
        
        // Emit standard request to the Express app
        server.emit('request', req, res);
      });
    };

    function postSocketEvent(socketBackend, eventName, ...args) {
      const socketId = socketBackend && socketBackend.__socketId;
      if (socketId == null) return;
      try {
        nodeEmulator.dispatchEvent('socket', { socketId, event: eventName, args });
      } catch (_) {}
    }

    globalThis.handleSocket = async function(absoluteUrl, protocols) {
      let urlObj;
      try { urlObj = new URL(absoluteUrl); } catch (e) {
        return null;
      }
      
      const server = getServer(urlObj);

      if (!server) {
        return null;
      }

      let handshakeCompleted = false;
      let upgradeFinished = false;
      const queuedClientFrames = [];

      const mockBackend = {
        sendToClient: function(data) {
          // Server-side ws writes raw HTTP during upgrade and raw RFC6455 frames after it.
          // Never expose the HTTP 101 response as a browser WebSocket message.
          let bytes = null;
          if (typeof data === 'string') {
            bytes = new TextEncoder().encode(data);
          } else if (data instanceof ArrayBuffer) {
            bytes = new Uint8Array(data);
          } else if (typeof Uint8Array !== 'undefined' && data instanceof Uint8Array) {
            bytes = new Uint8Array(data);
          } else if (typeof Buffer !== 'undefined' && Buffer.isBuffer(data)) {
            bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
          }

          const str = typeof data === 'string' ? data :
            (bytes ? new TextDecoder().decode(bytes) : String(data));

          if (!handshakeCompleted && typeof str === 'string' &&
              /^HTTP\/1\.1 101\b/i.test(str)) {
            handshakeCompleted = true;
            // Real WebSockets never deliver the open event synchronously from
            // the operation that completed the connection. Keep the virtual
            // transport asynchronous too. This is especially important for
            // Engine.IO's websocket probe: it sends `2probe` and only THEN
            // installs its `packet` listener. A synchronous server reply would
            // arrive before that listener exists.
            setTimeout(() => {
              postSocketEvent(mockBackend, 'open');
              if (typeof mockBackend._onOpen === 'function') mockBackend._onOpen();
            }, 0);
            return;
          }

          nodeEmulator.network.dispatchEvent('websocket',absoluteUrl,{
            status: 200,
            contentType: 'application/octet-stream',
            type: 'server message',
            size: bytes ? bytes.byteLength : 0,
            data: bytes || String(data)
          });

          // Real WebSocket `message` delivery is asynchronous. Forward the data
          // across the Worker boundary even though the browser callback lives on
          // the separate bridge object, not on this Worker-side mockBackend.
          const serverData = bytes || data;
          setTimeout(() => {
            postSocketEvent(mockBackend, 'data', serverData);
            if (typeof mockBackend._onServerData === 'function') {
              try {
                mockBackend._onServerData(serverData);
              } catch (err) {
                console.error('[VirtualWS v17] BROWSER SERVER DATA CALLBACK THREW', err && err.stack || err);
                setTimeout(() => { throw err; }, 0);
              }
            }
          }, 0);
        },

        closeClient: function(code = 1000, reason = "") {
          nodeEmulator.network.dispatchEvent('websocket',absoluteUrl,{
            status: code,
            contentType: 'text/plain',
            type: 'server close',
            size: 0,
            data: String(code) + " " + String(reason || "")
          });
          postSocketEvent(mockBackend, 'close', code, reason);
          if (typeof mockBackend._onClose === 'function') {
            mockBackend._onClose(code, reason);
          }
        },

        onClientMessage: function(msg) {
          nodeEmulator.network.dispatchEvent('websocket',absoluteUrl,{
            status: 200,
            contentType: 'application/octet-stream',
            type: 'client message',
            size: msg && msg.byteLength ? msg.byteLength : (typeof msg === 'string' ? msg.length : 0),
            data: typeof msg === 'string' ? msg : ''
          });

          if (upgradeFinished) {
            deliverClientFrame(msg);
          } else {
            queuedClientFrames.push(msg);
            console.log(queuedClientFrames.length);
          }
        },

        _onOpen: null,
        _onServerData: null,
        _onClose: null
      };

      function toUint8(data) {
        if (data instanceof Uint8Array) return new Uint8Array(data);
        if (data instanceof ArrayBuffer) return new Uint8Array(data);
        if (typeof Buffer !== 'undefined' && Buffer.isBuffer(data)) {
          return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        }
        if (typeof data === 'string') return new TextEncoder().encode(data);
        return new Uint8Array(data || []);
      }

      function deliverClientFrame(msg) {
        const chunk = toUint8(msg);
        if (!serverSideSocket || serverSideSocket.destroyed) return;
        let frameInfo = 'unparsed';
        try {
          if (chunk.length >= 2) {
            const fin = !!(chunk[0] & 0x80);
            const opcode = chunk[0] & 0x0f;
            const masked = !!(chunk[1] & 0x80);
            let len = chunk[1] & 0x7f;
            let h = 2;
            if (len === 126 && chunk.length >= 4) { len = (chunk[2] << 8) | chunk[3]; h = 4; }
            else if (len === 127 && chunk.length >= 10) { len = 0; for (let i=0;i<8;i++) len = len * 256 + chunk[2+i]; h = 10; }
            let p = h;
            let mask = null;
            if (masked && chunk.length >= h + 4) { mask = chunk.slice(h,h+4); p += 4; }
            if (mask && chunk.length >= p + len) {
              const payload = chunk.slice(p,p+len);
              for (let i=0;i<payload.length;i++) payload[i] ^= mask[i&3];
              const text = (opcode === 1) ? new TextDecoder().decode(payload) : '';
              frameInfo = JSON.stringify({fin, opcode, masked, length: len, payload: text, hex: Array.from(payload.slice(0,32)).map(b=>b.toString(16).padStart(2,'0')).join(' ')});
            } else frameInfo = JSON.stringify({fin, opcode, masked, length: len, incomplete: true});
          }
        } catch (e) { frameInfo = 'frame parse failed: ' + (e && e.message); }
        try {
          serverSideSocket.emit('data',
            typeof Buffer !== 'undefined' ? Buffer.from(chunk) : chunk);
        } catch (err) {
          console.error('[VirtualWS v8] SOCKET DATA EMIT THREW', err);
          console.error(err && err.stack || err);
          try { serverSideSocket.emit('error', err); } catch (_) {}
        }
      }

      class ServerSideSocket extends polyfills.net.Socket {
        constructor() {
          super();
          // `ws` may split one RFC6455 frame across multiple socket.write() calls
          // (for example: header in one write, payload in the next). Keep a
          // server->browser byte buffer so write boundaries are never treated as
          // WebSocket message/frame boundaries.
          this._outboundFrameBuffer = new Uint8Array(0);
          this.readable = true;
          this.writable = true;
          this.destroyed = false;
          this.readableEnded = false;
          this.writableEnded = false;
          this.writableFinished = false;
          this.readableFlowing = true;
          this.readableHighWaterMark = 16 * 1024;
          this.writableHighWaterMark = 16 * 1024;
          this.bytesRead = 0;
          this.bytesWritten = 0;
          // This is a browser-side Node net.Socket polyfill. Do not assume that
          // Node's native stream internals exist: create/augment the state objects
          // explicitly, while preserving the polyfill's existing state objects.
          this._readableState = this._readableState || {};
          Object.assign(this._readableState, {
            endEmitted: false,
            ended: false,
            destroyed: false,
            flowing: true,
            objectMode: !!this._readableState.objectMode,
            encoding: this._readableState.encoding || null
          });

          this._writableState = this._writableState || {};
          Object.assign(this._writableState, {
            errorEmitted: false,
            ended: false,
            finished: false,
            destroyed: false,
            writing: false,
            corked: 0,
            length: 0,
            needDrain: false,
            decodeStrings: this._writableState.decodeStrings !== false,
            defaultEncoding: this._writableState.defaultEncoding || 'utf8',
            buffered: this._writableState.buffered || [],
            bufferedIndex: this._writableState.bufferedIndex || 0,
            pendingcb: 0,
            sync: false
          });
          this.writableNeedDrain = false;
          this.writableCorked = 0;
          this.finished = false;
        }

        _deliverOutboundWebSocketBytes(bytes) {
          if (!bytes || !bytes.length) return;

          const merged = new Uint8Array(this._outboundFrameBuffer.length + bytes.length);
          merged.set(this._outboundFrameBuffer);
          merged.set(bytes, this._outboundFrameBuffer.length);
          this._outboundFrameBuffer = merged;

          let offset = 0;
          while (this._outboundFrameBuffer.length - offset >= 2) {
            const b0 = this._outboundFrameBuffer[offset];
            const b1 = this._outboundFrameBuffer[offset + 1];
            const fin = !!(b0 & 0x80);
            const opcode = b0 & 0x0f;
            const masked = !!(b1 & 0x80);
            let len = b1 & 0x7f;
            let headerLen = 2;

            if (len === 126) {
              if (this._outboundFrameBuffer.length - offset < 4) break;
              len = (this._outboundFrameBuffer[offset + 2] << 8) |
                    this._outboundFrameBuffer[offset + 3];
              headerLen = 4;
            } else if (len === 127) {
              if (this._outboundFrameBuffer.length - offset < 10) break;
              len = 0;
              for (let i = 0; i < 8; i++) {
                len = len * 256 + this._outboundFrameBuffer[offset + 2 + i];
              }
              if (len > Number.MAX_SAFE_INTEGER) {
                this._outboundFrameBuffer = new Uint8Array(0);
                this.destroy(new Error('WebSocket frame too large'));
                return;
              }
              headerLen = 10;
            }

            // Server frames produced by ws should be unmasked. Still account for
            // a mask so this bridge remains a valid generic RFC6455 frame parser.
            const maskLen = masked ? 4 : 0;
            const frameLen = headerLen + maskLen + len;
            if (this._outboundFrameBuffer.length - offset < frameLen) break;

            const frame = this._outboundFrameBuffer.slice(offset, offset + frameLen);
            offset += frameLen;

            const info = {
              fin, opcode, masked, length: len,
              hex: Array.from(frame.slice(0, 24)).map(b => b.toString(16).padStart(2, '0')).join(' ')
            };

            // Give the browser mock one COMPLETE RFC6455 frame. The browser-side
            // mock parser will turn this into a WebSocket message/event.
            mockBackend.sendToClient(frame);
          }

          if (offset > 0) {
            this._outboundFrameBuffer = this._outboundFrameBuffer.slice(offset);
          }
        }

        write(chunk, encoding, callback) {
          // Node's writable.write() allows write(chunk, callback). ws uses this
          // form for the second half of an RFC6455 frame. Normalize it before
          // forwarding the completion callback; otherwise Engine.IO never sees
          // its send callback and leaves the WebSocket transport non-writable.
          if (typeof encoding === 'function') {
            callback = encoding;
            encoding = 'utf8';
          }

          if (this.destroyed || this.writableEnded) {
            const err = new Error('write after end');
            if (typeof callback === 'function') callback(err);
            return false;
          }
          try {
            const bytes = toUint8(chunk);
            this.bytesWritten += bytes.byteLength;

            let outbound = '';
            try {
              if (bytes.length && bytes[0] === 0x48 &&
                  new TextDecoder().decode(bytes.slice(0, 16)).startsWith('HTTP/')) {
                outbound = ' HTTP/other ' + new TextDecoder().decode(bytes.slice(0, 64));
                // The HTTP upgrade response is not a WebSocket frame. Let the
                // backend consume it for handshake detection, but do not put it
                // into the RFC6455 frame buffer.
                mockBackend.sendToClient(chunk);
              } else {
                this._deliverOutboundWebSocketBytes(bytes);
              }
            } catch (logErr) {
              this._deliverOutboundWebSocketBytes(bytes);
            }

            if (typeof callback === 'function') callback();
            return true;
          } catch (err) {
            if (typeof callback === 'function') callback(err);
            else this.emit('error', err);
            return false;
          }
        }

        _write(chunk, encoding, callback) {
          if (typeof encoding === 'function') {
            callback = encoding;
            encoding = 'utf8';
          }
          return this.write(chunk, encoding, callback);
        }

        end(chunk, encoding, callback) {
          if (typeof chunk === 'function') {
            callback = chunk; chunk = null; encoding = null;
          } else if (typeof encoding === 'function') {
            callback = encoding; encoding = null;
          }
          if (chunk !== undefined && chunk !== null) this.write(chunk, encoding);
          if (this.writableEnded) {
            if (callback) callback();
            return this;
          }
          this.writableEnded = true;
          this.writableFinished = true;
          this.finished = true;
          if (this._writableState) {
            this._writableState.ended = true;
            this._writableState.finished = true;
          }
          if (typeof mockBackend.closeClient === 'function') {
            mockBackend.closeClient(1000, "Server ended connection");
          }
          this.destroy();
          if (callback) callback();
          return this;
        }

        destroy(err, callback) {
          if (this.destroyed) {
            if (callback) callback(err);
            return this;
          }
          this.destroyed = true;
          this.readable = false;
          this.writable = false;
          this.readableEnded = true;
          this.writableEnded = true;
          if (this._readableState) this._readableState.destroyed = true;
          if (this._writableState) this._writableState.destroyed = true;
          if (err) {
            try { this.emit('error', err); } catch (_) {}
          }
          this.emit('close');
          if (callback) callback(err);
          return this;
        }

        cork() {
          if (this._writableState) {
            this._writableState.corked = (this._writableState.corked || 0) + 1;
          }
          this.writableCorked = (this.writableCorked || 0) + 1;
          return this;
        }

        uncork() {
          if (this._writableState && this._writableState.corked > 0) {
            this._writableState.corked--;
          }
          if (this.writableCorked > 0) this.writableCorked--;
          return this;
        }

        setTimeout(msecs, callback) {
          if (this._timeout) clearTimeout(this._timeout);
          if (msecs > 0 && typeof callback === 'function') {
            this._timeout = setTimeout(callback, msecs);
          }
          return this;
        }
        setNoDelay() { return this; }
        setKeepAlive() { return this; }
        ref() { return this; }
        unref() { return this; }
        address() { return { address: this.remoteAddress || '127.0.0.1', family: 'IPv4', port: this.remotePort || 0 }; }
        pause() { this.readableFlowing = false; return this; }
        resume() { this.readableFlowing = true; return this; }
        isPaused() { return this.readableFlowing === false; }
      }

      const serverSideSocket = new ServerSideSocket();
      const nativeSocketEmit = serverSideSocket.emit.bind(serverSideSocket);
      serverSideSocket.emit = function(type, ...args) {
        if (type === 'data' || type === 'error') {
          const listeners = typeof this.listeners === 'function' ? this.listeners(type).slice() : [];
          for (const listener of listeners) {
            try {
              listener.apply(this, args);
            } catch (err) {
              console.error('[VirtualWS v8] SOCKET ' + type.toUpperCase() + ' LISTENER THREW');
              console.error(err && err.stack || err);
              throw err;
            }
          }
          return listeners.length > 0;
        }
        return nativeSocketEmit(type, ...args);
      };
      serverSideSocket.remoteAddress = '127.0.0.1';
      serverSideSocket.remotePort = Math.floor(Math.random() * 10000) + 40000;
      serverSideSocket.on('error', (err) => console.error('[VirtualWS v12] SERVER SOCKET ERROR', err && err.stack || err));

      // RFC6455 requires a fresh random 16-byte client key for every handshake.
      let keyBytes = new Uint8Array(16);
      if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
        crypto.getRandomValues(keyBytes);
      } else {
        for (let i = 0; i < keyBytes.length; i++) keyBytes[i] = Math.floor(Math.random() * 256);
      }
      let secKey = '';
      if (typeof btoa === 'function') {
        let binary = '';
        for (const b of keyBytes) binary += String.fromCharCode(b);
        secKey = btoa(binary);
      } else if (typeof Buffer !== 'undefined') {
        secKey = Buffer.from(keyBytes).toString('base64');
      }

      const headers = {
        'upgrade': 'websocket',
        'connection': 'upgrade',
        'host': urlObj.host,
        'sec-websocket-key': secKey,
        'sec-websocket-version': '13'
      };

      const req = new polyfills.http.IncomingMessage(
        urlObj.pathname + urlObj.search, 'GET', headers, null
      );
      req.socket = serverSideSocket;
      req.connection = serverSideSocket;
      req.upgrade = true;
      req.complete = false;
      req.httpVersion = '1.1';
      req.httpVersionMajor = 1;
      req.httpVersionMinor = 1;

      setTimeout(() => {
        try {
          server.emit('upgrade', req, serverSideSocket,
            typeof Buffer !== 'undefined' ? Buffer.alloc(0) : new Uint8Array(0));
          upgradeFinished = true;

          if (queuedClientFrames.length) {
            const pending = queuedClientFrames.splice(0);
            console.log(pending.length);
            for (const frame of pending) deliverClientFrame(frame);
          }
        } catch (err) {
          console.error('[VirtualWS v8] UPGRADE HANDLER THREW', err);
          console.error(err && err.stack || err);
          try { serverSideSocket.destroy(err); } catch (_) {}
        }
      }, 0);

      return mockBackend;
    };

    // 6. Terminal Command Execution
    class WorkerNPMProxy {
      constructor(options = {}) {
        this.rootfolder = String(options.rootfolder || getRuntimeRootFolder());
      }

      static splitCommand(command) {
        const result = [];
        const input = String(command || '');
        let current = '';
        let quote = null;
        let escaped = false;
        for (const ch of input) {
          if (escaped) { current += ch; escaped = false; continue; }
          if (ch === '\\') { escaped = true; continue; }
          if (quote) {
            if (ch === quote) quote = null;
            else current += ch;
            continue;
          }
          if (ch === '"' || ch === "'") { quote = ch; continue; }
          if (/\s/.test(ch)) {
            if (current) { result.push(current); current = ''; }
          } else current += ch;
        }
        if (escaped) current += '\\';
        if (current) result.push(current);
        return result;
      }

      async run(args) {
        return await rpc('npm.run', {
          args: Array.from(args || []),
          rootfolder: this.rootfolder,
          cwd: nodeEmulator.cwd || '/'
        });
      }
    }

    globalThis.NPM = WorkerNPMProxy;

    class WorkerGitProxy {
      constructor(options = {}) {
        this.rootfolder = String(options.rootfolder || getRuntimeRootFolder());
      }

      async run(args) {
        return await rpc('git.run', {
          args: Array.from(args || []),
          rootfolder: this.rootfolder,
          cwd: nodeEmulator.cwd || '/'
        });
      }
    }

    function getGitManager() {
      if (!nodeEmulator.git) nodeEmulator.git = new WorkerGitProxy({rootfolder:getRuntimeRootFolder()});
      else nodeEmulator.git.rootfolder = getRuntimeRootFolder();
      return nodeEmulator.git;
    }

    function splitTerminalCommand(command) {
      return WorkerNPMProxy.splitCommand(command);
    }

    function getRuntimeRootFolder() {
      // The runtime configuration establishes the project root. `cwd` is the
      // process working directory inside that root and must not redefine npm's
      // project root.
      return String(nodeEmulator.rootfolder || '').replace(/^\/+|\/+$/g, '');
    }

    function getNpmManager() {
      const runtimeRoot = getRuntimeRootFolder();
      if (!nodeEmulator.npm) {
        nodeEmulator.npm = new WorkerNPMProxy({ rootfolder: runtimeRoot });
      } else {
        nodeEmulator.npm.rootfolder = runtimeRoot;
      }
      return nodeEmulator.npm;
    }

    globalThis.terminalCommand = async function(cmd) {
      console.logText(`\$ ${cmd}`);
      const parts = splitTerminalCommand(cmd);
      const bin = parts[0];
      const args = parts.slice(1);

      if (bin === "pwd") {
        const cwd = nodeEmulator.cwd || '/';
        console.logText(cwd);
        return cwd;
      } else if (bin === "echo") {
        const noNewline = args[0] === '-n';
        const value = args.slice(noNewline ? 1 : 0).join(' ');
        if (noNewline) {
          console.logText(value);
        } else {
          console.logText(value);
        }
        return value;
      } else if (bin === "printf") {
        const format = args[0] || '';
        const values = args.slice(1);
        let index = 0;
        const output = format.replace(/%([sd%])/g, (match, type) => {
          if (type === '%') return '%';
          const value = values[index++];
          if (type === 's') return value ?? '';
          if (type === 'd') {
            const number = Number(value);
            return Number.isFinite(number) ? String(Math.trunc(number)) : '0';
          }
          return match;
        });
        console.logText(output);
        return output;
      } else if (bin === "true") {
        return true;
      } else if (bin === "false") {
        return false;
      } else if (bin === "whoami") {
        const user = String(ENV_SETTINGS.USER || ENV_SETTINGS.USERNAME || 'user');
        console.logText(user);
        return user;
      } else if (bin === "hostname") {
        const hostname = String(nodeEmulator.domain || 'localhost');
        console.logText(hostname);
        return hostname;
      } else if (bin === "env") {
        const entries = Object.keys(ENV_SETTINGS).sort().map(key => `${key}=${ENV_SETTINGS[key]}`);
        console.logText(entries.join('\n'));
        return entries;
      } else if (bin === "which") {
        const name = args[0];
        const supported = new Set(['pwd','cd','cat','echo','printf','true','false','whoami','hostname','env','which','ls','dir','node','npm','git']);
        if (!name || !supported.has(name)) {
          console.logText(`${name || ''}: not found`);
          return null;
        }
        const path = name === 'dir' ? '/bin/dir' : `/bin/${name}`;
        console.logText(path);
        return path;
      } else if (bin === "cd") {
        const target = args[0] === '-' ? (nodeEmulator.previousCwd || '/') : (args[0] || '/');
        try {
          const previous = nodeEmulator.cwd || '/';
          const next = ensureDirectory(target, 'cd');
          nodeEmulator.previousCwd = previous;
          nodeEmulator.cwd = next;
          ENV_SETTINGS.OLDPWD = previous;
          ENV_SETTINGS.PWD = next;
          if (nodeEmulator.npm) nodeEmulator.npm.rootfolder = getRuntimeRootFolder();
          console.logText(next);
          return next;
        } catch (e) {
          console.error(e.message);
          throw e;
        }
      } else if (bin === "ls" || bin === "dir") {
        const targetArg = args.find(arg => !arg.startsWith('-')) || '.';
        const target = resolveWorkingPath(targetArg);
        if (!directoryExists(target)) {
          const error = new Error(`${bin}: no such directory: ${targetArg}`);
          console.error(error.message);
          throw error;
        }
        const entries = listDirectory(target);
        console.logText(entries.join('  '));
        return entries;
      } else if (bin === "cat") {
        const files = args.filter(arg => !arg.startsWith('-'));
        if (!files.length) {
          const error = new Error('cat: missing file operand');
          console.error(error.message);
          throw error;
        }
        let output = '';
        for (const fileArg of files) {
          const target = resolveWorkingPath(fileArg);
          const physical = getPhysicalPath(target);
          if (!nodeEmulator.filesystem?.existsSync?.(physical)) {
            const error = new Error(`cat: ${fileArg}: No such file`);
            console.error(error.message);
            throw error;
          }
          try {
            output += String(nodeEmulator.filesystem.readFileSync(physical, 'utf8') ?? '');
          } catch (e) {
            const error = new Error(`cat: ${fileArg}: ${e?.message || 'Unable to read file'}`);
            console.error(error.message);
            throw error;
          }
        }
        console.logText(output);
        return output;
      } else if (bin === "node") {
        const entryArgument = args[0] || "index.js";
        const entryFile = resolveWorkingPath(entryArgument);
        
        try {
          console.logText(`Starting Node process for ${entryFile}...`);
          await requireModule(entryFile);
          console.logText(`Process finished execution scope.`);
        } catch (e) {
          console.error(`Node process crashed: ${e.message}`);
          throw e;
        }
      } else if (bin === "npm") {
        const npm = getNpmManager();
        if (!npm) {
          console.logText(`npm is unavailable (optional npm.js module was not loaded).`);
          return;
        }
        try {
          return await npm.run(args);
        } catch (e) {
          console.error(`npm ERR! ${e.message || e}`);
          throw e;
        }
      } else if (bin === "git") {
        try {
          const result = await getGitManager().run(args);
          if (result?.output) console.logText(result.output);
          return result?.value ?? result;
        } catch (e) {
          console.error(`fatal: ${e.message || e}`);
          throw e;
        }
      } else {
        const error = new Error(`Command not found: ${bin}. The virtual terminal is not a real OS shell; supported commands are pwd, cd, cat, echo, printf, true, false, whoami, hostname, env, which, ls/dir, node, npm, and git.`);
        console.error(error.message);
        throw error;
      }
    };


    // Initialize app defaults
    console.log("Node Simulator environment loaded. Use terminalCommand('node index.js') to start.");
    return runtimeServices;
  };;

  function workerBootstrap() {
  
    'use strict';

    // This bootstrap is serialized into a real Web Worker. Page scripts are
    // transformed to pass the private page proxy as the default this-value;
    // in this isolated Worker, that name must refer to the Worker global.
    Object.defineProperty(globalThis, '__windowProxy', {
      value: globalThis,
      configurable: false,
      enumerable: false,
      writable: false
    });
  
    // Safari's JavaScriptCore does not implement V8's structured CallSite API.
    // Node packages such as depd rely on Error.captureStackTrace returning
    // CallSite objects when Error.prepareStackTrace is set.
    (function forceV8ErrorPolyfillForWorker() {
      var supportsV8StackAPI = false;
      if (typeof Error.captureStackTrace === 'function') {
        var testObject = {};
        var originalPrepareStackTrace = Error.prepareStackTrace;
        Error.prepareStackTrace = function() { return ['mock-frame']; };
        try {
          Error.captureStackTrace(testObject);
          supportsV8StackAPI = Array.isArray(testObject.stack) && testObject.stack[0] === 'mock-frame';
        } catch (_) {}
        Error.prepareStackTrace = originalPrepareStackTrace;
      }
      if (supportsV8StackAPI) return;

      Error.stackTraceLimit = Error.stackTraceLimit || 10;
      Error.prepareStackTrace = Error.prepareStackTrace || null;

      function parseSafariStackToCallSites(stackString, constructorOpt) {
        var lines = String(stackString || '').split('\n');
        var frames = [];
        var skipFrames = !!constructorOpt;

        for (var i = 0; i < lines.length; i++) {
          var line = lines[i].trim();
          if (!line) continue;

          var atIndex = line.indexOf('@');
          let functionName = atIndex > -1 ? line.substring(0, atIndex) : '';
          let urlAndCoords = atIndex > -1 ? line.substring(atIndex + 1) : line;
          var lastColon = urlAndCoords.lastIndexOf(':');
          var secondToLastColon = urlAndCoords.lastIndexOf(':', lastColon - 1);
          let fileName = urlAndCoords;
          let lineNumber = null;
          let columnNumber = null;

          if (secondToLastColon > -1 && lastColon > -1) {
            fileName = urlAndCoords.substring(0, secondToLastColon);
            lineNumber = parseInt(urlAndCoords.substring(secondToLastColon + 1, lastColon), 10);
            columnNumber = parseInt(urlAndCoords.substring(lastColon + 1), 10);
          }

          if (constructorOpt && skipFrames) {
            if (functionName === constructorOpt.name) skipFrames = false;
            continue;
          }

          frames.push({
            getFileName: function() { return fileName; },
            getScriptNameOrSourceURL: function() { return fileName; },
            getLineNumber: function() { return lineNumber; },
            getColumnNumber: function() { return columnNumber; },
            getFunctionName: function() { return functionName || null; },
            getFunction: function() { return null; },
            getMethodName: function() { return functionName || null; },
            getTypeName: function() { return null; },
            getThis: function() { return undefined; },
            getEvalOrigin: function() { return undefined; },
            isToplevel: function() { return !functionName; },
            isEval: function() { return false; },
            isNative: function() { return false; },
            isConstructor: function() { return false; },
            isAsync: function() { return false; },
            isPromiseAll: function() { return false; },
            getPromiseIndex: function() { return null; },
            toString: function() {
              var location = fileName || '<anonymous>';
              if (lineNumber != null) location += ':' + lineNumber;
              if (columnNumber != null) location += ':' + columnNumber;
              return (functionName ? functionName + ' (' + location + ')' : location);
            }
          });
        }

        return (constructorOpt || frames.length < 2) ? frames : frames.slice(2);
      }

      Error.captureStackTrace = function(targetObject, constructorOpt) {
        var rawStack = new Error().stack || '';
        Object.defineProperty(targetObject, 'stack', {
          configurable: true,
          enumerable: true,
          get: function() {
            if (typeof Error.prepareStackTrace === 'function') {
              var callSites = parseSafariStackToCallSites(rawStack, constructorOpt);
              if (callSites.length > Error.stackTraceLimit) callSites = callSites.slice(0, Error.stackTraceLimit);
              return Error.prepareStackTrace(targetObject, callSites);
            }
            return rawStack;
          }
        });
      };
    })();

  
    let runtime = null;
    let pendingHostContext = null;
    let nextHostRequestId = 1;
    const hostRequests = new Map();

    function applyWorkerHostContext(context) {
      if (!context || typeof context !== 'object') return false;
      const hostURL = String(context.url || '');
      const hostOrigin = String(context.origin || '');
      if (!hostURL || !hostOrigin) return false;
      pendingHostContext = { url: hostURL, origin: hostOrigin };
      globalThis.__hostURL = hostURL;
      globalThis.__hostOrigin = hostOrigin;
      if (runtime) runtime.hostContext = pendingHostContext;
      return true;
    }
  
    function safeClone(value, seen = new WeakSet()) {
      if (value == null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
      if (typeof value === 'bigint') return String(value) + 'n';
      if (typeof value === 'function') return `[Function ${value.name || 'anonymous'}]`;
      if (value instanceof Error) return {
        name: value.name,
        message: value.message,
        stack: value.stack,
        code: value.code,
        modulePath: value.modulePath,
        filename: value.filename,
        lineno: value.lineno,
        colno: value.colno
      };
      if (value instanceof ArrayBuffer) return value.slice(0);
      if (ArrayBuffer.isView(value)) return new value.constructor(value);
      if (seen.has(value)) return '[Circular]';
      seen.add(value);
      if (Array.isArray(value)) return value.map(v => safeClone(v, seen));
      if (value instanceof Map) return Array.from(value.entries()).map(([k,v]) => [safeClone(k, seen), safeClone(v, seen)]);
      if (value instanceof Set) return Array.from(value.values()).map(v => safeClone(v, seen));
      if (typeof Headers !== 'undefined' && value instanceof Headers) return Object.fromEntries(value.entries());
      if (typeof URLSearchParams !== 'undefined' && value instanceof URLSearchParams) return value.toString();
      const out = {};
      try {
        for (const key of Object.keys(value)) out[key] = safeClone(value[key], seen);
      } catch (_) {
        return String(value);
      }
      return out;
    }
  
    function postEvent(name, ...args) {
      const payload = safeClone(args);
      self.postMessage({ type: 'event', name, args: payload });
    }
  
    function hostRpc(method, payload, transferKeys = []) {
      const id = nextHostRequestId++;
      return new Promise((resolve, reject) => {
        hostRequests.set(id, { resolve, reject });
        const clonedPayload = safeClone(payload);
        const transfer = [];
        for (const key of transferKeys) {
          const value = clonedPayload?.[key];
          const buffer = value instanceof ArrayBuffer
            ? value
            : (ArrayBuffer.isView(value) ? value.buffer : null);
          if (buffer instanceof ArrayBuffer && !transfer.includes(buffer)) transfer.push(buffer);
        }
        try {
          self.postMessage({
            type: 'hostRequest',
            capability: runtime?.capabilityToken,
            id,
            method,
            payload: clonedPayload
          }, transfer);
        } catch (error) {
          hostRequests.delete(id);
          reject(error);
        }
      });
    }
  
    class WorkerFileSystemProxy {
      constructor(files = [], onMutation = null, hostRevision = 0) {
        this._files = new Map();
        this._directories = new Set(['']);
        this._onMutation = typeof onMutation === 'function' ? onMutation : null;
        this._hostRevision = Number(hostRevision) || 0;
        this._pendingMutations = new Set();
        this.replaceSnapshot(files, this._hostRevision);
      }
      _normalize(path) {
        const parts = String(path ?? '').replace(/\\/g, '/').split('/');
        const normalized = [];
        for (const part of parts) {
          if (!part || part === '.') continue;
          if (part === '..') normalized.pop();
          else normalized.push(part);
        }
        return normalized.join('/');
      }
      _bytes(value) {
        if (value == null) return new Uint8Array(0);
        if (value instanceof Uint8Array) return new Uint8Array(value);
        if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
        if (ArrayBuffer.isView(value)) {
          return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
        }
        if (typeof value === 'string') return new TextEncoder().encode(value);
        return new TextEncoder().encode(String(value));
      }
      _addParentDirectories(path, directories = this._directories) {
        let separator = path.lastIndexOf('/');
        while (separator >= 0) {
          directories.add(path.slice(0, separator));
          separator = path.lastIndexOf('/', separator - 1);
        }
        directories.add('');
      }
      _publishMutation(mutation) {
        if (!this._onMutation) return;
        const payload = { ...mutation, baseRevision: this._hostRevision };
        let pending;
        try {
          pending = Promise.resolve(this._onMutation(payload)).then(result => {
            if (result?.accepted === false) {
              const paths = Array.isArray(result.paths)
                ? result.paths
                : (mutation.type === 'move' ? [mutation.source, mutation.destination] : [mutation.path]);
              this.replacePaths(paths, result.authoritative || [], result.hostRevision);
              if (result.error) {
                const error = new Error(result.error.message || 'The editor filesystem rejected the mutation.');
                error.name = result.error.name || 'Error';
                if (result.error.code) error.code = result.error.code;
                throw error;
              }
            } else if (Number.isFinite(Number(result?.hostRevision))) {
              this._hostRevision = Math.max(this._hostRevision, Number(result.hostRevision));
            }
            return result;
          });
        } catch (error) {
          pending = Promise.reject(error);
        }
        const tracked = pending.catch(error => {
          postEvent('error', error, '[filesystem synchronization]');
          throw error;
        });
        this._pendingMutations.add(tracked);
        tracked.finally(() => this._pendingMutations.delete(tracked)).catch(() => {});
      }
      replaceSnapshot(files = [], hostRevision = this._hostRevision) {
        const nextFiles = new Map();
        const nextDirectories = new Set(['']);
        for (const entry of files || []) {
          if (!entry) continue;
          const path = this._normalize(entry.path);
          if (!path) continue;
          if (entry.directory === true || entry.kind === 'directory') {
            nextDirectories.add(path);
            this._addParentDirectories(path, nextDirectories);
            continue;
          }
          nextFiles.set(path, this._bytes(entry.data));
          this._addParentDirectories(path, nextDirectories);
        }
        this._files = nextFiles;
        this._directories = nextDirectories;
        this._hostRevision = Math.max(this._hostRevision, Number(hostRevision) || 0);
      }
      applyHostMutation(mutation, hostRevision) {
        const revision = Number(hostRevision) || 0;
        if (revision && revision <= this._hostRevision) return false;
        if (mutation?.type === 'move' && Array.isArray(mutation.authoritative)) {
          this.replacePaths(
            [mutation.source, mutation.destination],
            mutation.authoritative,
            revision
          );
          return true;
        }
        if (mutation?.type === 'move' && mutation.isDirectory === false && mutation.data != null) {
          this.replacePaths(
            [mutation.source, mutation.destination],
            [{ path: mutation.destination, data: mutation.data }],
            revision
          );
          return true;
        }
        this._applyMutation(mutation, false, true);
        this._hostRevision = Math.max(this._hostRevision, revision);
        return true;
      }
      replacePaths(paths = [], entries = [], hostRevision = this._hostRevision) {
        const normalizedPaths = [...new Set(paths.map(path => this._normalize(path)).filter(Boolean))];
        for (const path of normalizedPaths) {
          const prefix = path + '/';
          for (const filePath of [...this._files.keys()]) {
            if (filePath === path || filePath.startsWith(prefix)) this._files.delete(filePath);
          }
          for (const directory of [...this._directories]) {
            if (directory === path || directory.startsWith(prefix)) this._directories.delete(directory);
          }
        }
        for (const entry of entries || []) {
          if (!entry) continue;
          const path = this._normalize(entry.path);
          if (!path) continue;
          if (entry.directory === true || entry.kind === 'directory') {
            this._removeFileAncestors(path);
            this._files.delete(path);
            this._addParentDirectories(path);
            this._directories.add(path);
          } else {
            this._removeFileAncestors(path);
            this._removeDirectorySubtree(path);
            this._applyMutation({ type: 'write', path, data: entry.data }, false);
          }
        }
        this._hostRevision = Math.max(this._hostRevision, Number(hostRevision) || 0);
        return true;
      }
      _removeFileAncestors(path) {
        let parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
        while (parent) {
          this._files.delete(parent);
          parent = parent.includes('/') ? parent.slice(0, parent.lastIndexOf('/')) : '';
        }
      }
      _removeDirectorySubtree(path) {
        if (!path) return false;
        let removed = false;
        const prefix = path + '/';
        for (const filePath of [...this._files.keys()]) {
          if (filePath === path || filePath.startsWith(prefix)) {
            this._files.delete(filePath);
            removed = true;
          }
        }
        for (const directory of [...this._directories]) {
          if (directory === path || directory.startsWith(prefix)) {
            this._directories.delete(directory);
            removed = true;
          }
        }
        return removed;
      }
      _applyMutation(mutation, publish = false, authoritative = false) {
        if (!mutation || typeof mutation !== 'object') throw new TypeError('Filesystem mutation must be an object.');
        const path = this._normalize(mutation.path);
        switch (mutation.type) {
          case 'write': {
            if (!path) throw Object.assign(new Error('EINVAL: invalid file path'), { code: 'EINVAL' });
            if (authoritative) {
              this._removeFileAncestors(path);
              this._removeDirectorySubtree(path);
            }
            let parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
            while (parent) {
              if (this._files.has(parent)) throw Object.assign(new Error('ENOTDIR: parent path is a file'), { code: 'ENOTDIR' });
              parent = parent.includes('/') ? parent.slice(0, parent.lastIndexOf('/')) : '';
            }
            if (this._directories.has(path)) throw Object.assign(new Error('EISDIR: path is a directory'), { code: 'EISDIR' });
            const data = this._bytes(mutation.data);
            this._files.set(path, new Uint8Array(data));
            this._addParentDirectories(path);
            if (publish) this._publishMutation({ type: 'write', path, data: new Uint8Array(data) });
            return true;
          }
          case 'mkdir': {
            if (!path) return false;
            if (authoritative) {
              this._removeFileAncestors(path);
              this._files.delete(path);
            }
            if (this._files.has(path)) throw Object.assign(new Error('EEXIST: path already exists'), { code: 'EEXIST' });
            if (this._directories.has(path)) return false;
            let parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
            while (parent) {
              if (this._files.has(parent)) throw Object.assign(new Error('ENOTDIR: parent path is a file'), { code: 'ENOTDIR' });
              parent = parent.includes('/') ? parent.slice(0, parent.lastIndexOf('/')) : '';
            }
            this._addParentDirectories(path);
            this._directories.add(path);
            if (publish) this._publishMutation({ type: 'mkdir', path });
            return true;
          }
          case 'delete': {
            if (authoritative) {
              this._removeFileAncestors(path);
              this._addParentDirectories(path);
              const removedFile = this._files.delete(path);
              const removedDirectory = this._removeDirectorySubtree(path);
              return removedFile || removedDirectory;
            }
            if (!this._files.delete(path)) return false;
            if (publish) this._publishMutation({ type: 'delete', path });
            return true;
          }
          case 'rmdir': {
            if (authoritative) {
              if (!path) return false;
              this._removeFileAncestors(path);
              this._addParentDirectories(path);
              this._files.delete(path);
              return this._removeDirectorySubtree(path);
            }
            if (!path || !this._directories.has(path)) return false;
            this._removeDirectorySubtree(path);
            if (publish) this._publishMutation({ type: 'rmdir', path });
            return true;
          }
          case 'move':
            return this.moveSync(mutation.source, mutation.destination, publish);
          default:
            throw new Error('Unsupported filesystem mutation type: ' + String(mutation.type));
        }
      }
      listFilesSync() { return Array.from(this._files.keys()); }
      listDirectoriesSync() { return Array.from(this._directories).filter(Boolean); }
      existsSync(path) {
        const normalized = this._normalize(path);
        return this._files.has(normalized) || this._directories.has(normalized);
      }
      isDirectorySync(path) {
        return this._directories.has(this._normalize(path));
      }
      readdirSync(path) {
        const normalized = this._normalize(path);
        if (this._files.has(normalized)) {
          const error = new Error("ENOTDIR: not a directory, scandir '" + path + "'");
          error.code = 'ENOTDIR';
          error.syscall = 'scandir';
          error.path = path;
          throw error;
        }
        if (!this._directories.has(normalized)) {
          const error = new Error("ENOENT: no such file or directory, scandir '" + path + "'");
          error.code = 'ENOENT';
          error.syscall = 'scandir';
          error.path = path;
          throw error;
        }
        const prefix = normalized ? normalized + '/' : '';
        const entries = new Set();
        for (const filePath of this._files.keys()) {
          if (!filePath.startsWith(prefix)) continue;
          const remainder = filePath.slice(prefix.length);
          if (remainder) entries.add(remainder.split('/')[0]);
        }
        for (const directory of this._directories) {
          if (directory === normalized || !directory.startsWith(prefix)) continue;
          const remainder = directory.slice(prefix.length);
          if (remainder) entries.add(remainder.split('/')[0]);
        }
        return Array.from(entries);
      }
      readFileSync(path, encoding) {
        const normalized = this._normalize(path);
        if (this._directories.has(normalized) && !this._files.has(normalized)) {
          const error = new Error("EISDIR: illegal operation on a directory, read '" + path + "'");
          error.code = 'EISDIR';
          throw error;
        }
        if (!this._files.has(normalized)) {
          const error = new Error(`ENOENT: no such file or directory, open '${path}'`);
          error.code = 'ENOENT';
          throw error;
        }
        const data = new Uint8Array(this._files.get(normalized));
        if (encoding === 'utf8' || (encoding && encoding.encoding === 'utf8')) return new TextDecoder().decode(data);
        return data;
      }
      writeFileSync(path, content) {
        const normalized = this._normalize(path);
        return this._applyMutation({ type: 'write', path: normalized, data: content }, true);
      }
      mkdirSync(path) {
        const normalized = this._normalize(path);
        return this._applyMutation({ type: 'mkdir', path: normalized }, true);
      }
      deleteFileSync(path) {
        const normalized = this._normalize(path);
        return this._applyMutation({ type: 'delete', path: normalized }, true);
      }
      deleteDirectorySync(path) {
        const normalized = this._normalize(path);
        return this._applyMutation({ type: 'rmdir', path: normalized }, true);
      }
      moveSync(source, destination, publish = true) {
        source = this._normalize(source);
        destination = this._normalize(destination);
        if (!source || !destination || source === destination) return false;
        if (destination.startsWith(source + '/')) throw new Error('Cannot move a path into itself.');
        if (this.existsSync(destination)) throw new Error(`Destination already exists: ${destination}`);
        const sourceIsDirectory = this.isDirectorySync(source);
        if (!sourceIsDirectory && !this._files.has(source)) return false;
        if (sourceIsDirectory) {
          const sourcePrefix = source + '/';
          const files = [...this._files.keys()].filter(path => path.startsWith(sourcePrefix));
          const directories = [...this._directories].filter(path => path === source || path.startsWith(sourcePrefix));
          for (const directory of directories.sort((a, b) => a.length - b.length)) {
            const target = destination + directory.slice(source.length);
            this._addParentDirectories(target);
            this._directories.add(target);
          }
          for (const file of files) {
            const target = destination + file.slice(source.length);
            this._applyMutation({ type: 'write', path: target, data: this._files.get(file) }, false);
          }
          for (const file of files) this._files.delete(file);
          for (const directory of directories) this._directories.delete(directory);
          this._directories.delete(source);
        } else {
          const data = this._files.get(source);
          this._applyMutation({ type: 'write', path: destination, data }, false);
          this._files.delete(source);
        }
        if (publish) this._publishMutation({ type: 'move', source, destination });
        return true;
      }
      async flush() {
        while (this._pendingMutations.size) {
          const pending = [...this._pendingMutations];
          const results = await Promise.allSettled(pending);
          const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
          if (errors.length) {
            const error = new Error('Unable to synchronize ' + errors.length + ' filesystem mutation' + (errors.length === 1 ? '' : 's') + '. ' + (errors[0]?.message || errors[0]));
            error.errors = errors;
            throw error;
          }
        }
        return true;
      }
    }
    function createWorkerCompat(config) {
      const w = Object.create(null);
      const copyNames = [
        'URL', 'URLSearchParams', 'Request', 'Response', 'Headers', 'FormData', 'Blob', 'File',
        'TextEncoder', 'TextDecoder', 'ArrayBuffer', 'Uint8Array', 'Uint16Array', 'Uint32Array', 'DataView',
        'Uint8ClampedArray', 'Int8Array', 'Int16Array', 'Int32Array', 'Float32Array', 'Float64Array',
        'BigInt64Array', 'BigUint64Array', 'WebSocket', 'Event', 'EventTarget', 'MessageEvent',
        'CloseEvent', 'DOMException', 'AbortController', 'AbortSignal', 'ReadableStream', 'WritableStream',
        'TransformStream', 'crypto', 'atob', 'btoa', 'structuredClone', 'performance', 'queueMicrotask',
        'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate'
      ];
      for (const name of copyNames) if (name in globalThis) w[name] = globalThis[name];
      w.self = w;
      w.window = w;
      w.parent = w;
      w.top = w;
      w.global = globalThis;
      w.location = config.location || {
        href: config.currentPageUrl || 'http://127.0.0.1/', origin: config.hostOrigin || '',
        protocol: 'http:', host: '127.0.0.1', hostname: '127.0.0.1', port: '', pathname: '/', search: '', hash: ''
      };
      w.document = undefined;
      if (typeof globalThis.addEventListener === 'function') w.addEventListener = globalThis.addEventListener.bind(globalThis);
      if (typeof globalThis.removeEventListener === 'function') w.removeEventListener = globalThis.removeEventListener.bind(globalThis);
      if (typeof globalThis.dispatchEvent === 'function') w.dispatchEvent = globalThis.dispatchEvent.bind(globalThis);
      return w;
    }
  
    function serializeResponse(response) {
      if (!response) return null;
      return response.arrayBuffer().then(async body => ({
        status: response.status,
        statusText: response.statusText,
        headers: Array.from(response.headers.entries()),
        body
      }));
    }
  
    function serializeThrown(error) {
      return safeClone(error instanceof Error ? error : new Error(String(error)));
    }
  
    async function handleRpc(message) {
      if (!runtime) throw new Error('Node Worker runtime is not initialized');
      switch (message.method) {
        case 'terminalCommand':
          return await global.terminalCommand(message.payload.cmd);
        case 'eval':
          return safeClone(await (0, eval)(String(message.payload.code || '')));
        case 'handleRequest': {
          const response = await global.handleRequest(message.payload.request, message.payload.type);
          return await serializeResponse(response);
        }
        case 'handleSocket': {
          const backend = await global.handleSocket(message.payload.url, message.payload.protocols);
          if (!backend) return null;
          const socketId = runtime.nextSocketId++;
          backend.__socketId = socketId;
          runtime.sockets.set(socketId, backend);
          return { socketId };
        }
        case 'socket.clientMessage': {
          const backend = runtime.sockets.get(message.payload.socketId);
          if (!backend) return false;
          backend.onClientMessage(message.payload.data);
          return true;
        }
        case 'socket.sendToClient': {
          const backend = runtime.sockets.get(message.payload.socketId);
          if (!backend) return false;
          backend.sendToClient(message.payload.data);
          return true;
        }
        case 'socket.closeClient': {
          const backend = runtime.sockets.get(message.payload.socketId);
          if (!backend) return false;
          backend.closeClient(message.payload.code, message.payload.reason);
          runtime.sockets.delete(message.payload.socketId);
          return true;
        }
        case 'getServerState': {
          return runtime.runtimeServices.serverRegistry.getListeningPorts();
        }
        case 'flushFilesystem':
          await runtime.fileSystem.flush();
          return Number(runtime.fileSystem._hostRevision) || 0;
        default:
          throw new Error(`Unknown Worker RPC method: ${message.method}`);
      }
    }
  
    function loadModuleParserRuntime(config) {
      if (globalThis.acorn?.parse && globalThis.astring?.generate) return;
      if (typeof importScripts !== 'function') {
        throw new Error('ES module parser runtime cannot be loaded in this Worker.');
      }
      const urls = config.moduleParserUrls || {};
      const scripts = [urls.acorn, urls.astring].filter(Boolean);
      if (!scripts.length) {
        throw new Error('ES module parser URLs were not supplied to the Node Worker.');
      }
      for (const url of scripts) {
        importScripts(String(url));
      }
      if (!globalThis.acorn?.parse || !globalThis.astring?.generate) {
        throw new Error('Failed to initialize the ES module parser runtime in the Node Worker.');
      }
    }

    async function startRuntime(config) {
      const initialHostContext = pendingHostContext || {
        origin: String(config.hostOrigin || ''),
        url: String(config.hostURL || '')
      };
      const fileSystem = new WorkerFileSystemProxy(
        config.files || [],
        mutation => hostRpc('fs.mutate', mutation, mutation.data ? ['data'] : []),
        config.filesystemRevision || 0
      );
      const network = {
        request: async (url, baseOrigin, data, type) => {
          const result = await hostRpc('network.request', { url, baseOrigin, data, type });
          if (!result) return null;
          return new Response(result.body, {
            status: result.status,
            statusText: result.statusText,
            headers: result.headers || []
          });
        },
        dispatchEvent: (name, ...args) => postEvent('network', name, ...args)
      };
      const nodeEmulator = {
        domain: String(config.domain || ''),
        rootfolder: String(config.rootfolder || '').replace(/^\/+|\/+$/g, ''),
        pathPrefix: String(config.pathPrefix || '/').startsWith('/') ? String(config.pathPrefix || '/') : '/' + String(config.pathPrefix || '/'),
        source: undefined,
        filesystem: fileSystem,
        cwd: String(config.cwd || '/'),
        previousCwd: String(config.cwd || '/'),
        env: Object.assign({}, config.env || {}),
        fileSystemSync: config.fileSystemSync !== false,
        network,
        npm: null,
        dispatchEvent: (name, ...args) => postEvent(name, ...args)
      };
      // The Worker itself is the Node global scope. Keep the public runtime
      // namespace on `global`/`globalThis` rather than creating a fake window.
      const compat = globalThis;
      try {
        const runtimeOrigin = String(config.domain || 'http://127.0.0.1').replace(/\/+$/, '');
        const runtimePathRaw = String(config.pathPrefix || '/');
        const runtimePath = runtimePathRaw.startsWith('/') ? runtimePathRaw : '/' + runtimePathRaw;
        const virtualUrl = new URL(runtimePath || '/', runtimeOrigin + '/');
        compat.__nodeLocation = {
          href: virtualUrl.href,
          origin: virtualUrl.origin,
          protocol: virtualUrl.protocol,
          host: virtualUrl.host,
          hostname: virtualUrl.hostname,
          port: virtualUrl.port,
          pathname: virtualUrl.pathname,
          search: virtualUrl.search,
          hash: virtualUrl.hash,
          reload() {},
          assign() {},
          replace() {}
        };
      } catch (_) {}
      compat.fileSystem = fileSystem;
      compat.nodeEmulator = nodeEmulator;
      compat.network = network;
      globalThis.__runtimeCompat = compat;
      globalThis.global = globalThis;
      globalThis.__hostOrigin = initialHostContext.origin;
      globalThis.__hostURL = initialHostContext.url;
      // The existing fs/npm/module resolver implementations use the global
      // FileSystem binding. In the Worker this must point at the proxied
      // filesystem created above rather than the host-page object.
      globalThis.fileSystem = fileSystem;
      globalThis.filesystem = fileSystem;
      compat.fileSystem = fileSystem;
  
      runtime = {
        compat,
        nodeEmulator,
        fileSystem,
        runtimeServices: null,
        capabilityToken: String(config.capabilityToken || ''),
        hostContext: initialHostContext,
        nextSocketId: 1,
        sockets: new Map()
      };
  
      try {
        if (config.enableESModules !== false) loadModuleParserRuntime(config);
        const fn = new Function(`return (${config.nodeExecution});`)();
        const runtimeServices = fn({
          
          nodeEmulator,
          rpc: hostRpc,
          hostOrigin: initialHostContext.origin,
          hostURL: initialHostContext.url,
          currentPageUrl: config.currentPageUrl,
          baseOrigin: config.baseOrigin,
          location: compat.__nodeLocation
        });
        if (!runtimeServices?.serverRegistry || !runtimeServices?.fileSystem) {
          throw new Error('Node runtime did not provide its runtime-services bindings.');
        }
        runtime.runtimeServices = runtimeServices;

        // nodeExecution installs its runtime APIs directly on `global`.
        // Re-apply updates that may have arrived while parser/runtime setup
        // was in progress, so startup cannot overwrite a newer host context.
        if (pendingHostContext) applyWorkerHostContext(pendingHostContext);

        self.postMessage({ type: 'ready' });
      } catch (error) {
        self.postMessage({ type: 'initError', error: serializeThrown(error) });
        throw error;
      }
    }
  
    self.onmessage = async event => {
      const message = event.data || {};
      try {
        if (message.type === 'init') {
          await startRuntime(message.config);
          return;
        }
        if (message.type === 'hostResponse') {
          const pending = hostRequests.get(message.id);
          if (!pending) return;
          hostRequests.delete(message.id);
          if (message.ok) pending.resolve(message.value);
          else pending.reject(Object.assign(new Error(message.error?.message || 'Host RPC failed'), message.error || {}));
          return;
        }
        if (message.type === 'hostContext') {
          applyWorkerHostContext(message.context);
          return;
        }
        if (message.type === 'filesystemChange' && runtime) {
          runtime.fileSystem.applyHostMutation(message.mutation, message.revision);
          return;
        }
        if (message.type === 'syncFilesystem' && runtime) {
          runtime.fileSystem.replaceSnapshot(message.files || [], message.revision);
          runtime.nodeEmulator.filesystem = runtime.fileSystem;
          globalThis.fileSystem = runtime.fileSystem;
          return;
        }
        if (message.type === 'rpc') {
          const value = await handleRpc(message);
          const transfer = [];
          if (value && value.body instanceof ArrayBuffer) transfer.push(value.body);
          self.postMessage({ type: 'rpcResult', id: message.id, ok: true, value }, transfer);
          return;
        }
      } catch (error) {
        if (message.type === 'rpc') {
          self.postMessage({ type: 'rpcResult', id: message.id, ok: false, error: serializeThrown(error) });
        } else if (message.type === 'init') {
          self.postMessage({ type: 'initError', error: serializeThrown(error) });
        } else if (message.type === 'filesystemChange') {
          postEvent('error', serializeThrown(error), '[filesystem synchronization]');
        }
      }
    };
  }

  class NodeEndpoint extends NetworkEndpoint {
    constructor(emulator, enabled = true) { super(enabled); this.emulator = emulator; }
    async handleRequest(request, type) {
      if (!this.emulator) return null;
      return await this.emulator._handleNetworkRequest(request, type);
    }
    async handleSocket(absoluteUrl, protocols) {
      if (!this.emulator) return null;
      return await this.emulator._handleNetworkSocket(absoluteUrl, protocols);
    }
  }

  function normalizeHostContext(context) {
    try {
      const parsed = new URL(String(context?.url || '').trim());
      if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
          String(context?.origin || '').trim() !== parsed.origin) return null;
      return Object.freeze({ url: parsed.href, origin: parsed.origin });
    } catch (_) {
      return null;
    }
  }

  function getEditorHostContext() {
    return normalizeHostContext(globalThis.__editorHostContext);
  }

  class NodeEmulator extends EventHandler {
    constructor(options = {}) {
      super(options.enabled ?? true);
      this.domain = String(options.domain || "").replace(/\/+$/, "");
      this.rootfolder = String(options.rootfolder || "").replace(/^\/+|\/+$/g, "");
      this.pathPrefix = String(options.pathPrefix || "/").startsWith("/") ? String(options.pathPrefix || "/") : "/" + String(options.pathPrefix || "/");
      this.pathPrefix = this.pathPrefix === "/" ? "/" : this.pathPrefix.replace(/\/+$/, "");
      this.options = options;
      this.hostContext = normalizeHostContext(options.hostContext) || getEditorHostContext();
      try {
        window.__nodeEmulatorInstances ||= new Set();
        window.__nodeEmulatorInstances.add(this);
      } catch (_) {}
      this.source = options.source;
      this.filesystem = options.filesystem;
      this.cwd = normalizeNodePath(options.cwd || '/');
      this.previousCwd = this.cwd;
      this.loaded = false;
      this.env = options.env || {};
      this.fileSystemSync = options.fileSystemSync !== false;
      this.network = options.network || new Network();
      this.endpoint = new NodeEndpoint(this);
      this.worker = null;
      this.workerUrl = null;
      this.context = null;
      this.loadError = null;
      this._rpcId = 1;
      this._rpcPending = new Map();
      this._socketBridges = new Map();
      this._serverState = new Map();
      this.npm = null;
      this.git = null;
      this._destroyed = false;
      this._filesystemUnsubscribe = null;
      this._filesystemFlushUnsubscribe = null;
      this._filesystemPathRevisions = new Map();
      this._capabilityToken = (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') ? globalThis.crypto.randomUUID() : `${Math.random().toString(36).slice(2)}.${Date.now()}.${Math.random()}`;
      this.contextReady = this._initialize();
      this.ready = this.load().catch(e => { this.loadError = e; return null; });
    }

    _registerFilesystemFlushHandler() {
      this._filesystemFlushUnsubscribe?.();
      this._filesystemFlushUnsubscribe = null;
      if (typeof this.filesystem?.registerFlushHandler !== 'function') return false;
      this._filesystemFlushUnsubscribe = this.filesystem.registerFlushHandler(
        () => this._flushWorkerFilesystem()
      );
      return true;
    }

    async _flushWorkerFilesystem() {
      if (this._destroyed) return false;
      await this.contextReady;
      if (!this.worker || this._destroyed) return false;
      const appliedRevision = await this._sendWorkerRpc('flushFilesystem', {});
      if (Number.isFinite(Number(appliedRevision))) {
        for (const [path, change] of this._filesystemPathRevisions) {
          if (change.revision <= Number(appliedRevision)) this._filesystemPathRevisions.delete(path);
        }
      }
      return true;
    }

    _subscribeFilesystemChanges() {
      this._filesystemUnsubscribe?.();
      this._filesystemUnsubscribe = null;
      if (typeof this.filesystem?.subscribeChanges !== 'function') return false;
      this._filesystemUnsubscribe = this.filesystem.subscribeChanges(change => {
        const revision = Number(change.revision) || Number(this.filesystem?.revision) || 0;
        const isLocalWorkerChange = change.origin === this._capabilityToken;
        const paths = change.type === 'move'
          ? [change.source, change.destination]
          : [change.path];
        if (!isLocalWorkerChange) {
          const relatedPaths = paths.map(value =>
            String(value || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
          ).filter(Boolean);
          for (const path of relatedPaths) {
            this._filesystemPathRevisions.set(path, {
              revision,
              type: change.type,
              relatedPaths
            });
          }
        }
        if (!isLocalWorkerChange && this.worker && !this._destroyed) {
          const mutation = { ...change };
          delete mutation.origin;
          if (mutation.type === 'move' && mutation.isDirectory === true) {
            try {
              mutation.authoritative = this._snapshotFilesystemPaths([mutation.source, mutation.destination]);
            } catch (error) {
              try { this.dispatchEvent('error', error, '[filesystem move synchronization]'); }
              catch (listenerError) { queueMicrotask(() => { throw listenerError; }); }
            }
          }
          const transfer = [];
          if (mutation.data != null) {
            const bytes = mutation.data instanceof Uint8Array
              ? new Uint8Array(mutation.data)
              : new Uint8Array(mutation.data);
            const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
            mutation.data = data;
            transfer.push(data);
          }
          for (const entry of mutation.authoritative || []) {
            if (entry?.data instanceof ArrayBuffer) transfer.push(entry.data);
          }
          try {
            this.worker.postMessage({ type: 'filesystemChange', mutation, revision }, transfer);
          } catch (error) {
            try { this.dispatchEvent('error', error, '[filesystem synchronization]'); }
            catch (listenerError) { queueMicrotask(() => { throw listenerError; }); }
          }
        }
        try {
          this.dispatchEvent('filesystemchange', change);
        } catch (error) {
          queueMicrotask(() => { throw error; });
        }
      });
      return true;
    }

    _filesystemPathsIntersect(left, right) {
      return left === right || left.startsWith(right + '/') || right.startsWith(left + '/');
    }

    _getFilesystemConflictPaths(mutation) {
      const baseRevision = Number(mutation?.baseRevision) || 0;
      for (const [path, change] of this._filesystemPathRevisions) {
        if (change.revision <= baseRevision) this._filesystemPathRevisions.delete(path);
      }
      const targetPaths = (mutation.type === 'move'
        ? [mutation.source, mutation.destination]
        : [mutation.path]).map(value =>
          String(value || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
        ).filter(Boolean);
      const affectedPaths = new Set(targetPaths);
      let conflicted = false;
      for (const [changedPath, change] of this._filesystemPathRevisions) {
        if (change.revision <= baseRevision) continue;
        for (const targetPath of targetPaths) {
          if (!this._filesystemPathsIntersect(changedPath, targetPath)) continue;
          const changedPathIsDescendant = changedPath.startsWith(targetPath + '/');
          const conflict = changedPath === targetPath ||
            (changedPathIsDescendant &&
              (mutation.type === 'write' || mutation.type === 'delete' || mutation.type === 'rmdir' || mutation.type === 'move')) ||
            change.type === 'write' ||
            change.type === 'delete' ||
            change.type === 'rmdir' ||
            change.type === 'move' ||
            mutation.type === 'rmdir' ||
            mutation.type === 'move';
          if (!conflict) continue;
          conflicted = true;
          affectedPaths.add(changedPath);
          for (const relatedPath of change.relatedPaths || []) affectedPaths.add(relatedPath);
        }
      }
      return conflicted ? Array.from(affectedPaths) : null;
    }

    _hasFilesystemConflict(mutation) {
      return this._getFilesystemConflictPaths(mutation) !== null;
    }

    _applyWorkerFilesystemMutation(mutation) {
      if (!this.filesystem || typeof this.filesystem.applyRemoteChange !== 'function') {
        throw new Error('The editor filesystem does not support remote mutations.');
      }
      const conflictPaths = this._getFilesystemConflictPaths(mutation);
      if (conflictPaths) {
        return {
          accepted: false,
          hostRevision: Number(this.filesystem.revision) || 0,
          paths: conflictPaths,
          authoritative: this._snapshotFilesystemPaths(conflictPaths)
        };
      }
      try {
        this.filesystem.applyRemoteChange(mutation, this._capabilityToken);
      } catch (error) {
        const paths = mutation.type === 'move'
          ? [mutation.source, mutation.destination]
          : [mutation.path];
        return {
          accepted: false,
          hostRevision: Number(this.filesystem.revision) || 0,
          paths,
          authoritative: this._snapshotFilesystemPaths(paths),
          error: {
            name: error?.name || 'Error',
            message: error?.message || String(error),
            ...(error?.code ? { code: error.code } : {})
          }
        };
      }
      return { accepted: true, hostRevision: Number(this.filesystem.revision) || 0 };
    }

    _snapshotFilesystemPaths(paths = []) {
      if (!this.filesystem) return [];
      const normalizedPaths = [...new Set(paths.map(path =>
        String(path || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
      ).filter(Boolean))];
      const entries = [];
      const matchesPath = path => normalizedPaths.some(target =>
        path === target || path.startsWith(target + '/')
      );
      for (const path of this.filesystem.listFilesSync()) {
        if (!matchesPath(path)) continue;
        const raw = this.filesystem.readFileSync(path, 'binary');
        let data;
        if (raw instanceof ArrayBuffer) data = raw.slice(0);
        else if (ArrayBuffer.isView(raw)) {
          data = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
        } else if (typeof raw === 'string') {
          const bytes = new Uint8Array(raw.length);
          for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i) & 0xff;
          data = bytes.buffer;
        } else {
          data = new TextEncoder().encode(String(raw ?? '')).buffer;
        }
        entries.push({ path: String(path).replace(/^\/+/, ''), data });
      }
      for (const path of this.filesystem.listDirectoriesSync?.() || []) {
        if (matchesPath(path)) entries.push({ path: String(path).replace(/^\/+/, ''), directory: true });
      }
      return entries;
    }

    async _snapshotFilesystem() {
      if (!this.filesystem) return [];
      const entries = [];
      for (const path of this.filesystem.listFilesSync()) {
        const raw = this.filesystem.readFileSync(path, 'binary');
        let data;
        if (raw instanceof ArrayBuffer) data = raw.slice(0);
        else if (ArrayBuffer.isView(raw)) {
          data = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
        } else if (typeof raw === 'string') {
          const bytes = new Uint8Array(raw.length);
          for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i) & 0xff;
          data = bytes.buffer;
        } else {
          data = new TextEncoder().encode(String(raw ?? '')).buffer;
        }
        entries.push({ path: String(path).replace(/^\/+/, ''), data });
      }
      for (const path of this.filesystem.listDirectoriesSync?.() || []) {
        entries.push({ path: String(path).replace(/^\/+/, ''), directory: true });
      }
      return entries;
    }

    _snapshotTransferList(files) { return files.map(f => f.data).filter(v => v instanceof ArrayBuffer); }

    _hostOrigin() {
      try { return location.origin; } catch (_) { return ''; }
    }

    _hostValues() {
      const hostContext = this.hostContext || getEditorHostContext();
      const hostOrigin = String(this.options?.hostOrigin || hostContext?.origin || this._hostOrigin());
      let hostURL = String(this.options?.hostURL || hostContext?.url || '');
      if (!hostURL) {
        try { hostURL = String(location.href || ''); } catch (_) {}
      }
      return { hostOrigin, hostURL };
    }

    setHostContext(context) {
      const normalized = normalizeHostContext(context);
      if (!normalized) return false;
      this.hostContext = normalized;
      if (this.worker && !this._destroyed) {
        const values = this._hostValues();
        try {
          this.worker.postMessage({
            type: 'hostContext',
            context: { origin: values.hostOrigin, url: values.hostURL }
          });
        } catch (error) {
          this.dispatchEvent('error', error, '[node host context]');
          return false;
        }
      }
      return true;
    }

    _config(snapshot) {
      const { hostOrigin, hostURL } = this._hostValues();
      let currentPageUrl = 'http://127.0.0.1/';
      try { currentPageUrl = new URL(hostOrigin + '/').href.replace(/\/$/, '/') + ''; } catch (_) {}
      let moduleParserUrls = {};
      try {
        const emulatorScript = Array.from(document.scripts || []).map(script => script.src).find(src => /\/browser\/lib\//.test(src));
        if (emulatorScript) {
          moduleParserUrls = {
            acorn: new URL('../external/acorn.js', emulatorScript).href,
            astring: new URL('../external/astring.js', emulatorScript).href
          };
        }
      } catch (_) {}
      if (!moduleParserUrls.acorn || !moduleParserUrls.astring) {
        try {
          moduleParserUrls = {
            acorn: new URL('/editor/browser/external/acorn.js', location.href).href,
            astring: new URL('/editor/browser/external/astring.js', location.href).href
          };
        } catch (_) {}
      }
      return {
        domain: this.domain,
        rootfolder: this.rootfolder,
        pathPrefix: this.pathPrefix,
        cwd: this.cwd,
        env: this.env,
        fileSystemSync: this.fileSystemSync,
        hostOrigin,
        hostURL,
        currentPageUrl,
        baseOrigin: 'http://127.0.0.1/',
        files: snapshot,
        filesystemRevision: Number(this.filesystem?.revision) || 0,
        enableESModules: true,
        moduleParserUrls,
        capabilityToken: this._capabilityToken,
        nodeExecution: `(${nodeExecution.toString()})`
      };
    }

    async _initialize() {
      try {
        if (!this.filesystem) {
          if (!this.source) throw new Error('No filesystem source was provided to the Node runtime.');
          this.filesystem = await FileSystem.create(this.source, { sync: this.fileSystemSync });
        }
        this._subscribeFilesystemChanges();
        this._registerFilesystemFlushHandler();
        const snapshot = await this._snapshotFilesystem();
        const worker = await this._startWorker(this._config(snapshot));
        this.context = {
          handleRequest: (request, type) => this._handleNetworkRequest(request, type),
          handleSocket: (url, protocols) => this._handleNetworkSocket(url, protocols),
          terminalCommand: cmd => this.terminalCommand(cmd),
          eval: code => this.evalInContext(code),
          activeServers: this._serverState
        };
        return worker;
      } catch (e) {
        this.loadError = e;
        throw e;
      }
    }

    async _startWorker(config) {
      const blob = new Blob([`(${workerBootstrap.toString()})()`], { type: 'application/javascript' });
      this.workerUrl = URL.createObjectURL(blob);
      const worker = new Worker(this.workerUrl);
      this.worker = worker;
      URL.revokeObjectURL(this.workerUrl);
      this.workerUrl = null;

      return await new Promise((resolve, reject) => {
        let settled = false;
        const fail = error => { if (!settled) { settled = true; try { worker.terminate(); } catch (_) {} reject(error instanceof Error ? error : new Error(String(error))); } };
        worker.onmessage = event => {
          const message = event.data || {};
          if (message.type === 'ready') { if (!settled) { settled = true; resolve(worker); } return; }
          if (message.type === 'initError') { const error = Object.assign(new Error(message.error?.message || 'Node emulator Worker initialization failed'), message.error || {}); this._handleWorkerMessage(message); fail(error); return; }
          if (message.type === 'hostRequest') {
            if (message.capability !== this._capabilityToken) return;
            Promise.resolve(this._handleHostRequest(message.method, message.payload))
              .then(value => {
                const transfer = [];
                if (value && value.body instanceof ArrayBuffer) transfer.push(value.body);
                for (const entry of value?.authoritative || []) {
                  if (entry?.data instanceof ArrayBuffer) transfer.push(entry.data);
                }
                worker.postMessage({ type: 'hostResponse', id: message.id, ok: true, value }, transfer);
              })
              .catch(error => worker.postMessage({ type: 'hostResponse', id: message.id, ok: false, error: { name: error.name, message: error.message, stack: error.stack, code: error.code } }));
            return;
          }
          if (message.type === 'event' || message.type === 'rpcResult' || message.type === 'initError') this._handleWorkerMessage(message);
        };
        worker.onerror = event => {
          const error = event.error instanceof Error
            ? event.error
            : new Error(event.message || 'Node emulator Worker failed');
          if (event.message && error.message !== event.message && !error.message) error.message = event.message;
          error.filename ||= event.filename || '';
          error.lineno ||= event.lineno || 0;
          error.colno ||= event.colno || 0;

          // Reject pending RPCs before notifying listeners. An error listener
          // must not prevent the worker from being shut down or leave RPCs
          // permanently pending if that listener itself throws.
          for (const pending of this._rpcPending.values()) {
            try { pending.reject(error); } catch (pendingError) {
              console.error('[node worker] Failed to reject pending RPC:', pendingError);
            }
          }
          this._rpcPending.clear();
          fail(error);

          try {
            this.dispatchEvent('error', error, '[node worker]');
          } catch (listenerError) {
            console.error('[node worker] Error listener failed while handling worker error:', listenerError);
            console.error('[node worker] Original worker error:', error);
          }
        };
        worker.onmessageerror = () => fail(new Error('Node emulator Worker message could not be deserialized'));
        try {
          const transfers = this._snapshotTransferList(config.files || []);
          worker.postMessage({ type: 'init', config }, transfers);
        } catch (e) { fail(e); }
      });
    }

    _sendWorkerRpc(method, payload = {}) {
      if (!this.worker || this._destroyed) return Promise.reject(new Error('Node emulator Worker is not running'));
      const id = this._rpcId++;
      return new Promise((resolve, reject) => {
        this._rpcPending.set(id, { resolve, reject });
        try { this.worker.postMessage({ type: 'rpc', id, method, payload }); }
        catch (e) { this._rpcPending.delete(id); reject(e); }
      });
    }

    _handleWorkerMessage(message) {
      if (message.type === 'rpcResult') {
        const pending = this._rpcPending.get(message.id);
        if (!pending) return;
        this._rpcPending.delete(message.id);
        if (message.ok) pending.resolve(message.value);
        else pending.reject(Object.assign(new Error(message.error?.message || 'Node worker RPC failed'), message.error || {}));
        return;
      }
      if (message.type === 'initError') {
        const error = Object.assign(new Error(message.error?.message || 'Node worker initialization failed'), message.error || {});
        this.loadError = error;
        this.dispatchEvent('loaderror', error);
        return;
      }
      if (message.type !== 'event') return;
      const args = Array.isArray(message.args) ? message.args : [];
      if (message.name === 'console') {
        this.dispatchEvent('console', args[0], args[1] || []);
      } else if (message.name === 'error') {
        this.dispatchEvent('error', args[0], args[1] || '[node runtime env]');
      } else if (message.name === 'serverstart') {
        const port = args[1] != null ? String(args[1]) : null;
        if (port != null) this._serverState.set(port, { listening: true });
        this.dispatchEvent('serverstart', args[0], args[1]);
      } else if (message.name === 'serverclose') {
        const port = args[1] != null ? String(args[1]) : null;
        if (port != null) this._serverState.delete(port);
        this.dispatchEvent('serverclose', args[0], args[1]);
      } else if (message.name === 'filesystemchange') {
        this.dispatchEvent('filesystemchange');
      } else if (message.name === 'network') {
        try { this.network?.dispatchEvent?.(...args); } catch (e) { this.dispatchEvent('error', e, '[node network]'); }
      } else if (message.name === 'socket') {
        const info = args[0] || {};
        const bridge = this._socketBridges.get(info.socketId);
        if (!bridge) return;
        if (info.event === 'open') bridge._onOpen?.();
        else if (info.event === 'data') bridge._onServerData?.(info.args?.[0]);
        else if (info.event === 'close') { bridge._onClose?.(info.args?.[0], info.args?.[1]); this._socketBridges.delete(info.socketId); }
      }
    }

    async _handleHostRequest(method, payload) {
      if (method === 'fs.mutate') {
        return this._applyWorkerFilesystemMutation(payload);
      }
      if (method === 'fs.write') {
        if (!this.filesystem || typeof this.filesystem.writeFileSync !== 'function') throw new Error('FileSystem does not support writeFileSync');
        const data = payload?.data instanceof Uint8Array ? payload.data : new Uint8Array(payload?.data || []);
        this.filesystem.applyRemoteChange?.({ type: 'write', path: payload.path, data }) ??
          this.filesystem.writeFileSync(payload.path, data);
        return true;
      }
      if (method === 'network.request') {
        const response = await this.network.request(payload.url, payload.baseOrigin, payload.data || {}, payload.type || 'fetch');
        if (!response) return null;
        const body = await response.arrayBuffer();
        return { status: response.status, statusText: response.statusText, headers: Array.from(response.headers.entries()), body };
      }
      if (method === 'npm.run') {
        const npm = this._getNpmManager();
        if (!npm) return null;
        const result = await npm.run(payload?.args || []);
        await this.syncFilesystem();
        this.dispatchEvent('filesystemchange');
        return result;
      }
      if (method === 'git.run') {
        const git = this._getGitManager();
        const result = await git.runSerialized(payload?.args || [], {cwd:payload?.cwd || '/'});
        await this.syncFilesystem();
        this.dispatchEvent('filesystemchange');
        return result;
      }
      throw new Error(`Unknown host request: ${method}`);
    }

    _getNpmManager() {
      const NpmClass = globalThis.NPM || globalThis.parent?.NPM;
      if (!NpmClass) return null;
      const runtimeRoot = String(this.rootfolder || '').replace(/^\/+|\/+$/g, '');
      if (!this.npm) {
        this.npm = new NpmClass({
          filesystem: this.filesystem,
          network: this.network,
          rootfolder: runtimeRoot,
          log: {
            log: (...args) => this.dispatchEvent('console', 'log', args),
            logText: (...args) => this.dispatchEvent('console', 'logText', args),
            warn: (...args) => this.dispatchEvent('console', 'warn', args),
            error: (...args) => this.dispatchEvent('console', 'error', args)
          },
          env: this.env,
          commandRunner: async command => await this.terminalCommand(command),
          onFileSystemChange: () => { try { this.dispatchEvent('filesystemchange'); } catch (_) {} }
        });
      } else this.npm.rootfolder = runtimeRoot;
      return this.npm;
    }

    _getGitManager() {
      const GitClass = globalThis.LocalGitService || globalThis.parent?.LocalGitService;
      if (!GitClass) throw new Error('Local Git support has not loaded.');
      const runtimeRoot = String(this.rootfolder || '').replace(/^\/+|\/+$/g, '');
      if (!this.git) this.git = new GitClass(this.filesystem, {rootfolder:runtimeRoot});
      return this.git;
    }

    async _handleNetworkRequest(request, type) {
      await this.ready;
      if (this.loadError) throw this.loadError;
      let body = null;
      try { if (request?.body) body = await request.clone().text(); } catch (_) {}
      const plainRequest = {
        url: request?.url || '', method: request?.method || 'GET',
        headers: request?.headers ? Object.fromEntries(request.headers.entries()) : {},
        body
      };
      const result = await this._sendWorkerRpc('handleRequest', { request: plainRequest, type });
      if (!result) return null;
      return new Response(result.body, { status: result.status, statusText: result.statusText, headers: result.headers || [] });
    }

    async _handleNetworkSocket(absoluteUrl, protocols) {
      await this.ready;
      if (this.loadError) throw this.loadError;
      const result = await this._sendWorkerRpc('handleSocket', { url: absoluteUrl, protocols });
      if (!result?.socketId) return null;
      const socketId = result.socketId;
      const bridge = {
        socketId,
        _onOpen: null,
        _onServerData: null,
        _onClose: null,
        onClientMessage: data => this._sendWorkerRpc('socket.clientMessage', { socketId, data }),
        closeClient: (code, reason) => { this._sendWorkerRpc('socket.closeClient', { socketId, code, reason }).catch(() => {}); },
        sendToClient: data => this._sendWorkerRpc('socket.sendToClient', { socketId, data }).catch(() => {})
      };
      this._socketBridges.set(socketId, bridge);
      return bridge;
    }

    async syncFilesystem() {
      return await this.flushFilesystem();
    }

    async flushFilesystem() {
      if (!this.filesystem || this._destroyed) return false;
      await this.filesystem.flush();
      return true;
    }

    hasListeningServer() {
      for (const state of this._serverState.values()) if (state?.listening) return true;
      return false;
    }

    async waitForServer(timeout = 10000, interval = 50) {
      const start = Date.now();
      while (Date.now() - start <= timeout) {
        if (this.hasListeningServer()) return true;
        try {
          const ports = await this._sendWorkerRpc('getServerState', {});
          if (Array.isArray(ports) && ports.length) return true;
        } catch (_) {}
        await new Promise(r => setTimeout(r, interval));
      }
      return this.hasListeningServer();
    }

    async load() {
      try {
        await this.contextReady;
        this.loaded = true;
        this.dispatchEvent('loaded', this);
        return this;
      } catch (e) {
        this.loadError = e;
        this.dispatchEvent('loaderror', e);
        throw e;
      }
    }

    async terminalCommand(cmd) {
      await this.ready;
      if (this.loadError) throw this.loadError;
      return await this._sendWorkerRpc('terminalCommand', { cmd: String(cmd ?? '') });
    }

    async evalInContext(code) {
      await this.ready;
      if (this.loadError) throw this.loadError;
      return await this._sendWorkerRpc('eval', { code: String(code ?? '') });
    }

    async close() {
      if (this._destroyed) return true;
      try {
        await this.flushFilesystem();
      } finally {
        this.destroy();
      }
      return true;
    }

    destroy() {
      this._destroyed = true;
      this._filesystemUnsubscribe?.();
      this._filesystemUnsubscribe = null;
      this._filesystemFlushUnsubscribe?.();
      this._filesystemFlushUnsubscribe = null;
      this._filesystemPathRevisions.clear();
      try { window.__nodeEmulatorInstances?.delete(this); } catch (_) {}
      for (const [, pending] of this._rpcPending) pending.reject(new Error('Node emulator destroyed'));
      this._rpcPending.clear();
      this._socketBridges.clear();
      try { this.worker?.terminate(); } catch (_) {}
      this.worker = null;
      this.context = null;
      this.loaded = false;
      this._serverState.clear();
    }
  }

  window.NodeEndpoint = NodeEndpoint;
  window.NodeEmulator = NodeEmulator;
})();
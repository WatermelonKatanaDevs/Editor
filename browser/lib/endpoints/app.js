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

  const nodeExecution = async function nodeExecution(boot = {}) {
    const nodeEmulator = boot.nodeEmulator || {};
    const rpc = boot.rpc || (async () => { throw new Error("Worker RPC is not available"); });
    const moduleAssetBaseUrl = String(boot.moduleAssetBaseUrl || '');
    const fetchModuleAsset = typeof globalThis.fetch === 'function'
      ? globalThis.fetch.bind(globalThis)
      : null;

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

        let requestData = { ...(data || {}) };
        if (input instanceof Request) {
          const inputBody = input.body ? await input.clone().arrayBuffer() : undefined;
          requestData = {
            method: input.method,
            headers: Object.fromEntries(new Headers(input.headers || {}).entries()),
            body: inputBody,
            credentials: input.credentials,
            mode: input.mode,
            cache: input.cache,
            redirect: input.redirect,
            referrer: input.referrer,
            referrerPolicy: input.referrerPolicy,
            signal: input.signal,
            ...requestData
          };
          if (data?.headers === undefined) {
            requestData.headers = Object.fromEntries(new Headers(input.headers || {}).entries());
          }
          if (data?.body === undefined) requestData.body = inputBody;
          if (data?.signal === undefined) requestData.signal = input.signal;
        }

        // Normalize non-primitive BodyInit values before the Worker RPC.
        // Blob, FormData, URLSearchParams, and ReadableStream are not plain
        // enumerable objects and cannot be preserved by safeClone().
        const body = requestData.body;
        const isStreamBody = body && typeof body.getReader === 'function';
        const isBinaryBody = body instanceof ArrayBuffer || ArrayBuffer.isView(body);
        const isStructuredBody = typeof Blob === 'function' && body instanceof Blob ||
          typeof FormData === 'function' && body instanceof FormData ||
          body instanceof URLSearchParams ||
          isStreamBody;

        if (isStructuredBody && !isBinaryBody) {
          const normalizedInit = isStreamBody
            ? { ...requestData, duplex: 'half' }
            : requestData;
          const normalizedRequest = new Request(resolvedUrl, normalizedInit);
          requestData.body = await normalizedRequest.arrayBuffer();
          requestData.headers = Object.fromEntries(normalizedRequest.headers.entries());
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
      const error = e?.error instanceof Error ? e.error : Object.assign(new Error(e?.message || 'Uncaught Node runtime error'), {
        filename: e?.filename || '', lineno: e?.lineno || 0, colno: e?.colno || 0
      });
      nodeEmulator.dispatchEvent('error', error, '[node runtime env]');
    });
    globalThis.addEventListener('unhandledrejection', function(event) {
      const reason = event?.reason;
      const error = reason instanceof Error
        ? reason
        : Object.assign(new Error(typeof reason === 'string' ? reason : 'Unhandled promise rejection'), { cause: reason });
      nodeEmulator.dispatchEvent('error', error, '[unhandled promise rejection]');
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
        return nodeEmulator.filesystem || null;
      },
      get rootfolder() {
        return String(nodeEmulator.rootfolder || '').replace(/^\/+|\/+$/g, '');
      },
      get cwd() {
        return String(nodeEmulator.cwd || '/');
      },
    });
    const runtimeServices = Object.freeze({
      fileSystem: fileSystemCapability,
      serverRegistry
    });
    // Private capability surface shared by extracted polyfill modules. It
    // deliberately exposes services rather than the emulator/runtime object.
    const runtimeBridgeNetwork = Object.freeze({
      request(...args) {
        const network = nodeEmulator.network;
        if (!network || typeof network.request !== 'function') {
          throw new Error('Runtime network capability is unavailable.');
        }
        return network.request(...args);
      },
      dispatchEvent(...args) {
        const network = nodeEmulator.network;
        if (!network || typeof network.dispatchEvent !== 'function') {
          throw new Error('Runtime network event capability is unavailable.');
        }
        return network.dispatchEvent(...args);
      },
      createWebSocket(url, protocols) {
        const WebSocketConstructor = globalThis.WebSocket;
        if (typeof WebSocketConstructor !== 'function') {
          throw new Error('Runtime WebSocket capability is unavailable.');
        }
        return new WebSocketConstructor(url, protocols);
      },
      isWebSocketOpen(socket) {
        const WebSocketConstructor = globalThis.WebSocket;
        return typeof WebSocketConstructor === 'function' &&
          !!socket && socket.readyState === WebSocketConstructor.OPEN;
      },
      isWebSocketClosed(socket) {
        const WebSocketConstructor = globalThis.WebSocket;
        return !socket || typeof WebSocketConstructor !== 'function' ||
          socket.readyState === WebSocketConstructor.CLOSED;
      }
    });
    const runtimeBridgeEvents = Object.freeze({
      dispatch(...args) {
        if (typeof nodeEmulator.dispatchEvent !== 'function') {
          throw new Error('Runtime event dispatch capability is unavailable.');
        }
        return nodeEmulator.dispatchEvent(...args);
      }
    });
    let nextTerminalRequestId = 1;
    const runtimeBridgeTerminal = Object.freeze({
      write(text, stream = 'stdout') {
        if (typeof nodeEmulator.dispatchEvent !== 'function') {
          throw new Error('Runtime terminal output capability is unavailable.');
        }
        nodeEmulator.dispatchEvent('terminalwrite', String(stream || 'stdout'), String(text ?? ''));
        return true;
      },
      readLine(options = {}) {
        const signal = options?.signal;
        if (signal != null && (
          typeof signal.addEventListener !== 'function' ||
          typeof signal.removeEventListener !== 'function'
        )) {
          return Promise.reject(new TypeError('The terminal input signal must be an AbortSignal.'));
        }
        const requestId = nextTerminalRequestId++;
        const payload = {
          requestId,
          password: !!options?.password,
          echo: options?.echo !== false
        };
        const getAbortReason = () => {
          if (signal && signal.reason !== undefined) return signal.reason;
          const error = new Error('The operation was aborted.');
          error.name = 'AbortError';
          error.code = 'ABORT_ERR';
          return error;
        };

        return new Promise((resolve, reject) => {
          let settled = false;
          const cleanup = () => signal?.removeEventListener('abort', onAbort);
          const finish = (callback, value) => {
            if (settled) return;
            settled = true;
            cleanup();
            callback(value);
          };
          const onAbort = () => {
            finish(reject, getAbortReason());
            rpc('terminal.cancelReadLine', { requestId }).catch(error => {
              console.error('Failed to cancel terminal input:', error);
            });
          };

          if (signal?.aborted) {
            reject(getAbortReason());
            return;
          }
          signal?.addEventListener('abort', onAbort, { once: true });
          if (signal?.aborted) {
            onAbort();
            return;
          }

          rpc('terminal.readLine', payload).then(
            value => finish(resolve, String(value ?? '')),
            error => finish(reject, error)
          );
        });
      }
    });
    const runtimeBridgeModuleAssets = Object.freeze({
      get baseUrl() {
        return moduleAssetBaseUrl;
      },
      fetch(url, options) {
        if (!fetchModuleAsset) {
          throw new Error('Runtime module asset fetch capability is unavailable.');
        }
        return fetchModuleAsset(url, options);
      }
    });
    const runtimeBridgeDomainContext = Object.freeze({
      get active() {
        return activeDomain;
      },
      setActive(domain) {
        setActiveDomain(domain);
      },
      runInScope(domain, callback, thisArg, args = []) {
        return runInDomainScope(domain, callback, thisArg, args);
      },
      bindPromiseHandler(domain, callback) {
        if (typeof callback !== 'function') return callback;
        return function(...args) {
          return runInDomainScope(domain, callback, this, args);
        };
      },
      invokeCallback(domain, callback, thisArg, args, emitter = null, bound = null, thrown = true) {
        return invokeDomainCallback(domain, callback, thisArg, args, emitter, bound, thrown);
      },
      enter(domain) {
        domainStack.push({ domain, previousDomain: activeDomain });
        setActiveDomain(domain);
      },
      exit(domain) {
        let frameIndex = -1;
        for (let index = domainStack.length - 1; index >= 0; index--) {
          if (domainStack[index].domain === domain) {
            frameIndex = index;
            break;
          }
        }
        if (frameIndex === -1) {
          if (activeDomain === domain) setActiveDomain(undefined);
          return;
        }
        const previousDomain = frameIndex > 0 ? domainStack[frameIndex - 1].domain : undefined;
        domainStack.length = frameIndex;
        setActiveDomain(previousDomain);
      }
    });
    const runtimeBridgeAsyncContext = Object.freeze({
      get currentResource() {
        return currentAsyncResource;
      },
      get AsyncResource() {
        return AsyncResource;
      }
    });
    const runtimeBridgeModuleSystem = Object.freeze({
      createRequire(filename) {
        const requestedPath = String(filename ?? '');
        const currentDirectory = globalThis.process?.cwd?.() || nodeEmulator.cwd || '/';
        const absolutePath = requestedPath.startsWith('/')
          ? requestedPath
          : `${currentDirectory}/${requestedPath}`;
        return createRequireSync(normalizeNodePath(absolutePath));
      },
      isBuiltin(specifier) {
        return resolveBuiltinEntry(specifier) !== null;
      },
      getBuiltinModule(specifier) {
        return getBuiltinModuleExports(specifier);
      },
      get builtinModules() {
        return getBuiltinModuleNames();
      }
    });
    const runtimeBridge = Object.freeze({
      kind: 'worker',
      fileSystem: fileSystemCapability,
      serverRegistry,
      network: runtimeBridgeNetwork,
      events: runtimeBridgeEvents,
      terminal: runtimeBridgeTerminal,
      moduleAssets: runtimeBridgeModuleAssets,
      domainContext: runtimeBridgeDomainContext,
      asyncContext: runtimeBridgeAsyncContext,
      moduleSystem: runtimeBridgeModuleSystem,
      get environment() {
        return ENV_SETTINGS;
      },
      get domain() {
        return domain;
      },
      get pathPrefix() {
        return pathPrefix;
      }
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

    const PACKAGED_BUILTIN_ROOT = '/.editor/runtime/node-polyfills';
    let packagedBuiltinManifestLoaded = false;
    let packagedBuiltinManifestCache = null;

    function readPackagedBuiltinAsset(assetPath) {
      const parts = String(assetPath || '').replace(/\\/g, '/').split('/').filter(Boolean);
      if (!parts.length || parts.some(part => part === '.' || part === '..')) {
        throw new Error('Invalid packaged Node builtin asset path: ' + assetPath);
      }

      const virtualPath = PACKAGED_BUILTIN_ROOT + '/' + parts.join('/');
      const physicalPath = getPhysicalPath(virtualPath);
      const filesystem = nodeEmulator.filesystem;
      if (!filesystem || typeof filesystem.existsSync !== 'function' || !filesystem.existsSync(physicalPath)) {
        return null;
      }
      if (typeof filesystem.isDirectorySync === 'function' && filesystem.isDirectorySync(physicalPath)) {
        return null;
      }
      return String(filesystem.readFileSync(physicalPath, 'utf8') ?? '');
    }

    function getPackagedBuiltinManifest() {
      if (packagedBuiltinManifestLoaded) return packagedBuiltinManifestCache;

      const sourceText = readPackagedBuiltinAsset('manifest.json');
      if (sourceText === null) {
        packagedBuiltinManifestLoaded = true;
        return null;
      }

      let manifest;
      try {
        manifest = JSON.parse(sourceText);
      } catch (error) {
        throw new Error('The packaged Node builtin manifest is invalid JSON: ' + error.message);
      }
      if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.builtins) ||
          manifest.builtins.some(name => typeof name !== 'string' || !name.trim()) ||
          !Array.isArray(manifest.assets) ||
          manifest.assets.some(asset => {
            if (typeof asset !== 'string' || !asset.trim()) return true;
            const parts = asset.replace(/\\/g, '/').split('/').filter(Boolean);
            return !parts.length || parts.some(part => part === '.' || part === '..');
          })) {
        throw new Error('The packaged Node builtin manifest has an invalid format.');
      }

      packagedBuiltinManifestCache = manifest;
      packagedBuiltinManifestLoaded = true;
      return packagedBuiltinManifestCache;
    }

    function readPackagedBuiltinModuleAsset(assetPath) {
      const manifest = getPackagedBuiltinManifest();
      if (!manifest || !manifest.assets.includes(String(assetPath))) return null;
      return readPackagedBuiltinAsset(assetPath);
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
      nextTick: (cb, ...args) => queueMicrotask(() => cb(...args)),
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
    // Runtime-owned Node context is exposed to built-ins through editor:runtime-bridge.
    let httpModule = null;
    let netModule = null;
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

    const moduleCache = new Map(); // Canonical path -> { exports, loaded: boolean, moduleObj }
    const modulePreloadPromises = new Map(); // Canonical path -> in-flight dependency preload
    const modulePreloadWaits = new Map(); // Canonical path -> dependencies whose preloads it awaits
    const specifierMap = new Map(); // Key: "parentDir|specifier" -> Resolved Canonical Path
    const preloadErrors = new Map(); // Key: "parentDir|specifier" -> original preload failure
    const builtinAssetDependencies = new Map(); // Key: "parent builtin|relative specifier" -> asset location
    const builtinAssetDependencyErrors = new Map(); // Same key -> failed private asset resolution

    // Node.js v22.24.0 public builtin compatibility registry. Entries describe both
    // the resolution rules and the implementation available in this browser runtime.
    // Prefix-only modules are intentionally omitted from module.builtinModules.
    const builtinRegistry = new Map([
      ["assert", {"asset":"assert.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["assert/strict", {"asset":"assert/strict.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["async_hooks", {"asset":"async_hooks.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["buffer", {"asset":"buffer.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["child_process", {"asset":"child_process.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["cluster", {"asset":"cluster.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["console", {"asset":"console.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["constants", {"asset":"constants.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["crypto", {"asset":"crypto.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["dgram", {"asset":"dgram.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["diagnostics_channel", {"asset":"diagnostics_channel.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["dns", {"asset":"dns.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["dns/promises", {"asset":"dns/promises.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["domain", {"asset":"domain.js","prefix":"optional","implementation":"polyfill","deprecated":true}],
      ["events", {"asset":"events.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["fs", {"asset":"fs.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["fs/promises", {"asset":"fs/promises.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["http", {"asset":"http.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["http2", {"asset":"http2.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["https", {"asset":"https.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["inspector", {"asset":"inspector.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["inspector/promises", {"asset":"inspector/promises.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["module", {"asset":"module.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["net", {"asset":"net.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["os", {"asset":"os.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["path", {"asset":"path.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["path/posix", {"asset":"path/posix.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["path/win32", {"asset":"path/win32.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["perf_hooks", {"asset":"perf_hooks.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["process", {"asset":"process.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["punycode", {"asset":"punycode.js","prefix":"optional","implementation":"polyfill","deprecated":true}],
      ["querystring", {"asset":"querystring.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["readline", {"asset":"readline.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["readline/promises", {"asset":"readline/promises.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["repl", {"asset":"repl.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["sea", {"asset":"sea.js","prefix":"required","implementation":"polyfill","deprecated":false}],
      ["sqlite", {"asset":"sqlite.js","prefix":"required","implementation":"polyfill","deprecated":false}],
      ["stream", {"asset":"stream.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["stream/consumers", {"asset":"stream/consumers.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["stream/promises", {"asset":"stream/promises.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["stream/web", {"asset":"stream/web.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["string_decoder", {"asset":"string_decoder.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["sys", {"asset":"sys.js","prefix":"optional","implementation":"polyfill","deprecated":true}],
      ["test", {"asset":"test.js","prefix":"required","implementation":"polyfill","deprecated":false}],
      ["test/reporters", {"asset":"test/reporters.js","prefix":"required","implementation":"polyfill","deprecated":false}],
      ["timers", {"asset":"timers.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["timers/promises", {"asset":"timers/promises.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["tls", {"asset":"tls.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["trace_events", {"asset":"trace_events.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["tty", {"asset":"tty.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["url", {"asset":"url.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["util", {"asset":"util.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["util/types", {"asset":"util/types.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["v8", {"asset":"v8.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["vm", {"asset":"vm.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["wasi", {"asset":"wasi.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["worker_threads", {"asset":"worker_threads.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["zlib", {"asset":"zlib.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["_http_agent", {"asset":"_http_agent.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["_http_client", {"asset":"_http_client.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["_http_common", {"asset":"_http_common.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["_http_incoming", {"asset":"_http_incoming.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["_http_outgoing", {"asset":"_http_outgoing.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["_http_server", {"asset":"_http_server.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["_stream_duplex", {"asset":"_stream_duplex.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["_stream_passthrough", {"asset":"_stream_passthrough.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["_stream_readable", {"asset":"_stream_readable.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["_stream_transform", {"asset":"_stream_transform.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["_stream_wrap", {"asset":"_stream_wrap.js","prefix":"optional","implementation":"polyfill","deprecated":true}],
      ["_stream_writable", {"asset":"_stream_writable.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["_tls_common", {"asset":"_tls_common.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
      ["_tls_wrap", {"asset":"_tls_wrap.js","prefix":"optional","implementation":"polyfill","deprecated":false}],
    ].map(([name, metadata]) => [name, Object.freeze({ name, ...metadata })]));

    // Node freezes Module.builtinModules after deriving it from the public
    // builtin registry. Prefix-only IDs are recognized by isBuiltin(), but
    // must not appear in this list.
    const builtinModuleNames = Object.freeze(
      [...builtinRegistry.values()]
        .filter(entry => entry.prefix !== 'required')
        .map(entry => entry.name)
    );

    // These are private runtime capabilities, not public Node.js builtins.
    // Keep their IDs out of builtinModules() and module.isBuiltin().
    const runtimeBridgeModules = new Map([
      ['editor:runtime-bridge', runtimeBridge],
      ['internal/filesystem', runtimeBridge.fileSystem],
      ['internal/server-registry', runtimeBridge.serverRegistry]
    ]);

    const unsupportedBuiltinModules = new Map();
    const unsupportedBuiltinNames = new WeakMap();

    function getRuntimeBridgeModule(specifier, parentPath) {
      if (!String(parentPath || '').startsWith('node:')) return null;
      return runtimeBridgeModules.get(String(specifier)) || null;
    }

    function resolveBuiltinEntry(specifier) {
      if (typeof specifier !== 'string') return null;

      const hasNodePrefix = specifier.startsWith('node:');
      const name = hasNodePrefix ? specifier.slice(5) : specifier;
      const entry = builtinRegistry.get(name);

      if (!entry || (entry.prefix === 'required' && !hasNodePrefix)) return null;
      return entry;
    }

    function createUnknownBuiltinError(specifier) {
      const error = new Error(`No such built-in module: ${specifier}`);
      error.code = 'ERR_UNKNOWN_BUILTIN_MODULE';
      error.module = specifier;
      return error;
    }

    // Resolve every special module ID before ordinary package resolution.
    // A node: request is either a registered builtin or an error; it must
    // never be interpreted as a userland package.
    function isRelativeBuiltinAssetSpecifier(specifier, parentPath) {
      return typeof specifier === 'string' &&
        String(parentPath || '').startsWith('node:') &&
        (specifier.startsWith('./') || specifier.startsWith('../'));
    }

    function getBuiltinAssetDependencyKey(specifier, parentPath) {
      return String(parentPath || '') + '|' + String(specifier || '');
    }

    async function resolveBuiltinAssetDependency(specifier, parentPath) {
      if (!isRelativeBuiltinAssetSpecifier(specifier, parentPath)) return null;

      const dependencyKey = getBuiltinAssetDependencyKey(specifier, parentPath);
      const cached = builtinAssetDependencies.get(dependencyKey);
      if (cached) return cached;

      const previousError = builtinAssetDependencyErrors.get(dependencyKey);
      if (previousError) throw previousError;

      try {
        // Resolve relative imports against the same virtual directory layout
        // used by the hosted node-polyfills folder, but read packaged copies
        // from the project filesystem before attempting a network request.
        const packagedBaseUrl = new URL('https://wk-packaged.invalid/.editor/runtime/node-polyfills/');
        const parentSpecifier = String(parentPath).slice(5);
        const parentEntry = resolveBuiltinEntry(parentPath);
        const parentAsset = parentEntry?.asset || parentSpecifier;
        const parentUrl = new URL(parentAsset, packagedBaseUrl);
        const requestedUrl = new URL(specifier, parentUrl);

        if (
          requestedUrl.origin !== packagedBaseUrl.origin ||
          !requestedUrl.pathname.startsWith(packagedBaseUrl.pathname) ||
          requestedUrl.search ||
          requestedUrl.hash
        ) {
          const error = new Error(
            "Relative Node builtin dependency '" + specifier + "' escapes the builtin asset directory."
          );
          error.code = 'ERR_INVALID_MODULE_SPECIFIER';
          throw error;
        }

        const requestedPath = decodeURIComponent(
          requestedUrl.pathname.slice(packagedBaseUrl.pathname.length)
        );
        const candidatePaths = /\.[^/]+$/.test(requestedPath)
          ? [requestedPath]
          : [
              requestedPath,
              requestedPath + '.js',
              requestedPath + '.cjs',
              requestedPath + '.json',
              requestedPath.replace(/\/+$/, '') + '/index.js'
            ];

        let externalBaseUrl = null;
        if (moduleAssetBaseUrl) {
          externalBaseUrl = new URL(moduleAssetBaseUrl);
          if (!externalBaseUrl.pathname.endsWith('/')) externalBaseUrl.pathname += '/';
        }

        for (const candidatePath of candidatePaths) {
          const packagedSource = readPackagedBuiltinModuleAsset(candidatePath);
          if (packagedSource !== null) {
            const location = {
              isBuiltinAsset: true,
              isPrivateBuiltinAsset: true,
              resolvedPath: 'node:' + candidatePath,
              sourceText: packagedSource
            };
            builtinAssetDependencies.set(dependencyKey, location);
            return location;
          }

          if (!externalBaseUrl || !fetchModuleAsset) continue;

          const candidateUrl = new URL(candidatePath, externalBaseUrl);
          const response = await fetchModuleAsset(candidateUrl.href, { credentials: 'same-origin' });
          if (response.status === 404 || response.status === 410) continue;
          if (!response.ok) {
            throw new Error(
              "Failed to load relative Node builtin dependency '" + specifier +
              "' (" + response.status + " " + response.statusText + ")."
            );
          }

          const location = {
            isBuiltinAsset: true,
            isPrivateBuiltinAsset: true,
            resolvedPath: 'node:' + candidatePath,
            assetUrl: candidateUrl.href,
            sourceText: await response.text()
          };
          builtinAssetDependencies.set(dependencyKey, location);
          return location;
        }

        if (!externalBaseUrl) {
          throw new Error(
            "Cannot resolve relative Node builtin dependency '" + specifier +
            "' required from '" + parentPath +
            "': the asset is not packaged and the module asset base URL is unavailable."
          );
        }
        if (!fetchModuleAsset) {
          throw new Error('Cannot resolve a relative import from a Node builtin: native fetch is unavailable.');
        }

        const error = new Error(
          "Cannot find relative Node builtin dependency '" + specifier +
          "' required from '" + parentPath + "'."
        );
        error.code = 'ERR_MODULE_NOT_FOUND';
        error.module = specifier;
        throw error;
      } catch (error) {
        builtinAssetDependencyErrors.set(dependencyKey, error);
        throw error;
      }
    }

    function resolveBuiltinRequest(specifier, parentPath) {
      if (typeof specifier !== 'string') {
        const error = new TypeError('The "id" argument must be of type string.');
        error.code = 'ERR_INVALID_ARG_TYPE';
        throw error;
      }

      if (isRelativeBuiltinAssetSpecifier(specifier, parentPath)) {
        const dependency = builtinAssetDependencies.get(
          getBuiltinAssetDependencyKey(specifier, parentPath)
        );
        if (dependency) return dependency;
      }

      const runtimeModule = getRuntimeBridgeModule(specifier, parentPath);
      if (runtimeModule) {
        return {
          isBuiltin: true,
          isRuntimeModule: true,
          exports: runtimeModule
        };
      }

      const builtinEntry = resolveBuiltinEntry(specifier);
      if (builtinEntry) {
        if (builtinEntry.implementation === 'unsupported') {
          return {
            isBuiltin: true,
            exports: getUnsupportedBuiltin(builtinEntry),
            builtinEntry
          };
        }

        const packagedSource = readPackagedBuiltinModuleAsset(builtinEntry.asset);
        if (packagedSource !== null) {
          return {
            isBuiltinAsset: true,
            builtinEntry,
            resolvedPath: `node:${builtinEntry.name}`,
            sourceText: packagedSource
          };
        }

        if (!moduleAssetBaseUrl) {
          const error = new Error(
            `Cannot load Node built-in '${specifier}': the module asset base URL was not configured.`
          );
          error.code = 'ERR_UNSUPPORTED_BUILTIN';
          error.module = builtinEntry.name;
          throw error;
        }

        return {
          isBuiltinAsset: true,
          builtinEntry,
          resolvedPath: `node:${builtinEntry.name}`,
          assetUrl: new URL(builtinEntry.asset, moduleAssetBaseUrl).href
        };
      }

      if (specifier.startsWith('node:')) {
        throw createUnknownBuiltinError(specifier);
      }

      return null;
    }

    function getBuiltinModuleNames() {
      return builtinModuleNames;
    }

    function createUnsupportedBuiltinError(entry, member = '') {
      const suffix = member ? '.' + member : '';
      const error = new Error(
        "The Node.js builtin '" + entry.name + suffix + "' is not supported by this browser runtime."
      );
      error.code = 'ERR_UNSUPPORTED_BUILTIN';
      error.module = entry.name;
      return error;
    }

    function getUnsupportedBuiltin(entry) {
      if (unsupportedBuiltinModules.has(entry.name)) {
        return unsupportedBuiltinModules.get(entry.name);
      }

      const createUnsupportedMethod = member => function() {
        throw createUnsupportedBuiltinError(entry, member);
      };
      let shim;
      shim = new Proxy(function unsupportedBuiltin() {
        throw createUnsupportedBuiltinError(entry);
      }, {
        get(target, property, receiver) {
          if (property === 'then') return undefined;
          if (property === 'default') return shim;
          if (property === Symbol.toStringTag) return 'UnsupportedBuiltin';
          if (property === 'name') return entry.name;
          if (Reflect.has(target, property)) return Reflect.get(target, property, receiver);
          if (typeof property === 'symbol') return undefined;
          return createUnsupportedMethod(String(property));
        },
        apply() {
          throw createUnsupportedBuiltinError(entry);
        },
        construct() {
          throw createUnsupportedBuiltinError(entry);
        }
      });

      unsupportedBuiltinNames.set(shim, entry.name);
      unsupportedBuiltinModules.set(entry.name, shim);
      return shim;
    }

    // Builtin polyfill assets are preloaded before user code starts. Keep
    // this path synchronous and return the exact exports object from the
    // canonical module cache; unsupported entries share require()'s memoized shim.
    function getBuiltinModuleExports(specifier) {
      if (typeof specifier !== 'string') {
        const error = new TypeError('The "id" argument must be of type string.');
        error.code = 'ERR_INVALID_ARG_TYPE';
        throw error;
      }

      const entry = resolveBuiltinEntry(specifier);
      if (!entry) return undefined;
      if (entry.implementation === 'unsupported') return getUnsupportedBuiltin(entry);

      const resolvedPath = 'node:' + entry.name;
      const cached = moduleCache.get(resolvedPath);
      if (!cached) {
        // Builtin source assets are fetched during startup, never from this
        // synchronous API. A missing cache entry is a loader invariant failure.
        const error = new Error(`Node.js builtin '${specifier}' was not preloaded before synchronous lookup.`);
        error.code = 'ERR_BUILTIN_MODULE_NOT_PRELOADED';
        throw error;
      }

      return executeModuleSync(resolvedPath);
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
      if (!filesystem) throw new Error("Runtime filesystem is not initialized.");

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
    async function lookupFileInZip(moduleSpecifier, parentDir, parentPath) {
      const builtin = resolveBuiltinRequest(moduleSpecifier, parentPath);
      if (builtin) return builtin;

      if (isRelativeBuiltinAssetSpecifier(moduleSpecifier, parentPath)) {
        return await resolveBuiltinAssetDependency(moduleSpecifier, parentPath);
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
      if (value && (typeof value === 'object' || typeof value === 'function') &&
          unsupportedBuiltinNames.has(value)) {
        return new Proxy({ default: value }, {
          get(target, property, receiver) {
            if (Reflect.has(target, property)) return Reflect.get(target, property, receiver);
            return value[property];
          }
        });
      }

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
      const location = await lookupFileInZip(fileSpecifier, parentDir, parentFilePath);

      if (location.isBuiltin) return namespaceFromExports(location.exports);

      const resolvedPath = location.resolvedPath;
      const existing = esmModuleRecords.get(resolvedPath);
      if (existing) return existing.loading ? existing.namespace : existing.promise;

      if (resolvedPath.endsWith('.json')) {
        const raw = typeof location.sourceText === 'string'
          ? location.sourceText
          : runtimeServices.fileSystem.instance.readFileSync(location.zipPath, 'utf8');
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
      // Node's ESM and CommonJS modules share the same process singleton.
      const processForModule = globalThis.process;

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
     * Phase 1: Pre-loader (Asynchronous dependency pre-fetching)
     */
    function hasModulePreloadWaitPath(startPath, targetPath, visited = new Set()) {
      if (startPath === targetPath) return true;
      if (visited.has(startPath)) return false;
      visited.add(startPath);

      for (const nextPath of modulePreloadWaits.get(startPath) || []) {
        if (hasModulePreloadWaitPath(nextPath, targetPath, visited)) return true;
      }
      return false;
    }

    async function preloadModule(moduleSpecifier, currentFilePath, ancestors = new Set()) {
      const parentDir = dirname(currentFilePath);
      const location = await lookupFileInZip(moduleSpecifier, parentDir, currentFilePath);

      // Runtime capabilities and unsupported builtins are already synchronous
      // values; only asset-backed builtins enter the dependency preload graph.
      if (location.isBuiltin) return location;

      const resolvedPath = location.resolvedPath;
      const mapKey = `${parentDir}|${moduleSpecifier}`;
      specifierMap.set(mapKey, resolvedPath);
      preloadErrors.delete(mapKey);

      // A cycle may revisit an ancestor whose cache entry has already been
      // reserved. Do not await that ancestor's own in-flight preload.
      if (ancestors.has(resolvedPath)) return location;

      const pendingPreload = modulePreloadPromises.get(resolvedPath);
      if (pendingPreload) {
        // Parallel dependency traversal can encounter a cycle through sibling
        // branches (A -> B and B -> A). The target's module cache entry has
        // already been reserved, so do not await a preload that is waiting on
        // this module in return.
        const waitingModulePath = String(currentFilePath || '');
        if (waitingModulePath && hasModulePreloadWaitPath(resolvedPath, waitingModulePath)) {
          return location;
        }

        let waitingDependencies = modulePreloadWaits.get(waitingModulePath);
        if (!waitingDependencies) {
          waitingDependencies = new Set();
          modulePreloadWaits.set(waitingModulePath, waitingDependencies);
        }
        waitingDependencies.add(resolvedPath);
        try {
          await pendingPreload;
        } finally {
          waitingDependencies.delete(resolvedPath);
          if (waitingDependencies.size === 0) modulePreloadWaits.delete(waitingModulePath);
        }
        return location;
      }

      // A cache entry without a pending preload has completed dependency
      // discovery and is safe for synchronous execution.
      if (moduleCache.has(resolvedPath)) return location;

      const nextAncestors = new Set(ancestors);
      nextAncestors.add(resolvedPath);

      const preloadPromise = (async () => {
        const filesystem = runtimeServices.fileSystem.instance;

        if (resolvedPath.endsWith('.json')) {
          const jsonText = typeof location.sourceText === 'string'
            ? location.sourceText
            : filesystem.readFileSync(location.zipPath, 'utf8');
          const parsedJson = JSON.parse(jsonText);

          moduleCache.set(resolvedPath, {
            exports: parsedJson,
            moduleObj: { exports: parsedJson },
            loaded: true
          });

          return;
        }

        let rawSource;
        if (typeof location.sourceText === 'string') {
          rawSource = location.sourceText;
        } else if (location.isBuiltinAsset) {
          if (!fetchModuleAsset) {
            throw new Error('Native fetch is unavailable for Node built-in module assets.');
          }

          const response = await fetchModuleAsset(location.assetUrl, { credentials: 'same-origin' });
          if (!response.ok) {
            throw new Error(
              `Failed to load Node built-in module '${moduleSpecifier}' (${response.status} ${response.statusText}).`
            );
          }
          rawSource = await response.text();
        } else {
          rawSource = filesystem.readFileSync(location.zipPath, 'utf8');
        }

        const moduleIsESM = location.isBuiltinAsset
          ? false
          : await isESModulePath(resolvedPath);

        // Reserve the module container before walking dependencies so circular
        // CommonJS graphs can refer back to this module without deadlocking.
        const moduleObj = { exports: {} };
        const cachedEntry = {
          exports: moduleObj.exports,
          moduleObj,
          loaded: false,
          rawSource,
          location,
          isESModule: moduleIsESM
        };
        moduleCache.set(resolvedPath, cachedEntry);

        const childSpecifiers = extractRequireSpecifiers(rawSource);
        await Promise.all(childSpecifiers.map(async childSpecifier => {
          const childKey = `${dirname(resolvedPath)}|${childSpecifier}`;
          try {
            await preloadModule(childSpecifier, resolvedPath, nextAncestors);
            preloadErrors.delete(childKey);
          } catch (error) {
            // Optional dependencies may be absent. Preserve the failure so a
            // later synchronous require reports it without attempting a fetch.
            preloadErrors.set(childKey, error);
          }
        }));
      })();

      modulePreloadPromises.set(resolvedPath, preloadPromise);
      try {
        await preloadPromise;
      } finally {
        if (modulePreloadPromises.get(resolvedPath) === preloadPromise) {
          modulePreloadPromises.delete(resolvedPath);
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
        const builtin = resolveBuiltinRequest(moduleSpecifier, currentFilePath);

        if (builtin) {
          if (builtin.isBuiltin) return builtin.exports;

          const builtinPath = builtin.resolvedPath;
          if (moduleCache.has(builtinPath)) {
            return executeModuleSync(builtinPath);
          }

          const dependencyKey = getBuiltinAssetDependencyKey(moduleSpecifier, currentFilePath);
          const dependencyError = builtinAssetDependencyErrors.get(dependencyKey);
          const builtinName = builtin.builtinEntry?.name || builtinPath;
          const preloadKeys = [
            `${parentDir}|${moduleSpecifier}`,
            `${parentDir}|${builtinName}`,
            `${parentDir}|node:${builtinName}`
          ];
          const preloadError = dependencyError || preloadKeys
            .map(key => preloadErrors.get(key))
            .find(Boolean);
          const error = new Error(
            `Node.js builtin dependency '${moduleSpecifier}' was registered but was not preloaded before synchronous module execution.` +
            (preloadError ? ` Preloading failed: ${preloadError.message || preloadError}` : '')
          );
          error.code = 'ERR_BUILTIN_NOT_PRELOADED';
          error.module = builtinName;
          if (preloadError) error.cause = preloadError;
          throw error;
        }

        if (isRelativeBuiltinAssetSpecifier(moduleSpecifier, currentFilePath)) {
          const dependencyKey = getBuiltinAssetDependencyKey(moduleSpecifier, currentFilePath);
          const preloadError = builtinAssetDependencyErrors.get(dependencyKey);
          const error = new Error(
            `Relative dependency '${moduleSpecifier}' from Node builtin '${currentFilePath}' was not preloaded.` +
            (preloadError ? ` Preloading failed: ${preloadError.message || preloadError}` : '')
          );
          error.code = 'ERR_BUILTIN_NOT_PRELOADED';
          error.module = moduleSpecifier;
          if (preloadError) error.cause = preloadError;
          throw error;
        }

        // 3. Direct specifier map lookup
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

      const moduleExports = cached.moduleObj.exports !== undefined ? cached.moduleObj.exports : cached.exports;
      if (resolvedPath === 'node:http') httpModule = moduleExports;
      else if (resolvedPath === 'node:net') netModule = moduleExports;
      return moduleExports;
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

    // Built-in assets are fetched and evaluated by the entrypoint dependency loader on demand.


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
      if (!httpModule) httpModule = await requireModule('http');
      // ==========================================
      // 2. HANDLE STANDARD HTTP/EXPRESS TRAFFIC
      // ==========================================
      return await new Promise((resolve, reject) => {
        const method = request.method || 'GET';
        const headers = request.headers || {};
        const body = request?.body ?? null;

        const requestPath = urlObj.pathname + urlObj.search;
        const req = new httpModule.IncomingMessage(requestPath, method, headers, body);
        const res = new httpModule.ServerResponse(resolve);

        // Stream and application errors must reject the transport request instead
        // of leaving the host waiting for a response that can no longer complete.
        req.once('error', reject);
        res.once('error', reject);
        res.once('close', () => {
          if (!res.writableFinished) {
            reject(new Error('HTTP response closed before it finished.'));
          }
        });

        try {
          server.emit('request', req, res);
        } catch (error) {
          res.destroy(error);
          reject(error);
        }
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
      if (!httpModule) httpModule = await requireModule('http');
      if (!netModule) netModule = await requireModule('net');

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
          if (mockBackend._closed) return;
          mockBackend._closed = true;
          nodeEmulator.network.dispatchEvent('websocket',absoluteUrl,{
            status: code,
            contentType: 'text/plain',
            type: 'server close',
            size: 0,
            data: String(code) + " " + String(reason || "")
          });
          // Preserve frame ordering: sendToClient queues any final close
          // frame first, so the browser must observe it before the close event.
          setTimeout(() => {
            postSocketEvent(mockBackend, 'close', code, reason);
            if (typeof mockBackend._onClose === 'function') {
              mockBackend._onClose(code, reason);
            }
          }, 0);
          if (typeof mockBackend._onTransportClose === 'function') {
            mockBackend._onTransportClose();
          }
        },

        onClientClose: function(code = 1000, reason = "") {
          if (mockBackend._closed) return;
          let reasonText = String(reason || "");
          const encoder = new TextEncoder();
          let reasonBytes = encoder.encode(reasonText);
          while (reasonBytes.byteLength > 123 && reasonText.length) {
            reasonText = reasonText.slice(0, -1);
            reasonBytes = encoder.encode(reasonText);
          }
          const payload = new Uint8Array(2 + reasonBytes.byteLength);
          payload[0] = (Number(code) >>> 8) & 0xff;
          payload[1] = Number(code) & 0xff;
          payload.set(reasonBytes, 2);

          const mask = new Uint8Array(4);
          if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
            crypto.getRandomValues(mask);
          } else {
            for (let i = 0; i < mask.length; i++) mask[i] = Math.floor(Math.random() * 256);
          }

          const frame = new Uint8Array(6 + payload.byteLength);
          frame[0] = 0x88;
          frame[1] = 0x80 | payload.byteLength;
          frame.set(mask, 2);
          for (let i = 0; i < payload.byteLength; i++) {
            frame[6 + i] = payload[i] ^ mask[i & 3];
          }
          mockBackend.onClientMessage(frame);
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

      class ServerSideSocket extends netModule.Socket {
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
          this.bytesRead = 0;
          this.bytesWritten = 0;
          // This is a browser-side Node net.Socket polyfill. Do not assume that
          // Node's native stream internals exist: create/augment the state objects
          // explicitly, while preserving the polyfill's existing state objects.
          this._readableState = this._readableState || {};
          Object.assign(this._readableState, {
            highWaterMark: 16 * 1024,
            endEmitted: false,
            ended: false,
            destroyed: false,
            flowing: true,
            objectMode: !!this._readableState.objectMode,
            encoding: this._readableState.encoding || null
          });

          this._writableState = this._writableState || {};
          Object.assign(this._writableState, {
            highWaterMark: 16 * 1024,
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
      serverSideSocket.once('close', () => {
        mockBackend.closeClient(1006, 'Server-side WebSocket transport closed');
      });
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

      const req = new httpModule.IncomingMessage(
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

          // Standalone archives include a manifest listing the builtin assets
          // referenced by project code. Hosted projects retain the full preload
          // path so dynamic process.getBuiltinModule() calls remain compatible.
          const packagedManifest = getPackagedBuiltinManifest();
          let builtinEntries;
          if (packagedManifest) {
            const builtinNames = new Set(packagedManifest.builtins);
            if (!builtinNames.has('process')) {
              throw new Error('The packaged Node builtin manifest is missing the required process module.');
            }
            builtinEntries = Array.from(builtinNames, name => {
              const entry = builtinRegistry.get(name);
              if (!entry || entry.implementation !== 'polyfill') {
                throw new Error('The packaged Node builtin manifest references an unknown module: ' + name);
              }
              if (!packagedManifest.assets.includes(entry.asset)) {
                throw new Error('The packaged Node builtin manifest is missing the main asset for: ' + name);
              }
              return entry;
            });
          } else {
            builtinEntries = [...builtinRegistry.values()].filter(
              entry => entry.implementation === 'polyfill'
            );
          }
          await Promise.all(
            builtinEntries.map(entry => preloadModule(`node:${entry.name}`, entryFile))
          );

          // Execute the already-preloaded process polyfill before user code so
          // the existing global process object receives getBuiltinModule().
          await requireModule('node:process');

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
    let nextNetworkRequestId = 1;
    let nextResponseStreamId = 1;
    const hostRequests = new Map();
    const responseStreams = new Map();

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
      if (value instanceof Error) {
        if (seen.has(value)) return '[Circular]';
        seen.add(value);
        return {
          name: value.name,
          message: value.message,
          stack: value.stack,
          cause: value.cause === undefined ? undefined : safeClone(value.cause, seen),
          code: value.code,
          modulePath: value.modulePath,
          filename: value.filename,
          lineno: value.lineno,
          colno: value.colno
        };
      }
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
      getFileSize(path) {
        const normalized = this._normalize(path);
        if (!this._files.has(normalized)) return null;
        return this._files.get(normalized).byteLength;
      }
      readFileRangeSync(path, position = 0, length = Infinity) {
        const normalized = this._normalize(path);
        if (!this._files.has(normalized)) return null;

        const data = this._files.get(normalized);
        const start = Number(position);
        const size = Number(length);
        if (!Number.isInteger(start) || start < 0 ||
            !(size === Infinity || (Number.isInteger(size) && size >= 0))) {
          throw new RangeError('The file range must use a non-negative integer position and length.');
        }

        const end = size === Infinity ? data.byteLength : Math.min(data.byteLength, start + size);
        return data.subarray(start, end);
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

      const streamId = response.body ? nextResponseStreamId++ : null;
      if (streamId !== null) {
        responseStreams.set(streamId, {
          reader: response.body.getReader(),
          pendingChunk: null,
          pendingOffset: 0
        });
      }

      return {
        status: response.status,
        statusText: response.statusText,
        headers: Array.from(response.headers.entries()),
        body: null,
        streamId
      };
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
        case 'readResponseStream': {
          const streamId = message.payload.streamId;
          const state = responseStreams.get(streamId);
          if (!state) return { done: true };

          try {
            if (!state.pendingChunk) {
              const result = await state.reader.read();
              if (result.done) {
                responseStreams.delete(streamId);
                try { state.reader.releaseLock(); } catch (_) {}
                return { done: true };
              }

              state.pendingChunk = result.value instanceof Uint8Array
                ? result.value
                : new Uint8Array(result.value);
              state.pendingOffset = 0;
            }

            const bytes = state.pendingChunk;
            const start = state.pendingOffset;
            const end = Math.min(start + 65536, bytes.byteLength);
            const chunk = bytes.buffer.slice(
              bytes.byteOffset + start,
              bytes.byteOffset + end
            );

            state.pendingOffset = end;
            if (end >= bytes.byteLength) {
              state.pendingChunk = null;
              state.pendingOffset = 0;
            }

            return { done: false, chunk };
          } catch (error) {
            responseStreams.delete(streamId);
            try { state.reader.releaseLock(); } catch (_) {}
            throw error;
          }
        }
        case 'cancelResponseStream': {
          const streamId = message.payload.streamId;
          const state = responseStreams.get(streamId);
          if (!state) return false;

          responseStreams.delete(streamId);
          state.pendingChunk = null;
          state.pendingOffset = 0;
          try {
            await state.reader.cancel(message.payload.reason || undefined);
          } finally {
            try { state.reader.releaseLock(); } catch (_) {}
          }
          return true;
        }
        case 'handleSocket': {
          const backend = await global.handleSocket(message.payload.url, message.payload.protocols);
          if (!backend) return null;
          const socketId = runtime.nextSocketId++;
          backend.__socketId = socketId;
          backend._onTransportClose = () => runtime.sockets.delete(socketId);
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
          if (typeof backend.onClientClose !== 'function') {
            throw new Error('The virtual WebSocket backend cannot receive client close frames.');
          }
          backend.onClientClose(message.payload.code, message.payload.reason);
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
          const requestId = nextNetworkRequestId++;
          const signal = data?.signal;
          if (signal?.aborted) {
            throw signal.reason || Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
          }

          const requestData = { ...(data || {}) };
          delete requestData.signal;

          let responseController = null;
          let responseStreamCancelled = false;
          let responseStreamFinished = false;
          const getAbortError = () =>
            signal?.reason || Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });
          const cancelRequest = () => {
            responseStreamCancelled = true;
            const controller = responseController;
            responseController = null;
            signal?.removeEventListener('abort', cancelRequest);
            if (controller) {
              try { controller.error(getAbortError()); } catch (_) {}
            }
            hostRpc('network.cancelRequest', {
              requestId,
              reason: String(getAbortError().message || getAbortError())
            }).catch(() => {});
          };

          signal?.addEventListener('abort', cancelRequest, { once: true });

          try {
            const result = await hostRpc('network.request', {
              requestId,
              url,
              baseOrigin,
              data: requestData,
              type
            });
            if (signal?.aborted) {
              cancelRequest();
              throw getAbortError();
            }
            if (!result) {
              signal?.removeEventListener('abort', cancelRequest);
              return null;
            }

            let responseBody = result.body ?? null;
            if (result.streamId != null) {
              const streamId = result.streamId;
              responseBody = new ReadableStream({
                start(controller) {
                  responseController = controller;
                },
                async pull(controller) {
                  if (responseStreamCancelled || signal?.aborted) return;
                  try {
                    const chunkResult = await hostRpc('network.readResponseStream', { streamId });
                    if (responseStreamCancelled) return;
                    if (chunkResult.done) {
                      responseStreamFinished = true;
                      responseController = null;
                      signal?.removeEventListener('abort', cancelRequest);
                      controller.close();
                      return;
                    }

                    const chunk = chunkResult.chunk instanceof ArrayBuffer
                      ? new Uint8Array(chunkResult.chunk)
                      : new Uint8Array(chunkResult.chunk || []);
                    controller.enqueue(chunk);
                  } catch (error) {
                    if (responseStreamCancelled) return;
                    responseStreamFinished = true;
                    responseController = null;
                    signal?.removeEventListener('abort', cancelRequest);
                    try { controller.error(signal?.aborted ? getAbortError() : error); } catch (_) {}
                  }
                },
                cancel(reason) {
                  if (responseStreamCancelled || responseStreamFinished) return;
                  responseStreamCancelled = true;
                  responseController = null;
                  signal?.removeEventListener('abort', cancelRequest);
                  hostRpc('network.cancelRequest', {
                    requestId,
                    reason: String(reason?.message || reason || '')
                  }).catch(() => {});
                }
              });
            } else {
              signal?.removeEventListener('abort', cancelRequest);
            }

            return new Response(responseBody, {
              status: result.status,
              statusText: result.statusText,
              headers: result.headers || []
            });
          } catch (error) {
            signal?.removeEventListener('abort', cancelRequest);
            if (!responseStreamCancelled) cancelRequest();
            if (signal?.aborted) throw getAbortError();
            throw error;
          }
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
      // Keep the legacy global binding for host-side integrations that have
      // not moved behind the Node module loader. Runtime services use the
      // filesystem capability backed by this WorkerFileSystemProxy.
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
        const runtimeServices = await fn({
          
          nodeEmulator,
          rpc: hostRpc,
          hostOrigin: initialHostContext.origin,
          hostURL: initialHostContext.url,
          currentPageUrl: config.currentPageUrl,
          moduleAssetBaseUrl: config.moduleAssetBaseUrl,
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
          self.postMessage({ type: 'rpcResult', id: message.id, ok: true, value });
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
      this._responseStreams = new Map();
      this._networkRequestControllers = new Map();
      this._networkResponseStreams = new Map();
      this._networkResponseStreamId = 1;
      this._terminalInputHandler = null;
      this._terminalInputOwner = null;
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
      let moduleAssetBaseUrl = String(this.options?.moduleAssetBaseUrl || '');
      try {
        const emulatorScript = Array.from(document.scripts || []).map(script => script.src)
          .find(src => /\/lib\/endpoints\/app\.js(?:[?#]|$)/.test(src));
        if (emulatorScript) {
          moduleParserUrls = {
            acorn: new URL('../../external/acorn.js', emulatorScript).href,
            astring: new URL('../../external/astring.js', emulatorScript).href
          };
          if (!moduleAssetBaseUrl) {
            moduleAssetBaseUrl = new URL('node-polyfills/', emulatorScript).href;
          }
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
        moduleAssetBaseUrl,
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
                if (value && value.chunk instanceof ArrayBuffer) transfer.push(value.chunk);
                for (const entry of value?.authoritative || []) {
                  if (entry?.data instanceof ArrayBuffer) transfer.push(entry.data);
                }
                worker.postMessage({ type: 'hostResponse', id: message.id, ok: true, value }, transfer);
              })
              .catch(error => worker.postMessage({ type: 'hostResponse', id: message.id, ok: false, error: { name: error.name, message: error.message, stack: error.stack, code: error.code } }));
            return;
          }
          if (message.type === 'event' ||
              message.type === 'rpcResult' ||
              message.type === 'initError') this._handleWorkerMessage(message);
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
          this._failResponseStreams(error);
          fail(error);

          try {
            this.dispatchEvent('error', error, '[node worker]');
          } catch (listenerError) {
            console.error('[node worker] Error listener failed while handling worker error:', listenerError);
            console.error('[node worker] Original worker error:', error);
          }
        };
        worker.onmessageerror = event => {
          const error = new Error('Node emulator Worker message could not be deserialized');
          error.event = event;
          for (const pending of this._rpcPending.values()) {
            try { pending.reject(error); } catch (pendingError) { console.error('[node worker] Failed to reject pending RPC:', pendingError); }
          }
          this._rpcPending.clear();
          this._failResponseStreams(error);
          fail(error);
          try { this.dispatchEvent('error', error, '[node worker message]'); }
          catch (listenerError) { console.error('[node worker] Message error listener failed:', listenerError); }
        };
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

    _failResponseStreams(error) {
      for (const state of this._responseStreams.values()) {
        state.cancelled = true;
        state.closed = true;
        if (state.controller) {
          try { state.controller.error(error); } catch (_) {}
          state.controller = null;
        }
      }
      this._responseStreams.clear();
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
      } else if (message.name === 'terminalwrite') {
        this.dispatchEvent('terminalwrite', String(args[0] || 'stdout'), String(args[1] ?? ''));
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
        if (info.event === 'open') {
          bridge.readyState = 1;
          bridge._onOpen?.();
        }
        else if (info.event === 'data') bridge._onServerData?.(info.args?.[0]);
        else if (info.event === 'close') {
          bridge.readyState = 3;
          bridge._onClose?.(info.args?.[0], info.args?.[1]);
          this._socketBridges.delete(info.socketId);
        }
      }
    }

    setTerminalInputHandler(handler, owner = handler) {
      if (handler == null) {
        if (owner != null && this._terminalInputOwner !== owner) return false;
        this._terminalInputHandler = null;
        this._terminalInputOwner = null;
        return true;
      }
      if (typeof handler.requestInput !== 'function' || typeof handler.cancelInput !== 'function') {
        throw new TypeError('A terminal input handler must implement requestInput() and cancelInput().');
      }
      if (this._terminalInputHandler && this._terminalInputHandler !== handler) {
        this._terminalInputHandler.cancelInput();
      }
      this._terminalInputHandler = handler;
      this._terminalInputOwner = owner ?? handler;
      return true;
    }

    async _handleHostRequest(method, payload) {
      if (method === 'terminal.readLine') {
        if (!this._terminalInputHandler) {
          throw new Error('Interactive readline input requires an attached editor terminal.');
        }
        return await this._terminalInputHandler.requestInput(payload || {});
      }
      if (method === 'terminal.cancelReadLine') {
        return this._terminalInputHandler?.cancelInput(payload?.requestId) || false;
      }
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
        const requestId = payload?.requestId;
        const controller = new AbortController();
        this._networkRequestControllers.set(requestId, controller);

        try {
          const requestData = { ...(payload.data || {}), signal: controller.signal };
          const response = await this.network.request(
            payload.url,
            payload.baseOrigin,
            requestData,
            payload.type || 'fetch'
          );
          if (!response) {
            this._networkRequestControllers.delete(requestId);
            return null;
          }

          let streamId = null;
          if (response.body) {
            streamId = this._networkResponseStreamId++;
            this._networkResponseStreams.set(streamId, {
              requestId,
              reader: response.body.getReader(),
              controller,
              pendingChunk: null,
              pendingOffset: 0
            });
          } else {
            this._networkRequestControllers.delete(requestId);
          }

          return {
            status: response.status,
            statusText: response.statusText,
            headers: Array.from(response.headers.entries()),
            body: null,
            streamId
          };
        } catch (error) {
          this._networkRequestControllers.delete(requestId);
          throw error;
        }
      }
      if (method === 'network.readResponseStream') {
        const streamId = payload?.streamId;
        const state = this._networkResponseStreams.get(streamId);
        if (!state) return { done: true };

        try {
          if (!state.pendingChunk) {
            const result = await state.reader.read();
            if (result.done) {
              this._networkResponseStreams.delete(streamId);
              this._networkRequestControllers.delete(state.requestId);
              try { state.reader.releaseLock(); } catch (_) {}
              return { done: true };
            }
            state.pendingChunk = result.value instanceof Uint8Array
              ? result.value
              : new Uint8Array(result.value);
            state.pendingOffset = 0;
          }

          const bytes = state.pendingChunk;
          const start = state.pendingOffset;
          const end = Math.min(start + 65536, bytes.byteLength);
          const chunk = bytes.buffer.slice(
            bytes.byteOffset + start,
            bytes.byteOffset + end
          );
          state.pendingOffset = end;
          if (end >= bytes.byteLength) {
            state.pendingChunk = null;
            state.pendingOffset = 0;
          }
          return { done: false, chunk };
        } catch (error) {
          this._networkResponseStreams.delete(streamId);
          this._networkRequestControllers.delete(state.requestId);
          try { state.reader.releaseLock(); } catch (_) {}
          throw error;
        }
      }
      if (method === 'network.cancelRequest') {
        const requestId = payload?.requestId;
        const controller = this._networkRequestControllers.get(requestId);
        const reason = Object.assign(
          new Error(payload?.reason || 'The operation was aborted.'),
          { name: 'AbortError' }
        );
        if (controller && !controller.signal.aborted) controller.abort(reason);

        const matchingStreams = [...this._networkResponseStreams.entries()]
          .filter(([, state]) => state.requestId === requestId);
        await Promise.all(matchingStreams.map(async ([streamId, state]) => {
          this._networkResponseStreams.delete(streamId);
          state.pendingChunk = null;
          state.pendingOffset = 0;
          try {
            await state.reader.cancel(reason);
          } catch (_) {
          } finally {
            try { state.reader.releaseLock(); } catch (_) {}
          }
        }));
        this._networkRequestControllers.delete(requestId);
        return !!controller || matchingStreams.length > 0;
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
      const body = request?.body
        ? await request.clone().arrayBuffer()
        : null;
      const plainRequest = {
        url: request?.url || '', method: request?.method || 'GET',
        headers: request?.headers ? Object.fromEntries(request.headers.entries()) : {},
        body
      };
      const result = await this._sendWorkerRpc('handleRequest', { request: plainRequest, type });
      if (!result) return null;
      if (this._destroyed) {
        throw new Error('Node emulator destroyed before the HTTP response was delivered.');
      }

      let responseBody = result.body ?? null;
      if (result.streamId != null) {
        const emulator = this;
        const state = {
          streamId: result.streamId,
          controller: null,
          cancelled: false,
          closed: false
        };
        this._responseStreams.set(state.streamId, state);

        responseBody = new ReadableStream({
          start(controller) {
            state.controller = controller;
          },
          async pull(controller) {
            if (state.cancelled || state.closed) return;

            try {
              const chunkResult = await emulator._sendWorkerRpc(
                'readResponseStream',
                { streamId: state.streamId }
              );
              if (state.cancelled || state.closed) return;

              if (chunkResult.done) {
                state.closed = true;
                state.controller = null;
                emulator._responseStreams.delete(state.streamId);
                controller.close();
                return;
              }

              const chunk = chunkResult.chunk instanceof ArrayBuffer
                ? new Uint8Array(chunkResult.chunk)
                : new Uint8Array(chunkResult.chunk || []);
              controller.enqueue(chunk);
            } catch (error) {
              if (state.cancelled || state.closed) return;
              state.closed = true;
              state.controller = null;
              emulator._responseStreams.delete(state.streamId);
              try { controller.error(error); } catch (_) {}
            }
          },
          async cancel(reason) {
            if (state.cancelled || state.closed) return;
            state.cancelled = true;
            state.controller = null;
            emulator._responseStreams.delete(state.streamId);

            try {
              await emulator._sendWorkerRpc('cancelResponseStream', {
                streamId: state.streamId,
                reason: String(reason?.message || reason || '')
              });
            } catch (_) {
              // The emulator may already be shutting down; its Worker owns
              // and releases any remaining response readers during teardown.
            }
          }
        }, { highWaterMark: 0 });
      }

      try {
        return new Response(responseBody, {
          status: result.status,
          statusText: result.statusText,
          headers: result.headers || []
        });
      } catch (error) {
        if (result.streamId != null) {
          const state = this._responseStreams.get(result.streamId);
          if (state) this._cancelResponseStream(state, error);
        }
        throw error;
      }
    }

    async _handleNetworkSocket(absoluteUrl, protocols) {
      await this.ready;
      if (this.loadError) throw this.loadError;
      const result = await this._sendWorkerRpc('handleSocket', { url: absoluteUrl, protocols });
      if (!result?.socketId) return null;
      const socketId = result.socketId;
      const bridge = {
        socketId,
        readyState: 0,
        _onOpen: null,
        _onServerData: null,
        _onClose: null,
        onClientMessage: data => this._sendWorkerRpc('socket.clientMessage', { socketId, data }),
        onClientClose: (code = 1000, reason = '') => {
          if (bridge.readyState >= 2) return;
          bridge.readyState = 2;
          this._sendWorkerRpc('socket.closeClient', { socketId, code, reason }).catch(() => {
            bridge.readyState = 3;
          });
        },
        close: (code = 1000, reason = '') => {
          if (bridge.readyState >= 2) return;
          bridge.readyState = 2;
          this._sendWorkerRpc('socket.closeClient', { socketId, code, reason }).catch(() => {
            bridge.readyState = 3;
          });
        },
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
      let lastError = null;
      while (Date.now() - start <= timeout) {
        if (this.hasListeningServer()) return true;
        try {
          const ports = await this._sendWorkerRpc('getServerState', {});
          if (Array.isArray(ports) && ports.length) return true;
        } catch (error) {
          lastError = error;
        }
        await new Promise(r => setTimeout(r, interval));
      }
      if (lastError) this.dispatchEvent('error', lastError, '[node server status polling]');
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
      this._failResponseStreams(new Error('Node emulator destroyed'));
      const networkAbortError = Object.assign(new Error('Node emulator destroyed'), { name: 'AbortError' });
      for (const controller of this._networkRequestControllers.values()) {
        controller.abort(networkAbortError);
      }
      this._networkRequestControllers.clear();
      for (const state of this._networkResponseStreams.values()) {
        state.pendingChunk = null;
        state.pendingOffset = 0;
        Promise.resolve(state.reader.cancel(networkAbortError))
          .catch(() => {})
          .finally(() => {
            try { state.reader.releaseLock(); } catch (_) {}
          });
      }
      this._networkResponseStreams.clear();
      try { window.__nodeEmulatorInstances?.delete(this); } catch (_) {}
      for (const [, pending] of this._rpcPending) pending.reject(new Error('Node emulator destroyed'));
      this._rpcPending.clear();
      this._socketBridges.clear();
      this._terminalInputHandler?.cancelInput?.();
      this._terminalInputHandler = null;
      this._terminalInputOwner = null;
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
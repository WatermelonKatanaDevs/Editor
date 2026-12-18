// dependencies:
// network.js
// filesystem.js

(function() {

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

  async function nodeExecution(boot = {}) {
    const moduleAssetBaseUrl = String(boot.moduleAssetBaseUrl || '');
    const fetchModuleAsset = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
    window.__hostOrigin = String(boot.hostOrigin || window.top.location.origin);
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
    if (!window.nodeEmulator) throw new Error("Emulator not found!");

    (function() {
      var CURRENT_PAGE_URL = "http://127.0.0.1/";
      var BASE_ORIGIN = "http://127.0.0.1/";
      const originalFetch = window.fetch.bind(window);
      
      window.fetch = async function(input, data = {}, type = 'fetch') {
        const fetchUrl = typeof input === 'string' ? input : (input instanceof Request ? input.url : input);
        const resolvedUrl = new URL(fetchUrl, CURRENT_PAGE_URL).href;
        const response = await nodeEmulator.network.request(resolvedUrl, BASE_ORIGIN, data, type);
        if (response) return response;
        return await originalFetch.apply(this, arguments);
      };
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

    addEventListener(window, 'error', function(e) {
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
        const cleanSpecifier = String(specifier).replace(/^node:/, '');
        return !internalRuntimeModules.has(cleanSpecifier) &&
          (!!getBuiltinPolyfill(cleanSpecifier) || builtinModuleAssets.has(cleanSpecifier));
      },
      get builtinModules() {
        return [...builtinModuleAssets.keys()];
      }
    });
    const runtimeBridge = Object.freeze({
      kind: 'iframe',
      fileSystem: fileSystemCapability,
      serverRegistry,
      network: runtimeBridgeNetwork,
      events: runtimeBridgeEvents,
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
    window.activeServers = serverRegistryMap;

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
    window.global = window;
    window.process = {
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
    const specifierMap = new Map(); // Key: "parentDir|specifier" -> Resolved Canonical Path

    // Resolve private runtime capabilities and public Node built-ins.

    


    const internalRuntimeModules = new Map([
      ['editor:runtime-bridge', runtimeBridge],
      // Compatibility aliases for modules migrated before the bridge landed.
      ['internal/filesystem', runtimeBridge.fileSystem],
      ['internal/server-registry', runtimeBridge.serverRegistry]
    ]);
    const builtinModuleAssets = new Map([
      ['querystring', 'querystring.js'],
      ['path', 'path.js'],
      ['punycode', 'punycode.js'],
      ['util', 'util.js'],
      ['url', 'url.js'],
      ['crypto', 'crypto.js'],
      ['zlib', 'zlib.js'],
      ['perf_hooks', 'perf_hooks.js'],
      ['events', 'events.js'],
      ['stream', 'stream.js'],
      ['buffer', 'buffer.js'],
      ['process', 'process.js'],
      ['async_hooks', 'async_hooks.js'],
      ['domain', 'domain.js'],
      ['net', 'net.js'],
      ['http', 'http.js'],
      ['_http_common', '_http_common.js'],
      ['_http_incoming', '_http_incoming.js'],
      ['_http_outgoing', '_http_outgoing.js'],
      ['_http_agent', '_http_agent.js'],
      ['_http_client', '_http_client.js'],
      ['_http_server', '_http_server.js'],
      ['module', 'module.js'],
      ['child_process', 'child_process.js'],
      ['fs', 'fs.js'],
      ['os', 'os.js'],
      ['tty', 'tty.js'],
      ['vm', 'vm.js'],
      ['assert', 'assert.js'],
      ['assert/strict', 'assert/strict.js'],
      ['string_decoder', 'string_decoder.js'],
      ['timers', 'timers.js'],
      ['timers/promises', 'timers/promises.js'],
      ['diagnostics_channel', 'diagnostics_channel.js'],
      ['readline', 'readline.js'],
      ['readline/promises', 'readline/promises.js'],
      ['fs/promises', 'fs/promises.js'],
      ['util/types', 'util/types.js'],
      ['stream/promises', 'stream/promises.js'],
      ['stream/web', 'stream/web.js'],
      ['dns/promises', 'dns/promises.js'],
      ['path/posix', 'path/posix.js'],
      ['path/win32', 'path/win32.js'],
      ['sys', 'sys.js'],
      ['console', 'console.js'],
      ['constants', 'constants.js'],
      ['stream/consumers', 'stream/consumers.js'],
      ['http2', 'http2.js'],
      ['trace_events', 'trace_events.js'],
      ['repl', 'repl.js'],
      ['v8', 'v8.js'],
      ['wasi', 'wasi.js'],
      ['worker_threads', 'worker_threads.js'],
      ['cluster', 'cluster.js'],
      ['inspector', 'inspector.js'],
      ['dns', 'dns.js'],
      ['dgram', 'dgram.js'],
      ['tls', 'tls.js'],
      ['_tls_common', '_tls_common.js'],
      ['_tls_wrap', '_tls_wrap.js'],
      ['https', 'https.js']
    ]);


    function getBuiltinPolyfill(specifier) {
      const cleanSpecifier = String(specifier).replace(/^node:/, '');
      return internalRuntimeModules.get(cleanSpecifier) || null;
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
        `${physicalPath}.js`,
        `${physicalPath}.json`
      ];

      for (const candidate of candidates) {
        if (!filesystem.existsSync(candidate)) continue;

        // A package name can point to a directory (for example,
        // node_modules/express), not a readable module file. Let package.json
        // and index.js resolution below select the actual entry point.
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
     * Resolves specifiers to canonical ZIP paths or built-ins, including
     * private runtime capabilities provided by the execution context.
     */
    async function lookupFileInZip(moduleSpecifier, parentDir) {
      const builtin = getBuiltinPolyfill(moduleSpecifier);
      if (builtin) {
        return { isBuiltin: true, exports: builtin };
      }

      const cleanSpecifier = moduleSpecifier.startsWith('node:')
        ? moduleSpecifier.slice(5)
        : moduleSpecifier;
      const builtinAsset = builtinModuleAssets.get(cleanSpecifier);
      if (builtinAsset) {
        if (!moduleAssetBaseUrl) {
          throw new Error(`Cannot load Node built-in '${moduleSpecifier}': the module asset base URL was not configured.`);
        }
        return {
          isBuiltinAsset: true,
          resolvedPath: `node:${cleanSpecifier}`,
          assetUrl: new URL(builtinAsset, moduleAssetBaseUrl).href
        };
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

      let rawSource;
      if (location.isBuiltinAsset) {
        if (!fetchModuleAsset) throw new Error('Native fetch is unavailable for Node built-in module assets.');
        const response = await fetchModuleAsset(location.assetUrl, { credentials: 'same-origin' });
        if (!response.ok) {
          throw new Error(`Failed to load Node built-in module '${moduleSpecifier}' (${response.status} ${response.statusText}).`);
        }
        rawSource = await response.text();
      } else {
        rawSource = filesystem.readFileSync(location.zipPath, 'utf8');
      }

      // Reserve module container
      const moduleObj = { exports: {} };
      const cachedEntry = {
        exports: moduleObj.exports,
        moduleObj: moduleObj,
        loaded: false,
        rawSource,
        location
      };
      moduleCache.set(resolvedPath, cachedEntry);

      // Recursively pre-fetch child dependencies
      const childSpecifiers = extractRequireSpecifiers(rawSource);
      for (const childSpec of childSpecifiers) {
        try {
          await preloadModule(childSpec, resolvedPath);
        } catch (e) {
          // Ignore dynamic/optional requires during pre-pass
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

        // 1. Built-in module check
        const builtin = getBuiltinPolyfill(moduleSpecifier);
        if (builtin) {
          return builtin;
        }

        // 2. Direct specifier map lookup
        const mapKey = `${parentDir}|${moduleSpecifier}`;
        const resolvedPath = specifierMap.get(mapKey);

        if (resolvedPath && moduleCache.has(resolvedPath)) {
          return executeModuleSync(resolvedPath);
        }

        // 3. Fallback direct match search
        if (moduleCache.has(moduleSpecifier)) {
          return executeModuleSync(moduleSpecifier);
        }

        throw new Error(`[Sync Require Error] Module '${moduleSpecifier}' was not preloaded or found in cache from '${currentFilePath}'`);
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
        'process',
        'global',
        'console',
        moduleSource
      );

      const simulatedProcess = {
        env: typeof ENV_SETTINGS !== 'undefined' ? ENV_SETTINGS : { DEBUG: '*' },
        type: 'renderer',
        pid: 1,
        platform: 'browser',
        cwd: () => nodeEmulator.cwd || '/',
        chdir: (path) => {
          const raw = String(path ?? '.');
          const base = nodeEmulator.cwd || '/';
          const target = normalizeNodePath(raw.startsWith('/') ? raw : `${base}/${raw}`);
          if (!directoryExists(target)) throw new Error(`chdir: no such directory: ${path}`);
          const previous = nodeEmulator.cwd || '/';
          nodeEmulator.previousCwd = previous;
          nodeEmulator.cwd = target;
          if (typeof ENV_SETTINGS !== 'undefined') {
            ENV_SETTINGS.OLDPWD = previous;
            ENV_SETTINGS.PWD = target;
          }
          if (nodeEmulator.npm) nodeEmulator.npm.rootfolder = getRuntimeRootFolder();
        },
        nextTick: (cb, ...args) => setTimeout(() => cb(...args), 0),
        on: () => {},
        addListener: () => {},
        once: () => {},
        removeListener: () => {},
        off: () => {},
        emit: () => {},
        listeners: () => [],
        stdout: { write: () => {} },
        stderr: { write: () => {} }
      };
      //if (!simulatedProcess.env.DEBUG) simulatedProcess.env.DEBUG = '*';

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
          simulatedProcess,
          window,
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

      return executeModuleSync(location.resolvedPath);
    }

    // Built-in assets are fetched and evaluated by the entrypoint dependency loader on demand.


    window.getServer = function(urlObj) {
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

    window.handleRequest = async function(request,type) {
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
      return await new Promise(async resolve => {
        const method = request.method || 'GET';
        const headers = request.headers || {};
        const body = request.body ? await request.clone().text() : null;
        
        let requestPath = urlObj.pathname + urlObj.search;
        if (pathPrefix !== '/' && (requestPath === pathPrefix || requestPath.startsWith(pathPrefix + '/'))) {
          requestPath = requestPath.slice(pathPrefix.length) || '/';
        }
        const req = new httpModule.IncomingMessage(requestPath, method, headers, body);

        // When Express handles the response and calls res.end(), resolve the fetch Promise
        const res = new httpModule.ServerResponse((result) => {
          resolve(result);
        });
        
        // Emit standard request to the Express app
        server.emit('request', req, res);
      });
    };

    window.handleSocket = async function(absoluteUrl, protocols) {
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

          if (typeof mockBackend._onServerData === 'function') {
            // Real WebSocket `message` delivery is asynchronous. Do not call
            // the browser callback inline from serverSocket.write(). Engine.IO
            // installs its probe response listener immediately AFTER sending
            // `2probe`, so synchronous delivery loses the `3probe` packet.
            const serverData = bytes || data;
            setTimeout(() => {
              if (typeof mockBackend._onServerData !== 'function') return;
              try {
                mockBackend._onServerData(serverData);
              } catch (err) {
                console.error('[VirtualWS v17] BROWSER SERVER DATA CALLBACK THREW', err && err.stack || err);
                setTimeout(() => { throw err; }, 0);
              }
            }, 0);
          } else {
          }
        },

        closeClient: function(code = 1000, reason = "") {
          nodeEmulator.network.dispatchEvent('websocket',absoluteUrl,{
            status: code,
            contentType: 'text/plain',
            type: 'server close',
            size: 0,
            data: String(code) + " " + String(reason || "")
          });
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
    function splitTerminalCommand(command) {
      const NpmClass = typeof window !== 'undefined' && (window.NPM || window.parent?.NPM);
      if (NpmClass && typeof NpmClass.splitCommand === 'function') return NpmClass.splitCommand(command);
      return String(command || '').trim().split(/\s+/).filter(Boolean);
    }

    function getRuntimeRootFolder() {
      // The runtime configuration establishes the project root. `cwd` is the
      // process working directory inside that root and must not redefine npm's
      // project root.
      return String(nodeEmulator.rootfolder || '').replace(/^\/+|\/+$/g, '');
    }

    function getNpmManager() {
      const NpmClass = typeof window !== 'undefined' && (window.NPM || window.parent?.NPM);
      if (!NpmClass) return null;
      const runtimeRoot = getRuntimeRootFolder();
      if (!nodeEmulator.npm) {
        nodeEmulator.npm = new NpmClass({
          filesystem: nodeEmulator.filesystem,
          network: nodeEmulator.network,
          rootfolder: runtimeRoot,
          log: console,
          env: nodeEmulator.env,
          commandRunner: async command => await window.terminalCommand(command),
          onFileSystemChange: () => {
            try {
              window.nodeEmulator?.dispatchEvent?.('filesystemchange');
            } catch (_) {}
          }
        });
      } else {
        nodeEmulator.npm.rootfolder = runtimeRoot;
      }
      return nodeEmulator.npm;
    }

    window.terminalCommand = async function(cmd) {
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
        const supported = new Set(['pwd','cd','echo','printf','true','false','whoami','hostname','env','which','ls','dir','node','npm']);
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
      } else {
        const error = new Error(`Command not found: ${bin}. The virtual terminal is not a real OS shell; supported commands are pwd, cd, echo, printf, true, false, whoami, hostname, env, which, ls/dir, node, and npm.`);
        console.error(error.message);
        throw error;
      }
    };

    // Initialize app defaults
    console.log("Node Simulator environment loaded. Use terminalCommand('node index.js') to start.");
    return runtimeServices;
  };

  class NodeEndpoint extends NetworkEndpoint {
    constructor(emulator, enabled = true) {
      super(enabled);
      this.emulator = emulator;
    }
    async handleRequest(request,type) {
      if (!this.emulator?.context?.handleRequest) return null;
      var response = await this.emulator.context.handleRequest(request, type);
      if (response) Object.setPrototypeOf(response, Response.prototype);
      return response;
    }
    async handleSocket(absoluteUrl, protocols) {
      if (!this.emulator?.context?.handleRequest) return null;
      return await this.emulator.context.handleSocket(absoluteUrl, protocols);
    }
  }

  class NodeEmulator extends EventHandler {
    constructor(options = {}) {
      super(options.enabled ?? true);

      this.domain = String(options.domain || "").replace(/\/+$/ ,"");
      this.rootfolder = String(options.rootfolder || "").replace(/^\/+|\/+$/g,"");
      this.pathPrefix = String(options.pathPrefix || "/").startsWith("/") ? String(options.pathPrefix || "/") : "/" + String(options.pathPrefix || "/");
      this.pathPrefix = this.pathPrefix === "/" ? "/" : this.pathPrefix.replace(/\/+$/, "");
      this.source = options.source;
      this.filesystem = options.filesystem;
      this.cwd = normalizeNodePath(options.cwd || '/');
      this.previousCwd = this.cwd;
      this.loaded = false;
      this.env = options.env || {};
      this.fileSystemSync = options.fileSystemSync !== false;
      this.moduleAssetBaseUrl = String(options.moduleAssetBaseUrl || '');
      this.endpoint = new NodeEndpoint(this);
      this.network = options.network || new Network();
      this.loadError = null;
      this.contextReady = this.runframe();
      this.ready = this.load().catch(e => { this.loadError = e; return null; });
    }
    async load() {
      try {
        const context = await this.contextReady;
        if (!context) throw new Error('Node runtime context could not be created.');
        this.context = context;
        this.context.nodeEmulator = this;
        const runtimeReady = context.__nodeExecutionReady;
        if (!runtimeReady || typeof runtimeReady.then !== 'function') {
          throw new Error('Node runtime initialization did not provide a readiness promise.');
        }
        await runtimeReady;
        if (!this.filesystem) {
          if (!this.source) throw new Error('No filesystem source was provided to the Node runtime.');
          this.filesystem = await FileSystem.create(this.source, { sync: this.fileSystemSync });
        }
        this.context.fileSystem = this.filesystem;
        this.loaded = true;
        this.dispatchEvent('loaded',this);
        return this;
      } catch (e) {
        this.loadError = e;
        this.dispatchEvent('loaderror',e);
        throw e;
      }
    }
    runframe() {
      this.iframe = document.createElement('iframe');
      this.iframe.style.display = "none";
      this.iframe.src = 'about:blank';
      (document.body || document.documentElement).appendChild(this.iframe);

      const init = () => {
        const context = this.iframe.contentWindow || this.iframe.contentDocument?.defaultView || null;
        const doc = this.iframe.contentDocument || context?.document || null;
        if (!context || !doc?.body) return false;
        if (this.context) return true;
        this.context = context;
        this.context.nodeEmulator = this;
        const script = doc.createElement('script');
        let moduleAssetBaseUrl = this.moduleAssetBaseUrl;
        if (!moduleAssetBaseUrl) {
          const emulatorScript = Array.from(document.scripts || []).map(item => item.src)
            .find(src => /\/lib\/endpoints\/(?:app-old|app)\.js(?:[?#]|$)/.test(src));
          if (emulatorScript) moduleAssetBaseUrl = new URL('node-polyfills/', emulatorScript).href;
        }
        const boot = { moduleAssetBaseUrl };
        script.textContent = `window.__nodeExecutionReady = Promise.resolve((${nodeExecution.toString()})(${JSON.stringify(boot)}));`;
        doc.body.appendChild(script);
        return true;
      };

      if (init()) return Promise.resolve(this.context);
      return new Promise((resolve,reject) => {
        let attempts = 0;
        const check = () => {
          if (init()) return resolve(this.context);
          if (++attempts > 100) return reject(new Error('Node runtime context could not be created.'));
          setTimeout(check,0);
        };
        check();
      });
    }
    hasListeningServer() {
      try {
        const servers = this.context?.activeServers;
        if (!servers || typeof servers.values !== 'function') return false;
        for (const server of servers.values()) {
          if (server?.listening) return true;
        }
      } catch (_) {}
      return false;
    }
    async waitForServer(timeout = 10000, interval = 50) {
      const start = Date.now();
      while (Date.now() - start <= timeout) {
        if (this.hasListeningServer()) return true;
        await new Promise(r => setTimeout(r, interval));
      }
      return this.hasListeningServer();
    }
    destroy() {
      try { this.iframe?.remove(); } catch (e) {}
      this.context = null;
      this.loaded = false;
    }
    async terminalCommand(cmd) {
      await this.ready;
      if (this.loadError) throw this.loadError;
      return await this.context.terminalCommand(cmd);
    }
    async evalInContext(code) {
      await this.ready;
      if (this.loadError) throw this.loadError;
      return await this.context.eval(code);
    }
  }

  window.NodeEndpoint = NodeEndpoint;
  window.NodeEmulator = NodeEmulator;
})();

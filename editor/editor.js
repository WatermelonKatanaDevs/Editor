// Short-lived bridge for transferring actual files between the editor and its embedded browser.
// Tokens travel through DataTransfer; the bytes stay in memory and are only read when a drop target accepts them.
if (!window.__editorFileDropBridge) {
  const pendingEditorDropFiles = new Map();
  let editorDropTokenId = 0;
  const editorDropLifetime = 5 * 60 * 1000;
  const isTransferableFile = file => !!file && typeof file.name === 'string' && typeof file.arrayBuffer === 'function';
  const registerPayload = payload => {
    if (typeof payload !== 'function') {
      const files = Array.isArray(payload) ? payload : [payload];
      if (!files.length || !files.every(isTransferableFile)) return '';
    }
    const token = 'wk-file-' + Date.now().toString(36) + '-' + (++editorDropTokenId) + '-' + Math.random().toString(36).slice(2);
    const timer = setTimeout(() => pendingEditorDropFiles.delete(token), editorDropLifetime);
    pendingEditorDropFiles.set(token, {payload, timer});
    return token;
  };
  window.__editorFileDropBridge = {
    register(file) {
      return registerPayload(file);
    },
    registerFiles(files) {
      return registerPayload(Array.isArray(files) ? files.slice() : []);
    },
    registerProvider(provider) {
      return typeof provider === 'function' ? registerPayload(provider) : '';
    },
    take(token) {
      token = String(token || '');
      const entry = pendingEditorDropFiles.get(token);
      if (!entry) return null;
      pendingEditorDropFiles.delete(token);
      clearTimeout(entry.timer);
      return typeof entry.payload === 'function' ? entry.payload() : entry.payload;
    },
    release(token) {
      token = String(token || '');
      const entry = pendingEditorDropFiles.get(token);
      if (!entry) return;
      pendingEditorDropFiles.delete(token);
      clearTimeout(entry.timer);
    }
  };
}

const editorBrowserTransferChannel = (() => {
  try {
    return typeof BroadcastChannel === 'function'
      ? new BroadcastChannel('editor-browser-tab-transfer-v1')
      : null;
  } catch (_) {
    return null;
  }
})();

window.__editorInitPromise = (async function () {
  const workers = await (window.__workersConfigReady || Promise.resolve(window.WorkerConfig || {}));
  // One Network owned by the editor/workbench and shared by every Browser iframe.
  // Keeping ownership here prevents a Browser iframe from taking the network down
  // when its workbench tab is replaced or destroyed.
  if (!window.__sharedBrowserNetwork && typeof Network === 'function') {
    try {
      const sharedNetwork = new Network();
      if (typeof ProxyNetworkEndpoint === 'function' && typeof NetworkEndpoint === 'function') {
        const primaryProxy = new ProxyNetworkEndpoint(String(workers.proxy || ''), true);
        const configuredFallbackProxy = typeof workers.fallbackProxy === 'string' ? workers.fallbackProxy.trim() : '';
        const fallbackProxy = new ProxyNetworkEndpoint(configuredFallbackProxy, true, !!configuredFallbackProxy);
        const defaultFallback = new NetworkEndpoint();
        defaultFallback.__browserDefaultFallback = true;
        sharedNetwork.appendEndpoint(defaultFallback);
        sharedNetwork.appendEndpoint(primaryProxy);
        sharedNetwork.appendEndpoint(fallbackProxy);
        sharedNetwork.__browserBaseEndpoints = {
          primary: primaryProxy,
          fallback: fallbackProxy,
          defaultFallback
        };
      }
      window.__sharedBrowserNetwork = sharedNetwork;
    } catch (_) {}
  }

  // The file:// endpoint is an editor-wide, read-only view of the active
  // workspace. It remains installed when the project Run endpoint changes.
  let workspaceFileEndpoint = null;
  const sharedNetwork = window.__sharedBrowserNetwork || null;
  if (sharedNetwork && typeof FileEndpoint === 'function') {
    workspaceFileEndpoint = sharedNetwork.endpoints?.find(endpoint => endpoint?.__editorFileEndpoint) || null;
    if (!workspaceFileEndpoint) {
      workspaceFileEndpoint = new FileEndpoint();
      sharedNetwork.prependEndpoint(workspaceFileEndpoint);
    }
    window.__sharedWorkspaceFileEndpoint = workspaceFileEndpoint;
  }

  const state = {
    fs: null,
    fileManager: null,
    browserNetwork: window.__sharedBrowserNetwork || null,
    browserFrame: null,
    nodeEmulator: null,
    staticEndpoint: null,
    fileEndpoint: workspaceFileEndpoint,
    nodeRoot: '',
    projectName: 'Workspace',
    projectKey: 'workspace',
    projectId: null,
    projectOwner: true,
    gitEnabled: true,
    gitRemote: null,
    projectTemplate: false,
    lastSavedAt: 0,
    lastCachedAt: 0,
    cacheTimer: null,
    cacheWritePromises: new Map(),
    layoutTimer: null,
    loading: false,
    runConfig: null,
    workbench: null,
    sidebarController: null,
    dirty: false,
    monacoPromise: null,
    builtins: {},
    ensureMonaco,
    previews: null,
    terminalTabs: new Map(),
    browserTabs: new Map(),
    browserSessions: {},
    peerServers: new Map(),
    peerRuntimeEndpoint: null,
    peerSettings: {layer: '', pagePath: '/'},
    deploymentSettings: {thirdParty: false, externalUrl: '', branch: '', commit: 'latest', path: '/', usePeerServer: false},
    ai: null,
    environment: {},
    browserSettings: {
      primaryProxy: String(workers.proxy || '').trim(),
      fallbackProxy: (typeof workers.fallbackProxy === 'string' ? workers.fallbackProxy.trim() : ''),
      searchEngine: 'https://mojeek.com/search?q=',
      useFallback: typeof workers.fallbackProxy === 'string' && workers.fallbackProxy.trim().length > 0,
      obscureURL: true,
      defaultTab: '',
      clearDevToolsOnReload: true,
      autoDownload: false,
      logXMLHttpRequests: false,
      hideBrowserBar: false,
      restoreTabs: true
    },
    behavior: {
      autoSaveOnRun: false,
      autoClearTerminal: false,
      confirmBeforeReplace: true,
      confirmBeforeDelete: true,
      dimHiddenFolders: true,
      ignoreNodeModules: true,
      hideNodeModules: false,
      recentlyClosedRetentionMs: 300000
    }
  };
  const $ = id => document.getElementById(id);

  // ---------------------------------------------------------------------------
  // Global editor theme
  // ---------------------------------------------------------------------------
  // One mutable theme object is shared by the whole editor, including nested
  // tab-group workbenches. Embedding pages/extensions can update it after the
  // editor has loaded and the change is applied to both CSS and Monaco.
  const defaultTheme = {
    id: 'node-editor',
    css: {
      bg: '#111',
      surface: '#222',
      surface2: '#1e1e1e',
      tabs: '#181818',
      tab: '#1f1f1f',
      tabActive: '#252526',
      text: '#eee',
      textSecondary: '#ddd',
      muted: '#aaa',
      muted2: '#888',
      border: '#333',
      borderStrong: '#555',
      hover: '#444',
      divider: '#2b2b2b',
      accent: '#2563a6',
      accentStrong: '#4a86bd',
      status: '#007acc'
    },
    monaco: {
      base: 'vs-dark',
      inherit: true,
      semanticHighlighting: true,
      semanticTokenColors: {},
      colors: {},
      rules: []
    }
  };

  function cloneTheme(value) {
    return JSON.parse(JSON.stringify(value));
  }

  const themeStyleMap = {
    '--editor-bg': 'css.bg',
    '--editor-surface': 'css.surface',
    '--editor-surface-2': 'css.surface2',
    '--editor-tabs': 'css.tabs',
    '--editor-tab': 'css.tab',
    '--editor-tab-active': 'css.tabActive',
    '--editor-text': 'css.text',
    '--editor-text-secondary': 'css.textSecondary',
    '--editor-muted': 'css.muted',
    '--editor-muted-2': 'css.muted2',
    '--editor-border': 'css.border',
    '--editor-border-strong': 'css.borderStrong',
    '--editor-hover': 'css.hover',
    '--editor-divider': 'css.divider',
    '--editor-accent': 'css.accent',
    '--editor-accent-strong': 'css.accentStrong',
    '--editor-status': 'css.status'
  };

  function getPath(root, path) {
    return path.split('.').reduce((value, key) => value?.[key], root);
  }

  function applyThemeCSS(theme) {
    const root = document.documentElement;
    for (const [variable, path] of Object.entries(themeStyleMap)) {
      const value = getPath(theme, path);
      if (value != null) root.style.setProperty(variable, String(value));
    }
  }

  function applyThemeMonaco(theme, monaco = window.monaco) {
    if (!monaco?.editor) return false;
    const name = String(theme.id || theme.monaco?.name || 'node-editor');
    const semanticTokenColors = {...(theme.monaco?.semanticTokenColors || {})};
    const rules = [...(theme.monaco?.rules || [])];
    // Keep both semantic token colors and token-theme rules populated. Older
    // bundled Monaco builds use the latter while newer builds prefer semantic
    // token colors for language-service classifications such as functions.
    monaco.editor.defineTheme(name, {
      base: theme.monaco?.base || 'vs-dark',
      inherit: theme.monaco?.inherit !== false,
      semanticHighlighting: theme.monaco?.semanticHighlighting !== false,
      semanticTokenColors,
      colors: {...(theme.monaco?.colors || {})},
      rules
    });
    monaco.editor.setTheme(name);
    if (typeof monaco.editor.getEditors === 'function') {
      const enabled = theme.monaco?.semanticHighlighting !== false;
      for (const instance of monaco.editor.getEditors()) {
        try { instance.updateOptions({'semanticHighlighting.enabled': enabled, theme: name}); } catch (_) {}
      }
    }
    return true;
  }

  function applyTheme() {
    applyThemeCSS(window.EditorTheme);
    applyThemeMonaco(window.EditorTheme, window.monaco);
    editorEventListeners?.get?.('themeChange')?.forEach?.(listener => {
      try { listener({theme: window.EditorTheme}); } catch (error) { console.error('Editor event themeChange failed', error); }
    });
  }

  const themeObject = cloneTheme(defaultTheme);
  themeObject.set = patch => {
    const source = patch && typeof patch === 'object' ? patch : {};
    const merge = (target, value) => {
      for (const [key, entry] of Object.entries(value)) {
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
          if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) target[key] = {};
          merge(target[key], entry);
        } else target[key] = entry;
      }
    };
    merge(themeObject, source);
    applyTheme();
    return themeObject;
  };
  themeObject.setColor = (key, value) => themeObject.set({css: {[key]: value}});
  themeObject.setMonacoColor = (key, value) => themeObject.set({monaco: {colors: {[key]: value}}});
  themeObject.setTokenColor = (token, foreground, fontStyle) => {
    const rules = [...(themeObject.monaco?.rules || [])];
    const index = rules.findIndex(rule => rule.token === token);
    const rule = {token, foreground};
    if (fontStyle != null) rule.fontStyle = fontStyle;
    if (index >= 0) rules[index] = {...rules[index], ...rule};
    else rules.push(rule);
    themeObject.set({monaco: {rules}});
  };
  themeObject.apply = applyTheme;

  // Keep EditorTheme as a stable API object. Embedding pages historically
  // assigned a complete theme object (for example, from an extension) instead
  // of calling EditorTheme.set(). Intercept that assignment so those themes
  // are merged into the live theme object rather than replacing its methods.
  // This preserves EditorTheme.apply()/set*() and lets Monaco receive the
  // assigned theme through the normal applyThemeMonaco() path.
  Object.defineProperty(window, 'EditorTheme', {
    configurable: true,
    enumerable: true,
    get: () => themeObject,
    set: value => {
      if (!value || typeof value !== 'object' || value === themeObject) {
        if (value === themeObject) applyTheme();
        return;
      }
      const merge = (target, source) => {
        for (const [key, entry] of Object.entries(source)) {
          if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
            if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) {
              target[key] = {};
            }
            merge(target[key], entry);
          } else {
            target[key] = entry;
          }
        }
      };
      merge(themeObject, value);
      applyTheme();
    }
  });
  applyThemeCSS(window.EditorTheme);

  // ---------------------------------------------------------------------------
  // Editor event bus
  // ---------------------------------------------------------------------------
  // Embedding pages/extensions can observe semantic editor events without
  // reaching into internal handlers. DOM-related callbacks are scheduled after
  // the relevant mutation has been applied.
  const editorEventListeners = new Map();
  let editorDomObserver = null;
  let editorDomObserverStarted = false;

  function onEditorEvent(name, listener) {
    const key = String(name || '').trim();
    if (!key || typeof listener !== 'function') return () => {};
    let set = editorEventListeners.get(key);
    if (!set) editorEventListeners.set(key, set = new Set());
    set.add(listener);
    return () => set.delete(listener);
  }

  function offEditorEvent(name, listener) {
    const set = editorEventListeners.get(String(name || '').trim());
    return !!set?.delete(listener);
  }

  function emitEditorEvent(name, detail = {}, afterDom = true) {
    const key = String(name || '').trim();
    const set = editorEventListeners.get(key);
    if (!set?.size) return;
    const payload = detail && typeof detail === 'object' ? detail : { value: detail };
    const fire = () => {
      for (const listener of [...set]) {
        try { listener(payload); } catch (error) { console.error(`Editor event ${key} failed`, error); }
      }
    };
    if (afterDom) queueMicrotask(fire);
    else fire();
  }

  function startEditorDOMObserver() {
    if (editorDomObserverStarted || typeof MutationObserver !== 'function' || !document.body) return;
    editorDomObserverStarted = true;
    editorDomObserver = new MutationObserver(records => {
      const addedNodes = [];
      for (const record of records) {
        for (const node of record.addedNodes || []) addedNodes.push(node);
      }
      if (!addedNodes.length) return;
      emitEditorEvent('domAdded', {
        records,
        nodes: addedNodes,
        elements: addedNodes.filter(node => node.nodeType === 1),
        targets: [...new Set(records.map(record => record.target).filter(Boolean))]
      }, true);
    });
    editorDomObserver.observe(document.body, { childList: true, subtree: true });
  }

  window.EditorEvents = window.EditorEvents || {};
  window.EditorEvents.on = onEditorEvent;
  window.EditorEvents.off = offEditorEvent;
  window.EditorEvents.emit = emitEditorEvent;
  window.EditorEvents.startDOMObserver = startEditorDOMObserver;
  for (const eventName of ['sidebarChange','tabOpen','tabActivate','tabClose','builtinRender','viewRender','domAdded','workbenchRebuild','themeChange']) {
    const method = 'on' + eventName.charAt(0).toUpperCase() + eventName.slice(1);
    window.EditorEvents[method] = listener => onEditorEvent(eventName, listener);
  }
  startEditorDOMObserver();

  const BROWSER_SETTINGS_KEY = 'browser.settings';
  const browserSettingSubscribers = new Set();
  const browserSettingDefaults = { ...state.browserSettings };
  let hasPersistedBrowserSettings = false;
  const workerBrowserDefaults = {
    primaryProxy: String(workers.proxy || '').trim(),
    fallbackProxy: typeof workers.fallbackProxy === 'string' ? workers.fallbackProxy.trim() : '',
    useFallback: typeof workers.fallbackProxy === 'string' && workers.fallbackProxy.trim().length > 0
  };
  function normalizeBrowserSettings(value) {
    const input = value && typeof value === 'object' ? value : {};
    const out = { ...browserSettingDefaults };
    for (const key of Object.keys(browserSettingDefaults)) {
      if (input[key] !== undefined) out[key] = input[key];
    }
    out.primaryProxy = String(out.primaryProxy || '');
    out.fallbackProxy = String(out.fallbackProxy || '');
    out.searchEngine = String(out.searchEngine || browserSettingDefaults.searchEngine);
    out.defaultTab = String(out.defaultTab ?? '');
    out.useFallback = !!out.useFallback;
    out.obscureURL = !!out.obscureURL;
    out.clearDevToolsOnReload = !!out.clearDevToolsOnReload;
    out.autoDownload = !!out.autoDownload;
    out.logXMLHttpRequests = !!out.logXMLHttpRequests;
    out.hideBrowserBar = !!out.hideBrowserBar;
    out.restoreTabs = out.restoreTabs !== false;
    return out;
  }
  function loadBrowserSettings() {
    try {
      let raw = localStorage.getItem(BROWSER_SETTINGS_KEY);
      let saved = raw ? JSON.parse(raw) : null;
      if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
        const oldEditor = JSON.parse(localStorage.getItem('editor.browserSettings') || 'null');
        const oldBrowser = JSON.parse(localStorage.getItem('appSettings') || 'null');
        const oldBehavior = JSON.parse(localStorage.getItem('editor.behaviorSettings') || 'null');
        saved = { ...(oldEditor || {}), ...(oldBrowser || {}) };
        if (oldBehavior && oldBehavior.hideBrowserBar !== undefined) saved.hideBrowserBar = !!oldBehavior.hideBrowserBar;
        if (saved.defaultTab === 'https://example.com') saved.defaultTab = '';
        if (Object.keys(saved).length) {
          localStorage.setItem(BROWSER_SETTINGS_KEY, JSON.stringify(saved));
          hasPersistedBrowserSettings = true;
        }
      } else {
        hasPersistedBrowserSettings = true;
      }
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
        state.browserSettings = normalizeBrowserSettings(saved);
      }
    } catch (_) {}
  }
  function applyBrowserSettingsRuntime() {
    try {
      const base = state.browserNetwork?.__browserBaseEndpoints;
      if (base?.primary) {
        base.primary.proxy = state.browserSettings.primaryProxy;
        base.primary.enabled = !!state.browserSettings.primaryProxy;
        base.primary.obscureURL = state.browserSettings.obscureURL;
      }
      if (base?.fallback) {
        base.fallback.proxy = state.browserSettings.fallbackProxy;
        base.fallback.enabled = !!state.browserSettings.useFallback && !!state.browserSettings.fallbackProxy;
        base.fallback.obscureURL = state.browserSettings.obscureURL;
      }
    } catch (_) {}
    for (const info of state.browserTabs.values()) {
      try { info.frame?.contentWindow?.setBrowserChromeHidden?.(state.browserSettings.hideBrowserBar); } catch (_) {}
    }
  }
  function notifyBrowserSettingsSubscribers() {
    for (const listener of [...browserSettingSubscribers]) {
      try { listener({ ...state.browserSettings }); } catch (_) {}
    }
  }
  function saveBrowserSettings(value, notify = true) {
    const previous = state.browserSettings;
    const next = normalizeBrowserSettings({ ...previous, ...(value || {}) });
    const changed = Object.keys(browserSettingDefaults).some(key => previous[key] !== next[key]);
    state.browserSettings = next;
    try { localStorage.setItem(BROWSER_SETTINGS_KEY, JSON.stringify(state.browserSettings)); } catch (_) {}
    hasPersistedBrowserSettings = true;
    applyBrowserSettingsRuntime();
    if (notify && changed) notifyBrowserSettingsSubscribers();
    return { ...state.browserSettings };
  }
  window.addEventListener('storage', event => {
    if (event.key !== BROWSER_SETTINGS_KEY) return;
    let saved = null;
    try { saved = event.newValue ? JSON.parse(event.newValue) : null; } catch (_) {}
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return;
    state.browserSettings = normalizeBrowserSettings(saved);
    hasPersistedBrowserSettings = true;
    applyBrowserSettingsRuntime();
    notifyBrowserSettingsSubscribers();
  });
  loadBrowserSettings();

  const normalize = p => {
    const out = [];
    for (const x of String(p ?? '').replace(/\\/g, '/').split('/')) {
      if (!x || x === '.') continue;
      if (x === '..') {
        out.pop();
        continue;
      }
      out.push(x);
    }
    return out.join('/');
  };
  const basename = p => {
    p = normalize(p);
    return p.slice(p.lastIndexOf('/') + 1);
  };
  const mime = path => EditorInferMime(basename(path));
  const language = path => {
    const e = basename(path).split('.').pop().toLowerCase();
    return ({
      js: 'javascript',
      mjs: 'javascript',
      cjs: 'javascript',
      ts: 'typescript',
      tsx: 'typescript',
      jsx: 'javascript',
      json: 'json',
      html: 'html',
      htm: 'html',
      css: 'css',
      md: 'markdown',
      xml: 'xml',
      yaml: 'yaml',
      yml: 'yaml',
      wgsl: 'plaintext'
    })[e] || 'plaintext';
  };
  const isText = path => {
    const m = mime(path);
    return m.startsWith('text/') || ['application/json', 'application/javascript', 'application/typescript', 'application/xml', 'model/gltf+json'].includes(m);
  };
  const EDITOR_DIR = '.editor';
  const EDITOR_CONFIG_PATH = EDITOR_DIR + '/config.json';
  const EDITOR_SETTINGS_PATH = EDITOR_DIR + '/settings.json';
  const EDITOR_ENV_PATH = EDITOR_DIR + '/process.env';
  const EDITOR_PROJECT_PATH = EDITOR_DIR + '/project.json';
  const PROJECT_CACHE_NAME = 'node-editor-project-cache';
  const RECENT_PROJECTS_KEY = 'editor.recentProjects';
  const LAYOUT_KEY_PREFIX = 'editor.projectLayout.';
  const CLOSED_TAB_RETENTION_KEY = 'editor.closedTabRetentionMs';
  const CLOSED_TAB_RESUME_MEDIA_KEY = 'editor.resumeClosedTabMedia';
  function readEditorJson(path, fs = state.fs) {
    try {
      if (!fs?.existsSync(path)) return null;
      const raw = fs.readFileSync(path, 'utf8');
      const value = JSON.parse(raw || '{}');
      return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    } catch (_) {
      return null;
    }
  }
  function readLegacyEditorConfig(fs = state.fs) {
    return readEditorJson(EDITOR_CONFIG_PATH, fs);
  }
  function applyEditorSettings(settings) {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return;
    const { browserSettings: legacyBrowserSettings, hideBrowserBar: legacyHideBrowserBar, ...behaviorSettings } = settings;
    state.behavior = { ...state.behavior, ...behaviorSettings };
    const retention = readClosedTabRetentionPreference(state.behavior.recentlyClosedRetentionMs);
    state.behavior.recentlyClosedRetentionMs = retention;
    // Older projects stored a few browser preferences in .editor/settings.json.
    // Import them once only when the user's global browser preferences are absent.
    if (!hasPersistedBrowserSettings && (
      (legacyBrowserSettings && typeof legacyBrowserSettings === 'object' && !Array.isArray(legacyBrowserSettings))
      || legacyHideBrowserBar !== undefined
    )) {
      const migrated = { ...(legacyBrowserSettings || {}) };
      if (legacyHideBrowserBar !== undefined) migrated.hideBrowserBar = !!legacyHideBrowserBar;
      saveBrowserSettings(migrated, false);
    }
  }
  function applyEditorEnvironment(environment) {
    if (!environment || typeof environment !== 'object' || Array.isArray(environment)) return;
    state.environment = { ...environment };
  }
  function makeProjectId() {
    return crypto.randomUUID?.() || 'project-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  }
  function makePeerLayer() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    if (crypto.getRandomValues) {
      const values = new Uint32Array(6);
      crypto.getRandomValues(values);
      return Array.from(values, value => chars[value % chars.length]).join('');
    }
    return Array.from({length: 6}, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  }
  function normalizeDeploymentPath(value) {
    let raw = String(value ?? '').trim();
    if (!raw) return '/';
    try {
      const base = String(state.runConfig?.config?.domain || 'http://localhost:3000/');
      const url = new URL(raw, base);
      let path = url.pathname || '/';
      if (!path.startsWith('/')) path = '/' + path;
      const suffix = (url.search || '') + (url.hash || '');
      return (path === '/' ? '/' : path.replace(/\/+$/, '')) + suffix;
    } catch (_) {
      if (!raw.startsWith('/')) raw = '/' + raw;
      return raw === '/' ? '/' : raw.replace(/\/+$/, '');
    }
  }
  function normalizePeerPagePath(value) {
    let path = String(value ?? '').trim();
    if (!path) return '/';
    if (!path.startsWith('/')) path = '/' + path;
    return path;
  }
  function hydrateGitRemoteFromSavedSelection() {
    if (state.gitRemote?.provider === 'github' && state.gitRemote.owner && state.gitRemote.repo) return true;
    const projectId = String(state.projectId || '').trim();
    if (!projectId) return false;

    try {
      const saved = JSON.parse(localStorage.getItem('editor.github.project.' + encodeURIComponent(projectId)) || 'null');
      if (saved?.owner && saved?.repo) {
        state.gitRemote = {
          provider: 'github',
          owner: String(saved.owner),
          repo: String(saved.repo),
          branch: String(saved.branch || 'main')
        };
        return true;
      }
    } catch (_) {}

    const match = projectId.match(/^github:([^/]+)\/([^@]+)@(.+)$/);
    if (match) {
      state.gitRemote = {provider:'github', owner:String(match[1]), repo:String(match[2]), branch:String(match[3] || 'main')};
      return true;
    }
    return false;
  }

  function loadProjectMetadata() {
    const meta = readEditorJson(EDITOR_PROJECT_PATH);
    if (meta?.id && String(meta.id).trim()) state.projectId = String(meta.id).trim();
    if (meta?.gitRemote?.provider === 'github' && meta.gitRemote.owner && meta.gitRemote.repo) {
      state.gitRemote = {provider:'github', owner:String(meta.gitRemote.owner), repo:String(meta.gitRemote.repo), branch:String(meta.gitRemote.branch || 'main'), revision:String(meta.gitRemote.revision || '')};
    }
    if (meta?.name && String(meta.name).trim()) {
      state.projectName = String(meta.name).trim();
      state.projectKey = state.projectName;
    }
    const legacyDeployment = meta?.deployment || {};
    const legacyPeerLayer = String(meta?.peerLayer || '').trim();
    const legacyUsePeerServer = legacyDeployment.usePeerServer === true;
    const legacySaveEnvironmentVariables = legacyDeployment.saveEnvironmentVariables === true;
    if (!String(state.runConfig?.config?.peerLayer || '').trim() && legacyPeerLayer) {
      state.runConfig.config.peerLayer = legacyPeerLayer;
    }
    if (!Object.prototype.hasOwnProperty.call(state.runConfig?.config || {}, 'usePeerServer')) {
      state.runConfig.config.usePeerServer = legacyUsePeerServer;
    }
    if (!Object.prototype.hasOwnProperty.call(state.runConfig?.config || {}, 'saveEnvironmentVariables')) {
      state.runConfig.config.saveEnvironmentVariables = legacySaveEnvironmentVariables;
    }
    state.peerSettings = {
      layer: String(state.runConfig?.config?.peerLayer || legacyPeerLayer).trim() || makePeerLayer(),
      pagePath: normalizePeerPagePath(meta?.pagePath)
    };
    state.runConfig.config.peerLayer = state.peerSettings.layer;
    state.deploymentSettings = {
      thirdParty: legacyDeployment.thirdParty === true || String(legacyDeployment.mode || 'editor').trim() === 'third-party',
      externalUrl: String(legacyDeployment.externalUrl || '').trim(),
      branch: String(legacyDeployment.branch || state.gitRemote?.branch || '').trim(),
      commit: String(legacyDeployment.commit || 'latest').trim() || 'latest',
      path: normalizeDeploymentPath((legacyDeployment.path ?? legacyDeployment.url ?? state.runConfig?.config?.path) || '/'),
      usePeerServer: legacyDeployment.usePeerServer === true || state.runConfig?.config?.usePeerServer === true
    };
    // Keep the run configuration consumed by the standalone runtime aligned
    // with the deployment setting restored from project metadata.
    if (state.runConfig?.config) {
      state.runConfig.config.usePeerServer = state.deploymentSettings.usePeerServer;
    }
    if (!state.projectId) state.projectId = makeProjectId();
    hydrateGitRemoteFromSavedSelection();
    return meta;
  }
  function saveProjectMetadata() {
    if (!state.fs) return;
    if (!state.projectId) state.projectId = makeProjectId();
    if (!state.peerSettings) state.peerSettings = {layer: makePeerLayer(), pagePath: '/'};
    state.peerSettings.layer = String(state.peerSettings.layer || makePeerLayer()).trim();
    state.peerSettings.pagePath = normalizePeerPagePath(state.peerSettings.pagePath);
    state.fs.mkdirSync?.(EDITOR_DIR);
    if (state.runConfig?.config) {
      state.runConfig.config.peerLayer = String(state.peerSettings?.layer || '').trim() || makePeerLayer();
      state.runConfig.config.usePeerServer = state.runConfig.config.usePeerServer === true;
      state.runConfig.config.saveEnvironmentVariables = state.runConfig.config.saveEnvironmentVariables === true;
      state.runConfig.save?.();
    }
    const deployment = {
      thirdParty: state.deploymentSettings?.thirdParty === true || state.deploymentSettings?.mode === 'third-party',
      externalUrl: String(state.deploymentSettings?.externalUrl || '').trim(),
      branch: String(state.deploymentSettings?.branch || '').trim(),
      commit: String(state.deploymentSettings?.commit || 'latest').trim() || 'latest',
      path: normalizeDeploymentPath(state.deploymentSettings?.path || state.deploymentSettings?.url || '/'),
      usePeerServer: state.runConfig?.config?.usePeerServer === true
    };
    state.fs.writeFileSync(EDITOR_PROJECT_PATH, JSON.stringify({
      id: state.projectId,
      name: state.projectName,
      pagePath: state.peerSettings.pagePath,
      deployment,
      ...(state.gitRemote?.provider === 'github' && state.gitRemote.owner && state.gitRemote.repo ? {gitRemote:{provider:'github',owner:state.gitRemote.owner,repo:state.gitRemote.repo,branch:String(state.gitRemote.branch || 'main')}} : {})
    }, null, 2));
    state.fs.writeFileSync('/.editor/deployment.json', JSON.stringify({
      ...deployment,
      ...(state.gitRemote?.provider === 'github' && state.gitRemote.owner && state.gitRemote.repo ? {repo:{owner:state.gitRemote.owner,name:state.gitRemote.repo}} : {})
    }, null, 2));
  }
  function loadEditorConfig() {
    const config = readEditorJson(EDITOR_CONFIG_PATH);
    const legacy = config && (config.runConfig || config.settings || config.environment) ? config : null;
    const settings = readEditorJson(EDITOR_SETTINGS_PATH) || legacy?.settings;
    applyEditorSettings(settings);
    return config;
  }
  function saveEditorConfig() {
    if (!state.fs) return;
    try {
      state.fs.mkdirSync?.(EDITOR_DIR);
      state.fs.writeFileSync(EDITOR_CONFIG_PATH, JSON.stringify(state.runConfig?.config || {}, null, 2));
      if (!state.loading) state.markDirty?.('editor/config.json');
    } catch (e) {
      console.error('Failed to save editor configuration:', e);
    }
  }
  function saveEditorSettings() {
    if (!state.fs) return;
    try {
      const data = { ...(state.behavior || {}) };
      delete data.hideBrowserBar;
      delete data.browserSettings;
      // Recently-closed history is editor-wide, not part of an individual project.
      delete data.recentlyClosedRetentionMs;
      state.fs.mkdirSync?.(EDITOR_DIR);
      state.fs.writeFileSync(EDITOR_SETTINGS_PATH, JSON.stringify(data, null, 2));
      if (!state.loading) state.markDirty?.('editor/settings.json');
    } catch (e) {
      console.error('Failed to save editor settings:', e);
    }
  }
  function parseProcessEnv(text) {
    const env = {};
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const body = line.startsWith('export ') ? line.slice(7).trim() : line;
      const i = body.indexOf('=');
      if (i <= 0) continue;
      const key = body.slice(0, i).trim();
      let value = body.slice(i + 1).trim();
      if ((value.startsWith('\"') && value.endsWith('\"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      env[key] = value.replace(/\\n/g, '\n');
    }
    return env;
  }
  function loadProcessEnv() {
    try {
      if (state.runConfig?.config?.saveEnvironmentVariables !== true) return false;
      if (state.fs?.existsSync(EDITOR_ENV_PATH)) {
        applyEditorEnvironment(parseProcessEnv(state.fs.readFileSync(EDITOR_ENV_PATH, 'utf8')));
        return true;
      }
    } catch (_) {}
    return false;
  }
  function saveProcessEnv() {
    if (!state.fs) return;
    try {
      const lines = Object.entries(state.environment || {}).map(([key, value]) => {
        const safe = String(value ?? '').replace(/\r?\n/g, '\\n');
        return `${key}=${safe}`;
      });
      if (state.runConfig?.config?.saveEnvironmentVariables === true) {
        state.fs.mkdirSync?.(EDITOR_DIR);
        state.fs.writeFileSync(EDITOR_ENV_PATH, lines.length ? lines.join('\n') + '\n' : '');
        if (!state.loading) state.markDirty?.('editor/process.env');
      } else {
        try {
          localStorage.setItem('editor.environment.' + (state.projectKey || 'default'), JSON.stringify(state.environment || {}));
        } catch (_) {}
        if (state.fs.existsSync?.(EDITOR_ENV_PATH)) {
          state.fs.deleteFileSync?.(EDITOR_ENV_PATH);
          if (!state.loading) state.markDirty?.('editor/process.env');
        }
      }
    } catch (e) {
      console.error('Failed to save process.env:', e);
    }
  }
  function logError(e) {
    console.error(e?.stack || e);
    const fileManager = state.fileManager;
    if (typeof fileManager?.showError === 'function') {
      try {
        fileManager.showError(e);
      } catch (notificationError) {
        console.error('Unable to display the error notification:', notificationError);
      }
    }
  }
  window.addEventListener('error', event => {
    const error = event?.error instanceof Error
      ? event.error
      : Object.assign(new Error(event?.message || 'Uncaught Editor error'), {
        filename: event?.filename || '', lineno: event?.lineno || 0, colno: event?.colno || 0
      });
    logError(error);
  });
  window.addEventListener('unhandledrejection', event => {
    const reason = event?.reason;
    const error = reason instanceof Error
      ? reason
      : Object.assign(new Error(typeof reason === 'string' ? reason : 'Unhandled Editor promise rejection'), { cause: reason });
    logError(error);
  });
  function formatSavedTime(timestamp) {
    if (!timestamp) return 'Saved: —';
    return 'Saved: ' + new Date(timestamp).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
  }
  function updateStatus() {
    if ($('statusLeft')) $('statusLeft').textContent = state.fs ? `FileSystem: ${state.fs.listFilesSync().length} files` : 'FileSystem: loading…';
    if ($('statusSaved')) $('statusSaved').textContent = formatSavedTime(state.lastSavedAt);
    if ($('statusRight')) $('statusRight').textContent = `CWD: ${state.nodeEmulator?.cwd || '/'}` + (state.dirty ? ' • Unsaved' : '');
    const projectEl = $('projectName');
    if (projectEl && projectEl.tagName !== 'INPUT') projectEl.textContent = state.projectName || 'Workspace';
    const exportZip = $('saveZipBtn');
    if (exportZip) {
      const canExport = !!state.fs;
      exportZip.hidden = !canExport;
      exportZip.disabled = !canExport;
      exportZip.title = canExport ? 'Export project as a ZIP (Ctrl+E)' : '';
    }
    const save = $('saveProjectBtn');
    if (save) {
      const canSave = !!state.fs;
      save.disabled = !canSave;
      save.title = state.fs?.canSave?.()
        ? 'Save changes to the project file'
        : 'Download a ZIP copy of this project';
    }
  }
  async function refreshSaveProjectState() {
    state.saveProjectPermission = state.fs?.canSave?.() ? await state.fs.permissionState?.() : (typeof showSaveFilePicker === 'function' ? 'new' : 'denied');
    updateStatus();
  }
  function recentProjects() {
    try {
      const list = JSON.parse(localStorage.getItem(RECENT_PROJECTS_KEY) || '[]');
      return Array.isArray(list) ? list.filter(x => x && x.id && x.name) : [];
    } catch (_) {
      return [];
    }
  }
  function writeRecentProjects(list) {
    try { localStorage.setItem(RECENT_PROJECTS_KEY, JSON.stringify(list.slice(0, 10))); } catch (_) {}
  }
  function rememberRecentProject(extra = {}) {
    const id = String(extra.id || state.projectId || '').trim();
    if (!id) return null;
    const list = recentProjects();
    const index = list.findIndex(x => x.id === id);
    const existing = index >= 0 ? list[index] : {};
    const record = {
      id,
      name: extra.name ?? state.projectName ?? existing.name ?? 'Workspace',
      type: extra.type ?? state.runConfig?.config?.serverType ?? existing.type ?? 'static',
      lastOpenedAt: extra.lastOpenedAt ?? existing.lastOpenedAt ?? 0,
      lastSavedAt: extra.lastSavedAt ?? state.lastSavedAt ?? existing.lastSavedAt ?? 0,
      lastCachedAt: extra.lastCachedAt ?? existing.lastCachedAt ?? 0,
      unsaved: extra.unsaved ?? state.dirty ?? false,
      gitConnected: extra.gitConnected ?? (state.gitRemote?.provider === 'github' ? true : existing.gitConnected ?? false),
      localGitConnected: extra.localGitConnected ?? existing.localGitConnected ?? false,
      gitRemote: extra.gitRemote ?? (state.gitRemote?.provider === 'github' ? {
        provider: 'github',
        owner: String(state.gitRemote.owner || ''),
        repo: String(state.gitRemote.repo || ''),
        branch: String(state.gitRemote.branch || 'main'),
        revision: String(state.gitRemote.revision || '')
      } : existing.gitRemote ?? null),
      gitSubmodules: extra.gitSubmodules ?? (Array.isArray(state.gitSubmodules) ? state.gitSubmodules : existing.gitSubmodules || [])
    };
    if (index < 0) list.unshift(record);
    else {
      list[index] = record;
      if (extra.lastOpenedAt !== undefined) {
        list.splice(index, 1);
        list.unshift(record);
      }
    }
    writeRecentProjects(list);
    return record;
  }
  function cacheRequest(id) {
    return new Request(new URL('./__editor_cache__/' + encodeURIComponent(id), location.href).href);
  }

  const LOCAL_FOLDER_DB = 'wk-editor-local-folders';
  let localFolderDbPromise = null;
  function openLocalFolderDb() {
    if (!('indexedDB' in window)) return Promise.resolve(null);
    if (!localFolderDbPromise) localFolderDbPromise = new Promise(resolve => {
      const request = indexedDB.open(LOCAL_FOLDER_DB, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('handles')) request.result.createObjectStore('handles');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
    return localFolderDbPromise;
  }
  async function storeLocalFolderHandle(id, handle) {
    if (!id || !handle) return false;
    if (handle.__wkRemoteFileSystemHandleKind === 'directory') {
      if (!window.EditorHost || !window.wkHostFileSystem) return false;
      return await window.EditorHost.rememberDirectoryHandle(String(id), handle.sessionId);
    }
    const db = await openLocalFolderDb();
    if (!db) return false;
    return new Promise(resolve => {
      try {
        const transaction = db.transaction('handles', 'readwrite');
        transaction.objectStore('handles').put(handle, String(id));
        transaction.oncomplete = () => resolve(true);
        transaction.onerror = transaction.onabort = () => resolve(false);
      } catch (_) { resolve(false); }
    });
  }
  async function getLocalFolderHandle(id) {
    if (!id) return null;
    const db = await openLocalFolderDb();
    if (!db) return null;
    return new Promise(resolve => {
      try {
        const request = db.transaction('handles', 'readonly').objectStore('handles').get(String(id));
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => resolve(null);
      } catch (_) { resolve(null); }
    });
  }
  async function deleteLocalFolderHandle(id) {
    if (!id) return;
    const db = await openLocalFolderDb();
    if (!db) return;
    try { db.transaction('handles', 'readwrite').objectStore('handles').delete(String(id)); } catch (_) {}
  }
  async function updateLocalGitConnection(fs = state.fs, id = state.projectId) {
    if (!fs?.isPersistentDirectory || typeof window.LocalGitService !== 'function' || !id) return false;
    let connected = false;
    try { connected = !!(await new window.LocalGitService(fs).detect('/')).isRepository; } catch (_) {}
    const record = recentProjects().find(item => item.id === id);
    if (record) {
      record.localGitConnected = connected;
      writeRecentProjects(recentProjects().map(item => item.id === id ? record : item));
      window.dispatchEvent(new CustomEvent('wk-local-git-connection-changed', {detail:{id, connected}}));
    }
    return connected;
  }
  async function loadRecentProject(record) {
    let handle = await getLocalFolderHandle(record.id);
    if (!handle && window.EditorHost && window.wkHostFileSystem?.createDirectoryHandle) {
      const remembered = await window.EditorHost.getRememberedDirectoryHandle(String(record.id));
      if (remembered) handle = window.wkHostFileSystem.createDirectoryHandle(remembered);
    }
    const isNativeDirectoryHandle = !!handle && typeof FileSystemDirectoryHandle !== 'undefined' && handle instanceof FileSystemDirectoryHandle;
    const isRemoteDirectoryHandle = handle?.__wkRemoteFileSystemHandleKind === 'directory';
    if (handle && (isNativeDirectoryHandle || isRemoteDirectoryHandle)) {
      let permission = await handle.queryPermission?.({mode:'readwrite'});
      if (permission !== 'granted' && typeof handle.requestPermission === 'function') permission = await handle.requestPermission({mode:'readwrite'});
      if (permission === 'granted') {
        const fs = await FileSystem.create(handle, {sync:true});
        await replaceFileSystem(fs, record.name, true, {projectId:record.id});
        await storeLocalFolderHandle(record.id, handle);
        void updateLocalGitConnection(fs, record.id);
        return true;
      }
    }
    return await loadCachedRecent(record);
  }
  async function saveProjectCache(force = false) {
    if (!state.fs || !state.projectId || state.loading) return false;
    // A new template with no user changes should stay ephemeral. Do not create
    // a local cache/recent-project entry until it is edited or explicitly saved.
    if (state.projectTemplate && !state.dirty && !state.lastSavedAt) return false;
    if (!force && !state.dirty) return false;
    if (!('caches' in window)) return false;
    const fs = state.fs;
    const projectId = state.projectId;
    const projectName = state.projectName || 'Workspace';
    const projectType = state.runConfig?.config?.serverType || 'static';
    const dirty = !!state.dirty;
    const lastSavedAt = state.lastSavedAt || 0;
    const existingPromise = state.cacheWritePromises.get(projectId);
    if (existingPromise) return existingPromise;
    const promise = (async () => {
      try {
        try {
          fs.mkdirSync?.(EDITOR_DIR);
          const peerSettings = state.projectId === projectId && state.peerSettings ? {
            layer: String(state.peerSettings.layer || makePeerLayer()).trim(),
            pagePath: normalizePeerPagePath(state.peerSettings.pagePath)
          } : {layer: makePeerLayer(), pagePath: '/'};
          fs.writeFileSync(EDITOR_PROJECT_PATH, JSON.stringify({
            id: projectId,
            name: projectName,
            pagePath: peerSettings.pagePath
          }, null, 2));
        } catch (_) {}
        const blob = await fs.exportZip();
        const cache = await caches.open(PROJECT_CACHE_NAME);
        await cache.put(cacheRequest(projectId), new Response(blob, {headers: {'content-type': 'application/zip'}}));
        const lastCachedAt = Date.now();
        rememberRecentProject({
          id: projectId,
          name: projectName,
          type: projectType,
          lastSavedAt,
          lastCachedAt,
          unsaved: dirty
        });
        if (state.projectId === projectId) {
          state.lastCachedAt = lastCachedAt;
          updateStatus();
        }
        return true;
      } catch (_) {
        return false;
      } finally {
        state.cacheWritePromises.delete(projectId);
      }
    })();
    state.cacheWritePromises.set(projectId, promise);
    return promise;
  }
  function markDirty(path) {
    if (state.loading) return;
    state.dirty = true;
    updateStatus();
    clearTimeout(state.cacheTimer);
    state.cacheTimer = setTimeout(() => { void saveProjectCache(); }, 1500);
  }

  function layoutKey() { return LAYOUT_KEY_PREFIX + (state.projectId || 'default'); }
  function saveWorkspaceLayout() {
    if (state.loading || !state.projectId || !state.workbench) return;
    try {
      localStorage.setItem(layoutKey(), JSON.stringify({
        workbench: state.workbench.serialize(),
        browserSessions: state.browserSessions && typeof state.browserSessions === 'object' ? {...state.browserSessions} : {},
        sidebar: state.sidebar || 'explorer',
        explorerCollapsed: !!$('tree')?.classList.contains('activity-collapsed'),
        sidebarWidth: parseInt($('tree')?.style.flexBasis || $('tree')?.getBoundingClientRect().width || 180, 10),
        collapsedPaths: [...(state.fileManager?.collapsedPaths || [])],
        activeActivity: document.querySelector('.activity-button.active')?.id || 'activityExplorer'
      }));
    } catch (_) {}
  }
  function scheduleWorkspaceLayoutSave() {
    if (state.loading) return;
    clearTimeout(state.layoutTimer);
    state.layoutTimer = setTimeout(saveWorkspaceLayout, 250);
  }
  function loadWorkspaceLayout() {
    try { return JSON.parse(localStorage.getItem(layoutKey()) || 'null'); } catch (_) { return null; }
  }
  function noteSaved() {
    state.lastSavedAt = Date.now();
    state.dirty = false;
    rememberRecentProject({lastSavedAt: state.lastSavedAt, unsaved: false});
    updateStatus();
    void saveProjectCache(true);
  }
  async function saveProjectNow() {
    if (!state.fs) return false;
    try {
      saveProjectMetadata();
      if (!state.fs.canSave?.()) {
        if (typeof showSaveFilePicker === 'function') {
          const saved = await state.fs.saveAs((state.projectName || 'workspace') + '.zip');
          if (saved) {
            state.saveProjectPermission = 'granted';
          } else {
            return false;
          }
        } else {
          return await exportProject();
        }
      } else {
        const permission = await state.fs.permissionState?.();
        if (permission === 'denied') {
          state.saveProjectPermission = 'denied';
          updateStatus();
          return await exportProject();
        }
        await state.fs.save();
      }
      noteSaved();
      await refreshSaveProjectState();
      return true;
    } catch (e) {
      if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') {
        state.saveProjectPermission = 'denied';
        updateStatus();
        return await exportProject();
      }
      if (e?.name !== 'AbortError') logError(e);
      return false;
    }
  }
  async function exportProject() {
    if (!state.fs) return false;
    try {
      const blob = await state.fs.exportZip();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (state.projectName || 'workspace') + '.zip';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      noteSaved();
      return true;
    } catch (e) {
      logError(e);
      return false;
    }
  }
  async function confirmWorkspaceSwitch(action) {
    if (!state.dirty) return true;
    return await new Promise(resolve => {
      const modal = document.createElement('div');
      modal.className = 'editor-modal';
      modal.innerHTML = `<div class="editor-modal-content workspace-warning-modal"><h2>Unsaved Changes</h2><p>You have unsaved changes. What would you like to do before ${action}?</p><div class="editor-modal-actions"><button data-action="save">Save & Continue</button><button data-action="discard">Continue Without Saving</button><button data-action="cancel">Cancel</button></div></div>`;
      document.body.appendChild(modal);
      const save = modal.querySelector('[data-action="save"]');
      save.disabled = !!$('saveProjectBtn')?.disabled;
      const finish = value => { modal.remove(); resolve(value); };
      modal.querySelector('[data-action="cancel"]').onclick = () => finish(false);
      modal.querySelector('[data-action="discard"]').onclick = async () => { await saveProjectCache(true); finish(true); };
      save.onclick = async () => { if (await saveProjectNow()) finish(true); };
      modal.onclick = e => { if (e.target === modal) finish(false); };
      requestAnimationFrame(() => modal.classList.add('show'));
    });
  }
  function renameProject() {
    const el = $('projectName');
    if (!el || el.tagName === 'INPUT') return;
    const input = document.createElement('input');
    input.id = 'projectName';
    input.className = 'project-name-input';
    input.type = 'text';
    input.value = state.projectName || el.textContent || 'Workspace';
    el.replaceWith(input);
    const finish = save => {
      if (input.dataset.done) return;
      input.dataset.done = '1';
      const value = input.value.trim();
      if (save && value) {
        state.projectName = value;
        state.projectKey = value;
        try { saveProjectMetadata(); } catch (e) { logError(e); }
        state.runConfig?.save();
        state.fileManager?.setProjectName?.(value);
        state.markDirty?.('editor/project.json');
      }
      const span = document.createElement('span');
      span.id = 'projectName';
      span.textContent = state.projectName || 'Workspace';
      input.replaceWith(span);
      span.onclick = () => renameProject();
      updateStatus();
    };
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', () => finish(!!input.value.trim()));
    input.focus();
    input.select();
  }
  async function ensureMonaco() {
    if (state.monacoPromise) return state.monacoPromise;
    state.monacoPromise = new Promise((resolve, reject) => {
      if (typeof require !== 'function') return reject(new Error('Monaco loader unavailable'));
      const monacoRoot = new URL('editor/previews/vendor/monaco/', document.baseURI).href;
      const monacoVs = new URL('vs/', monacoRoot).href;
      window.MonacoEnvironment = window.MonacoEnvironment || {};
      window.MonacoEnvironment.getWorkerUrl = () => new URL('monaco-worker.js', monacoRoot).href;
      require.config({ paths: { vs: monacoVs } });
      require(['vs/editor/editor.main'], () => {
        try {
          // Monaco is loaded lazily. The global theme may have been configured
          // before Monaco existed, so define/apply it now as well as on later
          // theme changes.
          applyThemeMonaco(window.EditorTheme, window.monaco);
        } catch (_) {}
        resolve(window.monaco);
      }, reject);
    }).catch(e => {
      state.monacoPromise = null;
      throw e;
    });
    return state.monacoPromise;
  }
  function fileIcon(path) {
    let icon = '';
    try {
      icon = typeof EditorRenderIcon === 'function' ? String(EditorRenderIcon(basename(path), false) || '') : '';
      return icon.replace(/^\s*<\?xml[^>]*>\s*/i, '');
    } catch (_) {
      return '';
    }
  }
  function makeFileTab(path) {
    return {
      id: 'file:' + path,
      title: basename(path),
      icon: fileIcon(path),
      kind: 'file',
      path,
      view: null,
      model: null,
      editor: null,
      listener: null
    };
  }
  
  function getBuiltin(kind) {
    state.builtins ||= {};
    if (state.builtins[kind]) return state.builtins[kind];
    const factory = window.EditorBuiltinFactories?.[kind];
    if (!factory) return null;
    const ctx = {
      state,
      $,
      basename,
      mime,
      fileIcon,
      runConfigured,
      logError,
      openBuiltin,
      openRemoteProject: options => openRemoteImportModal(options),
      setupRuntime,
      getBuiltin,
      theme: window.EditorTheme,
      makePeerLayer,
      normalizePeerPagePath,
      saveProjectMetadata,
      readLegacyEditorConfig,
      loadProcessEnv,
      saveProcessEnv,
      applyEditorEnvironment,
      markDirty,
      ensureBrowser: () => getBuiltin('browser')?.ensure(),
      getOrOpenTerminal: () => getBuiltin('terminal')?.getOrOpenTerminal(),
      openFile,
      openDiffTab: options => { const g = Workbench.getActiveGroup?.() || state.workbench?.getActiveGroup?.() || state.workbench?.getFirstLeaf?.(); return g ? openBuiltin('source-control-diff', g, options || {}) : null; },
      updateStatus
    };
    return state.builtins[kind] = factory(ctx);
  }
  function makeBuiltinTab(kind, options = {}) {
    const builtin = getBuiltin(kind);
    const titles = { welcome: 'Welcome', browser: 'Browser', blockbench: 'Blockbench', opendaw: 'openDAW Studio', peer: 'Peer Server', terminal: 'Terminal', run: 'Run Configuration', environment: 'Environment Variables', ai: 'AI Chat', 'ai-asset-studio': 'AI Studio', 'github-repository': 'GitHub Repository', group: 'Group', 'source-control-diff': 'Diff Viewer' };
    const welcomeIcon = '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M4 5h16v14H4z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M7 9h10M7 13h7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
    const groupIcon = '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><rect x="3.5" y="4" width="7" height="7" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="13.5" y="4" width="7" height="7" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="8.5" y="13" width="7" height="7" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
    const groupName = kind === 'group' ? String(options.groupName ?? options.name ?? '').trim() || 'Group' : '';
    const diffData = kind === 'source-control-diff' ? options.diffData || null : null;
    return {
      id: 'builtin:' + kind + ':' + Math.random().toString(36).slice(2),
      kind: 'builtin',
      builtin: kind,
      title: kind === 'group' ? groupName : (builtin?.title || titles[kind] || kind),
      icon: builtin?.icon || (kind === 'welcome' ? welcomeIcon : kind === 'group' ? groupIcon : ''),
      view: 'edit',
      ...(kind === 'group' ? { groupName, groupLayout: options.groupLayout || null } : {}),
      ...(kind === 'browser' ? { browserSessionId: String(options.browserSessionId || crypto.randomUUID?.() || ('browser-' + Date.now() + '-' + Math.random().toString(36).slice(2))) } : {}),
      ...(kind === 'browser' && options.browserInitialSession ? { browserInitialSession: options.browserInitialSession } : {}),
      ...(kind === 'source-control-diff' ? { diffData } : {})
    };
  }
  function clearView(g) {
    if (!g?.viewBody) return;
    g.viewBar.innerHTML = '';

    // Keep views mounted while switching, dragging, or temporarily closing a
    // tab. Removing an iframe unloads its browsing context and loses its state.
    const persistent = new Set();
    const tabs = new Set(g.tabs || []);
    for (const tab of g.__movingTabs || []) tabs.add(tab);
    for (const entry of state.closedTabHistory || []) {
      if (entry.group === g && !entry.disposed && !entry.restored) tabs.add(entry.tab);
    }
    for (const tab of tabs) {
      if (tab?._previewHost) persistent.add(tab._previewHost);
      if (tab?._viewElement) persistent.add(tab._viewElement);
      for (const instance of tab?._previewInstances?.values?.() || []) {
        if (instance?.host) persistent.add(instance.host);
      }
    }

    for (const child of [...g.viewBody.children]) {
      if (persistent.has(child)) child.style.display = 'none';
      else child.remove();
    }
  }
  function renderViewBar(g, t) {
    g.viewBar.innerHTML = '';
    if (!t || t.kind !== 'file' || !state.previews) {
      g.viewBar.style.display = 'none';
      return;
    }
    g.viewBar.style.display = '';
    const file = { path: t.path, name: basename(t.path), mime: mime(t.path), id: t.id };
    const views = state.previews.getViews(file);
    for (const view of views) {
      const b = document.createElement('button');
      b.className = 'view-button' + (t.view === view.id ? ' active' : '');
      b.textContent = view.label || view.id;
      b.onclick = () => {
        t.view = view.id;
        activate(t, g);
      };
      g.viewBar.appendChild(b);
    }
  }
  function renderEmpty(g) {
    // Keep the initial editor surface blank until a project or tab is opened.
    clearView(g);
  }
  function renderGroupEmpty(g) {
    clearView(g);
    const empty = document.createElement('div');
    empty.className = 'group-drag-empty';
    empty.textContent = 'drag tab here';
    g.viewBody.appendChild(empty);
  }
  function getActiveWorkbenchGroup() {
    return Workbench.getActiveGroup?.() || state.workbench?.getActiveGroup?.() || state.workbench?.getFirstLeaf?.() || null;
  }
  function normalizeClosedTabRetentionMs(value, fallback = 300000) {
    const parsed = Number(value);
    const use = Number.isFinite(parsed) ? parsed : Number(fallback);
    return Math.max(0, Math.min(2147483647, Number.isFinite(use) ? use : 300000));
  }
  function readClosedTabRetentionPreference(fallback = 300000) {
    try {
      const stored = localStorage.getItem(CLOSED_TAB_RETENTION_KEY);
      if (stored !== null) return normalizeClosedTabRetentionMs(stored, fallback);
    } catch (_) {}
    return normalizeClosedTabRetentionMs(fallback);
  }
  function getClosedTabRetentionMs() {
    return readClosedTabRetentionPreference(state.behavior?.recentlyClosedRetentionMs ?? 300000);
  }
  function scheduleClosedTabExpiry(entry) {
    if (!entry || entry.disposed || entry.restored) return;
    clearTimeout(entry.timer);
    const remaining = entry.expiresAt - Date.now();
    if (remaining <= 0) {
      destroyClosedTabEntry(entry);
      return;
    }
    entry.timer = setTimeout(() => {
      if (entry.expiresAt <= Date.now()) destroyClosedTabEntry(entry);
      else scheduleClosedTabExpiry(entry);
    }, Math.min(2147483647, remaining));
  }
  function setClosedTabRetentionMs(value) {
    const retentionMs = normalizeClosedTabRetentionMs(value);
    state.behavior.recentlyClosedRetentionMs = retentionMs;
    try { localStorage.setItem(CLOSED_TAB_RETENTION_KEY, String(retentionMs)); } catch (_) {}

    // Apply the new duration to tabs that are already closed, measured from
    // their original close time. This makes shortening to 0 dispose them now.
    for (const entry of [...(state.closedTabHistory || [])]) {
      if (!entry || entry.disposed || entry.restored) continue;
      entry.expiresAt = entry.closedAt + retentionMs;
      if (retentionMs <= 0 || entry.expiresAt <= Date.now()) destroyClosedTabEntry(entry);
      else scheduleClosedTabExpiry(entry);
    }
    return retentionMs;
  }
  function getResumeClosedTabMedia() {
    try { return localStorage.getItem(CLOSED_TAB_RESUME_MEDIA_KEY) === 'true'; } catch (_) { return false; }
  }
  function setResumeClosedTabMedia(value) {
    const enabled = value === true;
    try { localStorage.setItem(CLOSED_TAB_RESUME_MEDIA_KEY, enabled ? 'true' : 'false'); } catch (_) {}
    return enabled;
  }
  function ensureMediaDocumentGuard(doc, mediaState) {
    if (!doc || !mediaState || mediaState.documentGuards.some(item => item.doc === doc)) return;
    const guard = event => {
      const target = event?.target;
      if (!target || !['AUDIO', 'VIDEO'].includes(String(target.tagName || '').toUpperCase())) return;
      try { target.pause(); } catch (_) {}
    };
    try {
      doc.addEventListener('play', guard, true);
      mediaState.documentGuards.push({doc, guard});
    } catch (_) {}
  }
  function ensureMediaContextGuard(context, mediaState) {
    if (!context || !mediaState || mediaState.contextGuards.some(item => item.context === context)) return;
    const guard = () => {
      try {
        if (context.state === 'running') Promise.resolve(context.suspend()).catch(() => {});
      } catch (_) {}
    };
    try {
      context.addEventListener('statechange', guard);
      mediaState.contextGuards.push({context, guard});
    } catch (_) {}
  }
  function addMediaPauseStateToWindow(win, mediaState, capturePlayback = false) {
    if (!win || !mediaState || mediaState.windows.has(win)) return;
    mediaState.windows.add(win);
    try {
      let states = win.__editorMediaPauseStates;
      if (!(states instanceof Set)) {
        states = new Set();
        Object.defineProperty(win, '__editorMediaPauseStates', {value:states, configurable:true});
      }
      states.add(mediaState);
      for (const context of win.__editorTrackedAudioContexts || []) {
        ensureMediaContextGuard(context, mediaState);
        if (capturePlayback) {
          try {
            if (context.state === 'running' && !mediaState.playingContexts.includes(context)) {
              mediaState.playingContexts.push(context);
              Promise.resolve(context.suspend()).catch(() => {});
            }
          } catch (_) {}
        } else {
          try { if (context.state === 'running') Promise.resolve(context.suspend()).catch(() => {}); } catch (_) {}
        }
      }
    } catch (_) {}
  }
  function installAudioContextTracking(win) {
    if (!win) return;
    let contexts;
    try {
      contexts = win.__editorTrackedAudioContexts;
      if (!(contexts instanceof Set)) {
        contexts = new Set();
        Object.defineProperty(win, '__editorTrackedAudioContexts', {value:contexts, configurable:true});
      }
    } catch (_) { return; }

    const register = context => {
      if (!context) return;
      contexts.add(context);
      try {
        for (const mediaState of win.__editorMediaPauseStates || []) {
          ensureMediaContextGuard(context, mediaState);
        }
        if ((win.__editorMediaPauseStates?.size || 0) > 0) {
          Promise.resolve(context.suspend()).catch(() => {});
        }
      } catch (_) {}
    };

    for (const name of ['AudioContext', 'webkitAudioContext']) {
      let Original;
      try { Original = win[name]; } catch (_) { continue; }
      if (typeof Original !== 'function' || Original.__editorMediaTracked) continue;
      try {
        const Wrapped = new Proxy(Original, {
          construct(target, args, newTarget) {
            const context = Reflect.construct(target, args, newTarget);
            register(context);
            return context;
          }
        });
        Object.defineProperty(Wrapped, '__editorMediaTracked', {value:true});
        Object.defineProperty(win, name, {value:Wrapped, configurable:true, writable:true});
      } catch (_) {}
    }
  }
  function installTabMediaTracking(tab) {
    if (!tab || tab._resourcesDisposed) return;
    const tracker = tab._mediaTracker || (tab._mediaTracker = {
      documents: [],
      documentSet: new WeakSet(),
      windows: [],
      windowSet: new WeakSet(),
      mediaElements: new Set(),
      frames: new WeakSet(),
      observers: [],
      observedTargets: new WeakSet(),
      frameListeners: []
    });

    const observeMutations = (target, win) => {
      if (!target || tracker.observedTargets.has(target)) return;
      const Observer = win?.MutationObserver || window.MutationObserver;
      if (!Observer) return;
      try {
        const observer = new Observer(records => {
          for (const record of records) {
            for (const added of record.addedNodes || []) visit(added);
          }
        });
        observer.observe(target, {childList:true, subtree:true});
        tracker.observedTargets.add(target);
        tracker.observers.push(observer);
      } catch (_) {}
    };

    const visit = node => {
      if (!node || tab._resourcesDisposed) return;
      if (node.nodeType === 9) {
        const doc = node;
        if (tracker.documentSet.has(doc)) return;
        tracker.documentSet.add(doc);
        tracker.documents.push(doc);
        const win = doc.defaultView;
        if (win && !tracker.windowSet.has(win)) {
          tracker.windowSet.add(win);
          tracker.windows.push(win);
          installAudioContextTracking(win);
        }
        const closedState = tab._closedMediaState;
        if (closedState) {
          addMediaPauseStateToWindow(win, closedState);
          ensureMediaDocumentGuard(doc, closedState);
        }
        observeMutations(doc.documentElement || doc, win);
        for (const child of doc.childNodes || []) visit(child);
        return;
      }
      if (node.nodeType !== 1 && node.nodeType !== 11) return;

      if (node.nodeType === 1) {
        const tag = String(node.tagName || '').toUpperCase();
        if (tag === 'AUDIO' || tag === 'VIDEO') {
          tracker.mediaElements.add(node);
          if (tab._closedMediaState) {
            try { node.pause(); } catch (_) {}
          }
        }

        if (tag === 'IFRAME' || tag === 'FRAME') {
          if (!tracker.frames.has(node)) {
            tracker.frames.add(node);
            const onLoad = () => {
              try { visit(node.contentWindow?.document); }
              catch (_) {
                try { node.contentWindow?.postMessage({type:'editor:media-control', action:'pause'}, '*'); } catch (_) {}
              }
            };
            try {
              node.addEventListener('load', onLoad);
              tracker.frameListeners.push({frame:node, onLoad});
            } catch (_) {}
          }
          try { visit(node.contentWindow?.document); }
          catch (_) {
            if (tab._closedMediaState) {
              try { node.contentWindow?.postMessage({type:'editor:media-control', action:'pause'}, '*'); } catch (_) {}
            }
          }
        }

        try {
          if (node.shadowRoot) {
            observeMutations(node.shadowRoot, node.ownerDocument?.defaultView);
            if (tab._closedMediaState) ensureMediaDocumentGuard(node.shadowRoot, tab._closedMediaState);
            visit(node.shadowRoot);
          }
        } catch (_) {}
      }
      for (const child of node.childNodes || []) visit(child);
    };

    for (const root of [tab._viewElement, tab._previewHost, ...[...(tab._previewInstances?.values?.() || [])].map(instance => instance?.host)]) {
      if (!root) continue;
      observeMutations(root, root.ownerDocument?.defaultView);
      visit(root);
    }
  }
  function pauseTabMedia(tab) {
    if (!tab) return null;
    if (tab._closedMediaState) return tab._closedMediaState;
    installTabMediaTracking(tab);
    const tracker = tab._mediaTracker;
    const mediaState = {
      playingElements: [],
      playingContexts: [],
      documents: new Set(),
      windows: new Set(),
      documentGuards: [],
      contextGuards: []
    };
    tab._closedMediaState = mediaState;

    for (const doc of tracker?.documents || []) {
      mediaState.documents.add(doc);
      ensureMediaDocumentGuard(doc, mediaState);
    }
    for (const media of tracker?.mediaElements || []) {
      try {
        if (media.isConnected && !media.paused && !media.ended) mediaState.playingElements.push(media);
        media.pause();
      } catch (_) {}
    }
    for (const win of tracker?.windows || []) {
      addMediaPauseStateToWindow(win, mediaState, true);
    }
    return mediaState;
  }
  function releaseClosedTabMedia(tab, mediaState, resumePlayback = false) {
    if (!tab || !mediaState) return;
    if (tab._closedMediaState === mediaState) tab._closedMediaState = null;

    for (const {doc, guard} of mediaState.documentGuards || []) {
      try { doc.removeEventListener('play', guard, true); } catch (_) {}
    }
    for (const {context, guard} of mediaState.contextGuards || []) {
      try { context.removeEventListener('statechange', guard); } catch (_) {}
    }
    for (const win of mediaState.windows || []) {
      try {
        const states = win.__editorMediaPauseStates;
        states?.delete(mediaState);
        if (states && states.size === 0) {
          try { delete win.__editorMediaPauseStates; } catch (_) {}
        }
      } catch (_) {}
    }

    if (!resumePlayback) return;
    for (const media of mediaState.playingElements || []) {
      try {
        if (media.isConnected && !media.ended) Promise.resolve(media.play()).catch(() => {});
      } catch (_) {}
    }
    for (const context of mediaState.playingContexts || []) {
      try { Promise.resolve(context.resume()).catch(() => {}); } catch (_) {}
    }
  }
  function disposeTabMediaTracking(tab) {
    const tracker = tab?._mediaTracker;
    if (!tracker) return;
    for (const observer of tracker.observers || []) {
      try { observer.disconnect(); } catch (_) {}
    }
    for (const {frame, onLoad} of tracker.frameListeners || []) {
      try { frame.removeEventListener('load', onLoad); } catch (_) {}
    }
    tab._mediaTracker = null;
  }
  function moveNodePreservingState(parent, node, before = null) {
    if (!parent || !node) return;
    if (node.parentNode === parent) {
      if (before && before !== node && node.nextSibling !== before) parent.insertBefore(node, before);
      return;
    }
    // moveBefore preserves stateful descendants such as iframe browsing
    // contexts in browsers that support the DOM state-preserving move API.
    if (typeof parent.moveBefore === 'function') {
      try { parent.moveBefore(node, before); return; } catch (_) {}
    }
    parent.insertBefore(node, before);
  }
  window.EditorMoveNodePreservingState = moveNodePreservingState;

  function releaseRetainedTabGroup(group, workbench) {
    if (!group || (state.closedTabHistory || []).some(entry => entry.group === group && !entry.disposed && !entry.restored)) return;
    group.keepAlive = false;
    if (workbench?.groups?.get?.(group.id) !== group) {
      try { group.el?.remove?.(); } catch (_) {}
    }
  }
  function disposeWorkbenchTab(tab) {
    if (!tab || tab._resourcesDisposed) return;
    if (tab._closedMediaState) releaseClosedTabMedia(tab, tab._closedMediaState, false);
    else releaseClosedTabMedia(tab, pauseTabMedia(tab), false);
    disposeTabMediaTracking(tab);
    tab._resourcesDisposed = true;
    if (tab.builtin === 'peer') void getBuiltin('peer')?.stop(tab);
    if (tab.builtin === 'group') {
      const nested = tab._groupWorkbench;
      for (const group of [...(nested?.groups?.values?.() || [])]) {
        for (const childTab of [...(group.tabs || [])]) disposeWorkbenchTab(childTab);
      }
      try { nested?.dispose?.(); } catch (_) {}
      tab._groupWorkbench = null;
    }
    if (tab.kind === 'builtin') {
      try { getBuiltin(tab.builtin)?.dispose?.(tab); } catch (_) {}
    }
    if (tab.id && state.terminalTabs.has(tab.id)) {
      try { state.terminalTabs.get(tab.id)?.dispose?.(); } catch (_) {}
      state.terminalTabs.delete(tab.id);
    }
    try { state.previews?.dispose(tab); } catch (_) {}
    try { tab.listener?.dispose?.(); } catch (_) {}
    try { tab.editor?.dispose?.(); } catch (_) {}
    try { tab.model?.dispose?.(); } catch (_) {}
    try { tab._viewElement?.remove?.(); } catch (_) {}
    tab.listener = null;
    tab.editor = null;
    tab.model = null;
    tab._viewElement = null;
  }
  function destroyClosedTabEntry(entry) {
    if (!entry || entry.disposed || entry.restored) return;
    entry.disposed = true;
    clearTimeout(entry.timer);
    const history = state.closedTabHistory || [];
    const index = history.indexOf(entry);
    if (index >= 0) history.splice(index, 1);
    disposeWorkbenchTab(entry.tab);
    releaseRetainedTabGroup(entry.group, entry.workbench);
  }
  function rememberClosedWorkbenchTab(t, g, mediaState, retentionMs) {
    if (!t || !g || retentionMs <= 0) return null;
    const history = state.closedTabHistory || (state.closedTabHistory = []);
    const entry = {
      tab:t,
      workbench:g.ownerWorkbench || state.workbench,
      group:g,
      groupId:g.id,
      index:g.tabs.indexOf(t),
      closedAt:Date.now(),
      expiresAt:Date.now() + retentionMs,
      timer:null,
      mediaState,
      disposed:false,
      restored:false
    };
    g.keepAlive = true;
    history.push(entry);
    scheduleClosedTabExpiry(entry);
    return entry;
  }
  function restoreClosedWorkbenchTab() {
    const history = state.closedTabHistory || [];
    while (history.length) {
      const entry = history[history.length - 1];
      if (!entry || entry.disposed || entry.expiresAt <= Date.now()) {
        destroyClosedTabEntry(entry);
        continue;
      }
      const tab = entry.tab;
      if (!tab || tab._resourcesDisposed) {
        destroyClosedTabEntry(entry);
        continue;
      }
      const instances = Workbench.getInstances?.() || [];
      let group = instances.includes(entry.workbench)
        && entry.workbench.groups.get(entry.groupId) === entry.group
        ? entry.group
        : null;
      if (!group) group = getActiveWorkbenchGroup();
      if (!group) return false;
      const wb = group.ownerWorkbench || state.workbench;
      if (!wb) return false;

      clearTimeout(entry.timer);
      entry.timer = null;
      entry.restored = true;
      const historyIndex = history.indexOf(entry);
      if (historyIndex >= 0) history.splice(historyIndex, 1);

      // Closing the final tab in the root workbench creates a Welcome tab.
      // Replace that placeholder while restoring the original live tab object.
      const welcomePlaceholder = group.tabs.length === 1
        && group.tabs[0]?.kind === 'builtin'
        && group.tabs[0]?.builtin === 'welcome';
      if (welcomePlaceholder) {
        const welcome = group.tabs[0];
        group.tabs.splice(0, 1);
        group.active = null;
        disposeWorkbenchTab(welcome);
      }
      wb.addTab(tab, group, welcomePlaceholder ? 0 : entry.index);
      releaseClosedTabMedia(tab, entry.mediaState, getResumeClosedTabMedia());
      releaseRetainedTabGroup(entry.group, entry.workbench);
      return true;
    }
    return false;
  }
  function openSidePanel(direction = 'right') {
    const target = getActiveWorkbenchGroup();
    const wb = target?.ownerWorkbench || state.workbench;
    if (!target || !wb?.splitGroup) return null;
    const layout = {
      right: ['horizontal', false],
      left: ['horizontal', true],
      bottom: ['vertical', false],
      top: ['vertical', true]
    }[direction] || ['horizontal', false];
    const group = wb.splitGroup(target, layout[0], layout[1]);
    openBuiltin('welcome', group);
    return group;
  }
  function closeWorkbenchTab(t, g, options = {}) {
    if (!t || !g) return;
    const retentionMs = options.retain === false ? 0 : getClosedTabRetentionMs();
    const mediaState = pauseTabMedia(t);
    const entry = options.retain === false ? null : rememberClosedWorkbenchTab(t, g, mediaState, retentionMs);
    if (entry) state.previews?.disposeOnTabClose?.(t, {preserveState:true});
    else disposeWorkbenchTab(t);
    const wb = g.ownerWorkbench || state.workbench;
    wb.removeTab(g, t.id);
    emitEditorEvent('tabClose', {
      tab:t, group:g, workbench:wb,
      builtin:t.kind === 'builtin' ? t.builtin : null,
      kind:t.kind, path:t.kind === 'file' ? t.path : null
    }, true);
  }
  function renderGroupBuiltin(g, t) {
    const wrap = document.createElement('div');
    wrap.className = 'builtin-group';
    const surface = document.createElement('div');
    surface.className = 'builtin-group-surface';
    wrap.appendChild(surface);
    g.viewBody.appendChild(wrap);
    t._viewElement = wrap;
    const nested = new Workbench(surface, {
      hostTab: t,
      keepEmpty: true,
      onActivate: (innerT, innerG, lifecycle) => activate(innerT, innerG, lifecycle),
      onBuiltin: (kind, innerG) => openBuiltin(kind, innerG),
      onBrowserTabDrop: (payload, innerG) => { void receiveBrowserTabDrop(payload, innerG); },
      onFilesDrop: (paths, innerG) => openDroppedEditorFiles(paths, innerG),
      onClose: (innerT, innerG) => closeWorkbenchTab(innerT, innerG),
      onLayoutChange: () => scheduleWorkspaceLayoutSave()
    });
    t._groupWorkbench = nested;
    if (t.groupLayout?.root) {
      const restored = nested.restore(t.groupLayout, data => makeLayoutTab(data, state.runConfig?.config?.serverType));
      if (!restored) nested.rebuild();
    } else nested.rebuild();
  }
  function emitTabLifecycle(t, g, eventName) {
    if (!t || !g) return;
    emitEditorEvent(eventName, {
      tab: t,
      group: g,
      workbench: g.ownerWorkbench || state.workbench,
      tabElement: [...(g.tabBar?.querySelectorAll?.('.workbench-tab') || [])].find(el => el.dataset.tabId === t.id) || null,
      viewElement: t._viewElement || g.viewBody?.lastElementChild || null,
      builtin: t.kind === 'builtin' ? t.builtin : null,
      kind: t.kind,
      path: t.kind === 'file' ? t.path : null
    }, true);
  }

  async function activate(t, g, lifecycle = {}) {
    g.active = t?.id || null;
    if (t) t._viewActivation = (t._viewActivation || 0) + 1;
    const activation = t?._viewActivation;
    const isCurrent = () => !!t && !t._resourcesDisposed
      && g.active === t.id && t._viewActivation === activation;
    const wb = g?.ownerWorkbench || state.workbench;
    // Keep the global active-group pointer aligned with nested/workbench groups.
    // Explorer/search/AI file opens rely on Workbench.getActiveGroup().
    if (!lifecycle.preserveActive) wb.setActiveGroup?.(g);
    wb.renderGroup(g);
    if (!t) {
      if (wb.hostTab) renderGroupEmpty(g);
      else renderEmpty(g);
      emitEditorEvent('viewRender', { tab:null, group:g, workbench:wb, element:g.viewBody?.lastElementChild || null }, true);
      return;
    }

    // Tab and preview surfaces are long-lived. Switching visibility must not
    // dispose their editor models, iframes, or provider instances.
    clearView(g);
    if (t.kind === 'file') {
      state.lastTextTab = t;
      const file = { path:t.path, name:basename(t.path), mime:mime(t.path), id:t.id };
      const views = state.previews?.getViews(file) || [];
      if (!t.view || !views.some(v => v.id === t.view)) t.view = state.previews?.getDefaultView(file)?.id || null;
    }
    renderViewBar(g, t);

    const finish = (kind, element, extra = {}) => {
      if (!isCurrent()) return;
      installTabMediaTracking(t);
      if (!t._tabOpenEventFired) {
        t._tabOpenEventFired = true;
        emitTabLifecycle(t, g, 'tabOpen');
      }
      emitTabLifecycle(t, g, 'tabActivate');
      emitEditorEvent(kind, { tab:t, group:g, workbench:wb, element:element || null, ...extra }, true);
    };

    if (t.kind === 'builtin') {
      if (t.builtin === 'group') {
        if (t._viewElement) {
          if (t._viewElement.parentNode !== g.viewBody) moveNodePreservingState(g.viewBody, t._viewElement);
          t._viewElement.style.display = '';
          g.__renderedTab = t;
          if (!t._groupWorkbench) renderGroupBuiltin(g, t);
          finish('builtinRender', t._viewElement, { builtin:t.builtin });
          return;
        }
        renderGroupBuiltin(g, t);
        g.__renderedTab = t;
        finish('builtinRender', t._viewElement, { builtin:t.builtin });
        return;
      }
      if (!t._viewElement || t._viewCreatePromise) {
        let pending = t._viewCreatePromise;
        if (!pending) {
          const before = new Set([...g.viewBody.children]);
          pending = (async () => {
            const builtin = getBuiltin(t.builtin);
            const renderResult = builtin?.render ? builtin.render(g, t) : renderWelcome(g);
            if (renderResult && typeof renderResult.then === 'function') await renderResult;
            const created = [...g.viewBody.children].filter(element => !before.has(element));
            if (t._resourcesDisposed) {
              for (const element of created) element.remove();
              return null;
            }
            if (!t._viewElement) t._viewElement = created[created.length - 1] || g.viewBody.lastElementChild || null;
            return t._viewElement;
          })();
          t._viewCreatePromise = pending;
        }
        try {
          await pending;
        } finally {
          if (t._viewCreatePromise === pending) t._viewCreatePromise = null;
        }
        if (!isCurrent()) return;
      }
      if (t._viewElement && t._viewElement.parentNode !== g.viewBody) {
        moveNodePreservingState(g.viewBody, t._viewElement);
      }
      if (t._viewElement) t._viewElement.style.display = '';
      g.__renderedTab = t;
      if (t.builtin === 'terminal') {
        const terminal = state.terminalTabs.get(t.id);
        terminal?.attach(state.nodeEmulator);
        terminal?.updatePrompt();
      }
      finish('builtinRender', t._viewElement, { builtin:t.builtin });
      return;
    }

    g.__renderedTab = t;
    const file = { path:t.path, name:basename(t.path), mime:mime(t.path), id:t.id };
    if (state.previews?.getView(file, t.view)) {
      const renderResult = state.previews.render(file, t.view, g.viewBody, g);
      if (renderResult && typeof renderResult.then === 'function') await renderResult;
      if (!isCurrent()) return;

      // Reattach the preserved preview without rebuilding its embedded
      // document. The manager uses moveBefore() when the browser supports
      // state-preserving DOM moves.
      const previewElement = t._previewHost || g.viewBody.lastElementChild;
      if (previewElement?.parentNode !== g.viewBody) moveNodePreservingState(g.viewBody, previewElement);
      if (previewElement) previewElement.style.display = '';
      finish('viewRender', previewElement, { path:t.path, view:t.view });
      return;
    }
    if (!isCurrent()) return;
    const fallback = document.createElement('div');
    fallback.className = 'editor-binary';
    fallback.textContent = `No editor or preview available for ${file.name}`;
    g.viewBody.appendChild(fallback);
    finish('viewRender', fallback, { path:t.path, view:t.view });
  }
  function getAllWorkbenchGroups() {
    const groups = [];
    for (const wb of Workbench.getInstances?.() || []) {
      for (const g of wb.groups?.values?.() || []) groups.push(g);
    }
    return groups;
  }

  window.addEventListener('editor-preview-views-changed', event => {
    const fileId = String(event.detail?.fileId || '');
    if (!fileId) return;
    for (const group of getAllWorkbenchGroups()) {
      const tab = group.tabs?.find(item => item.id === fileId);
      if (tab && group.active === tab.id) renderViewBar(group, tab);
    }
  });

  function openFile(path, target) {
    path = normalize(path);
    if (!state.fs?.existsSync(path)) return;

    // A file opened from Explorer/Search should target the currently active
    // leaf even when that leaf belongs to a nested tab-group Workbench.
    let g = target?.ownerWorkbench ? target : Workbench.getActiveGroup?.();
    if (!g || !g.ownerWorkbench?.groups?.has?.(g.id)) {
      g = state.workbench?.getActiveGroup?.() || state.workbench?.getFirstLeaf?.();
    }
    if (!g) return;

    const wb = g.ownerWorkbench || state.workbench;
    let t = g.tabs.find(x => x.kind === 'file' && x.path === path);
    if (!t) {
      t = makeFileTab(path);
      wb.addTab(t, g);
    } else wb.activateTab(g, t.id);
  }

  function openDroppedEditorFiles(paths, targetGroup) {
    if (!Array.isArray(paths) || !targetGroup?.ownerWorkbench) return 0;
    let opened = 0;
    for (const rawPath of paths.slice(0, 500)) {
      if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
      const path = normalize(rawPath);
      if (!path || !state.fs?.existsSync(path)) continue;
      if (state.fs.isDirectorySync?.(path)) continue;
      openFile(path, targetGroup);
      opened++;
    }
    return opened;
  }
  function installExtensionAPI() {
    if (window.EditorExtensionAPI?.__nodeEditorAPI) return window.EditorExtensionAPI;
    const extensions = new Map();
    const aiTools = new Map();
    const aiHooks = new Map();
    const listeners = new Set();
    const normalizeTool = (tool, extensionId) => {
      if (!tool || typeof tool !== 'object') throw new TypeError('AI tool must be an object.');
      const name = String(tool.name || '').trim();
      if (!name) throw new Error('AI tool name is required.');
      if (typeof tool.execute !== 'function') throw new Error(`AI tool ${name} must define execute(args).`);
      return {
        name,
        description: String(tool.description || `AI tool provided by ${extensionId}`),
        parameters: tool.parameters || {type:'object',properties:{}},
        permission: String(tool.permission || 'extensionActions'),
        execute: tool.execute
      };
    };
    const addExtensionAITools = (extensionId, tools) => {
      for (const tool of Array.isArray(tools) ? tools : []) {
        const clean = normalizeTool(tool, extensionId);
        aiTools.set(clean.name, {...clean, extensionId});
      }
    };
    const removeExtensionAITools = extensionId => {
      for (const [name, tool] of aiTools) if (tool.extensionId === extensionId) aiTools.delete(name);
    };
    const addExtensionAIHooks = (extensionId, hooks) => {
      if (!hooks || typeof hooks !== 'object') return;
      for (const [name, hook] of Object.entries(hooks)) {
        if (typeof hook !== 'function') continue;
        const list = aiHooks.get(name) || [];
        list.push({extensionId, hook});
        aiHooks.set(name, list);
      }
    };
    const removeExtensionAIHooks = extensionId => {
      for (const [name, list] of aiHooks) {
        const next = list.filter(x => x.extensionId !== extensionId);
        if (next.length) aiHooks.set(name, next); else aiHooks.delete(name);
      }
    };
    const notify = () => {
      listeners.forEach(fn => { try { fn(api.list()); } catch (_) {} });
      try {
        for (const g of state.workbench?.groups?.values?.() || []) {
          const active = g.tabs.find(t => t.id === g.active);
          if (active?.kind === 'builtin' && active.builtin === 'welcome') state.workbench.activateTab(g, active.id);
        }
      } catch (_) {}
    };
    const api = {
      __nodeEditorAPI: true,
      register(extension) {
        if (!extension || typeof extension !== 'object') throw new TypeError('Extension must be an object.');
        const id = String(extension.id || '').trim();
        if (!id) throw new Error('Extension id is required.');
        removeExtensionAITools(id);
        removeExtensionAIHooks(id);
        const ai = extension.ai && typeof extension.ai === 'object' ? extension.ai : {};
        const entry = {
          id,
          name: String(extension.name || id),
          description: String(extension.description || ''),
          icon: String(extension.icon || ''),
          open: typeof extension.open === 'function' ? extension.open : null,
          ai: {tools:Array.isArray(extension.aiTools) ? extension.aiTools : (Array.isArray(ai.tools) ? ai.tools : []), hooks:ai.hooks || extension.aiHooks || {}}
        };
        extensions.set(id, entry);
        addExtensionAITools(id, entry.ai.tools);
        addExtensionAIHooks(id, entry.ai.hooks);
        notify();
        return api.createHandle(id);
      },
      unregister(id) {
        const key = String(id);
        removeExtensionAITools(key);
        removeExtensionAIHooks(key);
        const removed = extensions.delete(key);
        if (removed) notify();
        return removed;
      },
      list() {
        return [...extensions.values()].map(x => ({id:x.id,name:x.name,description:x.description,icon:x.icon,ai:{tools:x.ai.tools.map(t=>({name:t.name,description:t.description,parameters:t.parameters,permission:t.permission})),hooks:Object.keys(x.ai.hooks || {})}}));
      },
      get(id) {
        const x = extensions.get(String(id));
        if (!x) return null;
        return {id:x.id,name:x.name,description:x.description,icon:x.icon,open:x.open,ai:{tools:x.ai.tools.map(t=>({...t})),hooks:{...x.ai.hooks}}};
      },
      async open(id) {
        const x = extensions.get(String(id));
        if (!x || typeof x.open !== 'function') return null;
        return await x.open({state, api, extensionId:x.id});
      },
      getAITools() { return [...aiTools.values()].map(x => ({...x})); },
      getAIHooks(name) { return name ? [...(aiHooks.get(String(name)) || [])] : Object.fromEntries([...aiHooks].map(([k,v]) => [k,[...v]])); },
      async runAIHook(name, payload) {
        const hooks = aiHooks.get(String(name)) || [];
        let value = payload;
        for (const entry of hooks) value = await entry.hook(value, {state,api,extensionId:entry.extensionId});
        return value;
      },
      registerAITool(extensionId, tool) {
        const id = String(extensionId || '').trim();
        const clean = normalizeTool(tool, id || 'extension');
        clean.extensionId = id || null;
        aiTools.set(clean.name, clean);
        return clean.name;
      },
      unregisterAITool(name) { return aiTools.delete(String(name)); },
      onChange(fn) {
        if (typeof fn !== 'function') return () => {};
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      createHandle(id) {
        const key = String(id);
        return {
          id: key,
          update(patch = {}) {
            const ext = extensions.get(key);
            if (!ext) return false;
            removeExtensionAITools(key);
            removeExtensionAIHooks(key);
            for (const k of ['name','description','icon']) if (patch[k] != null) ext[k] = String(patch[k]);
            if (typeof patch.open === 'function') ext.open = patch.open;
            if (patch.ai || patch.aiTools || patch.aiHooks) {
              const ai = patch.ai && typeof patch.ai === 'object' ? patch.ai : {};
              ext.ai = {
                tools:Array.isArray(patch.aiTools) ? patch.aiTools : (Array.isArray(ai.tools) ? ai.tools : ext.ai.tools || []),
                hooks:ai.hooks || patch.aiHooks || ext.ai.hooks || {}
              };
            }
            addExtensionAITools(key, ext.ai.tools);
            addExtensionAIHooks(key, ext.ai.hooks);
            notify();
            return true;
          },
          open() { return api.open(key); },
          unregister() { return api.unregister(key); }
        };
      }
    };
    window.EditorExtensionAPI = api;
    return api;
  }
  const extensionAPI = installExtensionAPI();

  function normalizeEditorBrowserTransfer(value) {
    if (!value || value.version !== 1 || value.type !== 'browser-tab' || !value.tab || typeof value.tab !== 'object') return null;
    const isSafeUrl = candidate => {
      if (typeof candidate !== 'string' || !candidate.trim()) return false;
      try {
        const url = new URL(candidate);
        return url.protocol === 'http:' || url.protocol === 'https:'
          || url.protocol === 'blob:' || url.protocol === 'data:' || url.protocol === 'file:'
          || (url.protocol === 'about:' && url.href === 'about:blank');
      } catch (_) {
        return false;
      }
    };
    const rawTab = value.tab;
    const rawHistory = Array.isArray(rawTab.history) ? rawTab.history : [];
    const requestedIndex = rawHistory.length
      ? Math.max(0, Math.min(Number.isInteger(rawTab.historyIndex) ? rawTab.historyIndex : rawHistory.length - 1, rawHistory.length - 1))
      : -1;
    const url = rawHistory[requestedIndex] || rawTab.url;
    if (!isSafeUrl(url)) return null;
    const safeEntries = rawHistory.map((item, index) => ({
      url: index === requestedIndex && !isSafeUrl(item) ? url : item,
      index
    })).filter(entry => isSafeUrl(entry.url));
    let currentPosition = safeEntries.findIndex(entry => entry.index === requestedIndex);
    if (currentPosition < 0) {
      safeEntries.push({ url, index: requestedIndex < 0 ? 0 : requestedIndex });
      currentPosition = safeEntries.length - 1;
    }
    const historyStart = Math.max(0, Math.min(safeEntries.length - 200, currentPosition - 100));
    const selectedHistory = safeEntries.slice(historyStart, historyStart + 200);
    const history = selectedHistory.map(entry => entry.url);
    const historyIndex = currentPosition - historyStart;
    const tabId = 'tab-' + Math.random().toString(36).slice(2, 11);
    return {
      transferId: typeof value.transferId === 'string' ? value.transferId.slice(0, 160) : '',
      sourceInstanceId: typeof value.sourceInstanceId === 'string' ? value.sourceInstanceId.slice(0, 160) : '',
      tab: {
        id: tabId,
        url,
        title: String(rawTab.title || url).slice(0, 500),
        favicon: typeof rawTab.favicon === 'string' && (/^https?:\/\//i.test(rawTab.favicon) || /^data:image\//i.test(rawTab.favicon))
          ? rawTab.favicon.slice(0, 4096)
          : '',
        deviceEmulation: rawTab.deviceEmulation && typeof rawTab.deviceEmulation === 'object'
          ? { ...rawTab.deviceEmulation }
          : null,
        history,
        historyIndex
      }
    };
  }

  async function receiveBrowserTabDrop(payload, group) {
    const transfer = normalizeEditorBrowserTransfer(payload);
    if (!transfer || !group) return false;
    const session = { tabs: [transfer.tab], activeTabId: transfer.tab.id };
    const editorTab = openBuiltin('browser', group, {
      forceNew: true,
      browserInitialSession: session
    });
    try {
      const info = state.browserTabs.get(editorTab?.id);
      if (!info) throw new Error('The Browser tab was not initialized.');
      await info.ready;
      const browserWindow = info.frame?.contentWindow;
      const snapshot = browserWindow?.getBrowserSessionSnapshot?.();
      const imported = snapshot?.tabs?.some(tab => tab.id === transfer.tab.id);
      if (!imported) throw new Error('The destination Browser did not restore the dropped tab.');
      if (transfer.transferId && transfer.sourceInstanceId && editorBrowserTransferChannel) {
        editorBrowserTransferChannel.postMessage({
          type: 'received',
          transferId: transfer.transferId,
          sourceInstanceId: transfer.sourceInstanceId
        });
      }
      return true;
    } catch (error) {
      try { closeWorkbenchTab(editorTab, group, { retain: false }); } catch (_) {}
      logError(error);
      return false;
    }
  }

  function openBuiltin(kind, g, options = {}) {
    const wb = g?.ownerWorkbench || state.workbench;
    g = g || wb.getFirstLeaf();
    if (options.replace) {
      const t = makeBuiltinTab(kind, kind === 'group' ? {groupName: options.groupName ?? options.name} : options);
      return wb.replaceTab(g, t);
    }
    if (kind === 'group') {
      const t = makeBuiltinTab('group', {groupName: options.groupName ?? options.name});
      wb.addTab(t, g);
      return t;
    }
    if (kind === 'welcome') {
      const t = makeBuiltinTab(kind);
      wb.addTab(t, g);
      return t;
    }
    if (kind === 'source-control-diff') {
      const t = makeBuiltinTab(kind, options);
      if (options.title) t.title = String(options.title);
      wb.addTab(t, g);
      return t;
    }
    let t = options.forceNew ? null : g?.tabs.find(x => x.kind === 'builtin' && x.builtin === kind);
    if (!t) {
      t = makeBuiltinTab(kind, options);
      wb.addTab(t, g);
    } else wb.activateTab(g, t.id);
    return t;
  }
  
  
  
  
  
  
  
  
  
  
  
  async function openDocumentationURL(rawURL) {
    let url;
    try {
      url = new URL(String(rawURL || '').trim());
    } catch (_) {
      throw new Error('The documentation URL is invalid.');
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new Error('Documentation links must use HTTP or HTTPS.');
    }

    const candidates = [];
    for (const workbench of Workbench.getInstances?.() || []) {
      for (const group of workbench.groups?.values?.() || []) {
        for (const tab of group.tabs || []) {
          if (tab.kind !== 'builtin' || tab.builtin !== 'browser') continue;
          const info = state.browserTabs.get(tab.id);
          if (!info?.frame) continue;

          let visible = false;
          const frame = info.frame;
          if (frame.isConnected) {
            const rect = frame.getBoundingClientRect();
            visible = rect.width > 0 && rect.height > 0;
            for (let element = frame; visible && element?.nodeType === 1; element = element.parentElement) {
              const style = window.getComputedStyle(element);
              if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
                visible = false;
              }
            }
          }
          candidates.push({workbench, group, tab, info, visible});
        }
      }
    }

    // Prefer a Browser panel that is already on-screen. If none are visible,
    // reuse an existing one and reveal its containing tab/group.
    candidates.sort((a, b) => Number(b.visible) - Number(a.visible));
    let candidate = candidates[0] || null;

    if (!candidate) {
      const group = Workbench.getActiveGroup?.()
        || state.workbench?.getActiveGroup?.()
        || state.workbench?.getFirstLeaf?.();
      if (!group) throw new Error('There is no editor workbench group available for the Browser.');
      const tab = openBuiltin('browser', group);
      candidate = {
        workbench: group.ownerWorkbench || state.workbench,
        group: tab.group || group,
        tab,
        info: state.browserTabs.get(tab.id),
        visible: true
      };
    }

    if (!candidate.info) throw new Error('The Browser panel could not be initialized.');

    if (!candidate.visible) {
      let currentWorkbench = candidate.workbench;
      currentWorkbench?.activateTab(candidate.group, candidate.tab.id);

      // Reveal any parent Group tabs if this Browser lives inside a nested
      // workbench, so its iframe is attached to the visible editor surface.
      while (currentWorkbench?.hostTab) {
        const hostTab = currentWorkbench.hostTab;
        const hostGroup = hostTab.group;
        const hostWorkbench = hostGroup?.ownerWorkbench;
        if (!hostWorkbench || !hostGroup) break;
        hostWorkbench.activateTab(hostGroup, hostTab.id);
        currentWorkbench = hostWorkbench;
      }
    }

    const info = candidate.info;
    if (info.ready) await info.ready;
    const frame = info.frame;
    const browserWindow = frame?.contentWindow;
    if (!browserWindow || typeof browserWindow.createNewTab !== 'function') {
      throw new Error('The Browser tab is not ready to open documentation.');
    }

    state.browserFrame = frame;
    state.browserNetwork = info.network || browserWindow.browserNetwork || state.browserNetwork;
    return browserWindow.createNewTab(url.href, true);
  }

  // Source Control uses the shared editor state, so expose the diff-tab opener there.
  state.openDiffTab = options => {
    const g = Workbench.getActiveGroup?.() || state.workbench?.getActiveGroup?.() || state.workbench?.getFirstLeaf?.();
    return g ? openBuiltin('source-control-diff', g, options || {}) : null;
  };

  function loadBehaviorSettings() {
    try {
      const v = JSON.parse(localStorage.getItem('editor.behaviorSettings') || 'null');
      if (v) applyEditorSettings(v);
    } catch (e) {}
  }
  function saveBehaviorSettings() {
    saveEditorSettings();
  }

  // Every Welcome button uses the same registry. Groups determine visual placement;
  // entries are only shown when their builtin factory is available.
  const welcomeGroupOrder = ['navigation', 'configuration', 'ai', 'creative', 'repositories'];
  const welcomeBuiltins = new Map([
    ['browser', {label:'Browser', group:'navigation'}],
    ['terminal', {label:'Terminal', group:'navigation'}],
    ['run', {label:'Run Configuration', group:'configuration'}],
    ['environment', {label:'Environment Variables', group:'configuration'}],
    ['peer', {label:'Peer Server', group:'configuration'}],
    ['compilation', {label:'HTML Compilation', group:'configuration'}],
    ['ai', {label:'AI Chat', group:'ai'}],
    ['ai-asset-studio', {label:'AI Studio', group:'ai'}],
    ['blockbench', {label:'Blockbench', group:'creative'}],
    ['photocraft', {label:'PhotoCraft Image Editor', group:'creative'}],
    ['soundcraft', {label:'SoundCraft DAW', group:'creative'}],
    ['filmcraft', {label:'FilmCraft Video Editor', group:'creative'}],
    ['github-repository', {label:'GitHub Repository', group:'repositories'}]
  ]);

  function addWelcomeBuiltin(kind, label, options = {}) {
    const key = String(kind || '').trim();
    if (!key) throw new Error('Welcome builtin kind is required.');
    const existing = welcomeBuiltins.get(key);
    const requestedGroup = typeof options === 'string' ? options : options?.group;
    welcomeBuiltins.set(key, {
      label: String(label || key),
      // Re-registering an existing builtin without group metadata must not
      // discard the group assigned by its initial registration.
      group: String(requestedGroup ?? existing?.group ?? 'other').trim() || 'other'
    });
    try {
      for (const g of state.workbench?.groups?.values?.() || []) {
        const active = g.tabs.find(t => t.id === g.active);
        if (active?.kind === 'builtin' && active.builtin === 'welcome') state.workbench.activateTab(g, active.id);
      }
    } catch (_) {}
    return true;
  }

  function removeWelcomeBuiltin(kind) {
    const removed = welcomeBuiltins.delete(String(kind));
    if (removed) {
      try {
        for (const g of state.workbench?.groups?.values?.() || []) {
          const active = g.tabs.find(t => t.id === g.active);
          if (active?.kind === 'builtin' && active.builtin === 'welcome') state.workbench.activateTab(g, active.id);
        }
      } catch (_) {}
    }
    return removed;
  }

  function appendWelcomeBuiltinIcon(button, iconMarkup) {
    const raw = String(iconMarkup || '').trim();
    if (!raw) return;
    try {
      const template = document.createElement('template');
      template.innerHTML = raw;
      const sourceImage = template.content.querySelector('img');
      const sourceSvg = template.content.querySelector('svg');
      if (!sourceImage && !sourceSvg) return;

      const icon = document.createElement('span');
      icon.className = 'welcome-action-icon';
      icon.setAttribute('aria-hidden', 'true');
      if (sourceImage) {
        const image = sourceImage.cloneNode(true);
        image.style.width = '100%';
        image.style.height = '100%';
        image.style.objectFit = 'contain';
        icon.appendChild(image);
      } else {
        icon.appendChild(sourceSvg.cloneNode(true));
      }
      button.appendChild(icon);
    } catch (_) {}
  }

  function renderWelcome(g) {
    const div = document.createElement('div');
    div.className = 'builtin-welcome';
    const card = document.createElement('div');
    card.className = 'workbench-empty-card';
    card.innerHTML = '<h2>Welcome</h2><p>Create a new project from the toolbar or open a built-in tool here.</p>';
    const groupCreate = document.createElement('div');
    groupCreate.className = 'welcome-group-create';
    const groupInput = document.createElement('input');
    groupInput.type = 'text';
    groupInput.placeholder = 'Group name';
    groupInput.setAttribute('aria-label', 'Group name');
    const groupButton = document.createElement('button');
    groupButton.textContent = 'Create Group';
    groupButton.disabled = true;
    const syncGroupButton = () => { groupButton.disabled = !groupInput.value.trim(); };
    groupInput.addEventListener('input', syncGroupButton);
    const createGroup = () => {
      const name = groupInput.value.trim();
      if (!name) return;
      openBuiltin('group', g, {groupName:name, replace:true});
    };
    groupButton.onclick = createGroup;
    groupInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); createGroup(); } });
    groupCreate.append(groupInput, groupButton);
    card.appendChild(groupCreate);
    const actions = document.createElement('div');
    actions.className = 'workbench-empty-actions welcome-actions';

    // Collect all registered entries by group, preserving registration order within each group.
    const groupedEntries = new Map(welcomeGroupOrder.map(groupId => [groupId, []]));
    for (const [kind, entry] of welcomeBuiltins) {
      if (!window.EditorBuiltinFactories?.[kind]) continue;
      const groupId = entry.group || 'other';
      if (!groupedEntries.has(groupId)) groupedEntries.set(groupId, []);
      groupedEntries.get(groupId).push([kind, entry]);
    }

    const visibleGroups = [...groupedEntries.values()].filter(items => items.length);
    visibleGroups.forEach((items, index) => {
      const group = document.createElement('div');
      group.className = 'welcome-action-group';
      items.forEach(([kind, entry]) => {
        const b = document.createElement('button');
        let iconMarkup = '';
        try { iconMarkup = getBuiltin(kind)?.icon || ''; } catch (_) {}
        appendWelcomeBuiltinIcon(b, iconMarkup);

        const label = document.createElement('span');
        label.className = 'welcome-action-label';
        label.textContent = entry.label;
        b.appendChild(label);
        b.onclick = () => openBuiltin(kind, g, {replace:true});
        group.appendChild(b);
      });
      actions.appendChild(group);
      if (index < visibleGroups.length - 1) {
        const divider = document.createElement('div');
        divider.className = 'welcome-action-divider';
        divider.setAttribute('aria-hidden', 'true');
        actions.appendChild(divider);
      }
    });
    card.appendChild(actions);
    div.appendChild(card);
    g.viewBody.appendChild(div);
  }
  
  function detachRuntime(net) {
    if (!net) return;
    for (const ep of [state.staticEndpoint, state.nodeEmulator?.endpoint]) {
      if (!ep) continue;
      try {
        net.removeEndpoint ? net.removeEndpoint(ep) : (() => {
          const i = net.endpoints.indexOf(ep);
          if (i >= 0) net.endpoints.splice(i, 1);
        })();
      } catch (e) {}
    }
    if (state.nodeEmulator) {
      try {
        state.nodeEmulator.destroy?.();
      } catch (e) {}
      state.nodeEmulator = null;
    }
    state.staticEndpoint = null;
  }
  function nodeRuntimePath(root, relative) {
    const base = String(root || '/').replace(/^\/+|\/+$/g, '');
    const name = String(relative || '').replace(/^\/+/, '');
    return '/' + [base, name].filter(Boolean).join('/');
  }

  function hasNodeDependencies(fs, root) {
    const packageJsonPath = nodeRuntimePath(root, 'package.json');
    if (!fs?.existsSync?.(packageJsonPath)) return false;

    let packageJson;
    try {
      packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8') || '{}');
    } catch (_) {
      return false;
    }

    const dependencies = [
      ...Object.keys(packageJson.dependencies || {}),
      ...Object.keys(packageJson.devDependencies || {})
    ];
    return dependencies.every(name =>
      !!fs.existsSync?.(nodeRuntimePath(root, `node_modules/${name}/package.json`))
    );
  }

  function nodeDependencyManifest(fs, config) {
    const root = String(config?.rootfolder || '/').replace(/^\/+|\/+$/g, '');
    const packageJson = nodeRuntimePath(root, 'package.json');
    const packageLock = nodeRuntimePath(root, 'package-lock.json');
    return {
      root,
      packageJson,
      packageLock,
      hasPackageJson: !!fs?.existsSync?.(packageJson),
      hasLockfile: !!fs?.existsSync?.(packageLock)
    };
  }

  async function installNodeDependencies(runtime, config) {
    const fs = state.fs;
    const manifest = nodeDependencyManifest(fs, config);
    if (!manifest.hasPackageJson) return false;

    let packageJson;
    try {
      packageJson = JSON.parse(fs.readFileSync(manifest.packageJson, 'utf8') || '{}');
    } catch (_) {
      return false;
    }
    const dependencyNames = [
      ...Object.keys(packageJson.dependencies || {}),
      ...Object.keys(packageJson.devDependencies || {}),
      ...Object.keys(packageJson.optionalDependencies || {}),
      ...Object.keys(packageJson.peerDependencies || {})
    ];
    if (!dependencyNames.length) return false;

    const cache = window.NpmDependencyCache;
    const cacheAvailable = !!(cache && await cache.isAvailable().catch(() => false));
    const workspaceKey = String(state.projectKey || state.projectId || state.projectName || 'default');
    const cacheOptions = {
      nodeVersion: String(runtime?.process?.version || runtime?.process?.versions?.node || 'browser-emulated-node'),
      platform: String(runtime?.process?.platform || 'browser-node-emulator')
    };
    let fingerprint = cacheAvailable ? await cache.fingerprint(fs, manifest.root, cacheOptions) : null;
    const dependenciesPresent = await hasNodeDependencies(fs, manifest.root);

    if (dependenciesPresent) {
      if (!cacheAvailable || !fingerprint) return false;
      const installedFingerprint = await cache.getInstalledFingerprint(workspaceKey, manifest.root);
      if (installedFingerprint === fingerprint) return false;
    }

    if (cacheAvailable && fingerprint && await cache.restore(fs, manifest.root, fingerprint)) {
      // Dependency cache restoration writes to the host filesystem after the
      // Node worker has taken its startup snapshot. Push the restored tree into
      // the running worker before project code can call require().
      await runtime.syncFilesystem?.();
      await cache.markInstalled(workspaceKey, manifest.root, fingerprint);
      for (const terminal of state.terminalTabs.values()) {
        terminal.console?.log?.('Restored Node dependencies from the local cache.');
      }
      return true;
    }

    let useCi = false;
    if (manifest.hasLockfile) {
      try {
        const lock = JSON.parse(fs.readFileSync(manifest.packageLock, 'utf8') || '{}');
        useCi = !!lock?.packages && typeof lock.packages === 'object' && !Array.isArray(lock.packages);
      } catch (_) {}
    }

    if (useCi) {
      if (remoteLoadProgress) {
        updateRemoteLoadProgress(
          'Installing Node dependencies…',
          null,
          'Running npm ci from package-lock.json'
        );
      }

      try {
        await runtime.terminalCommand('npm ci');
      } catch (ciError) {
        // npm ci is strict about lockfiles. If the lockfile is stale or
        // incomplete, let npm install reconcile it with package.json.
        for (const terminal of state.terminalTabs.values()) {
          terminal.console?.error(
            'npm ci failed; retrying with npm install to repair package-lock.json.',
            ciError?.message || ciError
          );
        }
        if (remoteLoadProgress) {
          updateRemoteLoadProgress(
            'Repairing Node dependencies…',
            null,
            'npm ci failed; retrying with npm install'
          );
        }
        await runtime.terminalCommand('npm install');
      }
    } else {
      if (remoteLoadProgress) {
        updateRemoteLoadProgress(
          'Installing Node dependencies…',
          null,
          'Running npm install from package.json'
        );
      }
      await runtime.terminalCommand('npm install');
    }

    if (cacheAvailable) {
      const installedFingerprint = await cache.fingerprint(fs, manifest.root, cacheOptions);
      if (installedFingerprint) {
        await cache.store(fs, manifest.root, installedFingerprint);
        await cache.markInstalled(workspaceKey, manifest.root, installedFingerprint);
      }
    }
    return true;
  }

  let runtimeSetupPromise = null;
  state.ensureNodeRuntime = async function(terminal) {
    if (runtimeSetupPromise) await runtimeSetupPromise;
    if (!state.nodeEmulator) {
      if (!state.fs || !state.browserNetwork) throw new Error('Node runtime cannot start: the workspace filesystem or browser network is not initialized.');
      state.runConfig?.detect?.();
      if (state.runConfig?.config?.serverType !== 'node') throw new Error('This project is not configured for Node.');
      await setupRuntime(state.browserNetwork);
    }
    const runtime = state.nodeEmulator;
    if (!runtime) throw new Error('Node runtime initialization finished without creating a runtime.');
    if (runtime.loadError) throw runtime.loadError;
    terminal?.attach(runtime);
    return runtime;
  };
  function setupRuntime(net) {
    if (runtimeSetupPromise) return runtimeSetupPromise;
    runtimeSetupPromise = setupRuntimeInternal(net).finally(() => {
      runtimeSetupPromise = null;
    });
    return runtimeSetupPromise;
  }
  async function setupRuntimeInternal(net) {
    if (!state.fs || !net) throw new Error('Node runtime cannot start: the workspace filesystem or browser network is not initialized.');
    detachRuntime(net);
    const c = state.runConfig?.config || ({});
    let domain = String(c.domain || 'http://localhost:3000').trim();
    if (!(/^[a-z][a-z0-9+.-]*:\/\//i).test(domain)) domain = 'http://' + domain;
    domain = domain.replace(/\/+$/, '');
    const root = String(c.rootfolder || '/').replace(/^\/+|\/+$/g, '');
    if (c.serverType === 'static') {
      state.staticEndpoint = new StaticEndpoint({
        domain,
        path: c.path || '/',
        rootfolder: root,
        runfile: c.runfile || '/index.html',
        filesystem: state.fs
      });
      if (net.replaceRuntimeEndpoint) net.replaceRuntimeEndpoint(state.staticEndpoint); else net.prependEndpoint(state.staticEndpoint);
      await state.staticEndpoint.loading;
    } else {
      const emulator = new NodeEmulator({
        domain,
        rootfolder: root,
        pathPrefix: c.path || '/',
        filesystem: state.fs,
        fileSystemSync: false,
        network: net,
        cwd: c.cwd || '/',
        env: {
          NODE_ENV: 'development',
          USER: 'browser_user',
          ...state.environment
        }
      });
      state.nodeEmulator = emulator;
      emulator.addEventListener?.('filesystemchange', change => {
        const changedPaths = change?.type === 'move'
          ? [change.source, change.destination]
          : [change?.path];
        const isEditorMetadataChange = changedPaths.length > 0 && changedPaths.every(value => {
          const path = String(value || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
          return path === '.editor' || path.startsWith('.editor/');
        });
        // Internal editor metadata is already persisted by its owning action.
        // Treating cache writes to .editor/project.json as project edits causes
        // saveProjectCache -> filesystemchange -> markDirty -> saveProjectCache.
        if (isEditorMetadataChange) {
          updateStatus();
          return;
        }
        state.fileManager?.refresh?.({deferDuringInlineEdit:true});
        state.markDirty?.();
        updateStatus();
      });
      try {
        await emulator.ready;
        if (emulator.loadError) throw emulator.loadError;

        // Publish the runtime and attach the terminal before installing packages.
        // A failed npm install must never destroy the runtime: users need the
        // terminal to be able to repair package.json/package-lock.json manually.
        if (net.replaceRuntimeEndpoint) net.replaceRuntimeEndpoint(emulator.endpoint); else net.prependEndpoint(emulator.endpoint);
        for (const t of state.terminalTabs.values()) t.attach(emulator);

        try {
          await installNodeDependencies(emulator, c);
          state.nodeDependenciesError = null;
        } catch (installError) {
          state.nodeDependenciesError = installError;
          for (const t of state.terminalTabs.values()) {
            t.console?.error('Automatic dependency installation failed. The Node runtime is still available; run npm install to repair dependencies.', installError?.message || installError);
          }
          console.error('Automatic dependency installation failed:', installError);
        }
      } catch (e) {
        for (const t of state.terminalTabs.values()) if (t.runner === emulator) t.attach(null);
        try {
          net.removeEndpoint?.(emulator.endpoint);
          emulator.destroy?.();
        } catch (_) {}
        state.nodeEmulator = null;
        throw e;
      }
    }
    // A runtime restart invalidates WebSocket backends created by the old runtime.
    // Keep the PeerServer itself alive, but make existing peer sockets reconnect
    // against the newly-created runtime endpoint.
    for (const info of state.peerServers.values()) {
      try { info.server?.resetRuntime?.(); } catch (_) {}
    }
    state.runConfig?.refreshEndpointList?.();
    state.runDebugRefresh?.();
    updateStatus();
  }
  
  async function runConfigured() {
    if (!state.fs || !state.runConfig) return;
    state.runConfig.detect();
    const c = state.runConfig.config;
    const net = state.browserNetwork;
    if (!net) throw new Error('Browser network is not ready.');
    if (state.behavior.autoSaveOnRun) {
      try {
        const blob = await state.fs.exportZip();
        void blob;
      } catch (e) {
        logError(e);
      }
    }
    if (state.behavior.autoClearTerminal) for (const t of state.terminalTabs.values()) t.clear();
    let terminal = null;
    if (c.serverType === 'node') {
      terminal = getBuiltin('terminal')?.getOrOpenTerminal();
    }
    try {
      await setupRuntime(net);
      if (c.serverType === 'node') {
        if (!state.nodeEmulator) throw new Error('Node runtime is not ready.');
        terminal = terminal || getBuiltin('terminal')?.getOrOpenTerminal();
        const terminalView = state.terminalTabs.get(terminal.id);
        terminalView?.attach(state.nodeEmulator);
        if (c.nodeCommand) await terminalView?.runCommand(c.nodeCommand);
        const serverReady = await state.nodeEmulator.waitForServer?.(10000, 50);
        if (!serverReady) throw new Error('Node command finished, but no listening server was created.');
      }
      await getBuiltin('browser')?.ensure();
      await getBuiltin('browser')?.navigatePreview();
    } catch (error) {
      if (terminal && c.serverType === 'node') {
        const terminalView = state.terminalTabs.get(terminal.id);
        if (terminalView && terminalView.runner !== state.nodeEmulator) terminalView.console?.error(error?.message || error);
      }
      throw error;
    }
  }
  function onMove(oldPath, newPath, isDir) {
    for (const g of getAllWorkbenchGroups()) for (const t of g.tabs) {
      if (t.kind !== 'file') continue;
      const hit = isDir ? t.path === oldPath || t.path.startsWith(oldPath + '/') : t.path === oldPath;
      if (!hit) continue;
      const oldId = t.id;
      t.path = isDir ? newPath + t.path.slice(oldPath.length) : newPath;
      t.id = 'file:' + t.path;
      t.title = basename(t.path);
      t.icon = fileIcon(t.path);
      if (g.active === oldId) g.active = t.id;
      state.previews?.dispose?.(t);
      t.model?.dispose?.();
      t.editor?.dispose?.();
      t.model = null;
      t.editor = null;
      t.listener = null;
    }
    state.workbench.rebuild();
    updateStatus();
  }
  function onDelete(path, isDir) {
    for (const g of getAllWorkbenchGroups()) {
      for (const t of [...g.tabs]) {
        if (!g.ownerWorkbench?.groups?.has?.(g.id)) continue;
        if (t.kind !== 'file' || !(t.path === path || isDir && t.path.startsWith(path + '/'))) continue;
        closeWorkbenchTab(t, g, {retain:false});
      }
    }
    updateStatus();
  }
  async function openZipFile(f, options = {}) {
    showRemoteLoadProgress('Opening local project');
    try {
      updateRemoteLoadProgress('Inspecting project archive…', 8, formatProgressBytes(f?.size || 0) + ' received');
      const flattened = await flattenProjectZip(f);
      updateRemoteLoadProgress('Building workspace…', 90, 'Creating virtual file system');
      const fs = await FileSystem.create(flattened, { sync: false });
      updateRemoteLoadProgress('Starting workspace…', 97, stripZipProjectName(f.name));
      await replaceFileSystem(fs, stripZipProjectName(f.name), true, options);
      updateRemoteLoadProgress('Local project ready', 100, 'Workspace loaded');
      const modal = remoteLoadProgress?.modal;
      remoteLoadProgress = null;
      setTimeout(() => modal?.remove(), 180);
    } catch (e) {
      failRemoteLoadProgress(e);
      throw e;
    }
  }
  function setupDefaultNodeLayout() {
    const wb = state.workbench;
    wb.reset();
    const editorGroup = wb.getFirstLeaf();
    const browserGroup = wb.splitGroup(editorGroup, 'horizontal', false);
    const terminalGroup = wb.splitGroup(browserGroup, 'vertical', false);
    openFile('server.js', editorGroup);
    openBuiltin('browser', browserGroup);
    openBuiltin('run', browserGroup);
    openBuiltin('terminal', terminalGroup);
    const browserTab = browserGroup.tabs.find(t => t.builtin === 'browser');
    if (browserTab) wb.activateTab(browserGroup, browserTab.id);
    const serverTab = editorGroup.tabs.find(t => t.kind === 'file' && t.path === 'server.js');
    if (serverTab) wb.activateTab(editorGroup, serverTab.id);
  }
  function setupDefaultStaticLayout() {
    const wb = state.workbench;
    wb.reset();
    const editorGroup = wb.getFirstLeaf();
    const browserGroup = wb.splitGroup(editorGroup, 'horizontal', false);
    openFile('index.html', editorGroup);
    openBuiltin('browser', browserGroup);
    openBuiltin('run', browserGroup);
    const browserTab = browserGroup.tabs.find(t => t.builtin === 'browser');
    if (browserTab) wb.activateTab(browserGroup, browserTab.id);
  }
  function makeLayoutTab(data, serverType) {
    if (!data) return null;
    if (data.kind === 'file') {
      if (!state.fs?.existsSync(data.path)) return null;
      const t = makeFileTab(data.path);
      t.view = data.view || null;
      return t;
    }
    if (data.kind === 'builtin') {
      const builtin = String(data.builtin || '');
      if (builtin === 'source-control-diff') return makeBuiltinTab(builtin, data);
      if (!builtin || (builtin !== 'group' && builtin !== 'welcome' && !window.EditorBuiltinFactories?.[builtin])) return null;
      return makeBuiltinTab(builtin, data);
    }
    return null;
  }
  function restoreWorkspaceLayout(layout) {
    if (!layout?.workbench || !state.workbench.restore) return false;
    state.browserSessions = layout.browserSessions && typeof layout.browserSessions === 'object' && !Array.isArray(layout.browserSessions)
      ? {...layout.browserSessions}
      : {};
    const restored = state.workbench.restore(layout.workbench, data => makeLayoutTab(data, state.runConfig?.config?.serverType));
    if (!restored) return false;
    state.sidebarController.restoreCollapsed(layout.collapsedPaths || []);
    state.sidebarController.syncSourceControlActivity?.();
    if (layout.sidebar === 'Source Control' && state.gitEnabled === false) layout.sidebar = 'explorer';
    if (layout.sidebar === 'explorer' || layout.sidebar === 'settings' || layout.sidebar === 'Search' || layout.sidebar === 'Source Control' || layout.sidebar === 'Run and Debug' || layout.sidebar === 'Extensions' || layout.sidebar === 'Profile') {
      state.sidebarController.show(layout.sidebar);
    } else {
      state.sidebarController.show('explorer');
    }
    if (layout.activeActivity && $(layout.activeActivity)) state.sidebarController.setActiveActivity(layout.activeActivity);
    const tree = $('tree');
    if (tree && layout.sidebarWidth) state.sidebarController.setWidth(layout.sidebarWidth);
    if (tree) tree.classList.toggle('activity-collapsed', !!layout.explorerCollapsed);
    if (layout.explorerCollapsed) document.querySelector('#activityExplorer')?.classList.remove('active');
    return true;
  }
  function applyProjectLayout(forceDefault = false) {
    if (!forceDefault) {
      const saved = loadWorkspaceLayout();
      if (saved && restoreWorkspaceLayout(saved)) return;
    }
    const type = state.runConfig?.config?.serverType === 'node' ? 'node' : 'static';
    if (type === 'node') setupDefaultNodeLayout();
    else setupDefaultStaticLayout();
  }
  const TEMPLATE_MANIFEST_URL = 'templates/templates.json';
  let templateCatalogPromise = null;
  async function loadTemplateCatalog() {
    if (!templateCatalogPromise) {
      templateCatalogPromise = fetch(TEMPLATE_MANIFEST_URL, {cache:'no-store'}).then(async response => {
        if (!response.ok) throw new Error(`Failed to load templates (${response.status}).`);
        const data = await response.json();
        if (!Array.isArray(data)) throw new Error('Template manifest must contain an array.');
        return data.map(item => ({
          title: String(item?.title || '').trim(),
          description: String(item?.description || '').trim(),
          file: String(item?.file || '').trim()
        })).filter(item => item.title && item.file);
      });
    }
    return templateCatalogPromise;
  }
  async function createTemplateProject(template) {
    try {
      const manifestURL = new URL(TEMPLATE_MANIFEST_URL, document.baseURI);
      const fileURL = new URL(template.file, manifestURL).href;
      const response = await fetch(fileURL, {cache:'no-store'});
      if (!response.ok) throw new Error(`Failed to load template "${template.title}" (${response.status}).`);
      const blob = await response.blob();
      const file = new File([blob], basename(template.file) || 'template.zip', {type:'application/zip'});

      updateRemoteLoadProgress('Building workspace…', 90, 'Creating virtual file system');

      const fs = await FileSystem.create(file, {sync:false});

      updateRemoteLoadProgress('Starting workspace…', 97, template.title || 'Workspace');

      const projectId = makeProjectId();
      const projectName = template.title || 'Workspace';

      fs.mkdirSync(EDITOR_DIR);
      fs.writeFileSync(EDITOR_PROJECT_PATH, JSON.stringify({id:projectId, name:projectName}, null, 2));

      await replaceFileSystem(fs, projectName, false, {
        projectId,
        isTemplate: true,
        forceDefaultLayout: true
      });

      updateRemoteLoadProgress('Project ready', 100, 'Workspace created');

      const modal = remoteLoadProgress?.modal;
      remoteLoadProgress = null;

      setTimeout(() => modal?.remove(), 180);
    } catch (e) {
      failRemoteLoadProgress(e);
      throw e;
    }
  }

  async function createStarter(kind, options = {}) {
    const templates = await loadTemplateCatalog();
    const wanted = kind === 'node' ? /node/i : /static/i;
    const template = templates.find(item => wanted.test(item.title)) || templates.find(item => item.title.toLowerCase() === kind);
    if (!template) throw new Error(`No ${kind} template is defined in templates/templates.json.`);
    return await createTemplateProject(template);
  }
  async function newProject() {
    if (!(await confirmWorkspaceSwitch('starting a new project'))) return;
    showProjectChooser({canClose:true});
  }
  function disposeAllWorkbenchTabs() {
    const seen = new Set();
    for (const entry of [...(state.closedTabHistory || [])]) {
      if (entry?.tab && !seen.has(entry.tab)) {
        seen.add(entry.tab);
        destroyClosedTabEntry(entry);
      }
    }
    state.closedTabHistory = [];
    for (const wb of Workbench.getInstances?.() || []) {
      for (const g of [...(wb.groups?.values?.() || [])]) {
        for (const tab of [...(g.tabs || [])]) {
          if (seen.has(tab)) continue;
          seen.add(tab);
          disposeWorkbenchTab(tab);
        }
      }
    }
  }

  function resetRunContext() {
    const net = state.browserNetwork;
    detachRuntime(net);
    for (const terminal of state.terminalTabs.values()) { try { terminal.dispose?.(); } catch (_) {} }
    state.terminalTabs.clear();
    state.browserFrame = null;
    for (const info of state.browserTabs.values()) { try { info?.frame?.remove(); } catch (_) {} }
    state.browserTabs.clear();
    for (const info of state.peerServers.values()) {
      try { void info?.server?.close?.(); } catch (_) {}
      try { info?.frame?.remove(); } catch (_) {}
    }
    state.peerServers.clear();
    try { window.keepAlive?.disable?.(); } catch (_) {}
  }
  async function initializeGitHubWorkspaceRepository(fs, remote) {
    if (!fs || remote?.provider !== 'github' || !remote.owner || !remote.repo || typeof window.LocalGitService !== 'function') return;
    const service = new window.LocalGitService(fs, {onWrite:() => state.markDirty?.('.git')});
    let detected = await service.detect('/');
    if (!detected.isRepository) {
      await service.init('/', remote.branch || 'main');
      const account = window.GitHubService?.getUser?.() || {};
      const login = String(account.login || 'github-user');
      await service.runSerialized(['config', 'user.name', String(account.name || login)], {cwd:'/'});
      await service.runSerialized(['config', 'user.email', String(account.email || (account.id ? account.id + '+' : '') + login + '@users.noreply.github.com')], {cwd:'/'});
      const previousIgnoreNodeModules = service.adapter.ignoreNodeModules;
      service.adapter.ignoreNodeModules = service._ignoreNodeModules();
      try {
        await service.runSerialized(['add', '-A'], {cwd:'/'});
      } finally {
        service.adapter.ignoreNodeModules = previousIgnoreNodeModules;
      }
      const status = await service.status('/');
      if (status.changes.some(change => change.staged)) {
        await service.runSerialized(['commit', '-m', 'GitHub workspace baseline'], {cwd:'/'});
      }
      detected = await service.detect('/');
    }
    const branch = String(remote.branch || detected.branch || 'main');
    const remoteUrl = 'https://github.com/' + remote.owner + '/' + remote.repo + '.git';
    const repository = await service._repository('/');
    const readConfig = async path => await service.git.getConfig({fs:service.fs, dir:repository.dir, path}).catch(() => null);
    const existingUrl = await readConfig('remote.origin.url');
    const existingLastPushedLocal = await readConfig('remote.origin.lastPushedLocal');
    const existingLastPush = await readConfig('remote.origin.lastPush');
    const trackingReady = existingUrl === remoteUrl && existingLastPushedLocal !== null && existingLastPush !== null;
    await service.runSerialized(['config', 'remote.origin.url', remoteUrl], {cwd:'/'});
    await service.runSerialized(['config', 'branch.' + branch + '.remote', 'origin'], {cwd:'/'});
    await service.runSerialized(['config', 'branch.' + branch + '.merge', 'refs/heads/' + branch], {cwd:'/'});
    if (!trackingReady) {
      const remoteState = await window.GitHubService.getRemoteState(remote.owner, remote.repo, branch);
      const importedRevision = String(remote.revision || '');
      const lastPush = /^[0-9a-f]{40}$/i.test(importedRevision) ? importedRevision : String(remoteState.commitSha || '');
      const lastPushedLocal = lastPush ? (detected.head || '') : '';
      await service.runSerialized(['config', 'remote.origin.lastPushedLocal', lastPushedLocal], {cwd:'/'});
      await service.runSerialized(['config', 'remote.origin.lastPush', lastPush], {cwd:'/'});
    }

    // Imports created a synthetic baseline commit so Source Control could work
    // immediately. Replace that synthetic tip with the real GitHub commit only
    // when the imported tree is identical and no local work has been added.
    // This preserves the working tree/index while giving the project real Git ancestry.
    if (detected.isRepository && detected.branch === branch && detected.head) {
      try {
        const clean = await service.status('/');
        if (clean.clean) {
          const localCommit = await service.git.readCommit({fs:service.fs, dir:repository.dir, oid:detected.head});
          const commit = localCommit.commit;
          const isSyntheticBaseline = String(commit.message || '').trim() === 'GitHub workspace baseline' && !(commit.parent || []).length;
          if (isSyntheticBaseline && typeof window.GitHubService.getRemoteState === 'function') {
            const remoteState = await window.GitHubService.getRemoteState(remote.owner, remote.repo, branch);
            const sameTree = !!remoteState.commitSha && !remoteState.truncated && String(commit.tree || '') === String(remoteState.treeSha || '');
            if (sameTree) {
              const fetched = await service.fetch('/', 'origin', branch, 20);
              const fetchedSha = String(fetched.value?.commitSha || '');
              const remoteRef = 'refs/remotes/origin/' + branch;
              const trackedSha = await service.git.resolveRef({fs:service.fs, dir:repository.dir, ref:remoteRef});
              if (fetchedSha && fetchedSha === String(remoteState.commitSha) && trackedSha === fetchedSha) {
                const remoteCommit = await service.git.readCommit({fs:service.fs, dir:repository.dir, oid:fetchedSha});
                if (String(remoteCommit.commit.tree || '') !== String(commit.tree || '')) throw new Error('The fetched GitHub commit tree no longer matches the imported baseline.');
                await service.git.writeRef({fs:service.fs, dir:repository.dir, ref:'refs/heads/' + branch, value:fetchedSha, force:true});
                await service.git.setConfig({fs:service.fs, dir:repository.dir, path:'remote.origin.lastPushedLocal', value:fetchedSha});
                await service.git.setConfig({fs:service.fs, dir:repository.dir, path:'remote.origin.lastPush', value:fetchedSha});
                await service.adapter.flush();
                detected = await service.detect('/');
              }
            }
          }
        }
      } catch (error) {
        console.warn('Could not align the imported GitHub workspace baseline with its remote commit:', error);
      }
    }
    await fs.flush?.();
  }

  async function replaceFileSystem(fs, name, openFirst = true, options = {}) {
    saveWorkspaceLayout();
    clearTimeout(state.cacheTimer);
    state.cacheTimer = null;
    resetRunContext();
    disposeAllWorkbenchTabs();
    state.closedTabHistory = [];
    state.loading = true;
    state.fs = fs;
    if (state.fileEndpoint) state.fileEndpoint.filesystem = fs;
    state.saveProjectPermission = 'denied';
    state.projectId = options.projectId || null;
    state.browserSessions = {};
    state.projectOwner = options.projectOwner !== false;
    state.gitEnabled = options.gitEnabled !== false;
    state.gitRemote = state.gitEnabled ? (options.gitRemote || null) : null;
    state.gitSubmodules = Array.isArray(options.gitSubmodules) ? options.gitSubmodules : [];
    state.deploymentSettings = {thirdParty:false, externalUrl:'', branch:String(state.gitRemote?.branch || '').trim(), commit:'latest', path:'/'};
    state.projectTemplate = !!options.isTemplate;
    state.projectName = name || 'Workspace';
    state.projectKey = state.projectName;
    state.dirty = false;
    state.lastSavedAt = 0;
    state.lastCachedAt = 0;
    loadEditorConfig();
    state.runConfig = new EditorRunConfig(state);
    loadProjectMetadata();
    // URL/project metadata can describe the original GitHub source, but the
    // source selected for this import is authoritative for the opened workspace.
    if (options.projectId) state.projectId = String(options.projectId);
    if (options.gitRemote?.provider === 'github') state.gitRemote = {...(state.gitRemote || {}), ...options.gitRemote};
    if (options.gitEnabled === false) state.gitRemote = null;
    state.projectOwner = options.projectOwner !== false;
    state.gitEnabled = options.gitEnabled !== false;
    if (state.gitRemote?.provider === 'github' && !fs.isPersistentDirectory && !(state.gitSubmodules || []).some(module => !module.removed)) {
      try {
        await initializeGitHubWorkspaceRepository(fs, state.gitRemote);
      } catch (error) {
        console.warn('Could not initialize the local Git view for this GitHub workspace:', error);
      }
    }
    getBuiltin('environment')?.load();
    state.fileManager.setHideNodeModules?.(state.behavior.hideNodeModules, false);
    state.fileManager.setFileSystem(fs);
    state.fileManager.setDimHiddenFolders?.(state.behavior.dimHiddenFolders);
    state.fileManager.refresh();
    state.runConfig.detect();
    state.sidebarController?.syncSourceControlActivity?.();
    // Warm Source Control while the remote workspace finishes loading so opening
    // the sidebar does not have to wait for the repository/branch requests.
    if (state.gitRemote?.provider === 'github') void state.sidebarController?.sourceControl?.preload?.();
    saveProjectMetadata();
    if (!options.isTemplate) {
      const recent = recentProjects().find(x => x.id === state.projectId);
      state.lastSavedAt = Number(options.lastSavedAt || recent?.lastSavedAt || 0);
    }
    state.workbench.reset();
    if (options.initialLayout?.workbench?.root && restoreWorkspaceLayout(options.initialLayout)) {
      // Import callers may provide a one-time initial arrangement with the ZIP handoff.
    } else if (options.isTemplate || options.forceDefaultLayout) {
      applyProjectLayout(true);
    } else if (!openFirst) {
      applyProjectLayout(false);
    } else if (!restoreWorkspaceLayout(loadWorkspaceLayout())) {
      const first = fs.findFileSync?.(p => isText(p) && !p.endsWith('.piskel')) || fs.findFileSync?.(() => true) || fs.listFilesSync()[0];
      const type = state.runConfig.config.serverType === 'node' ? 'node' : 'static';
      if (type === 'static' && fs.existsSync('index.html')) {
        setupDefaultStaticLayout();
      } else if (type === 'node' && fs.existsSync('server.js')) {
        setupDefaultNodeLayout();
      } else if (first) {
        openFile(first);
      }
    }
    if (options.fromCache) state.dirty = !!options.cachedDirty;
    if (state.runConfig?.config?.serverType === 'node') {
      try {
        // Open the terminal while the project-load popup is still active, then
        // initialize the persistent runtime used by Run and manual npm commands.
        getBuiltin('terminal')?.getOrOpenTerminal();
        await setupRuntime(state.browserNetwork);
      } catch (e) {
        // Keep the editor usable if npm is temporarily unavailable while loading.
        // Run can retry setup after the underlying problem is corrected.
        state.nodeDependenciesError = e;
        for (const terminal of state.terminalTabs.values()) terminal.console?.error('Failed to pre-install Node dependencies:', e?.message || e);
        console.error('Failed to pre-install Node dependencies:', e);
      }
    }
    state.loading = false;
    rememberRecentProject({
      lastOpenedAt: Date.now(),
      lastSavedAt: state.lastSavedAt || 0,
      unsaved: !!state.dirty
    });
    void saveProjectCache(true);
    await refreshSaveProjectState();
    updateStatus();
    scheduleWorkspaceLayoutSave();
  }
  function closeImportModal() {
    document.getElementById('importModal')?.remove();
  }
  function stripZipProjectName(name) {
    return String(name || '').replace(/\.zip$/i, '');
  }
  function isZipSource(source) {
    if (!source) return false;
    if (source instanceof File || source instanceof Blob) return /\.zip$/i.test(source.name || '');
    if (Array.isArray(source)) return source.length === 1 && /\.zip$/i.test(source[0]?.name || '');
    return source.kind === 'file' && /\.zip$/i.test(source.name || '');
  }
  async function importFileSystemSource(source, name) {
    const zipSource = isZipSource(source);
    if (zipSource) {
      // The source picker should disappear before the actual archive-loading progress UI appears.
      closeImportModal();
      showRemoteLoadProgress('Opening local project');
    }
    try {
      let filesystemSource = source;

      if (zipSource) {
        let zipFile = null;
        if (source instanceof File || source instanceof Blob) {
          zipFile = source;
        } else if (Array.isArray(source) && source.length === 1 && source[0] instanceof File) {
          zipFile = source[0];
        } else if (source instanceof FileSystemFileHandle) {
          zipFile = await source.getFile();
        }
        if (zipFile) {
          updateRemoteLoadProgress('Inspecting project archive…', 8, formatProgressBytes(zipFile.size || 0) + ' received');
          filesystemSource = await flattenProjectZip(zipFile);
        }
      }

      if (zipSource) updateRemoteLoadProgress('Building workspace…', 90, 'Creating virtual file system');
      const directoryHandleSource = (typeof FileSystemDirectoryHandle !== 'undefined' && filesystemSource instanceof FileSystemDirectoryHandle) ||
        filesystemSource?.__wkRemoteFileSystemHandleKind === 'directory';
      if (directoryHandleSource) {
        let permission = await filesystemSource.queryPermission?.({mode:'readwrite'});
        if (permission !== 'granted' && typeof filesystemSource.requestPermission === 'function') permission = await filesystemSource.requestPermission({mode:'readwrite'});
        if (permission && permission !== 'granted') throw new Error('The Editor needs read/write permission to keep this folder synchronized with your computer. Reopen the folder and allow access.');
      }
      const fs = await FileSystem.create(filesystemSource, {
        sync: directoryHandleSource
      });
      const projectName = zipSource ? stripZipProjectName(name) : (name || 'Workspace');
      if (zipSource) updateRemoteLoadProgress('Starting workspace…', 97, projectName || 'Workspace');
      await replaceFileSystem(fs, projectName || 'Workspace', true);
      closeImportModal();
      if (directoryHandleSource) {
        await storeLocalFolderHandle(state.projectId, filesystemSource);
        void updateLocalGitConnection(fs, state.projectId);
      }
      if (zipSource && remoteLoadProgress) {
        updateRemoteLoadProgress('Local project ready', 100, 'Workspace loaded');
        const modal = remoteLoadProgress.modal;
        remoteLoadProgress = null;
        setTimeout(() => modal.remove(), 180);
      }
    } catch (e) {
      if (zipSource) failRemoteLoadProgress(e);
      logError(e);
    }
  }
  function remoteProjectName(url, fallback = 'Remote Project') {
    try {
      const u = new URL(url);
      const parts = u.pathname.split('/').filter(Boolean);
      let name;
      if (/^(www\.)?github\.com$/i.test(u.hostname) && parts.length >= 2) name = parts[1];
      else name = parts[parts.length - 1];
      name = String(name || fallback).replace(/\.git$/i, '').replace(/\.zip$/i, '');
      return decodeURIComponent(name) || fallback;
    } catch (_) {
      return fallback;
    }
  }
  function githubArchiveCandidates(input) {
    let u;
    try { u = new URL(input); } catch (_) { return []; }
    if (!/^https?:$/i.test(u.protocol) || !/^(www\.)?github\.com$/i.test(u.hostname)) return [];
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return [];
    const owner = parts[0];
    let repo = parts[1].replace(/\.git$/i, '');
    if (!owner || !repo) return [];
    let branch = '';
    if (parts[2] === 'tree' && parts[3]) branch = parts.slice(3).join('/');
    const encodedOwner = encodeURIComponent(owner);
    const encodedRepo = encodeURIComponent(repo);
    const out = [];
    if (branch) out.push(`https://codeload.github.com/${encodedOwner}/${encodedRepo}/zip/refs/heads/${branch}`);
    out.push(`https://codeload.github.com/${encodedOwner}/${encodedRepo}/zip/refs/heads/main`);
    out.push(`https://codeload.github.com/${encodedOwner}/${encodedRepo}/zip/refs/heads/master`);
    return [...new Set(out)];
  }
  function githubRepositoryFromUrl(input) {
    let u;
    try { u = new URL(input); } catch (_) { return null; }
    if (!/^https?:$/i.test(u.protocol) || !/^(www\.)?github\.com$/i.test(u.hostname)) return null;
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, '');
    let branch = '';
    if (parts[2] === 'tree' && parts[3]) branch = parts.slice(3).join('/');
    if (!owner || !repo) return null;
    return {owner, repo, branch};
  }
  function remoteProjectCandidates(input) {
    const raw = String(input || '').trim();
    if (!raw) return [];
    let url;
    try {
      url = new URL(raw, document.baseURI);
    } catch (_) {
      return [];
    }
    if (!/^https?:$/i.test(url.protocol)) return [];
    const github = githubArchiveCandidates(raw);
    if (github.length) return github;
    return [url.href];
  }
  let remoteLoadProgress = null;
  function formatProgressBytes(value) {
    const n = Number(value) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
    return `${(n / (1024 * 1024)).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  }
  function showRemoteLoadProgress(title = 'Opening remote project') {
    document.getElementById('remoteLoadProgressModal')?.remove();
    const modal = document.createElement('div');
    modal.id = 'remoteLoadProgressModal';
    modal.className = 'editor-modal remote-load-progress-modal show';
    modal.innerHTML = `<div class="editor-modal-content remote-load-progress-content">
      <div class="remote-load-progress-title">${escapeHTML(title)}</div>
      <div class="remote-load-progress-stage" data-progress-stage>Starting…</div>
      <div class="remote-load-progress-track"><div class="remote-load-progress-bar indeterminate" data-progress-bar></div></div>
      <div class="remote-load-progress-meta"><span data-progress-detail>Preparing…</span><span data-progress-percent></span></div>
    </div>`;
    document.body.appendChild(modal);
    remoteLoadProgress = {
      modal,
      stage: modal.querySelector('[data-progress-stage]'),
      bar: modal.querySelector('[data-progress-bar]'),
      detail: modal.querySelector('[data-progress-detail]'),
      percent: modal.querySelector('[data-progress-percent]')
    };
    return remoteLoadProgress;
  }
  function updateRemoteLoadProgress(stage, percent = null, detail = '') {
    const p = remoteLoadProgress || showRemoteLoadProgress();
    p.stage.textContent = stage || '';
    p.detail.textContent = detail || '';
    if (percent == null || !Number.isFinite(Number(percent))) {
      p.bar.classList.add('indeterminate');
      p.percent.textContent = '';
      return;
    }
    const value = Math.max(0, Math.min(100, Number(percent)));
    p.bar.classList.remove('indeterminate');
    p.bar.style.width = `${value}%`;
    p.percent.textContent = `${Math.round(value)}%`;
  }
  function finishRemoteLoadProgress() {
    if (!remoteLoadProgress) return;
    updateRemoteLoadProgress('Remote project ready', 100, 'Workspace loaded');
    const modal = remoteLoadProgress.modal;
    const state = remoteLoadProgress;
    remoteLoadProgress = null;
    setTimeout(() => {
      if (state.modal === modal) modal.remove();
      else modal.remove();
    }, 180);
  }
  function failRemoteLoadProgress(error) {
    if (!remoteLoadProgress) return;
    const p = remoteLoadProgress;
    p.stage.textContent = 'Unable to open remote project';
    p.detail.textContent = error?.message || String(error || 'Unknown error');
    p.bar.classList.remove('indeterminate');
    p.bar.style.width = '100%';
    p.bar.style.background = '#a94b4b';
    p.percent.textContent = '';
    const err = document.createElement('div');
    err.className = 'remote-load-progress-error';
    err.textContent = error?.message || String(error || 'Unknown error');
    p.modal.querySelector('.remote-load-progress-content').appendChild(err);
    const modal = p.modal;
    remoteLoadProgress = null;
    setTimeout(() => modal.remove(), 900);
  }
  async function responseToBlobWithEditorProgress(response, startPercent, endPercent, label) {
    const total = Number(response?.headers?.get?.('content-length')) || 0;
    if (!response?.body?.getReader) {
      updateRemoteLoadProgress(label, total ? startPercent : null, total ? `0 B / ${formatProgressBytes(total)}` : 'Receiving archive…');
      const blob = await response.blob();
      updateRemoteLoadProgress(label, endPercent, total ? `${formatProgressBytes(blob.size)} downloaded` : 'Archive downloaded');
      return blob;
    }
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    updateRemoteLoadProgress(label, total ? startPercent : null, total ? `0 B / ${formatProgressBytes(total)}` : 'Receiving archive…');
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength || value.length || 0;
      }
      const ratio = total ? received / total : 0;
      const percent = total ? startPercent + (endPercent - startPercent) * ratio : null;
      updateRemoteLoadProgress(label, percent, total ? `${formatProgressBytes(received)} / ${formatProgressBytes(total)}` : `${formatProgressBytes(received)} downloaded`);
    }
    const contentType = response.headers?.get?.('content-type') || 'application/zip';
    const blob = new Blob(chunks, {type: contentType});
    updateRemoteLoadProgress(label, endPercent, total ? `${formatProgressBytes(received)} / ${formatProgressBytes(total)}` : `${formatProgressBytes(received)} downloaded`);
    return blob;
  }

  async function flattenProjectZip(file) {
    if (typeof JSZip === 'undefined') return file;
    updateRemoteLoadProgress('Inspecting project archive…', 60, formatProgressBytes(file?.size || 0) + ' received');
    const zip = await JSZip.loadAsync(file, {
      onUpdate(meta) {
        const pct = 60 + ((Number(meta?.percent) || 0) / 100) * 8;
        const currentFile = meta?.currentFile ? ' — ' + meta.currentFile : '';
        updateRemoteLoadProgress('Reading project archive…', pct, Math.round(Number(meta?.percent) || 0) + '%' + currentFile);
      }
    });
    updateRemoteLoadProgress('Indexing project archive…', 68, Object.keys(zip.files || {}).length + ' archive entries');
    const topLevels = new Set();
    let hasRootFile = false;
    let entryCount = 0;
    let scanned = 0;
    const entries = zip.files || {};
    for (const relativePath in entries) {
      if (!Object.prototype.hasOwnProperty.call(entries, relativePath)) continue;
      const entry = entries[relativePath];
      const path = String(relativePath || '').replace(/^\/+|\/+$/g, '');
      if (!path) continue;
      const parts = path.split('/');
      if (parts.length === 1) {
        if (!entry.dir) hasRootFile = true;
      } else {
        topLevels.add(parts[0]);
        entryCount++;
      }
      if (++scanned % 1024 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
    // Keep compressed entries intact and strip a wrapper folder logically in ZipProvider.
    if (!hasRootFile && topLevels.size === 1 && entryCount) zip.__editorRootPrefix = [...topLevels][0];
    updateRemoteLoadProgress('Project archive ready…', 88, formatProgressBytes(file?.size || 0));
    return zip.__editorRootPrefix ? zip : file;
  }
  async function downloadGithubSubmoduleArchive(owner, repo, ref) {
    const github = window.GitHubService;
    if (github?.isSignedIn?.()) {
      try { return await github.downloadArchive(owner, repo, ref); }
      catch (error) { if (error?.status !== 401 && error?.status !== 404) throw error; }
    }
    if (!state.browserNetwork?.request) throw new Error('Network is not initialized.');
    const codeload = `https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zip/${encodeURIComponent(ref).replace(/%2F/g, '/')}`;
    const response = await state.browserNetwork.request(codeload, location.origin, {}, 'project-import');
    if (!response?.ok) throw new Error(`Could not download submodule ${owner}/${repo}@${String(ref).slice(0, 7)} (${response?.status || 'no response'}). Check that the repository and pinned commit are accessible.`);
    return responseToBlobWithEditorProgress(response, 88, 92, 'Downloading submodule…');
  }

  function clearGithubSubmodulePath(fs, targetPath) {
    const prefix = String(targetPath || '').replace(/^\/+|\/+$/g, '');
    if (!prefix) throw new Error('A submodule cannot be extracted at the workspace root.');
    for (const path of (fs.listFilesSync?.() || []).map(path => String(path).replace(/^\/+/, '')).filter(path => path === prefix || path.startsWith(prefix + '/'))) {
      fs.deleteFileSync(path);
    }
    const directories = (fs.listDirectoriesSync?.() || []).map(path => String(path).replace(/^\/+|\/+$/g, '')).filter(path => path === prefix || path.startsWith(prefix + '/'));
    for (const dir of directories.sort((a,b) => b.split('/').length - a.split('/').length)) {
      try { fs.deleteDirectorySync?.(dir); } catch (_) {}
    }
  }

  async function extractGithubSubmoduleArchive(fs, archive, targetPath) {
    if (typeof JSZip === 'undefined') throw new Error('JSZip is unavailable, so Git submodules cannot be extracted.');
    const zip = await JSZip.loadAsync(archive, {
      onUpdate(meta) {
        updateRemoteLoadProgress('Extracting submodule…', null, `${Math.round(Number(meta?.percent) || 0)}%`);
      }
    });
    const entries = [];
    const topLevels = new Set();
    let hasRootFile = false;
    zip.forEach((relativePath, entry) => {
      const path = String(relativePath || '').replace(/^\/+|\/+$/g, '');
      if (!path) return;
      const parts = path.split('/');
      if (parts.length === 1) {
        if (!entry.dir) hasRootFile = true;
        return;
      }
      topLevels.add(parts[0]);
      entries.push({path, entry});
    });
    const wrapper = !hasRootFile && topLevels.size === 1 && entries.length ? [...topLevels][0] : '';
    const files = entries.filter(item => !item.entry.dir).map(item => ({
      path:wrapper && item.path.startsWith(wrapper + '/') ? item.path.slice(wrapper.length + 1) : item.path,
      entry:item.entry
    })).filter(item => {
      const parts = item.path.split('/');
      return item.path && !parts.some(part => !part || part === '.' || part === '..') && parts[0] !== '.git' && !item.path.startsWith('.git/');
    });
    try { fs.mkdirSync(targetPath); } catch (error) { if (!fs.existsSync?.(targetPath)) throw error; }
    const directories = new Set();
    for (const item of files) {
      const parts = item.path.split('/');
      for (let i = 1; i < parts.length; i++) directories.add(parts.slice(0, i).join('/'));
    }
    for (const dir of [...directories].sort((a,b) => a.split('/').length - b.split('/').length)) {
      const full = [targetPath, dir].filter(Boolean).join('/');
      try { fs.mkdirSync(full); } catch (error) { if (!fs.existsSync?.(full)) throw error; }
    }
    let cursor = 0;
    const workers = Array.from({length:Math.min(6, files.length)}, async () => {
      while (cursor < files.length) {
        const item = files[cursor++];
        const full = [targetPath, item.path].filter(Boolean).join('/');
        fs.writeFileSync(full, await item.entry.async('uint8array'));
      }
    });
    await Promise.all(workers);
    return files.length;
  }

  async function loadGithubSubmodules(fs, owner, repo, commitSha, rootBranch = 'main', options = {}) {
    const github = window.GitHubService;
    if (!github?.listSubmodules || !commitSha) return [];
    const modules = [];
    const visited = new Set();
    async function load(parentOwner, parentRepo, parentSha, prefix = '', depth = 0, parentBranch = 'main') {
      if (depth >= 8) throw new Error('Git submodule nesting exceeds the supported depth of 8.');
      const identity = `${parentOwner}/${parentRepo}@${parentSha}`;
      if (visited.has(identity)) throw new Error(`Circular Git submodule reference detected at ${identity}.`);
      visited.add(identity);
      const children = await github.listSubmodules(parentOwner, parentRepo, parentSha);
      for (const child of children) {
        const relativePath = String(child.path || '').replace(/^\/+|\/+$/g, '');
        const parts = relativePath.split('/');
        if (!relativePath || parts.some(part => !part || part === '.' || part === '..')) throw new Error(`Submodule ${child.name || child.path} has an unsafe repository path.`);
        const fullPath = [prefix, relativePath].filter(Boolean).join('/');
        const module = {...child, path:fullPath, parentPath:prefix, pendingCommitSha:null};
        const info = await github.getRepository(child.owner, child.repo);
        module.branch = child.branch === '.' ? parentBranch : child.branch || String(info?.default_branch || 'main');
        if (!module.branch) module.branch = 'main';
        modules.push(module);
        if (remoteLoadProgress) updateRemoteLoadProgress('Loading Git submodules…', null, `${module.owner}/${module.repo} · ${fullPath}`);
        clearGithubSubmodulePath(fs, fullPath);
        const archive = await downloadGithubSubmoduleArchive(module.owner, module.repo, module.commitSha);
        if (!archive?.size) throw new Error(`GitHub returned an empty archive for submodule ${fullPath}.`);
        await extractGithubSubmoduleArchive(fs, archive, fullPath);
        await load(module.owner, module.repo, module.commitSha, fullPath, depth + 1, module.branch);
      }
      visited.delete(identity);
    }
    await load(owner, repo, commitSha, String(options.prefix || ''), Number(options.depth) || 0, String(rootBranch || 'main'));
    return modules;
  }


  function splitGithubGitmodules(text) {
    const preamble = [];
    const sections = [];
    let current = null;
    for (const line of String(text || '').split(/\r?\n/)) {
      const header = line.match(/^\s*\[submodule\s+"([^"]+)"\]\s*$/i);
      if (header) {
        current = {name:header[1], lines:[line]};
        sections.push(current);
      } else if (current) current.lines.push(line);
      else preamble.push(line);
    }
    return {preamble, sections};
  }

  function githubGitmoduleValue(section, key) {
    for (const line of section?.lines || []) {
      const match = line.match(/^\s*([A-Za-z0-9.-]+)\s*=\s*(.*)$/);
      if (match && match[1].toLowerCase() === key.toLowerCase()) {
        let value = match[2].trim();
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
        return value;
      }
    }
    return '';
  }

  function setGithubGitmoduleValue(section, key, value) {
    const index = section.lines.findIndex(line => {
      const match = line.match(/^\s*([A-Za-z0-9.-]+)\s*=/);
      return match && match[1].toLowerCase() === key.toLowerCase();
    });
    if (value == null || value === '') {
      if (index >= 0) section.lines.splice(index, 1);
      return;
    }
    const encoded = JSON.stringify(String(value));
    if (index >= 0) section.lines[index] = '\t' + key + ' = ' + encoded;
    else section.lines.push('\t' + key + ' = ' + encoded);
  }

  function updateGithubGitmodules(fs, parentPath, options = {}) {
    const configPath = parentPath ? String(parentPath).replace(/\/+$/, '') + '/.gitmodules' : '.gitmodules';
    const raw = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : '';
    const parsed = splitGithubGitmodules(raw);
    const pathOf = section => githubGitmoduleValue(section, 'path');
    if (options.removePath) {
      parsed.sections.splice(0, parsed.sections.length, ...parsed.sections.filter(section => pathOf(section) !== options.removePath));
    } else {
      let section = parsed.sections.find(item => pathOf(item) === String(options.oldPath || options.path || ''));
      if (!section && options.oldPath) section = parsed.sections.find(item => pathOf(item) === options.oldPath);
      if (!section) {
        const name = String(options.name || options.path || 'submodule').replace(/"/g, '');
        section = {name, lines:['[submodule "' + name + '"]']};
        parsed.sections.push(section);
      }
      if (options.path != null) setGithubGitmoduleValue(section, 'path', options.path);
      if (options.url != null) setGithubGitmoduleValue(section, 'url', options.url);
      if (Object.prototype.hasOwnProperty.call(options, 'branch')) setGithubGitmoduleValue(section, 'branch', options.branch);
    }
    const output = [...parsed.preamble, ...parsed.sections.flatMap(section => section.lines)].join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!parsed.sections.length && !output) {
      if (fs.existsSync(configPath)) fs.deleteFileSync(configPath);
      return configPath;
    }
    fs.writeFileSync(configPath, output ? output + '\n' : '');
    return configPath;
  }

  function normalizeGithubSubmodulePath(value) {
    const path = String(value || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const parts = path.split('/');
    if (!path || parts.some(part => !part || part === '.' || part === '..' || part.includes('"')) || path === '.git' || path.startsWith('.git/')) throw new Error('Enter a safe relative submodule path.');
    return path;
  }

  function ensureGithubSubmoduleDirectory(fs, path) {
    let current = '';
    for (const part of String(path || '').split('/').filter(Boolean)) {
      current = current ? current + '/' + part : part;
      if (fs.isDirectorySync?.(current)) continue;
      if (fs.existsSync?.(current)) throw new Error('A file already exists at ' + current + '.');
      fs.mkdirSync(current);
    }
  }

  function assertGithubSubmodulePathAvailable(fs, path, modules, ignorePath = '', parentPath = '') {
    const clean = String(path || '');
    const overlaps = other => other && other !== ignorePath && (other === clean || other.startsWith(clean + '/') || (clean.startsWith(other + '/') && !(parentPath && (other === parentPath || parentPath.startsWith(other + '/')))));
    if ((modules || []).some(module => !module.removed && overlaps(String(module.path || '')))) throw new Error('Submodule path ' + clean + ' overlaps an existing submodule.');
    for (const file of fs.listFilesSync?.() || []) {
      const candidate = String(file).replace(/^\/+/, '');
      if (candidate === clean || candidate.startsWith(clean + '/') || clean.startsWith(candidate + '/')) {
        if (!ignorePath || !(candidate === ignorePath || candidate.startsWith(ignorePath + '/'))) throw new Error('Submodule path ' + clean + ' conflicts with workspace file ' + candidate + '.');
      }
    }
    for (const dir of fs.listDirectoriesSync?.() || []) {
      const candidate = String(dir).replace(/^\/+|\/+$/g, '');
      if (candidate.startsWith(clean + '/')) throw new Error('Submodule path ' + clean + ' already contains another directory.');
      if (candidate === clean && candidate !== ignorePath) throw new Error('Submodule directory ' + clean + ' already exists.');
    }
  }

  function activeGithubSubmodule(path) {
    return (state.gitSubmodules || []).find(module => !module.removed && String(module.path || '') === String(path || '')) || null;
  }

  async function addWorkspaceGitSubmodule({parentPath = '', path, url, branch = ''}) {
    const github = window.GitHubService;
    if (state.gitRemote?.provider !== 'github') throw new Error('Connect this workspace to a GitHub repository before adding submodules.');
    parentPath = String(parentPath || '').replace(/^\/+|\/+$/g, '');
    const parent = parentPath ? activeGithubSubmodule(parentPath) : null;
    if (parentPath && !parent) throw new Error('Parent submodule ' + parentPath + ' is not loaded.');
    const parentOwner = parent?.owner || state.gitRemote.owner;
    const parentRepo = parent?.repo || state.gitRemote.repo;
    const parentBranch = parent?.branch || state.gitRemote.branch || 'main';
    const relativePath = normalizeGithubSubmodulePath(path);
    const fullPath = [parentPath, relativePath].filter(Boolean).join('/');
    assertGithubSubmodulePathAvailable(state.fs, fullPath, state.gitSubmodules || [], '', parentPath);
    const remote = github.resolveGitHubRepositoryUrl(url, parentOwner, parentRepo);
    const info = await github.getRepository(remote.owner, remote.repo);
    const configuredBranch = String(branch || '').trim() === '.' ? '.' : String(branch || info?.default_branch || 'main').trim();
    const targetBranch = configuredBranch === '.' ? parentBranch : configuredBranch;
    const remoteState = await github.getRemoteState(remote.owner, remote.repo, targetBranch);
    if (!remoteState.commitSha) throw new Error('Repository ' + remote.owner + '/' + remote.repo + ' has no commit on branch ' + targetBranch + '.');
    const archive = await downloadGithubSubmoduleArchive(remote.owner, remote.repo, remoteState.commitSha);
    if (!archive?.size) throw new Error('GitHub returned an empty archive for ' + remote.owner + '/' + remote.repo + '.');
    clearGithubSubmodulePath(state.fs, fullPath);
    try {
      await extractGithubSubmoduleArchive(state.fs, archive, fullPath);
      const descendants = await loadGithubSubmodules(state.fs, remote.owner, remote.repo, remoteState.commitSha, targetBranch, {prefix:fullPath, depth:parentPath ? 2 : 1});
      const module = {
        name:relativePath,
        path:fullPath,
        parentPath,
        url:String(url).trim(),
        owner:remote.owner,
        repo:remote.repo,
        branch:targetBranch,
        configuredBranch,
        commitSha:remoteState.commitSha,
        mode:'160000',
        added:true,
        pendingCommitSha:null
      };
      const configPath = updateGithubGitmodules(state.fs, parentPath, {name:module.name,path:relativePath,url:module.url,branch:configuredBranch});
      state.gitSubmodules = [...(state.gitSubmodules || []), module, ...descendants];
      state.markDirty?.(configPath);
      state.saveGitSubmodules?.();
      state.fileManager?.refresh?.();
      return module;
    } catch (error) {
      clearGithubSubmodulePath(state.fs, fullPath);
      throw error;
    }
  }

  function removeWorkspaceGitSubmodule(path) {
    const module = activeGithubSubmodule(path);
    if (!module) throw new Error('Select a loaded submodule to remove.');
    const descendants = (state.gitSubmodules || []).filter(item => item.path === module.path || String(item.path || '').startsWith(module.path + '/'));
    const relativePath = String(module.path).slice(module.parentPath ? module.parentPath.length + 1 : 0);
    const configPath = updateGithubGitmodules(state.fs, module.parentPath || '', {removePath:relativePath});
    clearGithubSubmodulePath(state.fs, module.path);
    const removedPaths = new Set(descendants.map(item => item.path));
    state.gitSubmodules = (state.gitSubmodules || []).map(item => removedPaths.has(item.path) ? {...item, removed:true} : item);
    state.markDirty?.(configPath);
    state.saveGitSubmodules?.();
    state.fileManager?.refresh?.();
    return true;
  }

  function renameWorkspaceGitSubmodule(path, nextPath) {
    const module = activeGithubSubmodule(path);
    if (!module) throw new Error('Select a loaded submodule to rename.');
    const relativePath = normalizeGithubSubmodulePath(nextPath);
    const parentPath = String(module.parentPath || '');
    const oldFullPath = module.path;
    const newFullPath = [parentPath, relativePath].filter(Boolean).join('/');
    if (newFullPath === oldFullPath) return module;
    if (newFullPath.startsWith(oldFullPath + '/') || oldFullPath.startsWith(newFullPath + '/')) throw new Error('A submodule cannot be renamed inside or above its own directory.');
    assertGithubSubmodulePathAvailable(state.fs, newFullPath, state.gitSubmodules || [], oldFullPath, parentPath);
    const files = (state.fs.listFilesSync?.() || []).map(file => String(file).replace(/^\/+/, '')).filter(file => file === oldFullPath || file.startsWith(oldFullPath + '/'));
    const copies = files.map(file => ({path:newFullPath + file.slice(oldFullPath.length), data:state.fs.readFileSync(file, 'binary')}));
    for (const item of copies) {
      const split = item.path.split('/');
      ensureGithubSubmoduleDirectory(state.fs, split.slice(0, -1).join('/'));
      state.fs.writeFileSync(item.path, item.data);
    }
    const oldRelativePath = oldFullPath.slice(parentPath ? parentPath.length + 1 : 0);
    const configPath = updateGithubGitmodules(state.fs, parentPath, {oldPath:oldRelativePath,path:relativePath,url:module.url,branch:module.configuredBranch});
    clearGithubSubmodulePath(state.fs, oldFullPath);
    state.gitSubmodules = (state.gitSubmodules || []).map(item => {
      const updated = {...item};
      if (item.path === oldFullPath) {
        updated.path = newFullPath;
        updated.previousPath = oldFullPath;
      } else if (String(item.path || '').startsWith(oldFullPath + '/')) updated.path = newFullPath + String(item.path).slice(oldFullPath.length);
      if (item.parentPath === oldFullPath) updated.parentPath = newFullPath;
      else if (String(item.parentPath || '').startsWith(oldFullPath + '/')) updated.parentPath = newFullPath + String(item.parentPath).slice(oldFullPath.length);
      return updated;
    });
    state.markDirty?.(configPath);
    state.saveGitSubmodules?.();
    state.fileManager?.refresh?.();
    return activeGithubSubmodule(newFullPath);
  }

  async function updateWorkspaceGitSubmodule({path, url, branch}) {
    const github = window.GitHubService;
    const module = activeGithubSubmodule(path);
    if (!module) throw new Error('Select a loaded submodule to update.');
    const nextUrl = String(url || module.url).trim();
    const remote = github.resolveGitHubRepositoryUrl(nextUrl, module.owner, module.repo);
    const info = await github.getRepository(remote.owner, remote.repo);
    const sameRepository = remote.owner.toLowerCase() === String(module.owner).toLowerCase() && remote.repo.toLowerCase() === String(module.repo).toLowerCase();
    let requestedBranch = String(branch == null ? '' : branch).trim();
    if (!requestedBranch) requestedBranch = sameRepository ? String(module.configuredBranch || module.branch || info?.default_branch || 'main') : String(info?.default_branch || 'main');
    const configuredBranch = requestedBranch === '.' ? '.' : requestedBranch;
    const parent = module.parentPath ? activeGithubSubmodule(module.parentPath) : null;
    const targetBranch = configuredBranch === '.' ? (parent?.branch || state.gitRemote?.branch || 'main') : configuredBranch;
    const remoteState = await github.getRemoteState(remote.owner, remote.repo, targetBranch);
    if (!remoteState.commitSha) throw new Error('Repository ' + remote.owner + '/' + remote.repo + ' has no commit on branch ' + targetBranch + '.');
    const archive = await downloadGithubSubmoduleArchive(remote.owner, remote.repo, remoteState.commitSha);
    if (!archive?.size) throw new Error('GitHub returned an empty archive for ' + remote.owner + '/' + remote.repo + '.');
    const descendants = (state.gitSubmodules || []).filter(item => String(item.path || '').startsWith(module.path + '/'));
    clearGithubSubmodulePath(state.fs, module.path);
    try {
      await extractGithubSubmoduleArchive(state.fs, archive, module.path);
      const newDescendants = await loadGithubSubmodules(state.fs, remote.owner, remote.repo, remoteState.commitSha, targetBranch, {prefix:module.path, depth:module.parentPath ? 2 : 1});
      const oldRelativePath = String(module.path).slice(module.parentPath ? module.parentPath.length + 1 : 0);
      const configPath = updateGithubGitmodules(state.fs, module.parentPath || '', {oldPath:oldRelativePath,path:oldRelativePath,url:nextUrl,branch:configuredBranch});
      state.gitSubmodules = (state.gitSubmodules || []).filter(item => !descendants.includes(item)).map(item => item.path === module.path ? {
        ...item,
        url:nextUrl,
        owner:remote.owner,
        repo:remote.repo,
        branch:targetBranch,
        configuredBranch,
        commitSha:remoteState.commitSha,
        pendingCommitSha:null,
        added:true
      } : item);
      state.gitSubmodules.push(...newDescendants);
      state.markDirty?.(configPath);
      state.saveGitSubmodules?.();
      state.fileManager?.refresh?.();
      return activeGithubSubmodule(module.path);
    } catch (error) {
      clearGithubSubmodulePath(state.fs, module.path);
      throw error;
    }
  }

  async function fetchRemoteProject(url) {
    if (!state.browserNetwork?.request) throw new Error('Network is not initialized.');
    showRemoteLoadProgress();
    updateRemoteLoadProgress('Preparing remote project…', 2, url);
    const github = githubRepositoryFromUrl(url);
    if (github) {
      try {
        const info = await window.GitHubService.getRepository(github.owner, github.repo);
        const branch = github.branch || info.default_branch || 'main';
        const remoteState = await window.GitHubService.getRemoteState(github.owner, github.repo, branch);
        const ref = remoteState.commitSha || branch;
        updateRemoteLoadProgress('Downloading project archive…', 5, 'GitHub');
        let blob;
        if (window.GitHubService.isSignedIn?.()) {
          try {
            blob = await window.GitHubService.downloadArchive(github.owner, github.repo, ref, {
              onProgress(received, total) {
                const pct = total ? 5 + (received / total) * 50 : null;
                updateRemoteLoadProgress('Downloading project archive…', pct, total ? `${formatProgressBytes(received)} / ${formatProgressBytes(total)}` : `${formatProgressBytes(received)} downloaded`);
              }
            });
          } catch (error) { if (error?.status !== 401 && error?.status !== 404) throw error; }
        }
        if (!blob) {
          const codeload = `https://codeload.github.com/${encodeURIComponent(github.owner)}/${encodeURIComponent(github.repo)}/zip/${encodeURIComponent(ref).replace(/%2F/g, '/')}`;
          const response = await state.browserNetwork.request(codeload, location.origin, {}, 'project-import');
          if (!response?.ok) throw new Error(`GitHub archive download failed (${response?.status || 'no response'}).`);
          blob = await responseToBlobWithEditorProgress(response, 5, 55, 'Downloading project archive…');
        }
        if (!blob?.size) throw new Error('GitHub returned an empty project archive.');
        const name = info.name || github.repo;
        let file = new File([blob], name + '.zip', {type:'application/zip'});
        file = await flattenProjectZip(file);
        return {file, name, source:`github:${github.owner}/${github.repo}@${ref}`, gitRemote:{provider:'github',owner:github.owner,repo:github.repo,branch,revision:ref}, gitCommitSha:remoteState.commitSha || ref, projectId:`github:${github.owner}/${github.repo}@${branch}`};
      } catch (e) {
        if (e?.status !== 404 && e?.status !== 401) throw e;
      }
    }
    const candidates = remoteProjectCandidates(url);
    if (!candidates.length) throw new Error('Enter a GitHub repository URL or an HTTP(S) URL to a ZIP file.');
    let lastStatus = '';
    for (const candidate of candidates) {
      try {
        const response = await state.browserNetwork.request(candidate, location.origin, {}, 'project-import');
        if (!response) continue;
        if (!response.ok) {
          lastStatus = `${response.status} ${response.statusText || ''}`.trim();
          continue;
        }
        const blob = await responseToBlobWithEditorProgress(response, 5, 55, 'Downloading project archive…');
        if (!blob.size) {
          lastStatus = 'empty response';
          continue;
        }
        const name = remoteProjectName(url);
        let file = new File([blob], name + '.zip', {type:'application/zip'});
        file = await flattenProjectZip(file);
        return {file, name, source: candidate, gitRemote:null, projectId:null};
      } catch (e) {
        lastStatus = e?.message || String(e);
      }
    }
    throw new Error(`Failed to load remote project${lastStatus ? ` (${lastStatus})` : ''}.`);
  }

  function closeRemoteImportModal(options = {}) {
    document.getElementById('remoteImportModal')?.remove();
    if (options.returnToChooser && !document.querySelector('.startup-modal')) {
      showProjectChooser(options.chooserOptions || {}).catch(logError);
    }
  }
  function finishRemoteImport(options = {}) {
    document.getElementById('remoteImportModal')?.remove();
    if (options.returnToChooser) {
      document.querySelectorAll('.startup-modal').forEach(modal => modal.remove());
    }
  }
  async function importRemoteProject(input, options = {}) {
    try {
      // Replace the repository/source chooser with the loading progress UI immediately.
      finishRemoteImport({returnToChooser:options.returnToChooser});
      const remote = await fetchRemoteProject(input);
      updateRemoteLoadProgress('Building workspace…', 90, 'Creating virtual file system');
      const fs = await FileSystem.create(remote.file, {sync:false});
      const gitSubmodules = remote.gitRemote?.provider === 'github' && remote.gitCommitSha ? await loadGithubSubmodules(fs, remote.gitRemote.owner, remote.gitRemote.repo, remote.gitCommitSha, remote.gitRemote.branch) : [];
      updateRemoteLoadProgress('Starting workspace…', 97, remote.name || 'Remote Project');
      await replaceFileSystem(fs, remote.name || 'Remote Project', true, {projectId:remote.projectId || undefined, gitRemote:remote.gitRemote || null, gitSubmodules});
      finishRemoteImport({returnToChooser:options.returnToChooser});
      finishRemoteLoadProgress();
      return true;
    } catch (e) {
      failRemoteLoadProgress(e);
      options.onError?.(e);
      return false;
    }
  }
  async function openGithubRevision(input, revision = '', options = {}) {
    showRemoteLoadProgress();
    const parsed = githubRepositoryFromUrl(input);
    if (!parsed) {
      const error = new Error('Enter a valid GitHub repository URL.');
      failRemoteLoadProgress(error);
      throw error;
    }

    const requestedRevision = String(revision || '').trim();

    // A project owner needs GitHub authentication because opening their project
    // from a project URL is an authenticated editing flow. Non-owners, however,
    // must be able to view the public repository anonymously, just like the
    // "Open Remote Project" URL flow below.
    if (options.projectOwner !== false && !window.GitHubService?.isSignedIn?.()) {
      const github = window.GitHubService;
      if (!github?.startLogin) {
        const error = new Error('Sign in to GitHub to open your project.');
        failRemoteLoadProgress(error);
        throw error;
      }

      const shouldSignIn = window.confirm(
        'This is your project. Please sign in to GitHub to continue.'
      );
      if (!shouldSignIn) {
        const error = new Error('GitHub sign-in is required to open your project.');
        failRemoteLoadProgress(error);
        throw error;
      }

      await new Promise(async (resolve, reject) => {
        let settled = false;
        let unsubscribe = null;
        const finish = (error) => {
          if (settled) return;
          settled = true;
          unsubscribe?.();
          error ? reject(error) : resolve();
        };

        unsubscribe = github.onChange?.(() => {
          if (github.isSignedIn?.()) finish();
        });

        try {
          await github.startLogin();
          if (github.isSignedIn?.()) finish();
        } catch (error) {
          finish(error);
        }
      });
    }

    let info = null;
    if (window.GitHubService?.isSignedIn?.()) {
      try {
        info = await window.GitHubService.getRepository(parsed.owner, parsed.repo);
      } catch (e) {
        if (e?.status !== 404 && e?.status !== 401) throw e;
      }
    }

    const branch = String(options.branch || parsed.branch || info?.default_branch || 'main').trim() || 'main';
    let ref = requestedRevision || branch;

    // "latest" is stored as a symbolic project revision. Resolve it to the
    // current HEAD of the selected branch each time the project is opened.
    if (requestedRevision === 'latest' || !/^[a-f0-9]{7,40}$/i.test(ref)) {
      const lookupRef = requestedRevision === 'latest' ? branch : ref;
      const remoteHead = await window.GitHubService.getRemoteHead(parsed.owner, parsed.repo, lookupRef);
      if (!remoteHead?.commitSha) throw new Error(`No commits are available for GitHub revision "${lookupRef}".`);
      ref = remoteHead.commitSha;
    }

    let blob = null;
    if (window.GitHubService?.isSignedIn?.()) {
      try {
        blob = await window.GitHubService.downloadArchive(parsed.owner, parsed.repo, ref, {
          onProgress(received, total) {
            const pct = total ? 5 + (received / total) * 50 : null;
            updateRemoteLoadProgress(
              'Downloading project archive…',
              pct,
              total ? `${formatProgressBytes(received)} / ${formatProgressBytes(total)}` : `${formatProgressBytes(received)} downloaded`
            );
          }
        });
      } catch (e) {
        if (e?.status !== 404 && e?.status !== 401) throw e;
      }
    }

    if (!blob) {
      if (!state.browserNetwork?.request) throw new Error('Network is not initialized.');
      const codeload = `https://codeload.github.com/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/zip/${encodeURIComponent(ref).replace(/%2F/g, '/')}`;
      const response = await state.browserNetwork.request(codeload, location.origin, {}, 'project-import');
      if (!response?.ok) throw new Error(`GitHub archive download failed (${response?.status || 'no response'}).`);
      blob = await responseToBlobWithEditorProgress(response, 5, 55, 'Downloading project archive…');
    }

    if (!blob?.size) throw new Error('GitHub returned an empty project archive.');
    const name = info?.name || parsed.repo;
    let file = new File([blob], name + '.zip', {type:'application/zip'});
    file = await flattenProjectZip(file);
    updateRemoteLoadProgress('Building workspace…', 90, 'Creating virtual file system');
    const fs = await FileSystem.create(file, {sync:false});
    const gitSubmodules = await loadGithubSubmodules(fs, parsed.owner, parsed.repo, ref, branch);
    updateRemoteLoadProgress('Starting workspace…', 97, name || 'Remote Project');

    const projectId = options.projectId || `github:${parsed.owner}/${parsed.repo}@${ref}`;
    await replaceFileSystem(fs, name || 'Remote Project', true, {
      projectId,
      gitEnabled: options.gitEnabled !== false,
      projectOwner: options.projectOwner !== false,
      gitRemote: {
        provider:'github',
        owner:parsed.owner,
        repo:parsed.repo,
        branch,
        revision:ref
      },
      gitSubmodules
    });
    finishRemoteImport();
    finishRemoteLoadProgress();
    return true;
  }

  async function openGithubRepository(repo, options = {}) {
    showRemoteLoadProgress();
    const github = window.GitHubService;
    if (!github?.isSignedIn?.()) { failRemoteLoadProgress(new Error('Sign in to GitHub to open a repository.')); throw new Error('Sign in to GitHub to open a repository.'); }
    if (!repo?.owner || !repo?.repo) throw new Error('Invalid GitHub repository.');
    const branch = String(repo.branch || repo.defaultBranch || 'main');
    const info = repo.defaultBranch ? repo : await github.getRepository(repo.owner, repo.repo);
    updateRemoteLoadProgress('Downloading project archive…', 5, 'GitHub');
    const remoteState = await github.getRemoteState(repo.owner, repo.repo, branch);
    const ref = remoteState.commitSha || branch;
    const blob = await github.downloadArchive(repo.owner, repo.repo, ref, {
      onProgress(received, total) {
        const pct = total ? 5 + (received / total) * 50 : null;
        updateRemoteLoadProgress('Downloading project archive…', pct, total ? `${formatProgressBytes(received)} / ${formatProgressBytes(total)}` : `${formatProgressBytes(received)} downloaded`);
      }
    });
    if (!blob?.size) throw new Error('GitHub returned an empty project archive.');
    let file = new File([blob], (info.name || repo.repo) + '.zip', {type:'application/zip'});
    file = await flattenProjectZip(file);
    const fs = await FileSystem.create(file, {sync:false});
    const gitSubmodules = await loadGithubSubmodules(fs, repo.owner, repo.repo, ref, branch);
    const projectId = `github:${repo.owner}/${repo.repo}@${branch}`;
    await replaceFileSystem(fs, info.name || repo.repo || 'Remote Project', true, {projectId, gitRemote:{provider:'github',owner:repo.owner,repo:repo.repo,branch,revision:ref},gitSubmodules});
    finishRemoteImport();
    finishRemoteLoadProgress();
    return true;
  }
  async function openRemoteImportModal(options = {}) {
    if (!options.skipGuard && !(await confirmWorkspaceSwitch('opening another workspace'))) return;
    if (document.getElementById('remoteImportModal')) return;
    const modal = document.createElement('div');
    modal.id = 'remoteImportModal';
    modal.className = 'editor-modal';
    modal.innerHTML = `<div class="editor-modal-content remote-import-modal">
    <button class="editor-modal-close" aria-label="Close">×</button>
    <h2>Open Remote Project</h2><p>Open a GitHub repository or enter any HTTP(S) project URL.</p>
    <section class="remote-github-section"><div class="remote-section-heading"><strong>GitHub</strong><span data-github-account></span></div><div data-github-content></div></section>
    <div class="remote-import-divider"><span>or use a remote URL</span></div>
    <section class="remote-url-section"><label class="remote-import-label">Project URL<input class="remote-import-input" type="text" placeholder="https://github.com/user/repository or https://example.com/project.zip" spellcheck="false" autocomplete="off"></label><div class="remote-import-hint">You can use this without signing in. Public GitHub repositories work anonymously; signed-in GitHub users can also open private repositories.</div></section>
    <div class="editor-modal-actions"><button class="remote-import-cancel">Cancel</button><button class="remote-import-open primary" disabled>Open Remote Project</button></div>
  </div>`;
    document.body.appendChild(modal);
    const input = modal.querySelector('.remote-import-input');
    const open = modal.querySelector('.remote-import-open');
    const cancel = modal.querySelector('.remote-import-cancel');
    const githubContent = modal.querySelector('[data-github-content]');
    const githubAccount = modal.querySelector('[data-github-account]');
    let busy = false, repos = [], branches = [], repoLoading = false, branchLoading = false, repoFilter = '';
    let selectedRepo = null, selectedBranch = '';
    const close = () => closeRemoteImportModal({returnToChooser: options.returnToChooser, chooserOptions: options.chooserOptions});
    const showError = e => {
      modal.querySelector('.remote-import-error')?.remove();
      const error = document.createElement('div'); error.className = 'remote-import-error'; error.textContent = e?.message || String(e);
      modal.querySelector('.remote-url-section')?.after(error);
    };
    const setBusy = (value, label = 'Open Remote Project') => {
      busy = !!value;
      open.disabled = busy || !input.value.trim();
      cancel.disabled = busy;
      open.textContent = busy ? label : 'Open Remote Project';
    };
    const updateOpenState = () => {
      open.disabled = busy || !input.value.trim();
    };
    const setProjectUrl = (repo, branch) => {
      if (!repo?.owner || !repo?.repo) return;
      const encodedOwner = encodeURIComponent(String(repo.owner));
      const encodedRepo = encodeURIComponent(String(repo.repo));
      const encodedBranch = branch ? String(branch).split('/').map(part => encodeURIComponent(part)).join('/') : '';
      input.value = `https://github.com/${encodedOwner}/${encodedRepo}${encodedBranch ? `/tree/${encodedBranch}` : ''}`;
      updateOpenState();
    };
    const renderRepoList = () => {
      const list = githubContent.querySelector('[data-github-repos]');
      if (!list) return;
      const filtered = repos.filter(repo => !repoFilter || repo.fullName.toLowerCase().includes(repoFilter.toLowerCase()));
      list.innerHTML = filtered.length ? filtered.map(repo => `<button class="remote-github-repo${selectedRepo?.fullName === repo.fullName ? ' selected' : ''}" data-repo="${encodeURIComponent(repo.fullName)}"><strong>${escapeHTML(repo.name)}</strong><span>${escapeHTML(repo.owner)} · ${repo.private ? 'private' : 'public'} · ${escapeHTML(repo.defaultBranch)}</span></button>`).join('') : '<div class="remote-github-empty">No matching repositories.</div>';
      list.querySelectorAll('[data-repo]').forEach(button => button.onclick = () => selectRepo(decodeURIComponent(button.dataset.repo)));
    };
    const renderBranchState = () => {
      const panel = githubContent.querySelector('[data-github-selection]');
      if (!panel) return;
      const select = panel.querySelector('[data-github-branch]');
      const name = panel.querySelector('[data-selected-repo]');
      name.textContent = selectedRepo ? `${selectedRepo.owner}/${selectedRepo.name}` : '';
      select.disabled = branchLoading || !selectedRepo;
      select.innerHTML = branchLoading ? '<option>Loading branches…</option>' : branches.length ? branches.map(branch => `<option value="${escapeHTML(branch)}" ${branch === selectedBranch ? 'selected' : ''}>${escapeHTML(branch)}</option>`).join('') : '<option value="">No branches found</option>';
      updateOpenState();
    };
    const renderGithub = () => {
      const github = window.GitHubService, user = github?.getUser?.();
      githubAccount.textContent = user ? `@${user.login}` : '';
      if (!github?.isSignedIn?.()) {
        githubContent.innerHTML = '<div class="remote-github-empty">Sign in to browse your GitHub repositories, or use the URL field below without signing in.</div><button class="github-primary-button" data-github-signin>Sign in with GitHub</button>';
        githubContent.querySelector('[data-github-signin]').onclick = async () => {
          const button = githubContent.querySelector('[data-github-signin]'); button.disabled = true; button.textContent = 'Opening GitHub…';
          try { await github.startLogin(); } catch (e) { button.disabled = false; button.textContent = 'Sign in with GitHub'; showError(e); }
        };
        return;
      }
      githubContent.innerHTML = `<div class="remote-github-toolbar"><input data-github-filter type="text" placeholder="Search repositories…" spellcheck="false"><button data-github-refresh title="Refresh repositories">↻</button></div><div class="remote-github-repos" data-github-repos></div><div class="remote-github-selection" data-github-selection><strong>Repository</strong><span data-selected-repo>Select a repository</span><label>Branch<select data-github-branch disabled><option value="">Select a repository first</option></select></label></div><div class="remote-github-actions"><button data-github-new>New repository</button></div><div class="remote-github-create" data-github-create hidden><label>Name<input data-new-name type="text" placeholder="my-game" spellcheck="false"></label><label>Description<input data-new-description type="text" placeholder="Optional"></label><label class="remote-github-private"><input data-new-private type="checkbox"> Private repository</label><div class="remote-github-create-actions"><button data-new-cancel>Cancel</button><button data-new-create class="primary">Create repository</button></div></div>`;
      const filter = githubContent.querySelector('[data-github-filter]');
      filter.value = repoFilter;
      filter.addEventListener('input', e => { repoFilter = e.target.value; renderRepoList(); });
      githubContent.querySelector('[data-github-refresh]').onclick = () => loadRepoList(true);
      githubContent.querySelector('[data-github-branch]').onchange = e => {
        selectedBranch = e.target.value;
        setProjectUrl(selectedRepo, selectedBranch);
      };
      renderRepoList(); renderBranchState();
      const newButton = githubContent.querySelector('[data-github-new]'), createPanel = githubContent.querySelector('[data-github-create]');
      newButton.onclick = () => { createPanel.hidden = !createPanel.hidden; if (!createPanel.hidden) createPanel.querySelector('[data-new-name]').focus(); };
      githubContent.querySelector('[data-new-cancel]').onclick = () => { createPanel.hidden = true; };
      githubContent.querySelector('[data-new-create]').onclick = async () => {
        const name = createPanel.querySelector('[data-new-name]').value.trim(), description = createPanel.querySelector('[data-new-description]').value.trim(), privateRepo = createPanel.querySelector('[data-new-private]').checked;
        if (!name) { createPanel.querySelector('[data-new-name]').focus(); return; }
        const button = createPanel.querySelector('[data-new-create]'); button.disabled = true; button.textContent = 'Creating…';
        try { const created = await github.createRepository({name, description, privateRepo}); await selectRepoObject({owner:created.owner?.login || github.getUser()?.login, repo:created.name, name:created.name, defaultBranch:created.default_branch || 'main'}); createPanel.hidden = true; }
        catch (e) { button.disabled = false; button.textContent = 'Create repository'; showError(e); }
      };
    };
    const selectRepoObject = async repo => {
      if (!repo?.owner || !repo?.repo) { showError(new Error('Invalid GitHub repository.')); return; }
      selectedRepo = repo; selectedBranch = repo.defaultBranch || 'main'; branches = [];
      setProjectUrl(selectedRepo, selectedBranch);
      renderRepoList(); renderBranchState();
      branchLoading = true; renderBranchState();
      try { branches = await window.GitHubService.listBranches(repo.owner, repo.repo); if (!branches.length) branches = [selectedBranch]; if (!branches.includes(selectedBranch)) selectedBranch = branches.includes(repo.defaultBranch) ? repo.defaultBranch : branches[0]; }
      catch (e) { branches = [selectedBranch]; showError(e); }
      finally {
        branchLoading = false;
        setProjectUrl(selectedRepo, selectedBranch);
        renderBranchState();
      }
    };
    const selectRepo = async fullName => {
      const repo = repos.find(x => x.fullName === fullName);
      if (repo) await selectRepoObject({owner:repo.owner, repo:repo.name, name:repo.name, fullName:repo.fullName, defaultBranch:repo.defaultBranch, private:repo.private});
    };
    const loadRepoList = async (force = false) => {
      const github = window.GitHubService; if (!github?.isSignedIn?.() || repoLoading) return;
      repoLoading = true;
      const list = githubContent.querySelector('[data-github-repos]'); if (list) list.innerHTML = '<div class="remote-github-loading">Loading repositories…</div>';
      try { repos = await github.listRepositories(); if (!selectedRepo && repos.length === 1) await selectRepo(repos[0].fullName); else renderRepoList(); }
      catch (e) { if (list) list.innerHTML = `<div class="remote-github-error">${escapeHTML(e?.message || String(e))}</div><button data-github-retry>Retry</button>`; githubContent.querySelector('[data-github-retry]')?.addEventListener('click', () => loadRepoList(true)); }
      finally { repoLoading = false; }
    };
    const unsubscribe = window.GitHubService?.onChange?.(() => { selectedRepo = null; selectedBranch = ''; branches = []; repos = []; repoFilter = ''; renderGithub(); if (window.GitHubService.isSignedIn()) void loadRepoList(); });
    const submit = async () => {
      if (busy) return;
      const value = input.value.trim();
      if (!value) { input.focus(); return; }
      setBusy(true, 'Loading…');
      input.disabled = true;
      modal.querySelector('.remote-import-error')?.remove();
      modal.querySelectorAll('[data-github-content] button,[data-github-content] input,[data-github-content] select').forEach(el => el.disabled = true);
      const ok = await importRemoteProject(value, {onError:showError, returnToChooser:options.returnToChooser, chooserOptions:options.chooserOptions});
      if (!ok) {
        setBusy(false);
        input.disabled = false;
        modal.querySelectorAll('[data-github-content] button,[data-github-content] input,[data-github-content] select').forEach(el => el.disabled = false);
        input.focus();
      }
    };
    const cleanup = () => unsubscribe?.();
    modal.querySelector('.editor-modal-close').onclick = () => { cleanup(); close(); };
    cancel.onclick = () => { cleanup(); close(); };
    open.onclick = submit;
    input.addEventListener('input', () => {
      updateOpenState();
    });
    input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } else if (e.key === 'Escape') { e.preventDefault(); cleanup(); close(); } };
    modal.addEventListener('click', e => { if (e.target === modal) { cleanup(); close(); } });
    renderGithub();
    updateOpenState();
    if (window.GitHubService?.isSignedIn?.()) void loadRepoList();
    requestAnimationFrame(() => modal.classList.add('show'));
  }

  async function openImportModal(options = {}) {
    if (!options.skipGuard && !(await confirmWorkspaceSwitch('opening another workspace'))) return;
    if (document.getElementById('importModal')) return;
    const modal = document.createElement('div');
    modal.id = 'importModal';
    modal.className = 'editor-modal';
    modal.innerHTML = `<div class="editor-modal-content import-source-modal">
    <button class="editor-modal-close" aria-label="Close">×</button>
    <h2>Open Local Project</h2><p>Drop a ZIP, files, or a folder here, or choose a source.</p>
    <div class="import-dropzone">Drop ZIP / files / folder here</div>
    <div class="editor-modal-actions">
      <button data-source="zip">ZIP File</button>
      <button data-source="files">Files</button>
      <button data-source="folder">Folder</button>
    </div>
    <input class="import-input-zip" type="file" accept=".zip,application/zip" hidden>
    <input class="import-input-files" type="file" multiple hidden>
  </div>`;
    document.body.appendChild(modal);
    const close = () => {
      closeImportModal();
      if (options.returnToChooser) showProjectChooser(options.chooserOptions || {}).catch(logError);
    };
    modal.querySelector('.editor-modal-close').onclick = close;
    const zipInput = modal.querySelector('.import-input-zip');
    const filesInput = modal.querySelector('.import-input-files');
    modal.querySelector('[data-source="zip"]').onclick = async () => {
      if (window.showOpenFilePicker) {
        try {
          const [handle] = await showOpenFilePicker({
            multiple: false,
            types: [{ description: 'ZIP project', accept: { 'application/zip': ['.zip'] } }]
          });
          if (handle) await importFileSystemSource(handle, stripZipProjectName(handle.name));
          return;
        } catch (e) {
          if (e?.name === 'AbortError') return;
        }
      }
      zipInput.click();
    };
    modal.querySelector('[data-source="files"]').onclick = () => filesInput.click();
    modal.querySelector('[data-source="folder"]').onclick = async () => {
      if (window.showDirectoryPicker) {
        try {
          const h = await showDirectoryPicker({mode:'readwrite'});
          await importFileSystemSource(h, h.name);
        } catch (e) {
          if (e?.name !== 'AbortError') logError(e);
        }
      } else {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        input.webkitdirectory = true;
        input.hidden = true;
        document.body.appendChild(input);
        input.onchange = () => {
          if (input.files?.length) importFileSystemSource(input.files, input.files[0].webkitRelativePath?.split('/')[0] || 'Workspace');
          input.remove();
        };
        input.click();
      }
    };
    zipInput.onchange = () => {
      const f = zipInput.files?.[0];
      if (f) importFileSystemSource(f, stripZipProjectName(f.name));
    };
    filesInput.onchange = () => {
      const files = filesInput.files;
      if (files?.length) importFileSystemSource(files, 'Workspace');
    };
    const drop = modal.querySelector('.import-dropzone');
    drop.addEventListener('dragover', e => {
      e.preventDefault();
      drop.classList.add('dragover');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('dragover'));
    drop.addEventListener('drop', async e => {
      e.preventDefault();
      drop.classList.remove('dragover');
      const items = [...e.dataTransfer?.items || []];
      try {
        const handleItem = items.find(i => typeof i.getAsFileSystemHandle === 'function');
        if (handleItem) {
          const h = await handleItem.getAsFileSystemHandle();
          if (h) {
            await importFileSystemSource(h, h.name);
            return;
          }
        }
      } catch (err) {
        logError(err);
      }
      const files = e.dataTransfer?.files;
      if (files?.length) {
        const onlyZip = files.length === 1 && (/\.zip$/i).test(files[0].name);
        await importFileSystemSource(onlyZip ? files[0] : files, onlyZip ? stripZipProjectName(files[0].name) : 'Workspace');
      }
    });
    modal.addEventListener('click', e => {
      if (e.target === modal) close();
    });
    requestAnimationFrame(() => modal.classList.add('show'));
  }
  async function cacheHasProject(id) {
    if (!('caches' in window)) return false;
    try {
      const cache = await caches.open(PROJECT_CACHE_NAME);
      return !!(await cache.match(cacheRequest(id)));
    } catch (_) { return false; }
  }
  async function removeRecentProject(id) {
    const record = recentProjects().find(x => x.id === id);
    writeRecentProjects(recentProjects().filter(x => x.id !== id));
    try { localStorage.removeItem(LAYOUT_KEY_PREFIX + id); } catch (_) {}
    if ('caches' in window) {
      try {
        const cache = await caches.open(PROJECT_CACHE_NAME);
        await cache.delete(cacheRequest(id));
      } catch (_) {}
    }
    await deleteLocalFolderHandle(id);
    return !!record;
  }
  async function clearRecentProjectCache() {
    const previousRecords = recentProjects();
    writeRecentProjects([]);
    await Promise.all(previousRecords.map(record => deleteLocalFolderHandle(record.id)));
    try {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith(LAYOUT_KEY_PREFIX)) localStorage.removeItem(key);
      }
    } catch (_) {}
    if ('caches' in window) {
      try { await caches.delete(PROJECT_CACHE_NAME); } catch (_) {}
    }
  }
  function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>\"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[ch]));
  }
  function formatRecent(record) {
    const time = record.lastOpenedAt ? new Date(record.lastOpenedAt).toLocaleDateString([], {month:'short', day:'numeric'}) : '';
    const type = record.type === 'node' ? 'Node.js' : 'Static';
    const git = record.gitConnected ? ' • GitHub connected' : record.localGitConnected ? ' • Local Git connected' : '';
    return `<strong>${escapeHTML(record.name)}</strong><span>${type}${time ? ' • ' + time : ''}${git}${record.unsaved ? ' • Unsaved' : ''}</span>`;
  }
  async function loadCachedRecent(record) {
    try {
      const cache = await caches.open(PROJECT_CACHE_NAME);
      const response = await cache.match(cacheRequest(record.id));
      if (!response) return false;
      const blob = await response.blob();
      const file = new File([blob], (record.name || 'Workspace') + '.zip', {type:'application/zip'});
      await replaceFileSystem(await FileSystem.create(file, {sync:false}), record.name, true, {
        projectId: record.id,
        fromCache: true,
        cachedDirty: !!record.unsaved,
        lastSavedAt: record.lastSavedAt || 0,
        gitRemote: record.gitConnected ? record.gitRemote : null,
        gitSubmodules: record.gitConnected ? record.gitSubmodules || [] : [],
        gitEnabled: record.gitConnected ? true : false
      });
      if (record.gitConnected && state.gitRemote?.provider === 'github') {
        void state.sidebarController?.sourceControl?.preload?.();
      }
      return true;
    } catch (e) {
      logError(e);
      return false;
    }
  }

  async function loadTopCachedRecent() {
    // Recent Projects is the authoritative ordering for the local project
    // cache. Try entries from the top until we find the first cache entry that
    // still exists, so a stale record cannot prevent WK extension startup.
    const records = recentProjects();
    for (const record of records) {
      if (!(await cacheHasProject(record.id))) continue;
      if (await loadCachedRecent(record)) return true;
    }
    return false;
  }
  async function showProjectChooser(options = {}) {
    const canClose = !!options.canClose;
    const modal = document.createElement('div');
    modal.className = 'editor-modal startup-modal';
    modal.innerHTML = `<div class="editor-modal-content startup-content">${canClose ? '<button class="editor-modal-close startup-close" aria-label="Close">×</button>' : ''}<h2>Projects</h2><p>Create a new project, continue working on a recent project, or open a project file.</p><div class="startup-templates" data-templates></div><div class="startup-section"><div class="startup-section-header"><h3>GitHub</h3></div><div class="startup-github" data-startup-github></div></div><div class="startup-section"><div class="startup-section-header"><h3>Recent Projects</h3><button class="startup-clear" data-clear>Clear Cache</button></div><div class="startup-list" data-recent-list></div></div><div class="startup-open-actions"><button data-open>Open Local Project…</button><button data-open-remote>Open Remote Project…</button></div></div>`;
    document.body.appendChild(modal);
    const listEl = modal.querySelector('[data-recent-list]');
    const clearButton = modal.querySelector('[data-clear]');
    const githubEl = modal.querySelector('[data-startup-github]');
    let busy = false;
    const renderGithubStatus = () => {
      const github = window.GitHubService;
      if (!github?.isSignedIn?.()) {
        githubEl.innerHTML = '<span class="startup-github-status">Not signed in</span><button data-startup-github-signin>Sign in with GitHub</button>';
        githubEl.querySelector('[data-startup-github-signin]').onclick = async () => { try { await github.startLogin(); } catch (e) { logError(e); } };
        return;
      }
      const user = github.getUser?.();
      githubEl.innerHTML = `<span class="startup-github-status">Signed in as <strong>@${escapeHTML(user?.login || 'GitHub user')}</strong></span><button data-startup-github-open>Open Remote Project…</button>`;
      githubEl.querySelector('[data-startup-github-open]').onclick = () => openRemoteImportModal({skipGuard:true, returnToChooser:true, chooserOptions:{canClose}}).catch(logError);
    };
    renderGithubStatus();
    const githubUnsubscribe = window.GitHubService?.onChange?.(renderGithubStatus);
    const render = async () => {
      const records = [];
      for (const record of recentProjects()) {
        if (await cacheHasProject(record.id)) records.push(record);
        else {
          writeRecentProjects(recentProjects().filter(x => x.id !== record.id));
          try { localStorage.removeItem(LAYOUT_KEY_PREFIX + record.id); } catch (_) {}
        }
      }
      if (!records.length) {
        listEl.innerHTML = '<div class="startup-empty">No recent projects yet.</div>';
      } else {
        listEl.innerHTML = records.map(record => `<div class="startup-recent-item"><button class="startup-recent-open" data-recent="${encodeURIComponent(record.id)}">${formatRecent(record)}</button><button class="startup-recent-remove" data-remove="${encodeURIComponent(record.id)}" title="Remove from Recent Projects" aria-label="Remove ${escapeHTML(record.name)}">×</button></div>`).join('');
      }
      clearButton.disabled = !records.length;
      listEl.querySelectorAll('[data-recent]').forEach(button => {
        button.onclick = async () => {
          if (busy) return;
          const id = decodeURIComponent(button.dataset.recent);
          const record = records.find(x => x.id === id);
          if (!record) return;
          busy = true;
          button.disabled = true;
          const loaded = await loadRecentProject(record);
          if (!loaded) busy = false;
          closeChooser();
        };
      });
      listEl.querySelectorAll('[data-remove]').forEach(button => {
        button.onclick = async e => {
          e.stopPropagation();
          if (busy) return;
          busy = true;
          button.disabled = true;
          await removeRecentProject(decodeURIComponent(button.dataset.remove));
          busy = false;
          await render();
        };
      });
    };
    const localGitConnectionChanged = () => {
      if (!busy && modal.isConnected) void render();
    };
    window.addEventListener('wk-local-git-connection-changed', localGitConnectionChanged);
    const closeChooser = () => {
      window.removeEventListener('wk-local-git-connection-changed', localGitConnectionChanged);
      githubUnsubscribe?.();
      modal.remove();
      if (state.closeProjectChooser === closeChooser) state.closeProjectChooser = null;
    };
    state.closeProjectChooser = closeChooser;
    const templatesEl = modal.querySelector('[data-templates]');
    const renderTemplates = async () => {
      try {
        const templates = await loadTemplateCatalog();
        if (!templates.length) throw new Error('No templates are defined in templates/templates.json.');
        templatesEl.innerHTML = templates.map((item, index) => `<button data-template-index="${index}"><strong>${escapeHTML(item.title)}</strong><span>${escapeHTML(item.description)}</span></button>`).join('');
        templatesEl.querySelectorAll('[data-template-index]').forEach(button => button.onclick = async () => {
          if (busy) return;
          const template = templates[Number(button.dataset.templateIndex)];
          if (!template) return;
          busy = true;
          templatesEl.querySelectorAll('button').forEach(b => b.disabled = true);
          try {
            await createTemplateProject(template);
            closeChooser();
          } catch (e) {
            busy = false;
            templatesEl.querySelectorAll('button').forEach(b => b.disabled = false);
            logError(e);
          }
        });
      } catch (e) {
        templatesEl.innerHTML = `<div class="startup-empty">${escapeHTML(e?.message || e)}</div>`;
      }
    };
    void renderTemplates();
    modal.querySelector('[data-open]').onclick = () => {
      if (busy) return;
      busy = true;
      closeChooser();
      openImportModal({skipGuard:true, returnToChooser:true, chooserOptions:{canClose}}).catch(logError);
    };
    modal.querySelector('[data-open-remote]').onclick = () => {
      if (busy) return;
      busy = true;
      closeChooser();
      openRemoteImportModal({skipGuard:true, returnToChooser:true, chooserOptions:{canClose}}).catch(logError);
    };
    if (canClose) {
      modal.querySelector('.startup-close').onclick = () => {
        if (busy) return;
        closeChooser();
      };
    }
    clearButton.onclick = async () => {
      if (busy || clearButton.disabled) return;
      busy = true;
      clearButton.disabled = true;
      await clearRecentProjectCache();
      busy = false;
      await render();
    };
    await render();
    requestAnimationFrame(() => modal.classList.add('show'));
  }

  function openSearchResult(path, line, column) {
    openFile(path);
    const active = Workbench.getActiveGroup?.();
    const allGroups = getAllWorkbenchGroups();
    const groups = active ? [active, ...allGroups.filter(group => group !== active)] : allGroups;
    let attempts = 0;
    const reveal = () => {
      attempts++;
      for (const g of groups) {
        const tab = g.tabs.find(t => t.kind === 'file' && t.path === normalize(path));
        if (!tab) continue;
        if (tab.editor) {
          tab.editor.setPosition({lineNumber: line, column: column});
          tab.editor.revealPositionInCenter({lineNumber: line, column: column});
          tab.editor.focus();
          return;
        }
      }
      if (attempts < 40) setTimeout(reveal, 50);
    };
    reveal();
  }

  function bindUI() {
    state.sidebarController = EditorSidebar.create({
      state,
      $,
      tree: $('tree'),
      resizer: $('resizer'),
      contextMenu: $('contextMenu'),
      fileInput: $('fileUploader'),
      FileManager,
      runConfigured,
      logError,
      saveBehaviorSettings,
      getClosedTabRetentionMs,
      setClosedTabRetentionMs,
      getResumeClosedTabMedia,
      setResumeClosedTabMedia,
      getBrowserSettings: () => ({ ...state.browserSettings }),
      saveBrowserSettings,
      subscribeBrowserSettings: listener => {
        if (typeof listener !== 'function') return () => {};
        browserSettingSubscribers.add(listener);
        return () => browserSettingSubscribers.delete(listener);
      },
      scheduleWorkspaceLayoutSave,
      updateStatus,
      extensionAPI,
      openDocumentationURL,
      openEditorGuide: () => openBuiltin('guide'),
      openDiffTab: options => {
        const group = Workbench.getActiveGroup?.() || state.workbench?.getActiveGroup?.() || state.workbench?.getFirstLeaf?.();
        return group ? openBuiltin('source-control-diff', group, options || {}) : null;
      },
      onOpen: openFile,
      onMove,
      onDelete,
      markDirty,
      onOpenResult: openSearchResult
    });
    // Keep programmatic file-tree updates on the same path as the Explorer UI.
    // Source Control restore and other workspace operations use this hook.
    state.refreshExplorer = () => state.sidebarController?.refreshExplorer?.();
    state.revealInExplorer = path => state.sidebarController?.revealInExplorer?.(path);
    state.sidebar = 'explorer';
    state.previews = new EditorPreviewManager(state);
    for (const provider of window.EditorPreviewProviders || []) state.previews.register(provider);
    state.workbench = new Workbench($('editorWorkbench'), {
      onActivate: activate,
      onBuiltin: (kind, g) => openBuiltin(kind, g),
      onBrowserTabDrop: (payload, g) => { void receiveBrowserTabDrop(payload, g); },
      onFilesDrop: (paths, g) => openDroppedEditorFiles(paths, g),
      onLayoutChange: () => scheduleWorkspaceLayoutSave(),
      onClose: (t, g) => closeWorkbenchTab(t, g)
    });
    state.runConfig = new EditorRunConfig(state);
    $('uploadZipBtn').onclick = () => openImportModal();
    $('loadRemoteBtn').onclick = () => openRemoteImportModal();
    $('projectName').onclick = () => renameProject();
    $('zipInput')?.addEventListener('change', e => {
      const f = e.target.files?.[0];
      if (f) openZipFile(f).catch(logError);
    });
    $('newZipBtn').onclick = () => newProject().catch(logError);
    $('saveProjectBtn').onclick = () => saveProjectNow();
    $('saveZipBtn').onclick = () => exportProject();
    $('saveProjectBtn').title += ' (Ctrl+S)';
    $('saveZipBtn').title = 'Export project as a ZIP (Ctrl+E)';
    $('runBtn').onclick = () => runConfigured().catch(logError);
    $('runBtn').title = 'Run project (Ctrl+Enter or F5)';
    $('runConfigBtn').onclick = () => openBuiltin('run');
    $('runConfigBtn').title = 'Open Run Configuration';
    if (!state._keybindingsBound) {
      state._keybindingsBound = true;
      document.addEventListener('keydown', e => {
        const mod = e.ctrlKey || e.metaKey;
        // macOS browsers reserve Command+T/W/N/Shift+T for browser tabs and
        // windows before page handlers can reliably intercept them. Use the
        // physical Control key for the editor's tab-management shortcuts on Mac.
        const tabMod = e.ctrlKey;
        if (!mod && e.key !== 'F5') return;
        const focusedElement = document.activeElement;
        const browserHasFocus = [...(state.browserTabs?.values?.() || [])]
          .some(info => info?.frame && info.frame === focusedElement);
        if (browserHasFocus) return;
        if (tabMod && e.key.toLowerCase() === 't' && e.shiftKey && !e.altKey) {
          e.preventDefault();
          restoreClosedWorkbenchTab();
          return;
        }
        if (tabMod && e.key.toLowerCase() === 't' && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          openBuiltin('welcome', getActiveWorkbenchGroup());
          return;
        }
        if (tabMod && e.key.toLowerCase() === 'w' && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          const group = getActiveWorkbenchGroup();
          const tab = group?.tabs.find(item => item.id === group.active);
          if (tab) (group.ownerWorkbench || state.workbench)?.onClose?.(tab, group);
          return;
        }
        if (tabMod && e.key.toLowerCase() === 'n' && !e.altKey) {
          e.preventDefault();
          openSidePanel(e.shiftKey ? 'left' : 'right');
          return;
        }
        if (tabMod && e.key.toLowerCase() === 'b' && !e.altKey) {
          e.preventDefault();
          openSidePanel(e.shiftKey ? 'top' : 'bottom');
          return;
        }
        if (tabMod && e.key.toLowerCase() === 'g' && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          const name = window.prompt('Enter a name for the new group:', 'Group');
          if (name != null && name.trim()) {
            openBuiltin('group', getActiveWorkbenchGroup(), {groupName:name.trim()});
          }
          return;
        }
        if (e.key === 'F5') {
          e.preventDefault();
          runConfigured().catch(logError);
          return;
        }
        if (e.key.toLowerCase() === 's' && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          saveProjectNow();
          return;
        }
        if (e.key.toLowerCase() === 'e' && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          exportProject();
          return;
        }
        if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          runConfigured().catch(logError);
          return;
        }
        if (e.shiftKey && !e.altKey) {
          const key = e.key.toLowerCase();
          if (key === 'e') {
            e.preventDefault();
            state.sidebarController.show('explorer');
            return;
          }
          if (key === 'f') {
            e.preventDefault();
            state.sidebarController.show('Search');
            return;
          }
          if (key === 'd') {
            e.preventDefault();
            state.sidebarController.show('Run and Debug');
            return;
          }
          if (key === 'a') {
            e.preventDefault();
            openBuiltin('ai');
            return;
          }
        }
        if (e.key === '`' && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          openBuiltin('terminal');
        }
      });
    }
  }
  async function loadProjectFromURLParams() {
    const params = new URLSearchParams(location.search);
    const githubURL = params.get('github') || params.get('githubUrl') || '';
    if (!githubURL) return false;
    const gitEnabled = params.get('git') !== '0' && params.get('git') !== 'disabled';
    const projectOwner = params.get('projectOwner') !== '0' && params.get('projectOwner') !== 'false';
    const projectId = params.get('projectId') || undefined;
    if (!(await confirmWorkspaceSwitch('opening the project from the URL'))) return false;
    const commit = params.get('commit') || params.get('sha') || '';
    const branch = params.get('branch') || '';
    try {
      await openGithubRevision(githubURL, commit, {fromURL:true, gitEnabled, projectOwner, projectId, branch});
      return true;
    } catch (e) {
      failRemoteLoadProgress(e);
      logError(e);
      return false;
    }
  }

  async function start() {
    startEditorDOMObserver();
    loadBehaviorSettings();
    await window.__workersConfigReady?.catch?.(() => {});
    await window.GitHubService?.init?.();
    bindUI();
    // openDAW is temporarily paused; keep its registration here for easy re-enabling.
    // addWelcomeBuiltin('opendaw', 'openDAW Studio');
    addWelcomeBuiltin('photocraft', 'PhotoCraft Image Editor');
    addWelcomeBuiltin('soundcraft', 'SoundCraft DAW');
    addWelcomeBuiltin('filmcraft', 'FilmCraft Video Editor');
    if (!state._lifecycleBound) {
      state._lifecycleBound = true;
      window.addEventListener('beforeunload', event => {
        saveWorkspaceLayout();
        void saveProjectCache(true);
        if (!state.dirty) return;
        event.preventDefault();
        event.returnValue = '';
      });
      window.addEventListener('pagehide', () => { saveWorkspaceLayout(); void saveProjectCache(true); });
      document.addEventListener('visibilitychange', () => { if (document.hidden) { saveWorkspaceLayout(); void saveProjectCache(true); } });
      setInterval(() => void saveProjectCache(), 60 * 1000);
    }
    try {
      if (await loadProjectFromURLParams()) return;

      const params = new URLSearchParams(location.search);
      if (params.get('wkExtension') === '1') {
        if (await loadTopCachedRecent()) return;
      }

      await showProjectChooser();
    } catch (e) {
      logError(e);
    }
  }
  state.saveGitSubmodules = () => {
    rememberRecentProject({gitSubmodules:state.gitSubmodules || []});
    void saveProjectCache(true);
  };
  state.loadGitSubmodules = async (owner, repo, commitSha, branch = 'main') => {
    state.gitSubmodules = await loadGithubSubmodules(state.fs, owner, repo, commitSha, branch);
    if (state.gitRemote?.provider === 'github') state.gitRemote.revision = String(commitSha || '');
    saveProjectMetadata();
    state.saveGitSubmodules();
    return state.gitSubmodules;
  };
  state.addGitSubmodule = addWorkspaceGitSubmodule;
  state.removeGitSubmodule = removeWorkspaceGitSubmodule;
  state.renameGitSubmodule = renameWorkspaceGitSubmodule;
  state.updateGitSubmodule = updateWorkspaceGitSubmodule;
  state.saveEditorConfig = saveEditorConfig;
  state.markDirty = markDirty;
  state.scheduleWorkspaceLayoutSave = scheduleWorkspaceLayoutSave;
  state.updateStatus = updateStatus;
  state.saveEditorSettings = saveEditorSettings;
  state.applyEditorSettings = applyEditorSettings;
  state.applyEditorEnvironment = applyEditorEnvironment;
  function getWorkspacePicker(container) {
    if (typeof window.EditorWorkspacePicker?.create !== 'function') return null;
    const target = container && typeof container.appendChild === 'function' ? container : document.body;
    state.workspacePickerInstances ||= new WeakMap();
    let picker = state.workspacePickerInstances.get(target);
    if (!picker) {
      picker = window.EditorWorkspacePicker.create({
        getFs:() => state.fs,
        canWrite:() => !!state.fs,
        showHiddenFiles:() => state.behavior.showHiddenFiles === true,
        getMime:mime,
        getContainer:() => target.isConnected ? target : null,
        onWrite:() => {
          state.fileManager?.refresh?.({notify:false});
          markDirty();
          updateStatus();
        }
      });
      state.workspacePickerInstances.set(target, picker);
    }
    return picker;
  }

  window.EditorApp = {
    start,
    getWorkspacePicker,
    openFile,
    openBuiltin,
    showSidebar: name => state.sidebarController?.show?.(name),
    openRemoteProject: options => openRemoteImportModal(options),
    importZip: async (blob, name = 'Imported Project.zip', options = {}) => {
      if (!(blob instanceof Blob)) throw new TypeError('A ZIP Blob is required.');
      const fileName = /\.zip$/i.test(String(name)) ? String(name) : String(name) + '.zip';
      if (window.EditorApp.ready) await window.EditorApp.ready;
      state.closeProjectChooser?.();
      closeImportModal();
      await openZipFile(new File([blob], fileName, {type:'application/zip'}), options);
      return true;
    },
    getWorkspaceInfo: () => ({
      loading: !!state.loading,
      projectId: state.projectId || null,
      projectName: state.projectName || 'Workspace',
      gitRemote: state.gitRemote ? { ...state.gitRemote } : null,
      gitEnabled: state.gitEnabled !== false,
      projectOwner: state.projectOwner !== false,
      hasGitHubRepository: !!(state.gitRemote?.provider === 'github' && state.gitRemote.owner && state.gitRemote.repo)
    }),
    getSinglePageSnapshot: async (options = {}) => {
      if (!state.fs) throw new Error('No workspace is open.');
      state.runConfig?.detect?.();
      const runConfig = state.runConfig?.config ? {...state.runConfig.config} : {};
      if (runConfig.serverType === 'node') {
        if (typeof state.ensureNodeRuntime !== 'function') {
          throw new Error('The Node runtime is unavailable, so dependencies cannot be prepared for offline export.');
        }
        // The normal Editor setup checks the complete dependency tree and installs
        // missing packages into the workspace filesystem before it is archived.
        const runtime = await state.ensureNodeRuntime();
        await installNodeDependencies(runtime, runConfig);
      }
      return {
        archive: await state.fs.exportZip(
          options.compressionLevel == null ? {} : {compressionLevel:options.compressionLevel}
        ),
        projectName: state.projectName || 'Workspace',
        runConfig,
        deploymentSettings: state.deploymentSettings ? {...state.deploymentSettings} : {}
      };
    },
    getDeploymentPreview: () => {
      if (typeof state.getDeploymentPreview !== 'function') {
        throw new Error('Deployment Preview is not available.');
      }
      return state.getDeploymentPreview();
    },
    addWelcomeBuiltin,
    removeWelcomeBuiltin,
    runConfigured,
    saveProjectNow,
    exportProject,
    logError,
    extensionAPI,
    on: onEditorEvent,
    off: offEditorEvent,
    emit: emitEditorEvent,
    onSidebarChange: listener => onEditorEvent('sidebarChange', listener),
    onTabOpen: listener => onEditorEvent('tabOpen', listener),
    onTabActivate: listener => onEditorEvent('tabActivate', listener),
    onTabClose: listener => onEditorEvent('tabClose', listener),
    onBuiltinRender: listener => onEditorEvent('builtinRender', listener),
    onViewRender: listener => onEditorEvent('viewRender', listener),
    onDOMAdded: listener => onEditorEvent('domAdded', listener),
    onWorkbenchRebuild: listener => onEditorEvent('workbenchRebuild', listener),
    onThemeChange: listener => onEditorEvent('themeChange', listener),
    theme: window.EditorTheme,
    events: { on: onEditorEvent, off: offEditorEvent }
  };
})();

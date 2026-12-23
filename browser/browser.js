// dependencies:
// network.js

// Default SVG Globe favicon
const DEFAULT_FAVICON = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%239aa0a6' stroke-width='2'><circle cx='12' cy='12' r='10'/><line x1='2' y1='12' x2='22' y2='12'/><path d='M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z'/></svg>";

// Desktop and mobile identities used by the browser's device emulation mode.
const ANDROID_MOBILE_USER_AGENT = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const IOS_MOBILE_USER_AGENT = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const IPAD_MOBILE_USER_AGENT = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const DEVICE_EMULATION_TOOLBAR_HEIGHT = 38;
const DEVICE_EMULATION_PRESETS = {
  responsive: { deviceId: 'responsive', deviceName: 'Responsive', width: 390, height: 844, deviceScaleFactor: 2, platform: 'android', userAgent: ANDROID_MOBILE_USER_AGENT },
  'iphone-se': { deviceId: 'iphone-se', deviceName: 'iPhone SE', width: 375, height: 667, deviceScaleFactor: 2, platform: 'ios', userAgent: IOS_MOBILE_USER_AGENT },
  'iphone-14-pro': { deviceId: 'iphone-14-pro', deviceName: 'iPhone 14 Pro', width: 393, height: 852, deviceScaleFactor: 3, platform: 'ios', userAgent: IOS_MOBILE_USER_AGENT },
  'pixel-7': { deviceId: 'pixel-7', deviceName: 'Pixel 7', width: 412, height: 915, deviceScaleFactor: 2.625, platform: 'android', userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' },
  'ipad-mini': { deviceId: 'ipad-mini', deviceName: 'iPad mini', width: 768, height: 1024, deviceScaleFactor: 2, platform: 'ios', userAgent: IPAD_MOBILE_USER_AGENT }
};

// Configurable Proxy Settings
const browserQuery = new URLSearchParams(window.location.search);

const BROWSER_SETTINGS_KEY = 'browser.settings';
const BROWSER_BOOKMARKS_KEY = 'browser.bookmarks';
const BROWSER_HISTORY_KEY = 'browser.history';

let appSettings = {
  primaryProxy: (window.WorkerConfig && window.WorkerConfig.proxy) || "",
  fallbackProxy: (typeof window.WorkerConfig?.fallbackProxy === 'string' ? window.WorkerConfig.fallbackProxy.trim() : ''),
  searchEngine: "https://mojeek.com/search?q=",
  useFallback: typeof window.WorkerConfig?.fallbackProxy === 'string' && window.WorkerConfig.fallbackProxy.trim().length > 0,
  obscureURL: true,
  defaultTab: "",
  clearDevToolsOnReload: true,
  autoDownload: false,
  logXMLHttpRequests: false,
  hideBrowserBar: false,
  restoreTabs: true,
  retainDownloads: false,
};

function readBrowserJSON(key) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : null;
  } catch (_) {
    return null;
  }
}

try {
  const saved = readBrowserJSON(BROWSER_SETTINGS_KEY);
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    appSettings = { ...appSettings, ...saved };
  } else {
    const oldEditor = readBrowserJSON('editor.browserSettings');
    const oldBrowser = readBrowserJSON('appSettings');
    const oldBehavior = readBrowserJSON('editor.behaviorSettings');
    const migrated = { ...(oldEditor || {}), ...(oldBrowser || {}) };
    if (oldBehavior && oldBehavior.hideBrowserBar !== undefined) {
      migrated.hideBrowserBar = !!oldBehavior.hideBrowserBar;
    }
    if (migrated.defaultTab === 'https://example.com') migrated.defaultTab = '';
    if (Object.keys(migrated).length) {
      appSettings = { ...appSettings, ...migrated };
      localStorage.setItem(BROWSER_SETTINGS_KEY, JSON.stringify(appSettings));
    }
  }
} catch (_) {}

var browserNetwork = null;
var sharedBrowserNetwork = null;
try {
  if (window.parent && window.parent !== window) {
    sharedBrowserNetwork = window.parent.__sharedBrowserNetwork || null;
  }
} catch (e) {}

browserNetwork = sharedBrowserNetwork || new Network();
window.browserNetwork = browserNetwork;
browserNetwork.addEventListener('socketstart',function(absoluteUrl, protocols) {
  var url;
  try { url = new URL(absoluteUrl); } catch(e) { return; }
});
browserNetwork.addEventListener('socketend',async function(socket, absoluteUrl, protocols) {
  var url;
  try { url = new URL(absoluteUrl); } catch(e) { return; }
});
browserNetwork.addEventListener('websocket',async function(absoluteUrl,data) {
  var url = new URL(absoluteUrl);
});

var primaryProxyEndpoint;
var fallbackProxyEndpoint;
var browserDefaultFallbackEndpoint;
if (browserNetwork.__browserBaseEndpoints) {
  primaryProxyEndpoint = browserNetwork.__browserBaseEndpoints.primary;
  fallbackProxyEndpoint = browserNetwork.__browserBaseEndpoints.fallback;
  browserDefaultFallbackEndpoint = browserNetwork.__browserBaseEndpoints.defaultFallback;
} else {
  primaryProxyEndpoint = new ProxyNetworkEndpoint(appSettings.primaryProxy, appSettings.obscureURL);
  fallbackProxyEndpoint = new ProxyNetworkEndpoint(appSettings.fallbackProxy, appSettings.obscureURL, appSettings.useFallback);
  browserDefaultFallbackEndpoint = new NetworkEndpoint();
  browserDefaultFallbackEndpoint.__browserDefaultFallback = true;
  browserNetwork.appendEndpoint(browserDefaultFallbackEndpoint);
  browserNetwork.appendEndpoint(primaryProxyEndpoint);
  browserNetwork.appendEndpoint(fallbackProxyEndpoint);
  browserNetwork.__browserBaseEndpoints = {
    primary: primaryProxyEndpoint,
    fallback: fallbackProxyEndpoint,
    defaultFallback: browserDefaultFallbackEndpoint
  };
}

function updateNetworkSettings() {
  primaryProxyEndpoint.proxy = appSettings.primaryProxy;
  primaryProxyEndpoint.obscureURL = appSettings.obscureURL;
  fallbackProxyEndpoint.proxy = appSettings.fallbackProxy;
  fallbackProxyEndpoint.obscureURL = appSettings.obscureURL;
  fallbackProxyEndpoint.enabled = appSettings.useFallback;
  browserNetwork.logXMLHttpRequests = !!appSettings.logXMLHttpRequests;
}


window.addEventListener('error', function(e) {
  const error = e?.error;
  const message = error?.stack || error?.message || e?.message || `Script error at ${e?.filename || 'unknown'}:${e?.lineno || 0}`;
  console.error("Uncaught Error: " + message);
});
window.addEventListener('unhandledrejection', function(event) {
  console.error('Unhandled promise rejection:', event?.reason);
});

var bookmarks = [];

function setStorageItem(key,value) {
  try {
    const serialized = JSON.stringify(value);
    if (localStorage.getItem(key) !== serialized) localStorage.setItem(key, serialized);
  } catch (_) {}
}
function getStorageItem(key) {
  try {
    var item = localStorage.getItem(key);
    return item ? JSON.parse(item) : null;
  } catch (_) {
    return null;
  }
}
function normalizeBookmarks(value) {
  return (Array.isArray(value) ? value : []).map(bookmark => ({
    title: typeof bookmark?.title === 'string' ? bookmark.title : String(bookmark?.title || bookmark?.url || ''),
    url: typeof bookmark?.url === 'string' ? bookmark.url : String(bookmark?.url || ''),
    favicon: typeof bookmark?.favicon === 'string' ? bookmark.favicon : DEFAULT_FAVICON,
    faviconUrl: typeof bookmark?.faviconUrl === 'string' ? bookmark.faviconUrl : (typeof bookmark?.url === 'string' ? bookmark.url : '')
  })).filter(bookmark => bookmark.url);
}

const browserSessionStorageKey = 'browser.session.' + encodeURIComponent(browserQuery.get('session') || 'standalone');

const BROWSER_TAB_TRANSFER_TYPE = 'application/x-editor-browser-tab+json';
const EDITOR_WORKSPACE_FILES_TYPE = 'application/x-editor-workspace-files';
const BROWSER_TAB_TRANSFER_CHANNEL = 'editor-browser-tab-transfer-v1';
const browserInstanceId = 'browser-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
const pendingBrowserTabTransfers = new Map();
const receivedBrowserTabTransfers = new Set();
let browserTabTransferChannel = null;

try {
  if (typeof BroadcastChannel === 'function') {
    browserTabTransferChannel = new BroadcastChannel(BROWSER_TAB_TRANSFER_CHANNEL);
    browserTabTransferChannel.addEventListener('message', event => {
      const message = event.data;
      if (!message || message.type !== 'received' || message.sourceInstanceId !== browserInstanceId) return;
      const pending = pendingBrowserTabTransfers.get(message.transferId);
      if (!pending) return;
      pendingBrowserTabTransfers.delete(message.transferId);
      if (pending.timeout) clearTimeout(pending.timeout);
      closeTab(pending.tabId, null, { transferred: true });
    });
  }
} catch (_) {
  browserTabTransferChannel = null;
}

function getExternalBrowserDragUrl(value) {
  const url = String(value || '');
  if (!/^(?:blob|data):/i.test(url)) return url;
  const fragmentIndex = url.indexOf('#');
  return fragmentIndex < 0 ? url : url.slice(0, fragmentIndex);
}

function isTransferableBrowserUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:'
      || url.protocol === 'https:'
      || url.protocol === 'blob:'
      || url.protocol === 'data:'
      || url.protocol === 'file:'
      || (url.protocol === 'about:' && url.href === 'about:blank');
  } catch (_) {
    return false;
  }
}

function createBrowserTabTransfer(tab) {
  if (!tab) return null;
  const rawHistory = Array.isArray(tab.page?.history) ? tab.page.history : [];
  const originalIndex = rawHistory.length
    ? Math.max(0, Math.min(Number.isInteger(tab.page?.historyIndex) ? tab.page.historyIndex : rawHistory.length - 1, rawHistory.length - 1))
    : -1;
  const url = rawHistory[originalIndex] || tab.url;
  if (!isTransferableBrowserUrl(url)) return null;
  const safeEntries = rawHistory.map((value, index) => ({
    url: index === originalIndex && !isTransferableBrowserUrl(value) ? url : value,
    index
  })).filter(entry => isTransferableBrowserUrl(entry.url));
  let currentPosition = safeEntries.findIndex(entry => entry.index === originalIndex);
  if (currentPosition < 0) {
    safeEntries.push({ url, index: originalIndex < 0 ? 0 : originalIndex });
    currentPosition = safeEntries.length - 1;
  }
  const historyStart = Math.max(0, Math.min(safeEntries.length - 200, currentPosition - 100));
  const selectedHistory = safeEntries.slice(historyStart, historyStart + 200);
  const history = selectedHistory.map(entry => entry.url);
  const historyIndex = currentPosition - historyStart;
  if (!isTransferableBrowserUrl(url)) return null;
  return {
    version: 1,
    type: 'browser-tab',
    transferId: 'transfer-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2),
    sourceInstanceId: browserInstanceId,
    sourceTabId: tab.id,
    tab: {
      id: 'tab-' + Math.random().toString(36).slice(2, 11),
      url,
      title: String(tab.title || url).slice(0, 500),
      favicon: typeof tab.favicon === 'string' ? tab.favicon.slice(0, 4096) : DEFAULT_FAVICON,
      deviceEmulation: tab.deviceEmulation && typeof tab.deviceEmulation === 'object' ? { ...tab.deviceEmulation } : null,
      history,
      historyIndex
    }
  };
}

function normalizeBrowserTabTransfer(value, fallbackUrl = '') {
  if (!value || value.version !== 1 || value.type !== 'browser-tab' || !value.tab || typeof value.tab !== 'object') {
    if (!isTransferableBrowserUrl(fallbackUrl)) return null;
    value = {
      version: 1,
      type: 'browser-tab',
      tab: { url: fallbackUrl, title: fallbackUrl, history: [fallbackUrl], historyIndex: 0 }
    };
  }
  const rawTab = value.tab;
  const rawHistory = Array.isArray(rawTab.history) ? rawTab.history : [];
  const requestedIndex = rawHistory.length
    ? Math.max(0, Math.min(Number.isInteger(rawTab.historyIndex) ? rawTab.historyIndex : rawHistory.length - 1, rawHistory.length - 1))
    : -1;
  const currentUrl = rawHistory[requestedIndex] || rawTab.url;
  if (!isTransferableBrowserUrl(currentUrl)) return null;
  const safeEntries = rawHistory.map((item, index) => ({
    url: index === requestedIndex && !isTransferableBrowserUrl(item) ? currentUrl : item,
    index
  })).filter(entry => isTransferableBrowserUrl(entry.url));
  let currentPosition = safeEntries.findIndex(entry => entry.index === requestedIndex);
  if (currentPosition < 0) {
    safeEntries.push({ url: currentUrl, index: requestedIndex < 0 ? 0 : requestedIndex });
    currentPosition = safeEntries.length - 1;
  }
  const historyStart = Math.max(0, Math.min(safeEntries.length - 200, currentPosition - 100));
  const selectedHistory = safeEntries.slice(historyStart, historyStart + 200);
  const history = selectedHistory.map(entry => entry.url);
  const historyIndex = currentPosition - historyStart;
  const url = currentUrl;
  return {
    version: 1,
    type: 'browser-tab',
    transferId: typeof value.transferId === 'string' ? value.transferId.slice(0, 160) : '',
    sourceInstanceId: typeof value.sourceInstanceId === 'string' ? value.sourceInstanceId.slice(0, 160) : '',
    sourceTabId: typeof value.sourceTabId === 'string' ? value.sourceTabId.slice(0, 160) : '',
    tab: {
      id: 'tab-' + Math.random().toString(36).slice(2, 11),
      url,
      title: String(rawTab.title || url).slice(0, 500),
      favicon: typeof rawTab.favicon === 'string' && (/^https?:\/\//i.test(rawTab.favicon) || /^data:image\//i.test(rawTab.favicon))
        ? rawTab.favicon.slice(0, 4096)
        : DEFAULT_FAVICON,
      deviceEmulation: rawTab.deviceEmulation && typeof rawTab.deviceEmulation === 'object'
        ? { ...rawTab.deviceEmulation }
        : null,
      history,
      historyIndex
    }
  };
}

function readEditorWorkspaceFilePaths(dataTransfer) {
  if (!dataTransfer) return null;
  let raw = '';
  try { raw = dataTransfer.getData(EDITOR_WORKSPACE_FILES_TYPE); } catch (_) {}
  if (!raw || raw.length > 262144) return null;
  try {
    const paths = JSON.parse(raw);
    if (!Array.isArray(paths) || !paths.length || paths.length > 500) return null;
    const normalized = [];
    for (const value of paths) {
      if (typeof value !== 'string' || !value.trim() || value.includes('\0')) return null;
      const path = value.replace(/\\/g, '/').replace(/^\/+/, '');
      const parts = path.split('/').filter(Boolean);
      if (!parts.length || parts.some(part => part === '.' || part === '..')) return null;
      normalized.push(parts.join('/'));
    }
    return [...new Set(normalized)];
  } catch (_) {
    return null;
  }
}

function workspaceFileUrl(path) {
  const parts = String(path || '').split('/').filter(Boolean);
  if (!parts.length || parts.some(part => part === '.' || part === '..')) return null;
  return 'file:///' + parts.map(part => encodeURIComponent(part)).join('/');
}

function openWorkspaceFilesInBrowser(paths) {
  let opened = 0;
  for (const path of paths || []) {
    const url = workspaceFileUrl(path);
    if (!url) continue;
    createNewTab(url, true);
    opened++;
  }
  return opened;
}

function readBrowserTabTransfer(dataTransfer) {
  if (!dataTransfer) return null;
  let raw = '';
  try { raw = dataTransfer.getData(BROWSER_TAB_TRANSFER_TYPE); } catch (_) {}
  if (raw) {
    try {
      const transfer = normalizeBrowserTabTransfer(JSON.parse(raw));
      if (transfer) return transfer;
    } catch (_) {}
  }
  let fallbackUrl = '';
  try {
    fallbackUrl = String(dataTransfer.getData('text/uri-list') || '')
      .split(/\r?\n/).find(line => line && !line.startsWith('#')) || '';
  } catch (_) {}
  if (!fallbackUrl) {
    try {
      const plain = String(dataTransfer.getData('text/plain') || '').trim();
      if (isTransferableBrowserUrl(plain)) fallbackUrl = plain;
    } catch (_) {}
  }
  return normalizeBrowserTabTransfer(null, fallbackUrl);
}

function acknowledgeBrowserTabTransfer(transfer) {
  if (!transfer?.transferId || !transfer.sourceInstanceId || !browserTabTransferChannel) return false;
  try {
    browserTabTransferChannel.postMessage({
      type: 'received',
      transferId: transfer.transferId,
      sourceInstanceId: transfer.sourceInstanceId,
      destinationInstanceId: browserInstanceId
    });
    return true;
  } catch (_) {
    return false;
  }
}

function importBrowserTabTransfer(value, options = {}) {
  const transfer = normalizeBrowserTabTransfer(value);
  if (!transfer) throw new Error('The dragged Browser tab does not contain a transferable URL.');
  if (transfer.transferId && receivedBrowserTabTransfers.has(transfer.transferId)) {
    acknowledgeBrowserTabTransfer(transfer);
    return getActiveTab();
  }
  const tab = createNewTab(transfer.tab.url, options.activate !== false, transfer.tab);
  if (transfer.transferId) {
    receivedBrowserTabTransfers.add(transfer.transferId);
    if (receivedBrowserTabTransfers.size > 500) {
      const first = receivedBrowserTabTransfers.values().next().value;
      receivedBrowserTabTransfers.delete(first);
    }
  }
  if (options.acknowledge !== false) acknowledgeBrowserTabTransfer(transfer);
  return tab;
}

function reorderBrowserTab(fromId, toId = null) {
  const fromIndex = tabs.findIndex(tab => tab.id === fromId);
  if (fromIndex < 0) return false;
  let toIndex = toId ? tabs.findIndex(tab => tab.id === toId) : tabs.length - 1;
  if (toIndex < 0 || fromIndex === toIndex) return false;
  const [draggedTab] = tabs.splice(fromIndex, 1);
  tabs.splice(Math.max(0, Math.min(toIndex, tabs.length)), 0, draggedTab);
  saveBrowserState();
  renderTabStrip();
  return true;
}

let historyLog = [];
let tabs = [];
let activeTabId = null;
let closedTabsStack = [];
let contextMenuTarget = null;
let downloads = [];
let downloadId = 0;
const downloadBlobCache = new Map();
let isRestoringBrowserSession = false;
let browserSessionRestoreAttempted = false;
let browserSessionPersistenceEnabled = appSettings.restoreTabs !== false;

const savedBookmarks = getStorageItem(BROWSER_BOOKMARKS_KEY) || getStorageItem('bookmarks');
if (Array.isArray(savedBookmarks)) {
  bookmarks = normalizeBookmarks(savedBookmarks);
  setStorageItem(BROWSER_BOOKMARKS_KEY, bookmarks);
}
const savedHistoryLog = getStorageItem(BROWSER_HISTORY_KEY) || getStorageItem('historyLog');
if (Array.isArray(savedHistoryLog)) historyLog = savedHistoryLog.filter(item => item && typeof item.url === 'string').slice(0, 500);

// Migrate the old single-browser tab list for standalone users. Embedded
// browsers now keep independent sessions, so the old shared list is not
// copied into every project/browser instance.
if (!browserQuery.has('session') && !getStorageItem(browserSessionStorageKey)) {
  const oldTabs = getStorageItem('tabs');
  if (Array.isArray(oldTabs) && oldTabs.length) {
    setStorageItem(browserSessionStorageKey, {
      tabs: oldTabs.filter(tab => tab && typeof tab.url === 'string' && tab.url.trim()).map(tab => ({
        ...tab,
        history: [tab.url],
        historyIndex: 0
      })),
      activeTabId: getStorageItem('activeTab')
    });
  }
}

window.addEventListener('storage', event => {
  if (event.key === BROWSER_SETTINGS_KEY) {
    let next = null;
    try { next = event.newValue ? JSON.parse(event.newValue) : null; } catch (_) {}
    if (next && typeof next === 'object') {
      appSettings = { ...appSettings, ...next };
      browserSessionPersistenceEnabled = appSettings.restoreTabs !== false;
      updateNetworkSettings();
      updateSettings();
      setBrowserChromeHidden(!!appSettings.hideBrowserBar);
    }
  } else if (event.key === BROWSER_BOOKMARKS_KEY) {
    let next = [];
    try { next = event.newValue ? JSON.parse(event.newValue) : []; } catch (_) {}
    bookmarks = normalizeBookmarks(next);
    renderBookmarks();
    updateBookmarkStar();
  } else if (event.key === BROWSER_HISTORY_KEY) {
    let next = [];
    try { next = event.newValue ? JSON.parse(event.newValue) : []; } catch (_) {}
    historyLog = Array.isArray(next) ? next : [];
    renderHistoryLog();
  }
});

function saveBrowserSettings() {
  setStorageItem(BROWSER_SETTINGS_KEY, appSettings);
}
function saveHistoryLog() {
  setStorageItem(BROWSER_HISTORY_KEY, historyLog.slice(0, 500));
}
function getBrowserSessionSnapshot() {
  return {
    tabs: tabs.map(tab => ({
      id: tab.id,
      url: tab.url,
      title: tab.title,
      favicon: tab.favicon,
      deviceEmulation: tab.deviceEmulation ? { ...tab.deviceEmulation } : null,
      history: Array.isArray(tab.page?.history) ? tab.page.history.slice(-200) : [],
      historyIndex: Number.isInteger(tab.page?.historyIndex) ? tab.page.historyIndex : -1
    })),
    activeTabId
  };
}

function saveBrowserState() {
  saveBrowserSettings();
  setStorageItem(BROWSER_BOOKMARKS_KEY, normalizeBookmarks(bookmarks));
  saveHistoryLog();
  browserSessionPersistenceEnabled = appSettings.restoreTabs !== false;
  if (isRestoringBrowserSession || !browserSessionPersistenceEnabled) return;

  const session = getBrowserSessionSnapshot();
  setStorageItem(browserSessionStorageKey, session);

  // Embedded Browser sessions are owned by the Editor workspace layout.
  // Same-origin parent access avoids a message round-trip; standalone Browser
  // instances simply keep their localStorage session.
  if (browserQuery.has('session') && window.parent && window.parent !== window) {
    try {
      const save = window.parent.__editorBrowserSessionSavers?.get(browserQuery.get('session'));
      save?.(session);
    } catch (_) {}
  }
}
function saveDownloadHistory() {
  try {
    setStorageItem('browser.downloads',downloads.filter(d => d.status !== 'downloading').slice(-100).map(d => ({
      id:d.id,url:d.url,name:d.name,status:d.status,progress:d.progress || 0,received:d.received || 0,total:d.total || 0,
      size:d.size || 0,contentType:d.contentType || '',startedAt:d.startedAt,finishedAt:d.finishedAt || 0,error:d.error || '',autoDownloaded:!!d.autoDownloaded
    })));
  } catch(e) {}
}
function loadDownloadHistory() {
  try {
    const saved = getStorageItem('browser.downloads') || getStorageItem('downloads');
    if (!Array.isArray(saved)) return;
    downloads = saved.map(d => ({...d,id:Number(d.id) || 0})).filter(d => d.url && d.id > 0);
    downloadId = downloads.reduce((max,d) => Math.max(max,d.id),0);
  } catch(e) {}
}
function formatDownloadSize(bytes) {
  bytes = Number(bytes) || 0;
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}
function formatDownloadTime(value) {
  try { return new Date(value).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}); } catch(e) { return ''; }
}
const DOWNLOAD_BLOB_DB_NAME = 'editor-browser-downloads';
const DOWNLOAD_BLOB_DB_VERSION = 1;
const DOWNLOAD_BLOB_STORE = 'files';
let downloadBlobDatabasePromise = null;

function openDownloadBlobDatabase(force = false) {
  if ((!force && !appSettings.retainDownloads) || !('indexedDB' in window)) return Promise.resolve(null);
  if (!downloadBlobDatabasePromise) {
    downloadBlobDatabasePromise = new Promise(resolve => {
      let request;
      try {
        request = indexedDB.open(DOWNLOAD_BLOB_DB_NAME, DOWNLOAD_BLOB_DB_VERSION);
      } catch (_) {
        resolve(null);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DOWNLOAD_BLOB_STORE)) {
          db.createObjectStore(DOWNLOAD_BLOB_STORE, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
  }
  return downloadBlobDatabasePromise;
}

async function putPersistentDownloadBlob(id, blob) {
  if (!(blob instanceof Blob) || !appSettings.retainDownloads) return;
  const db = await openDownloadBlobDatabase();
  if (!db) return;
  await new Promise(resolve => {
    try {
      const transaction = db.transaction(DOWNLOAD_BLOB_STORE, 'readwrite');
      transaction.objectStore(DOWNLOAD_BLOB_STORE).put({ id: Number(id), blob });
      transaction.oncomplete = transaction.onerror = transaction.onabort = () => resolve();
    } catch (_) { resolve(); }
  });
}

async function getPersistentDownloadBlob(id) {
  if (!appSettings.retainDownloads) return null;
  const db = await openDownloadBlobDatabase();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const request = db.transaction(DOWNLOAD_BLOB_STORE, 'readonly')
        .objectStore(DOWNLOAD_BLOB_STORE).get(Number(id));
      request.onsuccess = () => resolve(request.result?.blob instanceof Blob ? request.result.blob : null);
      request.onerror = () => resolve(null);
    } catch (_) { resolve(null); }
  });
}

async function clearPersistentDownloadBlobs() {
  const db = await openDownloadBlobDatabase(true);
  if (!db) return;
  await new Promise(resolve => {
    try {
      const transaction = db.transaction(DOWNLOAD_BLOB_STORE, 'readwrite');
      transaction.objectStore(DOWNLOAD_BLOB_STORE).clear();
      transaction.oncomplete = transaction.onerror = transaction.onabort = () => resolve();
    } catch (_) { resolve(); }
  });
}

async function putDownloadCache(id,blob) {
  if (!(blob instanceof Blob)) return;
  downloadBlobCache.set(id,blob);
  await putPersistentDownloadBlob(id,blob);
}
async function getDownloadCache(id) {
  const cached = downloadBlobCache.get(id);
  if (cached) return cached;
  const persisted = await getPersistentDownloadBlob(id);
  if (persisted) downloadBlobCache.set(id,persisted);
  return persisted;
}
async function deleteDownloadCache(id) {
  downloadBlobCache.delete(id);
  const db = await openDownloadBlobDatabase();
  if (!db) return;
  await new Promise(resolve => {
    try {
      const transaction = db.transaction(DOWNLOAD_BLOB_STORE, 'readwrite');
      transaction.objectStore(DOWNLOAD_BLOB_STORE).delete(Number(id));
      transaction.oncomplete = transaction.onerror = transaction.onabort = () => resolve();
    } catch (_) { resolve(); }
  });
}
function getDownloadName(url,filename,response) {
  if (typeof filename === 'string' && filename.trim()) return filename.trim();
  const disposition = response?.headers?.get('content-disposition') || '';
  const match = disposition.match(/filename\*=UTF-8''([^;]+)|filename=(?:"([^"]+)"|([^;]+))/i);
  if (match) {
    const value = (match[1] || match[2] || match[3] || '').trim();
    if (value) {
      try { return decodeURIComponent(value); } catch(e) { return value; }
    }
  }
  for (const candidate of [response?.url,response?.source_url,response?.requested_url,url]) {
    if (!candidate) continue;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === 'data:' || parsed.protocol === 'blob:') continue;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length) {
        const value = decodeURIComponent(parts[parts.length - 1]);
        if (value) return value;
      }
    } catch(e) {}
  }
  for (const candidate of [url,response?.requested_url,response?.source_url,response?.url]) {
    if (!candidate) continue;
    const fragmentMatch = String(candidate).match(/#f=([^&#]+)/i);
    if (fragmentMatch) {
      try { return decodeURIComponent(fragmentMatch[1]); } catch(e) { return fragmentMatch[1]; }
    }
  }
  return 'download';
}
function releaseDownloadPreviewUrl(item) {
  if (!item?._previewUrl) return;
  try { URL.revokeObjectURL(item._previewUrl); } catch(e) {}
  item._previewUrl = null;
}
function createDownloadPreviewIcon(item) {
  const wrap = document.createElement('div');
  wrap.className = 'download-item-icon';
  const contentType = String(item?.contentType || '').toLowerCase();
  if (item?.status === 'failed') {
    wrap.classList.add('text-red-500');
    wrap.innerHTML = '<i class="fa-solid fa-circle-exclamation"></i>';
    return wrap;
  }
  if (contentType.startsWith('image/')) {
    const img = document.createElement('img');
    img.className = 'download-preview-thumb';
    img.alt = '';
    img.loading = 'lazy';
    img.title = 'Image preview';
    wrap.appendChild(img);
    if (item._previewUrl) img.src = item._previewUrl;
    else if (!item._previewLoading && item.status === 'complete') {
      item._previewLoading = true;
      getDownloadCache(item.id).then(blob => {
        if (!(blob instanceof Blob) || !blob.type.startsWith('image/')) return;
        if (!item._previewUrl) item._previewUrl = URL.createObjectURL(blob);
        if (img.isConnected) img.src = item._previewUrl;
      }).catch(() => {}).finally(() => { item._previewLoading = false; });
    }
    return wrap;
  }
  wrap.innerHTML = '<i class="fa-solid fa-file-lines text-[13px]"></i>';
  return wrap;
}
function renderDownloads() {
  const list = document.getElementById('downloads-list');
  const empty = document.getElementById('downloads-empty');
  const badge = document.getElementById('downloads-badge');
  if (!list) return;
  list.innerHTML = '';
  const active = downloads.filter(d => d.status === 'downloading');
  if (badge) { badge.textContent = active.length ? String(active.length) : ''; badge.classList.toggle('hidden',!active.length); }
  if (empty) empty.classList.toggle('hidden',downloads.length > 0);
  downloads.slice().reverse().forEach(d => {
    const row = document.createElement('div');
    row.className = 'download-item';
    if (d.status === 'complete') {
      row.classList.add('cursor-pointer');
      row.title = shouldUseEditorWorkspacePicker()
        ? 'Click to save to the Editor Workspace or drag into a file upload'
        : 'Click to save file or drag into a file upload';
      row.draggable = true;
      row.ondragstart = (e) => {
        e.dataTransfer.effectAllowed = 'copy';
        let token = '';
        const name = d.name || 'download';
        const blob = downloadBlobCache.get(d.id);
        if (blob instanceof Blob) {
          const mimeType = d.contentType || blob.type || 'application/octet-stream';
          try {
            const file = new File([blob],name,{type:mimeType,lastModified:d.finishedAt || Date.now()});
            if (e.dataTransfer.items?.add) e.dataTransfer.items.add(file);
            const bridge = window.parent && window.parent !== window ? window.parent.__editorFileDropBridge : null;
            token = bridge?.register?.(file) || '';
          } catch (_) {}

          // Keep one Blob URL per completed download for the lifetime of this
          // Browser instance. It remains usable when a drop target ignores
          // File items but accepts a link, and repeated drags reuse the URL.
          if (!d._dragBlobUrl) {
            try { d._dragBlobUrl = URL.createObjectURL(blob); } catch (_) {}
          }
          if (d._dragBlobUrl) {
            e.dataTransfer.setData('text/uri-list',d._dragBlobUrl);
            const safeName = name.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
            const safeUrl = d._dragBlobUrl.replace(/&/g,'&amp;').replace(/"/g,'&quot;');
            e.dataTransfer.setData('text/html','<a href="'+safeUrl+'">'+safeName+'</a>');
          }
        }
        e.dataTransfer.setData('application/x-proxy-download',token);
        e.dataTransfer.setData('application/x-proxy-download-id',String(d.id));
        e.dataTransfer.setData('text/plain',name);
      };
      row.onclick = () => saveCachedDownload(d.id);
    }
    const icon = createDownloadPreviewIcon(d);
    if (d.status === 'downloading' && !String(d.contentType || '').toLowerCase().startsWith('image/')) {
      icon.innerHTML = '<i class="fa-solid fa-download"></i>';
    }
    const main = document.createElement('div');
    main.className = 'download-item-main';
    const top = document.createElement('div');
    top.className = 'download-item-top';
    const name = document.createElement('span');
    name.className = 'download-item-name';
    name.title = d.url || d.name;
    name.textContent = d.name || 'Download';
    const status = document.createElement('span');
    status.className = 'download-item-status';
    status.textContent = d.status === 'downloading' ? `${Math.round(d.progress || 0)}%` : d.status === 'failed' ? 'Failed' : formatDownloadTime(d.finishedAt || d.startedAt);
    top.append(name,status);
    const sub = document.createElement('div');
    sub.className = 'download-item-sub';
    sub.textContent = d.status === 'downloading'
      ? `${formatDownloadSize(d.received)}${d.total ? ' / ' + formatDownloadSize(d.total) : ''}`
      : d.status === 'failed'
        ? (d.error || 'Download failed')
        : shouldUseEditorWorkspacePicker()
          ? `${formatDownloadSize(d.size)}${d.autoDownloaded ? ' • Downloaded' : ''} • Click to save to Editor Workspace`
          : d.autoDownloaded
            ? `${formatDownloadSize(d.size)} • Downloaded`
            : `${formatDownloadSize(d.size)} • Click to save`;
    main.append(top,sub);
    if (d.status === 'downloading') {
      const track = document.createElement('div');
      track.className = 'download-progress-track';
      const bar = document.createElement('div');
      bar.className = 'download-progress-bar';
      bar.style.width = `${Math.max(0,Math.min(100,d.progress || 0))}%`;
      track.appendChild(bar);
      main.appendChild(track);
    }
    row.append(icon,main);
    list.appendChild(row);
  });
}
var downloadsOpen = false;
function showDownloads() {
  const panel = document.getElementById('downloads-panel');
  if (!panel) return;
  panel.classList.remove('hidden');
  renderDownloads();
  downloadsOpen = true;
}
function toggleDownloads() {
  const panel = document.getElementById('downloads-panel');
  if (!panel) return;
  panel.classList.toggle('hidden');
  if (!panel.classList.contains('hidden')) renderDownloads();
  downloadsOpen = !downloadsOpen;
}
async function clearDownloads() {
  const removed = downloads.filter(d => d.status !== 'downloading');
  downloads = downloads.filter(d => d.status === 'downloading');
  removed.forEach(releaseDownloadPreviewUrl);
  await Promise.all(removed.map(d => deleteDownloadCache(d.id)));
  saveDownloadHistory();
  renderDownloads();
}
function beginDownload(url,filename) {
  const item = {
    id:++downloadId,url,name:(typeof filename === 'string' && filename) ? filename : 'download',
    status:'downloading',progress:0,received:0,total:0,startedAt:Date.now(),autoDownloaded:false
  };
  downloads.push(item);
  showDownloads();
  return item;
}
async function performDownload(url,filename, options = {}) {
  const saveDirectlyToWorkspace = options.saveToWorkspace === true && shouldUseEditorWorkspacePicker();
  if (saveDirectlyToWorkspace && !getEditorWorkspacePicker()?.saveFile) {
    showToast('The Editor workspace picker is unavailable.','error');
    return null;
  }
  const reusedItem = !saveDirectlyToWorkspace && options.existingItem && downloads.includes(options.existingItem);
  const item = saveDirectlyToWorkspace ? null : (reusedItem ? options.existingItem : beginDownload(url,filename));
  if (reusedItem) {
    item.status = 'downloading';
    item.progress = 0;
    item.received = 0;
    item.total = 0;
    item.error = '';
    renderDownloads();
    showDownloads();
  }
  try {
    const response = await browserNetwork.request(url,undefined,{},'download');
    if (!response || !response.ok) throw new Error(`HTTP error! status: ${response?.status || 0}`);
    const downloadName = getDownloadName(url,filename,response);
    const contentType = response.headers?.get('content-type') || '';
    if (item) {
      item.name = downloadName;
      item.contentType = contentType;
    }
    const total = parseInt(response.headers?.get('content-length') || '0',10) || 0;
    if (item) item.total = total;
    const chunks = [];
    let received = 0;
    if (response.body) {
      const reader = response.body.getReader();
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        if (part.value) {
          chunks.push(part.value);
          received += part.value.byteLength;
        }
        if (item) {
          item.received = received;
          item.progress = total ? received / total * 100 : Math.min(99,Math.max(1,received / (1024 * 1024)));
          renderDownloads();
        }
      }
    } else {
      const buffer = await response.arrayBuffer();
      chunks.push(new Uint8Array(buffer));
      received = buffer.byteLength;
      if (item) {
        item.received = received;
        item.progress = 100;
        renderDownloads();
      }
    }
    const blob = new Blob(chunks,{type:contentType || 'application/octet-stream'});
    if (saveDirectlyToWorkspace) {
      return await saveBlobToEditorWorkspace(blob,{
        suggestedName:downloadName || 'download',
        mimeType:contentType || blob.type || 'application/octet-stream'
      });
    }
    item.size = blob.size;
    item.received = blob.size;
    item.progress = 100;
    item.status = 'complete';
    item.finishedAt = Date.now();
    await putDownloadCache(item.id,blob);
    if (appSettings.autoDownload && options.skipAutoDownload !== true) {
      await saveCachedDownload(item.id,{toDevice:true});
      item.autoDownloaded = true;
    }
    saveDownloadHistory();
    renderDownloads();
    showDownloads();
    return blob;
  } catch(e) {
    if (item) {
      if (reusedItem) {
        // Keep the restored history entry clickable so the user can retry.
        item.status = 'complete';
        item.progress = 100;
        item.received = item.size || 0;
        item.total = item.size || 0;
        item.error = '';
      } else {
        item.status = 'failed';
        item.error = e?.message || String(e);
        item.finishedAt = Date.now();
      }
      saveDownloadHistory();
      renderDownloads();
      showDownloads();
    } else if (e?.name !== 'AbortError') {
      showToast(e?.message || 'Unable to save the file to the Editor workspace.','error');
    }
    throw e;
  }
}

async function getOrRedownloadDownload(item) {
  const cachedBlob = await getDownloadCache(item?.id);
  if (cachedBlob instanceof Blob) return cachedBlob;

  let sourceUrl = null;
  try {
    const rawUrl = String(item?.url || '').trim();
    if (rawUrl) sourceUrl = new URL(rawUrl, window.location.href);
  } catch (_) {}

  if (!item || !sourceUrl || !['http:', 'https:', 'blob:', 'data:'].includes(sourceUrl.protocol)) {
    throw new Error('The cached file is no longer available, and its original URL cannot be redownloaded.');
  }

  try {
    const blob = await performDownload(sourceUrl.href, item.name || 'download', {
      existingItem: item,
      skipAutoDownload: true
    });
    if (blob instanceof Blob) return blob;
  } catch (error) {
    console.warn('Could not redownload browser download from its original URL:', error);
  }

  throw new Error('The cached file is no longer available, and its original URL could not be downloaded again.');
}

async function saveBlobToEditorWorkspace(blob, options = {}) {
  const picker = getEditorWorkspacePicker();
  if (!picker?.saveFile) {
    showToast('The Editor workspace picker is unavailable.','error');
    return null;
  }
  try {
    const saved = await picker.saveFile({
      title:options.title || 'Save to Editor Workspace',
      suggestedName:options.suggestedName || options.name || 'download',
      data:blob,
      mimeType:options.mimeType || blob?.type || 'application/octet-stream'
    });
    if (saved?.savedToDevice) showToast('Saved to device.','success');
    else if (saved) showToast('Saved to Editor Workspace.','success');
    return saved;
  } catch (error) {
    if (error?.name !== 'AbortError') showToast(error?.message || 'Unable to save to the Editor workspace.','error');
    return null;
  }
}

async function saveCachedDownload(id, options = {}) {
  const item = downloads.find(d => d.id === id);
  if (!item || item.status !== 'complete') return;
  let blob;
  try {
    blob = await getOrRedownloadDownload(item);
  } catch (error) {
    showToast(error?.message || 'Unable to restore the downloaded file.','error');
    return;
  }
  if (options.toDevice !== true && shouldUseEditorWorkspacePicker()) {
    return await saveBlobToEditorWorkspace(blob,{
      suggestedName:item.name || 'download',
      mimeType:item.contentType || blob.type || 'application/octet-stream'
    });
  }
  // Auto-downloads and the opt-out setting retain the browser's native device download.
  const blobUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = item.name || 'download';
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(blobUrl),30000);
  }
  return true;
}

let uploadModal = null;
let uploadModalInput = null;
function uploadInputFiles(input,files) {
  if (!input || !files || !files.length) return false;
  try {
    const view = input.ownerDocument?.defaultView || window;
    const dataTransfer = new view.DataTransfer();
    for (const file of files) dataTransfer.items.add(file);
    input.files = dataTransfer.files;
    const EventCtor = view.Event || Event;
    input.dispatchEvent(new EventCtor('input',{bubbles:true}));
    input.dispatchEvent(new EventCtor('change',{bubbles:true}));
    return true;
  } catch(e) {
    console.error('Failed to assign files to upload input:',e);
    return false;
  }
}
function uploadAcceptsFile(input,file) {
  const accept = String(input?.getAttribute?.('accept') || '').trim();
  if (!accept) return true;
  const name = String(file?.name || '').toLowerCase();
  const type = String(file?.type || '').toLowerCase();
  return accept.split(',').map(v => v.trim().toLowerCase()).filter(Boolean).some(token => {
    if (token === '*/*') return true;
    if (token.endsWith('/*')) return type.startsWith(token.slice(0,-1));
    if (token.startsWith('.')) return name.endsWith(token);
    return type === token;
  });
}
function shouldUseEditorWorkspacePicker() {
  try {
    const host = window.parent;
    return host !== window &&
      typeof host.EditorApp?.getWorkspacePicker === 'function' &&
      host.EditorWorkspacePicker?.getUseInBrowser?.() !== false;
  } catch (_) { return false; }
}
function getEditorWorkspacePicker() {
  try {
    const host = window.parent;
    return host?.EditorApp?.getWorkspacePicker?.(window.frameElement?.parentElement) || null;
  } catch (_) { return null; }
}
async function openEditorWorkspaceUploadPicker(input) {
  const picker = getEditorWorkspacePicker();
  if (!picker?.open) return false;
  const files = await picker.open({
    title:'Choose a file',
    accept:input.getAttribute('accept') || '',
    multiple:input.multiple === true,
    capture:input.getAttribute('capture') || undefined,
    directory:input.hasAttribute('webkitdirectory'),
    allowDevice:true
  });
  if (!files?.length) return true;
  const accepted = files.filter(file => uploadAcceptsFile(input,file));
  if (accepted.length !== files.length) {
    showToast('One or more selected files do not match the upload type.','error');
    return true;
  }
  if (!uploadInputFiles(input,input.multiple ? accepted : accepted.slice(0,1))) {
    showToast('Unable to use the selected file.','error');
  }
  return true;
}
let wereDownloadsOpen = false;
function closeUploadPicker() {
  if (!uploadModal) return;
  uploadModal.remove();
  uploadModal = null;
  uploadModalInput = null;
  if (!wereDownloadsOpen) toggleDownloads();
}
async function openUploadPicker(input, openDownloads=true) {
  if (!input || input.disabled) return;
  if (shouldUseEditorWorkspacePicker()) {
    closeUploadPicker();
    await openEditorWorkspaceUploadPicker(input);
    return;
  }
  closeUploadPicker();
  if (openDownloads) {
    wereDownloadsOpen = downloadsOpen;
    showDownloads();
  } else {
    wereDownloadsOpen = true;
  }
  uploadModalInput = input;
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay active';
  overlay.style.zIndex = '20000';
  overlay.style.background = 'rgba(0,0,0,0.7)';
  overlay.style.backdropFilter = 'blur(2px)';
  overlay.style.pointerEvents = 'auto';
  const box = document.createElement('div');
  box.className = 'modal-box';
  box.style.maxWidth = '440px';
  box.style.pointerEvents = 'auto';
  box.style.position = 'relative';
  box.style.zIndex = '20001';
  const header = document.createElement('div');
  header.className = 'flex items-center justify-between p-4 border-b border-gray-700 bg-gray-800';
  const title = document.createElement('h3');
  title.className = 'font-bold text-base flex items-center gap-2 text-indigo-400';
  title.innerHTML = '<i class="fa-solid fa-file-arrow-up"></i> Choose a file';
  const close = document.createElement('button');
  close.className = 'text-gray-400 hover:text-white';
  close.innerHTML = '<i class="fa-solid fa-xmark text-lg"></i>';
  close.onclick = closeUploadPicker;
  header.append(title,close);
  const body = document.createElement('div');
  body.className = 'p-4 flex flex-col gap-3';
  const info = document.createElement('div');
  info.className = 'text-xs text-gray-400';
  const accept = input.getAttribute('accept');
  info.textContent = accept ? `Accepted: ${accept}` : (input.multiple ? 'Multiple files accepted.' : 'Choose one file.');
  const drop = document.createElement('div');
  drop.className = 'border border-dashed border-gray-600 rounded-lg p-6 text-center bg-[#202124] hover:border-indigo-500 transition-colors';
  drop.innerHTML = '<i class="fa-solid fa-cloud-arrow-up text-2xl text-gray-500"></i><div class="mt-2 text-sm text-gray-200">Drop a downloaded file or a file from the editor here</div><div class="mt-1 text-[11px] text-gray-500">or choose a file from this device</div>';
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.className = 'mt-4 block w-full text-xs text-gray-300';
  if (accept) picker.setAttribute('accept',accept);
  if (input.multiple) picker.multiple = true;
  if (input.hasAttribute('capture')) picker.setAttribute('capture',input.getAttribute('capture') || '');
  if (input.hasAttribute('webkitdirectory')) picker.setAttribute('webkitdirectory','');
  picker.onchange = () => {
    const files = Array.from(picker.files || []);
    if (!files.length) return;
    const accepted = files.filter(file => uploadAcceptsFile(input,file));
    if (accepted.length !== files.length) {
      showToast('One or more selected files do not match the upload type.','error');
      return;
    }
    if (uploadInputFiles(input,input.multiple ? accepted : accepted.slice(0,1))) closeUploadPicker();
  };
  drop.addEventListener('dragover',e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; drop.classList.add('border-indigo-500'); });
  drop.addEventListener('dragleave',() => drop.classList.remove('border-indigo-500'));
  drop.addEventListener('drop',async e => {
    e.preventDefault();
    drop.classList.remove('border-indigo-500');

    // Files dragged from the editor's Explorer use a separate transfer type,
    // so ordinary moves within the Explorer remain unaffected.
    const editorToken = e.dataTransfer.getData('application/x-wk-editor-files');
    if (editorToken) {
      try {
        const bridge = window.parent && window.parent !== window
          ? window.parent.__editorFileDropBridge
          : null;
        const payload = await bridge?.take?.(editorToken);
        const draggedFiles = (Array.isArray(payload) ? payload : [payload]).filter(file =>
          file && typeof file.name === 'string' && typeof file.arrayBuffer === 'function'
        );
        if (!draggedFiles.length) {
          throw new Error('The editor file is no longer available. Try dragging it again.');
        }
        const accepted = draggedFiles.filter(file => uploadAcceptsFile(input,file));
        if (accepted.length !== draggedFiles.length) {
          showToast('One or more editor files do not match the upload type.','error');
          return;
        }
        if (uploadInputFiles(input,input.multiple ? accepted : accepted.slice(0,1))) {
          closeUploadPicker();
        }
      } catch (err) {
        showToast(err?.message || 'Unable to use the editor file.','error');
      }
      return;
    }

    const rawId = e.dataTransfer.getData('application/x-proxy-download-id');
    const id = Number(rawId);
    if (!Number.isInteger(id) || id <= 0) return;
    const item = downloads.find(d => d.id === id && d.status === 'complete');
    if (!item) return;
    try {
      const blob = await getOrRedownloadDownload(item);
      const file = new File([blob],item.name || 'download',{type:item.contentType || blob.type || 'application/octet-stream',lastModified:item.finishedAt || Date.now()});
      if (!uploadAcceptsFile(input,file)) {
        showToast(`This file does not match the upload type.`, 'error');
        return;
      }
      if (uploadInputFiles(input,[file])) closeUploadPicker();
    } catch(err) {
      showToast(err?.message || 'Unable to use the downloaded file.','error');
    }
  });
  body.append(info,drop,picker);
  box.append(header,body);
  overlay.appendChild(box);
  uploadModal = overlay;
  document.body.appendChild(overlay);
}
window.addEventListener('keydown',e => { if (e.key === 'Escape' && uploadModal) closeUploadPicker(); });
const cacheMap = {};
var devtoolsHost = document.createElement('div');
devtoolsHost.id = 'devtools-host';
devtoolsHost.className = 'devtools-host';
document.getElementById('main-viewport-area').appendChild(devtoolsHost);
devtoolsHost.style.display = 'contents';
var browserDevTools = new DevTools(devtoolsHost,{cacheMap});
browserDevTools.addEventListener('toast',function(message,type){ showToast(message,type); });
browserDevTools.addEventListener('open-url',function(url,activate){ createNewTab(url,activate); });
browserDevTools.addEventListener('toggle',function(open){
  document.getElementById('btn-devtools')?.classList.toggle('active-toggle',!!open);
});
loadDownloadHistory();


function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `pointer-events-auto px-4 py-2.5 rounded-lg shadow-lg text-xs font-semibold flex items-center gap-2 text-white transition-all transform translate-y-2 opacity-0 duration-200 ${
    type === 'error' ? 'bg-rose-600' : type === 'success' ? 'bg-emerald-600' : 'bg-indigo-600'
  }`;
  toast.innerHTML = `<i class="fa-solid ${type === 'error' ? 'fa-circle-exclamation' : type === 'success' ? 'fa-circle-check' : 'fa-circle-info'}"></i> ${message}`;
  container.appendChild(toast);

  setTimeout(() => { toast.classList.remove('translate-y-2', 'opacity-0'); }, 10);
  setTimeout(() => {
    toast.classList.add('opacity-0', 'translate-y-2');
    setTimeout(() => toast.remove(), 200);
  }, 3000);
}

function openModal(id) {
  if (id === 'settings-modal') updateSettings();
  document.getElementById(id).classList.add('active');
  if (id === 'history-modal') renderHistoryLog();
}

function closeModal(id) {
  document.getElementById(id).classList.remove('active');
}


// Generates DataURIs natively using standard Blob and FileReader from Response
async function createDataUri(response) {
  if (!response) return null;
  try {
    const blob = await response.clone().blob();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        if (response.source_url) cacheMap[response.source_url] = reader.result;

        let defaultName = '';

        // 1. Try checking the Content-Disposition header first
        if (response.headers) {
          const disposition = response.headers.get('content-disposition');
          if (disposition && disposition.includes('filename=')) {
            // Regex handles optional quotes around filenames safely
            const filenameRegex = /filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/;
            const matches = filenameRegex.exec(disposition);
            if (matches && matches[1]) {
              defaultName = matches[1].replace(/['"]/g, '').trim();
            }
          }
        }

        // 2. Fall back to your URL extraction method if header parsing failed
        if (!defaultName && response.source_url) {
          defaultName = getFileNameFromURL(response.source_url,'');
        }

        if (defaultName) defaultName = "#f="+defaultName;

        resolve(reader.result+defaultName);
      }
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  } catch(e) {
    window.logError("DataURI conversion failed: " + e.message);
    return null;
  }
};

async function updateTabMetadata(tab) {
  tab.favicon = DEFAULT_FAVICON;
  tab.faviconUrl = tab.url;
  try {
    const doc = tab.iframe.contentDocument || tab.iframe.contentWindow.document;
    if (!doc) return;

    const titleEl = doc.querySelector('title');
    tab.title = (titleEl && titleEl.textContent.trim()) ? titleEl.textContent.trim() : tab.url;

    let dynamicBaseOrigin = "https://example.com";
    try { dynamicBaseOrigin = new URL(tab.url).origin; } catch(e) {}

    const iconEl = doc.querySelector('link[rel*="icon"]');
    if (iconEl && iconEl.getAttribute('href')) {
      const rawFaviconUrl = iconEl.getAttribute('data-raw-src') || iconEl.getAttribute('href');
      const absFaviconUrl = new URL(rawFaviconUrl, dynamicBaseOrigin).href;
      const file = await tab.page.network.request(absFaviconUrl, dynamicBaseOrigin, {}, 'favicon');
      const icon = file ? await createDataUri(file) : null;
      if (icon) tab.favicon = icon;
    } else {
      tab.favicon = DEFAULT_FAVICON;
    }
  } catch (e) {
    if (!tab.favicon) tab.favicon = DEFAULT_FAVICON;
  }
  renderTabStrip();
  updateBookmarkStar();
  await refreshBookmarkIcon(tab);
}

const menuEl = document.getElementById('custom-context-menu');

let browserChromeFullscreen = !!appSettings.hideBrowserBar || ['1', 'true', 'yes'].includes(String(browserQuery.get('hideBrowserBar') || '').toLowerCase());
let browserChromeRevealTimer = null;

function setBrowserChromeReveal(visible) {
  document.body.classList.toggle('chrome-hover-reveal', visible);
}

function setBrowserChromeHidden(hidden) {
  browserChromeFullscreen = !!hidden;
  appSettings.hideBrowserBar = browserChromeFullscreen;
  document.body.classList.toggle('browser-chrome-fullscreen', browserChromeFullscreen);
  const icon = document.getElementById('btn-browser-fullscreen')?.querySelector('i');
  icon?.classList.toggle('fa-expand', !browserChromeFullscreen);
  icon?.classList.toggle('fa-compress', browserChromeFullscreen);
  const button = document.getElementById('btn-browser-fullscreen');
  if (button) button.title = browserChromeFullscreen ? 'Show Browser Bar' : 'Hide Browser Bar';
  if (!browserChromeFullscreen) setBrowserChromeReveal(false);
}

function toggleBrowserFullscreen() {
  setBrowserChromeHidden(!browserChromeFullscreen);
  saveBrowserState();
  document.body.classList.toggle('browser-chrome-fullscreen', browserChromeFullscreen);
}

function showBrowserBarOnHover() {
  if (!browserChromeFullscreen) return;
  clearTimeout(browserChromeRevealTimer);
  setBrowserChromeReveal(true);
}

function hideBrowserBarAfterHover() {
  if (!browserChromeFullscreen) return;
  clearTimeout(browserChromeRevealTimer);
  browserChromeRevealTimer = setTimeout(() => setBrowserChromeReveal(false), 250);
}

function showBrowserChromeContextMenu(event) {
  event.preventDefault();
  event.stopPropagation();
  showContextMenu(event.clientX, event.clientY, {
    target: event.target,
    tagName: event.target?.tagName || 'DIV',
    linkUrl: null,
    mediaSrc: null,
    rawMediaSrc: null,
    mediaType: null
  });
}

function blockBrowserChromeContextMenu(event) {
  event.preventDefault();
  event.stopPropagation();
  hideContextMenu();
}

function showTabStripContextMenu(event) {
  if (event.target.closest?.('.tab')) return;
  event.preventDefault();
  event.stopPropagation();
  showSimpleContextMenu(event.clientX,event.clientY,[
    {label:'New Tab',shortcut:'Ctrl+T',action:() => createNewTab(getBrowserDefaultTab(),true)},
    {label:'Reopen Closed Tab',shortcut:'Ctrl+Shift+T',disabled:closedTabsStack.length === 0,action:() => restoreClosedTab()}
  ]);
}

function showSimpleContextMenu(clientX,clientY,items) {
  contextMenuTarget = null;
  menuEl.innerHTML = '';
  items.forEach(item => {
    if (item.type === 'separator') {
      const sep = document.createElement('div');
      sep.className = 'menu-separator';
      menuEl.appendChild(sep);
      return;
    }
    const div = document.createElement('div');
    div.className = `menu-item ${item.disabled ? 'disabled' : ''}`;
    const label = document.createElement('span');
    label.textContent = item.label;
    div.appendChild(label);
    if (item.shortcut) {
      const shortcut = document.createElement('span');
      shortcut.className = 'menu-shortcut';
      shortcut.textContent = item.shortcut;
      div.appendChild(shortcut);
    }
    if (!item.disabled) {
      div.onclick = e => {
        e.stopPropagation();
        hideContextMenu();
        item.action();
      };
    }
    menuEl.appendChild(div);
  });
  menuEl.style.display = 'block';
  const menuWidth = menuEl.offsetWidth;
  const menuHeight = menuEl.offsetHeight;
  const posX = clientX + menuWidth > window.innerWidth ? window.innerWidth - menuWidth - 8 : clientX;
  const posY = clientY + menuHeight > window.innerHeight ? window.innerHeight - menuHeight - 8 : clientY;
  menuEl.style.left = `${Math.max(8,posX)}px`;
  menuEl.style.top = `${Math.max(8,posY)}px`;
}

function installBrowserChromeInteractions() {
  ['nav-bar','bookmarks-bar'].forEach(id => {
    const element = document.getElementById(id);
    if (element) element.addEventListener('contextmenu', blockBrowserChromeContextMenu);
  });

  const tabStrip = document.getElementById('tab-strip');
  const tabsList = document.getElementById('tabs-list');
  if (tabStrip) tabStrip.addEventListener('contextmenu', showTabStripContextMenu);
  if (tabsList) tabsList.addEventListener('contextmenu', function(event) {
    if (!event.target.closest?.('.tab')) return;
    showBrowserChromeContextMenu(event);
  });

  const reveal = document.getElementById('browser-chrome-reveal');
  if (reveal) {
    reveal.addEventListener('mouseenter', showBrowserBarOnHover);
    reveal.addEventListener('mouseleave', hideBrowserBarAfterHover);
  }

  ['tab-strip','nav-bar','bookmarks-bar'].forEach(id => {
    const element = document.getElementById(id);
    if (!element) return;
    element.addEventListener('mouseenter', showBrowserBarOnHover);
    element.addEventListener('mouseleave', hideBrowserBarAfterHover);
  });
}

function hideContextMenu() {
  menuEl.style.display = 'none';
  contextMenuTarget = null;
}

function showContextMenu(clientX, clientY, targetInfo) {
  menuEl.style.position = 'fixed';
  menuEl.style.transform = 'none';
  contextMenuTarget = targetInfo;
  const tab = getActiveTab();
  const canBack = tab && tab.page.historyIndex > 0;
  const canForward = tab && tab.page.historyIndex < tab.page.history.length - 1;

  let menuItems = [];

  if (targetInfo.tagName == "CANVAS") {
    const canvas = targetInfo.target;
    menuItems.push({
      label: 'Save Image As...',
      action: () => {
        if (shouldUseEditorWorkspacePicker()) {
          canvas.toBlob(blob => {
            if (!blob) {
              showToast('Unable to export this image.','error');
              return;
            }
            saveBlobToEditorWorkspace(blob,{suggestedName:'canvas-image.png',mimeType:'image/png'});
          },'image/png');
          return;
        }
        const fileName = prompt('Enter file name:', 'canvas-image');
        if (fileName === null) return; // User canceled the prompt

        const sanitizedName = fileName.trim() || 'canvas-image';
        const dataUrl = canvas.toDataURL('image/png');
        const link = document.createElement('a');
        link.download = `${sanitizedName}.png`;
        link.href = dataUrl;
        link.click();
      }
    });
    menuItems.push({
      label: 'Copy Image',
      action: async () => {
        try {
          canvas.toBlob(async (blob) => {
            if (blob) {
              await navigator.clipboard.write([
                new ClipboardItem({ 'image/png': blob })
              ]);
              showToast('Image copied to clipboard!');
            }
          }, 'image/png');
        } catch (err) {
          showToast('Failed to copy image.');
        }
      }
    });
    menuItems.push({ type: 'separator' });
  }

  if (targetInfo.linkUrl) {
    menuItems.push({ label: 'Open Link in New Tab', action: () => createNewTab(targetInfo.linkUrl, true) });
    menuItems.push({ label: 'Open Link in Background Tab', action: () => createNewTab(targetInfo.linkUrl, false) });
    menuItems.push({
      label: 'Copy Link Address',
      action: () => {
        navigator.clipboard.writeText(targetInfo.linkUrl);
        showToast('Link copied to clipboard!');
      }
    });
    menuItems.push({ type: 'separator' });
  }

  if (targetInfo.mediaSrc) {
    const typeName = targetInfo.mediaType || 'Media';
    const targetMediaUrl = targetInfo.rawMediaSrc || targetInfo.mediaSrc;

    menuItems.push({ label: `Open ${typeName} in New Tab`, action: () => createNewTab(targetMediaUrl, true) });
    if (targetInfo.tagName === "IMG") {
      menuItems.push({
        label: 'Save Image As...',
        action: () => {
          const targetMediaUrl = targetInfo.rawMediaSrc || targetInfo.mediaSrc;
          if (!targetMediaUrl) return;
          
          if (shouldUseEditorWorkspacePicker()) {
            // The workspace save dialog supplies the filename and destination;
            // do not create a browser download-history/cache entry for Save As.
            performDownload(targetMediaUrl,undefined,{saveToWorkspace:true}).catch(() => {});
            return;
          }
          let defaultName = getDownloadName(targetMediaUrl,'',null) || 'downloaded-image.png';
          const fileName = prompt('Enter file name:', defaultName);
          if (fileName === null) return;
          const sanitizedName = fileName.trim() || defaultName;
          performDownload(targetMediaUrl,sanitizedName).catch(() => {});
        }
      });
      menuItems.push({
        label: 'Copy Image',
        action: async () => {
          const targetMediaUrl = targetInfo.rawMediaSrc || targetInfo.mediaSrc;
          if (!targetMediaUrl) return;
          try {
            const response = await fetch(targetMediaUrl);
            const blob = await response.blob();
            
            await navigator.clipboard.write([
              new ClipboardItem({ [blob.type]: blob })
            ]);
            showToast('Image copied to clipboard!');
          } catch (err) {
            showToast('Failed to copy image.');
          }
        }
      });
    }
    menuItems.push({
      label: `Copy ${typeName} Address`,
      action: () => {
        navigator.clipboard.writeText(targetMediaUrl);
        showToast(`${typeName} address copied!`);
      }
    });
    menuItems.push({ type: 'separator' });
  }

  menuItems.push({ label: 'Back', disabled: !canBack, action: () => goBack() });
  menuItems.push({ label: 'Forward', disabled: !canForward, action: () => goForward() });
  menuItems.push({ label: 'Reload', shortcut: 'Ctrl+R', action: () => reloadCurrentTab() });
  menuItems.push({ type: 'separator' });

  menuItems.push({ label: 'New Tab', shortcut: 'Ctrl+T', action: () => createNewTab(getBrowserDefaultTab(), true) });
  menuItems.push({ label: 'Reopen Closed Tab', shortcut: 'Ctrl+Shift+T', disabled: closedTabsStack.length === 0, action: () => restoreClosedTab() });
  menuItems.push({ label: 'Close Tab', shortcut: 'Ctrl+W', action: () => { if (activeTabId) closeTab(activeTabId); } });
  menuItems.push({ type: 'separator' });

  // Inspect Element in Right-Click Context Menu
  menuItems.push({
    label: 'Inspect Element',
    shortcut: 'F12 / Ctrl+Shift+I',
    action: () => browserDevTools?.inspect(targetInfo)
  });

  menuEl.innerHTML = '';
  menuItems.forEach(item => {
    if (item.type === 'separator') {
      const sep = document.createElement('div');
      sep.className = 'menu-separator';
      menuEl.appendChild(sep);
    } else {
      const div = document.createElement('div');
      div.className = `menu-item ${item.disabled ? 'disabled' : ''}`;
      div.innerHTML = `<span>${item.label}</span>${item.shortcut ? `<span class="menu-shortcut">${item.shortcut}</span>` : ''}`;
      if (!item.disabled) {
        div.onclick = (e) => {
          e.stopPropagation();
          hideContextMenu();
          item.action();
        };
      }
      menuEl.appendChild(div);
    }
  });

  menuEl.style.display = 'block';
  const menuWidth = menuEl.offsetWidth;
  const menuHeight = menuEl.offsetHeight;
  const posX = (clientX + menuWidth > window.innerWidth) ? window.innerWidth - menuWidth - 8 : clientX;
  const posY = (clientY + menuHeight > window.innerHeight) ? window.innerHeight - menuHeight - 8 : clientY;

  menuEl.style.left = `${posX}px`;
  menuEl.style.top = `${posY}px`;
}

window.addEventListener('click', hideContextMenu);
window.addEventListener('resize', hideContextMenu);

window.__aiBrowserOutput = window.__aiBrowserOutput || [];
function recordAIBrowserOutput(type, args) {
  var safe = [];
  for (var value of (Array.isArray(args) ? args : [args])) {
    try {
      if (value === null || typeof value !== "object") safe.push(value);
      else if (value instanceof Error) safe.push(value.message || String(value));
      else safe.push(JSON.parse(JSON.stringify(value)));
    } catch (_) {
      try { safe.push(String(value)); } catch (_) { safe.push("[unserializable]"); }
    }
  }
  window.__aiBrowserOutput.push({type:type, args:safe, tabId:arguments[2] || null, time:Date.now()});
  if (window.__aiBrowserOutput.length > 300) window.__aiBrowserOutput.splice(0,window.__aiBrowserOutput.length - 300);
}
function isRegisteredPageEmulator(candidate) {
  const id = candidate?.id;
  return typeof id === 'string' && id.length > 0 && window.__pageRegistry?.[id] === candidate;
}

function createNewPage(iframe,parentPage=null) {
  var page = new PageEmulator(iframe,{network:browserNetwork});
  browserDevTools?.runOnPage(page,parentPage);
  page.addEventListener?.('console',function(method,args){ recordAIBrowserOutput(method,args,page.tab?.id || null); });
  page.addEventListener?.('error',function(error,source){ recordAIBrowserOutput('error',[error?.message || String(error || 'Unknown error'),source || ''],page.tab?.id || null); });
  page.rawDocument = '';
  page.processedDocument = '';
  page.interceptEvent('iframe-create',function(obj){
    const iframe = obj?.iframe;
    if (!iframe) return null;

    // A serialized iframe can be re-created as a new DOM node while retaining
    // its data-page-id. Reattach it to the existing PageEmulator instead of
    // creating a second, stale frame context.
    const pageId = iframe.getAttribute?.('data-page-id');
    const attachedPage = iframe.pageEmulator;
    const pageFromId = pageId ? window.__pageRegistry?.[pageId] : null;
    const existing = isRegisteredPageEmulator(attachedPage)
      ? attachedPage
      : (isRegisteredPageEmulator(pageFromId) ? pageFromId : null);
    if (!existing && attachedPage && iframe.pageEmulator === attachedPage) {
      delete iframe.pageEmulator;
    }
    if (existing) {
      existing.iframe = iframe;
      iframe.pageEmulator = existing;
      iframe.usefulHelpers = window.__pageRegistry?.__usefulHelpers;
      if (existing.tab) {
        existing.tab.iframe = iframe;
        existing.tab.frameElement = iframe;
      }
      if (existing.parent !== page || !page.children.includes(existing)) page.addChild(existing);
      browserDevTools?.runOnPage(existing,page);
      return existing;
    }

    var page2 = createNewPage(iframe,page);
    page.addChild(page2);

    page2.setLocation('about:blank',page.location?.origin || 'http://localhost:3000');

    var parentTab = page.tab || null;
    var frameId = 'frame-' + Math.random().toString(36).slice(2,9);

    page2.tab = {
      id: frameId,
      iframe: iframe,
      page: page2,
      subframe: true,
      parentTab: parentTab,
      frameElement: iframe,
      url: 'about:blank',
      title: 'iframe',
    };

    const bindLoad = (element) => {
      if (page2.__browserFrameLoadElement === element) return;
      if (page2.__browserFrameLoadElement && page2.__browserFrameLoadHandler) {
        page2.__browserFrameLoadElement.removeEventListener('load',page2.__browserFrameLoadHandler);
      }
      if (!page2.__browserFrameLoadHandler) {
        page2.__browserFrameLoadHandler = () => {
          if (!page2.tab) return;
          try {
            page2.tab.url = page2.location?.url || page2.tab.url;
          } catch(e) {}
        };
      }
      page2.__browserFrameLoadElement = element;
      element.addEventListener('load',page2.__browserFrameLoadHandler);
    };
    bindLoad(iframe);

    return page2;
  });

  page.interceptEvent('iframe-remove',function(obj){
    const iframe = obj?.iframe;
    const attachedChild = iframe?.pageEmulator;
    if (attachedChild && !isRegisteredPageEmulator(attachedChild) && iframe.pageEmulator === attachedChild) {
      delete iframe.pageEmulator;
    }
    const child = isRegisteredPageEmulator(attachedChild) ? attachedChild : obj?.page;
    if (!isRegisteredPageEmulator(child) || (child.parent !== page && !page.children.includes(child))) return null;

    if (child.__browserFrameLoadElement && child.__browserFrameLoadHandler) {
      child.__browserFrameLoadElement.removeEventListener('load',child.__browserFrameLoadHandler);
      delete child.__browserFrameLoadElement;
      delete child.__browserFrameLoadHandler;
    }

    browserDevTools?.removePage(child);
    child.remove();
    return true;
  });

  page.interceptEvent('embed-create',function(obj){
    if (!obj.embed || obj.embed.__embedFrame) return obj.embed?.__embedFrame || null;

    var embed = obj.embed;

    // The real <embed> remains exactly where the page put it. Do not wrap or
    // reparent it: that can change the replaced element's intrinsic layout
    // size and makes getBoundingClientRect() collapse to 0x0.
    var frame = document.createElement('iframe');
    frame.setAttribute('data-embed-frame','1');
    frame.setAttribute('frameborder','0');
    frame.style.position = 'fixed';
    frame.style.border = '0';
    frame.style.margin = '0';
    frame.style.padding = '0';
    frame.style.background = 'transparent';
    frame.style.zIndex = '2147483646';
    frame.style.display = 'block';
    frame.style.visibility = 'visible';
    frame.style.opacity = '1';

    // Render the emulated document in a separate overlay. The <embed>'s CSS
    // controls its placeholder only; it must not leak visibility/opacity into
    // the renderer, since the renderer is the thing replacing it visually.
    // The embed belongs to an emulated page, so the renderer must live in
    // that same document. Appending it to the editor's document makes the
    // frame invisible/mispositioned because its coordinates are relative to
    // the embedded page's viewport.
    var ownerDocument = embed.ownerDocument || document;
    var ownerWindow = ownerDocument.defaultView || window;
    ownerDocument.body?.appendChild(frame);
    embed.style.opacity = '0';
    embed.style.pointerEvents = 'none';
    embed.__embedFrame = frame;

    function syncBounds(){
      if (!embed.isConnected || !frame.isConnected) return;
      var r = embed.getBoundingClientRect();
      var style = ownerWindow.getComputedStyle ? ownerWindow.getComputedStyle(embed) : null;
      var visible = !style || (style.visibility !== 'hidden' && style.visibility !== 'collapse' && style.display !== 'none');
      frame.style.left = r.left + 'px';
      frame.style.top = r.top + 'px';
      frame.style.width = Math.max(0,r.width) + 'px';
      frame.style.height = Math.max(0,r.height) + 'px';
      frame.style.display = 'block';
      frame.style.visibility = visible ? 'visible' : 'hidden';
      frame.style.opacity = visible ? '1' : '0';
      frame.style.pointerEvents = visible ? 'auto' : 'none';
    }
    embed.__syncEmbedBounds = syncBounds;
    ownerWindow.addEventListener('resize',syncBounds);
    ownerWindow.addEventListener('scroll',syncBounds,true);
    var embedStyleObserver = ownerWindow.MutationObserver ? new ownerWindow.MutationObserver(syncBounds) : null;
    if (embedStyleObserver) {
      embedStyleObserver.observe(embed,{attributes:true,attributeFilter:['style','class','hidden']});
      embed.__embedStyleObserver = embedStyleObserver;
    }
    syncBounds();
    var syncAttempts = 0;
    function retrySync(){
      syncBounds();
      if (++syncAttempts < 120) ownerWindow.requestAnimationFrame?.(retrySync);
    }
    ownerWindow.requestAnimationFrame?.(retrySync);
    ownerWindow.setTimeout?.(syncBounds,0);
    ownerWindow.setTimeout?.(syncBounds,50);

    var page2 = createNewPage(frame,page);
    page.addChild(page2);
    return page2;
  });

  page.interceptEvent('embed-navigate',async function(obj){
    var embed = obj.embed;
    if (!embed) return;

    var frame = embed.__embedFrame;
    var page2 = frame?.pageEmulator;
    if (!page2) {
      page2 = createNewPage(frame,page);
      page.addChild(page2);
    }

    var navigationId = obj.navigationId;
    if (navigationId !== undefined && embed.__embedNavigationId !== navigationId) return;
    if (!obj.src) return;

    var baseUrl = page.location?.url || page.location?.origin || 'http://localhost:3000/';
    var targetUrl;
    try {
      targetUrl = new URL(obj.src,baseUrl);
    } catch(e) {
      return;
    }

    page2.setLocation(targetUrl.href,targetUrl.origin);
    if (page2.tab) page2.tab.url = targetUrl.href;

    const res = await page2.network.request(targetUrl.href,targetUrl.origin,{},'embed');
    if (navigationId !== undefined && embed.__embedNavigationId !== navigationId) return;
    if (!res || !res.ok) return;

    var rawHtml = await window.getDocumentContent(res,targetUrl.href,targetUrl.origin,obj);
    if (navigationId !== undefined && embed.__embedNavigationId !== navigationId) return;

    page2.rawDocument = String(rawHtml || '');
    await page2.setDocument(rawHtml, true, targetUrl.href);
    embed.__syncEmbedBounds?.();
  });

  page.interceptEvent('iframe-navigate',async function(obj){
    const iframe = obj?.iframe;
    if (!iframe) return;

    const registry = window.__pageRegistry;
    const pageId = iframe.getAttribute?.('data-page-id');
    const attachedPage = iframe.pageEmulator;
    let page2 = isRegisteredPageEmulator(attachedPage) ? attachedPage : null;

    if (!page2 && pageId) {
      const pageFromId = registry?.[pageId] || null;
      if (isRegisteredPageEmulator(pageFromId)) page2 = pageFromId;
    }
    if (!page2) {
      const childPage = page.children?.find(child => child?.iframe === iframe) || null;
      if (isRegisteredPageEmulator(childPage)) page2 = childPage;
    }

    if (!page2) {
      if (attachedPage && iframe.pageEmulator === attachedPage) delete iframe.pageEmulator;
      const createdPage = page.sendEvent('iframe-create',{iframe}) || iframe.pageEmulator || null;
      page2 = isRegisteredPageEmulator(createdPage) ? createdPage : null;
    }

    if (!page2) {
      console.error('Could not resolve a PageEmulator for iframe navigation.', iframe);
      return;
    }

    // Restore the emulator association if the iframe DOM node was replaced.
    const needsDevToolsRebind = page2.iframe !== iframe;
    page2.iframe = iframe;
    if (page2.id && iframe.getAttribute?.('data-page-id') !== page2.id) {
      iframe.setAttribute('data-page-id',page2.id);
    }
    iframe.pageEmulator = page2;
    iframe.usefulHelpers = registry?.__usefulHelpers || iframe.usefulHelpers;
    if (page2.tab) {
      page2.tab.iframe = iframe;
      page2.tab.frameElement = iframe;
    }
    if (page2.parent !== page || !page.children.includes(page2)) page.addChild(page2);
    if (needsDevToolsRebind) browserDevTools?.runOnPage(page2,page);

    var navigationId = obj.navigationId;

    if (navigationId !== undefined && iframe.__iframeNavigationId !== navigationId) return;

    if (obj.is_doc) {
      page2.setLocation('about:srcdoc',page.location?.origin || 'http://localhost:3000');
      if (page2.tab) page2.tab.url = 'about:srcdoc';

      page2.rawDocument = String(obj.srcdoc || '');

      if (navigationId !== undefined && iframe.__iframeNavigationId !== navigationId) return;

      await page2.setDocument(obj.srcdoc || '');
      return;
    }

    if (!obj.src) return;

    var baseUrl = page.location?.url || page.location?.origin || 'http://localhost:3000/';
    var targetUrl;

    try {
      targetUrl = new URL(obj.src,baseUrl);
    } catch(e) {
      return;
    }

    const isAboutBlank = targetUrl.protocol === 'about:' && targetUrl.pathname.toLowerCase() === 'blank';
    const inheritedOrigin = isAboutBlank
      ? (page.location?.origin || 'http://localhost:3000')
      : targetUrl.origin;

    page2.setLocation(targetUrl.href,inheritedOrigin);
    if (page2.tab) page2.tab.url = targetUrl.href;

    let res;
    if (isAboutBlank) {
      // about:blank is a local, initially empty document. Its origin is
      // inherited from the creator and it must never enter the network stack.
      res = new Response('', { headers: { 'Content-Type': 'text/html;charset=UTF-8' } });
      res.source_url = targetUrl.href;
    } else if (targetUrl.protocol === 'data:') {
      // Data URLs are local Fetch-scheme resources, not requests for a proxy
      // endpoint. Decode them in the browser shell so their HTML can be
      // installed with the normal PageEmulator runtime interceptor.
      try {
        const serialized = targetUrl.href.slice(0, targetUrl.href.length - targetUrl.hash.length);
        const comma = serialized.indexOf(',', 5);
        if (comma < 0) throw new TypeError('Malformed data URL');

        let metadata = serialized.slice(5, comma);
        const isBase64 = /;base64$/i.test(metadata);
        if (isBase64) metadata = metadata.slice(0, -7);
        if (!metadata) metadata = 'text/plain;charset=US-ASCII';
        else if (metadata.startsWith(';')) metadata = 'text/plain' + metadata;

        const payload = serialized.slice(comma + 1);
        const encoder = new TextEncoder();
        const decoded = [];
        for (let i = 0; i < payload.length;) {
          if (payload[i] === '%' && /^[0-9a-f]{2}$/i.test(payload.slice(i + 1, i + 3))) {
            decoded.push(parseInt(payload.slice(i + 1, i + 3), 16));
            i += 3;
            continue;
          }
          const character = String.fromCodePoint(payload.codePointAt(i));
          decoded.push(...encoder.encode(character));
          i += character.length;
        }

        let body;
        if (isBase64) {
          let encoded = '';
          for (let i = 0; i < decoded.length; i += 0x8000) {
            encoded += String.fromCharCode(...decoded.slice(i, i + 0x8000));
          }
          const binary = atob(encoded.replace(/[\\t\\n\\f\\r ]/g, ''));
          body = Uint8Array.from(binary, character => character.charCodeAt(0));
        } else {
          body = new Uint8Array(decoded);
        }

        res = new Response(body, { headers: { 'Content-Type': metadata } });
        res.source_url = targetUrl.href;
      } catch (error) {
        console.error('Could not decode data URL iframe:', error);
        return;
      }
    } else {
      res = await page2.network.request(targetUrl.href,targetUrl.origin,{},'iframe');
    }

    if (navigationId !== undefined && iframe.__iframeNavigationId !== navigationId) return;
    if (!res || !res.ok) return;

    var rawHtml = await window.getDocumentContent(res,targetUrl.href,targetUrl.origin,obj);

    if (navigationId !== undefined && iframe.__iframeNavigationId !== navigationId) return;

    page2.rawDocument = String(rawHtml || '');
    await page2.setDocument(rawHtml, true, targetUrl.protocol === 'data:' ? targetUrl.href : null);
  });

  page.interceptEvent('hidecontext',async function(){
    window.hideContextMenu();
    if (window.keepAlive) window.keepAlive.start();
  });
  page.interceptEvent('showcontext', function(...args){
    window.showContextMenu(...args);
  });
  page.interceptEvent('keydown', function(e){

    if (e.ctrlKey || e.metaKey) {
      const key = e.key.toLowerCase();
      if (['t', 'w', 'r', 'l', '1', '2', '3', '4', '5', '6', '7', '8', '9'].includes(key) || (e.shiftKey && key === 't')) {
        e.preventDefault();
        window.dispatchEvent(new KeyboardEvent('keydown', {
          key: e.key, code: e.code, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey, bubbles: true
        }));
      }
    }
  });
  page.interceptEvent('navigate', function(url, ...args) {
    const resolved = new URL(url, page.location.url).href;
    const isHistoryStateChange = args.length >= 2 && args[0] === true && (args[1] === false || args[1] === true);
    const replaceHistory = isHistoryStateChange && args[1] === true;

    if (page.tab.subframe) {
      if (isHistoryStateChange) {
        page.tab.url = resolved;
        page.tab.page.history = page.tab.page.history || [];
        if (replaceHistory && page.tab.page.historyIndex >= 0 && page.tab.page.history[page.tab.page.historyIndex]) {
          page.tab.page.history[page.tab.page.historyIndex] = resolved;
        } else {
          page.tab.page.history = page.tab.page.history.slice(0, page.tab.page.historyIndex + 1);
          page.tab.page.history.push(resolved);
          page.tab.page.historyIndex = page.tab.page.history.length - 1;
        }
        return page.tab;
      }
      renderTabContent(page.tab, resolved);
    } else if (isHistoryStateChange) {
      navigateToInTab(page.tab, resolved, true, false, false, replaceHistory);
    } else {
      navigateToInTab(page.tab, resolved, ...args);
    }
    return page.tab;
  });
  page.interceptEvent('open', function(resolved, activateTab) {
    return window.createNewTab(resolved, activateTab).page;
  });
  page.interceptEvent('download', async function(resolved, filename) {
    return await performDownload(resolved,filename || undefined);
  });
  page.interceptEvent('upload', function(input) {
    openUploadPicker(input);
    return true;
  });
  page.addRuntimeInterceptor(function(){
    addEventListener(window, 'click', function(e) {
      sendEvent('hidecontext');
    });

    function enableLongTouchContextMenu(targetElement, duration = 500) {
      let touchTimer = null;
      let isLongPress = false;

      // 1. Handle the start of a touch
      addEventListener(targetElement, 'touchstart', (event) => {
        document.body.style['--webkit']

        // Only track single-finger touches
        if (event.touches.length > 1) return;

        isLongPress = false;

        // Start a timer for the specified duration
        touchTimer = setTimeout(() => {
          isLongPress = true;
          
          // Get touch coordinates for the event position
          const touch = event.touches[0];

          var betterTarget = document.elementFromPoint(touch.clientX, touch.clientY);

          // Create and initialize a standard contextmenu event
          const contextMenuEvent = new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            view: window,
            clientX: touch.clientX,
            clientY: touch.clientY,
            screenX: touch.screenX,
            screenY: touch.screenY,
          });

          // Dispatch the event onto the target element
          betterTarget.dispatchEvent(contextMenuEvent);
        }, duration);
      }, { passive: true });

      // 2. Cancel the timer if the finger moves significantly
      addEventListener(targetElement, 'touchmove', () => {
        if (touchTimer) {
          clearTimeout(touchTimer);
          touchTimer = null;
        }
      }, { passive: true });

      // 3. Clean up and prevent default click actions if it was a long press
      addEventListener(targetElement, 'touchend', (event) => {
        if (touchTimer) {
          clearTimeout(touchTimer);
          touchTimer = null;
        }

        // If it was a long press, prevent native ghost clicks or selection behavior
        if (isLongPress) {
          event.preventDefault();
        }
      });

      // 4. Cancel timer if the touch is interrupted (e.g. system alert pops up)
      addEventListener(targetElement, 'touchcancel', () => {
        if (touchTimer) {
          clearTimeout(touchTimer);
          touchTimer = null;
        }
      });
    }
    enableLongTouchContextMenu(window, 500);

    addEventListener(window, 'contextmenu', function(e) {
      e.preventDefault();

      const link = e.target.closest('a');
      const img = e.target.closest('img');
      const video = e.target.closest('video');
      const audio = e.target.closest('audio');
      let contextX = Number(e.clientX) || 0;
      let contextY = Number(e.clientY) || 0;
      let contextPage = pageEmulator;
      const contextSeen = new Set();
      while (contextPage && !contextSeen.has(contextPage)) {
        contextSeen.add(contextPage);
        const frame = contextPage.iframe;
        if (!frame) break;
        try {
          const rect = frame.getBoundingClientRect();
          contextX += rect.left + (frame.clientLeft || 0);
          contextY += rect.top + (frame.clientTop || 0);
        } catch (err) {}
        contextPage = contextPage.parent && contextPage.parent !== false ? contextPage.parent : null;
      }

      let mediaSrc = null;
      let rawMediaSrc = null;
      let mediaType = null;

      if (img) {
        mediaType = 'Image';
        mediaSrc = img.getAttribute('src') || parseSrcSet(img.getAttribute('srcset')||'')[0]?.url;
        rawMediaSrc = img.getAttribute('data-raw-src') || parseSrcSet(img.getAttribute('data-raw-srcdoc')||'')[0]?.url || mediaSrc;
      } else if (video) {
        mediaType = 'Video';
        const srcEl = video.querySelector('source') || video;
        mediaSrc = srcEl ? srcEl.getAttribute('src') : null;
        rawMediaSrc = srcEl ? (srcEl.getAttribute('data-raw-src') || mediaSrc) : null;
      } else if (audio) {
        mediaType = 'Audio';
        const srcEl = audio.querySelector('source') || audio;
        mediaSrc = srcEl ? srcEl.getAttribute('src') : null;
        rawMediaSrc = srcEl ? (srcEl.getAttribute('data-raw-src') || mediaSrc) : null;
      }

      sendEvent('showcontext',
        contextX,
        contextY,
        {
          target: e.target,
          tagName: e.target.tagName,
          linkUrl: link ? new URL(link.getAttribute('href'), CURRENT_PAGE_URL).href : null,
          mediaSrc: mediaSrc,
          rawMediaSrc: rawMediaSrc ? new URL(rawMediaSrc, CURRENT_PAGE_URL).href : null,
          mediaType: mediaType
        }
      );
    });

    addEventListener(window, 'keydown', function(e) {
      sendEvent('keydown',e);
    });
  });
  return page;
}
// Tie it to a user interaction (like starting a countdown or entering a dashboard)
document.addEventListener('click', () => {
  if (window.keepAlive) window.keepAlive.start();
});

function createNewTab(initialUrl = getBrowserDefaultTab(), activate = true, restoredState = null) {
  initialUrl = normalizeBrowserStartupUrl(initialUrl) || getBrowserDefaultTab();
  const tabId = restoredState?.id || ('tab-' + Math.random().toString(36).substring(2, 9));
  
  const iframe = document.createElement('iframe');
  iframe.id = `iframe-${tabId}`;
  iframe.className = 'tab-iframe';
  iframe.tabIndex = 0;
  document.getElementById('viewport-container').appendChild(iframe);

  var page = createNewPage(iframe);

  const newTab = {
    id: tabId,
    url: initialUrl,
    title: restoredState?.title || initialUrl,
    favicon: restoredState?.favicon || DEFAULT_FAVICON,
    iframe: iframe,
    page: page,
    deviceEmulation: restoredState?.deviceEmulation ? { ...restoredState.deviceEmulation } : null,
  };

  if (restoredState) {
    const savedHistory = Array.isArray(restoredState.history) ? restoredState.history.filter(value => typeof value === 'string' && value) : [];
    page.history = savedHistory.length ? savedHistory : [initialUrl];
    page.historyIndex = Math.max(0, Math.min(Number(restoredState.historyIndex) || 0, page.history.length - 1));
  }

  page.tab = newTab;

  iframe.addEventListener('load', () => {
    try {
      const doc = iframe.contentDocument;
      if (doc && !doc.__editorKeyboardFocusBound) {
        doc.__editorKeyboardFocusBound = true;
        // Focus before emulated project pointerdown handlers can cancel the default action.
        doc.addEventListener('pointerdown', () => {
          try { iframe.contentWindow?.focus(); } catch (_) {}
        }, true);
      }
    } catch (_) {}
    updateTabMetadata(newTab);
    window.dispatchEvent(new CustomEvent('browser-view-refresh'));
  });
  tabs.push(newTab);
  
  if (activate || tabs.length === 1) {
    switchTab(tabId);
  } else {
    renderTabStrip();
  }
  
  navigateToInTab(newTab, initialUrl, !restoredState, true, !!restoredState);
  return newTab;
}

function restoreClosedTab() {
  if (closedTabsStack.length === 0) return;
  const closedTabState = closedTabsStack.pop();
  const newTab = createNewTab(closedTabState.url, true);
  newTab.page.history = closedTabState.history;
  newTab.page.historyIndex = closedTabState.historyIndex;
  updateToolbarUI();
  showToast('Restored closed tab');
}

function switchTab(tabId) {
  activeTabId = tabId;
  tabs.forEach(t => {
    const isTarget = t.id === tabId;
    t.iframe.classList.toggle('active', isTarget);
  });
  applyDeviceEmulation(getActiveTab());

  renderTabStrip();
  updateToolbarUI();
  const active = getActiveTab();
  renderLoadingProgress(active);
  if (active) window.dispatchEvent(new CustomEvent('browser-tab-change',{detail:{tab:active,page:active.page}}));
  if (!isRestoringBrowserSession) saveBrowserState();
}

function closeTab(tabId, event, options = {}) {
  if (event) event.stopPropagation();

  const index = tabs.findIndex(t => t.id === tabId);
  if (index === -1) return;

  const tabToRemove = tabs[index];
  if (tabToRemove._loadingProgressTimer) clearTimeout(tabToRemove._loadingProgressTimer);
  tabToRemove._loadingProgressTimer = null;
  window.dispatchEvent(new CustomEvent('browser-tab-closed',{detail:{tab:tabToRemove,page:tabToRemove.page}}));
  const currentUrl = tabToRemove.page.history[tabToRemove.page.historyIndex] || getBrowserDefaultTab();

  if (!options.transferred) {
    closedTabsStack.push({
      url: currentUrl,
      history: [...tabToRemove.page.history],
      historyIndex: tabToRemove.page.historyIndex
    });
  }

  tabToRemove.page?.remove?.();
  tabToRemove.iframe.remove();
  tabs.splice(index, 1);

  if (tabs.length === 0) {
    createNewTab(getBrowserDefaultTab());
    return;
  }

  if (activeTabId === tabId) {
    const nextActiveIndex = Math.max(0, index - 1);
    switchTab(tabs[nextActiveIndex].id);
  } else {
    renderTabStrip();
  }
  if (!isRestoringBrowserSession) saveBrowserState();
}

function switchTabByIndex(index) {
  if (index >= 0 && index < tabs.length) {
    switchTab(tabs[index].id);
  }
}

function renderLoadingProgress(tab = getActiveTab()) {
  const bar = document.getElementById('loading-progress');
  if (!bar) return;
  const progress = Math.max(0, Math.min(100, Number(tab?._loadingProgress) || 0));
  bar.style.width = progress + '%';
  bar.style.opacity = progress > 0 ? '1' : '0';
}

function updateLoadingProgress(tab, val, navigationId) {
  if (!tab || tab._loadingNavigationId !== navigationId) return;
  if (tab._loadingProgressTimer) clearTimeout(tab._loadingProgressTimer);

  tab._loadingProgress = Math.max(0, Math.min(100, Number(val) || 0));
  if (tab.id === activeTabId) renderLoadingProgress(tab);

  if (tab._loadingProgress >= 100) {
    tab._loadingProgressTimer = setTimeout(() => {
      if (tab._loadingNavigationId !== navigationId) return;
      tab._loadingProgress = 0;
      tab._loadingProgressTimer = null;
      if (tab.id === activeTabId) renderLoadingProgress(tab);
    }, 450);
  }
}

function getActiveTab() {
  return tabs.find(t => t.id === activeTabId);
}

function restoreBrowserSession() {
  if (browserSessionRestoreAttempted) return tabs.length > 0;
  browserSessionRestoreAttempted = true;
  const projectSession = window.__editorBrowserSessionRestoreData;
  if (appSettings.restoreTabs === false && !projectSession) return false;
  window.__editorBrowserSessionRestoreData = null;
  const saved = projectSession && typeof projectSession === 'object'
    ? projectSession
    : getStorageItem(browserSessionStorageKey);
  const savedTabs = Array.isArray(saved?.tabs) ? saved.tabs : [];
  const validTabs = savedTabs.filter(tab => tab && typeof tab.url === 'string' && tab.url.trim()).slice(0, 50);
  if (!validTabs.length) return false;

  isRestoringBrowserSession = true;
  try {
    validTabs.forEach((savedTab, index) => {
      const history = Array.isArray(savedTab.history) ? savedTab.history.filter(value => typeof value === 'string' && value) : [];
      const historyIndex = Math.max(0, Math.min(Number(savedTab.historyIndex) || 0, Math.max(0, history.length - 1)));
      const currentUrl = history[historyIndex] || savedTab.url;
      createNewTab(currentUrl, savedTab.id === saved.activeTabId || (!saved.activeTabId && index === 0), { ...savedTab, history, historyIndex });
    });
    if (saved.activeTabId && tabs.some(tab => tab.id === saved.activeTabId)) switchTab(saved.activeTabId);
    else if (tabs.length) switchTab(tabs[0].id);
  } finally {
    isRestoringBrowserSession = false;
  }
  saveBrowserState();
  return tabs.length > 0;
}

function getDeviceEmulationUserAgent(emulation) {
  return emulation?.userAgent || (emulation?.platform === 'ios' ? (emulation?.deviceId === 'ipad-mini' ? IPAD_MOBILE_USER_AGENT : IOS_MOBILE_USER_AGENT) : ANDROID_MOBILE_USER_AGENT);
}

function getDeviceEmulationConfig(tab = getActiveTab()) {
  return tab?.deviceEmulation && typeof tab.deviceEmulation === 'object' ? tab.deviceEmulation : null;
}

function applyDeviceEmulation(tab = getActiveTab()) {
  // Device settings live on the PageEmulator too, so the sandbox and DevTools
  // see the same values immediately (including orientation changes).
  tabs.forEach(candidate => {
    if (candidate?.page) {
      candidate.page.deviceEmulation = candidate.deviceEmulation?.enabled
        ? { ...candidate.deviceEmulation }
        : null;
    }
  });
  const viewport = document.getElementById('viewport-container');
  if (!viewport) return;
  const active = !!tab && tab.id === activeTabId && !!tab.deviceEmulation?.enabled;
  viewport.classList.toggle('device-emulation-active', active);

  tabs.forEach(candidate => {
    const iframe = candidate?.iframe;
    if (!iframe) return;
    const shouldEmulate = active && candidate === tab;
    iframe.classList.toggle('device-emulated', shouldEmulate);
    if (!shouldEmulate) {
      iframe.style.width = '';
      iframe.style.height = '';
      iframe.style.left = '';
      iframe.style.top = '';
      iframe.style.transform = '';
      iframe.style.transformOrigin = '';
      iframe.style.border = '';
      iframe.style.boxShadow = '';
      iframe.style.background = '';
      return;
    }

    const config = candidate.deviceEmulation;
    const width = Math.max(200, Math.min(1920, Math.round(Number(config.width) || 390)));
    const height = Math.max(240, Math.min(2400, Math.round(Number(config.height) || 844)));
    const viewportWidth = Math.max(1, viewport.clientWidth);
    const viewportHeight = Math.max(1, viewport.clientHeight - DEVICE_EMULATION_TOOLBAR_HEIGHT);
    const fitScale = Math.min(1, Math.max(0.1, (viewportWidth - 48) / width), Math.max(0.1, (viewportHeight - 48) / height));
    const scaleMultiplier = config.scaleMode === '50' ? 0.5 : config.scaleMode === '75' ? 0.75 : 1;
    const scale = fitScale * scaleMultiplier;

    iframe.style.width = width + 'px';
    iframe.style.height = height + 'px';
    iframe.style.left = '50%';
    iframe.style.top = 'calc(50% + ' + (DEVICE_EMULATION_TOOLBAR_HEIGHT / 2) + 'px)';
    iframe.style.transform = 'translate(-50%, -50%) scale(' + scale + ')';
    iframe.style.transformOrigin = 'center center';
    iframe.style.border = '1px solid #7d828c';
    iframe.style.boxShadow = '0 8px 30px rgba(0,0,0,.48)';
    iframe.style.background = '#fff';

    try {
      iframe.contentWindow?.__nativeApplyDeviceEmulation?.({
        width, height,
        deviceScaleFactor: Number(config.deviceScaleFactor) || 1,
        platform: config.platform || 'android',
        deviceId: config.deviceId || 'responsive',
        userAgent: getDeviceEmulationUserAgent(config)
      });
    } catch (_) {}
  });

  const toolbar = document.getElementById('dt-device-toolbar');
  if (toolbar) toolbar.classList.toggle('hidden', !active);
  window.dispatchEvent(new CustomEvent('browser-device-emulation-change', {
    detail: { tabId: tab?.id || null, enabled: active }
  }));
}

function reloadDeviceEmulationPage(tab) {
  if (!tab?.page || tab.page.historyIndex < 0) return Promise.resolve();
  const url = tab.page.history[tab.page.historyIndex];
  if (!url) return Promise.resolve();
  return navigateToInTab(tab, url, false, true, true);
}

window.browserDeviceEmulation = {
  getState() {
    const state = getDeviceEmulationConfig();
    return state ? { ...state, enabled: !!state.enabled } : null;
  },
  toggle() {
    const tab = getActiveTab();
    if (!tab) return Promise.resolve();
    if (!tab.deviceEmulation) {
      tab.deviceEmulation = { ...DEVICE_EMULATION_PRESETS.responsive, enabled: true, scaleMode: 'fit' };
    } else {
      tab.deviceEmulation.enabled = !tab.deviceEmulation.enabled;
    }
    applyDeviceEmulation(tab);
    saveBrowserState();
    return reloadDeviceEmulationPage(tab);
  },
  setPreset(presetId) {
    const tab = getActiveTab();
    const preset = DEVICE_EMULATION_PRESETS[presetId];
    if (!tab || !preset) return Promise.resolve();
    const previousAgent = getDeviceEmulationUserAgent(tab.deviceEmulation);
    const scaleMode = tab.deviceEmulation?.scaleMode || 'fit';
    tab.deviceEmulation = { ...preset, enabled: true, scaleMode };
    applyDeviceEmulation(tab);
    saveBrowserState();
    return previousAgent !== getDeviceEmulationUserAgent(tab.deviceEmulation) ? reloadDeviceEmulationPage(tab) : Promise.resolve();
  },
  setDimensions(width, height) {
    const tab = getActiveTab();
    if (!tab?.deviceEmulation) return;
    const nextWidth = Math.round(Number(width));
    const nextHeight = Math.round(Number(height));
    if (!Number.isFinite(nextWidth) || !Number.isFinite(nextHeight)) return;
    tab.deviceEmulation.width = Math.max(200, Math.min(1920, nextWidth));
    tab.deviceEmulation.height = Math.max(240, Math.min(2400, nextHeight));
    tab.deviceEmulation.deviceId = 'responsive';
    tab.deviceEmulation.deviceName = 'Responsive';
    applyDeviceEmulation(tab);
    saveBrowserState();
  },
  rotate() {
    const tab = getActiveTab();
    if (!tab?.deviceEmulation) return;
    const width = tab.deviceEmulation.width;
    tab.deviceEmulation.width = tab.deviceEmulation.height;
    tab.deviceEmulation.height = width;
    applyDeviceEmulation(tab);
    saveBrowserState();
  },
  setScaleFactor(value) {
    const tab = getActiveTab();
    if (!tab?.deviceEmulation) return;
    const scaleFactor = Number(value);
    if (![1, 2, 2.625, 3].includes(scaleFactor)) return;
    tab.deviceEmulation.deviceScaleFactor = scaleFactor;
    applyDeviceEmulation(tab);
    saveBrowserState();
  },
  setScaleMode(value) {
    const tab = getActiveTab();
    if (!tab?.deviceEmulation) return;
    if (!['fit', '50', '75', '100'].includes(String(value))) return;
    tab.deviceEmulation.scaleMode = String(value);
    applyDeviceEmulation(tab);
    saveBrowserState();
  }
};

window.addEventListener('resize', () => applyDeviceEmulation());

function getTabByIframeWindow(win) {
  return tabs.find(t => t.iframe.contentWindow === win);
}

async function navigateTo(rawUrl, isNewNavigation = true) {
  const activeTab = getActiveTab();
  if (!activeTab) return;
  await navigateToInTab(activeTab, rawUrl, isNewNavigation);
}

async function navigateToInTab(tab, rawUrl, isNewNavigation = true, reloadCurrentTab = true, isReload = false, replaceHistory = false) {
  const startTime = performance.now();
  const hasLoadedDocument = !!tab._hasLoadedDocument;
  let absoluteUrl = rawUrl.trim();
  if (!/^(?:https?:|data:|blob:|file:\/\/)/i.test(absoluteUrl)) {
    absoluteUrl = absoluteUrl.includes('.') && !absoluteUrl.includes(' ') ? 'https://' + absoluteUrl : appSettings.searchEngine + encodeURIComponent(absoluteUrl);
  }

  // Static filesystem endpoints treat their configured mount path as a
  // directory entry. Canonicalize that exact entry to a slash-terminated URL
  // before it becomes the document base URL, so relative resources resolve
  // inside the mount instead of against its parent directory.
  try {
    const requestedUrl = new URL(absoluteUrl);
    const matchingDirectoryEndpoint = browserNetwork.endpoints.find(endpoint =>
      endpoint instanceof StaticEndpoint &&
      endpoint.enabled !== false &&
      endpoint.domain === requestedUrl.origin &&
      endpoint.path !== '/' &&
      requestedUrl.pathname === endpoint.path
    );
    if (matchingDirectoryEndpoint) {
      requestedUrl.pathname += '/';
      absoluteUrl = requestedUrl.href;
    }
  } catch (_) {}

  tab.url = absoluteUrl;

  const isHistoryStateChange = isNewNavigation && !reloadCurrentTab && !isReload;
  if (!isHistoryStateChange) {
    window.dispatchEvent(new CustomEvent('browser-before-reload',{detail:{tab,page:tab.page,isReload:!!isReload,isNavigation:hasLoadedDocument,clearDevTools:hasLoadedDocument && appSettings.clearDevToolsOnReload!==false}}));
    window.dispatchEvent(new CustomEvent('browser-navigation-start',{detail:{tab,page:tab.page,url:absoluteUrl}}));
  }

  if (isNewNavigation) {
    tab.page.history = tab.page.history || [];
    if (replaceHistory && tab.page.historyIndex >= 0 && tab.page.history[tab.page.historyIndex]) {
      tab.page.history[tab.page.historyIndex] = absoluteUrl;
    } else {
      tab.page.history = tab.page.history.slice(0, tab.page.historyIndex + 1);
      tab.page.history.push(absoluteUrl);
      tab.page.historyIndex = tab.page.history.length - 1;
    }

    if (!isHistoryStateChange || !replaceHistory) {
      historyLog.unshift({ url: absoluteUrl, time: new Date().toLocaleTimeString() });
      historyLog = historyLog.slice(0, 500);
      saveHistoryLog();
    }
  }

  if (reloadCurrentTab) {
    const navigationId = (tab._loadingNavigationId || 0) + 1;
    tab._loadingNavigationId = navigationId;
    updateLoadingProgress(tab, 20, navigationId);
    try {
      await renderTabContent(tab, absoluteUrl, progress => updateLoadingProgress(tab, progress, navigationId));
      if (tab._loadingNavigationId !== navigationId) return;
      tab._hasLoadedDocument = true;
      tab.loadTimeMS = Math.floor(performance.now() - startTime);
    } finally {
      // Finish this tab's bar even when the request or document processing fails.
      // A newer navigation supersedes this one and ignores the stale completion.
      updateLoadingProgress(tab, 100, navigationId);
    }
  }

  if (tab.id === activeTabId) {
    updateToolbarUI();
  }
  if (!isRestoringBrowserSession) saveBrowserState();
}

async function getDocumentContent(response, url, origin, page) {
  var rawHtml;
  const contentType = response.headers.get('content-type') || 'text/html';
  const title = getFileNameFromURL(url, "Document")
  const ext = title.split('.').pop().toLowerCase();

  // Handle 7z Archives
  if (contentType.includes("application/x-7z-compressed") || ext === "7z") {
    rawHtml = await get7zGalleryDocument(response, url, origin, page);
  } else if (contentType.includes("text/html") || contentType.includes("application/xhtml+xml")) {
    rawHtml = await response.clone().text();
  } else if (contentType.includes("image/")) {
    rawHtml = `<html>
      <head>
        <title>${title}</title>
      </head>
      <body style="margin:0;background:#1e1e1e;">
        <div style="display:flex;justify-content:center;align-items:center;height:100vh;margin:0;padding:0;">
          <img src="${await createDataUri(response)}" style="max-width:90%;max-height:90%;object-fit:contain;"/>
        </div>
      </body>
    </html>`;
  } else if (contentType.includes("audio/")) {
    rawHtml = `<html>
      <head>
        <title>${title}</title>
      </head>
      <body style="margin:0;background:#1e1e1e;">
        <div style="display:flex;justify-content:center;align-items:center;height:100vh;margin:0;padding:0;">
          <audio controls src="${await createDataUri(response)}"></audio>
        </div>
      </body>
    </html>`;
  } else if (contentType.includes("video/")) {
    rawHtml = `<html>
      <head>
        <title>${title}</title>
      </head>
      <body style="margin:0;background:#1e1e1e;">
        <div style="display:flex;justify-content:center;align-items:center;height:100vh;margin:0;padding:0;">
          <video controls style="max-width:90%;max-height:90%;object-fit:contain;">
            <source src="${await createDataUri(response)}" type="${contentType}">
          </video>
        </div>
      </body>
    </html>`;
  } else {
    rawHtml = `<html>
      <head>
        <title>${title}</title>
      </head>
      <body style="margin:0;background:#1e1e1e;">
        <pre style="font-family:monospace;padding:2px;color:#eeeeee;">${sanitizeHTML(await response.clone().text())}</pre>
      </body>
    </html>`;
  }

  return rawHtml;
}
function sanitizeHTML(text) {
  var div = document.createElement('div');
  div.appendChild(document.createTextNode(text));
  return div.innerHTML;
}
async function get7zGalleryDocument(input, url, origin, page) {
  var iframe = page.iframe;
  function updateProgress(barId, percent, text) {
    if (!iframe) return;
    try {
      const doc = iframe.contentDocument || iframe.contentWindow?.document;
      if (!doc) return;
      const bar = doc.getElementById(barId);
      const label = doc.getElementById(barId + '-text');
      const percentLabel = doc.getElementById(barId.replace('-bar', '-percent'));
      
      const clamped = Math.min(100, Math.max(0, percent));
      if (bar) bar.style.width = `${clamped}%`;
      if (percentLabel) percentLabel.textContent = `${Math.round(clamped)}%`;
      if (label && text) label.textContent = text;
    } catch (e) {}
  }

  if (iframe) {
    const initialLoadingHtml = `<html>
      <head>
        <title>Loading Archive...</title>
      </head>
      <body style="margin:0; background:#1e1e1e; font-family:sans-serif; display:flex; align-items:center; justify-content:center; height:100vh; color:#ffffff;">
        <div style="background:#2a2a2a; padding:30px; border-radius:10px; width:360px; box-shadow:0 4px 10px rgba(0,0,0,0.5);">
          <h3 style="margin-top:0; margin-bottom:20px; font-size:16px; text-align:center;">Processing Archive</h3>
          
          <div style="margin-bottom:18px;">
            <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:6px;">
              <span id="download-bar-text">Connecting...</span>
              <span id="download-percent">0%</span>
            </div>
            <div style="background:#1e1e1e; border-radius:4px; height:8px; overflow:hidden;">
              <div id="download-bar" style="background:#0066cc; width:0%; height:100%; transition:width 0.1s linear;"></div>
            </div>
          </div>

          <div>
            <div style="display:flex; justify-content:space-between; font-size:12px; margin-bottom:6px;">
              <span id="unzip-bar-text">Waiting to extract...</span>
              <span id="unzip-percent">0%</span>
            </div>
            <div style="background:#1e1e1e; border-radius:4px; height:8px; overflow:hidden;">
              <div id="unzip-bar" style="background:#00ff66; width:0%; height:100%; transition:width 0.1s linear;"></div>
            </div>
          </div>
        </div>
      </body>
    </html>`;

    page.setDocument(initialLoadingHtml);
  }

  // 1. Download tracking with precise bytes computation
  let uint8Data;
  if (input instanceof Response) {
    const contentLength = input.headers.get('content-length');
    const totalBytes = contentLength ? parseInt(contentLength, 10) : 0;

    if (totalBytes && input.body) {
      const reader = input.body.getReader();
      let receivedLength = 0;
      let chunks = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        receivedLength += value.length;
        
        const percent = (receivedLength / totalBytes) * 100;
        const mbReceived = (receivedLength / (1024 * 1024)).toFixed(1);
        const mbTotal = (totalBytes / (1024 * 1024)).toFixed(1);
        updateProgress('download-bar', percent, `Downloading (${mbReceived} / ${mbTotal} MB)`);
      }

      uint8Data = new Uint8Array(receivedLength);
      let position = 0;
      for (let chunk of chunks) {
        uint8Data.set(chunk, position);
        position += chunk.length;
      }
    } else {
      updateProgress('download-bar', 50, 'Downloading file...');
      const buffer = await input.arrayBuffer();
      uint8Data = new Uint8Array(buffer);
    }
    const finalSizeMb = (uint8Data.length / (1024 * 1024)).toFixed(1);
    updateProgress('download-bar', 100, `Download complete (${finalSizeMb} MB)`);
  } else {
    updateProgress('download-bar', 100, 'File loaded into memory');
    uint8Data = input instanceof ArrayBuffer ? new Uint8Array(input) : input;
  }

  // 2. Initialize 7z-wasm with stdout interception for real extraction percentages
  await wait(0);
  updateProgress('unzip-bar', 5, 'Initializing runtime...');
  if (!window.SevenZip) {
    let attempts = 0;
    while (!window.SevenZip && attempts < 20) {
      await new Promise(r => setTimeout(r, 200));
      attempts++;
    }
  }
  if (!window.SevenZip) {
    throw new Error("Failed to load 7z-wasm runtime module.");
  }

  updateProgress('unzip-bar', 15, 'Starting WebAssembly engine...');
  await wait(0);
  
  let currentFileExtractionCount = 0;
  const sevenZip = await window.SevenZip({
    print: function(text) {
      // 7-Zip stdout reports live progress strings like " 19% 6 - filename.jpg" or standalone digits
      if (text) {
        const match = text.match(/(\d+)%/);
        if (match) {
          const percentVal = parseInt(match[1], 10);
          // Scale extraction portion between 20% and 95% on the progress bar
          const mappedProgress = 20 + (percentVal * 0.75);
          
          // Clean up the text to show the current file being processed nicely
          let statusText = text.trim();
          if (statusText.length > 35) {
            statusText = 'Extracting: ...' + statusText.slice(-30);
          }
          updateProgress('unzip-bar', mappedProgress, statusText);
        }
      }
    },
    printErr: function(text) {
      // Catch potential warnings/errors silently or handle if needed
    }
  });

  let extractedFiles = [];

  try {
    updateProgress('unzip-bar', 18, 'Writing archive to virtual FS...');
    await wait(0);
    const inputPath = '/input_' + Math.random().toString(36).substring(7) + '.7z';
    const outputDir = '/output_' + Math.random().toString(36).substring(7);

    try {
      sevenZip.FS.mkdir(outputDir);
    } catch (e) {}

    sevenZip.FS.writeFile(inputPath, uint8Data);
    
    updateProgress('unzip-bar', 20, 'Extracting files...');
    await wait(0);
    sevenZip.callMain(['x', inputPath, `-o${outputDir}`, '-y']);

    async function readDirRecursive(dirPath, baseDir = dirPath) {
      const entries = sevenZip.FS.readdir(dirPath);
      let files = [];

      for (const entry of entries) {
        if (entry === '.' || entry === '..') continue;
        const fullPath = `${dirPath}/${entry}`;
        const stats = sevenZip.FS.stat(fullPath);

        if (sevenZip.FS.isDir(stats.mode)) {
          files = files.concat(await readDirRecursive(fullPath, baseDir));
        } else if (sevenZip.FS.isFile(stats.mode)) {
          const relativePath = fullPath.substring(baseDir.length + 1);
          const data = sevenZip.FS.readFile(fullPath);
          files.push({
            name: relativePath,
            path: relativePath,
            data: data,
            isDir: false,
            isDirectory: false
          });
        }
      }
      return files;
    }

    updateProgress('unzip-bar', 96, 'Parsing extracted filesystem...');
    await wait(0);
    extractedFiles = await readDirRecursive(outputDir);

    try {
      sevenZip.FS.unlink(inputPath);
    } catch (e) {}
  } catch (err) {
    console.error('7z extraction failed:', err);
    updateProgress('unzip-bar', 100, 'Extraction failed');
    await wait(0);
  }

  updateProgress('unzip-bar', 100, 'Extraction complete');
  await wait(0);

  try {

  // 3. Generate Gallery HTML
  let galleryItemsHtml = '';

  for (const file of extractedFiles) {
    if (file.isDir || file.isDirectory) continue;

    const fileName = (file.name || file.path).split('/').pop();
    const ext = fileName.split('.').pop().toLowerCase();
    
    let contentHtml = '';
    
    const blob = new File([file.data], fileName, { type: typeof inferMime === 'function' ? inferMime(fileName) : '' });
    const downloadUrl = URL.createObjectURL(blob)+'#f='+fileName;

    if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif'].includes(ext)) {
      contentHtml = `<img src="${downloadUrl}" alt="${fileName}" style="max-width:100%; max-height:180px; object-fit:contain; display:block; margin:auto;" />`;
    } else if (['txt', 'js', 'json', 'html', 'css', 'md', 'log'].includes(ext)) {
      const textDecoder = new TextDecoder();
      const textContent = textDecoder.decode(file.data);
      const safeText = textContent.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      contentHtml = `<pre style="font-family:monospace; font-size:11px; height:180px; overflow:auto; background:#121212; color:#00ff66; padding:8px; margin:0; border-radius:4px;">${safeText}</pre>`;
    } else {
      continue;
    }

    galleryItemsHtml += `
      <div style="background:#2a2a2a; border-radius:8px; padding:12px; display:flex; flex-direction:column; justify-content:space-between; width:220px; box-shadow:0 4px 6px rgba(0,0,0,0.3);">
        <div style="height:180px; display:flex; align-items:center; justify-content:center; overflow:hidden; background:#1e1e1e; border-radius:4px;">
          ${contentHtml}
        </div>
        <div style="margin-top:10px;">
          <p style="color:#ffffff; font-family:sans-serif; font-size:13px; margin:0 0 8px 0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${fileName}">${fileName}</p>
          <a href="${downloadUrl}" download="${fileName}" style="display:block; text-align:center; background:#0066cc; color:#ffffff; text-decoration:none; padding:6px 12px; border-radius:4px; font-family:sans-serif; font-size:12px; font-weight:bold;">
            Download
          </a>
        </div>
      </div>`;
  }

  if (!galleryItemsHtml) {
    galleryItemsHtml = `<p style="color:#888; font-family:sans-serif;">No supported image or text files found in this archive.</p>`;
  }

  return `<html>
    <head>
      <title>Archive Gallery</title>
    </head>
    <body style="margin:0; background:#1e1e1e; padding:20px;">
      <div style="display:flex; flex-wrap:wrap; gap:16px; justify-content:center;">
        ${galleryItemsHtml}
      </div>
    </body>
  </html>`;
  }catch(e) {alert(e.message)}
}


function applyMobileEmulationDocument(html, emulation) {
  if (!emulation?.enabled || typeof html !== 'string') return html;
  const config = {
    width: Math.max(200, Math.min(1920, Math.round(Number(emulation.width) || 390))),
    height: Math.max(240, Math.min(2400, Math.round(Number(emulation.height) || 844))),
    deviceScaleFactor: Number(emulation.deviceScaleFactor) || 1,
    platform: emulation.platform === 'ios' ? 'ios' : 'android',
    deviceId: emulation.deviceId || 'responsive',
    userAgent: getDeviceEmulationUserAgent(emulation)
  };
  const safeConfig = JSON.stringify(config).replace(/</g, '\\u003c');
  const script = '<script data-wk-device-emulation="1">(function(){' +
    'var state=' + safeConfig + ';' +
    'function defineValue(target,key,value){if(!target)return;try{Object.defineProperty(target,key,{configurable:true,get:function(){return value;}});return;}catch(e){}try{Object.defineProperty(target,key,{configurable:true,value:value});}catch(e){}}' +
    'function apply(config){if(!config)return;state=config;var nav=window.navigator;var proto=Object.getPrototypeOf(nav);var ios=config.platform==="ios";' +
      'defineValue(proto,"userAgent",config.userAgent);defineValue(nav,"userAgent",config.userAgent);' +
      'defineValue(proto,"platform",ios?(config.deviceId==="ipad-mini"?"iPad":"iPhone"):"Linux armv8l");defineValue(nav,"platform",ios?(config.deviceId==="ipad-mini"?"iPad":"iPhone"):"Linux armv8l");' +
      'defineValue(nav,"vendor",ios?"Apple Computer, Inc.":"Google Inc.");defineValue(nav,"maxTouchPoints",5);' +
      'defineValue(window,"devicePixelRatio",Number(config.deviceScaleFactor)||1);' +
      'var scr=window.screen;defineValue(scr,"width",Number(config.width)||390);defineValue(scr,"height",Number(config.height)||844);defineValue(scr,"availWidth",Number(config.width)||390);defineValue(scr,"availHeight",Number(config.height)||844);' +
      'var landscape=Number(config.width)>=Number(config.height);if(scr.orientation){defineValue(scr.orientation,"angle",landscape?90:0);defineValue(scr.orientation,"type",landscape?"landscape-primary":"portrait-primary");}' +
      'defineValue(window,"orientation",landscape?90:0);try{if(!("ontouchstart" in window))Object.defineProperty(window,"ontouchstart",{configurable:true,value:null});}catch(e){}' +
      'if(ios){try{Object.defineProperty(nav,"userAgentData",{configurable:true,value:undefined});}catch(e){}}else{' +
        'var androidPlatformVersion=/Android 10/i.test(config.userAgent||"")?"10.0.0":"14.0.0";' +
        'var uaData={brands:[{brand:"Chromium",version:"120"},{brand:"Google Chrome",version:"120"}],mobile:true,platform:"Android",getHighEntropyValues:async function(){return {architecture:"",bitness:"",model:config.deviceId==="pixel-7"?"Pixel 7":"",platform:"Android",platformVersion:androidPlatformVersion,uaFullVersion:"120.0.0.0",fullVersionList:this.brands,mobile:true};}};' +
        'defineValue(nav,"userAgentData",uaData);' +
      '}' +
    '}' +
    'var originalMatchMedia=typeof window.matchMedia==="function"?window.matchMedia.bind(window):null;' +
    'if(originalMatchMedia){window.matchMedia=function(query){var result=originalMatchMedia(query);var q=String(query).toLowerCase();var forced=null;' +
      'if(/\\((any-)?pointer\\s*:\\s*coarse\\)/.test(q)||/\\((any-)?hover\\s*:\\s*none\\)/.test(q))forced=true;' +
      'if(/\\((any-)?pointer\\s*:\\s*fine\\)/.test(q)||/\\((any-)?hover\\s*:\\s*hover\\)/.test(q))forced=false;' +
      'if(forced===null)return result;return new Proxy(result,{get:function(target,key){if(key==="matches")return forced;var value=Reflect.get(target,key,target);return typeof value==="function"?value.bind(target):value;}});};}' +
    'apply(state);window.__nativeApplyDeviceEmulation=function(config){apply(config);' +
      'try{window.dispatchEvent(new Event("resize"));window.dispatchEvent(new Event("orientationchange"));if(window.screen.orientation)window.screen.orientation.dispatchEvent(new Event("change"));}catch(e){}' +
    '};' +
  '})();</script>';
  const viewportMeta = /<meta\b[^>]*\bname\s*=\s*(['"]?)viewport\1/i.test(html)
    ? ''
    : '<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0">';
  const headInsert = viewportMeta + script;
  if (/<head\b[^>]*>/i.test(html)) return html.replace(/<head\b[^>]*>/i, match => match + headInsert);
  if (/<html\b[^>]*>/i.test(html)) return html.replace(/<html\b[^>]*>/i, match => match + '<head>' + headInsert + '</head>');
  return '<html><head>' + headInsert + '</head><body>' + html + '</body></html>';
}

function getFinalNavigationURL(response, requestedUrl) {
  const reportedURL = response?.headers?.get('x-final-url');
  if (reportedURL) {
    try {
      const candidate = new URL(reportedURL, requestedUrl);
      if (candidate.protocol === 'http:' || candidate.protocol === 'https:') return candidate.href;
    } catch (_) {}
  }

  // A direct browser fetch exposes the final URL itself. A proxied fetch does
  // not, so never mistake the configured proxy endpoint for the page URL.
  if (response?.redirected && response?.url) {
    try {
      const candidate = new URL(response.url);
      const proxyOrigins = new Set([appSettings.primaryProxy, appSettings.fallbackProxy]
        .map(value => {
          try { return value ? new URL(value).origin : ''; } catch (_) { return ''; }
        })
        .filter(Boolean));
      if (!proxyOrigins.has(candidate.origin) &&
          (candidate.protocol === 'http:' || candidate.protocol === 'https:')) {
        return candidate.href;
      }
    } catch (_) {}
  }

  return requestedUrl;
}

function syncRedirectedNavigationURL(tab, requestedUrl, finalUrl) {
  if (!tab || !finalUrl || finalUrl === requestedUrl) return false;
  tab.url = finalUrl;

  const page = tab.page;
  if (Array.isArray(page?.history) &&
      Number.isInteger(page.historyIndex) &&
      page.history[page.historyIndex] === requestedUrl) {
    page.history[page.historyIndex] = finalUrl;
  }

  // The history list is newest-first. Update the most recent matching visit
  // rather than adding a second entry for an HTTP redirect.
  const historyEntry = historyLog.find(entry => entry?.url === requestedUrl);
  if (historyEntry) historyEntry.url = finalUrl;
  return true;
}

async function renderTabContent(tab, url, onProgress = null) {
  tab.url = url;
  let origin = "https://example.com";
  try { origin = new URL(url).origin; } catch(e) {}

  const mobileEmulation = tab.deviceEmulation?.enabled ? tab.deviceEmulation : null;
  const requestHeaders = {
    // User-Agent is controlled by the browser shell and cannot be reliably
    // overridden from page Fetch. The proxy Worker consumes this ordinary
    // header and rewrites User-Agent on the outbound request to the target.
    ...(mobileEmulation ? { 'X-WK-Emulated-User-Agent': getDeviceEmulationUserAgent(mobileEmulation) } : {}),
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Referer': origin || 'https://google.com'
  };
  var response = await tab.page.network.request(url, origin, { headers: requestHeaders }, 'page-load');
  onProgress?.(70);
  // Disabled: retrying a failed page load several times added too much delay.
  // for (var i = 0; i < 5 && (!response || !response.ok); i++) {
  //   await wait(i * 1000);
  //   response = await tab.page.network.request(url, origin, { headers: requestHeaders }, 'page-load');
  // }

  if (!response) {
    //tab.iframe.removeAttribute('srcdoc');
    //tab.iframe.src = url;
    tab.iframe.removeAttribute('src');
    tab.iframe.srcdoc = `<div style="font-family: sans-serif; padding: 40px; text-align: center; color: #333;">
      <h2 style="color: #e53e3e;">Proxy Connection Failed</h2>
      <p>Could not load standard URL: <code>${url}</code></p>
      <p style="color: #718096; font-size: 0.9em;">Reason: Most likely blocked</p>
      <button onclick="window.parent.reloadCurrentTab()" style="padding: 8px 16px; background: #5865f2; color: white; border: none; border-radius: 4px; cursor: pointer; margin-top: 10px;">Retry Request</button>
    </div>`;
    return;
  }

  const responseContentType = response instanceof Response
    ? String(response.headers.get('content-type') || '').toLowerCase()
    : '';
  const isHTMLResponseFallback = response instanceof Response &&
    (responseContentType.includes('text/html') || responseContentType.includes('application/xhtml+xml'));
  if (!(response instanceof Response) || (!response.ok && !isHTMLResponseFallback)) {
    tab.iframe.removeAttribute('src');
    tab.iframe.srcdoc = `<div style="font-family: sans-serif; padding: 40px; text-align: center; color: #333;">
      <h2 style="color: #e53e3e;">Proxy Connection Failed</h2>
      <p>Could not load standard URL: <code>${url}</code></p>
      <p style="color: #718096; font-size: 0.9em;">Reason: ${response?.message || 'CORS or Proxy Error'}</p>
      <button onclick="window.parent.reloadCurrentTab()" style="padding: 8px 16px; background: #5865f2; color: white; border: none; border-radius: 4px; cursor: pointer; margin-top: 10px;">Retry Request</button>
    </div>`;
    return;
  }

  const finalUrl = getFinalNavigationURL(response, url);
  let finalOrigin = origin;
  try { finalOrigin = new URL(finalUrl).origin; } catch (_) {}
  syncRedirectedNavigationURL(tab, url, finalUrl);
  origin = finalOrigin;

  const contentType = String(response.headers.get('content-type') || '').toLowerCase();
  const contentDisposition = String(response.headers.get('content-disposition') || '').toLowerCase();
  const isPdfResponse = contentType.split(';', 1)[0].trim() === 'application/pdf' &&
    !contentDisposition.includes('attachment');

  // Let the actual browser render PDFs. The browser's native PDF plugin is
  // bypassed by the HTML emulator, so expose the fetched PDF as a Blob URL
  // and navigate the tab iframe directly to it instead of turning it into
  // an emulated srcdoc document.
  if (isPdfResponse) {
    try {
      const pdfBlob = await response.blob();
      const typedPdfBlob = pdfBlob.type.toLowerCase() === 'application/pdf'
        ? pdfBlob
        : new Blob([pdfBlob], { type: 'application/pdf' });
      const pdfUrl = URL.createObjectURL(typedPdfBlob);
      if (tab._pdfObjectUrl) {
        try { URL.revokeObjectURL(tab._pdfObjectUrl); } catch (_) {}
      }
      tab._pdfObjectUrl = pdfUrl;
      tab.page.rawDocument = '';
      tab.page.processedDocument = '';
      tab.page.setLocation(finalUrl, finalOrigin);
      tab.iframe.removeAttribute('srcdoc');
      tab.iframe.src = pdfUrl;
      tab._hasLoadedDocument = true;
      onProgress?.(100);
      window.dispatchEvent(new CustomEvent('browser-document-ready', {
        detail: { tab, page: tab.page, rawDocument: '', processedDocument: '', url: finalUrl, contentType: 'application/pdf' }
      }));
      return;
    } catch (error) {
      console.warn('[Browser] Native PDF rendering failed; falling back to the regular document error path.', error);
    }
  }

  if (tab._pdfObjectUrl) {
    try { URL.revokeObjectURL(tab._pdfObjectUrl); } catch (_) {}
    tab._pdfObjectUrl = null;
  }

  tab.page.rawDocument = '';
  tab.page.processedDocument = '';
  try {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
      tab.page.rawDocument = await response.clone().text();
    }
  } catch(e) {}

  var rawHtml = await getDocumentContent(response, finalUrl, finalOrigin, tab.page);
  onProgress?.(90);
  if (mobileEmulation && (response.headers.get('content-type') || '').includes('text/html')) {
    rawHtml = applyMobileEmulationDocument(rawHtml, mobileEmulation);
  }
  tab.page.setLocation(finalUrl, finalOrigin);
  await tab.page.setDocument(rawHtml);
  tab.page.processedDocument = rawHtml;
  window.dispatchEvent(new CustomEvent('browser-document-ready',{detail:{tab,page:tab.page,rawDocument:tab.page.rawDocument,processedDocument:rawHtml,url:finalUrl}}));
}


function goBack() {
  const tab = getActiveTab();
  if (tab && tab.page.historyIndex > 0) {
    tab.page.historyIndex--;
    navigateToInTab(tab, tab.page.history[tab.page.historyIndex], false);
  }
}

function goForward() {
  const tab = getActiveTab();
  if (tab && tab.page.historyIndex < tab.page.history.length - 1) {
    tab.page.historyIndex++;
    navigateToInTab(tab, tab.page.history[tab.page.historyIndex], false);
  }
}

async function updateTabMetadata(tab) {
  try {
    const doc = tab.iframe.contentDocument || tab.iframe.contentWindow.document;
    if(doc) {
      const t = doc.querySelector('title');
      tab.title = t ? t.textContent : tab.url;
      const i = doc.querySelector('link[rel*="icon"]');
      if (i && i.href) tab.favicon = i.href;
    }
  } catch(e) {}
  renderTabStrip();
  await refreshBookmarkIcon(tab);
}

function reloadCurrentTab() {
  const tab = getActiveTab();
  if (tab && tab.page.historyIndex >= 0) {
    if (appSettings.clearDevToolsOnReload !== false) {
      try { browserDevTools?.clearForReload(tab.page); } catch(e) {}
    }
    navigateToInTab(tab, tab.page.history[tab.page.historyIndex], false, true, true);
  }
}

function handleUrlSubmit(e) {
  e.preventDefault();
  let inputUrl = document.getElementById('url-bar').value.trim();
  if (inputUrl) navigateTo(inputUrl, true);
}

function renderTabStrip() {
  const container = document.getElementById('tabs-list');
  if (!container) return;
  container.innerHTML = '';

  if (!container.__browserTabDropBound) {
    container.__browserTabDropBound = true;
    container.addEventListener('dragover', event => {
      const types = Array.from(event.dataTransfer?.types || []);
      const hasWorkspaceFiles = types.includes(EDITOR_WORKSPACE_FILES_TYPE);
      const hasTransfer = types.includes(BROWSER_TAB_TRANSFER_TYPE) || types.includes('text/uri-list');
      if (!hasTransfer && !hasWorkspaceFiles) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = hasWorkspaceFiles ? 'copy' : 'move';
    });
    container.addEventListener('drop', event => {
      const workspaceFiles = readEditorWorkspaceFilePaths(event.dataTransfer);
      if (workspaceFiles) {
        event.preventDefault();
        event.stopPropagation();
        openWorkspaceFilesInBrowser(workspaceFiles);
        return;
      }
      const transfer = readBrowserTabTransfer(event.dataTransfer);
      if (!transfer) return;
      event.preventDefault();
      event.stopPropagation();
      const target = event.target.closest('.tab');
      if (transfer.sourceInstanceId === browserInstanceId && transfer.sourceTabId) {
        reorderBrowserTab(transfer.sourceTabId, target?.dataset.tabId || null);
        return;
      }
      importBrowserTabTransfer(transfer);
    });
  }

  tabs.forEach(tab => {
    const tabEl = document.createElement('div');
    tabEl.className = 'tab ' + (tab.id === activeTabId ? 'active' : '');
    tabEl.draggable = true;
    tabEl.dataset.tabId = tab.id;
    tabEl.onclick = () => {
      if (!tabEl._wasDragged) switchTab(tab.id);
      tabEl._wasDragged = false;
    };
    tabEl.onauxclick = event => {
      if (event.button === 1) closeTab(tab.id, event);
    };
    tabEl.addEventListener('dragstart', event => {
      tabEl._wasDragged = true;
      const transfer = createBrowserTabTransfer(tab);
      event.dataTransfer.effectAllowed = 'move';
      if (transfer) {
        try { event.dataTransfer.setData(BROWSER_TAB_TRANSFER_TYPE, JSON.stringify(transfer)); } catch (_) {}
        const externalUrl = getExternalBrowserDragUrl(transfer.tab.url);
        try { event.dataTransfer.setData('text/uri-list', externalUrl + '\r\n'); } catch (_) {}
        try { event.dataTransfer.setData('text/plain', externalUrl); } catch (_) {}
        if (transfer.transferId && browserTabTransferChannel) {
          const timeout = setTimeout(() => pendingBrowserTabTransfers.delete(transfer.transferId), 60000);
          pendingBrowserTabTransfers.set(transfer.transferId, { tabId: tab.id, timeout });
        }
      } else {
        const externalUrl = getExternalBrowserDragUrl(tab.url);
        try { event.dataTransfer.setData('text/uri-list', externalUrl + '\r\n'); } catch (_) {}
        try { event.dataTransfer.setData('text/plain', externalUrl); } catch (_) {}
      }
      tabEl.classList.add('dragging');
    });
    tabEl.addEventListener('dragend', () => {
      tabEl.classList.remove('dragging');
      setTimeout(() => { tabEl._wasDragged = false; }, 0);
    });

    const favicon = document.createElement('img');
    favicon.className = 'tab-favicon';
    favicon.alt = 'icon';
    favicon.src = tab.favicon || DEFAULT_FAVICON;
    favicon.onerror = () => { favicon.src = DEFAULT_FAVICON; };
    const title = document.createElement('span');
    title.className = 'tab-title';
    title.title = tab.title || tab.url || '';
    title.textContent = tab.title || tab.url || '';
    const close = document.createElement('span');
    close.className = 'tab-close';
    close.textContent = '✕';
    close.onclick = event => closeTab(tab.id, event);
    tabEl.append(favicon, title, close);
    container.appendChild(tabEl);
  });
}
function updateToolbarUI() {
  const tab = getActiveTab();
  if (!tab) return;

  const currentUrl = tab.page.history[tab.page.historyIndex] || '';
  document.getElementById('url-bar').value = currentUrl;

  const iconEl = document.getElementById('protocol-icon');
  if (currentUrl.startsWith('https://')) {
    iconEl.className = 'fa-solid fa-lock protocol-icon';
  } else if (currentUrl.startsWith('http://')) {
    iconEl.className = 'fa-solid fa-lock-open protocol-icon http';
  } else {
    iconEl.className = 'fa-solid fa-cube protocol-icon local';
  }

  document.getElementById('btn-back').disabled = tab.page.historyIndex <= 0;
  document.getElementById('btn-forward').disabled = tab.page.historyIndex >= tab.page.history.length - 1;

  renderTabStrip();
  updateBookmarkStar();
}

function showBookmarkContextMenu(event,index) {
  const bookmark = bookmarks[index];
  if (!bookmark) return;
  event.preventDefault();
  event.stopPropagation();
  showSimpleContextMenu(event.clientX,event.clientY,[
    {label:'Open',action:() => navigateTo(bookmark.url,true)},
    {label:'Open in New Tab',action:() => createNewTab(bookmark.url,true)},
    {label:'Open in Background Tab',action:() => createNewTab(bookmark.url,false)},
    {type:'separator'},
    {label:'Rename',action:() => {
      const title = prompt('Bookmark name:',bookmark.title || bookmark.url);
      if (title === null) return;
      const value = title.trim();
      if (!value) return;
      bookmark.title = value;
      renderBookmarks();
      saveBrowserState();
    }},
    {label:'Edit URL',action:() => {
      const url = prompt('Bookmark URL:',bookmark.url);
      if (url === null) return;
      const value = url.trim();
      if (!value) return;
      bookmark.url = value;
      bookmark.favicon = DEFAULT_FAVICON;
      bookmark.faviconUrl = bookmark.url;
      renderBookmarks();
      saveBrowserState();
      refreshBookmarkIcon(getActiveTab(),true);
      refreshAllBookmarkIcons();
    }},
    {label:'Copy Link Address',action:() => navigator.clipboard.writeText(bookmark.url)},
    {type:'separator'},
    {label:'Remove Bookmark',action:() => {
      bookmarks.splice(index,1);
      renderBookmarks();
      updateBookmarkStar();
      saveBrowserState();
    }}
  ]);
}

function renderBookmarks() {
  const container = document.getElementById('bookmarks-list');
  if (!container) return;
  const bar = document.getElementById('bookmarks-bar');
  container.innerHTML = '';
  if (bar) bar.style.display = bookmarks.length ? '' : 'none';
  bookmarks.forEach((bm,index) => {
    const btn = document.createElement('button');
    btn.className = 'bookmark-btn';
    btn.draggable = true;
    btn.dataset.bookmarkIndex = index;
    const img = document.createElement('img');
    img.className = 'bookmark-favicon';
    img.width = 14;
    img.height = 14;
    img.src = bm.favicon || DEFAULT_FAVICON;
    img.onerror = () => { img.onerror = null; img.src = DEFAULT_FAVICON; };
    img.alt = '';
    const label = document.createElement('span');
    label.textContent = bm.title || bm.url;
    btn.append(img,label);
    btn.onclick = () => navigateTo(bm.url, true);
    btn.oncontextmenu = e => showBookmarkContextMenu(e,index);
    btn.ondragstart = e => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain',String(index));
      btn.classList.add('dragging');
    };
    btn.ondragend = () => btn.classList.remove('dragging');
    btn.ondragover = e => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    };
    btn.ondrop = e => {
      e.preventDefault();
      e.stopPropagation();
      const from = Number(e.dataTransfer.getData('text/plain'));
      const to = index;
      if (!Number.isInteger(from) || from === to || from < 0 || from >= bookmarks.length) return;
      const [moved] = bookmarks.splice(from,1);
      bookmarks.splice(from < to ? to - 1 : to,0,moved);
      renderBookmarks();
      saveBrowserState();
    };
    container.appendChild(btn);
  });
  container.ondragover = e => e.preventDefault();
  container.ondrop = e => {
    e.preventDefault();
    const from = Number(e.dataTransfer.getData('text/plain'));
    if (!Number.isInteger(from) || from < 0 || from >= bookmarks.length) return;
    const [moved] = bookmarks.splice(from,1);
    bookmarks.push(moved);
    renderBookmarks();
    saveBrowserState();
  };
}

async function refreshBookmarkIcon(tab, force=false) {
  if (!tab?.url) return;
  const bm = bookmarks.find(b => b.url === tab.url);
  if (!bm) return;
  try {
    if (!force && tab.faviconUrl === tab.url && typeof tab.favicon === 'string' && tab.favicon && tab.favicon !== DEFAULT_FAVICON) {
      bm.favicon = tab.favicon;
      bm.faviconUrl = tab.url;
      renderBookmarks();
      saveBrowserState();
      return;
    }
    const doc = tab.iframe?.contentDocument || tab.iframe?.contentWindow?.document || null;
    let iconUrl = '';
    if (doc) {
      const iconEl = doc.querySelector('link[rel*="icon"]');
      if (iconEl) iconUrl = iconEl.getAttribute('data-raw-src') || iconEl.getAttribute('href') || '';
    }
    let baseUrl = tab.url;
    try { baseUrl = new URL(tab.url).href; } catch(e) {}
    let origin = 'https://example.com';
    try { origin = new URL(baseUrl).origin; } catch(e) {}
    if (!iconUrl) iconUrl = new URL('/favicon.ico',baseUrl).href;
    else iconUrl = new URL(iconUrl,baseUrl).href;

    if (tab.faviconUrl === tab.url && tab.favicon === DEFAULT_FAVICON && !iconUrl) {
      bm.favicon = DEFAULT_FAVICON;
      bm.faviconUrl = bm.url;
      renderBookmarks();
      saveBrowserState();
      return;
    }
    if (!force && bm.favicon && bm.favicon !== DEFAULT_FAVICON && bm.faviconUrl === bm.url) return;
    const file = await tab.page?.network?.request(iconUrl,origin,{},'bookmark-favicon');
    const icon = file ? await createDataUri(file) : null;
    if (icon) {
      bm.favicon = icon;
      bm.faviconUrl = bm.url;
    } else {
      bm.favicon = DEFAULT_FAVICON;
      bm.faviconUrl = bm.url;
    }
  } catch(e) {
    bm.favicon = bm.favicon && bm.faviconUrl === bm.url ? bm.favicon : DEFAULT_FAVICON;
    bm.faviconUrl = bm.url;
  }
  renderBookmarks();
  saveBrowserState();
}

window.refreshBookmarkIcon = refreshBookmarkIcon;
window.refreshAllBookmarkIcons = refreshAllBookmarkIcons;

async function refreshAllBookmarkIcons(force=false) {
  const active = getActiveTab();
  for (const bm of bookmarks) {
    const tab = tabs.find(t => t.url === bm.url) || (active?.url === bm.url ? active : null);
    if (tab) await refreshBookmarkIcon(tab,force);
    else if (force || !bm.favicon) {
      try {
        const url = new URL(bm.url);
        const file = await browserNetwork.request(new URL('/favicon.ico',url).href,url.origin,{},'bookmark-favicon');
        const icon = file ? await createDataUri(file) : null;
        if (icon) bm.favicon = icon;
      } catch(e) {}
      if (!bm.favicon) bm.favicon = DEFAULT_FAVICON;
    }
  }
  renderBookmarks();
  saveBrowserState();
}

function updateBookmarkStar() {
  const tab = getActiveTab();
  const star = document.getElementById('bookmark-star');
  if (!tab || !star) return;
  
  const isBookmarked = bookmarks.some(b => b.url === tab.url);
  star.className = isBookmarked ? 'fa-solid fa-star text-yellow-400' : 'fa-regular fa-star text-gray-400';
}

function toggleBookmarkCurrent() {
  const tab = getActiveTab();
  if (!tab) return;

  const idx = bookmarks.findIndex(b => b.url === tab.url);
  if (idx >= 0) {
    bookmarks.splice(idx, 1);
    showToast('Removed from bookmarks');
  } else {
    bookmarks.push({ title: tab.title || tab.url, url: tab.url, favicon: tab.favicon || DEFAULT_FAVICON, faviconUrl: tab.url });
    showToast('Added to bookmarks!', 'success');
    refreshBookmarkIcon(tab,true);
  }
  renderBookmarks();
  updateBookmarkStar();
}

function renderHistoryLog() {
  const container = document.getElementById('history-log-list');
  container.innerHTML = '';
  if (historyLog.length === 0) {
    container.innerHTML = '<div class="text-xs text-gray-500 italic p-2">No browsing history recorded yet.</div>';
    return;
  }
  historyLog.forEach(item => {
    const div = document.createElement('div');
    div.className = 'p-2 bg-gray-800 border border-gray-700 rounded flex justify-between items-center text-xs hover:bg-gray-750 cursor-pointer';
    div.innerHTML = `<span class="truncate text-indigo-300 font-mono">${item.url}</span> <span class="text-gray-500 text-[10px]">${item.time}</span>`;
    div.onclick = () => {
      navigateTo(item.url, true);
      closeModal('history-modal');
    };
    container.appendChild(div);
  });
}

function clearHistoryLog() {
  historyLog = [];
  saveHistoryLog();
  renderHistoryLog();
  showToast('Browsing history cleared');
}

function updateSettings() {
  const configuredFallbackProxy = typeof window.WorkerConfig?.fallbackProxy === 'string' ? window.WorkerConfig.fallbackProxy.trim() : '';
  if (configuredFallbackProxy && !appSettings.fallbackProxy) { appSettings.fallbackProxy = configuredFallbackProxy; appSettings.useFallback = true; }
  appSettings.primaryProxy = String(appSettings.primaryProxy || window.WorkerConfig?.proxy || '');
  document.getElementById('setting-default-tab').value = appSettings.defaultTab || '';
  document.getElementById('setting-restore-tabs').checked = appSettings.restoreTabs !== false;
  document.getElementById('setting-retain-downloads').checked = appSettings.retainDownloads === true;
  document.getElementById('setting-proxy-url').value = appSettings.primaryProxy;
  document.getElementById('setting-fallback-proxy-url').value = appSettings.fallbackProxy;
  document.getElementById('setting-search-engine').value = appSettings.searchEngine;
  document.getElementById('setting-fallback-enable').checked = appSettings.useFallback;
  document.getElementById('setting-obscure-url').checked = appSettings.obscureURL;
  document.getElementById('setting-clear-devtools-reload').checked = appSettings.clearDevToolsOnReload;
  document.getElementById('setting-autodownload').checked = appSettings.autoDownload;
  document.getElementById('setting-log-xhr').checked = !!appSettings.logXMLHttpRequests;
  updateNetworkSettings();
}

function saveSettings() {
  appSettings.defaultTab = document.getElementById('setting-default-tab').value.trim();
  appSettings.restoreTabs = document.getElementById('setting-restore-tabs').checked;
  const wasRetainingDownloads = appSettings.retainDownloads === true;
  appSettings.retainDownloads = document.getElementById('setting-retain-downloads').checked;
  if (wasRetainingDownloads && !appSettings.retainDownloads) clearPersistentDownloadBlobs();
  appSettings.primaryProxy = document.getElementById('setting-proxy-url').value.trim();
  appSettings.fallbackProxy = document.getElementById('setting-fallback-proxy-url').value;
  appSettings.searchEngine = document.getElementById('setting-search-engine').value;
  appSettings.useFallback = document.getElementById('setting-fallback-enable').checked;
  appSettings.obscureURL = document.getElementById('setting-obscure-url').checked;
  appSettings.clearDevToolsOnReload = document.getElementById('setting-clear-devtools-reload').checked;
  appSettings.autoDownload = document.getElementById('setting-autodownload').checked;
  appSettings.logXMLHttpRequests = document.getElementById('setting-log-xhr').checked;
  saveBrowserState();
  setBrowserChromeHidden(appSettings.hideBrowserBar);
  updateNetworkSettings();
  closeModal('settings-modal');
  showToast('Settings updated', 'success');
}

// Browser embedding/startup contract.
// Standalone pages use ?start=...; the editor uses ?defer=1 so the runtime
// endpoint can be installed before the first navigation.
let browserStartupDeferred = browserQuery.get('defer') === '1' || browserQuery.get('defer') === 'true';

function normalizeBrowserStartupUrl(url) {
  const value = String(url ?? '').trim();
  if (!value) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || /^(?:data|blob):/i.test(value)) return value;
  if (value.includes('.') && !value.includes(' ')) return 'https://' + value;
  return value;
}

function getBrowserDefaultTab() {
  return normalizeBrowserStartupUrl(appSettings.defaultTab)
    || normalizeBrowserStartupUrl(window.__browserFallbackDefaultTab)
    || normalizeBrowserStartupUrl(browserQuery.get('default'))
    || 'https://example.com';
}

function getStartupUrl() {
  return normalizeBrowserStartupUrl(browserQuery.get('start')) || getBrowserDefaultTab();
}

function setBrowserDefaultTab(url) {
  const normalized = normalizeBrowserStartupUrl(url) || 'https://example.com';
  window.__browserFallbackDefaultTab = normalized;
  return getBrowserDefaultTab();
}

async function loadBrowserURL(url = getBrowserDefaultTab(), activate = true) {
  if (!tabs.length && restoreBrowserSession()) return getActiveTab();
  const normalized = normalizeBrowserStartupUrl(url) || getBrowserDefaultTab();
  let tab = getActiveTab();
  if (!tab) tab = createNewTab(normalized, activate);
  else await navigateToInTab(tab, normalized, true);
  return tab;
}

window.getStartupUrl = getStartupUrl;
window.getBrowserDefaultTab = getBrowserDefaultTab;
window.setBrowserDefaultTab = setBrowserDefaultTab;
window.setBrowserChromeHidden = setBrowserChromeHidden;
window.loadBrowserURL = loadBrowserURL;
window.importBrowserTab = (transfer, options = {}) => importBrowserTabTransfer(transfer, options);
window.getBrowserSessionSnapshot = getBrowserSessionSnapshot;
window.setBrowserSessionRestoreData = function(session) {
  if (browserSessionRestoreAttempted || tabs.length) return false;
  window.__editorBrowserSessionRestoreData = session && typeof session === 'object' ? session : null;
  return true;
};
window.hasSavedBrowserSession = function() {
  const injected = window.__editorBrowserSessionRestoreData;
  if (appSettings.restoreTabs === false && !injected) return false;
  const saved = injected || getStorageItem(browserSessionStorageKey);
  return Array.isArray(saved?.tabs) && saved.tabs.some(tab => tab && typeof tab.url === 'string' && tab.url.trim());
};
window.getAIBrowserOutput = function(options={}) {
  var records = window.__aiBrowserOutput || [];
  var tabId = options.tabId || null;
  var out = tabId ? records.filter(function(x){ return x.tabId === tabId; }) : records;
  return out.slice(-(Number(options.limit) || 100));
};
window.clearAIBrowserOutput = function(){ window.__aiBrowserOutput = []; };

function aiSerializeValue(value, depth=0, seen=new WeakSet()) {
  if (value === undefined) return '[undefined]';
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return String(value) + 'n';
  if (typeof value === 'function') return String(value);
  if (depth > 3) return '[Object]';
  if (typeof value === 'object') {
    if (seen.has(value)) return '[Circular]';
    seen.add(value);
    try {
      if (value.outerHTML) return String(value.outerHTML).slice(0, 30000);
      if (Array.isArray(value)) return value.slice(0, 100).map(v => aiSerializeValue(v, depth + 1, seen));
      const out = {};
      for (const key of Object.keys(value).slice(0, 100)) {
        try { out[key] = aiSerializeValue(value[key], depth + 1, seen); } catch (_) { out[key] = '[Unreadable]'; }
      }
      return out;
    } finally { seen.delete(value); }
  }
  return String(value);
}

window.getAIBrowserTabs = function() {
  return tabs.map((tab, index) => ({
    id: tab.id,
    index,
    active: tab.id === activeTabId,
    title: String(tab.title || ''),
    url: String(tab.url || tab.page?.history?.[tab.page.historyIndex] || '')
  }));
};
window.openAIBrowserTab = function(url, activate=true) {
  return createNewTab(String(url || getBrowserDefaultTab()), activate !== false)?.id || null;
};
window.switchAIBrowserTab = function(tabId) {
  const tab = tabs.find(t => t.id === tabId);
  if (!tab) throw new Error('Browser tab not found: ' + tabId);
  switchTab(tab.id);
  return {id:tab.id,title:tab.title,url:tab.url,active:true};
};
window.navigateAIBrowserTab = async function(tabId, url) {
  const tab = tabs.find(t => t.id === tabId) || getActiveTab();
  if (!tab) throw new Error('No browser tab is available.');
  await navigateToInTab(tab, String(url || ''), true);
  return {id:tab.id,title:tab.title,url:tab.url};
};
window.closeAIBrowserTab = function(tabId) {
  const tab = tabs.find(t => t.id === tabId);
  if (!tab) throw new Error('Browser tab not found: ' + tabId);
  closeTab(tab.id);
  return {closed:tab.id};
};
window.reloadAIBrowserTab = async function(tabId) {
  const tab = tabs.find(t => t.id === tabId) || getActiveTab();
  if (!tab) throw new Error('No browser tab is available.');
  await navigateToInTab(tab, tab.url || getBrowserDefaultTab(), false, true, true);
  return {id:tab.id,url:tab.url,reloaded:true};
};
window.getAIBrowserHTML = function(tabId, maxChars=100000) {
  const tab = tabs.find(t => t.id === tabId) || getActiveTab();
  if (!tab?.iframe?.contentDocument?.documentElement) throw new Error('Browser tab has no rendered document yet.');
  const doc = tab.iframe.contentDocument;
  const serializer = tab.iframe.contentWindow?.__serializePublicElement;
  const html = String(typeof serializer === 'function' ? serializer(doc.documentElement, true) : (doc.documentElement.outerHTML || ''));
  const limit = Math.max(1000, Math.min(500000, Number(maxChars) || 100000));
  return {id:tab.id,url:tab.url,title:tab.title,html:html.slice(0,limit),truncated:html.length>limit,totalLength:html.length};
};
window.runAIBrowserConsole = async function(tabId, code) {
  const tab = tabs.find(t => t.id === tabId) || getActiveTab();
  if (!tab?.page?.runCommand) throw new Error('Browser tab console is not available.');
  const text = String(code || '').trim();
  if (!text) throw new Error('Console command is empty.');
  const result = await tab.page.runCommand(text);
  return {id:tab.id,code:text,value:aiSerializeValue(result?.value),result:aiSerializeValue(result)};
};

setBrowserChromeHidden(browserChromeFullscreen);

// Global Key Bindings Handler (F12, DevTools, Ctrl Shortcuts)
installBrowserChromeInteractions();

window.addEventListener('keydown', function(e) {
  if (e.key === 'F11') {
    e.preventDefault();
    toggleBrowserFullscreen();
    return;
  }
  if (e.ctrlKey || e.metaKey) {
    const key = e.key.toLowerCase();
    if (e.shiftKey && key === 't') { e.preventDefault(); restoreClosedTab(); return; }
    if (key === 't' && !e.shiftKey) { e.preventDefault(); createNewTab(getBrowserDefaultTab(), true); return; }
    if (key === 'w') { e.preventDefault(); if (activeTabId) closeTab(activeTabId); return; }
    if (key === 'r') { e.preventDefault(); reloadCurrentTab(); return; }
    if (key === 'l') { e.preventDefault(); const b = document.getElementById('url-bar'); b.focus(); b.select(); return; }
    if (key >= '1' && key <= '9') { e.preventDefault(); switchTabByIndex(key === '9' ? tabs.length - 1 : parseInt(key, 10) - 1); return; }
  }
});

async function initializeDeployment() {
  const d = window.__deploymentConfig;
  if (!d?.repo) return;
  const parsed = new URL(d.repo);
  if (parsed.hostname !== 'github.com') throw new Error('Deployment repository must be a GitHub repository.');
  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length < 2) throw new Error('Invalid GitHub deployment repository.');
  const owner = parts[0], repo = parts[1].replace(/\.git$/,'');
  let fs = null;
  const downloadRevision = async ref => {
    const archiveUrl = `https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zip/${encodeURIComponent(ref).replace(/%2F/g,'/')}`;
    const archive = await browserNetwork.request(archiveUrl, undefined, {}, 'deployment');
    if (!archive?.ok) throw new Error('GitHub deployment download failed.');
    return await FileSystem.create(new File([await archive.blob()], `${repo}.zip`, {type:'application/zip'}), {sync:false});
  };
  fs = await downloadRevision(d.commit && d.commit !== 'latest' ? d.commit : (d.branch || 'main'));
  let meta = {}, run = {};
  try { meta = JSON.parse(fs.readFileSync('.editor/project.json','utf8') || '{}'); } catch (_) {}
  try { run = JSON.parse(fs.readFileSync('.editor/config.json','utf8') || '{}'); } catch (_) {}
  const saved = meta.deployment && typeof meta.deployment === 'object' ? meta.deployment : {};
  if (d.commit !== 'latest' && !d.commit && saved.commit) {
    fs = await downloadRevision(saved.commit);
    try { meta = JSON.parse(fs.readFileSync('.editor/project.json','utf8') || '{}'); } catch (_) {}
    try { run = JSON.parse(fs.readFileSync('.editor/config.json','utf8') || '{}'); } catch (_) {}
  }
  const usePeerServer = d.peerServer === null ? !!(meta.deployment?.usePeerServer) : !!d.peerServer;
  let peerEndpoint = null;
  if (usePeerServer) {
    try { peerEndpoint = new PeerEndpoint(); }
    catch (e) { console.warn('Peer network unavailable:', e); }
  }
  const target = d.url || saved.url || `${run.domain || 'http://localhost:3000'}${run.path || '/'}`;
  const targetUrl = new URL(target);
  const rootfolder = String(run.rootfolder || '/').replace(/^\/+|\/+$/g,'');
  const runfile = '/' + String(run.runfile || '/index.html').replace(/^\/+/, '');
  let endpoint;
  if (run.serverType === 'node') {
    const emulator = new NodeEmulator({domain:targetUrl.origin, rootfolder, pathPrefix:targetUrl.pathname === '/' ? '/' : targetUrl.pathname.replace(/\/$/,''), filesystem:fs, fileSystemSync:false, network:browserNetwork, env:{NODE_ENV:'production',USER:'browser_user'}});
    endpoint = emulator.endpoint;
    if (run.nodeCommand) await emulator.terminalCommand(run.nodeCommand);
    const ready = await emulator.waitForServer?.(10000,50);
    if (ready === false) throw new Error('Node deployment did not create a listening server.');
  } else {
    endpoint = new StaticEndpoint({domain:targetUrl.origin, path:targetUrl.pathname === '/' ? '/' : targetUrl.pathname.replace(/\/$/,''), rootfolder, runfile, source:fs});
    await endpoint.loading;
  }
  browserNetwork.prependEndpoint(endpoint);
  if (usePeerServer && peerEndpoint) {
    const layer = String(d.peerLayer || meta.peerLayer || 'peer').trim() || 'peer';
    const server = await ensurePeerServer(targetUrl.origin, async()=>endpoint, {peerLayer:layer});
    window.__deploymentPeerServer = server;
    browserNetwork.prependEndpoint(peerEndpoint);
  }
  window.__browserFallbackDefaultTab = targetUrl.href;
}

const startupTab = getStartupUrl();
if (window.__deploymentConfig) {
  (async()=>{try { await initializeDeployment(); if (!browserStartupDeferred && !restoreBrowserSession()) createNewTab(startupTab || getBrowserDefaultTab()); } catch(e) { console.error(e); document.title='Deployment Error'; const el=document.createElement('pre'); el.textContent=String(e?.stack||e); el.style.cssText='padding:24px;color:#ddd;background:#111;white-space:pre-wrap;font:13px monospace'; document.body.appendChild(el); }} )();
} else if (!browserStartupDeferred) {
  const hasExplicitStart = !!browserQuery.get('start');
  if (!(hasExplicitStart && !browserQuery.has('session')) && !restoreBrowserSession()) {
    createNewTab(startupTab || getBrowserDefaultTab());
  } else if (hasExplicitStart && !browserQuery.has('session')) {
    createNewTab(startupTab || getBrowserDefaultTab());
  }
}
renderBookmarks();
refreshAllBookmarkIcons();
updateToolbarUI();

function inferMime(name) {
  if (name == "LICENSE") return "text/plain";
  const ext = name.split('.').pop()?.toLowerCase();
  const map = {
    'txt':'text/plain',
    'md':'text/markdown',
    'js':'text/javascript',
    'ts':'text/typescript',
    'json':'application/json',
    'html':'text/html',
    'css':'text/css',
    'png':'image/png',
    'jpg':'image/jpeg',
    'jpeg':'image/jpeg',
    'gif':'image/gif',
    'webp':'image/webp',
    'avif':'image/avif',
    'hdr':'image/vnd.radiance',
    'exr':'image/x-exr',
    'svg':'image/svg+xml',
    'mp3':'audio/mpeg',
    'wav':'audio/wav',
    'ogg':'audio/ogg',
    'mp4':'video/mp4',
    'webm':'video/webm',
    'obj':'model/obj',
    'fbx':'model/x-fbx',
    'glb':'model/gltf-binary',
    'gltf':'model/gltf+json',
    'mtl':'text/plain',
    'frag':'text/x-hlsl',
    'vert':'text/x-hlsl',
    'hlsl':'text/x-hlsl',
    'fx':'text/x-hlsl',
    'wgsl':'text/wgsl',
    'py':'text/x-python',
    'c':'text/x-c',
    'cpp':'text/x-c'
  };
  return map[ext]||'application/octet-stream';
}

(function forceV8ErrorPolyfillForSafari() {
  // Test if the current environment's captureStackTrace supports prepareStackTrace (V8 behavior)
  var supportsV8StackAPI = false;
  if (typeof Error.captureStackTrace === 'function') {
    var testObj = {};
    var originalPrep = Error.prepareStackTrace;
    
    // Set a dummy formatter to see if the engine triggers it
    Error.prepareStackTrace = function() { return ['mock-frame']; };
    try {
      Error.captureStackTrace(testObj);
      if (Array.isArray(testObj.stack) && testObj.stack[0] === 'mock-frame') {
        supportsV8StackAPI = true;
      }
    } catch (e) {}
    
    // Restore original property
    Error.prepareStackTrace = originalPrep;
  }

  // If the engine behaves fully like V8, we do not need to patch it
  if (supportsV8StackAPI) return;

  // --- Force Override/Polyfill for Safari ---
  Error.stackTraceLimit = Error.stackTraceLimit || 10;
  Error.prepareStackTrace = Error.prepareStackTrace || null;

  Error.captureStackTrace = function (targetObject, constructorOpt) {
    // Force a dummy error instantiation to parse the clean raw text stack
    var dummyError = new Error();
    var rawStack = dummyError.stack || '';

    Object.defineProperty(targetObject, 'stack', {
      configurable: true,
      enumerable: true,
      get: function () {
        // If a V8 custom formatter is attached, process into mock CallSites
        if (typeof Error.prepareStackTrace === 'function') {
          var mockCallSites = parseSafariStackToCallSites(rawStack, constructorOpt);
          
          if (mockCallSites.length > Error.stackTraceLimit) {
            mockCallSites = mockCallSites.slice(0, Error.stackTraceLimit);
          }
          return Error.prepareStackTrace(targetObject, mockCallSites);
        }
        // Otherwise, fall back to Safari's default text trace
        return rawStack;
      }
    });
  };

  // Helper: Parses Safari string layout into structured V8-like CallSite frames
  function parseSafariStackToCallSites(stackString, constructorOpt) {
    var lines = stackString.split('\n');
    var frames = [];
    var skipFrames = !!constructorOpt;

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;

      // Extract details from Safari line format: "functionName@URL:line:column"
      var atIndex = line.indexOf('@');
      var functionName = atIndex > -1 ? line.substring(0, atIndex) : '';
      var urlAndCoords = atIndex > -1 ? line.substring(atIndex + 1) : line;

      var lastColon = urlAndCoords.lastIndexOf(':');
      var secondToLastColon = urlAndCoords.lastIndexOf(':', lastColon - 1);
      
      var fileName = urlAndCoords;
      var lineNumber = null;
      var columnNumber = null;

      if (secondToLastColon > -1 && lastColon > -1) {
        fileName = urlAndCoords.substring(0, secondToLastColon);
        lineNumber = parseInt(urlAndCoords.substring(secondToLastColon + 1, lastColon), 10);
        columnNumber = parseInt(urlAndCoords.substring(lastColon + 1), 10);
      }

      // Drop utility/wrapper trace frames if requested by user configuration
      if (constructorOpt && skipFrames) {
        if (functionName === constructorOpt.name) {
          skipFrames = false; 
        }
        continue;
      }

      // Build mock V8 CallSite instance mapping
      frames.push({
        getFileName: (function(f) { return function() { return f; }; })(fileName),
        getLineNumber: (function(l) { return function() { return l; }; })(lineNumber),
        getColumnNumber: (function(c) { return function() { return c; }; })(columnNumber),
        getFunctionName: (function(n) { return function() { return n || null; }; })(functionName),
        getMethodName: (function(n) { return function() { return n || null; }; })(functionName),
        getTypeName: function() { return null; },
        getThis: function() { return undefined; },
        isNative: function() { return false; },
        isConstructor: function() { return false; },
        isEval: function() { return false; }
      });
    }

    // Default cleanup fallback if constructor target trace frame was not matched
    return (constructorOpt || frames.length < 2) ? frames : frames.slice(2);
  }
})();


(function() {
  async function generateCompressedZip(cache, directories, compressionLevel, sourceZip = null, sourcePath = path => path) {
    const level = Math.max(1, Math.min(9, Number(compressionLevel) || 9));
    const zip = new JSZip();
    for (const directory of directories || []) {
      if (directory) zip.folder(directory);
    }
    for (const [path, data] of cache || []) {
      const original = sourceZip?.files?.[sourcePath(path)];
      const options = {binary:true};
      if (original?.date) options.date = original.date;
      if (original?.comment) options.comment = original.comment;
      if (original?.unixPermissions != null) options.unixPermissions = original.unixPermissions;
      if (original?.dosPermissions != null) options.dosPermissions = original.dosPermissions;
      zip.file(path, data, options);
    }
    return await zip.generateAsync({
      type:'blob',
      compression:'DEFLATE',
      compressionOptions:{level}
    });
  }

  class FileSystem {
    constructor(provider, sourceMode, syncEnabled) {
      this.provider = provider;
      this.sourceMode = sourceMode;
      this.sync = syncEnabled;
      this.modifiedAt = provider.modifiedAt || new Map();
      this.provider.modifiedAt = this.modifiedAt;
      this.statClock = Number(provider.statClock) || Date.now();
      this.revision = 0;
      this.directories = new Set(['']);
      this.children = new Map([['', new Set()]]);
      this.changeListeners = new Set();
      this.flushHandlers = new Set();
      this.remoteChangeDepth = 0;
    }

    get isPersistentDirectory() {
      return this.sourceMode === 1 && !!this.provider?.dirHandle;
    }

    get supportsLocalGit() {
      return typeof this.provider?.write === 'function' && typeof this.provider?.delete === 'function';
    }

    _normalize(path) {
      const parts = String(path ?? '').replace(/\\/g,'/').split('/').filter(Boolean);
      const out = [];
      for (const part of parts) {
        if (part === '.') continue;
        if (part === '..') { if (out.length) out.pop(); continue; }
        out.push(part);
      }
      return out.join('/');
    }

    subscribeChanges(listener) {
      if (typeof listener !== 'function') throw new TypeError('Filesystem change listener must be a function.');
      this.changeListeners.add(listener);
      return () => this.changeListeners.delete(listener);
    }

    registerFlushHandler(handler) {
      if (typeof handler !== 'function') throw new TypeError('Filesystem flush handler must be a function.');
      this.flushHandlers.add(handler);
      return () => this.flushHandlers.delete(handler);
    }

    _notifyChange(change) {
      if (this.remoteChangeDepth) return;
      const event = { ...change, revision: this.revision };
      for (const listener of [...this.changeListeners]) {
        try {
          listener(event);
        } catch (error) {
          queueMicrotask(() => { throw error; });
        }
      }
    }

    applyRemoteChange(change, origin = null) {
      if (!change || typeof change !== 'object') throw new TypeError('Filesystem change must be an object.');
      let applied = false;
      let notification = { ...change };
      this.remoteChangeDepth++;
      try {
        switch (change.type) {
          case 'write':
            this.writeFileSync(change.path, change.data);
            applied = true;
            break;
          case 'mkdir':
            applied = this.mkdirSync(change.path) !== false;
            break;
          case 'delete':
            applied = this.deleteFileSync(change.path);
            break;
          case 'rmdir':
            applied = this.deleteDirectorySync(change.path);
            break;
          case 'move': {
            const source = this._normalize(change.source);
            const isDirectory = this.isDirectorySync(source);
            const data = isDirectory || !this.provider.cache.has(source)
              ? null
              : new Uint8Array(this.readFileSync(source, 'binary'));
            applied = this.moveSync(source, change.destination);
            notification = {
              ...change,
              source,
              destination: this._normalize(change.destination),
              isDirectory,
              ...(data ? { data } : {})
            };
            break;
          }
          default:
            throw new Error('Unsupported filesystem change type: ' + String(change.type));
        }
      } finally {
        this.remoteChangeDepth--;
      }
      if (applied) this._notifyChange({ ...notification, origin });
      return applied;
    }

    async _rebuildDirectoryIndex() {
      this.directories = new Set(['']);
      this.children = new Map([['', new Set()]]);
      let processed = 0;
      for (const path of this.provider.directories || []) {
        this._addParentDirectories(path);
        if (++processed % 1024 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
      for (const rawPath of this.provider.cache?.keys?.() || []) {
        const path = this._normalize(rawPath);
        if (!path) continue;
        const separator = path.lastIndexOf('/');
        const parent = separator >= 0 ? path.slice(0, separator) : '';
        if (parent && !this.directories.has(parent)) this._addParentDirectories(parent);
        const name = separator >= 0 ? path.slice(separator + 1) : path;
        if (name) this._addDirectoryChild(parent, name);
        if (++processed % 1024 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
      this.provider.directories = this.directories;
    }

    _addDirectoryChild(parent, name) {
      let children = this.children.get(parent);
      if (!children) this.children.set(parent, children = new Set());
      children.add(name);
    }

    _addParentDirectories(path) {
      const parts = this._normalize(path).split('/').filter(Boolean);
      let curr = '';
      for (const part of parts) {
        const parent = curr;
        curr = curr ? curr + '/' + part : part;
        this.directories.add(curr);
        this._addDirectoryChild(parent, part);
        if (!this.children.has(curr)) this.children.set(curr, new Set());
      }
    }

    _touchModifiedTime(path) {
      path = this._normalize(path);
      this.statClock = Math.max(Date.now(), this.statClock + 1);
      this.provider.statClock = this.statClock;
      this.modifiedAt.set(path, this.statClock);
      return this.statClock;
    }

    getModifiedTime(path) {
      path = this._normalize(path);
      if (!this.modifiedAt.has(path)) this._touchModifiedTime(path);
      return this.modifiedAt.get(path);
    }

    findFileSync(predicate) {
      if (typeof predicate !== 'function') return null;
      for (const path of this.provider.cache.keys()) if (predicate(path)) return path;
      return null;
    }

    readdirSync(path) {
      const normalized = this._normalize(path);
      if (!this.directories.has(normalized)) return null;
      return Array.from(this.children.get(normalized) || []);
    }

    static async empty(options = { sync: false }) {
      if (typeof JSZip === 'undefined') throw new Error('JSZip library required.');
      const provider = new ZipProvider(new JSZip(), false);
      await provider.init();
      const filesystem = new this(provider, 4, options.sync !== false);
      await filesystem._rebuildDirectoryIndex();
      return filesystem;
    }

    static async create(source, options = { sync: true }) {
      let provider;
      let mode = 0;
      const sync = options.sync !== false;

      const isRemoteDirectoryHandle = source?.__wkRemoteFileSystemHandleKind === 'directory';
      const isNativeDirectoryHandle = typeof FileSystemDirectoryHandle !== 'undefined' && source instanceof FileSystemDirectoryHandle;
      if (isNativeDirectoryHandle || isRemoteDirectoryHandle) {
        provider = new DirectoryHandleProvider(source, sync);
        mode = 1;
      } else if (typeof FileSystemFileHandle !== 'undefined' && source instanceof FileSystemFileHandle) {
        if (typeof JSZip === 'undefined') throw new Error("JSZip library required.");
        provider = new ZipFileHandleProvider(source, sync);
        mode = 2;
      } else if (source instanceof FileList || Array.isArray(source)) {
        if (typeof JSZip === 'undefined') throw new Error("JSZip library required.");
        const zip = new JSZip();
        const files = source instanceof FileList ? Array.from(source) : source;
        const promises = files.map(async (file) => {
          const path = file.customRelativePath || file.webkitRelativePath || file.name;
          const buffer = await file.arrayBuffer();
          zip.file(path, new Uint8Array(buffer));
        });
        await Promise.all(promises);
        provider = new ZipProvider(zip, false);
        mode = 3;
      } else if (source instanceof File && (source.type === 'application/zip' || source.name.endsWith('.zip'))) {
        if (typeof JSZip === 'undefined') throw new Error("JSZip library required.");
        const zip = await JSZip.loadAsync(source);
        provider = new ZipProvider(zip, false);
        mode = 4;
      } else if (source.files) {
        provider = new ZipProvider(source, false);
        mode = 4;
      } else {
        throw new Error("Unsupported file system source.");
      }

      await provider.init({ignoreNodeModules:options.ignoreNodeModules === true});
      const filesystem = new this(provider, mode, sync);
      await filesystem._rebuildDirectoryIndex();
      return filesystem;
    }

    getFileSize(path) {
      path = this._normalize(path);
      if (!this.provider.cache.has(path)) return null;
      const data = this.provider.cache.get(path);
      return data?.byteLength ?? data?.length ?? 0;
    }

    readFileRangeSync(path, position = 0, length = Infinity) {
      path = this._normalize(path);
      if (!this.provider.cache.has(path)) return null;

      const data = this.provider.cache.get(path);
      const start = Number(position);
      const size = Number(length);
      if (!Number.isInteger(start) || start < 0 ||
          !(size === Infinity || (Number.isInteger(size) && size >= 0))) {
        throw new RangeError('The file range must use a non-negative integer position and length.');
      }

      const end = size === Infinity ? data.byteLength : Math.min(data.byteLength, start + size);
      return new Uint8Array(data.subarray(start, end));
    }

    readFileSync(path, encoding = 'binary') {
      path = this._normalize(path);
      const data = this.provider.cache.get(path);
      if (!data) return null;
      return encoding === 'utf8' ? new TextDecoder().decode(data) : data;
    }

    writeFileSync(path, content) {
      path = this._normalize(path);
      if (!path) throw Object.assign(new Error('EINVAL: invalid file path'), { code: 'EINVAL' });
      let parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      while (parent) {
        if (this.provider.cache.has(parent)) {
          throw Object.assign(new Error(`ENOTDIR: not a directory, open '${parent}'`), { code: 'ENOTDIR', path: parent });
        }
        parent = parent.includes('/') ? parent.slice(0, parent.lastIndexOf('/')) : '';
      }
      if (this.directories.has(path)) {
        throw Object.assign(new Error(`EISDIR: illegal operation on a directory, open '${path}'`), { code: 'EISDIR', path });
      }
      let binary;
      let original = content;
      if (typeof content === 'string') {
        binary = new TextEncoder().encode(content);
      } else if (content instanceof ArrayBuffer) {
        binary = new Uint8Array(content.slice(0));
      } else if (ArrayBuffer.isView(content)) {
        binary = new Uint8Array(content.buffer.slice(
          content.byteOffset,
          content.byteOffset + content.byteLength
        ));
      } else {
        throw new TypeError('The "data" argument must be of type string or an instance of Buffer, TypedArray, or DataView.');
      }
      if (typeof original !== 'string') original = binary;
      this.provider.write(path, binary, original);
      const parentPath = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      this._addParentDirectories(parentPath);
      this._addDirectoryChild(parentPath, parentPath ? path.slice(parentPath.length + 1) : path);
      this._touchModifiedTime(path);
      this.revision++;
      this._notifyChange({ type: 'write', path, data: new Uint8Array(binary) });
    }

    mkdirSync(path) {
      path = this._normalize(path);
      if (!path) return false;
      if (this.provider.cache.has(path)) {
        throw Object.assign(new Error(`EEXIST: file already exists, mkdir '${path}'`), { code: 'EEXIST', path });
      }
      if (this.directories.has(path)) return false;
      let parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      while (parent) {
        if (this.provider.cache.has(parent)) {
          throw Object.assign(new Error(`ENOTDIR: not a directory, mkdir '${parent}'`), { code: 'ENOTDIR', path: parent });
        }
        parent = parent.includes('/') ? parent.slice(0, parent.lastIndexOf('/')) : '';
      }
      this.provider.mkdir?.(path);
      this._addParentDirectories(path);
      this.revision++;
      this._notifyChange({ type: 'mkdir', path });
      return true;
    }

    deleteFileSync(path) {
      path = this._normalize(path);
      if (this.directories.has(path)) {
        throw Object.assign(new Error(`EISDIR: illegal operation on a directory, unlink '${path}'`), { code: 'EISDIR', path });
      }
      const deleted = this.provider.delete(path);
      if (deleted) {
        this.modifiedAt.delete(path);
        this.revision++;
        const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
        const name = parent ? path.slice(parent.length + 1) : path;
        this.children.get(parent)?.delete(name);
        this._notifyChange({ type: 'delete', path });
      }
      return deleted;
    }

    moveSync(source, destination) {
      source = this._normalize(source);
      destination = this._normalize(destination);
      if (!source || !destination || source === destination) return false;
      if (destination.startsWith(source + '/')) throw new Error('Cannot move a path into itself.');
      if (this.existsSync(destination)) throw Object.assign(new Error(`Destination already exists: ${destination}`), { code: 'EEXIST', path: destination });
      let destinationParent = destination.includes('/') ? destination.slice(0, destination.lastIndexOf('/')) : '';
      while (destinationParent) {
        if (this.provider.cache.has(destinationParent)) {
          throw Object.assign(new Error(`ENOTDIR: not a directory, rename '${destinationParent}'`), { code: 'ENOTDIR', path: destinationParent });
        }
        destinationParent = destinationParent.includes('/') ? destinationParent.slice(0, destinationParent.lastIndexOf('/')) : '';
      }
      const sourceIsDir = this.isDirectorySync(source);
      if (sourceIsDir && this.provider.cache.has(source)) {
        throw Object.assign(new Error(`EEXIST: both a file and directory exist at '${source}'`), { code: 'EEXIST', path: source });
      }
      if (!sourceIsDir && !this.provider.cache.has(source)) return false;
      let movedFileData = null;

      this.remoteChangeDepth++;
      this.provider.beginBatch?.();
      try {
        if (sourceIsDir) {
          const files = this.listFilesSync().filter(path => path.startsWith(source + '/'));
          const dirs = this.listDirectoriesSync().filter(path => path === source || path.startsWith(source + '/'));
          for (const directory of dirs.sort((a, b) => a.length - b.length)) {
            const target = destination + directory.slice(source.length);
            this._addParentDirectories(target);
            this.provider.mkdir?.(target);
          }
          for (const file of files) {
            const target = destination + file.slice(source.length);
            this.writeFileSync(target, this.readFileSync(file, 'binary'));
          }
          for (const file of files) {
            this.provider.cache.delete(file);
            this.modifiedAt.delete(file);
            const parent = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '';
            const name = parent ? file.slice(parent.length + 1) : file;
            this.children.get(parent)?.delete(name);
          }
          for (const directory of dirs.sort((a, b) => b.length - a.length)) {
            this.directories.delete(directory);
            this.children.delete(directory);
            this.modifiedAt.delete(directory);
          }
          const parent = source.includes('/') ? source.slice(0, source.lastIndexOf('/')) : '';
          const name = parent ? source.slice(parent.length + 1) : source;
          this.children.get(parent)?.delete(name);
          this.provider.removeDirectory?.(source);
          this.provider.directories = this.directories;
          this.revision++;
        } else {
          const data = this.readFileSync(source, 'binary');
          movedFileData = new Uint8Array(data);
          const parent = destination.includes('/') ? destination.slice(0, destination.lastIndexOf('/')) : '';
          this._addParentDirectories(parent);
          this.writeFileSync(destination, data);
          this.deleteFileSync(source);
        }
      } finally {
        this.remoteChangeDepth--;
        this.provider.endBatch?.();
      }
      this._notifyChange({
        type: 'move',
        source,
        destination,
        isDirectory: sourceIsDir,
        ...(movedFileData ? { data: movedFileData } : {})
      });
      return true;
    }

    deleteDirectorySync(path) {
      path = this._normalize(path);
      if (!path) return false;
      if (this.provider.cache.has(path)) {
        throw Object.assign(new Error(`ENOTDIR: not a directory, rmdir '${path}'`), { code: 'ENOTDIR', path });
      }
      if (!this.directories.has(path)) return false;
      let changed = false;
      const prefix = path + '/';
      this.provider.beginBatch?.();
      try {
      for (const file of [...this.provider.cache.keys()]) {
        if (file === path || file.startsWith(prefix)) {
          this.provider.cache.delete(file);
          this.modifiedAt.delete(file);
          changed = true;
        }
      }
      for (const dir of [...this.directories]) {
        if (dir === path || dir.startsWith(prefix)) {
          this.directories.delete(dir);
          this.children.delete(dir);
          this.modifiedAt.delete(dir);
          changed = true;
        }
      }
      if (changed) this.revision++;
      const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      const name = parent ? path.slice(parent.length + 1) : path;
      this.children.get(parent)?.delete(name);
      this.provider.directories = this.directories;
      this.provider.removeDirectory?.(path);
      } finally {
        this.provider.endBatch?.();
      }
      if (changed) this._notifyChange({ type: 'rmdir', path });
      return changed;
    }

    existsSync(path) {
      path = this._normalize(path);
      return this.provider.cache.has(path) || this.directories.has(path);
    }

    isDirectorySync(path) {
      return this.directories.has(this._normalize(path));
    }

    listFilesSync() {
      return Array.from(this.provider.cache.keys());
    }

    forEachEntrySync(callback, options = {}) {
      const stack = [''];
      const skipDirectory = typeof options.skipDirectory === 'function' ? options.skipDirectory : null;
      while (stack.length) {
        const parent = stack.pop();
        for (const name of this.children.get(parent) || []) {
          const path = parent ? parent + '/' + name : name;
          const isDirectory = this.directories.has(path);
          callback(path, isDirectory);
          if (isDirectory && !skipDirectory?.(path)) stack.push(path);
        }
      }
    }

    _shouldSkipDirectory(path, options = {}) {
      return (options.ignoreNodeModules && path.split('/').includes('node_modules')) ||
        (options.ignoreGitMetadata && (path === '.git' || path.startsWith('.git/')));
    }

    forEachFileSync(callback, options = {}) {
      if (!options.ignoreNodeModules && !options.ignoreGitMetadata) {
        for (const path of this.provider.cache.keys()) callback(path);
        return;
      }
      this.forEachEntrySync((path, isDirectory) => {
        if (!isDirectory) callback(path);
      }, {skipDirectory:path => this._shouldSkipDirectory(path, options)});
    }

    async forEachEntry(callback, options = {}) {
      const stack = [''];
      let visited = 0;
      while (stack.length) {
        const parent = stack.pop();
        for (const name of this.children.get(parent) || []) {
          const path = parent ? parent + '/' + name : name;
          const isDirectory = this.directories.has(path);
          callback(path, isDirectory);
          if (isDirectory && !this._shouldSkipDirectory(path, options)) stack.push(path);
          if (++visited % 512 === 0) await new Promise(resolve => setTimeout(resolve, 0));
        }
      }
    }

    async forEachFile(callback, options = {}) {
      await this.forEachEntry((path, isDirectory) => {
        if (!isDirectory) callback(path);
      }, options);
    }

    listDirectoriesSync() {
      return Array.from(this.directories).filter(Boolean);
    }

    canSave() {
      return !!this.provider?.canSave;
    }

    async permissionState() {
      if (!this.canSave()) return 'denied';
      return await this.provider.permissionState?.() || 'granted';
    }

    async requestPermission() {
      if (!this.canSave()) throw new Error('This workspace does not have a writable File System API source.');
      if (typeof this.provider.requestPermission === 'function') return await this.provider.requestPermission();
      return await this.permissionState();
    }

    async _flushHandlers() {
      for (const handler of [...this.flushHandlers]) await handler();
    }

    async flushPersistence() {
      if (typeof this.provider.flush === 'function') await this.provider.flush();
      return true;
    }

    async flush() {
      await this._flushHandlers();
      return await this.flushPersistence();
    }

    async save() {
      if (!this.canSave()) throw new Error('This workspace does not have a writable File System API source.');
      await this._flushHandlers();
      let revision;
      do {
        revision = this.revision;
        await this.provider.save();
      } while (revision !== this.revision);
      return true;
    }

    async saveAs(suggestedName = 'workspace.zip') {
      if (typeof showSaveFilePicker !== 'function') throw new Error('The File System Access API is unavailable.');
      if (typeof JSZip === 'undefined') throw new Error('JSZip library required.');
      const handle = await showSaveFilePicker({
        suggestedName,
        types: [{ description: 'ZIP project', accept: { 'application/zip': ['.zip'] } }]
      });
      if (!handle) return false;
      const blob = await this.exportZip();
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      const provider = new ZipFileHandleProvider(handle, this.sync);
      await provider.init();
      this.provider = provider;
      this.sourceMode = 2;
      this._rebuildDirectoryIndex();
      this.provider.directories = this.directories;
      return true;
    }

    async exportZip(options = {}) {
      let revision;
      let archive;
      do {
        await this.flush();
        revision = this.revision;
        archive = await this.provider.exportZip(options);
      } while (revision !== this.revision);
      return archive;
    }
  }

  async function loadZipContents(zip, cache, directories, options = {}) {
    const files = [];
    const ignoreNodeModules = !!options.ignoreNodeModules;
    const stripPrefix = String(options.stripPrefix || '').replace(/^\/+|\/+$/g, '');
    let scanned = 0;
    const entries = zip.files || {};
    for (const relativePath in entries) {
      if (!Object.prototype.hasOwnProperty.call(entries, relativePath)) continue;
      const file = entries[relativePath];
      const clean = relativePath.replace(/\/$/,'');
      if (ignoreNodeModules && clean.split('/').includes('node_modules')) continue;
      if (stripPrefix && (clean === stripPrefix || !clean.startsWith(stripPrefix + '/'))) continue;
      const path = stripPrefix ? clean.slice(stripPrefix.length + 1) : clean;
      if (!path) continue;
      if (file.dir) directories.add(path);
      else files.push({path,file});
      if (++scanned % 1024 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
    let cursor = 0;
    let loaded = 0;
    const workers = Array.from({length:Math.min(8, files.length)}, async () => {
      while (cursor < files.length) {
        const item = files[cursor++];
        cache.set(item.path, await item.file.async('uint8array'));
        loaded++;
        if (loaded % 8 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
    });
    await Promise.all(workers);
  }

  class DirectoryHandleProvider {
    constructor(dirHandle, sync) {
      this.dirHandle = dirHandle;
      this.canSave = true;
      this.sync = sync;
      this.cache = new Map();
      this.directories = new Set(['']);
      this.writeQueue = Promise.resolve();
      this.writeErrors = [];
      this.initialFiles = new Set();
      this.initialDirectories = new Set(['']);
      this.pendingDeletes = new Set();
      this.pendingDirectoryDeletes = new Set();
    }
    async init() {
      await this._readDir(this.dirHandle, '');
      this.initialFiles = new Set(this.cache.keys());
      this.initialDirectories = new Set(this.directories);
    }
    async _readDir(handle, currentPath) {
      for await (const entry of handle.values()) {
        const entryPath = currentPath ? `${currentPath}/${entry.name}` : entry.name;
        if (entry.kind === 'file') {
          const file = await entry.getFile();
          const buffer = await file.arrayBuffer();
          this.cache.set(entryPath, new Uint8Array(buffer));
        } else if (entry.kind === 'directory') {
          this.directories.add(entryPath);
          await this._readDir(entry, entryPath);
        }
      }
    }
    _queuePersist(operation) {
      const task = this.writeQueue.catch(() => {}).then(operation);
      this.writeQueue = task.catch(error => { this.writeErrors.push(error); });
      return this.writeQueue;
    }
    write(path, binary, original) {
      this.cache.set(path, binary);
      this.pendingDeletes.delete(path);
      if (this.sync) this._queuePersist(() => this._persistFile(path, binary));
    }
    delete(path) {
      const deleted = this.cache.delete(path);
      if (deleted) {
        if (this.sync) this._queuePersist(() => this._persistDelete(path));
        else this.pendingDeletes.add(path);
      }
      return deleted;
    }
    mkdir(path) {
      this.pendingDirectoryDeletes.delete(path);
      if (this.sync) this._queuePersist(() => this._persistDirectory(path));
    }
    async _persistDirectory(path) {
      const parts = String(path).split('/').filter(Boolean);
      let curr = this.dirHandle;
      for (const part of parts) curr = await curr.getDirectoryHandle(part, { create: true });
    }
    removeDirectory(path) {
      if (this.sync) this._queuePersist(() => this._persistRemoveDirectory(path));
      else this.pendingDirectoryDeletes.add(path);
    }
    async _persistRemoveDirectory(path) {
      const parts = String(path).split('/').filter(Boolean);
      const name = parts.pop();
      let curr = this.dirHandle;
      try {
        for (const p of parts) curr = await curr.getDirectoryHandle(p);
      } catch (error) {
        if (error?.name === 'NotFoundError') return;
        throw error;
      }
      try {
        await curr.removeEntry(name, { recursive: true });
      } catch (error) {
        if (error?.name !== 'NotFoundError') throw error;
      }
    }
    async _persistFile(path, binary) {
      const parts = path.split('/');
      const fileName = parts.pop();
      let curr = this.dirHandle;
      for (const p of parts) curr = await curr.getDirectoryHandle(p, { create: true });
      const fh = await curr.getFileHandle(fileName, { create: true });
      const writable = await fh.createWritable();
      try {
        await writable.write(binary);
        await writable.close();
      } catch (error) {
        try { await writable.abort?.(); } catch (_) {}
        throw error;
      }
    }
    async _persistDelete(path) {
      const parts = path.split('/');
      const fileName = parts.pop();
      let curr = this.dirHandle;
      try {
        for (const p of parts) curr = await curr.getDirectoryHandle(p);
        await curr.removeEntry(fileName);
      } catch (error) {
        if (error?.name !== 'NotFoundError') throw error;
      }
    }
    async permissionState() {
      if (typeof this.dirHandle?.queryPermission !== 'function') return 'granted';
      try { return await this.dirHandle.queryPermission({ mode: 'readwrite' }); } catch (_) { return 'denied'; }
    }
    async requestPermission() {
      if (typeof this.dirHandle?.requestPermission !== 'function') return await this.permissionState();
      try { return await this.dirHandle.requestPermission({ mode: 'readwrite' }); } catch (_) { return 'denied'; }
    }
    async flush() {
      let queue;
      do {
        queue = this.writeQueue;
        await queue;
      } while (queue !== this.writeQueue);
      if (this.writeErrors.length) {
        const errors = this.writeErrors.splice(0);
        const error = new Error('Unable to persist ' + errors.length + ' filesystem operation' + (errors.length === 1 ? '' : 's') + '. ' + (errors[0]?.message || errors[0]));
        error.errors = errors;
        throw error;
      }
      return true;
    }
    async _reconcileDirectory(
      handle,
      currentPath,
      files,
      directories,
      initialFiles,
      initialDirectories,
      deletedFiles,
      deletedDirectories
    ) {
      const filesHere = new Map();
      const directoriesHere = new Set();
      const prefix = currentPath ? currentPath + '/' : '';
      for (const [path, binary] of files) {
        if (!path.startsWith(prefix)) continue;
        const remainder = path.slice(prefix.length);
        if (remainder && !remainder.includes('/')) filesHere.set(remainder, binary);
      }
      for (const path of directories) {
        if (path === currentPath || !path.startsWith(prefix)) continue;
        const remainder = path.slice(prefix.length);
        if (remainder && !remainder.includes('/')) directoriesHere.add(remainder);
      }

      for await (const entry of handle.values()) {
        const entryPath = prefix + entry.name;
        const isDirectory = entry.kind === 'directory';
        const desired = isDirectory
          ? directoriesHere.has(entry.name)
          : filesHere.has(entry.name);
        const kindConflict = isDirectory
          ? filesHere.has(entry.name)
          : directoriesHere.has(entry.name);
        const trackedRemoval = isDirectory
          ? deletedDirectories.has(entryPath) || (initialDirectories.has(entryPath) && !directories.has(entryPath))
          : deletedFiles.has(entryPath) || (initialFiles.has(entryPath) && !files.has(entryPath));
        if (desired && !kindConflict) continue;
        if (!kindConflict && !trackedRemoval) continue;
        try {
          await handle.removeEntry(entry.name, { recursive: true });
        } catch (error) {
          if (error?.name !== 'NotFoundError') throw error;
        }
      }

      for (const name of directoriesHere) {
        const childPath = prefix + name;
        const childHandle = await handle.getDirectoryHandle(name, { create: true });
        await this._reconcileDirectory(
          childHandle,
          childPath,
          files,
          directories,
          initialFiles,
          initialDirectories,
          deletedFiles,
          deletedDirectories
        );
      }
      for (const [name, binary] of filesHere) {
        await this._persistFile(prefix + name, binary);
      }
    }
    async save() {
      if (this.sync) {
        await this.flush();
        return null;
      }
      const files = new Map([...this.cache].map(([path, binary]) => [
        path,
        binary instanceof Uint8Array ? new Uint8Array(binary) : new Uint8Array(binary)
      ]));
      const directories = new Set(this.directories);
      const initialFiles = new Set(this.initialFiles);
      const initialDirectories = new Set(this.initialDirectories);
      const deletedFiles = new Set(this.pendingDeletes);
      const deletedDirectories = new Set(this.pendingDirectoryDeletes);
      this._queuePersist(() => this._reconcileDirectory(
        this.dirHandle,
        '',
        files,
        directories,
        initialFiles,
        initialDirectories,
        deletedFiles,
        deletedDirectories
      ));
      await this.flush();
      this.initialFiles = new Set(files.keys());
      this.initialDirectories = new Set(directories);
      this.pendingDeletes.clear();
      this.pendingDirectoryDeletes.clear();
      return null;
    }
    async exportZip(options = {}) {
      if (options.compressionLevel != null) {
        return await generateCompressedZip(this.cache, this.directories, options.compressionLevel);
      }
      const zip = new JSZip();
      for (const [path, data] of this.cache) zip.file(path, data);
      return await zip.generateAsync({ type: 'blob' });
    }
  }

  class ZipFileHandleProvider {
    constructor(fileHandle, sync) {
      this.fileHandle = fileHandle;
      this.canSave = true;
      this.sync = sync;
      this.cache = new Map();
      this.directories = new Set(['']);
      this.zip = null;
      this.writeQueue = Promise.resolve();
      this.writeErrors = [];
      this.batchDepth = 0;
      this.batchDirty = false;
      this.persistScheduled = false;
    }
    async init() {
      const file = await this.fileHandle.getFile();
      this.zip = await JSZip.loadAsync(file);
      await loadZipContents(this.zip, this.cache, this.directories);
    }
    _queuePersist() {
      if (this.batchDepth) {
        this.batchDirty = true;
        return this.writeQueue;
      }
      if (this.persistScheduled) return this.writeQueue;
      this.persistScheduled = true;
      const task = this.writeQueue.catch(() => {}).then(() => {
        this.persistScheduled = false;
        return this._writeArchive();
      });
      this.writeQueue = task.catch(error => { this.writeErrors.push(error); });
      return this.writeQueue;
    }
    beginBatch() {
      this.batchDepth++;
    }
    endBatch() {
      if (this.batchDepth <= 0) throw new Error('Filesystem persistence batch is not active.');
      this.batchDepth--;
      if (!this.batchDepth && this.batchDirty) {
        this.batchDirty = false;
        this._queuePersist();
      }
    }
    write(path, binary, original) {
      this.cache.set(path, binary);
      this.zip.file(path, original);
      const parts = path.split('/').filter(Boolean);
      let curr = '';
      for (let i = 0; i < parts.length - 1; i++) {
        curr = curr ? curr + '/' + parts[i] : parts[i];
        this.directories.add(curr);
        this.zip.folder(curr);
      }
      if (this.sync) this._queuePersist();
    }
    mkdir(path) {
      if (!path) return;
      this.zip.folder(path);
      this.directories.add(path);
      if (this.sync) this._queuePersist();
    }
    removeDirectory(path) {
      for (const dir of [...this.directories]) {
        if (dir === path || dir.startsWith(path + '/')) this.directories.delete(dir);
      }
      this.zip.remove(path);
      if (this.sync) this._queuePersist();
    }
    delete(path) {
      const deleted = this.cache.delete(path);
      if (deleted) {
        this.zip.remove(path);
        if (this.sync) this._queuePersist();
      }
      return deleted;
    }
    async permissionState() {
      if (typeof this.fileHandle?.queryPermission !== 'function') return 'granted';
      try { return await this.fileHandle.queryPermission({ mode: 'readwrite' }); } catch (_) { return 'denied'; }
    }
    async _writeArchive() {
      for (const dir of this.directories) if (dir) this.zip.folder(dir);
      this.cache.forEach((data, path) => this.zip.file(path, data));
      const blob = await this.zip.generateAsync({ type: 'blob' });
      const writable = await this.fileHandle.createWritable();
      try {
        await writable.write(blob);
        await writable.close();
      } catch (error) {
        try { await writable.abort?.(); } catch (_) {}
        throw error;
      }
      return null;
    }
    async flush() {
      let queue;
      do {
        queue = this.writeQueue;
        await queue;
      } while (queue !== this.writeQueue);
      if (this.writeErrors.length) {
        const errors = this.writeErrors.splice(0);
        const error = new Error('Unable to persist ' + errors.length + ' filesystem operation' + (errors.length === 1 ? '' : 's') + '. ' + (errors[0]?.message || errors[0]));
        error.errors = errors;
        throw error;
      }
      return true;
    }
    async save() {
      await this.flush();
      if (this.sync) return null;
      return await this._writeArchive();
    }
    async exportZip(options = {}) {
      if (options.compressionLevel != null) {
        return await generateCompressedZip(this.cache, this.directories, options.compressionLevel, this.zip);
      }
      for (const dir of this.directories) if (dir) this.zip.folder(dir);
      this.cache.forEach((data, path) => this.zip.file(path, data));
      return await this.zip.generateAsync({ type: 'blob' });
    }
  }

  class ZipProvider {
    constructor(zipInstance, sync) {
      this.zip = zipInstance;
      this.rootPrefix = String(zipInstance.__editorRootPrefix || '').replace(/^\/+|\/+$/g, '');
      this.canSave = false;
      this.sync = sync;
      this.cache = new Map();
      this.directories = new Set(['']);
    }
    physicalPath(path) {
      return this.rootPrefix ? this.rootPrefix + '/' + String(path || '').replace(/^\/+/, '') : path;
    }
    async init(options = {}) {
      await loadZipContents(this.zip, this.cache, this.directories, {...options, stripPrefix:this.rootPrefix});
    }
    write(path, binary, original) {
      this.cache.set(path, binary);
      this.zip.file(this.physicalPath(path), original);
      const parts = path.split('/').filter(Boolean);
      let curr = '';
      for (let i = 0; i < parts.length - 1; i++) { curr = curr ? curr + '/' + parts[i] : parts[i]; this.directories.add(curr); this.zip.folder(this.physicalPath(curr)); }
    }
    mkdir(path) { this.zip.folder(this.physicalPath(path)); this.directories.add(path); }
    removeDirectory(path) {
      for (const dir of [...this.directories]) if (dir === path || dir.startsWith(path + '/')) this.directories.delete(dir);
      this.zip.remove(this.physicalPath(path));
    }
    delete(path) {
      const deleted = this.cache.delete(path);
      if (deleted) this.zip.remove(this.physicalPath(path));
      return deleted;
    }
    async save() {
      return await this.exportZip();
    }
    async exportZip(options = {}) {
      if (options.compressionLevel != null) {
        return await generateCompressedZip(this.cache, this.directories, options.compressionLevel, this.zip, path => this.physicalPath(path));
      }
      const zip = this.rootPrefix ? new JSZip() : this.zip;
      for (const dir of this.directories) if (dir) zip.folder(dir);
      this.cache.forEach((data, path) => zip.file(path, data));
      return await zip.generateAsync({ type: 'blob' });
    }
  }

  window.FileSystem = FileSystem;
})();
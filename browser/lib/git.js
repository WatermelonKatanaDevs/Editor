(function () {
  function normalizeGitPath(path) {
    const parts = String(path || '/').replace(/\\/g, '/').split('/');
    const out = [];
    for (const part of parts) {
      if (!part || part === '.') continue;
      if (part === '..') {
        if (out.length) out.pop();
      } else out.push(part);
    }
    return '/' + out.join('/');
  }

  function gitFsError(code, path) {
    const messages = {
      EEXIST: 'file already exists',
      EISDIR: 'is a directory',
      ENOENT: 'no such file or directory',
      ENOTDIR: 'not a directory',
      ENOTEMPTY: 'directory not empty',
      EBUSY: 'device or resource busy',
      EINVAL: 'invalid argument',
      ENOTSUP: 'operation not supported'
    };
    const error = new Error(code + ': ' + (messages[code] || 'filesystem error') + ", '" + path + "'");
    error.code = code;
    error.path = path;
    return error;
  }

  class GitFileSystemAdapter {
    constructor(filesystem, onWrite) {
      if (!filesystem || typeof filesystem.readFileSync !== 'function') throw new Error('Git requires an initialized editor filesystem.');
      this.filesystem = filesystem;
      this.onWrite = typeof onWrite === 'function' ? onWrite : null;
      this.ignoreNodeModules = false;
      this.modifiedAt = filesystem.modifiedAt || new Map();
      this.statClock = Number(filesystem.statClock) || Date.now();
      const promises = {
        readFile: async (path, options) => this.readFile(path, options),
        writeFile: async (path, data, options) => this.writeFile(path, data, options),
        unlink: async path => this.unlink(path),
        readdir: async (path, options) => this.readdir(path, options),
        mkdir: async (path, options) => this.mkdir(path, options),
        rmdir: async (path, options) => this.rmdir(path, options),
        stat: async path => this.stat(path),
        lstat: async path => this.stat(path),
        readlink: async path => this.readlink(path),
        symlink: async (target, path) => this.symlink(target, path)
      };
      this.fs = {promises};
    }

    normalize(path) {
      return normalizeGitPath(path);
    }

    relative(path) {
      return this.normalize(path).replace(/^\/+/, '');
    }

    readFile(path, options = {}) {
      const normalized = this.normalize(path);
      const relative = this.relative(normalized);
      if (!this.filesystem.existsSync(relative)) {
        if (this.filesystem.isDirectorySync(relative)) throw gitFsError('EISDIR', normalized);
        throw gitFsError('ENOENT', normalized);
      }
      const data = this.filesystem.readFileSync(relative, 'binary');
      const encoding = typeof options === 'string' ? options : options?.encoding;
      if (encoding === 'utf8' || encoding === 'utf-8') return new TextDecoder().decode(data);
      return new Uint8Array(data);
    }

    writeFile(path, data, options = {}) {
      const normalized = this.normalize(path);
      const relative = this.relative(normalized);
      if (!relative) throw gitFsError('EISDIR', normalized);
      if (this.filesystem.isDirectorySync(relative)) throw gitFsError('EISDIR', normalized);
      const parent = relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : '';
      if (parent) this.filesystem.mkdirSync(parent);
      const encoding = typeof options === 'string' ? options : options?.encoding;
      const flag = typeof options === 'object' ? options?.flag : '';
      if (flag && String(flag).includes('x') && (this.filesystem.existsSync(relative) || this.filesystem.isDirectorySync(relative))) throw gitFsError('EEXIST', normalized);
      if (typeof data === 'string' && encoding !== 'buffer') this.filesystem.writeFileSync(relative, data);
      else {
        let bytes;
        if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
        else if (ArrayBuffer.isView(data)) bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        else if (Array.isArray(data)) bytes = new Uint8Array(data);
        else bytes = new TextEncoder().encode(String(data ?? ''));
        this.filesystem.writeFileSync(relative, new Uint8Array(bytes));
      }
      this.onWrite?.(relative);
    }

    unlink(path) {
      const normalized = this.normalize(path);
      const relative = this.relative(normalized);
      if (this.filesystem.isDirectorySync(relative)) throw gitFsError('EISDIR', normalized);
      if (!this.filesystem.deleteFileSync(relative)) throw gitFsError('ENOENT', normalized);
      this.onWrite?.(relative);
    }

    readlink(path) {
      const normalized = this.normalize(path);
      const relative = this.relative(normalized);
      if (!this.filesystem.existsSync(relative) && !this.filesystem.isDirectorySync(relative)) throw gitFsError('ENOENT', normalized);
      throw gitFsError('EINVAL', normalized);
    }

    symlink(target, path) {
      throw gitFsError('ENOTSUP', this.normalize(path));
    }

    readdir(path) {
      const normalized = this.normalize(path);
      const relative = this.relative(normalized);
      if (!this.filesystem.isDirectorySync(relative)) {
        if (this.filesystem.existsSync(relative)) throw gitFsError('ENOTDIR', normalized);
        throw gitFsError('ENOENT', normalized);
      }
      if (this.ignoreNodeModules && relative.split('/').includes('node_modules')) return [];
      if (typeof this.filesystem.readdirSync === 'function') {
        const entries = this.filesystem.readdirSync(relative);
        return this.ignoreNodeModules ? entries.filter(entry => entry !== 'node_modules').sort() : entries.sort();
      }
      const prefix = relative ? relative + '/' : '';
      const entries = new Set();
      for (const file of this.filesystem.listFilesSync()) {
        if (!file.startsWith(prefix)) continue;
        const remainder = file.slice(prefix.length);
        if (remainder) entries.add(remainder.split('/')[0]);
      }
      for (const directory of this.filesystem.listDirectoriesSync()) {
        if (!directory.startsWith(prefix)) continue;
        const remainder = directory.slice(prefix.length);
        if (remainder) entries.add(remainder.split('/')[0]);
      }
      return Array.from(entries).sort();
    }

    mkdir(path) {
      const normalized = this.normalize(path);
      const relative = this.relative(normalized);
      if (!relative) return;
      if (this.filesystem.existsSync(relative) || this.filesystem.isDirectorySync(relative)) throw gitFsError('EEXIST', normalized);
      const parent = relative.includes('/') ? relative.slice(0, relative.lastIndexOf('/')) : '';
      if (parent && !this.filesystem.isDirectorySync(parent)) throw gitFsError('ENOENT', parent);
      this.filesystem.mkdirSync(relative);
    }

    rmdir(path, options = {}) {
      const normalized = this.normalize(path);
      const relative = this.relative(normalized);
      if (!relative) throw gitFsError('EBUSY', normalized);
      if (!this.filesystem.isDirectorySync(relative)) {
        if (this.filesystem.existsSync(relative)) throw gitFsError('ENOTDIR', normalized);
        throw gitFsError('ENOENT', normalized);
      }
      const prefix = relative + '/';
      const hasFiles = this.filesystem.listFilesSync().some(file => file.startsWith(prefix));
      const hasDirectories = this.filesystem.listDirectoriesSync().some(dir => dir.startsWith(prefix));
      if ((hasFiles || hasDirectories) && !options?.recursive) throw gitFsError('ENOTEMPTY', normalized);
      this.filesystem.deleteDirectorySync(relative);
    }

    stat(path) {
      const normalized = this.normalize(path);
      const relative = this.relative(normalized);
      const directory = this.filesystem.isDirectorySync(relative);
      const file = !directory && this.filesystem.existsSync(relative);
      if (!directory && !file) throw gitFsError('ENOENT', normalized);
      const bytes = file ? this.filesystem.readFileSync(relative, 'binary') : null;
      // FileSystem caches bytes but does not retain browser File.lastModified values.
      // Use a monotonic timestamp so isomorphic-git never trusts a stale stat cache
      // after the editor changes a same-sized file outside this adapter.
      const mtime = typeof this.filesystem.getModifiedTime === 'function'
        ? this.filesystem.getModifiedTime(relative)
        : (() => {
          let value = this.modifiedAt.get(normalized);
          if (value == null) {
            value = Math.max(Date.now(), this.statClock + 1);
            this.statClock = value;
            this.modifiedAt.set(normalized, value);
          }
          return value;
        })();
      const modified = new Date(mtime);
      return {
        dev: 0,
        ino: 0,
        mode: directory ? 0o40755 : 0o100644,
        nlink: 1,
        uid: 0,
        gid: 0,
        rdev: 0,
        size: bytes?.byteLength || 0,
        blksize: 4096,
        blocks: Math.ceil((bytes?.byteLength || 0) / 512),
        atime: modified,
        mtime: modified,
        ctime: modified,
        birthtime: modified,
        isFile: () => file,
        isDirectory: () => directory,
        isSymbolicLink: () => false
      };
    }

    async flush() {
      await this.filesystem.flush?.();
      return true;
    }
  }


  function myersDiff(oldLines, newLines) {
    const n = oldLines.length;
    const m = newLines.length;
    const max = n + m;
    const trace = [];
    let visited = 0;
    let v = new Map([[1, 0]]);
    for (let d = 0; d <= max; d++) {
      visited += d + 1;
      if (visited > 2000000) return [...oldLines.map(line => ({type:'-', line})), ...newLines.map(line => ({type:'+', line}))];
      trace.push(new Map(v));
      for (let k = -d; k <= d; k += 2) {
        const left = v.has(k - 1) ? v.get(k - 1) : -Infinity;
        const right = v.has(k + 1) ? v.get(k + 1) : -Infinity;
        let x = k === -d || (k !== d && left < right) ? (v.get(k + 1) || 0) : (v.get(k - 1) || 0) + 1;
        let y = x - k;
        while (x < n && y < m && oldLines[x] === newLines[y]) {
          x++;
          y++;
        }
        v.set(k, x);
        if (x >= n && y >= m) {
          let backX = n;
          let backY = m;
          const edits = [];
          for (let depth = trace.length - 1; depth >= 0; depth--) {
            const previous = trace[depth];
            const diagonal = backX - backY;
            const previousLeft = previous.has(diagonal - 1) ? previous.get(diagonal - 1) : -Infinity;
            const previousRight = previous.has(diagonal + 1) ? previous.get(diagonal + 1) : -Infinity;
            const previousDiagonal = diagonal === -depth || (diagonal !== depth && previousLeft < previousRight) ? diagonal + 1 : diagonal - 1;
            const previousX = previous.get(previousDiagonal) || 0;
            const previousY = previousX - previousDiagonal;
            while (backX > previousX && backY > previousY) {
              edits.push({type:' ', line:oldLines[backX - 1]});
              backX--;
              backY--;
            }
            if (depth > 0) {
              if (backX === previousX) {
                edits.push({type:'+', line:newLines[backY - 1]});
                backY--;
              } else {
                edits.push({type:'-', line:oldLines[backX - 1]});
                backX--;
              }
            }
          }
          return edits.reverse();
        }
      }
    }
    return [];
  }

  function splitDiffText(text) {
    if (text === '') return [];
    const lines = text.split('\n');
    if (text.endsWith('\n')) lines.pop();
    return lines;
  }

  function formatUnifiedDiff(path, before, after) {
    const oldBytes = before?.bytes || null;
    const newBytes = after?.bytes || null;
    const oldMode = before?.mode || null;
    const newMode = after?.mode || null;
    const oldTextBytes = oldBytes || new Uint8Array();
    const newTextBytes = newBytes || new Uint8Array();
    const bytesEqual = oldBytes && newBytes && oldBytes.length === newBytes.length && oldBytes.every((value, index) => value === newBytes[index]);
    if (bytesEqual && oldMode === newMode) return '';
    const lines = ['diff --git a/' + path + ' b/' + path];
    const modeText = mode => Number(mode || 0o100644).toString(8).padStart(6, '0');
    if (!oldBytes) lines.push('new file mode ' + modeText(newMode));
    else if (!newBytes) lines.push('deleted file mode ' + modeText(oldMode));
    else if (oldMode !== newMode) lines.push('old mode ' + modeText(oldMode), 'new mode ' + modeText(newMode));
    const hasNul = bytes => bytes.some(value => value === 0);
    if (hasNul(oldTextBytes) || hasNul(newTextBytes)) {
      lines.push('Binary files ' + (oldBytes ? 'a/' + path : '/dev/null') + ' and ' + (newBytes ? 'b/' + path : '/dev/null') + ' differ');
      return lines.join('\n');
    }
    let oldText;
    let newText;
    try {
      oldText = oldBytes ? new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(oldBytes) : '';
      newText = newBytes ? new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(newBytes) : '';
    } catch (_) {
      lines.push('Binary files ' + (oldBytes ? 'a/' + path : '/dev/null') + ' and ' + (newBytes ? 'b/' + path : '/dev/null') + ' differ');
      return lines.join('\n');
    }
    const oldLines = splitDiffText(oldText);
    const newLines = splitDiffText(newText);
    const edits = myersDiff(oldLines, newLines);
    if (oldText.endsWith('\n') !== newText.endsWith('\n') && oldLines.length && newLines.length && oldLines[oldLines.length - 1] === newLines[newLines.length - 1]) {
      const last = edits[edits.length - 1];
      if (last?.type === ' ') edits.splice(-1, 1, {type:'-', line:oldLines[oldLines.length - 1]}, {type:'+', line:newLines[newLines.length - 1]});
    }
    if (!edits.some(edit => edit.type !== ' ')) return lines.join('\n');
    lines.push('--- ' + (oldBytes ? 'a/' + path : '/dev/null'));
    lines.push('+++ ' + (newBytes ? 'b/' + path : '/dev/null'));
    const changed = [];
    for (let i = 0; i < edits.length; i++) if (edits[i].type !== ' ') changed.push(i);
    const ranges = [];
    for (const index of changed) {
      const start = Math.max(0, index - 3);
      const end = Math.min(edits.length, index + 4);
      const previous = ranges[ranges.length - 1];
      if (previous && start <= previous.end) previous.end = Math.max(previous.end, end);
      else ranges.push({start, end});
    }
    let oldFinalIndex = 0;
    let newFinalIndex = 0;
    for (const range of ranges) {
      const oldBefore = edits.slice(0, range.start).filter(edit => edit.type !== '+').length;
      const newBefore = edits.slice(0, range.start).filter(edit => edit.type !== '-').length;
      const chunk = edits.slice(range.start, range.end);
      const oldCount = chunk.filter(edit => edit.type !== '+').length;
      const newCount = chunk.filter(edit => edit.type !== '-').length;
      const oldStart = oldBefore + (oldCount ? 1 : 0);
      const newStart = newBefore + (newCount ? 1 : 0);
      lines.push('@@ -' + oldStart + ',' + oldCount + ' +' + newStart + ',' + newCount + ' @@');
      let oldIndex = oldBefore;
      let newIndex = newBefore;
      for (const edit of chunk) {
        lines.push(edit.type + edit.line);
        if (edit.type === ' ') {
          oldIndex++;
          newIndex++;
          if ((!oldText.endsWith('\n') && oldIndex === oldLines.length) || (!newText.endsWith('\n') && newIndex === newLines.length)) lines.push('\\ No newline at end of file');
        } else if (edit.type === '-') {
          oldIndex++;
          if (!oldText.endsWith('\n') && oldIndex === oldLines.length) lines.push('\\ No newline at end of file');
        } else {
          newIndex++;
          if (!newText.endsWith('\n') && newIndex === newLines.length) lines.push('\\ No newline at end of file');
        }
      }
      oldFinalIndex = oldIndex;
      newFinalIndex = newIndex;
    }
    return lines.join('\n');
  }

  class LocalGitService {
    constructor(filesystem, options = {}) {
      const library = window.git?.default || window.git;
      if (!library || typeof library.init !== 'function') throw new Error('The isomorphic-git library has not loaded.');
      this.git = library;
      this.filesystem = filesystem;
      this.adapter = new GitFileSystemAdapter(filesystem, options.onWrite);
      this.fs = this.adapter.fs;
      this.rootfolder = String(options.rootfolder || '').replace(/^\/+|\/+$/g, '');
      this.queue = Promise.resolve();
      this.statusCache = null;
    }

    resolvePath(path = '/') {
      const cwd = normalizeGitPath(path);
      return normalizeGitPath('/' + [this.rootfolder, cwd.replace(/^\/+/, '')].filter(Boolean).join('/'));
    }

    async _repository(cwd = '/') {
      const start = this.resolvePath(cwd);
      const root = await this.git.findRoot({fs:this.fs, filepath:start});
      return {root, dir:root, start};
    }

    async detect(cwd = '/') {
      try {
        const repository = await this._repository(cwd);
        let branch = null;
        let head = null;
        try { branch = await this.git.currentBranch({fs:this.fs, dir:repository.dir, fullname:false}); } catch (_) {}
        try { head = await this.git.resolveRef({fs:this.fs, dir:repository.dir, ref:'HEAD'}); } catch (_) {}
        return {isRepository:true, root:repository.root, branch, head, bare:false};
      } catch (error) {
        if (error?.code === 'NotFoundError' || error?.name === 'NotFoundError' || /could not find|not found|no git/i.test(error?.message || '')) return {isRepository:false, root:null, branch:null, head:null, bare:false};
        throw error;
      }
    }

    async init(cwd = '/', defaultBranch = 'main') {
      const dir = this.resolvePath(cwd);
      const existing = await this.detect(cwd);
      if (existing.isRepository) return {...existing, reinitialized:true};
      await this.git.init({fs:this.fs, dir, defaultBranch});
      await this.adapter.flush();
      return {...await this.detect(cwd), reinitialized:false};
    }

    _ignoreNodeModules() {
      try {
        if (!this.filesystem.existsSync('.editor/settings.json')) return true;
        const settings = JSON.parse(this.filesystem.readFileSync('.editor/settings.json', 'utf8') || '{}');
        return settings?.ignoreNodeModules !== false;
      } catch (_) {
        return true;
      }
    }

    async status(cwd = '/') {
      const repository = await this._repository(cwd);
      const mergeState = await this._readMergeState(repository);
      const ignoreNodeModules = this._ignoreNodeModules();
      const revision = Number(this.filesystem.revision) || 0;
      const cached = this.statusCache;
      if (cached && cached.cwd === cwd && cached.root === repository.root && cached.revision === revision && cached.ignoreNodeModules === ignoreNodeModules) {
        return {...cached.value, changes:cached.value.changes.map(change => ({...change}))};
      }

      const previousIgnoreNodeModules = this.adapter.ignoreNodeModules;
      this.adapter.ignoreNodeModules = ignoreNodeModules;
      let matrix;
      try {
        matrix = await this.git.statusMatrix({
          fs:this.fs,
          dir:repository.dir,
          filter:filepath => !mergeState?.conflictPaths?.includes(filepath)
        });
      } finally {
        this.adapter.ignoreNodeModules = previousIgnoreNodeModules;
      }
      const changes = matrix.filter(row => row[1] !== row[2] || row[1] !== row[3]).map(row => ({
        path:row[0],
        head:row[1],
        workdir:row[2],
        stage:row[3],
        staged:row[1] !== row[3],
        unstaged:row[2] !== row[3],
        untracked:(row[1] === 0 && row[2] === 2 && row[3] === 0) || (row[1] === 1 && row[2] !== 0 && row[3] === 0)
      }));
      let branch = null;
      let head = null;
      try { branch = await this.git.currentBranch({fs:this.fs, dir:repository.dir, fullname:false}); } catch (_) {}
      try { head = await this.git.resolveRef({fs:this.fs, dir:repository.dir, ref:'HEAD'}); } catch (_) {}
      const value = {root:repository.root, branch, head, changes, clean:changes.length === 0, mergeState};
      this.statusCache = {
        cwd,
        root:repository.root,
        revision:Number(this.filesystem.revision) || 0,
        ignoreNodeModules,
        value
      };
      return {...value, changes:changes.map(change => ({...change}))};
    }


    _repoPath(repository, cwd, value) {
      const input = String(value || '.');
      const target = input.startsWith('/') ? this.resolvePath(input) : normalizeGitPath(this.resolvePath(cwd) + '/' + input);
      const root = repository.root.replace(/\/+$/, '') || '/';
      const prefix = root === '/' ? '/' : root + '/';
      if (target !== root && !target.startsWith(prefix)) throw new Error('pathspec is outside the Git repository: ' + value);
      return target === root ? '.' : target.slice(prefix.length);
    }

    async _selectChanges(repository, cwd, pathspecs = [], options = {}) {
      const matrix = await this.git.statusMatrix({fs:this.fs, dir:repository.dir});
      let specs = pathspecs.map(path => this._repoPath(repository, cwd, path).replace(/\/+$/, '')).filter(Boolean);
      if (!specs.length && options.wholeRepo) return options.trackedOnly ? matrix.filter(row => row[1] !== 0 || row[3] !== 0) : matrix;
      if (!specs.length && options.all) specs = ['.'];
      if (!specs.length) throw new Error('a path or -A/--all is required');
      const selected = matrix.filter(row => {
        if (options.trackedOnly && row[1] === 0 && row[3] === 0) return false;
        return specs.some(spec => spec === '.' || row[0] === spec || row[0].startsWith(spec + '/'));
      });
      if (!selected.length && options.allowEmpty) {
        const root = repository.root.replace(/\/+$/, '');
        const validPath = specs.some(spec => {
          const absolute = spec === '.' ? root : root + '/' + spec;
          const relative = this.adapter.relative(absolute);
          return this.filesystem.existsSync(relative) || this.filesystem.isDirectorySync(relative);
        });
        if (validPath || options.all) return [];
      }
      if (!selected.length) throw new Error('pathspec did not match any files: ' + pathspecs.join(' '));
      return selected;
    }

    async _stage(repository, rows) {
      const additions = [];
      const removals = [];
      for (const row of rows) {
        if (row[2] === row[3]) continue;
        if (row[2] === 0 && row[3] !== 0) removals.push(row[0]);
        else if (row[2] !== 0) additions.push(row[0]);
      }
      if (additions.length) await this.git.add({fs:this.fs, dir:repository.dir, filepath:additions});
      if (removals.length) await this.git.remove({fs:this.fs, dir:repository.dir, filepath:removals});
      return {added:additions.length, removed:removals.length};
    }

    async _unstage(repository, rows) {
      const remove = [];
      let count = 0;
      for (const row of rows) {
        if (row[1] === row[3]) continue;
        count++;
        if (row[1] === 0 && row[3] !== 0) remove.push(row[0]);
        else await this.git.resetIndex({fs:this.fs, dir:repository.dir, filepath:row[0], ref:'HEAD'});
      }
      if (remove.length) await this.git.remove({fs:this.fs, dir:repository.dir, filepath:remove});
      return count;
    }


    async _emptyTree(repository) {
      if (!this.emptyTrees) this.emptyTrees = new Map();
      if (!this.emptyTrees.has(repository.root)) {
        const oid = await this.git.writeTree({fs:this.fs, dir:repository.dir, tree:[]});
        this.emptyTrees.set(repository.root, oid);
      }
      return this.emptyTrees.get(repository.root);
    }

    async _walkDiff(repository, walkers, options = {}) {
      const required = options.requiredIndices || options.required || [];
      const pathspecs = options.pathspecs || [];
      const results = await this.git.walk({
        fs:this.fs,
        dir:repository.dir,
        trees:walkers,
        map:async (filepath, entries) => {
          const types = await Promise.all(entries.map(async entry => entry ? await entry.type() : null));
          if (!types.includes('blob')) return undefined;
          if (required.some(index => types[index] !== 'blob')) return undefined;
          if (options.requiredAnyIndices?.length && !options.requiredAnyIndices.some(index => types[index] === 'blob')) return undefined;
          if (pathspecs.length && !pathspecs.some(path => path === '.' || filepath === path || filepath.startsWith(path + '/'))) return undefined;
          const read = async (entry, index) => {
            if (!entry || types[index] !== 'blob') return {bytes:null, mode:null};
            const mode = await entry.mode();
            if (options.stageIndices?.includes(index)) {
              const oid = await entry.oid();
              const result = await this.git.readBlob({fs:this.fs, dir:repository.dir, oid});
              return {bytes:new Uint8Array(result.blob), mode};
            }
            const content = await entry.content();
            return {bytes:content == null ? new Uint8Array() : new Uint8Array(content), mode};
          };
          const contents = [];
          for (let i = 0; i < entries.length; i++) contents.push(await read(entries[i], i));
          return {path:filepath, contents};
        }
      });
      return (results || []).filter(result => result && result.path && result.path !== '.');
    }

    async _diffOutput(repository, walkers, options = {}) {
      const files = await this._walkDiff(repository, walkers, options);
      const patches = [];
      for (const file of files) {
        const patch = formatUnifiedDiff(file.path, file.contents[options.leftIndex || 0], file.contents[options.rightIndex ?? 1]);
        if (patch) patches.push(patch);
      }
      return patches.join('\n');
    }

    async _readConfig(repository, path) {
      return await this.git.getConfig({fs:this.fs, dir:repository.dir, path});
    }


    _mergeStatePath(repository) {
      const root = String(repository.root || '/').replace(/\/+$/, '');
      return normalizeGitPath((root || '') + '/.git/editor-merge-state.json');
    }

    async _readMergeState(repository) {
      const path = this._mergeStatePath(repository);
      let state;
      try {
        state = JSON.parse(await this.fs.promises.readFile(path, {encoding:'utf8'}));
      } catch (error) {
        if (error?.code === 'ENOENT' || error?.name === 'NotFoundError' || error?.code === 'NotFoundError') return null;
        throw new Error('Could not read the saved merge state: ' + String(error?.message || error));
      }
      if (!state || state.version !== 1 || !state.branch || !/^[0-9a-f]{40}$/i.test(String(state.currentHead || '')) || !/^[0-9a-f]{40}$/i.test(String(state.targetOid || '')) || !Array.isArray(state.conflictPaths)) {
        throw new Error('The saved merge state is invalid. Do not edit or remove .git/editor-merge-state.json manually; preserve the workspace and inspect its Git metadata.');
      }
      state.conflictPaths = Array.from(new Set(state.conflictPaths.map(path => String(path || '')).filter(Boolean)));
      state.resolvedPaths = Array.from(new Set((Array.isArray(state.resolvedPaths) ? state.resolvedPaths : []).map(path => String(path || '')).filter(path => state.conflictPaths.includes(path))));
      state.phase = state.phase || 'conflicted';
      if (!state.conflictPaths.length) throw new Error('The saved merge state has no conflict paths. Preserve the workspace and inspect its Git metadata.');
      let head = null;
      try { head = await this.git.resolveRef({fs:this.fs, dir:repository.dir, ref:'HEAD'}); } catch (_) {}
      if (head && head !== state.currentHead) {
        try {
          const committed = await this.git.readCommit({fs:this.fs, dir:repository.dir, oid:head});
          const parents = committed.commit?.parent || [];
          if (parents[0] === state.currentHead && parents[1] === state.targetOid) {
            await this._clearMergeState(repository);
            return null;
          }
        } catch (_) {}
        throw new Error('The current branch moved while a merge was in progress. The saved merge state no longer matches HEAD; preserve the workspace and inspect the Git history before continuing.');
      }
      return state;
    }

    async getMergeState(cwd = '/') {
      return await this._readMergeState(await this._repository(cwd));
    }

    async _writeMergeState(repository, state) {
      await this.fs.promises.writeFile(this._mergeStatePath(repository), JSON.stringify(state), {encoding:'utf8'});
      await this.adapter.flush();
    }

    async _clearMergeState(repository) {
      try { await this.fs.promises.unlink(this._mergeStatePath(repository)); }
      catch (error) {
        if (error?.code !== 'ENOENT' && error?.name !== 'NotFoundError' && error?.code !== 'NotFoundError') throw error;
      }
      await this.adapter.flush();
    }

    async _readMergeCommitFile(repository, oid, filepath) {
      if (!oid) return {exists:false, binary:false, text:null, oid:null};
      let blobOid = null;
      await this.git.walk({
        fs:this.fs,
        dir:repository.dir,
        trees:[this.git.TREE({ref:oid})],
        map:async (path, [entry]) => {
          if (path !== filepath || !entry || await entry.type() !== 'blob') return undefined;
          blobOid = await entry.oid();
          return blobOid;
        }
      });
      if (!blobOid) return {exists:false, binary:false, text:null, oid:null};
      const result = await this.git.readBlob({fs:this.fs, dir:repository.dir, oid:blobOid});
      const bytes = new Uint8Array(result.blob);
      if (bytes.includes(0)) return {exists:true, binary:true, text:null, oid:blobOid};
      try {
        return {exists:true, binary:false, text:new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(bytes), oid:blobOid};
      } catch (_) {
        return {exists:true, binary:true, text:null, oid:blobOid};
      }
    }

    async getMergeConflict(cwd = '/', filepath) {
      const path = String(filepath || '');
      const repository = await this._repository(cwd);
      const state = await this._readMergeState(repository);
      if (!state) throw new Error('There is no merge in progress.');
      if (state.phase !== 'conflicted') throw new Error('The merge was interrupted before conflict preparation finished. Abort the merge and start again.');
      if (!state.conflictPaths.includes(path)) throw new Error('This file is not part of the active merge: ' + path);
      const [base, current, incoming] = await Promise.all([
        this._readMergeCommitFile(repository, state.mergeBase, path),
        this._readMergeCommitFile(repository, state.currentHead, path),
        this._readMergeCommitFile(repository, state.targetOid, path)
      ]);
      const absolutePath = this.resolvePath('/' + path);
      const relativePath = this.adapter.relative(absolutePath);
      const resultExists = this.filesystem.existsSync(relativePath) && !this.filesystem.isDirectorySync(relativePath);
      let result = {exists:resultExists, binary:false, text:null};
      if (resultExists) {
        const raw = this.filesystem.readFileSync(relativePath, 'binary');
        const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw || []);
        if (bytes.includes(0)) result.binary = true;
        else {
          try { result.text = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(bytes); }
          catch (_) { result.binary = true; }
        }
      }
      const binary = base.binary || current.binary || incoming.binary || result.binary;
      return {
        path,
        branch:state.branch,
        target:state.target,
        baseExists:base.exists,
        currentExists:current.exists,
        incomingExists:incoming.exists,
        resultExists,
        binary,
        baseText:binary ? null : base.text,
        currentText:binary ? null : current.text,
        incomingText:binary ? null : incoming.text,
        resultText:binary ? null : result.text
      };
    }

    async resolveMergeConflict(cwd = '/', filepath, resolution = {}) {
      const path = String(filepath || '');
      const repository = await this._repository(cwd);
      const state = await this._readMergeState(repository);
      if (!state) throw new Error('There is no merge in progress.');
      if (state.phase !== 'conflicted') throw new Error('The merge was interrupted before conflict preparation finished. Abort the merge and start again.');
      if (!state.conflictPaths.includes(path)) throw new Error('This file is not part of the active merge: ' + path);
      const absolutePath = this.resolvePath('/' + path);
      const relativePath = this.adapter.relative(absolutePath);
      let deleted = !!resolution.deleted;
      let bytes = null;
      if (resolution.side) {
        const sideRefs = {base:state.mergeBase, current:state.currentHead, incoming:state.targetOid};
        if (!Object.prototype.hasOwnProperty.call(sideRefs, resolution.side)) throw new Error('Choose the base, current, or incoming version.');
        const version = await this._readMergeCommitFile(repository, sideRefs[resolution.side], path);
        deleted = !version.exists;
        if (version.exists) {
          if (!version.oid) throw new Error('The selected version of ' + path + ' has no readable Git blob.');
          const blob = await this.git.readBlob({fs:this.fs, dir:repository.dir, oid:version.oid});
          bytes = new Uint8Array(blob.blob);
        }
      } else if (!deleted && typeof resolution.text === 'string') {
        bytes = new TextEncoder().encode(resolution.text);
      } else if (!deleted) {
        throw new Error('The merge editor did not provide a resolved file or a version to accept.');
      }

      if (deleted) {
        try { await this.fs.promises.unlink(absolutePath); }
        catch (error) { if (error?.code !== 'ENOENT') throw error; }
        await this.git.remove({fs:this.fs, dir:repository.dir, filepath:path});
      } else {
        await this.fs.promises.writeFile(absolutePath, bytes);
        await this.git.add({fs:this.fs, dir:repository.dir, filepath:path});
      }

      state.resolvedPaths = Array.from(new Set([...state.resolvedPaths, path]));
      await this._writeMergeState(repository, state);
      this.statusCache = null;
      return {path, deleted, resolvedPaths:state.resolvedPaths.slice(), conflictPaths:state.conflictPaths.slice()};
    }

    async continueMerge(cwd = '/', message = '') {
      const repository = await this._repository(cwd);
      const state = await this._readMergeState(repository);
      if (!state) throw new Error('There is no merge in progress.');
      if (state.phase !== 'conflicted') throw new Error('The merge was interrupted before conflict preparation finished. Abort the merge and start again.');
      const unresolved = state.conflictPaths.filter(path => !state.resolvedPaths.includes(path));
      if (unresolved.length) {
        throw new Error('Resolve and stage every conflicting file before continuing. Still unresolved: ' + unresolved.join(', '));
      }
      const branch = await this.git.currentBranch({fs:this.fs, dir:repository.dir, fullname:false});
      const head = await this.git.resolveRef({fs:this.fs, dir:repository.dir, ref:'HEAD'});
      if (branch !== state.branch || head !== state.currentHead) throw new Error('The checked-out branch changed during this merge. Do not continue until the saved merge state has been inspected.');

      // Re-stage the resolved paths so edits made after the merge editor was
      // opened are included, while preserving the cleanly merged index entries.
      for (const path of state.conflictPaths) {
        const absolutePath = this.resolvePath('/' + path);
        const relativePath = this.adapter.relative(absolutePath);
        if (this.filesystem.existsSync(relativePath) && !this.filesystem.isDirectorySync(relativePath)) {
          await this.git.add({fs:this.fs, dir:repository.dir, filepath:path});
        } else {
          await this.git.remove({fs:this.fs, dir:repository.dir, filepath:path});
        }
      }

      const name = await this._readConfig(repository, 'user.name');
      const email = await this._readConfig(repository, 'user.email');
      if (!name || !email) throw new Error('Author identity unknown. Set it with: git config user.name "Your Name" and git config user.email "you@example.com"');
      const commitMessage = String(message || state.message || '').trim() || ('Merge ' + String(state.target || 'incoming branch') + ' into ' + state.branch);
      const oid = await this.git.commit({
        fs:this.fs,
        dir:repository.dir,
        ref:'refs/heads/' + state.branch,
        parent:[state.currentHead, state.targetOid],
        message:commitMessage,
        author:{name:String(name), email:String(email)},
        committer:{name:String(name), email:String(email)}
      });
      await this._clearMergeState(repository);
      this.statusCache = null;
      return {output:'Completed merge into ' + state.branch + ' with merge commit ' + oid.slice(0, 7) + '.', value:{changed:true, mergeCommit:true, head:oid, previousHead:state.currentHead, target:state.target, targetOid:state.targetOid, branch:state.branch}};
    }

    async abortMerge(cwd = '/') {
      const repository = await this._repository(cwd);
      const state = await this._readMergeState(repository);
      if (!state) throw new Error('There is no merge in progress.');
      const head = await this.git.resolveRef({fs:this.fs, dir:repository.dir, ref:'HEAD'});
      if (head !== state.currentHead) throw new Error('The current branch moved during this merge. The Editor will not reset a different HEAD automatically.');
      if (typeof this.git.abortMerge !== 'function') throw new Error('The bundled Git engine does not support safely aborting an interrupted merge.');
      await this.git.abortMerge({fs:this.fs, dir:repository.dir, commit:state.currentHead});
      await this._clearMergeState(repository);
      this.statusCache = null;
      return {output:'Aborted the merge. The current branch remains at ' + state.currentHead.slice(0, 7) + '.', value:{changed:true, head:state.currentHead, branch:state.branch}};
    }

    async pushStatus(cwd = '/') {
      const repository = await this._repository(cwd);
      const branch = await this.git.currentBranch({fs:this.fs, dir:repository.dir, fullname:false});
      let head = null;
      try { head = await this.git.resolveRef({fs:this.fs, dir:repository.dir, ref:'HEAD'}); } catch (_) {}
      const remoteUrl = await this._readConfig(repository, 'remote.origin.url');
      const lastPushedLocal = await this._readConfig(repository, 'remote.origin.lastPushedLocal') || '';
      const lastPush = await this._readConfig(repository, 'remote.origin.lastPush') || '';
      const lastFetch = await this._readConfig(repository, 'remote.origin.lastFetch') || '';
      const lastFetchBranch = await this._readConfig(repository, 'remote.origin.lastFetchBranch') || '';
      const lastFetchAt = await this._readConfig(repository, 'remote.origin.lastFetchAt') || '';
      const lastFetchComplete = await this._readConfig(repository, 'remote.origin.lastFetchComplete') || '';
      const lastFetchShallow = await this._readConfig(repository, 'remote.origin.lastFetchShallow') || '';
      const remoteUpdated = !!lastFetch && !!lastPush && String(lastFetchBranch) === String(branch) && String(lastFetch) !== String(lastPush);
      return {remoteUrl:remoteUrl ? String(remoteUrl) : null, branch, head, lastPushedLocal:String(lastPushedLocal), lastPush:String(lastPush), lastFetch:String(lastFetch), lastFetchBranch:String(lastFetchBranch), lastFetchAt:String(lastFetchAt), lastFetchComplete:String(lastFetchComplete), lastFetchShallow:String(lastFetchShallow), remoteUpdated, ahead:!!remoteUrl && !!head && head !== String(lastPushedLocal)};
    }

    _parseGitHubRemote(url) {
      const value = String(url || '').trim();
      const match = value.match(/^(?:https?:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+)\/([^/]+?)(?:\.git)?\/?$/i);
      if (!match) throw new Error('GitHub push currently supports GitHub remotes in HTTPS or SSH URL format.');
      return {owner:match[1], repo:match[2]};
    }

    async _getCommitChanges(repository, oid) {
      const entries = await this.git.log({fs:this.fs, dir:repository.dir, ref:oid, depth:1, includeChanges:true});
      const entry = entries[0];
      if (!entry) throw new Error('The local commit could not be read.');
      const changes = [];
      for (const change of entry.commit.changes || []) {
        const [newOid, oldOid, path] = change;
        if (!newOid) {
          changes.push({path, type:'deleted', mode:'100644', sha:null});
          continue;
        }
        const blob = await this.git.readBlob({fs:this.fs, dir:repository.dir, oid:newOid});
        changes.push({path, type:oldOid ? 'modified' : 'added', mode:'100644', data:new Uint8Array(blob.blob)});
      }
      return {entry, changes};
    }

    async _collectGitHttpRequestBody(body) {
      if (body == null) return undefined;
      if (body instanceof Uint8Array) return body;
      if (body instanceof ArrayBuffer) return new Uint8Array(body);
      if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);

      const chunks = [];
      let byteLength = 0;
      for await (const chunk of body) {
        let bytes;
        if (chunk instanceof Uint8Array) bytes = chunk;
        else if (chunk instanceof ArrayBuffer) bytes = new Uint8Array(chunk);
        else if (ArrayBuffer.isView(chunk)) bytes = new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
        else throw new TypeError('Git HTTP request bodies must contain binary chunks.');
        chunks.push(bytes);
        byteLength += bytes.byteLength;
      }

      const result = new Uint8Array(byteLength);
      let offset = 0;
      for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return result;
    }

    async _createGitHttpClient(remoteUrl) {
      if (window.__workersConfigReady) await window.__workersConfigReady;
      const configuredProxy = String(window.WorkerConfig?.proxy || '').trim();
      if (!configuredProxy) throw new Error('GitHub smart-HTTP fetch requires the configured CORS proxy. Check workers.json and reload the Editor.');

      const remote = new URL(remoteUrl);
      if (remote.protocol !== 'https:' || remote.hostname.toLowerCase() !== 'github.com') {
        throw new Error('GitHub smart-HTTP fetch only supports HTTPS GitHub remotes.');
      }
      const remotePath = remote.pathname.replace(/\/+$/, '');

      return {
        request: async ({url, method = 'GET', headers = {}, body, signal}) => {
          const target = new URL(url);
          if (target.origin !== remote.origin || (target.pathname !== remotePath && !target.pathname.startsWith(remotePath + '/'))) {
            throw new Error('GitHub returned a Git transport URL outside the configured repository.');
          }

          const proxyUrl = new URL(configuredProxy);
          proxyUrl.searchParams.set('url', target.href);

          const requestHeaders = new Headers(headers);
          const token = window.GitHubService?.getToken?.();
          if (token) requestHeaders.set('Authorization', 'Basic ' + btoa(token + ':x-oauth-basic'));

          const requestBody = await this._collectGitHttpRequestBody(body);
          const requestOptions = {
            method,
            headers:requestHeaders,
            cache:'no-store',
            credentials:'omit'
          };
          if (signal) requestOptions.signal = signal;
          if (requestBody && method !== 'GET' && method !== 'HEAD') requestOptions.body = requestBody;

          let response = await fetch(proxyUrl.href, requestOptions);
          if (response.status === 401 && token) {
            try { await response.body?.cancel(); } catch (_) {}
            window.GitHubService?.signOut?.();
            requestHeaders.delete('Authorization');
            response = await fetch(proxyUrl.href, requestOptions);
          }

          const responseHeaders = {};
          response.headers.forEach((value, key) => {
            responseHeaders[key.toLowerCase()] = value;
          });

          let responseBody;
          if (response.body?.getReader) {
            responseBody = (async function*() {
              const reader = response.body.getReader();
              try {
                while (true) {
                  const item = await reader.read();
                  if (item.done) break;
                  if (item.value?.byteLength) yield new Uint8Array(item.value);
                }
              } finally {
                try { reader.releaseLock(); } catch (_) {}
              }
            })();
          } else {
            const bytes = new Uint8Array(await response.arrayBuffer());
            responseBody = bytes.byteLength ? [bytes] : [];
          }

          return {
            url:response.headers.get('x-final-url') || target.href,
            method,
            headers:responseHeaders,
            body:responseBody,
            statusCode:response.status,
            statusMessage:response.statusText
          };
        }
      };
    }

    async fetch(cwd = '/', remoteName = 'origin', branchName = null, maxCommits = 20) {
      if (remoteName !== 'origin') throw new Error('Only the origin remote is supported for GitHub fetch.');
      maxCommits = Number(maxCommits);
      if (!Number.isInteger(maxCommits) || maxCommits < 1 || maxCommits > 100) throw new Error('Fetch depth must be a whole number from 1 to 100.');

      const repository = await this._repository(cwd);
      if (await this._readMergeState(repository)) throw new Error('A merge is in progress. Finish or abort it before fetching another revision.');
      const localBranch = await this.git.currentBranch({fs:this.fs, dir:repository.dir, fullname:false});
      if (!branchName && !localBranch) throw new Error('Specify a remote branch while HEAD is detached.');
      const configuredMerge = localBranch ? await this._readConfig(repository, 'branch.' + localBranch + '.merge') : null;
      const branch = String(branchName || configuredMerge || localBranch || '').replace(/^refs\/heads\//, '');
      if (!branch) throw new Error('Specify a branch to fetch from origin.');

      const remoteUrl = await this._readConfig(repository, 'remote.origin.url');
      if (!remoteUrl) throw new Error('No remote named origin. Add one with git remote add origin https://github.com/owner/repository.git.');
      const {owner, repo} = this._parseGitHubRemote(remoteUrl);
      const httpRemoteUrl = 'https://github.com/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) + '.git';
      const http = await this._createGitHttpClient(httpRemoteUrl);

      // isomorphic-git maps fetched branch refs through remote.<name>.fetch.
      // Older workspaces created by the Editor may not have that config yet.
      const fetchRefspec = await this._readConfig(repository, 'remote.origin.fetch');
      if (!fetchRefspec) {
        await this.git.setConfig({
          fs:this.fs,
          dir:repository.dir,
          path:'remote.origin.fetch',
          value:'+refs/heads/*:refs/remotes/origin/*'
        });
      }

      const ref = 'refs/remotes/origin/' + branch;
      const previousHead = String(await this._readConfig(repository, 'remote.origin.lastFetch') || '');
      const lastPush = String(await this._readConfig(repository, 'remote.origin.lastPush') || '');

      const fetched = await this.git.fetch({
        fs:this.fs,
        http,
        dir:repository.dir,
        url:httpRemoteUrl,
        remote:remoteName,
        ref:branch,
        remoteRef:'refs/heads/' + branch,
        singleBranch:true,
        depth:maxCommits,
        tags:false
      });

      const sha = String(fetched.fetchHead || '');
      if (!sha) {
        try { await this.git.deleteRef({fs:this.fs, dir:repository.dir, ref}); }
        catch (error) { if (error?.name !== 'NotFoundError' && error?.code !== 'ENOENT') throw error; }
        await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastFetch', value:''});
        await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastFetchComplete', value:''});
        await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastFetchShallow', value:'false'});
        await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastFetchBranch', value:branch});
        await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastFetchAt', value:new Date().toISOString()});
        await this.adapter.flush();
        return {output:'origin/' + branch + ' is empty or does not exist.', value:{branch, commitSha:null, changed:!!previousHead, empty:true, downloadedObjects:false}};
      }
      if (!/^[0-9a-f]{40}$/i.test(sha)) throw new Error('The Git transport returned an invalid commit object ID.');

      // Explicitly maintain the tracking ref expected by the Editor's merge
      // and pull commands, even when an older repository had a custom refspec.
      await this.git.writeRef({fs:this.fs, dir:repository.dir, ref, value:sha, force:true});

      const shallowPath = repository.root.replace(/\/+$/, '') + '/.git/shallow';
      let shallowText = '';
      try { shallowText = await this.fs.promises.readFile(shallowPath, {encoding:'utf8'}); }
      catch (error) { if (error?.code !== 'ENOENT') throw error; }
      const shallow = new Set(String(shallowText || '').split(/\r?\n/).filter(Boolean));

      await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastFetch', value:sha});
      await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastFetchComplete', value:sha});
      await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastFetchShallow', value:shallow.size ? 'true' : 'false'});
      await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastFetchBranch', value:branch});
      await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastFetchAt', value:new Date().toISOString()});
      await this.adapter.flush();

      const changed = !!previousHead && previousHead !== sha;
      const differsFromLastPush = !!lastPush && lastPush !== sha;
      const depthMessage = shallow.size
        ? ' The fetched history is shallow; increase the fetch depth to retrieve older commits.'
        : ' The fetched history is complete.';
      return {
        output:'Fetched origin/' + branch + ' at ' + sha.slice(0, 7) + (differsFromLastPush ? ' (different from the last pushed commit).' : '.') + ' Retrieved the original Git objects through smart HTTP.' + depthMessage + ' The working tree was not changed.',
        value:{branch, commitSha:sha, changed, differsFromLastPush, shallow:shallow.size > 0}
      };
    }

    async mergeFastForward(cwd = '/', targetRef = null) {
      if (!targetRef) throw new Error('git merge --ff-only: specify a branch or remote-tracking ref.');
      const status = await this.status(cwd);
      if (!status.branch || !status.head) throw new Error('Cannot merge while HEAD is detached or the current branch has no commits.');
      if (!status.clean) throw new Error('Cannot merge with staged, unstaged, or untracked changes. Commit or stash them first.');
      const repository = await this._repository(cwd);
      if (await this._readMergeState(repository)) throw new Error('A merge is already in progress. Continue or abort it first.');
      const target = String(targetRef);
      const targetOid = await this.git.resolveRef({fs:this.fs, dir:repository.dir, ref:target});
      if (targetOid === status.head) return {output:'Already up to date.', value:{changed:false, head:status.head, branch:status.branch}};
      if (typeof this.git.findMergeBase !== 'function' || typeof this.git.merge !== 'function' || typeof this.git.checkout !== 'function') throw new Error('The installed Git engine does not expose the required merge operations.');
      const bases = await this.git.findMergeBase({fs:this.fs, dir:repository.dir, oids:[status.head, targetOid]});
      if (!Array.isArray(bases) || bases.length === 0) throw new Error('The current branch and ' + target + ' do not share a fetched merge base. Fetch more history, or initialize this workspace from a real Git commit before merging. No local files or branch refs were changed.');
      if (bases.length !== 1) throw new Error('This merge has multiple merge bases, which the current Git engine cannot resolve safely.');
      await this.git.checkout({fs:this.fs, dir:repository.dir, ref:target, noUpdateHead:true, dryRun:true, force:false});
      const result = await this.git.merge({
        fs:this.fs,
        dir:repository.dir,
        ours:status.branch,
        theirs:target,
        fastForward:true,
        fastForwardOnly:true,
        abortOnConflict:true
      });
      if (result.fastForward) await this.git.checkout({fs:this.fs, dir:repository.dir, ref:'HEAD', force:false});
      const updated = await this.status(cwd);
      if (!updated.clean) throw new Error('The branch ref was updated, but the working tree did not finish checking out cleanly. Inspect Git status before continuing.');
      const newHead = updated.head || status.head;
      if (result.alreadyMerged) return {output:'Already up to date. ' + status.branch + ' already contains ' + target + '.', value:{changed:false, head:newHead, branch:status.branch}};
      if (result.fastForward && target.startsWith('refs/remotes/origin/')) {
        await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastPushedLocal', value:newHead});
        await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastPush', value:newHead});
        await this.adapter.flush();
      }
      return {output:'Fast-forwarded ' + status.branch + ' to ' + target + ' (' + String(newHead).slice(0, 7) + ').', value:{changed:!!result.fastForward, head:newHead, previousHead:status.head, branch:status.branch, target}};
    }

    async mergeBranch(cwd = '/', targetRef = null) {
      if (!targetRef) throw new Error('git merge: specify one branch or remote-tracking ref.');
      const repository = await this._repository(cwd);
      if (await this._readMergeState(repository)) throw new Error('A merge is already in progress. Continue or abort it first.');
      const status = await this.status(cwd);
      if (!status.branch || !status.head) throw new Error('Cannot merge while HEAD is detached or the current branch has no commits.');
      if (!status.clean) throw new Error('Cannot merge with staged, unstaged, or untracked changes. Commit or restore them first.');
      const target = String(targetRef);
      const targetOid = await this.git.resolveRef({fs:this.fs, dir:repository.dir, ref:target});
      if (targetOid === status.head) return {output:'Already up to date.', value:{changed:false, head:status.head, branch:status.branch, target}};
      if (typeof this.git.findMergeBase !== 'function' || typeof this.git.merge !== 'function' || typeof this.git.checkout !== 'function') throw new Error('The installed Git engine does not expose the required merge operations.');
      const bases = await this.git.findMergeBase({fs:this.fs, dir:repository.dir, oids:[status.head, targetOid]});
      if (!Array.isArray(bases) || bases.length === 0) throw new Error('The current branch and ' + target + ' do not share a fetched merge base. Fetch more history before merging. No merge was started.');
      if (bases.length !== 1) throw new Error('This merge has multiple merge bases, which the current Git engine cannot resolve safely.');
      const name = await this._readConfig(repository, 'user.name');
      const email = await this._readConfig(repository, 'user.email');
      if (!name || !email) throw new Error('Author identity unknown. Set it with: git config user.name "Your Name" and git config user.email "you@example.com"');

      await this.git.checkout({fs:this.fs, dir:repository.dir, ref:target, noUpdateHead:true, dryRun:true, force:false});
      const mergeOptions = {
        fs:this.fs,
        dir:repository.dir,
        ours:status.branch,
        theirs:target,
        fastForward:true,
        fastForwardOnly:false,
        author:{name:String(name), email:String(email)},
        committer:{name:String(name), email:String(email)}
      };

      // Preflight with abortOnConflict so the merge engine reports the complete
      // conflict set without touching the index or worktree. Persist that set
      // before running the real merge, making interrupted merges recoverable.
      let conflictData = null;
      try {
        await this.git.merge({...mergeOptions, dryRun:true, abortOnConflict:true});
      } catch (error) {
        if (error?.name !== 'MergeConflictError') throw error;
        conflictData = error.data || {};
      }

      if (conflictData) {
        const conflictPaths = Array.from(new Set([
          ...(conflictData.filepaths || []),
          ...(conflictData.bothModified || []),
          ...(conflictData.deleteByUs || []),
          ...(conflictData.deleteByTheirs || [])
        ].map(path => String(path || '')).filter(Boolean))).sort();
        if (!conflictPaths.length) throw new Error('The Git engine reported a merge conflict without identifying any files. No merge was started.');
        const targetName = target.replace(/^refs\/(remotes\/|heads\/)?/, '');
        const mergeState = {
          version:1,
          branch:status.branch,
          currentHead:status.head,
          target,
          targetName,
          targetOid,
          mergeBase:bases[0],
          conflictPaths,
          resolvedPaths:[],
          phase:'preparing',
          message:"Merge '" + targetName + "' into " + status.branch,
          startedAt:new Date().toISOString()
        };
        await this._writeMergeState(repository, mergeState);
        try {
          await this.git.merge({...mergeOptions, abortOnConflict:false});
        } catch (error) {
          if (error?.name !== 'MergeConflictError') {
            let abortError = null;
            try { await this.git.abortMerge({fs:this.fs, dir:repository.dir, commit:status.head}); }
            catch (failure) { abortError = failure; }
            if (!abortError) {
              try { await this._clearMergeState(repository); }
              catch (failure) { abortError = failure; }
            }
            if (abortError) {
              mergeState.phase = 'recovery-required';
              mergeState.recoveryError = String(abortError.message || abortError);
              try { await this._writeMergeState(repository, mergeState); }
              catch (failure) { error.message = String(error.message || error) + ' Merge recovery metadata could not be saved: ' + String(failure.message || failure); }
              error.message = String(error.message || error) + ' The merge cleanup also failed: ' + String(abortError.message || abortError) + '. Reopen Source Control and use Abort Merge to retry recovery.';
            }
            throw error;
          }
          const actualPaths = Array.from(new Set([
            ...(error.data?.filepaths || []),
            ...(error.data?.bothModified || []),
            ...(error.data?.deleteByUs || []),
            ...(error.data?.deleteByTheirs || [])
          ].map(path => String(path || '')).filter(Boolean)));
          if (actualPaths.some(path => !conflictPaths.includes(path))) {
            mergeState.conflictPaths = Array.from(new Set([...conflictPaths, ...actualPaths])).sort();
          }
          mergeState.phase = 'conflicted';
          await this._writeMergeState(repository, mergeState);
        }
        this.statusCache = null;
        await this.adapter.flush();
        return {
          output:'Merge paused with ' + conflictPaths.length + ' conflicting file' + (conflictPaths.length === 1 ? '' : 's') + '. Resolve each file in the Merge Editor, then continue or abort the merge.',
          value:{changed:true, mergeInProgress:true, conflictPaths, branch:status.branch, target, targetOid}
        };
      }

      const result = await this.git.merge({...mergeOptions, abortOnConflict:true});
      if (result.fastForward) await this.git.checkout({fs:this.fs, dir:repository.dir, ref:'HEAD', force:false});
      const updated = await this.status(cwd);
      if (!updated.clean) throw new Error('Git updated the branch, but the worktree is not clean afterward. Inspect Git status before continuing.');
      const newHead = updated.head || status.head;
      if (result.alreadyMerged) return {output:'Already up to date. ' + status.branch + ' already contains ' + target + '.', value:{changed:false, head:newHead, branch:status.branch, target}};
      if (result.fastForward && target.startsWith('refs/remotes/origin/')) {
        await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastPushedLocal', value:newHead});
        await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastPush', value:newHead});
        await this.adapter.flush();
      }
      if (result.mergeCommit) return {output:'Merged ' + target + ' into ' + status.branch + ' with merge commit ' + String(newHead).slice(0, 7) + '.', value:{changed:true, mergeCommit:true, head:newHead, previousHead:status.head, target, targetOid, branch:status.branch}};
      if (result.fastForward) return {output:'Fast-forwarded ' + status.branch + ' to ' + target + ' (' + String(newHead).slice(0, 7) + ').', value:{changed:true, fastForward:true, head:newHead, previousHead:status.head, target, branch:status.branch}};
      throw new Error('Git reported a successful merge but did not create a merge commit or fast-forward the branch.');
    }

    async pull(cwd = '/', remoteName = 'origin', branchName = null, maxCommits = 20) {
      if (remoteName !== 'origin') throw new Error('git pull currently supports only the origin remote.');
      if (await this.getMergeState(cwd)) throw new Error('A merge is in progress. Continue or abort it before pulling.');
      const before = await this.status(cwd);
      if (!before.branch || !before.head) throw new Error('Cannot pull while HEAD is detached or the current branch has no commits.');
      if (!before.clean) throw new Error('Cannot pull with staged, unstaged, or untracked changes. Commit or stash them first.');
      const repository = await this._repository(cwd);
      const configuredMerge = await this._readConfig(repository, 'branch.' + before.branch + '.merge');
      const targetBranch = String(branchName || configuredMerge || before.branch).replace(/^refs\/heads\//, '');
      if (!targetBranch || targetBranch.includes('..') || targetBranch.startsWith('/') || targetBranch.endsWith('/')) throw new Error('git pull: invalid remote branch name.');
      const fetched = await this.fetch(cwd, remoteName, targetBranch, maxCommits);
      if (!fetched.value?.commitSha) throw new Error('Cannot pull because origin/' + targetBranch + ' is empty or does not exist.');
      const merged = await this.mergeFastForward(cwd, 'refs/remotes/' + remoteName + '/' + targetBranch);
      return {
        output:fetched.output + '\n' + merged.output,
        value:{branch:targetBranch, fetched:fetched.value, merged:merged.value}
      };
    }

    async push(cwd = '/', remoteName = 'origin', branchName = null) {
      if (remoteName !== 'origin') throw new Error('Only the origin remote is supported for GitHub pushes.');
      const repository = await this._repository(cwd);
      if (await this._readMergeState(repository)) throw new Error('A merge is in progress. Complete or abort it before pushing.');
      const branch = branchName || await this.git.currentBranch({fs:this.fs, dir:repository.dir, fullname:false});
      if (!branch) throw new Error('Cannot push while HEAD is detached.');
      const remoteUrl = await this._readConfig(repository, 'remote.origin.url');
      if (!remoteUrl) throw new Error('No remote named origin. Add one with git remote add origin https://github.com/owner/repository.git.');
      const {owner, repo} = this._parseGitHubRemote(remoteUrl);
      const head = await this.git.resolveRef({fs:this.fs, dir:repository.dir, ref:'HEAD'});
      const tracking = await this.pushStatus(cwd);
      if (head === tracking.lastPushedLocal) return {output:'Everything up-to-date', value:{changed:false, head}};
      const {entry, changes} = await this._getCommitChanges(repository, head);
      const parents = entry.commit.parent || [];
      const isMergeCommit = parents.length === 2;
      if (parents.length > 2) throw new Error('Git octopus merges cannot be published by the current GitHub integration.');
      const parent = parents[0] || '';
      if (parent !== tracking.lastPushedLocal) throw new Error('Your local branch has multiple unpushed commits or its history diverged. Fetch is available, but publishing that history is not supported yet.');
      if (!window.GitHubService?.isSignedIn?.()) throw new Error('Sign in to GitHub before pushing this repository.');
      if (typeof window.GitHubService.commitAndPush !== 'function' || typeof window.GitHubService.getRemoteState !== 'function') throw new Error('GitHub push support has not loaded.');
      const remoteBranch = branchName || branch;
      const expectedRemoteSha = isMergeCommit ? tracking.lastFetch : tracking.lastPush;
      if (isMergeCommit && (!expectedRemoteSha || parents[1] !== expectedRemoteSha)) throw new Error('This merge commit does not match the most recently fetched origin commit. Fetch again and create a new merge before pushing.');
      const remote = await window.GitHubService.getRemoteState(owner, repo, remoteBranch);
      if (String(remote.commitSha || '') !== String(expectedRemoteSha || '')) throw new Error('The GitHub branch has changed since the local commit was based on it. Fetch and reconcile the remote changes before retrying.');
      if (isMergeCommit && remote.truncated) throw new Error('The fetched GitHub tree is truncated, so the merge result cannot be safely published as a complete snapshot.');
      const pushChanges = isMergeCommit
        ? await window.GitHubService.compareWorkingTree(this.filesystem, remote.tree)
        : changes;
      if (!pushChanges.length) throw new Error('The local commit contains no file changes to push.');
      const result = await window.GitHubService.commitAndPush({
        owner,
        repo,
        branch:remoteBranch,
        message:String(entry.commit.message || '').trim(),
        fs:this.filesystem,
        changesOverride:pushChanges,
        expectedRemoteSha,
        parentsOverride:isMergeCommit ? [tracking.lastPush, tracking.lastFetch] : null
      });
      await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastPushedLocal', value:head});
      await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastPush', value:result.commitSha});
      await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastFetch', value:result.commitSha});
      await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastFetchComplete', value:''});
      await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastFetchBranch', value:remoteBranch});
      await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.lastFetchAt', value:new Date().toISOString()});
      await this.adapter.flush();
      return {output:'To ' + remoteUrl + '\n   ' + tracking.lastPush.slice(0, 7) + '..' + result.commitSha.slice(0, 7) + '  ' + branch + ' -> ' + branch, value:{...result, localHead:head}};
    }

    async run(args = [], context = {}) {
      const command = Array.from(args || [], value => String(value));
      const operation = command[0] || '--help';
      if (operation === '--version' || operation === '-v') {
        const version = typeof this.git.version === 'function' ? await this.git.version() : 'unknown';
        return {output:'git version ' + version + ' (isomorphic-git)', value:version};
      }
      const cwd = context.cwd || '/';
      if (['add','restore','restore-commit','reset','commit','branch','switch','checkout','tag'].includes(operation)) {
        const repository = await this._repository(cwd);
        if (await this._readMergeState(repository)) throw new Error('A merge is in progress. Resolve its conflicts and continue or abort it before running git ' + operation + '.');
      }
      if (operation === 'init') {
        let branch = 'main';
        let directory = cwd;
        for (let i = 1; i < command.length; i++) {
          if (command[i] === '-b' || command[i] === '--initial-branch') branch = command[++i] || branch;
          else if (command[i].startsWith('--initial-branch=')) branch = command[i].slice(17) || branch;
          else if (!command[i].startsWith('-')) directory = normalizeGitPath(cwd + '/' + command[i]);
          else throw new Error('git init: unsupported option ' + command[i]);
        }
        const result = await this.init(directory, branch);
        const suffix = result.root ? result.root.replace(/\/+$/, '') + '/.git/' : '';
        return {output:(result.reinitialized ? 'Reinitialized existing' : 'Initialized empty') + ' Git repository in ' + suffix, value:result};
      }
      if (operation === 'rev-parse') {
        const repository = await this._repository(cwd);
        if (command.includes('--show-toplevel')) return {output:repository.root, value:repository.root};
        if (command.includes('--is-inside-work-tree')) return {output:'true', value:true};
        if (command.includes('--show-prefix')) {
          const prefix = this.resolvePath(cwd).slice(repository.root.length).replace(/^\/+/, '');
          return {output:prefix ? prefix.replace(/\/+$/, '') + '/' : '', value:prefix};
        }
        throw new Error('git rev-parse: unsupported option.');
      }
      if (operation === 'status') {
        const result = await this.status(cwd);
        const lines = ['On branch ' + (result.branch || 'HEAD')];
        if (!result.head) lines.push('', 'No commits yet');
        if (result.clean) lines.push('', 'nothing to commit, working tree clean');
        else {
          const staged = result.changes.filter(change => change.staged);
          const unstaged = result.changes.filter(change => change.unstaged && !change.untracked);
          const untracked = result.changes.filter(change => change.untracked);
          if (staged.length) lines.push('', 'Changes to be committed:', ...staged.map(change => '        ' + change.path));
          if (unstaged.length) lines.push('', 'Changes not staged for commit:', ...unstaged.map(change => '        ' + change.path));
          if (untracked.length) lines.push('', 'Untracked files:', ...untracked.map(change => '        ' + change.path));
          lines.push('', 'no changes added to commit');
        }
        return {output:lines.join('\n'), value:result};
      }
      if (operation === 'add') {
        const pathspecs = [];
        let all = false;
        let trackedOnly = false;
        for (let i = 1; i < command.length; i++) {
          const arg = command[i];
          if (arg === '-A' || arg === '--all') all = true;
          else if (arg === '-u' || arg === '--update') { trackedOnly = true; all = true; }
          else if (arg === '--') {
            pathspecs.push(...command.slice(i + 1));
            i = command.length;
          } else if (arg.startsWith('-')) throw new Error('git add: unsupported option ' + arg);
          else pathspecs.push(arg);
        }
        const repository = await this._repository(cwd);
        const rows = await this._selectChanges(repository, cwd, pathspecs, {all, trackedOnly, allowEmpty:true});
        const result = await this._stage(repository, rows);
        return {output:result.added + result.removed ? 'Staged ' + (result.added + result.removed) + ' file(s).' : 'No changes to stage.', value:result};
      }
      if (operation === 'restore-commit') {
        const oid = command[1];
        if (!oid || command.length !== 2) throw new Error('git restore-commit: specify one commit SHA.');
        const repository = await this._repository(cwd);
        await this.git.checkout({fs:this.fs, dir:repository.dir, ref:oid, force:true, noUpdateHead:true});
        return {output:'Restored working tree and index to ' + oid.slice(0, 7) + ' without moving HEAD.', value:{oid, root:repository.root}};
      }
      if (operation === 'restore' || operation === 'reset') {
        let staged = operation === 'reset';
        let source = 'HEAD';
        const paths = [];
        let all = false;
        let unsupported = null;
        for (let i = 1; i < command.length; i++) {
          const arg = command[i];
          if (arg === '--staged' || arg === '--cached') staged = true;
          else if (arg === '--worktree' || arg === '-W') staged = false;
          else if (arg === '--mixed') staged = true;
          else if (arg === '--hard' || arg === '--soft') unsupported = arg;
          else if (arg === '--all' || arg === '-A') all = true;
          else if (arg.startsWith('--source=')) source = arg.slice(9);
          else if (arg === '--source' || arg === '-s') source = command[++i] || source;
          else if (arg === '--') {
            paths.push(...command.slice(i + 1));
            i = command.length;
          } else if (arg.startsWith('-')) throw new Error('git ' + operation + ': unsupported option ' + arg);
          else paths.push(arg);
        }
        if (unsupported) throw new Error('git ' + operation + ' ' + unsupported + ' is not implemented yet.');
        if (operation === 'reset' && paths[0] === 'HEAD') paths.shift();
        const wholeRepo = operation === 'reset' && paths.length === 0 && !all;
        if (wholeRepo) all = true;
        if (operation === 'restore' && paths.length === 0) throw new Error('git restore: specify one or more paths.');
        const repository = await this._repository(cwd);
        const rows = await this._selectChanges(repository, cwd, paths, {all, wholeRepo});
        if (staged) {
          const count = await this._unstage(repository, rows);
          return {output:'Unstaged ' + count + ' path(s).', value:count};
        } else {
          const filepaths = rows.filter(row => row[3] !== 0 || row[1] !== 0).map(row => row[0]);
          if (!filepaths.length) throw new Error('git restore: none of the selected paths are in the index.');
          const options = {fs:this.fs, dir:repository.dir, filepaths, force:true};
          if (source !== 'HEAD') options.ref = source;
          await this.git.checkout(options);
        }
        return {output:'Restored ' + rows.length + ' path(s).', value:true};
      }
      if (operation === 'config') {
        const values = command.slice(1);
        if (values[0] === '--global' || values[0] === '--system') throw new Error('git config: only repository-local configuration is supported.');
        if (values[0] === '--local') values.shift();
        if (!values.length) throw new Error('git config: expected a key.');
        const repository = await this._repository(cwd);
        const path = values[0];
        if (values.length === 1) {
          const value = await this._readConfig(repository, path);
          if (value == null) throw new Error('git config: key not found: ' + path);
          return {output:String(value), value};
        }
        if (values.length === 2) {
          await this.git.setConfig({fs:this.fs, dir:repository.dir, path, value:values[1]});
          return {output:'', value:values[1]};
        }
        throw new Error('git config: unsupported arguments.');
      }
      if (operation === 'commit') {
        let message = '';
        for (let i = 1; i < command.length; i++) {
          if (command[i] === '-m' || command[i] === '--message') message = command[++i] || '';
          else if (command[i].startsWith('--message=')) message = command[i].slice(10);
          else if (command[i] === '--') continue;
          else if (command[i].startsWith('-')) throw new Error('git commit: unsupported option ' + command[i]);
          else throw new Error('git commit: path-based commit options are not implemented yet.');
        }
        if (!message.trim()) throw new Error('git commit: use -m "message" to provide a commit message.');
        const repository = await this._repository(cwd);
        const name = await this._readConfig(repository, 'user.name');
        const email = await this._readConfig(repository, 'user.email');
        if (!name || !email) throw new Error('Author identity unknown. Set it with: git config user.name "Your Name" and git config user.email "you@example.com"');
        const result = await this.status(cwd);
        if (!result.changes.some(change => change.staged)) throw new Error('nothing to commit (use git add to stage changes first)');
        const oid = await this.git.commit({fs:this.fs, dir:repository.dir, message, author:{name:String(name), email:String(email)}, disallowEmpty:true});
        const commit = (await this.git.log({fs:this.fs, dir:repository.dir, ref:oid, depth:1}))[0];
        return {output:'[' + (result.branch || 'HEAD') + ' ' + oid.slice(0, 7) + '] ' + message.split('\n')[0], value:{oid, commit:commit?.commit || null}};
      }
      if (operation === 'diff') {
        let cached = false;
        let reference = null;
        const pathspecs = [];
        for (let i = 1; i < command.length; i++) {
          const arg = command[i];
          if (arg === '--cached' || arg === '--staged') cached = true;
          else if (arg === '--') {
            pathspecs.push(...command.slice(i + 1));
            break;
          } else if (arg.startsWith('-')) throw new Error('git diff: unsupported option ' + arg);
          else if (!reference && (arg === 'HEAD' || /^[0-9a-f]{7,40}$/i.test(arg))) reference = arg;
          else pathspecs.push(arg);
        }
        const repository = await this._repository(cwd);
        const resolvedPaths = pathspecs.map(path => this._repoPath(repository, cwd, path).replace(/\/+$/, '')).filter(Boolean);
        let walkers;
        let options;
        if (cached) {
          let base = reference || 'HEAD';
          if (base === 'HEAD') {
            try { base = await this.git.resolveRef({fs:this.fs, dir:repository.dir, ref:'HEAD'}); }
            catch (_) { base = await this._emptyTree(repository); }
          }
          walkers = [this.git.TREE({ref:base}), this.git.STAGE()];
          options = {pathspecs:resolvedPaths, stageIndices:[1], leftIndex:0, rightIndex:1};
        } else if (reference) {
          let base = reference;
          if (base === 'HEAD') base = await this.git.resolveRef({fs:this.fs, dir:repository.dir, ref:'HEAD'});
          walkers = [this.git.TREE({ref:base}), this.git.WORKDIR(), this.git.STAGE()];
          options = {pathspecs:resolvedPaths, requiredAnyIndices:[0,2], leftIndex:0, rightIndex:1};
        } else {
          walkers = [this.git.STAGE(), this.git.WORKDIR()];
          options = {pathspecs:resolvedPaths, required:[0], stageIndices:[0], leftIndex:0, rightIndex:1};
        }
        const output = await this._diffOutput(repository, walkers, options);
        return {output, value:output};
      }
      if (operation === 'log' || operation === 'show') {
        let depth = operation === 'show' ? 1 : 10;
        let oneline = false;
        let ref = 'HEAD';
        let refSet = false;
        for (let i = 1; i < command.length; i++) {
          const arg = command[i];
          if (arg === '--oneline') oneline = true;
          else if (arg === '-n' || arg === '--max-count') depth = Math.max(1, Number(command[++i]) || depth);
          else if (/^-\d+$/.test(arg)) depth = Math.max(1, Number(arg.slice(1)));
          else if (arg.startsWith('--max-count=')) depth = Math.max(1, Number(arg.slice(12)) || depth);
          else if (arg.startsWith('-')) throw new Error('git ' + operation + ': unsupported option ' + arg);
          else if (!refSet) { ref = arg; refSet = true; }
          else throw new Error('git ' + operation + ': too many revisions.');
        }
        const repository = await this._repository(cwd);
        if (ref === 'HEAD') {
          try { await this.git.resolveRef({fs:this.fs, dir:repository.dir, ref:'HEAD'}); }
          catch (error) {
            if (operation === 'log' && (error?.code === 'NotFoundError' || error?.name === 'NotFoundError')) return {output:'', value:[]};
            throw error;
          }
        }
        const commits = await this.git.log({fs:this.fs, dir:repository.dir, ref, depth});
        if (!commits.length) return {output:'', value:[]};
        const lines = [];
        for (const entry of commits) {
          const commit = entry.commit;
          const subject = String(commit.message || '').trim().split('\n')[0];
          if (oneline) lines.push(entry.oid.slice(0, 7) + ' ' + subject);
          else {
            lines.push('commit ' + entry.oid);
            if (commit.author) lines.push('Author: ' + commit.author.name + ' <' + commit.author.email + '>');
            if (commit.author?.timestamp) lines.push('Date:   ' + new Date(commit.author.timestamp * 1000).toString());
            lines.push('', '    ' + subject);
          }
          if (operation === 'show') {
            const parent = commit.parent?.[0] || await this._emptyTree(repository);
            const patch = await this._diffOutput(repository, [this.git.TREE({ref:parent}), this.git.TREE({ref:entry.oid})], {leftIndex:0, rightIndex:1});
            if (patch) lines.push('', patch);
          }
          if (!oneline || operation === 'show') lines.push('');
        }
        return {output:lines.join('\n').trimEnd(), value:commits};
      }
      if (operation === 'branch') {
        const repository = await this._repository(cwd);
        const args = command.slice(1);
        if (!args.length || args[0] === '--list' || args[0] === '-l') {
          const current = await this.git.currentBranch({fs:this.fs, dir:repository.dir, fullname:false});
          const branches = await this.git.listBranches({fs:this.fs, dir:repository.dir});
          const lines = branches.map(name => (name === current ? '* ' : '  ') + name);
          return {output:lines.join('\n'), value:branches.map(name => ({name, current:name === current}))};
        }
        if (args[0] === '-d' || args[0] === '--delete') {
          const name = args[1];
          if (!name || args.length > 2) throw new Error('git branch: specify one branch to delete.');
          const current = await this.git.currentBranch({fs:this.fs, dir:repository.dir, fullname:false});
          if (name === current) throw new Error('Cannot delete the currently checked out branch.');
          const head = await this.git.resolveRef({fs:this.fs, dir:repository.dir, ref:'HEAD'});
          const target = await this.git.resolveRef({fs:this.fs, dir:repository.dir, ref:'refs/heads/' + name});
          if (!(await this.git.isDescendent({fs:this.fs, dir:repository.dir, oid:head, ancestor:target}))) throw new Error('Branch ' + name + ' is not fully merged. Force deletion is not supported yet.');
          await this.git.deleteBranch({fs:this.fs, dir:repository.dir, ref:name});
          return {output:'Deleted branch ' + name + '.', value:true};
        }
        if (args[0] === '-D') throw new Error('git branch -D is not supported; unmerged branches are protected.');
        if (args.length !== 1 || args[0].startsWith('-')) throw new Error('git branch: supported forms are --list, <name>, and -d <name>.');
        await this.git.branch({fs:this.fs, dir:repository.dir, ref:args[0]});
        return {output:'Created branch ' + args[0] + '.', value:args[0]};
      }      if (operation === 'tag') {
        const repository = await this._repository(cwd);
        const args = command.slice(1);
        if (!args.length || args[0] === '-l' || args[0] === '--list') {
          const tags = await this.git.listTags({fs:this.fs, dir:repository.dir});
          return {output:tags.join('\n'), value:tags};
        }
        if (args[0] === '-d' || args[0] === '--delete') {
          const name = args[1];
          if (!name || args.length !== 2) throw new Error('git tag: specify one tag to delete.');
          const tags = await this.git.listTags({fs:this.fs, dir:repository.dir});
          if (!tags.includes(name)) throw new Error('Tag ' + name + ' does not exist.');
          await this.git.deleteTag({fs:this.fs, dir:repository.dir, ref:name});
          return {output:'Deleted tag ' + name + '.', value:true};
        }
        if (args.some(arg => arg.startsWith('-')) || args.length !== 1) throw new Error('git tag: supported forms are --list, <name>, and -d <name>. Annotated tags and tag options are not supported yet.');
        const tags = await this.git.listTags({fs:this.fs, dir:repository.dir});
        if (tags.includes(args[0])) throw new Error('Tag ' + args[0] + ' already exists.');
        await this.git.tag({fs:this.fs, dir:repository.dir, ref:args[0]});
        return {output:'Created tag ' + args[0] + '.', value:args[0]};
      }
      if (operation === 'switch' || operation === 'checkout') {
        const repository = await this._repository(cwd);
        const args = command.slice(1);
        let create = false;
        let name = null;
        for (let i = 0; i < args.length; i++) {
          if (args[i] === '-c' || args[i] === '-b' || args[i] === '--create') create = true;
          else if (args[i].startsWith('-')) throw new Error('git ' + operation + ': unsupported option ' + args[i]);
          else if (!name) name = args[i];
          else throw new Error('git ' + operation + ': specify one branch.');
        }
        if (!name) throw new Error('git ' + operation + ': specify a branch name.');
        const status = await this.status(cwd);
        if (!status.clean) throw new Error('Cannot switch branches with staged or unstaged changes. Commit or restore them first.');
        if (create) await this.git.branch({fs:this.fs, dir:repository.dir, ref:name});
        await this.git.checkout({fs:this.fs, dir:repository.dir, ref:name, force:false});
        return {output:(create ? 'Switched to a new branch ' : 'Switched to branch ') + "'" + name + "'.", value:{branch:name, created:create}};
      }
      if (operation === 'remote') {
        const repository = await this._repository(cwd);
        const subcommand = command[1] || '-v';
        if (subcommand === '-v' || subcommand === '--verbose') {
          const url = await this._readConfig(repository, 'remote.origin.url');
          return {output:url ? 'origin\t' + url + ' (fetch)\norigin\t' + url + ' (push)' : '', value:url ? [{name:'origin',url:String(url)}] : []};
        }
        if (subcommand === 'add') {
          const name = command[2];
          const url = command[3];
          if (!name || !url) throw new Error('git remote add: expected a remote name and URL.');
          if (name !== 'origin') throw new Error('Only the origin remote is supported.');
          const existing = await this._readConfig(repository, 'remote.origin.url');
          if (existing) throw new Error('remote origin already exists; use git remote set-url origin <url>.');
          this._parseGitHubRemote(url);
          await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.url', value:url});
          return {output:'', value:true};
        }
        if (subcommand === 'set-url') {
          const name = command[2];
          const url = command[3];
          if (name !== 'origin' || !url) throw new Error('git remote set-url: expected origin and a URL.');
          this._parseGitHubRemote(url);
          await this.git.setConfig({fs:this.fs, dir:repository.dir, path:'remote.origin.url', value:url});
          return {output:'', value:true};
        }
        if (subcommand === 'get-url') {
          const name = command[2] || 'origin';
          if (name !== 'origin') throw new Error('Unknown remote: ' + name);
          const url = await this._readConfig(repository, 'remote.origin.url');
          if (!url) throw new Error('No such remote: origin');
          return {output:String(url), value:String(url)};
        }
        throw new Error('git remote: supported forms are -v, add origin, set-url origin, and get-url origin.');
      }
      if (operation === 'fetch') {
        const args = command.slice(1);
        const positional = [];
        let depth = 20;
        for (let i = 0; i < args.length; i++) {
          const arg = args[i];
          if (arg === '--deepen') {
            depth = Number(args[++i]);
            if (!Number.isInteger(depth)) throw new Error('git fetch: --deepen requires a whole number from 1 to 100.');
          } else if (arg.startsWith('--deepen=')) {
            depth = Number(arg.slice(9));
            if (!Number.isInteger(depth)) throw new Error('git fetch: --deepen requires a whole number from 1 to 100.');
          } else if (arg.startsWith('-')) throw new Error('git fetch: only --deepen is currently supported.');
          else positional.push(arg);
        }
        if (positional.length > 2) throw new Error('git fetch: specify at most one remote and one branch.');
        if (depth < 1 || depth > 100) throw new Error('git fetch: --deepen must be from 1 to 100.');
        return await this.fetch(cwd, positional[0] || 'origin', positional[1] || null, depth);
      }
      if (operation === 'merge') {
        const args = command.slice(1);
        if (args[0] === '--resolve') {
          if (args.length !== 3) throw new Error('git merge --resolve: specify a conflict path and one JSON resolution object.');
          let resolution;
          try { resolution = JSON.parse(args[2]); }
          catch (_) { throw new Error('git merge --resolve: the resolution must be valid JSON.'); }
          if (!resolution || typeof resolution !== 'object' || Array.isArray(resolution)) throw new Error('git merge --resolve: expected a JSON object.');
          return await this.resolveMergeConflict(cwd, args[1], resolution);
        }
        if (args[0] === '--continue') {
          let message = '';
          for (let i = 1; i < args.length; i++) {
            if (args[i] === '-m' || args[i] === '--message') message = args[++i] || '';
            else if (args[i].startsWith('--message=')) message = args[i].slice(10);
            else throw new Error('git merge --continue: only -m or --message is supported.');
          }
          return await this.continueMerge(cwd, message);
        }
        if (args[0] === '--abort') {
          if (args.length !== 1) throw new Error('git merge --abort does not accept additional arguments.');
          return await this.abortMerge(cwd);
        }
        if (args[0] === '--ff-only') {
          if (args.length !== 2) throw new Error('git merge --ff-only: specify exactly one branch or remote-tracking ref.');
          return await this.mergeFastForward(cwd, args[1]);
        }
        if (args.length !== 1 || args[0].startsWith('-')) throw new Error('git merge: use git merge <branch>, or git merge --ff-only <branch>.');
        return await this.mergeBranch(cwd, args[0]);
      }
      if (operation === 'pull') {
        const args = command.slice(1);
        const positional = [];
        let depth = 20;
        for (let i = 0; i < args.length; i++) {
          const arg = args[i];
          if (arg === '--ff-only') continue;
          if (arg === '--deepen') {
            depth = Number(args[++i]);
            if (!Number.isInteger(depth)) throw new Error('git pull: --deepen requires a whole number from 1 to 100.');
          } else if (arg.startsWith('--deepen=')) {
            depth = Number(arg.slice(9));
            if (!Number.isInteger(depth)) throw new Error('git pull: --deepen requires a whole number from 1 to 100.');
          } else if (arg.startsWith('-')) throw new Error('git pull: only --ff-only and --deepen are supported.');
          else positional.push(arg);
        }
        if (positional.length > 2) throw new Error('git pull: specify at most one remote and one branch.');
        if (depth < 1 || depth > 100) throw new Error('git pull: --deepen must be from 1 to 100.');
        return await this.pull(cwd, positional[0] || 'origin', positional[1] || null, depth);
      }
      if (operation === 'push') {
        const args = command.slice(1);
        if (args.length > 2) throw new Error('git push: specify at most one remote and one branch.');
        if (args.some(arg => arg.startsWith('-'))) throw new Error('git push: force, tags, and other options are not supported.');
        return await this.push(cwd, args[0] || 'origin', args[1] || null);
      }
      if (operation === '--help' || operation === '-h' || operation === 'help') return {output:'Supported Git commands: --version, init, status, add, restore, reset (mixed), config, commit, log, show, diff, branch, switch, checkout, tag (lightweight), remote, fetch (GitHub objects, --deepen N), merge (automatic, --ff-only, --resolve, --continue, --abort), pull (--ff-only, --deepen N), push, rev-parse.', value:null};
      throw new Error('git: command not implemented yet: ' + operation);
    }

    async runSerialized(args, context = {}) {
      const task = this.queue.catch(() => {}).then(async () => {
        let result;
        let operationError = null;
        try { result = await this.run(args, context); }
        catch (error) { operationError = error; }
        try { await this.adapter.flush(); }
        catch (flushError) {
          if (!operationError) throw flushError;
          const error = operationError instanceof Error ? operationError : new Error(String(operationError));
          error.message += ' Git metadata also failed to flush: ' + String(flushError.message || flushError);
          operationError = error;
        }
        if (operationError) throw operationError;
        return result;
      });
      this.queue = task.then(() => undefined, () => undefined);
      return task;
    }
  }

  window.GitFileSystemAdapter = GitFileSystemAdapter;
  window.LocalGitService = LocalGitService;
})();
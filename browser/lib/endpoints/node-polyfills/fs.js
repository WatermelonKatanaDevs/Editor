'use strict';

const runtimeBridge = require('editor:runtime-bridge');
module.exports = (function() {
        const module = { exports: {} };
        const exports = module.exports;

        // Dynamically retrieve the resolved FileSystem instance
        function getFS() {
          const fsInstance = runtimeBridge.fileSystem.instance;
          if (!fsInstance || typeof fsInstance.existsSync !== 'function') {
            throw new Error("FileSystem Error: runtime filesystem is not ready or initialized.");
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
          let root = runtimeBridge.fileSystem.rootfolder;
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
          const Readable = require('stream').Readable;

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
          require('stream').Readable.call(this, options);
          this.path = filePath;
        }
        Object.setPrototypeOf(ReadStream.prototype, require('stream').Readable.prototype);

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

// Apply the fuller workspace filesystem API to the runtime's original fs object.
// Runtime modules and early bootstrap closures retain that object, so this is an
// additive adapter rather than a replacement filesystem instance.

// Apply the fuller workspace filesystem API to the runtime's original fs object.
// Runtime modules and early bootstrap closures retain that object, so this is an
// additive adapter rather than a replacement filesystem instance.

// Apply the complete workspace filesystem API to the runtime's original fs object.
function applyTo(targetFs) {
  if (!targetFs || typeof targetFs !== 'object') {
    throw new TypeError('A runtime filesystem object is required.');
  }

  (function enhanceCoreFilesystem() {
    const fs = targetFs;
    const path = require('path');
    const BufferClass = require('buffer').Buffer;
    const stream = require('stream');
    const EventEmitter = require('events');
    // Expose the operations supported by the in-memory workspace filesystem.
      const getUnderlyingFS = () => {
        const instance = runtimeBridge.fileSystem.instance;
        if (!instance) throw new Error('The workspace filesystem is not initialized.');
        return instance;
      };
      const resolvePhysicalPath = input => {
        const virtual = path.resolve(String(input ?? '.')).replace(/^\/+/, '');
        const root = String(runtimeBridge.fileSystem.rootfolder).replace(/^\/+|\/+$/g, '');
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
        const output = new stream.Writable({ highWaterMark: options.highWaterMark });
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

      
  })();

  // Filesystem, utility, crypto and built-in module compatibility additions.
    (function completeRuntimePolyfills() {
      const fs = targetFs;
      const path = require('path');
      const BufferClass = require('buffer').Buffer;
      const stream = require('stream');

      const getUnderlyingFS = () => {
        const instance = runtimeBridge.fileSystem.instance;
        if (!instance) throw new Error('The workspace filesystem is not initialized.');
        return instance;
      };
      const resolvePhysicalPath = input => {
        const virtual = path.resolve(String(input ?? '.')).replace(/^\/+/, '');
        const root = String(runtimeBridge.fileSystem.rootfolder).replace(/^\/+|\/+$/g, '');
        return root && virtual !== root && !virtual.startsWith(root + '/') ? root + '/' + virtual : virtual;
      };
      function createFSError(code, syscall, input) {
        const error = new Error(code + ': ' + syscall + ", '" + input + "'");
        error.code = code;
        error.syscall = syscall;
        error.path = input;
        error.errno = code === 'ENOENT' ? -2 : (code === 'EEXIST' ? -17 : -1);
        return error;
      }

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
        const underlying = getUnderlyingFS();
        const physical = resolvePhysicalPath(dirPath);
        if (underlying.existsSync(physical) || underlying.isDirectorySync?.(physical)) {
          if (options.recursive && underlying.isDirectorySync?.(physical)) return undefined;
          throw createFSError('EEXIST', 'mkdir', dirPath);
        }
        const parent = path.dirname(physical);
        if (!options.recursive && parent && parent !== '.' && !underlying.isDirectorySync?.(parent)) {
          throw createFSError('ENOENT', 'mkdir', dirPath);
        }
        if (typeof underlying.mkdirSync !== 'function') throw new Error('Directory creation is unavailable.');
        underlying.mkdirSync(physical);
        return undefined;
      };
      fs.unlinkSync = function(filePath) {
        const underlying = getUnderlyingFS();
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

      
  })();

  // Path edge cases, complete file-handle helpers, watch APIs and utility aliases.
    (function finishNodeCompatibility() {
      const path = require('path');

      function resolvePhysicalPath(input) {
        const virtualPath = path.resolve(String(input ?? '.')).replace(/^\/+/, '');
        const root = String(runtimeBridge.fileSystem.rootfolder).replace(/^\/+|\/+$/g, '');
        return root && virtualPath !== root && !virtualPath.startsWith(root + '/') ?
          root + '/' + virtualPath : virtualPath;
      }

      const fs = targetFs;
      const BufferClass = require('buffer').Buffer;
      const util = require('util');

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
        const watcher = new EventEmitter();
        const snapshot = () => {
          const underlying = runtimeBridge.fileSystem.instance;
          if (!underlying) return new Map();
          const prefix = resolvePhysicalPath(targetPath);
          const directory = underlying.isDirectorySync?.(prefix);
          const files = directory
            ? underlying.listFilesSync().filter(file => file.startsWith(prefix.replace(/\/+$/g, '') + '/'))
            : [prefix].filter(file => underlying.existsSync(file));
          return new Map(files.map(file => [file, underlying.getModifiedTime?.(file) || 0]));
        };
        let previous = snapshot();
        let currentRevision = (runtimeBridge.fileSystem.instance)?.revision || 0;
        const timer = globalThis.setInterval(() => {
          const underlying = runtimeBridge.fileSystem.instance;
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

      
  })();

  (function addFinalFilesystemMethods() {
    const fs = targetFs;
    const path = require('path');
    const BufferClass = require('buffer').Buffer;
    const stream = require('stream');
    function resolvePhysicalPath(input) {
      let virtualPath = path.resolve(String(input ?? '.'));
      while (virtualPath.startsWith('/')) virtualPath = virtualPath.slice(1);
      let root = String(runtimeBridge.fileSystem.rootfolder);
      while (root.startsWith('/')) root = root.slice(1);
      while (root.endsWith('/')) root = root.slice(0, -1);
      return root && virtualPath !== root && !virtualPath.startsWith(root + '/') ? root + '/' + virtualPath : virtualPath;
    }
    // Read exact files from the workspace; never turn a directory into its index.html.
      fs.readFileSync = function(filePath, options) {
        const underlying = runtimeBridge.fileSystem.instance;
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
        const instance = runtimeBridge.fileSystem.instance;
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
          const childPath = path.join(String(dirPath), name);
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

      
  })();

  (function addRecursiveCopy() {
    const fs = targetFs;
    const path = require('path');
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

      fs.constants ||= {};
      Object.assign(fs.constants, {
        F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1,
        O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 64, O_EXCL: 128,
        O_TRUNC: 512, O_APPEND: 1024, O_DIRECTORY: 65536, O_NOFOLLOW: 131072,
        COPYFILE_EXCL: 1, COPYFILE_FICLONE: 2, COPYFILE_FICLONE_FORCE: 4
      });
      if (fs.realpath) fs.realpath.native = fs.realpath;
      if (fs.realpathSync) fs.realpathSync.native = fs.realpathSync;

      
  })();

  // Provide Node-style fs.globSync() and async-iterable fs.glob() for workspaces.
    (function addFilesystemGlob() {
      const fs = targetFs;
      const path = require('path');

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

  Object.assign(module.exports, targetFs);
  return targetFs;
}

module.exports.applyTo = applyTo;

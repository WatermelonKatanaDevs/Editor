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
          const Readable = (typeof polyfills !== 'undefined' && require('stream')) 
            ? require('stream').Readable 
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

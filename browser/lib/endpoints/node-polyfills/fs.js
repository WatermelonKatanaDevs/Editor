'use strict';

const runtimeBridge = require('editor:runtime-bridge');
const path = require('path');
const BufferClass = require('buffer').Buffer;
const { Readable, Writable } = require('stream');
const EventEmitter = require('events');

const filesystem = {};
const descriptors = new Map();
const watchers = new Set();

const FILESYSTEM_CONSTANTS = {
  F_OK: 0,
  R_OK: 4,
  W_OK: 2,
  X_OK: 1,
  O_RDONLY: 0,
  O_WRONLY: 1,
  O_RDWR: 2,
  O_CREAT: 64,
  O_EXCL: 128,
  O_TRUNC: 512,
  O_APPEND: 1024,
  O_DIRECTORY: 65536,
  O_NOFOLLOW: 131072,
  COPYFILE_EXCL: 1,
  COPYFILE_FICLONE: 2,
  COPYFILE_FICLONE_FORCE: 4
};

const ERROR_NUMBERS = {
  ENOENT: -2,
  EBADF: -9,
  EACCES: -13,
  EEXIST: -17,
  ENOTDIR: -20,
  EISDIR: -21,
  ENOTEMPTY: -39
};

filesystem.constants = { ...FILESYSTEM_CONSTANTS };
filesystem._descriptors = descriptors;
filesystem._watchers = watchers;
filesystem._nextFd = 99;

function getUnderlyingFS() {
  const instance = runtimeBridge.fileSystem.instance;
  if (!instance) throw new Error('The workspace filesystem is not initialized.');
  return instance;
}

function resolvePhysicalPath(input) {
  const virtualPath = path.resolve(String(input ?? '.')).replace(/^\/+/, '');
  const root = String(runtimeBridge.fileSystem.rootfolder || '').replace(/^\/+|\/+$/g, '');

  if (!root || virtualPath === root || virtualPath.startsWith(root + '/')) return virtualPath;
  return path.posix.join(root, virtualPath);
}

function createFSError(code, syscall, input, reason) {
  const detail = reason || syscall;
  const pathSuffix = input == null ? '' : " '" + input + "'";
  const error = new Error(code + ': ' + detail + pathSuffix);
  error.code = code;
  error.errno = ERROR_NUMBERS[code] ?? -1;

  if (syscall) error.syscall = syscall;
  if (input != null) error.path = input;

  return error;
}

function getDescriptor(fd, syscall) {
  const descriptor = descriptors.get(fd);
  if (!descriptor) throw createFSError('EBADF', syscall, undefined, 'bad file descriptor, ' + syscall);
  return descriptor;
}

function normalizeEncoding(options) {
  if (typeof options === 'string') return options;
  return options?.encoding;
}

function toBuffer(data, options) {
  const encoding = normalizeEncoding(options);
  return typeof data === 'string'
    ? BufferClass.from(data, encoding || 'utf8')
    : BufferClass.from(data);
}

function isDirectory(filePath) {
  return !!getUnderlyingFS().isDirectorySync?.(resolvePhysicalPath(filePath));
}

function getFileSize(filePath) {
  const bytes = filesystem.readFileSync(filePath);
  return bytes.length;
}

function writeBytesAtPath(filePath, bytes, position, append) {
  const exists = filesystem.existsSync(filePath);
  const current = exists ? BufferClass.from(filesystem.readFileSync(filePath)) : BufferClass.alloc(0);
  const start = append ? current.length : Math.max(0, Number(position) || 0);
  const result = BufferClass.alloc(Math.max(current.length, start + bytes.length));

  result.set(current);
  result.set(bytes, start);
  filesystem.writeFileSync(filePath, result);
  return bytes.length;
}

function parseOpenFlags(flags) {
  if (typeof flags === 'number') {
    const accessMode = flags & 3;
    if (accessMode === 3) throw new TypeError('Invalid filesystem open flags.');

    const readable = accessMode !== FILESYSTEM_CONSTANTS.O_WRONLY;
    const writable = accessMode !== FILESYSTEM_CONSTANTS.O_RDONLY;
    const append = !!(flags & FILESYSTEM_CONSTANTS.O_APPEND);
    const truncate = !!(flags & FILESYSTEM_CONSTANTS.O_TRUNC);
    const create = !!(flags & FILESYSTEM_CONSTANTS.O_CREAT);
    const exclusive = !!(flags & FILESYSTEM_CONSTANTS.O_EXCL);

    let mode = readable && writable ? 'r+' : writable ? 'w' : 'r';
    if (append) mode = readable ? 'a+' : 'a';
    else if (truncate) mode = readable ? 'w+' : 'w';

    return { mode, readable, writable, append, truncate, create, exclusive };
  }

  const mode = String(flags ?? 'r');
  const validModes = new Set([
    'r', 'r+', 'rs', 'rs+',
    'w', 'w+', 'wx', 'wx+',
    'a', 'a+', 'ax', 'ax+', 'as', 'as+'
  ]);

  if (!validModes.has(mode)) throw new TypeError('Invalid filesystem open flag: ' + mode);

  const first = mode[0];
  const readable = first === 'r' || mode.includes('+');
  const writable = first !== 'r' || mode.includes('+');
  const append = first === 'a';
  const truncate = first === 'w';
  const create = first === 'w' || first === 'a';
  const exclusive = mode.includes('x');

  return { mode, readable, writable, append, truncate, create, exclusive };
}

function scheduleCallback(callback, operation, returnsValue = false) {
  queueMicrotask(() => {
    let result;
    try {
      result = operation();
    } catch (error) {
      callback(error);
      return;
    }

    if (returnsValue) callback(null, result);
    else callback(null);
  });
}

function validateCallback(callback) {
  if (typeof callback !== 'function') {
    throw new TypeError('The "callback" argument must be of type function.');
  }
}

function createDirent(name, parentPath, directory) {
  return {
    name,
    parentPath,
    path: parentPath,
    isFile: () => !directory,
    isDirectory: () => directory,
    isBlockDevice: () => false,
    isCharacterDevice: () => false,
    isSymbolicLink: () => false,
    isFIFO: () => false,
    isSocket: () => false
  };
}

filesystem.existsSync = function existsSync(filePath) {
  const underlying = getUnderlyingFS();
  const physicalPath = resolvePhysicalPath(filePath);
  return !!(underlying.existsSync(physicalPath) || underlying.isDirectorySync?.(physicalPath));
};

filesystem.statSync = function statSync(filePath) {
  const underlying = getUnderlyingFS();
  const physicalPath = resolvePhysicalPath(filePath);
  const directory = !!underlying.isDirectorySync?.(physicalPath);
  let size = directory ? 0 : underlying.getFileSize?.(physicalPath);

  if (!directory && size == null) {
    const data = underlying.readFileSync(physicalPath, 'binary');
    if (data == null) {
      throw createFSError('ENOENT', 'stat', filePath, 'no such file or directory, stat');
    }
    size = data.byteLength ?? data.length ?? 0;
  }

  if (!directory && size == null) {
    throw createFSError('ENOENT', 'stat', filePath, 'no such file or directory, stat');
  }

  const modifiedAt = underlying.getModifiedTime?.(physicalPath) || Date.now();
  const modifiedTime = new Date(modifiedAt);
  const timestamp = modifiedTime.getTime();

  return {
    dev: 0,
    ino: 0,
    mode: directory ? 16877 : 33188,
    nlink: 1,
    uid: 0,
    gid: 0,
    rdev: 0,
    size,
    blksize: 4096,
    blocks: Math.ceil(size / 512),
    atime: modifiedTime,
    mtime: modifiedTime,
    ctime: modifiedTime,
    birthtime: modifiedTime,
    atimeMs: timestamp,
    mtimeMs: timestamp,
    ctimeMs: timestamp,
    birthtimeMs: timestamp,
    isFile: () => !directory,
    isDirectory: () => directory,
    isBlockDevice: () => false,
    isCharacterDevice: () => false,
    isSymbolicLink: () => false,
    isFIFO: () => false,
    isSocket: () => false
  };
};

filesystem.lstatSync = function lstatSync(filePath, options) {
  return filesystem.statSync(filePath, options);
};

filesystem.readFileSync = function readFileSync(filePath, options) {
  let descriptor = null;
  let raw;

  if (typeof filePath === 'number') {
    descriptor = getDescriptor(filePath, 'read');
    if (!descriptor.readable) {
      throw createFSError('EBADF', 'read', undefined, 'file descriptor is not open for reading');
    }

    raw = getUnderlyingFS().readFileSync(resolvePhysicalPath(descriptor.path), 'binary');
  } else {
    const underlying = getUnderlyingFS();
    const physicalPath = resolvePhysicalPath(filePath);

    if (underlying.isDirectorySync?.(physicalPath)) {
      throw createFSError('EISDIR', 'open', filePath, 'illegal operation on a directory, read');
    }

    raw = underlying.readFileSync(physicalPath, 'binary');
    if (raw == null) {
      throw createFSError('ENOENT', 'open', filePath, 'no such file or directory, open');
    }
  }

  if (raw == null) {
    const input = descriptor ? descriptor.path : filePath;
    throw createFSError('ENOENT', 'open', input, 'no such file or directory, open');
  }

  let bytes = BufferClass.from(raw);
  if (descriptor) {
    bytes = bytes.subarray(descriptor.position);
    descriptor.position += bytes.length;
  }

  const encoding = normalizeEncoding(options);
  return encoding && encoding !== 'buffer' ? bytes.toString(encoding) : bytes;
};

filesystem.writeFileSync = function writeFileSync(filePath, data, options = {}) {
  if (typeof filePath === 'number') {
    const descriptor = getDescriptor(filePath, 'write');
    if (!descriptor.writable) {
      throw createFSError('EBADF', 'write', undefined, 'file descriptor is not open for writing');
    }
    filesystem.writeSync(filePath, toBuffer(data, options));
    return;
  }

  const flag = typeof options === 'string' ? 'w' : (options?.flag || 'w');
  const exists = filesystem.existsSync(filePath);

  if (flag.includes('x') && exists) {
    throw createFSError('EEXIST', 'open', filePath, 'file already exists, open');
  }

  if (flag.startsWith('r') && !exists) {
    throw createFSError('ENOENT', 'open', filePath, 'no such file or directory, open');
  }

  if (exists && isDirectory(filePath)) {
    throw createFSError('EISDIR', 'open', filePath, 'illegal operation on a directory, open');
  }

  const bytes = toBuffer(data, options);
  const underlying = getUnderlyingFS();
  const physicalPath = resolvePhysicalPath(filePath);

  if (typeof underlying.writeFileSync !== 'function') {
    throw new Error('The workspace filesystem is read-only.');
  }

  if (flag.startsWith('a')) {
    const current = exists ? BufferClass.from(filesystem.readFileSync(filePath)) : BufferClass.alloc(0);
    underlying.writeFileSync(physicalPath, BufferClass.concat([current, bytes]));
    return;
  }

  if (flag.startsWith('r')) {
    const current = BufferClass.from(filesystem.readFileSync(filePath));
    const output = BufferClass.alloc(Math.max(current.length, bytes.length));
    output.set(current);
    output.set(bytes);
    underlying.writeFileSync(physicalPath, output);
    return;
  }

  underlying.writeFileSync(physicalPath, bytes);
};

filesystem.appendFileSync = function appendFileSync(filePath, data, options = {}) {
  const bytes = toBuffer(data, options);

  if (typeof filePath === 'number') {
    const descriptor = getDescriptor(filePath, 'write');
    if (!descriptor.writable) {
      throw createFSError('EBADF', 'write', undefined, 'file descriptor is not open for writing');
    }
    const currentSize = getFileSize(descriptor.path);
    filesystem.writeSync(filePath, bytes, 0, bytes.length, currentSize);
    return;
  }

  const current = filesystem.existsSync(filePath)
    ? BufferClass.from(filesystem.readFileSync(filePath))
    : BufferClass.alloc(0);

  filesystem.writeFileSync(filePath, BufferClass.concat([current, bytes]));
};

filesystem.mkdirSync = function mkdirSync(dirPath, options = {}) {
  options ||= {};
  const underlying = getUnderlyingFS();
  const physicalPath = resolvePhysicalPath(dirPath);
  const recursive = !!options.recursive;

  if (underlying.isDirectorySync?.(physicalPath)) {
    if (recursive) return undefined;
    throw createFSError('EEXIST', 'mkdir', dirPath, 'file already exists, mkdir');
  }
  if (underlying.existsSync(physicalPath)) {
    throw createFSError('EEXIST', 'mkdir', dirPath, 'file already exists, mkdir');
  }

  const missingDirectories = [];
  let currentPath = physicalPath;

  while (currentPath && !underlying.isDirectorySync?.(currentPath)) {
    if (underlying.existsSync(currentPath)) {
      throw createFSError('ENOTDIR', 'mkdir', dirPath, 'not a directory, mkdir');
    }

    missingDirectories.unshift(currentPath);
    const parentPath = path.posix.dirname(currentPath);
    if (parentPath === currentPath) break;
    currentPath = parentPath;

    if (!recursive && currentPath && !underlying.isDirectorySync?.(currentPath)) {
      if (underlying.existsSync(currentPath)) {
        throw createFSError('ENOTDIR', 'mkdir', dirPath, 'not a directory, mkdir');
      }
      throw createFSError('ENOENT', 'mkdir', dirPath, 'no such file or directory, mkdir');
    }
  }

  if (!recursive && missingDirectories.length > 1) {
    throw createFSError('ENOENT', 'mkdir', dirPath, 'no such file or directory, mkdir');
  }

  if (typeof underlying.mkdirSync !== 'function') {
    throw new Error('Directory creation is unavailable.');
  }

  for (const directoryPath of missingDirectories) {
    underlying.mkdirSync(directoryPath);
  }

  return undefined;
};

filesystem.readdirSync = function readdirSync(dirPath = '.', options = {}) {
  if (typeof options === 'string') options = { encoding: options };

  const underlying = getUnderlyingFS();
  const physicalPath = resolvePhysicalPath(dirPath);
  const entries = underlying.readdirSync?.(physicalPath);

  if (!entries) {
    const code = underlying.existsSync(physicalPath) ? 'ENOTDIR' : 'ENOENT';
    const reason = code === 'ENOTDIR' ? 'not a directory, scandir' : 'no such file or directory, scandir';
    throw createFSError(code, 'scandir', dirPath, reason);
  }

  const names = entries.slice().sort((left, right) =>
    left.localeCompare(right, undefined, { numeric: true })
  );

  if (!options.withFileTypes) return names;

  return names.map(name => {
    const childPath = path.posix.join(String(dirPath), name);
    const directory = !!underlying.isDirectorySync?.(resolvePhysicalPath(childPath));
    return createDirent(name, String(dirPath), directory);
  });
};

filesystem.renameSync = function renameSync(oldPath, newPath) {
  const underlying = getUnderlyingFS();

  if (!filesystem.existsSync(oldPath)) {
    throw createFSError('ENOENT', 'rename', oldPath, 'no such file or directory, rename');
  }

  if (typeof underlying.moveSync !== 'function') {
    throw new Error('Rename is unavailable.');
  }

  underlying.moveSync(resolvePhysicalPath(oldPath), resolvePhysicalPath(newPath));
};

filesystem.copyFileSync = function copyFileSync(sourcePath, destinationPath, flags = 0) {
  if (!filesystem.existsSync(sourcePath)) {
    throw createFSError('ENOENT', 'copyfile', sourcePath, 'no such file or directory, copyfile');
  }

  if (isDirectory(sourcePath)) {
    throw createFSError('EISDIR', 'copyfile', sourcePath, 'illegal operation on a directory, copyfile');
  }

  if ((flags & FILESYSTEM_CONSTANTS.COPYFILE_EXCL) && filesystem.existsSync(destinationPath)) {
    throw createFSError('EEXIST', 'copyfile', destinationPath, 'file already exists, copyfile');
  }

  filesystem.writeFileSync(destinationPath, filesystem.readFileSync(sourcePath));
};

filesystem.unlinkSync = function unlinkSync(filePath) {
  const underlying = getUnderlyingFS();
  const physicalPath = resolvePhysicalPath(filePath);

  if (underlying.isDirectorySync?.(physicalPath)) {
    throw createFSError('EISDIR', 'unlink', filePath, 'illegal operation on a directory, unlink');
  }

  if (!underlying.existsSync(physicalPath)) {
    throw createFSError('ENOENT', 'unlink', filePath, 'no such file or directory, unlink');
  }

  if (typeof underlying.deleteFileSync !== 'function') {
    throw new Error('File deletion is unavailable.');
  }

  if (!underlying.deleteFileSync(physicalPath)) {
    throw createFSError('ENOENT', 'unlink', filePath, 'no such file or directory, unlink');
  }
};

filesystem.rmdirSync = function rmdirSync(dirPath, options = {}) {
  options ||= {};
  const underlying = getUnderlyingFS();
  const physicalPath = resolvePhysicalPath(dirPath);

  if (!underlying.isDirectorySync?.(physicalPath)) {
    throw createFSError('ENOENT', 'rmdir', dirPath, 'no such directory, rmdir');
  }

  const entries = filesystem.readdirSync(dirPath);
  if (entries.length && !options.recursive) {
    throw createFSError('ENOTEMPTY', 'rmdir', dirPath, 'directory not empty, rmdir');
  }

  if (options.recursive) {
    for (const name of entries) {
      const childPath = path.posix.join(String(dirPath), name);
      if (isDirectory(childPath)) filesystem.rmdirSync(childPath, { recursive: true });
      else filesystem.unlinkSync(childPath);
    }
  }

  if (typeof underlying.deleteDirectorySync !== 'function') {
    throw new Error('Directory deletion is unavailable.');
  }

  if (underlying.deleteDirectorySync(physicalPath) === false) {
    throw createFSError('ENOENT', 'rmdir', dirPath, 'no such directory, rmdir');
  }
};

filesystem.rmSync = function rmSync(targetPath, options = {}) {
  options ||= {};
  if (!filesystem.existsSync(targetPath)) {
    if (options.force) return;
    throw createFSError('ENOENT', 'rm', targetPath, 'no such file or directory, rm');
  }

  if (isDirectory(targetPath)) {
    if (!options.recursive) {
      throw createFSError('ERR_FS_EISDIR', 'rm', targetPath, 'Path is a directory; use recursive: true to remove it.');
    }
    return filesystem.rmdirSync(targetPath, { recursive: true });
  }

  return filesystem.unlinkSync(targetPath);
};

filesystem.accessSync = function accessSync(filePath) {
  if (!filesystem.existsSync(filePath)) {
    throw createFSError('ENOENT', 'access', filePath, 'no such file or directory, access');
  }
};

filesystem.realpathSync = function realpathSync(filePath) {
  if (!filesystem.existsSync(filePath)) {
    throw createFSError('ENOENT', 'realpath', filePath, 'no such file or directory, realpath');
  }
  return path.resolve(String(filePath));
};

filesystem.mkdtempSync = function mkdtempSync(prefix, options = {}) {
  if (typeof prefix !== 'string' && !BufferClass.isBuffer(prefix)) {
    throw new TypeError('The "prefix" argument must be of type string or an instance of Buffer.');
  }

  const prefixString = String(prefix);
  if (!prefixString) throw new TypeError('The "prefix" argument must not be empty.');

  const encoding = typeof options === 'string' ? options : (options.encoding || 'utf8');
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const randomBytes = new Uint8Array(6);
  const crypto = globalThis.crypto;

  if (!crypto?.getRandomValues) {
    throw new Error('A cryptographically secure random number generator is unavailable.');
  }

  for (let attempt = 0; attempt < 128; attempt++) {
    crypto.getRandomValues(randomBytes);

    let suffix = '';
    for (const byte of randomBytes) suffix += alphabet[byte % alphabet.length];

    const candidate = prefixString + suffix;

    try {
      filesystem.mkdirSync(candidate);
      const result = BufferClass.from(candidate);
      return encoding === 'buffer' ? result : result.toString(encoding);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }

  throw createFSError('EEXIST', 'mkdtemp', prefixString, 'too many attempts to create a unique temporary directory');
};

filesystem.openSync = function openSync(filePath, flags = 'r') {
  const parsedFlags = parseOpenFlags(flags);
  const exists = filesystem.existsSync(filePath);

  if (parsedFlags.exclusive && exists) {
    throw createFSError('EEXIST', 'open', filePath, 'file already exists, open');
  }

  if (!exists && !parsedFlags.create) {
    throw createFSError('ENOENT', 'open', filePath, 'no such file or directory, open');
  }

  if (exists && isDirectory(filePath)) {
    throw createFSError('EISDIR', 'open', filePath, 'illegal operation on a directory, open');
  }

  if (!exists && parsedFlags.create) {
    filesystem.writeFileSync(filePath, BufferClass.alloc(0));
  } else if (exists && parsedFlags.truncate) {
    filesystem.writeFileSync(filePath, BufferClass.alloc(0));
  }

  const fd = ++filesystem._nextFd;
  const descriptor = {
    path: filePath,
    flags: parsedFlags.mode,
    readable: parsedFlags.readable,
    writable: parsedFlags.writable,
    append: parsedFlags.append,
    position: parsedFlags.append ? getFileSize(filePath) : 0
  };

  descriptors.set(fd, descriptor);
  return fd;
};

filesystem.closeSync = function closeSync(fd) {
  if (!descriptors.delete(fd)) {
    throw createFSError('EBADF', 'close', undefined, 'bad file descriptor, close');
  }
};

filesystem.fstatSync = function fstatSync(fd) {
  const descriptor = getDescriptor(fd, 'fstat');
  return filesystem.statSync(descriptor.path);
};

filesystem.readSync = function readSync(fd, buffer, offset = 0, length, position = null) {
  const descriptor = getDescriptor(fd, 'read');

  if (!descriptor.readable) {
    throw createFSError('EBADF', 'read', undefined, 'file descriptor is not open for reading');
  }

  if (!buffer || typeof buffer.set !== 'function' || typeof buffer.length !== 'number') {
    throw new TypeError('The "buffer" argument must be a Buffer or Uint8Array.');
  }

  const targetOffset = Number(offset);
  const targetLength = length == null ? buffer.length - targetOffset : Number(length);

  if (!Number.isInteger(targetOffset) || targetOffset < 0 || targetOffset > buffer.length) {
    throw new RangeError('The "offset" argument is out of range.');
  }
  if (!Number.isInteger(targetLength) || targetLength < 0 || targetOffset + targetLength > buffer.length) {
    throw new RangeError('The "length" argument is out of range.');
  }

  const start = position == null ? descriptor.position : Number(position);
  if (!Number.isInteger(start) || start < 0) {
    throw new RangeError('The "position" argument is out of range.');
  }

  const underlying = getUnderlyingFS();
  const raw = typeof underlying.readFileRangeSync === 'function'
    ? underlying.readFileRangeSync(resolvePhysicalPath(descriptor.path), start, targetLength)
    : filesystem.readFileSync(descriptor.path);
  if (raw == null) {
    throw createFSError('ENOENT', 'read', descriptor.path, 'no such file or directory, read');
  }

  const bytes = raw instanceof ArrayBuffer
    ? new Uint8Array(raw)
    : (ArrayBuffer.isView(raw)
      ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
      : BufferClass.from(raw));
  const source = typeof underlying.readFileRangeSync === 'function'
    ? bytes
    : bytes.subarray(start);
  const count = Math.max(0, Math.min(targetLength, source.byteLength));

  buffer.set(source.subarray(0, count), targetOffset);
  if (position == null) descriptor.position += count;

  return count;
};

filesystem.writeSync = function writeSync(fd, value, offset, length, position) {
  const descriptor = getDescriptor(fd, 'write');

  if (!descriptor.writable) {
    throw createFSError('EBADF', 'write', undefined, 'file descriptor is not open for writing');
  }

  let bytes;
  let filePosition;
  let updateDescriptorPosition = position == null;

  if (typeof value === 'string') {
    const encoding = typeof length === 'string'
      ? length
      : (typeof offset === 'string' ? offset : 'utf8');

    bytes = BufferClass.from(value, encoding);
    filePosition = typeof offset === 'number'
      ? offset
      : (position == null ? descriptor.position : Number(position));
  } else {
    const input = BufferClass.from(value);
    const sourceOffset = offset == null ? 0 : Number(offset);
    const sourceLength = length == null ? input.length - sourceOffset : Number(length);

    if (!Number.isInteger(sourceOffset) || sourceOffset < 0 || sourceOffset > input.length) {
      throw new RangeError('The "offset" argument is out of range.');
    }
    if (!Number.isInteger(sourceLength) || sourceLength < 0 || sourceOffset + sourceLength > input.length) {
      throw new RangeError('The "length" argument is out of range.');
    }

    bytes = input.subarray(sourceOffset, sourceOffset + sourceLength);
    filePosition = position == null ? descriptor.position : Number(position);
  }

  if (descriptor.append) {
    filePosition = getFileSize(descriptor.path);
    updateDescriptorPosition = true;
  }

  if (!Number.isInteger(filePosition) || filePosition < 0) {
    throw new RangeError('The "position" argument is out of range.');
  }

  const bytesWritten = writeBytesAtPath(
    descriptor.path,
    bytes,
    filePosition,
    descriptor.append
  );

  if (updateDescriptorPosition) descriptor.position = filePosition + bytesWritten;
  return bytesWritten;
};

filesystem.truncateSync = function truncateSync(filePath, length = 0) {
  if (typeof filePath === 'number') {
    return filesystem.ftruncateSync(filePath, length);
  }

  const targetLength = Number(length);
  if (!Number.isInteger(targetLength) || targetLength < 0) {
    throw new RangeError('The "len" argument must be a non-negative integer.');
  }

  const current = BufferClass.from(filesystem.readFileSync(filePath));
  const output = BufferClass.alloc(targetLength);
  output.set(current.subarray(0, targetLength));
  filesystem.writeFileSync(filePath, output);
};

filesystem.ftruncateSync = function ftruncateSync(fd, length = 0) {
  const descriptor = getDescriptor(fd, 'ftruncate');

  if (!descriptor.writable) {
    throw createFSError('EBADF', 'ftruncate', undefined, 'file descriptor is not open for writing');
  }

  filesystem.truncateSync(descriptor.path, length);
  descriptor.position = Math.min(descriptor.position, Number(length));
};

class ReadStream extends Readable {
  constructor(filePath, options = {}) {
    super({
      highWaterMark: options.highWaterMark ?? 65536,
      encoding: options.encoding,
      autoDestroy: true
    });

    this.path = filePath;
    this.bytesRead = 0;
    this.bytesWritten = 0;
    this.fd = options.fd ?? null;
    this._closed = false;
    this.closed = false;

    this._start = Math.max(0, Number(options.start) || 0);
    this._end = options.end == null ? Infinity : Math.max(this._start, Number(options.end));
    this._position = this._start;
    this._fileSize = null;
    this._autoClose = options.autoClose !== false;
    this._opened = false;

    this.once('close', () => {
      this.closed = true;
    });
  }

  _read(size) {
    if (this.destroyed) return;

    try {
      if (this.fd == null) {
        this.fd = filesystem.openSync(this.path, 'r');
      } else {
        getDescriptor(this.fd, 'read');
      }

      if (this._fileSize === null) {
        this._fileSize = filesystem.fstatSync(this.fd).size;
        this._end = this._end === Infinity
          ? this._fileSize - 1
          : Math.min(this._end, this._fileSize - 1);

        if (!this._opened) {
          this._opened = true;
          queueMicrotask(() => {
            if (this.destroyed) return;
            this.emit('open', this.fd);
            this.emit('ready');
          });
        }
      }

      if (this._position > this._end) {
        this.push(null);
        return;
      }

      const requestedSize = Math.max(
        1,
        Number(size) || this._readableState?.highWaterMark || 65536
      );
      const bytesToRead = Math.min(requestedSize, this._end - this._position + 1);
      const buffer = BufferClass.alloc(bytesToRead);
      const bytesRead = filesystem.readSync(
        this.fd,
        buffer,
        0,
        bytesToRead,
        this._position
      );

      if (bytesRead === 0) {
        this.push(null);
        return;
      }

      this._position += bytesRead;
      this.bytesRead += bytesRead;
      this.push(bytesRead === buffer.length ? buffer : buffer.subarray(0, bytesRead));
    } catch (error) {
      this.destroy(error);
    }
  }

  _destroy(error, callback) {
    let closeError = null;

    if (this._autoClose && this.fd != null) {
      try {
        filesystem.closeSync(this.fd);
      } catch (caughtError) {
        closeError = caughtError;
      }
    }

    this._closed = true;
    if (error && closeError) error.closeError = closeError;
    callback(error || closeError);
  }

  close(callback) {
    if (typeof callback === 'function') {
      if (this.closed) queueMicrotask(callback);
      else this.once('close', callback);
    }

    if (!this.destroyed) this.destroy();
    return this;
  }
}
filesystem.ReadStream = ReadStream;

filesystem.createReadStream = function createReadStream(filePath, options = {}) {
  return new ReadStream(filePath, options);
};

filesystem.createWriteStream = function createWriteStream(filePath, options = {}) {
  let fd = options.fd ?? null;
  let openError = null;

  if (fd == null) {
    try {
      fd = filesystem.openSync(filePath, options.flags || 'w');
    } catch (error) {
      openError = error;
    }
  } else {
    try {
      getDescriptor(fd, 'write');
    } catch (error) {
      openError = error;
    }
  }

  let position = options.start == null ? null : Number(options.start);
  const autoClose = options.autoClose !== false;

  const output = new Writable({
    highWaterMark: options.highWaterMark,
    defaultEncoding: options.encoding || 'utf8',
    decodeStrings: true,
    autoDestroy: true,
    write(chunk, encoding, callback) {
      if (openError) {
        callback(openError);
        return;
      }

      try {
        const bytes = BufferClass.from(chunk);
        const bytesWritten = filesystem.writeSync(fd, bytes, 0, bytes.length, position);
        output.bytesWritten += bytesWritten;
        if (position != null) position += bytesWritten;
        callback();
      } catch (error) {
        callback(error);
      }
    },
    destroy(error, callback) {
      let closeError = null;

      if (autoClose && fd != null) {
        try {
          filesystem.closeSync(fd);
        } catch (caughtError) {
          closeError = caughtError;
        }
      }

      if (error && closeError) error.closeError = closeError;
      callback(error || closeError);
    }
  });

  output.path = filePath;
  output.fd = fd;
  output.bytesWritten = 0;
  output.closed = false;
  output.once('close', () => {
    output.closed = true;
  });

  output.close = function close(callback) {
    if (typeof callback === 'function') {
      if (output.closed) queueMicrotask(callback);
      else output.once('close', callback);
    }

    if (!output.destroyed) output.end();
    return output;
  };

  if (openError) queueMicrotask(() => output.destroy(openError));
  else queueMicrotask(() => {
    if (output.destroyed) return;
    output.emit('open', fd);
    output.emit('ready');
  });

  return output;
};

filesystem.fstat = function fstat(fd, callback) {
  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.fstatSync(fd), true);
};

filesystem.open = function open(filePath, flags, mode, callback) {
  if (typeof flags === 'function') {
    callback = flags;
    flags = 'r';
  } else if (typeof mode === 'function') {
    callback = mode;
  }

  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.openSync(filePath, flags), true);
};

filesystem.close = function close(fd, callback) {
  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.closeSync(fd));
};

filesystem.read = function read(fd, buffer, offset, length, position, callback) {
  if (typeof offset === 'function') {
    callback = offset;
    offset = 0;
    length = buffer.length;
    position = null;
  } else if (typeof length === 'function') {
    callback = length;
    length = buffer.length - (Number(offset) || 0);
    position = null;
  } else if (typeof position === 'function') {
    callback = position;
    position = null;
  }

  validateCallback(callback);

  queueMicrotask(() => {
    let bytesRead;
    try {
      bytesRead = filesystem.readSync(fd, buffer, offset, length, position);
    } catch (error) {
      callback(error);
      return;
    }
    callback(null, bytesRead, buffer);
  });
};

filesystem.write = function write(fd, value, ...args) {
  const callback = args.pop();
  validateCallback(callback);

  queueMicrotask(() => {
    let bytesWritten;
    try {
      bytesWritten = filesystem.writeSync(fd, value, ...args);
    } catch (error) {
      callback(error);
      return;
    }
    callback(null, bytesWritten, value);
  });
};

class FileHandle {
  constructor(fd) {
    this.fd = fd;
    this.closed = false;
  }

  async appendFile(data, options) {
    const descriptor = descriptors.get(this.fd);
    if (!descriptor) throw new Error('FileHandle is closed.');
    filesystem.appendFileSync(descriptor.path, data, options);
  }

  async chmod() {
    throw new Error('File permissions are not supported by the workspace filesystem.');
  }

  async chown() {
    throw new Error('File ownership is not supported by the workspace filesystem.');
  }

  async close() {
    if (!this.closed) {
      filesystem.closeSync(this.fd);
      this.closed = true;
    }
  }

  async datasync() {}

  async sync() {}

  async stat() {
    return filesystem.fstatSync(this.fd);
  }

  async truncate(length = 0) {
    const descriptor = descriptors.get(this.fd);
    if (!descriptor) throw new Error('FileHandle is closed.');
    filesystem.truncateSync(descriptor.path, length);
  }

  async readFile(options) {
    const descriptor = descriptors.get(this.fd);
    if (!descriptor) throw new Error('FileHandle is closed.');
    return filesystem.readFileSync(descriptor.path, options);
  }

  async writeFile(data, options) {
    const descriptor = descriptors.get(this.fd);
    if (!descriptor) throw new Error('FileHandle is closed.');
    filesystem.writeFileSync(descriptor.path, data, options);
  }

  async read(buffer, offset = 0, length = buffer.length - offset, position = null) {
    const bytesRead = filesystem.readSync(this.fd, buffer, offset, length, position);
    return { bytesRead, buffer };
  }

  async write(value, offset, length, position) {
    const bytesWritten = filesystem.writeSync(this.fd, value, offset, length, position);
    return { bytesWritten, buffer: value };
  }

  createReadStream(options = {}) {
    const descriptor = descriptors.get(this.fd);
    if (!descriptor) throw new Error('FileHandle is closed.');
    return filesystem.createReadStream(descriptor.path, {
      ...options,
      fd: this.fd,
      autoClose: false
    });
  }

  createWriteStream(options = {}) {
    const descriptor = descriptors.get(this.fd);
    if (!descriptor) throw new Error('FileHandle is closed.');
    return filesystem.createWriteStream(descriptor.path, {
      ...options,
      fd: this.fd,
      autoClose: false
    });
  }

  [Symbol.asyncDispose]() {
    return this.close();
  }
}

filesystem.watch = function watch(targetPath, options, listener) {
  if (typeof options === 'function') {
    listener = options;
    options = {};
  }

  options ||= {};

  const underlying = getUnderlyingFS();
  const physicalTarget = resolvePhysicalPath(targetPath);
  const targetIsDirectory = !!underlying.isDirectorySync?.(physicalTarget);

  function takeSnapshot() {
    const currentFS = getUnderlyingFS();
    const files = targetIsDirectory
      ? (typeof currentFS.listFilesSync === 'function'
        ? currentFS.listFilesSync().filter(file =>
          file.startsWith(physicalTarget.replace(/\/+$/g, '') + '/')
        )
        : collectWorkspaceFiles(targetPath))
      : (currentFS.existsSync(physicalTarget) ? [physicalTarget] : []);

    return new Map(files.map(file => [
      file,
      currentFS.getModifiedTime?.(file) || 0
    ]));
  }

  const watcher = new EventEmitter();
  let previous = takeSnapshot();
  let currentRevision = underlying.revision;
  let closed = false;

  const timer = globalThis.setInterval(() => {
    if (closed) return;

    const currentFS = getUnderlyingFS();
    if (currentFS.revision !== undefined && currentFS.revision === currentRevision) return;

    currentRevision = currentFS.revision;
    const next = takeSnapshot();

    for (const [file, modifiedAt] of next) {
      const changeType = !previous.has(file)
        ? 'rename'
        : (previous.get(file) !== modifiedAt ? 'change' : null);

      if (!changeType) continue;

      const filename = targetIsDirectory
        ? file.slice(physicalTarget.replace(/\/+$/g, '').length + 1)
        : path.posix.basename(String(targetPath));

      watcher.emit('change', changeType, filename);
    }

    for (const file of previous.keys()) {
      if (next.has(file)) continue;

      const filename = targetIsDirectory
        ? file.slice(physicalTarget.replace(/\/+$/g, '').length + 1)
        : path.posix.basename(String(targetPath));

      watcher.emit('change', 'rename', filename);
    }

    previous = next;
  }, Math.max(50, Number(options.interval) || 100));

  watcher.close = function close() {
    if (closed) return;
    closed = true;
    globalThis.clearInterval(timer);
    watchers.delete(watcher);
    watcher.emit('close');
  };

  watcher.ref = function ref() {
    timer.ref?.();
    return this;
  };

  watcher.unref = function unref() {
    timer.unref?.();
    return this;
  };

  watcher.path = targetPath;
  watcher.listener = listener;

  if (typeof listener === 'function') watcher.on('change', listener);
  if (options.persistent === false) timer.unref?.();

  watchers.add(watcher);
  return watcher;
};

function collectWorkspaceFiles(directoryPath) {
  const files = [];

  for (const entry of filesystem.readdirSync(directoryPath, { withFileTypes: true })) {
    const childPath = path.posix.join(String(directoryPath), entry.name);

    if (entry.isDirectory()) files.push(...collectWorkspaceFiles(childPath));
    else files.push(resolvePhysicalPath(childPath));
  }

  return files;
}

filesystem.unwatchFile = function unwatchFile(filePath, listener) {
  for (const watcher of [...watchers]) {
    if (watcher.path !== filePath) continue;
    if (listener && watcher.listener !== listener) continue;
    watcher.close();
  }
};

filesystem.watchFile = function watchFile(filePath, options, listener) {
  if (typeof options === 'function') {
    listener = options;
    options = {};
  }

  let previous = filesystem.existsSync(filePath) ? filesystem.statSync(filePath) : null;
  const watcher = filesystem.watch(filePath, options, () => {
    const current = filesystem.existsSync(filePath) ? filesystem.statSync(filePath) : null;
    if (typeof listener === 'function') listener(current, previous);
    previous = current;
  });

  watcher.path = filePath;
  watcher.listener = listener;
  return watcher;
};

filesystem.cpSync = function cpSync(sourcePath, destinationPath, options = {}) {
  if (typeof options === 'number' || options == null) options = {};

  function copyEntry(source, destination) {
    if (typeof options.filter === 'function' && !options.filter(source, destination)) return;

    if (!filesystem.existsSync(source)) {
      throw createFSError('ENOENT', 'cp', source, 'no such file or directory, cp');
    }

    if (!isDirectory(source)) {
      const destinationExists = filesystem.existsSync(destination);

      if (destinationExists && options.errorOnExist && !options.force) {
        throw createFSError('EEXIST', 'cp', destination, 'file already exists, cp');
      }

      if (destinationExists && options.force === false) return;
      return filesystem.copyFileSync(
        source,
        destination,
        options.force === false ? FILESYSTEM_CONSTANTS.COPYFILE_EXCL : 0
      );
    }

    if (!options.recursive) {
      throw createFSError('ERR_FS_EISDIR', 'cp', source, 'source is a directory; use recursive: true');
    }

    if (filesystem.existsSync(destination) && !isDirectory(destination)) {
      throw createFSError('ENOTDIR', 'cp', destination, 'destination is not a directory, cp');
    }

    const sourceAbsolute = path.resolve(String(source));
    const destinationAbsolute = path.resolve(String(destination));
    const relativeDestination = path.relative(sourceAbsolute, destinationAbsolute);

    if (relativeDestination === '' || (!relativeDestination.startsWith('..') && !path.isAbsolute(relativeDestination))) {
      throw createFSError('EINVAL', 'cp', destination, 'cannot copy a directory into itself');
    }

    filesystem.mkdirSync(destination, { recursive: true });

    for (const name of filesystem.readdirSync(source)) {
      copyEntry(
        path.posix.join(String(source), name),
        path.posix.join(String(destination), name)
      );
    }
  }

  copyEntry(sourcePath, destinationPath);
};

filesystem.cp = function cp(sourcePath, destinationPath, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }

  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.cpSync(sourcePath, destinationPath, options));
};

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
        } else {
          source += '.*';
        }
      } else {
        source += '[^/]*';
      }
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
      } else {
        source += '\\[';
      }
      continue;
    }

    if (character === '{') {
      let depth = 0;
      let close = -1;

      for (let cursor = index; cursor < pattern.length; cursor++) {
        if (pattern[cursor] === '{') depth++;
        else if (pattern[cursor] === '}' && --depth === 0) {
          close = cursor;
          break;
        }
      }

      if (close > index) {
        const alternatives = splitBraceAlternatives(pattern.slice(index + 1, close))
          .map(item => compileGlob(item).source.slice(1, -1));

        source += '(?:' + alternatives.join('|') + ')';
        index = close;
      } else {
        source += '\\{';
      }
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

filesystem.globSync = function globSync(pattern, options = {}) {
  const patterns = normalizeGlobList(pattern);
  if (!patterns.length) return [];
  if (patterns.some(value => value.includes('\0'))) {
    throw new TypeError('Glob patterns must not contain null bytes.');
  }

  const cwd = path.resolve(options.cwd || globalThis.process?.cwd?.() || '/');
  const matchers = patterns.map(value => {
    const absolute = path.isAbsolute(value);
    const absolutePattern = absolute ? path.normalize(value) : path.normalize(path.join(cwd, value));
    const patternPath = (absolute ? absolutePattern : path.normalize(value)).replace(/\\/g, '/');

    return {
      absolute,
      regex: compileGlob(patternPath),
      hasExplicitDot: absolutePattern.split('/').some(part => part.startsWith('.') && part.length > 1)
    };
  });

  const excludedPatterns = typeof options.exclude === 'function' ? [] : normalizeGlobList(options.exclude);
  const ignoredPatterns = excludedPatterns.concat(normalizeGlobList(options.ignore));
  const ignoreMatchers = ignoredPatterns.map(value => {
    const absoluteIgnore = path.isAbsolute(value) ? value : path.join(cwd, value);
    return compileGlob(path.normalize(absoluteIgnore).replace(/\\/g, '/'));
  });

  const matches = [];
  const visited = new Set();

  function walk(directory) {
    const absoluteDirectory = path.resolve(directory);
    if (visited.has(absoluteDirectory)) return;
    visited.add(absoluteDirectory);

    for (const entry of filesystem.readdirSync(absoluteDirectory, { withFileTypes: true })) {
      const absolutePath = path.resolve(absoluteDirectory, entry.name);
      const relativePath = path.relative(cwd, absolutePath).replace(/\\/g, '/');
      const normalizedAbsolute = absolutePath.replace(/\\/g, '/');
      const directoryEntry = entry.isDirectory();
      const candidate = options.absolute ? normalizedAbsolute : relativePath;
      const hidden = relativePath.split('/').some(part => part.startsWith('.') && part.length > 1);
      const dotAllowed = options.dot === true || matchers.some(item => item.hasExplicitDot);
      const excludedByPattern = ignoreMatchers.some(regex => regex.test(normalizedAbsolute));
      const excludedByFilter = typeof options.exclude === 'function' && options.exclude(candidate);
      const excluded = excludedByPattern || excludedByFilter;
      const matched = matchers.some(item => item.regex.test(item.absolute ? normalizedAbsolute : relativePath));

      if (!excluded && matched && (!hidden || dotAllowed) && (!options.nodir || !directoryEntry)) {
        if (options.withFileTypes) {
          matches.push(createDirent(
            entry.name,
            options.absolute ? path.dirname(absolutePath) : path.dirname(relativePath),
            directoryEntry
          ));
        } else {
          matches.push(candidate);
        }
      }

      if (directoryEntry && !excluded) walk(absolutePath);
    }
  }

  walk(cwd);

  matches.sort((left, right) => {
    const leftPath = typeof left === 'string'
      ? left
      : path.posix.join(left.parentPath, left.name);
    const rightPath = typeof right === 'string'
      ? right
      : path.posix.join(right.parentPath, right.name);

    return leftPath.localeCompare(rightPath, undefined, { numeric: true });
  });

  return matches;
};

filesystem.glob = function glob(pattern, options = {}) {
  const matches = filesystem.globSync(pattern, options);

  return {
    async *[Symbol.asyncIterator]() {
      for (const match of matches) yield match;
    }
  };
};

filesystem.mkdir = function mkdir(dirPath, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }

  validateCallback(callback);
  scheduleCallback(callback, () => {
    filesystem.mkdirSync(dirPath, options);
    return dirPath;
  }, true);
};

filesystem.appendFile = function appendFile(filePath, data, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }

  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.appendFileSync(filePath, data, options));
};

filesystem.unlink = function unlink(filePath, callback) {
  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.unlinkSync(filePath));
};

filesystem.rmdir = function rmdir(dirPath, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }

  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.rmdirSync(dirPath, options));
};

filesystem.rm = function rm(targetPath, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }

  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.rmSync(targetPath, options));
};

filesystem.rename = function rename(oldPath, newPath, callback) {
  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.renameSync(oldPath, newPath));
};

filesystem.copyFile = function copyFile(sourcePath, destinationPath, flags, callback) {
  if (typeof flags === 'function') {
    callback = flags;
    flags = 0;
  }

  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.copyFileSync(sourcePath, destinationPath, flags));
};

filesystem.access = function access(filePath, mode, callback) {
  if (typeof mode === 'function') {
    callback = mode;
    mode = 0;
  }

  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.accessSync(filePath, mode));
};

filesystem.realpath = function realpath(filePath, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }

  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.realpathSync(filePath), true);
};

filesystem.mkdtemp = function mkdtemp(prefix, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = undefined;
  }

  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.mkdtempSync(prefix, options), true);
};

filesystem.readFile = function readFile(filePath, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = undefined;
  }

  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.readFileSync(filePath, options), true);
};

filesystem.writeFile = function writeFile(filePath, data, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  }

  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.writeFileSync(filePath, data, options));
};

filesystem.stat = function stat(filePath, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = undefined;
  }

  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.statSync(filePath, options), true);
};

filesystem.lstat = function lstat(filePath, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = undefined;
  }

  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.lstatSync(filePath, options), true);
};

filesystem.readdir = function readdir(dirPath, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = undefined;
  }

  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.readdirSync(dirPath, options), true);
};

filesystem.truncate = function truncate(filePath, length, callback) {
  if (typeof length === 'function') {
    callback = length;
    length = 0;
  }

  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.truncateSync(filePath, length));
};

filesystem.ftruncate = function ftruncate(fd, length, callback) {
  if (typeof length === 'function') {
    callback = length;
    length = 0;
  }

  validateCallback(callback);
  scheduleCallback(callback, () => filesystem.ftruncateSync(fd, length));
};

filesystem.promises = {
  access: async (filePath, mode) => filesystem.accessSync(filePath, mode),
  appendFile: async (filePath, data, options) => filesystem.appendFileSync(filePath, data, options),
  copyFile: async (sourcePath, destinationPath, flags) => filesystem.copyFileSync(sourcePath, destinationPath, flags),
  cp: async (sourcePath, destinationPath, options) => filesystem.cpSync(sourcePath, destinationPath, options),
  lstat: async (filePath, options) => filesystem.lstatSync(filePath, options),
  mkdir: async (dirPath, options) => filesystem.mkdirSync(dirPath, options),
  mkdtemp: async (prefix, options) => filesystem.mkdtempSync(prefix, options),
  open: async (filePath, flags, mode) => new FileHandle(filesystem.openSync(filePath, flags)),
  readFile: async (filePath, options) => filesystem.readFileSync(filePath, options),
  readdir: async (dirPath, options) => filesystem.readdirSync(dirPath, options),
  realpath: async (filePath, options) => filesystem.realpathSync(filePath, options),
  rename: async (oldPath, newPath) => filesystem.renameSync(oldPath, newPath),
  rm: async (targetPath, options) => filesystem.rmSync(targetPath, options),
  rmdir: async (dirPath, options) => filesystem.rmdirSync(dirPath, options),
  stat: async (filePath, options) => filesystem.statSync(filePath, options),
  truncate: async (filePath, length) => filesystem.truncateSync(filePath, length),
  unlink: async filePath => filesystem.unlinkSync(filePath),
  writeFile: async (filePath, data, options) => filesystem.writeFileSync(filePath, data, options),
  glob: (pattern, options) => filesystem.glob(pattern, options)
};

filesystem.realpath.native = filesystem.realpath;
filesystem.realpathSync.native = filesystem.realpathSync;

module.exports = filesystem;

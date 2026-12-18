'use strict';

// This module implements Node's path API for the browser runtime.
// The default export is POSIX, matching Node on the browser's Unix-like host;
// the Windows implementation is available through path.win32.

function getCurrentWorkingDirectory(fallback) {
  const cwd = globalThis.process?.cwd?.();
  return typeof cwd === 'string' && cwd ? cwd : fallback;
}

function createPosixPath() {
  const path = {};

  function assertPath(value) {
    if (typeof value !== 'string') {
      throw new TypeError('The "path" argument must be of type string. Received ' + typeof value);
    }
    return value;
  }

  path.normalize = function normalize(value) {
    const input = assertPath(value);
    if (!input) return '.';

    const isAbsolute = input.startsWith('/');
    const hasTrailingSeparator = input.endsWith('/');
    const segments = input.split('/');
    const normalizedSegments = [];

    for (const segment of segments) {
      if (!segment || segment === '.') continue;

      if (segment === '..') {
        if (normalizedSegments.length && normalizedSegments[normalizedSegments.length - 1] !== '..') {
          normalizedSegments.pop();
        } else if (!isAbsolute) {
          normalizedSegments.push('..');
        }
        continue;
      }

      normalizedSegments.push(segment);
    }

    let result = normalizedSegments.join('/');
    if (!result && !isAbsolute) result = '.';
    if (isAbsolute) result = '/' + result;
    if (hasTrailingSeparator && result !== '/' && result !== '.') result += '/';

    return result;
  };

  path.isAbsolute = function isAbsolute(value) {
    return assertPath(value).startsWith('/');
  };

  path.join = function join(...parts) {
    if (!parts.length) return '.';

    const joined = parts
      .map(assertPath)
      .filter(part => part.length > 0)
      .join('/');

    return path.normalize(joined);
  };

  path.resolve = function resolve(...parts) {
    let resolvedPath = '';
    let resolvedAbsolute = false;

    for (let index = parts.length - 1; index >= -1 && !resolvedAbsolute; index--) {
      const part = index >= 0
        ? assertPath(parts[index])
        : getCurrentWorkingDirectory('/');

      if (!part) continue;

      resolvedPath = part + (resolvedPath ? '/' + resolvedPath : '');
      resolvedAbsolute = part.startsWith('/');
    }

    const normalized = path.normalize(resolvedPath);
    return normalized.replace(/\/+$/, '') || '/';
  };

  path.relative = function relative(from, to) {
    const fromPath = path.resolve(assertPath(from));
    const toPath = path.resolve(assertPath(to));

    if (fromPath === toPath) return '';

    const fromSegments = fromPath.split('/').filter(Boolean);
    const toSegments = toPath.split('/').filter(Boolean);
    let commonLength = 0;

    while (
      commonLength < fromSegments.length &&
      commonLength < toSegments.length &&
      fromSegments[commonLength] === toSegments[commonLength]
    ) {
      commonLength++;
    }

    const relativeSegments = [
      ...Array(fromSegments.length - commonLength).fill('..'),
      ...toSegments.slice(commonLength)
    ];

    return relativeSegments.join('/');
  };

  path.basename = function basename(value, suffix) {
    const input = assertPath(value);
    if (!input) return '';

    const normalized = input.replace(/\/+$/, '');
    if (!normalized) return '';

    let result = normalized.slice(normalized.lastIndexOf('/') + 1);

    if (suffix !== undefined) {
      if (typeof suffix !== 'string') {
        throw new TypeError('The "suffix" argument must be of type string. Received ' + typeof suffix);
      }
      if (suffix && result.endsWith(suffix)) {
        result = result.slice(0, -suffix.length);
      }
    }

    return result;
  };

  path.dirname = function dirname(value) {
    const input = assertPath(value);
    if (!input) return '.';

    let end = -1;
    let matchedSlash = true;

    for (let index = input.length - 1; index >= 1; index--) {
      if (input.charCodeAt(index) === 47) {
        if (!matchedSlash) {
          end = index;
          break;
        }
      } else {
        matchedSlash = false;
      }
    }

    if (end === -1) return input.charCodeAt(0) === 47 ? '/' : '.';
    if (end === 1 && input.charCodeAt(0) === 47) return '//';
    return input.slice(0, end);
  };

  path.extname = function extname(value) {
    const base = path.basename(assertPath(value));
    if (!base || base === '.' || base === '..') return '';

    const index = base.lastIndexOf('.');
    return index <= 0 ? '' : base.slice(index);
  };

  path.parse = function parse(value) {
    const input = assertPath(value);
    const root = input.startsWith('/') ? '/' : '';
    const dir = path.dirname(input);
    const base = path.basename(input);
    const ext = path.extname(base);

    return {
      root,
      dir: dir === '.' ? '' : dir,
      base,
      ext,
      name: ext ? base.slice(0, -ext.length) : base
    };
  };

  path.format = function format(value = {}) {
    const dir = value.dir || value.root || '';
    let ext = value.ext || '';
    if (ext && !ext.startsWith('.')) ext = '.' + ext;

    const base = value.base || ((value.name || '') + ext);
    if (!dir) return base;
    if (!base) return dir;

    return dir === value.root ? dir + base : dir + path.sep + base;
  };

  path.toNamespacedPath = function toNamespacedPath(value) {
    return typeof value === 'string' && value ? path.resolve(value) : value;
  };

  path.sep = '/';
  path.delimiter = ':';
  path.posix = path;

  return path;
}

function createWin32Path() {
  const path = {
    sep: '\\',
    delimiter: ';'
  };

  function normalizeSeparators(value) {
    if (typeof value !== 'string') {
      throw new TypeError('The "path" argument must be of type string. Received ' + typeof value);
    }
    return value.replace(/\//g, '\\');
  }

  function parseRoot(value) {
    const input = normalizeSeparators(value);
    const unc = input.match(/^(\\\\[^\\]+\\[^\\]+)(?:\\|$)/);

    if (unc) {
      return {
        root: unc[1] + '\\',
        device: unc[1],
        absolute: true
      };
    }

    const drive = input.match(/^([A-Za-z]:)(\\*)/);
    if (drive) {
      return {
        root: drive[1] + (drive[2] ? '\\' : ''),
        device: drive[1],
        absolute: Boolean(drive[2])
      };
    }

    if (input.startsWith('\\')) {
      return { root: '\\', device: '', absolute: true };
    }

    return { root: '', device: '', absolute: false };
  }

  path.normalize = function normalize(value) {
    const input = normalizeSeparators(value);
    if (!input) return '.';

    const hasTrailingSeparator = input.endsWith('\\');
    const root = parseRoot(input);
    let remainder = root.device && input.startsWith(root.device)
      ? input.slice(root.device.length)
      : input;

    if (root.root && remainder.startsWith('\\')) {
      remainder = remainder.replace(/^\\+/, '');
    }

    const segments = [];
    for (const segment of remainder.split(/\\+/)) {
      if (!segment || segment === '.') continue;

      if (segment === '..') {
        if (segments.length && segments[segments.length - 1] !== '..') {
          segments.pop();
        } else if (!root.absolute) {
          segments.push('..');
        }
        continue;
      }

      segments.push(segment);
    }

    let result = (root.root || '') + segments.join('\\');
    if (!result) result = root.absolute ? (root.root || '\\') : '.';

    if (
      hasTrailingSeparator &&
      result !== '.' &&
      !result.endsWith('\\')
    ) {
      result += '\\';
    }

    return result;
  };

  path.isAbsolute = function isAbsolute(value) {
    return parseRoot(normalizeSeparators(value)).absolute;
  };

  path.join = function join(...parts) {
    const joined = parts
      .map(normalizeSeparators)
      .filter(part => part.length > 0)
      .join('\\');

    return path.normalize(joined);
  };

  path.resolve = function resolve(...parts) {
    let resolvedDevice = '';
    let resolvedTail = '';
    let resolvedAbsolute = false;

    const cwd = normalizeSeparators(getCurrentWorkingDirectory('C:\\'));
    const inputs = parts.length ? parts : ['.'];

    for (let index = inputs.length - 1; index >= -1 && !resolvedAbsolute; index--) {
      const part = index >= 0 ? normalizeSeparators(inputs[index]) : cwd;
      if (!part) continue;

      const root = parseRoot(part);
      if (root.device) {
        if (
          resolvedDevice &&
          root.device.toLowerCase() !== resolvedDevice.toLowerCase()
        ) {
          continue;
        }
        if (!resolvedDevice) resolvedDevice = root.device;
      }

      const tail = root.device ? part.slice(root.device.length) : part;
      if (!resolvedTail) {
        resolvedTail = tail;
      } else {
        resolvedTail = tail.replace(/\\+$/, '') + '\\' + resolvedTail.replace(/^\\+/, '');
      }

      resolvedAbsolute = root.absolute;
    }

    if (!resolvedAbsolute) {
      if (resolvedDevice) {
        const cwdRoot = parseRoot(cwd);

        if (
          cwdRoot.device &&
          cwdRoot.device.toLowerCase() === resolvedDevice.toLowerCase()
        ) {
          const cwdTail = cwd.slice(cwdRoot.device.length);
          resolvedTail = cwdTail.replace(/\\+$/, '') + '\\' + resolvedTail.replace(/^\\+/, '');
        } else {
          resolvedTail = '\\' + resolvedTail.replace(/^\\+/, '');
        }
      } else {
        resolvedTail = cwd.replace(/\\+$/, '') + '\\' + resolvedTail.replace(/^\\+/, '');
      }

      resolvedAbsolute = true;
    } else if (!resolvedDevice) {
      resolvedDevice = parseRoot(cwd).device;
    }

    const combined = resolvedDevice +
      (resolvedTail.startsWith('\\') ? '' : '\\') +
      resolvedTail;

    return path.normalize(combined).replace(/\\+$/, '') ||
      (resolvedDevice ? resolvedDevice + '\\' : '\\');
  };

  path.basename = function basename(value, suffix) {
    const raw = normalizeSeparators(value);
    const root = parseRoot(raw);
    const input = raw.replace(/\\+$/, '');

    if (!input || input === root.root) return '';
    if (
      root.device &&
      input.toLowerCase() === root.device.toLowerCase() &&
      root.device.startsWith('\\\\')
    ) {
      return '';
    }

    let result = input.slice(input.lastIndexOf('\\') + 1);

    if (root.device && !root.absolute && result.toLowerCase().startsWith(root.device.toLowerCase())) {
      result = result.slice(root.device.length);
    }

    if (suffix !== undefined) {
      if (typeof suffix !== 'string') {
        throw new TypeError('The "suffix" argument must be of type string. Received ' + typeof suffix);
      }
      if (suffix && result.endsWith(suffix)) result = result.slice(0, -suffix.length);
    }

    return result;
  };

  path.dirname = function dirname(value) {
    const raw = normalizeSeparators(value);
    const root = parseRoot(raw);
    const input = raw.replace(/\\+$/, '');

    if (!input) return root.root || '.';
    if (root.device && raw.toLowerCase() === root.device.toLowerCase()) return root.device;
    if (root.device && raw.toLowerCase() === (root.device + '\\').toLowerCase()) return root.root;

    const index = input.lastIndexOf('\\');
    if (index < 0) return root.device || '.';
    if (index === 0) return '\\';
    if (root.device && root.absolute && index <= root.device.length) return root.root;
    if (root.device && !root.absolute && index < root.device.length) return root.device;

    const parent = input.slice(0, index);
    if (
      root.device &&
      root.device.startsWith('\\\\') &&
      parent.toLowerCase() === root.device.toLowerCase()
    ) {
      return root.root;
    }

    return parent || root.root || '.';
  };

  path.extname = function extname(value) {
    const base = path.basename(value);
    if (!base || base === '.' || base === '..') return '';

    const index = base.lastIndexOf('.');
    return index <= 0 ? '' : base.slice(index);
  };

  path.relative = function relative(from, to) {
    const fromPath = path.resolve(from);
    const toPath = path.resolve(to);
    const fromRoot = parseRoot(fromPath);
    const toRoot = parseRoot(toPath);

    if (fromRoot.device.toLowerCase() !== toRoot.device.toLowerCase()) {
      return toPath;
    }

    const fromSegments = fromPath.slice(fromRoot.root.length).split('\\').filter(Boolean);
    const toSegments = toPath.slice(toRoot.root.length).split('\\').filter(Boolean);
    let commonLength = 0;

    while (
      commonLength < fromSegments.length &&
      commonLength < toSegments.length &&
      fromSegments[commonLength].toLowerCase() === toSegments[commonLength].toLowerCase()
    ) {
      commonLength++;
    }

    return [
      ...Array(fromSegments.length - commonLength).fill('..'),
      ...toSegments.slice(commonLength)
    ].join('\\');
  };

  path.parse = function parse(value) {
    const input = normalizeSeparators(value);
    const rootInfo = parseRoot(input);
    const uncRootOnly =
      rootInfo.device.startsWith('\\\\') &&
      input.toLowerCase() === rootInfo.device.toLowerCase();

    const root = uncRootOnly ? rootInfo.device : rootInfo.root;
    const dir = path.dirname(input);
    const base = uncRootOnly ? '' : path.basename(input);
    const ext = path.extname(base);

    return {
      root,
      dir,
      base,
      ext,
      name: ext ? base.slice(0, -ext.length) : base
    };
  };

  path.format = function format(value = {}) {
    const dir = value.dir || value.root || '';
    let ext = value.ext || '';
    if (ext && !ext.startsWith('.')) ext = '.' + ext;

    const base = value.base || ((value.name || '') + ext);
    if (!dir) return base;
    if (!base) return dir;

    return dir === value.root
      ? dir + base
      : dir.replace(/[\\/]+$/, '') + path.sep + base;
  };

  path.toNamespacedPath = function toNamespacedPath(value) {
    if (typeof value !== 'string' || !value) return value;

    const absolute = path.resolve(value);
    if (absolute.startsWith('\\\\')) {
      return '\\\\?\\UNC\\' + absolute.slice(2);
    }
    if (/^[A-Za-z]:\\/.test(absolute)) {
      return '\\\\?\\' + absolute;
    }
    return value;
  };

  return path;
}

const path = createPosixPath();
path.win32 = createWin32Path();

module.exports = path;

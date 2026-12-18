'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const polyfillDirectory = path.resolve(__dirname, '..');

function createRuntimeLoader(fileBytes) {
  const moduleCache = new Map();
  const runtimeBridge = {
    domainContext: { active: null },
    fileSystem: {
      rootfolder: '',
      instance: {
        existsSync(filePath) {
          return filePath === 'asset.bin';
        },
        isDirectorySync() {
          return false;
        },
        getFileSize(filePath) {
          return filePath === 'asset.bin' ? fileBytes.byteLength : null;
        },
        readFileRangeSync(filePath, position, length) {
          if (filePath !== 'asset.bin') return null;
          return fileBytes.slice(position, position + length);
        },
        readFileSync(filePath) {
          if (filePath !== 'asset.bin') return null;
          throw new Error('ReadStream should use bounded range reads.');
        }
      }
    }
  };

  function load(specifier) {
    if (specifier === 'editor:runtime-bridge') return runtimeBridge;

    const name = String(specifier).replace(/^node:/, '');
    if (name === 'buffer') return require('node:buffer');
    if (name === 'path') return require('node:path');
    if (name === 'events') return require('node:events');

    const modulePath = path.join(polyfillDirectory, name + '.js');
    if (!fs.existsSync(modulePath)) {
      return require(specifier.startsWith('node:') ? specifier : 'node:' + specifier);
    }

    if (moduleCache.has(name)) return moduleCache.get(name).exports;

    const module = { id: name, filename: modulePath, exports: {} };
    moduleCache.set(name, module);

    const localRequire = dependency => load(dependency);
    const source = fs.readFileSync(modulePath, 'utf8');
    const factory = new Function(
      'exports',
      'require',
      'module',
      '__filename',
      '__dirname',
      source
    );

    try {
      factory(module.exports, localRequire, module, modulePath, polyfillDirectory);
    } catch (error) {
      moduleCache.delete(name);
      throw error;
    }

    return module.exports;
  }

  return { load };
}

test('fs.ReadStream delivers binary asset bytes and closes its descriptor after end', async () => {
  const fileBytes = Uint8Array.from([0, 1, 127, 128, 254, 255]);
  const filesystem = createRuntimeLoader(fileBytes).load('fs');
  const events = [];
  const chunks = [];

  const readable = filesystem.createReadStream('/asset.bin');
  const firstChunk = readable.read(1);
  assert.ok(firstChunk);
  chunks.push(Buffer.from(firstChunk));

  // Opening is asynchronous: listeners added after the initial read still run.
  readable.on('open', () => events.push('open'));
  readable.on('ready', () => events.push('ready'));
  readable.on('data', chunk => chunks.push(Buffer.from(chunk)));

  await new Promise((resolve, reject) => {
    readable.once('end', () => events.push('end'));
    readable.once('close', () => {
      events.push('close');
      resolve();
    });
    readable.once('error', reject);
  });

  assert.deepEqual(Buffer.concat(chunks), Buffer.from(fileBytes));
  assert.deepEqual(events, ['open', 'ready', 'end', 'close']);
  assert.equal(filesystem._descriptors.size, 0);
});

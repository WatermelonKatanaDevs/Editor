'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const polyfillDirectory = path.resolve(__dirname, '..');

function createRuntimeLoader(fileBytes) {
  const moduleCache = new Map();
  const rangeReadSizes = [];
  let fullReadCount = 0;
  const files = new Map([['asset.bin', new Uint8Array(fileBytes)]]);
  const runtimeBridge = {
    domainContext: { active: null },
    fileSystem: {
      rootfolder: '',
      instance: {
        existsSync(filePath) {
          return files.has(filePath);
        },
        isDirectorySync() {
          return false;
        },
        getFileSize(filePath) {
          return files.has(filePath) ? files.get(filePath).byteLength : null;
        },
        readFileRangeSync(filePath, position, length) {
          if (!files.has(filePath)) return null;
          rangeReadSizes.push(length);
          return files.get(filePath).slice(position, position + length);
        },
        readFileSync(filePath) {
          fullReadCount++;
          return files.has(filePath) ? new Uint8Array(files.get(filePath)) : null;
        },
        writeFileSync(filePath, data) {
          files.set(filePath, new Uint8Array(data));
        },
        deleteFileSync(filePath) {
          return files.delete(filePath);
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

  return { load, rangeReadSizes, get fullReadCount() { return fullReadCount; } };
}

test('fs.statSync reads metadata without materializing the whole asset', () => {
  const loader = createRuntimeLoader(new Uint8Array(150000));
  const filesystem = loader.load('fs');

  const stats = filesystem.statSync('/asset.bin');

  assert.equal(stats.size, 150000);
  assert.equal(stats.isFile(), true);
  assert.equal(loader.fullReadCount, 0);
});

test('fs.ReadStream delivers binary asset bytes and closes its descriptor after end', async () => {
  const fileBytes = Uint8Array.from({ length: 150000 }, (_, index) => index % 256);
  const loader = createRuntimeLoader(fileBytes);
  const filesystem = loader.load('fs');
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
  assert.ok(loader.rangeReadSizes.length > 1);
  assert.ok(loader.rangeReadSizes.every(size => size <= 65536));
  assert.equal(loader.fullReadCount, 0);
  assert.equal(filesystem._descriptors.size, 0);
});

test('breaking from an fs.ReadStream async iterator closes its descriptor', async () => {
  const loader = createRuntimeLoader(new Uint8Array(100000));
  const filesystem = loader.load('fs');
  const readable = filesystem.createReadStream('/asset.bin');

  for await (const chunk of readable) {
    assert.ok(chunk.length > 0);
    break;
  }

  assert.equal(readable.destroyed, true);
  assert.equal(loader.fullReadCount, 0);
  assert.equal(filesystem._descriptors.size, 0);
});


test('fs.WriteStream close callbacks settle both before and after close', async () => {
  const filesystem = createRuntimeLoader(new Uint8Array([1])).load('fs');
  const expected = Buffer.from([9, 8, 7, 0, 255]);
  const output = filesystem.createWriteStream('/output.bin');

  await new Promise((resolve, reject) => {
    output.once('error', reject);
    output.end(expected, resolve);
  });

  await new Promise(resolve => output.close(resolve));
  await new Promise(resolve => output.close(resolve));

  assert.equal(output.closed, true);
  assert.deepEqual(Buffer.from(filesystem.readFileSync('/output.bin')), expected);
  assert.equal(filesystem._descriptors.size, 0);
});

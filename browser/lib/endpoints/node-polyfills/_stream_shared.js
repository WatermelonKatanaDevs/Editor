'use strict';

const EventEmitter = require('events');
const BufferClass = require('buffer').Buffer;
const defer = typeof globalThis.queueMicrotask === 'function'
  ? globalThis.queueMicrotask.bind(globalThis)
  : callback => Promise.resolve().then(callback);

const DEFAULT_HIGH_WATER_MARK = 64 * 1024;
const DEFAULT_OBJECT_HIGH_WATER_MARK = 16;

function createStreamError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}

function normalizeEncoding(encoding) {
  const value = String(encoding || 'utf8').toLowerCase().replace(/[-_]/g, '');
  if (value === 'utf8') return 'utf-8';
  if (value === 'utf16le' || value === 'ucs2' || value === 'ucs2le') return 'utf-16le';
  if (value === 'latin1' || value === 'binary' || value === 'ascii') return 'windows-1252';
  return String(encoding || 'utf-8');
}

function getHighWaterMark(options, side, objectMode) {
  const key = side === 'readable' ? 'readableHighWaterMark' : 'writableHighWaterMark';
  const configured = options && (options[key] !== undefined ? options[key] : options.highWaterMark);
  const fallback = objectMode ? DEFAULT_OBJECT_HIGH_WATER_MARK : DEFAULT_HIGH_WATER_MARK;
  const value = configured === undefined ? fallback : Number(configured);
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError('The highWaterMark option must be a non-negative number.');
  }
  return Math.floor(value);
}

function initializeReadableState(target, options) {
  const objectMode = !!(options.objectMode || options.readableObjectMode);
  target._readableOptions = options;
  target._readableState = {
    objectMode,
    highWaterMark: getHighWaterMark(options, 'readable', objectMode),
    buffer: [],
    length: 0,
    pipes: [],
    flowing: null,
    ended: false,
    endEmitted: false,
    reading: false,
    needReadable: false,
    emittedReadable: false,
    readableListening: false,
    destroyed: false,
    errorEmitted: false,
    errored: null,
    encoding: null,
    decoder: null,
    decoderEnded: false,
    awaitDrain: 0
  };
  target.readable = options.readable !== false;
  target.readableEnded = false;
  target.readableFlowing = null;
  target.readableDidRead = false;
}

function initializeWritableState(target, options) {
  const objectMode = !!(options.objectMode || options.writableObjectMode);
  target._writableOptions = options;
  target._writableState = {
    objectMode,
    highWaterMark: getHighWaterMark(options, 'writable', objectMode),
    decodeStrings: options.decodeStrings !== false,
    defaultEncoding: options.defaultEncoding || 'utf8',
    buffered: [],
    length: 0,
    writing: false,
    currentWrite: null,
    corked: 0,
    needDrain: false,
    ending: false,
    ended: false,
    finalCalled: false,
    finalizing: false,
    finished: false,
    destroyed: false,
    errorEmitted: false,
    errored: null
  };
  target.writable = options.writable !== false;
  target.writableEnded = false;
  target.writableFinished = false;
  target.writableNeedDrain = false;
  target.finished = false;
}

function getReadableState(target) {
  const state = target._readableState || (target._readableState = {});
  if (!Array.isArray(state.buffer)) state.buffer = [];
  if (!Number.isFinite(state.length)) state.length = 0;
  if (typeof state.objectMode !== 'boolean') {
    const options = target._readableOptions || {};
    state.objectMode = !!(options.objectMode || options.readableObjectMode);
  }
  if (!Number.isFinite(state.highWaterMark)) {
    state.highWaterMark = getHighWaterMark(target._readableOptions || {}, 'readable', state.objectMode);
  }
  if (!Array.isArray(state.pipes)) state.pipes = [];
  if (state.flowing === undefined) state.flowing = target.readableFlowing ?? null;
  if (state.ended === undefined) state.ended = !!target.readableEnded;
  if (state.endEmitted === undefined) state.endEmitted = false;
  if (state.reading === undefined) state.reading = false;
  if (state.destroyed === undefined) state.destroyed = !!target.destroyed;
  if (state.errorEmitted === undefined) state.errorEmitted = false;
  if (state.decoderEnded === undefined) state.decoderEnded = false;
  return state;
}

function getWritableState(target) {
  const state = target._writableState || (target._writableState = {});
  if (!Array.isArray(state.buffered)) state.buffered = [];
  if (!Number.isFinite(state.length)) state.length = 0;
  if (typeof state.objectMode !== 'boolean') {
    const options = target._writableOptions || {};
    state.objectMode = !!(options.objectMode || options.writableObjectMode);
  }
  if (!Number.isFinite(state.highWaterMark)) {
    state.highWaterMark = getHighWaterMark(target._writableOptions || {}, 'writable', state.objectMode);
  }
  if (state.writing === undefined) state.writing = false;
  if (state.corked === undefined) state.corked = 0;
  if (state.ending === undefined) state.ending = !!target.writableEnded;
  if (state.finished === undefined) state.finished = !!target.writableFinished;
  if (state.destroyed === undefined) state.destroyed = !!target.destroyed;
  if (state.errorEmitted === undefined) state.errorEmitted = false;
  return state;
}

function chunkLength(target, chunk) {
  const state = getReadableState(target);
  if (state.objectMode) return 1;
  if (typeof chunk === 'string') return chunk.length;
  if (chunk && Number.isFinite(chunk.byteLength)) return chunk.byteLength;
  if (chunk && Number.isFinite(chunk.length)) return chunk.length;
  return 1;
}

function writableChunkLength(state, chunk) {
  if (state.objectMode) return 1;
  if (typeof chunk === 'string') return chunk.length;
  if (chunk && Number.isFinite(chunk.byteLength)) return chunk.byteLength;
  if (chunk && Number.isFinite(chunk.length)) return chunk.length;
  return 1;
}

function destroyStream(error, callback) {
  const target = this;
  const readableState = target._readableState ? getReadableState(target) : null;
  const writableState = target._writableState ? getWritableState(target) : null;

  if (target.destroyed) {
    if (typeof callback === 'function') defer(() => callback(error));
    return target;
  }

  target.destroyed = true;

  if (readableState) {
    readableState.destroyed = true;
    readableState.ended = true;
    readableState.reading = false;
    readableState.buffer.length = 0;
    readableState.length = 0;
    target.readable = false;
  }

  if (writableState) {
    const pendingWrites = [];
    if (writableState.currentWrite) pendingWrites.push(writableState.currentWrite);
    pendingWrites.push(...writableState.buffered);
    writableState.destroyed = true;
    writableState.ending = true;
    writableState.buffered.length = 0;
    writableState.length = 0;
    writableState.needDrain = false;
    target.writable = false;
    target.writableNeedDrain = false;

    for (const item of pendingWrites) {
      if (!item || item.completed || typeof item.callback !== 'function') continue;
      item.completed = true;
      const writeError = error || createStreamError(
        'Stream destroyed before the write completed.',
        'ERR_STREAM_DESTROYED'
      );
      defer(() => item.callback(writeError));
    }

    writableState.currentWrite = null;
    writableState.writing = false;
  }

  let destroyCalled = false;
  const complete = destroyError => {
    if (destroyCalled) return;
    destroyCalled = true;
    const finalError = destroyError || error || null;

    if (finalError) {
      if (readableState) {
        readableState.errored = finalError;
        readableState.errorEmitted = true;
      }
      if (writableState) {
        writableState.errored = finalError;
        writableState.errorEmitted = true;
      }
      if (!readableState && !writableState) target._streamErrored = finalError;
      target.emit('error', finalError);
    }

    const emitClose = target._writableOptions?.emitClose !== false &&
      target._readableOptions?.emitClose !== false;

    defer(() => {
      if (emitClose) target.emit('close');
      if (typeof callback === 'function') callback(finalError || undefined);
    });
  };

  try {
    if (typeof target._destroy === 'function') target._destroy(error, complete);
    else complete(error);
  } catch (destroyError) {
    complete(destroyError);
  }

  return target;
}

function Stream() {
  EventEmitter.call(this);
}
Object.setPrototypeOf(Stream.prototype, EventEmitter.prototype);

function addAbortSignal(signal, target) {
  if (!signal || !target || typeof target.destroy !== 'function') {
    throw new TypeError('addAbortSignal expects an AbortSignal and a stream.');
  }

  const abort = () => target.destroy(
    signal.reason || createStreamError('The operation was aborted.', 'ABORT_ERR')
  );

  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });

  target.once('close', () => signal.removeEventListener('abort', abort));
  return target;
}

module.exports = {
  EventEmitter,
  BufferClass,
  defer,
  DEFAULT_HIGH_WATER_MARK,
  DEFAULT_OBJECT_HIGH_WATER_MARK,
  createStreamError,
  normalizeEncoding,
  getHighWaterMark,
  initializeReadableState,
  initializeWritableState,
  getReadableState,
  getWritableState,
  chunkLength,
  writableChunkLength,
  destroyStream,
  Stream,
  addAbortSignal
};

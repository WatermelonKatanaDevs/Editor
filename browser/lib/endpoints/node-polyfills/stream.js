'use strict';

const { defer, createStreamError, addAbortSignal } = require('./_stream_shared');
const Readable = require('./_stream_readable');
const Writable = require('./_stream_writable');
const Duplex = require('./_stream_duplex');
const Transform = require('./_stream_transform');
const PassThrough = require('./_stream_passthrough');

const Stream = Readable.Stream;

function pipeline() {
  const input = Array.from(arguments);
  let callback = null;

  if (typeof input[input.length - 1] === 'function') callback = input.pop();

  let options = {};
  const finalArgument = input[input.length - 1];

  if (finalArgument && typeof finalArgument === 'object' &&
      typeof finalArgument.on !== 'function' &&
      typeof finalArgument.pipe !== 'function' &&
      !Array.isArray(finalArgument)) {
    options = input.pop();
  }

  const streams = input.length === 1 && Array.isArray(input[0])
    ? input[0].slice()
    : input;

  if (streams.length < 2 || streams.some((item, index) =>
    !item ||
    typeof item.on !== 'function' ||
    (index < streams.length - 1 && typeof item.pipe !== 'function')
  )) {
    throw new TypeError('pipeline requires at least two streams.');
  }

  const last = streams[streams.length - 1];
  let resolvePromise;
  let rejectPromise;
  let settled = false;
  let abortHandler = null;
  const removers = [];
  const promise = callback
    ? null
    : new Promise((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    });

  const cleanup = () => {
    for (const remove of removers.splice(0)) remove();
    if (abortHandler && options.signal) options.signal.removeEventListener('abort', abortHandler);
    abortHandler = null;
  };

  const destroyAll = error => {
    const noop = () => {};

    for (const item of streams) {
      if (typeof item.destroy !== 'function' || item.destroyed) continue;

      item.on('error', noop);
      item.once('close', () => item.removeListener('error', noop));

      try {
        item.destroy(error);
      } catch (destroyError) {
        if (!error) error = destroyError;
      }
    }
  };

  const complete = error => {
    if (settled) return;
    settled = true;

    if (error) destroyAll(error);
    cleanup();

    if (callback) callback(error || null);
    else if (error) rejectPromise(error);
    else resolvePromise(last);
  };

  const onError = error => complete(error);
  const onClose = index => {
    const item = streams[index];
    const needsReadable = index < streams.length - 1 && item.readable !== false;
    const needsWritable = index > 0 && item.writable !== false;

    if ((needsReadable && !item.readableEnded) ||
        (needsWritable && !item.writableFinished)) {
      complete(createStreamError('Premature close', 'ERR_STREAM_PREMATURE_CLOSE'));
    }
  };

  streams.forEach((item, index) => {
    item.once('error', onError);
    removers.push(() => item.removeListener('error', onError));

    const closeHandler = () => onClose(index);
    item.once('close', closeHandler);
    removers.push(() => item.removeListener('close', closeHandler));
  });

  const terminalEvent = last.writable !== false ? 'finish' : 'end';
  const onTerminal = () => complete();

  last.once(terminalEvent, onTerminal);
  removers.push(() => last.removeListener(terminalEvent, onTerminal));

  if (options.signal) {
    abortHandler = () => complete(
      options.signal.reason ||
      createStreamError('The operation was aborted.', 'ABORT_ERR')
    );

    if (options.signal.aborted) {
      abortHandler();
      return callback ? last : promise;
    }

    options.signal.addEventListener('abort', abortHandler, { once: true });
  }

  for (let index = 0; index < streams.length - 1; index++) {
    streams[index].pipe(streams[index + 1], { end: options.end !== false });
  }

  if ((terminalEvent === 'finish' && last.writableFinished) ||
      (terminalEvent === 'end' && last.readableEnded)) {
    defer(() => complete());
  }

  return callback ? last : promise;
}

function finished(target, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  } else if (options == null) {
    options = {};
  }

  if (!target || typeof target.once !== 'function') {
    throw new TypeError('finished expects a stream.');
  }

  let resolvePromise;
  let rejectPromise;
  const result = callback
    ? null
    : new Promise((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    });

  let settled = false;
  const removers = [];

  const cleanup = () => {
    for (const remove of removers.splice(0)) remove();
    if (options.signal) options.signal.removeEventListener('abort', onAbort);
  };

  const complete = error => {
    if (settled) return;
    settled = true;
    cleanup();

    if (callback) callback(error || null);
    else if (error) rejectPromise(error);
    else resolvePromise();
  };

  const onError = error => complete(error);
  const onEnd = () => {
    if (options.writable === false || target.writable === false || target.writableFinished) {
      complete();
    }
  };
  const onFinish = () => {
    if (options.readable === false || target.readable === false || target.readableEnded) {
      complete();
    }
  };
  const onClose = () => {
    const needsReadable = options.readable !== false && target.readable !== false;
    const needsWritable = options.writable !== false && target.writable !== false;

    if ((needsReadable && !target.readableEnded) ||
        (needsWritable && !target.writableFinished)) {
      complete(createStreamError('Premature close', 'ERR_STREAM_PREMATURE_CLOSE'));
    } else {
      complete();
    }
  };
  const onAbort = () => complete(
    options.signal?.reason ||
    createStreamError('The operation was aborted.', 'ABORT_ERR')
  );

  target.once('error', onError);
  removers.push(() => target.removeListener('error', onError));

  if (options.readable !== false) {
    target.once('end', onEnd);
    removers.push(() => target.removeListener('end', onEnd));
  }

  if (options.writable !== false) {
    target.once('finish', onFinish);
    removers.push(() => target.removeListener('finish', onFinish));
  }

  target.once('close', onClose);
  removers.push(() => target.removeListener('close', onClose));

  if (options.signal) {
    if (options.signal.aborted) onAbort();
    else options.signal.addEventListener('abort', onAbort, { once: true });
  }

  const readableDone = options.readable === false ||
    target.readable === false ||
    target.readableEnded;
  const writableDone = options.writable === false ||
    target.writable === false ||
    target.writableFinished;

  if (readableDone && writableDone) complete();
  return callback ? cleanup : result;
}

Stream.Stream = Stream;
Stream.Readable = Readable;
Stream.Writable = Writable;
Stream.Duplex = Duplex;
Stream.Transform = Transform;
Stream.PassThrough = PassThrough;
Stream.pipeline = pipeline;
Stream.finished = finished;
Stream.promises = {
  pipeline: function() { return pipeline.apply(null, arguments); },
  finished: function(target, options) { return finished(target, options); }
};
Stream.addAbortSignal = addAbortSignal;
Stream.isDestroyed = target => !!target?.destroyed;
Stream.isDisturbed = target => !!target?.readableDidRead;
Stream.isErrored = target =>
  !!target?._readableState?.errorEmitted ||
  !!target?._writableState?.errorEmitted;
Stream.isReadable = target =>
  !!target?.readable &&
  !target?.destroyed &&
  !target?.readableEnded;
Stream.isWritable = target =>
  !!target?.writable &&
  !target?.destroyed &&
  !target?.writableEnded;
Stream.isFinished = target =>
  !!target?.readableEnded ||
  !!target?.writableFinished;

module.exports = Stream;

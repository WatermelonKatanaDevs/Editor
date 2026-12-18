'use strict';

function createNotInSeaError() {
  const error = new Error(
    'Operation cannot be invoked when not in a single-executable application'
  );
  error.code = 'ERR_NOT_IN_SINGLE_EXECUTABLE_APPLICATION';
  return error;
}

function validateString(value, name) {
  if (typeof value === 'string') return;

  const received = value === null ? 'null' : typeof value;
  const error = new TypeError(
    'The "' + name + '" argument must be of type string. Received ' + received
  );
  error.code = 'ERR_INVALID_ARG_TYPE';
  throw error;
}

function isSea() {
  return false;
}

function getRawAsset(key) {
  validateString(key, 'key');
  throw createNotInSeaError();
}

function getAsset(key, encoding) {
  if (encoding !== undefined) validateString(encoding, 'encoding');

  const asset = getRawAsset(key);
  if (encoding === undefined) return asset.slice(0);

  return new TextDecoder(encoding).decode(asset);
}

function getAssetAsBlob(key, options) {
  const asset = getRawAsset(key);
  return new Blob([asset], options);
}

function getAssetKeys() {
  throw createNotInSeaError();
}

module.exports = {
  isSea,
  getAsset,
  getRawAsset,
  getAssetAsBlob,
  getAssetKeys
};

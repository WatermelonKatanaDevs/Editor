'use strict';

const Transform = require('./_stream_transform');

function PassThrough(options) {
  Transform.call(this, options);
}
Object.setPrototypeOf(PassThrough.prototype, Transform.prototype);

PassThrough.PassThrough = PassThrough;
PassThrough.Transform = Transform;

module.exports = PassThrough;

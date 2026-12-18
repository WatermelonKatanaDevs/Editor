'use strict';

const util = require('util');
module.exports = util;

require('process').emitWarning(
  'sys is deprecated. Use util instead.',
  'DeprecationWarning',
  'DEP0025'
);

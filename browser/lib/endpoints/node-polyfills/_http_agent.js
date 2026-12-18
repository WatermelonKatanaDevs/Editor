'use strict';

class Agent {
  constructor(options = {}) {
    this.options = options;
    this.maxSockets = options.maxSockets || Infinity;
  }

  destroy() {}

  getName(options) {
    return (options.host || options.hostname || 'localhost') + ':' + (options.port || 80);
  }
}

const globalAgent = new Agent();

module.exports = {
  Agent,
  globalAgent
};

'use strict';

module.exports = {
  createSocket() {
    const error = new Error('UDP datagram sockets are unavailable in the browser runtime.');
    error.code = 'ERR_DGRAM_UNAVAILABLE';
    throw error;
  }
};

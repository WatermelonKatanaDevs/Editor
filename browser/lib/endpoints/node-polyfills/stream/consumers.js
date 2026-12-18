'use strict';
const BufferClass = require('buffer').Buffer;
const consume = async readable => {
  const chunks = [];
  for await (const chunk of readable) chunks.push(BufferClass.from(chunk));
  return BufferClass.concat(chunks);
};
module.exports = {
  buffer: consume,
  bytes: async readable => {
    const data = await consume(readable);
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  },
  arrayBuffer: async readable => {
    const bytes = await consume(readable);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  },
  text: async readable => (await consume(readable)).toString('utf8'),
  json: async readable => JSON.parse((await consume(readable)).toString('utf8')),
  blob: async readable => new Blob([await consume(readable)])
};

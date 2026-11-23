import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';

const file = process.argv[2];
if (!file || process.argv.length !== 3) throw new Error('Provide one compiled Edge Vision WASM module.');
const { instance } = await WebAssembly.instantiate(await readFile(file), {});
const crc = data => {
  let value = 0xffffffff;
  for (const byte of data) {
    value ^= byte;
    for (let i = 0; i < 8; i += 1) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const name = Buffer.from(type);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc(Buffer.concat([name, data])));
  return Buffer.concat([size, name, data, checksum]);
};
const header = Buffer.alloc(13);
header.writeUInt32BE(2, 0);
header.writeUInt32BE(2, 4);
header[8] = 8;
header[9] = 2;
const metadata = Buffer.from('fixture\0private-test-metadata');
const pixels = Buffer.from([0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 0]);
const pngHeader = Buffer.from('89504e470d0a1a0a', 'hex');
const image = Buffer.concat([pngHeader, chunk('IHDR', header), chunk('tEXt', metadata), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
const run = (bytes, type) => {
  const pointer = instance.exports.kael_image_input(bytes.length);
  assert.notEqual(pointer, 0);
  new Uint8Array(instance.exports.memory.buffer, pointer, bytes.length).set(bytes);
  return instance.exports.kael_image_normalize(type);
};
const length = run(image, 1);
assert.ok(length > 0);
assert.equal(instance.exports.kael_image_width(), 2);
assert.equal(instance.exports.kael_image_height(), 2);
const output = Buffer.from(new Uint8Array(instance.exports.memory.buffer, instance.exports.kael_image_output(), length));
assert.deepEqual(output.subarray(0, 8), pngHeader);
assert.equal(output.includes(metadata), false);
const body = { model: 'claude-haiku-4-5-20251001', max_tokens: 1024, stream: true, system: 'Trả lời bằng tiếng Việt.',
  messages: [{ role: 'user', content: 'Bạn nhìn thấy gì?' }] };
const request = value => {
  const bytes = Buffer.from(JSON.stringify(value));
  const pointer = instance.exports.kael_request_input(bytes.length);
  assert.notEqual(pointer, 0);
  new Uint8Array(instance.exports.memory.buffer, pointer, bytes.length).set(bytes);
  return instance.exports.kael_request_build(0);
};
const requestLength = request(body);
assert.ok(requestLength > 0);
const requestBody = JSON.parse(Buffer.from(new Uint8Array(instance.exports.memory.buffer, instance.exports.kael_request_output(), requestLength)).toString('utf8'));
assert.equal(requestBody.messages[0].content[0].text, body.messages[0].content);
assert.deepEqual(Buffer.from(requestBody.messages[0].content[1].source.data, 'base64'), output);
assert.equal(instance.exports.kael_canary_max_reservation(100_000n, 99_999n, 1_000_000n, 1_250_000n, 5_000_000n), 255_120n);
assert.equal(instance.exports.kael_canary_max_reservation(100_000n, 1n, 1_000_000n, 1_250_000n, 5_000_000n), 0n);
assert.equal(instance.exports.kael_canary_max_reservation(100_000n, 99_999n, 1_000_000n, 2_000_000n, 5_000_000n), 0n);
assert.equal(request({ ...body, model: 'unapproved-model' }), 0);
assert.equal(instance.exports.kael_canary_max_reservation(100_000n, 99_999n, 1_000_000n, 1_250_000n, 5_000_000n), 0n);
const tool = { name: 'ask_user_choice', description: 'Ask', input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false } };
assert.ok(request({ ...body, tools: [tool] }) > 0);
assert.equal(request({ ...body, tools: [{ ...tool, name: 'web_search' }] }), 0);
assert.equal(request({ ...body, tools: [{ ...tool, type: 'web_search_20250305' }] }), 0);
assert.equal(run(image, 2), 0);
assert.equal(instance.exports.kael_image_width(), 0);
assert.equal(run(image.subarray(0, 20), 1), 0);
instance.exports.kael_image_clear();
assert.equal(instance.exports.kael_image_height(), 0);
assert.equal(instance.exports.kael_image_input(5 * 1024 * 1024 + 1), 0);
console.log('Edge Vision WASM normalization, provider request, rejection and cleanup passed.');

import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PassThrough} from 'node:stream';
import {JsonLines} from './stdio.ts';
test('framing waits for complete split UTF-8 reply and enforces idle deadline', async () => {
  const input = new PassThrough(), lines = new JsonLines(input, new AbortController().signal);
  try {
    const pending = lines.next(1000), bytes = Buffer.from('{"name":"Éxample"}\n');
    for (const byte of bytes) {input.write(Buffer.from([byte])); await new Promise(resolve => setImmediate(resolve));}
    assert.deepEqual(await pending, {name: 'Éxample'});
    await assert.rejects(lines.next(5), /timed out/);
  } finally { lines.close(); input.destroy(); }
});
test('malformed batched oversized EOF and aborted replies fail closed', async () => {
  for (const kind of ['malformed', 'batched', 'oversized', 'eof', 'abort']) {
    const input = new PassThrough(), controller = new AbortController(), lines = new JsonLines(input, controller.signal, 100);
    const pending = assert.rejects(lines.next(1000));
    if (kind === 'malformed') input.write('not json\n');
    if (kind === 'batched') input.write('{}\n{}\n');
    if (kind === 'oversized') input.write('x'.repeat(101));
    if (kind === 'eof') input.end();
    if (kind === 'abort') controller.abort(new Error('interrupted'));
    await pending; lines.close(); input.destroy();
  }
});
test('stored framing failure cancels the protocol before another connector request is emitted', async () => {
  const {ConnectorBridge} = await import('./calendar_caller.ts');
  const input = new PassThrough(), signal = new AbortController().signal, lines = new JsonLines(input, signal);
  try {
    input.write('invalid json\n');
    const bridge = new ConnectorBridge(lines, signal);
    await assert.rejects(bridge.call('delete_event', {}));
    assert.equal(bridge.sequence, 0, 'no relay request can be emitted after framing failure');
    assert.equal(lines.signal.aborted, true);
  } finally {lines.close(); input.destroy();}
});

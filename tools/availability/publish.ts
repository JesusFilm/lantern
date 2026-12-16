import type {PublisherConfig, Snapshot} from './contracts.ts';
import {createReadStream} from 'node:fs';
import {parseArgs} from 'node:util';
import {createInterface} from 'node:readline/promises';
import {keyring} from './keyring.ts';
import {boundedResponse, requireValue, readLimited, mainModule} from './runtime.ts';

export function validateConfig(config: PublisherConfig) {
  const url = new URL(config.origin);
  requireValue(/^https?:\/\/[^/?#]+$/.test(config.origin) && url.pathname === '/' && !url.username && !url.password && !url.search && !url.hash);
  requireValue(url.protocol === 'https:' || url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  requireValue(typeof config.token === 'string' && config.token.startsWith('lantern_availability_') && config.token.length === 64);
  return {...config, origin: url.origin};
}
export async function publish(payload: Snapshot, config: PublisherConfig, transport: typeof fetch = fetch, signal?: AbortSignal) {
  signal?.throwIfAborted();
  config = validateConfig(config);
  const raw = JSON.stringify(payload);
  requireValue(payload && typeof payload === 'object' && !Array.isArray(payload) && payload.complete === true && Buffer.byteLength(raw) <= 1000000);
  const response = await transport(config.origin + '/api/v1/availability-imports', {method: 'POST', body: raw, redirect: 'manual', signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(30000)]), headers: {Authorization: 'Bearer ' + config.token, 'Content-Type': 'application/json', 'User-Agent': 'Lantern-Availability-Importer/1.0'}});
  signal?.throwIfAborted();
  requireValue([200, 201].includes(response.status));
  await boundedResponse(response, 1000000);
  signal?.throwIfAborted();
  return response.status;
}
async function hiddenToken() {
  requireValue(process.stdin.isTTY);
  process.stdout.write('Availability import token: ');
  process.stdin.setRawMode(true); process.stdin.resume();
  try {
    return await new Promise<string>((resolve, reject) => {
      let value = '';
      const done = (error?: Error) => {process.stdin.off('data', data); error ? reject(error) : resolve(value.trim());};
      const data = (bytes: Buffer) => {
        for (const char of bytes.toString()) {
          if (char === '\u0003' || char === '\u0004') {done(new Error('Cancelled.')); return;}
          if (char === '\r' || char === '\n') {done(); return;}
          if (char === '\u007f') value = value.slice(0, -1); else value += char;
          if (value.length > 8192) {done(new Error('Input too long.')); return;}
        }
      };
      process.stdin.on('data', data);
    });
  } finally {process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write('\n');}
}
if (mainModule(import.meta.url)) {
  try {
    const {values, positionals} = parseArgs({allowPositionals: true, options: {'config-fd': {type: 'string'}}});
    const command = positionals[0];
    requireValue(command && ['configure', 'publish', 'check'].includes(command) && positionals.length === 1);
    if (command === 'configure') {
      requireValue(process.stdin.isTTY);
      const prompt = createInterface({input: process.stdin, output: process.stdout});
      const origin = (await prompt.question('Lantern origin: ')).trim().replace(/\/$/, ''); prompt.close();
      const config = validateConfig({origin, token: await hiddenToken()});
      await keyring('availability-import', undefined, config);
      console.log('Saved importer configuration to the system keyring.');
    } else {
      let config: PublisherConfig | undefined;
      if (values['config-fd'] !== undefined) {
        const fd = Number(values['config-fd']); requireValue(Number.isInteger(fd) && fd >= 3);
        config = JSON.parse(await readLimited(createReadStream('', {fd}), 8192));
      } else config = await keyring<PublisherConfig>('availability-import');
      requireValue(config);
      validateConfig(config);
      if (command === 'check') console.log('Importer configuration is available. Login and server access have not been tested.');
      else {
        const status = await publish(JSON.parse(await readLimited(process.stdin, 1000000)), config);
        console.log(status === 201 ? 'Snapshot imported.' : 'Snapshot already imported; no duplicate created.');
      }
    }
  } catch { console.error('Importer could not complete. Check keyring configuration, complete snapshot and network access. No success was recorded.'); process.exitCode = 1; }
}

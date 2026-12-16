import {spawn} from 'node:child_process';
import {mkdir, open, rename, unlink} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export function requireValue(condition: unknown, message = 'Invalid or incomplete availability data.'): asserts condition {
  if (!condition) throw new Error(message);
}
export const mainModule = (url: string) => process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === url;
export const cacheDirectory = () => join(homedir(), '.cache/lantern-availability');
export const configDirectory = () => join(homedir(), '.config/lantern-availability');
export const emit = (value: unknown) => process.stdout.write(JSON.stringify(value) + '\n');
export function day(value: unknown) {
  requireValue(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith('0000-'));
  const milliseconds = Date.parse(value + 'T00:00:00Z');
  requireValue(Number.isFinite(milliseconds) && new Date(milliseconds).toISOString().slice(0, 10) === value);
  return milliseconds;
}
export const plusDays = (value: string, count: number) => new Date(day(value) + count * 86400000).toISOString().slice(0, 10);
export function dates(first: string, last: string) {
  const count = (day(last) - day(first)) / 86400000;
  requireValue(count >= 0 && count <= 366);
  return Array.from({length: count + 1}, (_, index) => plusDays(first, index));
}
export function instant(value: unknown) {
  requireValue(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value));
  day(value.slice(0, 10));
  requireValue(Number(value.slice(11, 13)) < 24 && Number(value.slice(14, 16)) < 60 && Number(value.slice(17, 19)) < 60);
  const result = Date.parse(value);
  requireValue(Number.isFinite(result));
  return result;
}
const nzFormatter = new Intl.DateTimeFormat('en-CA', {timeZone: 'Pacific/Auckland', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'});
export function nzParts(milliseconds: number) {
  const parts = Object.fromEntries(nzFormatter.formatToParts(milliseconds).map(({type, value}) => [type, value]));
  return {date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}`, second: parts.second};
}
export function nzMidnight(value: string) {
  let guess = day(value);
  for (let iteration = 0; iteration < 3; iteration++) {
    const parts = nzParts(guess);
    const represented = Date.parse(`${parts.date}T${parts.time}:${parts.second}Z`);
    guess += day(value) - represented;
  }
  const offset = Math.round((day(value) - guess) / 60000);
  requireValue(nzParts(guess).date === value && nzParts(guess).time === '00:00');
  return `${value}T00:00:00+${String(Math.floor(offset / 60)).padStart(2, '0')}:${String(offset % 60).padStart(2, '0')}`;
}
export async function readLimited(stream: AsyncIterable<Uint8Array | string>, limit = 2000000) {
  const chunks = [];
  let length = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.from(chunk);
    length += buffer.length;
    requireValue(length <= limit, 'Input exceeds limit.');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}
export async function readJson<T = unknown>(path: string, limit = 1000000) {
  const file = await open(path, 'r');
  try { return JSON.parse(await readLimited(file.createReadStream({autoClose: false}), limit)) as T; }
  finally { await file.close(); }
}
export async function savePrivate(name: string, value: unknown, directory = cacheDirectory(), signal?: AbortSignal) {
  signal?.throwIfAborted();
  await mkdir(directory, {recursive: true, mode: 0o700});
  const temporary = join(directory, `${name}.${process.pid}.tmp`);
  const file = await open(temporary, 'wx', 0o600);
  let renamed = false;
  try {
    try { await file.writeFile(JSON.stringify(value)); }
    finally { await file.close(); }
    signal?.throwIfAborted();
    await rename(temporary, join(directory, name));
    renamed = true;
    signal?.throwIfAborted();
  } catch (error) {
    if (renamed && signal?.aborted) await unlink(join(directory, name)).catch(() => {});
    throw error;
  } finally { await unlink(temporary).catch(() => {}); }
}

// util-linux flock uses the same kernel advisory lock as the installed worker.
// The child owns the descriptor; closing its stdin or parent death releases it.
export async function withLock<T>(name: string, operation: (signal: AbortSignal) => Promise<T>, directory = cacheDirectory(), onFailure?: () => Promise<void>) {
  await mkdir(directory, {recursive: true, mode: 0o700});
  const path = join(directory, name);
  const file = await open(path, 'a', 0o600); await file.chmod(0o600); await file.close();
  const script = "process.stdout.write('locked\\n');process.stdin.resume();process.stdin.on('end',()=>process.exit(0));";
  const child = spawn('flock', ['--nonblock', '--no-fork', path, process.execPath, '-e', script], {stdio: ['pipe', 'pipe', 'ignore']});
  const controller = new AbortController();
  let released = false;
  let acquired = false;
  let hasClosed = false;
  let exitCode: number | null = null;
  const closed = new Promise<void>(resolve => {
    child.once('close', code => {exitCode = code; hasClosed = true; resolve();});
    child.once('error', () => {hasClosed = true; resolve();});
  });
  child.once('exit', () => { if (!released) controller.abort(new Error('Worker lock was lost.')); });
  try {
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.stdout.once('data', data => data.toString() === 'locked\n' ? resolve() : reject(new Error('Lock failed.')));
      child.once('exit', () => reject(new Error('Worker lock unavailable.')));
    });
    acquired = true;
    const result = await operation(controller.signal);
    controller.signal.throwIfAborted();
    return result;
  } catch (error) {
    if (acquired) await onFailure?.();
    throw error;
  } finally {
    released = true;
    child.stdin.end();
    let timer: NodeJS.Timeout | undefined;
    try { await Promise.race([closed, new Promise<void>(resolve => {timer = setTimeout(resolve, 1000);})]); }
    finally { clearTimeout(timer); }
    if (!hasClosed) {
      try { if (acquired) await onFailure?.(); }
      finally {child.kill('SIGKILL'); await closed;}
      throw new Error('Worker lock required forced cleanup.');
    }
    if (exitCode !== 0) {if (acquired) await onFailure?.(); throw new Error('Worker lock holder failed.');}
  }
}

export async function boundedResponse(response: Response, limit = 2000000) {
  requireValue(response.ok, 'HTTP request failed.');
  requireValue(response.body);
  return readLimited(response.body, limit);
}

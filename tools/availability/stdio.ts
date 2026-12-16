import type {ReadStream} from 'node:tty';
import type {Readable} from 'node:stream';
import {requireValue} from './runtime.ts';

export function signals() {
  const controller = new AbortController();
  const names = ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGALRM'];
  const stop = () => controller.abort(new Error('Caller interrupted.'));
  for (const name of names) process.on(name, stop);
  return {signal: controller.signal, close() { for (const name of names) process.off(name, stop); }};
}
// Bounded streaming framing works on pipes and raw PTYs without readline's
// unbounded line buffering or terminal echo of sensitive connector responses.
type Input = Readable & Partial<Pick<ReadStream, 'isTTY' | 'isRaw' | 'setRawMode'>>;
export class JsonLines {
  input: Input;
  signal: AbortSignal;
  controller = new AbortController();
  limit: number;
  buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  queue: unknown[] = [];
  failure: unknown = null;
  wasRaw: boolean | undefined;
  wake: (() => void) | null = null;
  onData: (chunk: Buffer) => void;
  onEnd: () => void;
  onAbort: () => void;
  constructor(input: Input, signal: AbortSignal, limit = 2000000) {
    this.input = input; this.signal = AbortSignal.any([signal, this.controller.signal]); this.limit = limit;
    this.buffer = Buffer.alloc(0); this.queue = []; this.failure = null;
    this.wasRaw = input.isRaw;
    if (input.isTTY) input.setRawMode?.(true);
    this.onData = chunk => {
      try {
        const bytes = Buffer.from(chunk);
        requireValue(!input.isTTY || !bytes.includes(3), 'Caller interrupted.');
        this.buffer = Buffer.concat([this.buffer, bytes]);
        requireValue(this.buffer.length <= limit);
        let index;
        while ((index = this.buffer.indexOf(10)) >= 0) {
          this.queue.push(JSON.parse(this.buffer.subarray(0, index).toString('utf8')));
          this.buffer = this.buffer.subarray(index + 1);
          requireValue(this.queue.length <= 1, 'Unsolicited or batched replies.');
        }
        if (this.queue.length) this.wake?.();
      } catch (error) { this.fail(error); }
    };
    this.onEnd = () => this.fail(new Error('Session ended without completion.'));
    this.onAbort = () => this.fail(this.signal.reason);
    input.on('data', this.onData); input.on('end', this.onEnd); input.on('error', this.onEnd);
    this.signal.addEventListener('abort', this.onAbort, {once: true});
    if (this.signal.aborted) this.onAbort();
  }
  fail(error: unknown) { this.failure ??= error; this.controller.abort(error); this.wake?.(); }
  async next(timeout = 120000): Promise<unknown> {
    let timer: NodeJS.Timeout | undefined;
    try {
      if (!this.failure && !this.queue.length) await new Promise<void>(resolve => {
        this.wake = resolve;
        timer = setTimeout(() => this.fail(new Error('Connector response timed out.')), timeout);
      });
      if (this.failure) throw this.failure;
      requireValue(this.queue.length === 1);
      return this.queue.shift();
    } finally { clearTimeout(timer); this.wake = null; }
  }
  close() {
    this.input.off('data', this.onData); this.input.off('end', this.onEnd); this.input.off('error', this.onEnd);
    this.input.pause(); this.signal.removeEventListener('abort', this.onAbort);
    if (this.input.isTTY) this.input.setRawMode?.(Boolean(this.wasRaw));
  }
}

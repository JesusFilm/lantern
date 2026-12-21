import type { WhatsNewEntry } from '../shared/whats-new.js';
import sharp from 'sharp';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { parse } from 'yaml';

export interface Announcement extends Omit<WhatsNewEntry, 'url' | 'images'> {
  images: { filename: string; alt: string; recording?: string }[];
}

function validateMarkdown(node: import('mdast').Nodes): void {
  switch (node.type) {
    case 'text':
    case 'break':
      return;
    case 'link':
      lanternUrl(node.url);
      node.children.forEach(validateMarkdown);
      return;
    case 'paragraph':
    case 'heading':
    case 'list':
    case 'listItem':
    case 'emphasis':
    case 'strong':
      node.children.forEach(validateMarkdown);
      return;
    case 'image':
      throw new Error('Place each screenshot in its own paragraph.');
    default:
      throw new Error('Unsupported Markdown: ' + node.type);
  }
}

function parseBody(markdown: string) {
  const body: Announcement['body'] = [];
  const images: Announcement['images'] = [];
  let start = 0;
  function appendText(end: number) {
    const text = markdown.slice(start, end).replace(/^(?:[ \t]*\r?\n)+|\s+$/g, '');
    if (text) body.push({ type: 'markdown', markdown: text });
  }
  for (const node of fromMarkdown(markdown).children) {
    const image = node.type === 'paragraph' && node.children.length === 1 && node.children[0];
    if (image && image.type === 'image') {
      appendText(node.position!.start.offset!);
      body.push({ type: 'image', index: images.length });
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*\.(webp|webm)$/.test(image.url)) {
        throw new Error('Expected a local WebP screenshot filename or WebM recording: ' + image.url);
      }
      // Markdown exposes image descriptions as strings, bypassing the HTML node check.
      const alt = required(image.alt, 'screenshot alt text');
      if (/<[!?/a-z][^>]*>/i.test(alt)) throw new Error('Remove HTML from screenshot alt text.');
      images.push(image.url.endsWith('.webm')
        ? { filename: image.url.replace(/\.webm$/, '.webp'), alt, recording: image.url }
        : { filename: image.url, alt });
      start = node.position!.end.offset!;
    } else {
      validateMarkdown(node);
    }
  }
  appendText(markdown.length);
  if (!body.some(block => block.type === 'markdown')) throw new Error('Missing announcement body text.');
  return { body, images };
}

function mapping(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a YAML mapping.');
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new Error('Unexpected field ' + key);
  }
  return value as Record<string, unknown>;
}

function required(value: unknown, name: string) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Missing or invalid ' + name);
  return value.trim();
}

function lanternUrl(url: string) {
  const path = url.split(/[?#]/, 1)[0]!;
  if (!url.startsWith('/') || url.startsWith('//') || /[\s\\\x00-\x1f]/.test(url)
      || /%(?:2f|5c|2e|25)/i.test(path) || path.split('/').some(part => part === '.' || part === '..')) {
    throw new Error('Expected root-relative Lantern url.');
  }
  return url;
}

function parseEntry(source: string, id: string): Announcement {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(source);
  if (!match) throw new Error('Expected YAML frontmatter.');
  const fields = mapping(parse(match[1]!, { maxAliasCount: 0 }),
    ['id', 'title', 'date', 'type', 'summary', 'action']);
  if (id !== fields.id || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    throw new Error('Expected a unique slug id matching its folder.');
  }
  const date = required(fields.date, 'date');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))
      || new Date(date).toISOString().slice(0, 10) !== date) {
    throw new Error('Invalid calendar date.');
  }
  const type = fields.type;
  if (type !== 'feature' && type !== 'improvement' && type !== 'fix') throw new Error('Invalid announcement type.');
  const entry: Announcement = {
    id, type, date, title: required(fields.title, 'title'),
    summary: required(fields.summary, 'summary'), ...parseBody(match[2]!),
  };
  if ('action' in fields) {
    const action = mapping(fields.action, ['label', 'url']);
    entry.action = { label: required(action.label, 'action label'), url: lanternUrl(required(action.url, 'action url')) };
  }
  return entry;
}

async function verifyImage(path: string) {
  const stat = await lstat(path);
  if (!stat.isFile()) throw new Error(path + ' must be a regular file, not a symlink.');
  if (stat.size > 500 * 1024) throw new Error(path + ' exceeds 500 KiB.');
  const image = sharp(path);
  try {
    if ((await image.metadata()).format !== 'webp') throw new Error();
    await image.stats(); // Decode the pixels too, not just the header.
  } catch {
    throw new Error(path + ' is not a valid WebP screenshot.');
  }
}

export async function verifyRecording(path: string) {
  const stat = await lstat(path);
  if (!stat.isFile()) throw new Error(path + ' must be a regular file, not a symlink.');
  if (stat.size > 5 * 1024 * 1024) throw new Error(path + ' exceeds 5 MiB.');
  // Only authoring and packaging parse recordings. Production serves the checked catalogue.
  const { Input, BufferSource, WEBM, InputVideoTrack, EncodedPacketSink } = await import('mediabunny');
  const input = new Input({ formats: [WEBM], source: new BufferSource(await readFile(path)) });
  try {
    const tracks = await input.getTracks();
    const video = tracks[0];
    if (tracks.length !== 1 || !(video instanceof InputVideoTrack) || !['vp8', 'vp9'].includes(await video.getCodec() ?? '')) {
      throw new Error('Expected a single VP8 or VP9 video track.');
    }
    let frames = 0;
    for await (const packet of new EncodedPacketSink(video).packets()) {
      if (!frames && packet.type !== 'key') throw new Error('Missing key frame.');
      frames++;
    }
    const duration = await video.computeDuration();
    if (frames < 2 || !(duration > 0 && duration <= 20)) throw new Error('Invalid recording length.');
  } catch (cause) {
    throw new Error(path + ' must be a silent VP8 or VP9 WebM recording up to 20 seconds.', { cause });
  } finally {
    input.dispose();
  }
}

export async function buildCatalogue(source = 'whats-new'): Promise<Announcement[]> {
  const entries: Announcement[] = [];
  const root = await lstat(source).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!root) return entries;
  if (!root.isDirectory()) throw new Error(source + ' must be a directory, not a symlink.');
  for (const folder of await readdir(source, { withFileTypes: true })) {
    const directory = join(source, folder.name);
    if (!folder.isDirectory()) throw new Error(directory + ' must be a directory, not a symlink.');
    const file = join(directory, 'index.md');
    try {
      for (const item of await readdir(directory, { withFileTypes: true })) {
        if (!item.isFile()) throw new Error(item.name + ' must be a regular file, not a symlink.');
      }
      const entry = parseEntry(await readFile(file, 'utf8'), folder.name);
      for (const image of entry.images) {
        await verifyImage(join(directory, image.filename));
        if (image.recording) await verifyRecording(join(directory, image.recording));
      }
      entries.push(entry);
    } catch (error) {
      throw new Error(file + ': ' + (error instanceof Error ? error.message : error));
    }
  }
  return entries;
}

/** The build already validated this private application artifact. */
export async function readCatalogue(directory = 'dist/whats-new'): Promise<Announcement[]> {
  return JSON.parse(await readFile(join(directory, 'catalogue.json'), 'utf8'));
}

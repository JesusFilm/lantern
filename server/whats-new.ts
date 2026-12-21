import { constants } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { AccessError, membership } from './membership.js';
import type { WhatsNewFeed } from '../shared/whats-new.js';
import { readCatalogue, type Announcement } from './whats-new-catalogue.js';

export interface WhatsNewSource {
  entries: () => Promise<Announcement[]>;
  directory: string;
}

export async function requireWhatsNewMember(db: Pool, userId: string) {
  if (!await membership(db, userId)) throw new AccessError(403, 'Active department membership is required.');
}

export function packagedAnnouncements(directory = 'dist/whats-new'): WhatsNewSource {
  let catalogue: Announcement[] | undefined;
  return { directory, entries: async () => catalogue ??= await readCatalogue(directory) };
}

export function whatsNewFeed(entries: Announcement[], origin: string): WhatsNewFeed {
  const ordered = [...entries].sort((a, b) =>
    a.date === b.date ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.date > b.date ? -1 : 1);
  return {
    version: 1,
    product: 'Lantern',
    entries: ordered.map(({ id, type, title, summary, date, body, images, action }) => ({
      id, type, title, summary, date, body,
      url: new URL('/whats-new#' + id, origin).href,
      images: images.map(({ filename, alt, recording }) => ({
        url: new URL(imagePath(id, filename), origin).href, alt,
        ...(recording && { recordingUrl: new URL(imagePath(id, recording), origin).href }),
      })),
      ...(action && { action: { label: action.label, url: new URL(action.url, origin).href } }),
    })),
  };
}

function imagePath(id: string, filename: string) {
  return '/whats-new/images/' + id + '/' + filename;
}

export async function whatsNewMedia(source: WhatsNewSource, path: string) {
  // Only catalogue values reach the filesystem. Recheck the mutable tree in
  // case a screenshot or its directory was replaced after validation.
  for (const { id, images } of await source.entries()) {
    const filename = images.flatMap(image => [image.filename, image.recording])
      .find(name => name && imagePath(id, name) === path);
    if (!filename) continue;
    const folder = join(source.directory, id);
    const file = join(folder, filename);
    try {
      if (!(await lstat(source.directory)).isDirectory() || !(await lstat(folder)).isDirectory()
        || !(await lstat(file)).isFile()) return;
      const bytes = await readFile(file, { flag: constants.O_RDONLY | constants.O_NOFOLLOW });
      return { bytes, type: filename.endsWith('.webm') ? 'video/webm' : 'image/webp' };
    } catch (error) {
      if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) return;
      throw error;
    }
  }
}

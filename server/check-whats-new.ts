import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildCatalogue } from './whats-new-catalogue.js';

const source = 'whats-new';
const output = 'dist/whats-new';

try {
  const entries = await buildCatalogue(source);
  if (process.argv.includes('--package')) {
    await rm(output, { recursive: true, force: true });
    await mkdir(output, { recursive: true });
    for (const { id, images } of entries) {
      if (!images.length) continue;
      await mkdir(join(output, id));
      for (const { filename, recording } of images) {
        await copyFile(join(source, id, filename), join(output, id, filename));
        if (recording) await copyFile(join(source, id, recording), join(output, id, recording));
      }
    }
    await writeFile(join(output, 'catalogue.json'), JSON.stringify(entries));
  }
  console.log(`Checked ${entries.length} What’s New announcement(s).`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

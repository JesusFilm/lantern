import { readFile } from 'node:fs/promises';
import { posix, resolve } from 'node:path';
import { defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Setting fs.deny replaces Vite's defaults. Preserve those protections and
// deny both the authored and packaged announcement trees, even via /@fs/.
const privateFiles = [
  '.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**',
];

// Vite can inline URLs from JS, CSS and HTML without loading an asset as a
// module. Reject these before transformation, while leaving authenticated
// /whats-new/images/<id>/<filename> response URLs alone.
function checkAssetReferences(source: string) {
  for (const [reference] of source.matchAll(/\bwhats-new\/[\w./-]+/g)) {
    const path = posix.normalize(reference);
    if (/^whats-new\/(?:catalogue\.json|[^/]+\/[^/]+\.(?:md|webp|webm))$/i.test(path)) {
      throw new Error('Private announcement assets must be requested through the authenticated feed.');
    }
  }
}

// Asset imports can otherwise reveal a URL even when fs.deny blocks the
// file itself. These paths belong exclusively to Lantern's server routes.
export function privateAnnouncements(): Plugin {
  let trees: string[] = [];
  const isPrivate = (file: string) => trees.some(tree => file.startsWith(tree));
  return {
    name: 'private-announcements',
    enforce: 'pre',
    config(config) {
      // The guide preview runs under tools/, but shares the repository files.
      // Match only actual content directories, never a worktree's parent name.
      const roots = new Set([import.meta.dirname, resolve(config.root ?? '.')]);
      trees = [...roots].flatMap(root => ['whats-new', 'dist/whats-new'].map(folder =>
        normalizePath(resolve(root, folder)) + '/'));
      const globs = trees.map(tree => tree.replace(/[!*?{}()[\]+@|]/g, '\\$&') + '**');
      return { server: { fs: { deny: [...privateFiles, ...globs] } } };
    },
    load(id) {
      if (isPrivate(normalizePath(id))) this.error('Private announcements cannot be imported by the client.');
    },
    transform(source) {
      checkAssetReferences(source);
    },
    transformIndexHtml: { order: 'pre', handler: checkAssetReferences },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        // Express rewrites the authorized page to the client document. Vite's
        // default HTML handler would replace its private, no-store header.
        if (request.url === '/index.html' && response.getHeader('Cache-Control') === 'private, no-store') {
          readFile(resolve(server.config.root, 'index.html'), 'utf8')
            .then(html => server.transformIndexHtml('/index.html', html))
            .then(html => {
              response.setHeader('Content-Type', 'text/html; charset=utf-8');
              response.end(html);
            }).catch(next);
          return;
        }
        let path: string;
        try {
          path = decodeURIComponent((request.url ?? '').split('?')[0]!);
        } catch {
          return next();
        }
        const file = path.startsWith('/@fs/')
          ? posix.resolve('/', path.slice('/@fs/'.length))
          : posix.join(server.config.root, path);
        if (!isPrivate(file)) return next();
        response.statusCode = 404;
        response.end();
      });
    },
  };
}

export default defineConfig({
  plugins: [privateAnnouncements(), react()],
  build: { outDir: 'dist/client', emptyOutDir: true },
});

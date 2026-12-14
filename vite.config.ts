import { posix } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Setting fs.deny replaces Vite's defaults. Preserve those protections and
// deny both the authored and packaged announcement trees, even via /@fs/.
export const privateFiles = [
  '.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**',
  '**/whats-new/**',
];

// Vite can inline URLs from JS, CSS and HTML without loading an asset as a
// module. Reject these before transformation, while leaving authenticated
// /whats-new/images/<id>/<filename> response URLs alone.
function checkAssetReferences(source: string) {
  for (const [reference] of source.matchAll(/\bwhats-new\/[\w./-]+/g)) {
    const path = posix.normalize(reference);
    if (/^whats-new\/(?:catalogue\.json|[^/]+\/[^/]+\.(?:md|webp))$/i.test(path)) {
      throw new Error('Private announcement assets must be requested through the authenticated feed.');
    }
  }
}

// Asset imports can otherwise reveal a URL even when fs.deny blocks the
// file itself. These paths belong exclusively to Lantern's server routes.
export const privateAnnouncements: Plugin = {
  name: 'private-announcements',
  enforce: 'pre',
  load(id) {
    if (id.includes('/whats-new/')) this.error('Private announcements cannot be imported by the client.');
  },
  transform(source) {
    checkAssetReferences(source);
  },
  transformIndexHtml: { order: 'pre', handler: checkAssetReferences },
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      let path: string;
      try {
        path = decodeURIComponent((request.url ?? '').split('?')[0]!);
      } catch {
        return next();
      }
      if (!path.includes('/whats-new/')) return next();
      response.statusCode = 404;
      response.end();
    });
  },
};

export default defineConfig({
  server: { fs: { deny: privateFiles } },
  plugins: [privateAnnouncements, react()],
  build: { outDir: 'dist/client', emptyOutDir: true },
});

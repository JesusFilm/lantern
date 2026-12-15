// Throwaway, loopback-only design session with a disposable Postgres fixture.
import { createServer } from 'vite';
import { coachingFixture } from '../../server/coach-test-support.js';
import { buildCatalogue } from '../../server/whats-new-catalogue.js';

const fixture = await coachingFixture(undefined, undefined, {
  localAccess: true, defaultFeatures: false,
  whatsNew: { directory: 'whats-new', entries: () => buildCatalogue() },
});
const vite = await createServer({
  mode: "prototype",
  server: { middlewareMode: { server: fixture.server }, hmr: { server: fixture.server } },
});
fixture.app.use(vite.middlewares);
console.log(fixture.origin + '/whats-new?variant=D');
async function stop() {
  await vite.close();
  await fixture.close();
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

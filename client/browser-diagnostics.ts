import { ApiError } from './workspace/api.js';

/** Report only the occurrence. Error text, stacks and URLs stay in the browser. */
export function observeBrowserErrors(view: () => string) {
  let start = Date.now(), sent = 0;
  function report() {
    if (Date.now() - start >= 60_000) { start = Date.now(); sent = 0; }
    if (sent >= 10) return;
    sent++;
    void fetch('/api/diagnostics/browser-error', {
      method: 'POST', headers:{'X-Lantern-View': view()}, credentials: 'same-origin', redirect: 'error',
    }).catch(() => {});
  }
  const originPrefix = location.origin + '/';
  const onError = (e: ErrorEvent) => {
    if (e.filename?.startsWith(originPrefix) && !(e.error instanceof ApiError) && e.error?.name !== 'AbortError') report();
  };
  const onRejection = (e: PromiseRejectionEvent) => {
    if (!(e.reason instanceof Error) || e.reason instanceof ApiError || e.reason.name === 'AbortError') return;
    const frame = e.reason.stack?.split('\n').find(line => /^\s*at\s|@https?:/.test(line));
    const url = frame?.match(/https?:\/\/[^\s)]+/)?.[0];
    if (url?.startsWith(originPrefix)) report();
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}

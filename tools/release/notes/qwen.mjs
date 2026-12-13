import { loadEvalEnvironment } from '../../coach-eval/env.ts';
import { createCoachProvider } from '../../../server/coach-provider.ts';

export function qwen() {
  const { gatewayUrl, qwenKey } = loadEvalEnvironment();
  if (!qwenKey || new URL(gatewayUrl).protocol !== 'https:') throw Error('Check coach-eval Qwen settings.');
  const primary = { url: gatewayUrl, key: qwenKey, model: 'coding' };
  const provider = createCoachProvider({ primary, fallback: primary, timeoutMs: 60000, cooldownMs: 60000 }, () => {});
  return async (system, context) => {
    try {
      return await provider.primaryOnly(system, context);
    } catch {
      // The caller retries once. Never include raw provider errors in diagnostics.
      return null;
    }
  };
}

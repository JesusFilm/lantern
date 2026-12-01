import { readFileSync } from 'node:fs';
import { draftingPrompt } from '../../server/changelog-drafting.js';
import { createCoachProvider } from '../../server/coach-provider.js';
import { checkGroups } from './check.js';

const env = process.env;
if (!env.AI_GATEWAY_CHAT_BASE_URL || !env.AI_GATEWAY_CHAT_API_KEY) throw new Error('Configure the Qwen gateway.');
const primary = { url: env.AI_GATEWAY_CHAT_BASE_URL.replace(/\/$/, ''), key: env.AI_GATEWAY_CHAT_API_KEY, model: env.AI_GATEWAY_CHAT_MODEL || 'coding' };
const model = createCoachProvider({ primary, fallback: primary, timeoutMs: 60000, cooldownMs: 60000 }, () => {});
const cases = [
  { file: 'example.json', expected: [
    { links: [274, 282, 286].map(n => `https://github.com/JesusFilm/lantern/pull/${n}`), changeType: 'Feature' },
    { links: ['https://github.com/JesusFilm/video/pull/1'], changeType: 'Fix' },
  ] },
  { file: 'search.json', expected: [
    { links: [10, 12].map(n => `https://github.com/example/library/pull/${n}`), changeType: 'Improvement' },
    { links: ['https://github.com/example/library/pull/11'], changeType: 'Fix' },
  ] },
  { file: 'reassessment.json', expected: [
    { links: ['https://github.com/example/library/pull/21'], changeType: 'Feature', groupIndex: 0 },
  ] },
];
for (const { file, expected } of cases) {
  const context = readFileSync(new URL(file, import.meta.url), 'utf8');
  const result = await model.primaryOnly(draftingPrompt, context);
  console.log(file, JSON.stringify(result, null, 2));
  checkGroups(result, expected);
}

import { readFileSync } from 'node:fs';
import { draftingPrompt } from '../../server/changelog-drafting.js';
import { createCoachProvider } from '../../server/coach-provider.js';

const env = process.env;
if (!env.AI_GATEWAY_CHAT_BASE_URL || !env.AI_GATEWAY_CHAT_API_KEY) throw new Error('Configure the Qwen gateway.');
const primary = { url: env.AI_GATEWAY_CHAT_BASE_URL.replace(/\/$/, ''), key: env.AI_GATEWAY_CHAT_API_KEY, model: env.AI_GATEWAY_CHAT_MODEL || 'coding' };
const model = createCoachProvider({ primary, fallback: primary, timeoutMs: 60000, cooldownMs: 60000 }, () => {});
const context = readFileSync(new URL('./example.json', import.meta.url), 'utf8');
const result = await model.primaryOnly(draftingPrompt, context);
console.log(JSON.stringify(result, null, 2));
const entries = (result as {entries?: {links: string[]; changeType: string}[]}).entries || [];
const grouped = entries.find(e => [274, 282, 286].every(n => e.links.includes(`https://github.com/JesusFilm/lantern/pull/${n}`)));
if (!grouped || grouped.links.length !== 3 || !entries.some(e => e.links.includes('https://github.com/JesusFilm/video/pull/1'))) {
  throw new Error('Expected the three changelog PRs together and the unrelated video fix separately.');
}

if (grouped.changeType !== 'Feature' || entries.find(e => e.links.includes('https://github.com/JesusFilm/video/pull/1'))?.changeType !== 'Fix') {
  throw new Error('Expected the new changelog capabilities to be a Feature and the video correction to be a Fix.');
}

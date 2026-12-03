import { loadEvalEnvironment } from "../coach-eval/env.js";

if (process.env.LANTERN_ENV !== "local" || process.env.LOCAL_ACCESS !== "1" ||
  !["/lantern_weekly_history_320","/lantern_planning_trial_320"].includes(new URL(process.env.DATABASE_URL!).pathname)) throw Error("Load the prototype runtime settings.");
process.env.LANTERN_FEATURES = [process.env.LANTERN_FEATURES, "objective-ideas=on"].filter(Boolean).join(",");
const model = loadEvalEnvironment();
if (!model.qwenKey || !model.openRouterKey) throw Error("Configure both local coach evaluation providers.");
process.env.AI_GATEWAY_CHAT_BASE_URL = model.gatewayUrl;
process.env.AI_GATEWAY_CHAT_API_KEY = model.qwenKey;
process.env.OPENROUTER_API_KEY = model.openRouterKey;
await import("../../server/index.js");

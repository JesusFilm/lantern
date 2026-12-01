# Changelog drafting examples

Run the optional live check against the configured primary Qwen provider with the shipped prompt.

```sh
node --env-file=/path/to/gateway.env --import tsx tools/changelog-eval/run.ts
```

The runner makes three hosted calls. The environment file needs `AI_GATEWAY_CHAT_BASE_URL` and `AI_GATEWAY_CHAT_API_KEY`. Set `AI_GATEWAY_CHAT_MODEL` to override the default model. The calls may incur cost.

| Fixture | Expected groups |
| --- | --- |
| Public Lantern PRs #274, #282 and #286, plus a synthetic video fix | One Feature for sharing weekly work and one Fix for video captions |
| Synthetic video library PRs | One Improvement for faster title search and one Fix for restoring downloads |
| A caption search fix followed by support for exact phrases | Reassessment attaches the new PR to group 0 and changes its type to Feature |

Every PR must appear exactly once in its expected group. Group order and link order may vary. Review the printed wording for plain language, supported benefits and any claims about automatic publishing or deployment. The fixtures contain no weekly goals or private repository content.

# Changelog drafting example

This optional live check sends public PR descriptions from Lantern #274, #282 and #286, plus a synthetic unrelated video fix, to the configured primary Qwen provider using the shipped prompt. It checks whether the three changelog PRs appear together and the video fix stays separate, and their types are Feature and Fix respectively. It prints the output for a person to review for plain language, accurate benefits and no claims of automatic publishing or deployment. A pass does not prove wording quality or behavior for other inputs; model output varies.

```sh
node --env-file=/path/to/gateway.env --import tsx tools/changelog-eval/run.ts
```

The environment file needs `AI_GATEWAY_CHAT_BASE_URL` and `AI_GATEWAY_CHAT_API_KEY`; `AI_GATEWAY_CHAT_MODEL` is optional. This calls the hosted model and may incur cost. The fixture contains no weekly goals or private repository content.

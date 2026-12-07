# SubQ Decision Extension for OpenClaw

Decision-only OpenClaw sidecar for SubQ Snap 1.3 (`subq-snap-1.3`) through the SubQ Decisions API. Once loaded it appears in the Control UI Decision picker as:

```text
subq-decisions/subq-snap-1.3
```

## Install

From a checkout of this repository:

```sh
openclaw plugins install ./subq-decision-extension
```

The plugin is a sidecar: it loads next to the bundled `subq` plugin and reuses that provider's API key. Select `subq-decisions/subq-snap-1.3` in the Control UI Decision picker, or set it as a decision-model override.

## What it does

- Registers only a V2 Decision provider (`api.registerDecisionProvider`, `contractVersion: 2`).
- Sends Boolean (`noul`), Choice, and Score questions to `POST https://api.subq.ai/v1/systemone`.
- Does not register chat inference or image generation, and does not replace the bundled `subq` plugin.

## Provider identity

Like the Microsoft Foundry sidecar, this plugin uses its own decimal provider ID. OpenClaw requires the plugin that owns a provider ID to own its Decision executor, so it cannot attach to the bundled `subq` provider. Both can load at the same time.

## Auth

No second key profile and no copied key. `prepareRuntimeAuthV2` calls the host `api.runtime.modelAuth.getRuntimeAuthForModel` helper for the existing `subq` provider route, then uses the returned API key and base URL in memory. The currently configured `subq` provider (`https://api.subq.ai/v1`) already serves Savant chat, so the same credential covers Snap decisions.

## Limits

- 1-256 questions per request; 384K-token context window.
- Choice: 2-2,500 options. Score: 2-10 levels.
- Text and JSON state. Images are supported by the vendor but not exposed here.
- Output tokens are always zero; you pay only for input tokens ($0.04 / 1M).

## Local development

The package is pinned to the installed OpenClaw API cohort (`2026.11.10`) because plugin APIs are experimental. With the host package available to Node in this checkout:

```sh
npm test
node --check index.js
node --check decision-provider.js
node --check decision-provider.runtime.js
```

Tests are offline. The host `openclaw` package must be resolvable from `node_modules` (it is a peer dependency). See [PLAN.md](./PLAN.md) for the design notes.

## License

[MIT](./LICENSE)

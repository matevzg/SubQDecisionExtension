# Plan: SubQ Decisions sidecar for OpenClaw

Status: source implemented; offline tests pass and one live SubQ Snap 1.3 decision succeeded.

## Goal

Give OpenClaw a second, independent Decision provider for the Control UI Decision picker, so decision work can keep running independently of other Decision providers. Model: SubQ Snap 1.3 (`subq-snap-1.3`) through the SubQ Decisions API (`POST https://api.subq.ai/v1/systemone`, Bearer auth).

## Design (mirrors `microsoft-foundry-decision-extension`)

- Decimal plugin/provider ID `subq-decisions`, owned only by this sidecar. It never reuses `subq` (the bundled SubQ chat/decision plugin ID), so both can load side by side. Selector: `subq-decisions/subq-snap-1.3`.
- Typed-only model row: `inference.chat: false`, `inference.decision` declares Boolean, Choice, Score; text input only; confidence `provider-specific`; limits `maxQuestions: 256`, `maxRequestTokens: 393216`; billing `tokens` at $0.04/1M input, $0 output (SubQ's published rates).
- `DecisionProviderV2` (`contractVersion: 2`) registered through `api.registerDecisionProvider`, with a `provider` definition supplied inline.
- Auth bridge: no duplicated key. `prepareRuntimeAuthV2` asks the host `api.runtime.modelAuth.getRuntimeAuthForModel` for the existing `subq` provider credential (the host resolves by provider, so the chat model id `subq-savant-1.4` only selects that provider's profile), then uses the returned key and base URL in memory.
- Transport: `openclaw/plugin-sdk/decisions-http-runtime` `evaluateDecisionHttp`, so OpenClaw's guarded fetch, proxy/TLS policy, deadline, admission checks, Retry-After mapping and credential-reflection checks apply.
- Codec: host System One helpers `encodeSystemOneQuestions` (Boolean becomes `noul`) and `decodeSystemOneResponse` (strict: requires usage and bounded Choice/Score confidence), then `validateDecisionResultV2` with the declared capabilities.
- Eligibility: exact model id, provider id, `reasoning` absent or `auto`, text or JSON state, at most 256 questions, Choice 2-2,500 options, Score 2-10 levels, HTTPS `api.subq.ai` base URL only.
- Base URL precedence: prepared model base URL, then `models.providers.subq.baseUrl`, then `models.providers.subq-decisions.baseUrl`, then `https://api.subq.ai/v1`; only a valid SubQ HTTPS origin is accepted.

## Steps

1. Read the vendor contract (Decisions API, question types, limits, errors) and the host V2 Decision SDK docs and types. Done.
2. Copy the reference extension's structure: `package.json`, `openclaw.plugin.json`, `index.js`, `decision-provider.js` (lazy import), `decision-provider.runtime.js`, `test/`, `.gitignore`. Done.
3. Implement codec, eligibility, auth bridge and HTTP route. Done.
4. Offline tests (`node --test`): manifest shape, decision-only registration, auth reuse, URL validation, typed encode/decode, decoder rejection, limits. Six tests pass. Done.
5. Live smoke test with the existing `subq` key: Boolean 0.998, Choice, fractional Score, usage 157 input tokens, HTTP 200. Done.
6. Load into the Gateway (not yet done, requires config change):
   - Add `/home/one/openclaw/workspace/subq-decision-extension` to `plugins.load.paths`.
   - Add `subq-decisions` to `plugins.allow` and enable it in `plugins.entries`.
   - Reload (`plugins.reloadAndResume`) and check Gateway health for `subq-decisions`.
   - Confirm `models.list` exposes `subq-decisions/subq-snap-1.3` under `decisionModels` while `microsoft-foundry-decisions/gpt-6-luna` stays listed.
7. Select it (`agents.defaults.decisionModel` or an agent override) only when the operator wants it, e.g. `subq-decisions/subq-snap-1.3`. Leave the existing Luna selection intact until then.
8. Run one production `decision_evaluate` through the loaded plugin and verify provenance identifies `subq-decisions`.

## Open questions for the operator

- Whether to make SubQ the default Decision model now or keep it as a second picker option.
- Whether the 256-question / 384K-token vendor limits should stay advertised as-is (they are the documented values).
- Image evidence: the vendor supports up to 16 images on Snap 1.3, but the bundled SubQ V1 adapter is text-only and this V2 sidecar also declares text only. Adding image input would need a state-to-image mapping decision.

## Verification so far

- `npm test`: 6/6 pass.
- `node --check` on all source files.
- Live `POST /v1/systemone` with `subq-snap-1.3`: HTTP 200, typed answers decoded and admitted by `validateDecisionResultV2`.

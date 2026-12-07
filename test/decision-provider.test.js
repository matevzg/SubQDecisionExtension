import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import plugin from "../index.js";
import {
  buildSubqDecisionPayload,
  decodeSubqDecisionResponse,
  DEFAULT_BASE_URL,
  isSubqBaseUrl,
  MAX_CHOICE_OPTIONS,
  MAX_QUESTIONS,
  MODEL_IDS,
  PROVIDER_ID,
  resolveSubqBaseUrl,
} from "../decision-provider.runtime.js";
import { ModelInferenceCapabilitiesSchema, validateDecisionBatchV2 } from "openclaw/plugin-sdk/decisions";

const projectRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(fs.readFileSync(path.join(projectRoot, "openclaw.plugin.json"), "utf8"));

const batch = {
  state: { type: "text", text: "A synthetic routing and scoring fixture." },
  questions: {
    predicate: {
      type: "boolean",
      instructions: "Is this a synthetic fixture?",
      criteria: { true: "It is synthetic.", false: "It is not synthetic." },
    },
    route: {
      type: "choice",
      instructions: "Choose the best handling team.",
      criteria: { support: "Technical help.", billing: "Payments." },
    },
    urgency: {
      type: "score",
      instructions: "Rate the urgency.",
      criteria: ["Routine", "Important", "Urgent"],
    },
  },
};

function makeResponse(overrides = {}) {
  return {
    model: "subq-snap-1.3",
    answers: {
      predicate: { type: "noul", noul: 0.98 },
      route: {
        type: "choice",
        choice: "support",
        probabilities: { support: 0.9, billing: 0.1 },
        confidence: 0.87,
      },
      urgency: {
        type: "score",
        score: 1.1,
        legend: { "0": "Routine", "1": "Important", "2": "Urgent" },
        probabilities: { "0": 0.1, "1": 0.7, "2": 0.2 },
        confidence: 0.55,
      },
      ...overrides,
    },
    usage: { input_tokens: 123, output_tokens: 0 },
  };
}

test("manifest exposes a single typed-only SubQ Snap decision model", () => {
  assert.equal(PROVIDER_ID, "subq-decisions");
  assert.deepEqual(MODEL_IDS, ["subq-snap-1.3"]);
  assert.equal(manifest.id, PROVIDER_ID);
  assert.deepEqual(manifest.providers, [PROVIDER_ID]);
  assert.deepEqual(manifest.contracts.decisionProviders, [PROVIDER_ID]);
  assert.equal(manifest.contracts.imageGenerationProviders, undefined);
  assert.equal(manifest.providerAuthChoices, undefined);
  assert.deepEqual(Object.keys(manifest.modelCatalog.providers), [PROVIDER_ID]);
  assert.equal(manifest.modelCatalog.providers[PROVIDER_ID].baseUrl, undefined);

  const models = manifest.modelCatalog.providers[PROVIDER_ID].models;
  assert.deepEqual(models.map((model) => model.id), MODEL_IDS);
  for (const model of models) {
    assert.equal(model.inference.chat, false);
    const inference = ModelInferenceCapabilitiesSchema.parse(model.inference);
    assert.equal(inference.decision.protocol, PROVIDER_ID);
    assert.deepEqual(Object.keys(inference.decision.questions).sort(), ["boolean", "choice", "score"]);
    assert.equal(inference.decision.input.includes("image"), false);
    assert.equal(inference.decision.limits.maxQuestions, MAX_QUESTIONS);
    assert.equal(inference.decision.questions.choice.maxOptions, MAX_CHOICE_OPTIONS);
  }
});

test("sidecar registers only Decision and reuses the SubQ provider auth through the host API", async () => {
  const registrations = [];
  const authLookups = [];
  const fakeKey = "test-subq-key";
  plugin.register({
    runtime: {
      modelAuth: {
        async getRuntimeAuthForModel(params) {
          authLookups.push(params.model);
          return {
            apiKey: fakeKey,
            mode: "api-key",
            profileId: "subq:default",
            source: "unit-test profile",
            baseUrl: DEFAULT_BASE_URL,
            request: { auth: { mode: "header", headerName: "Authorization", prefix: "Bearer ", value: fakeKey } },
          };
        },
      },
    },
    registerDecisionProvider(provider) { registrations.push(provider); },
    registerProvider() { assert.fail("sidecar must not register a chat provider"); },
    registerImageGenerationProvider() { assert.fail("sidecar must not register image generation"); },
  });

  assert.equal(registrations.length, 1);
  const provider = registrations[0];
  assert.equal(provider.id, PROVIDER_ID);
  assert.equal(provider.provider.label, "SubQ Decisions");
  assert.deepEqual(provider.provider.auth, []);
  assert.equal(provider.contractVersion, 2);

  const config = {
    models: {
      providers: {
        subq: { baseUrl: DEFAULT_BASE_URL, api: "openai-responses", apiKey: fakeKey },
      },
    },
  };
  const synthetic = provider.provider.resolveSyntheticAuth({ config, provider: PROVIDER_ID });
  assert.ok(synthetic?.apiKey);
  assert.equal(synthetic.mode, "api-key");
  assert.equal(provider.provider.resolveSyntheticAuth({ config: {}, provider: PROVIDER_ID }), undefined);

  const prepared = await provider.provider.prepareRuntimeAuthV2({
    config,
    capability: "decision",
    workspaceDir: "/workspace/test-agent",
    model: { provider: PROVIDER_ID, id: "subq-snap-1.3" },
    apiKey: synthetic.apiKey,
    authMode: synthetic.mode,
  });
  assert.equal(prepared.apiKey, fakeKey);
  assert.equal(prepared.baseUrl, DEFAULT_BASE_URL);
  assert.equal(authLookups.at(-1).provider, "subq");
  assert.equal(authLookups.at(-1).baseUrl, DEFAULT_BASE_URL);
});

test("base URL validation accepts only the SubQ HTTPS origin", () => {
  assert.equal(isSubqBaseUrl(DEFAULT_BASE_URL), true);
  assert.equal(isSubqBaseUrl("https://api.subq.ai/v1/"), true);
  assert.equal(isSubqBaseUrl("https://api.subq.ai"), true);
  assert.equal(isSubqBaseUrl("https://console.subq.ai/v1"), false);
  assert.equal(isSubqBaseUrl("http://api.subq.ai/v1"), false);
  assert.equal(isSubqBaseUrl(`${DEFAULT_BASE_URL}?x=1`), false);
  assert.equal(isSubqBaseUrl("https://api.subq.ai.evil.example/v1"), false);
  assert.equal(resolveSubqBaseUrl(undefined, undefined), DEFAULT_BASE_URL);
  assert.equal(resolveSubqBaseUrl("https://evil.example/v1", undefined), DEFAULT_BASE_URL);
  assert.equal(resolveSubqBaseUrl(undefined, { models: { providers: { subq: { baseUrl: DEFAULT_BASE_URL } } } }), DEFAULT_BASE_URL);
});

test("typed batch encodes and decodes the SubQ Snap model", () => {
  assert.equal(validateDecisionBatchV2(batch), true);
  const request = buildSubqDecisionPayload(batch);
  assert.equal(request.model, "subq-snap-1.3");
  assert.equal(request.state, batch.state.text);
  assert.equal(request.questions.predicate.type, "noul");
  assert.deepEqual(Object.keys(request.questions.route.criteria), ["support", "billing"]);
  assert.deepEqual(request.questions.urgency.criteria, ["Routine", "Important", "Urgent"]);

  const result = decodeSubqDecisionResponse(batch, makeResponse());
  assert.ok(result);
  assert.equal(result.model, "subq-snap-1.3");
  assert.equal(result.answers.predicate.probabilityTrue, 0.98);
  assert.equal(result.answers.route.choice, "support");
  assert.deepEqual(result.answers.urgency.probabilities, [0.1, 0.7, 0.2]);
  assert.deepEqual(result.usage, { inputTokens: 123, outputTokens: 0 });
});

test("decoder rejects wrong models, missing answers, and invalid probabilities or confidence", () => {
  assert.equal(decodeSubqDecisionResponse(batch, makeResponse(), "subq-snap-1.2"), undefined);
  assert.equal(decodeSubqDecisionResponse(batch, { ...makeResponse(), model: "subq-snap-1.2" }), undefined);
  const missing = makeResponse();
  delete missing.answers.route;
  assert.equal(decodeSubqDecisionResponse(batch, missing), undefined);
  assert.equal(decodeSubqDecisionResponse(batch, makeResponse({
    route: { type: "choice", choice: "support", probabilities: { support: 0.9, billing: 0.1 }, confidence: 1.5 },
  })), undefined);
  assert.equal(decodeSubqDecisionResponse(batch, makeResponse({
    route: { type: "choice", choice: "support", probabilities: { support: 0, billing: 0 } },
  })), undefined);
  assert.equal(decodeSubqDecisionResponse(batch, makeResponse({
    route: { type: "choice", choice: "support", probabilities: { support: -0.1, billing: 1.1 } },
  })), undefined);
});

test("payload builder enforces model, question, and option limits", () => {
  assert.equal(buildSubqDecisionPayload(batch, "subq-unknown"), undefined);
  assert.equal(buildSubqDecisionPayload({ ...batch, state: { type: "image", dataUri: "data:image/png;base64,AA==" } }), undefined);
  const tooMany = {
    state: { type: "text", text: "x" },
    questions: Object.fromEntries(Array.from({ length: MAX_QUESTIONS + 1 }, (_, index) => [
      `q${index}`,
      { type: "boolean", instructions: "x", criteria: { true: "y", false: "n" } },
    ])),
  };
  assert.equal(buildSubqDecisionPayload(tooMany), undefined);
  const oneOption = {
    state: { type: "text", text: "x" },
    questions: { route: { type: "choice", criteria: { only: "One option." } } },
  };
  assert.equal(buildSubqDecisionPayload(oneOption), undefined);
  const manyOptions = Object.fromEntries(Array.from({ length: MAX_CHOICE_OPTIONS }, (_, index) => [`o${index}`, `Option ${index}.`]));
  const maxChoice = { state: { type: "text", text: "x" }, questions: { route: { type: "choice", criteria: manyOptions } } };
  assert.ok(buildSubqDecisionPayload(maxChoice));
  const tooManyOptions = { ...maxChoice, questions: { route: { type: "choice", criteria: { ...manyOptions, overflow: "One too many." } } } };
  assert.equal(buildSubqDecisionPayload(tooManyOptions), undefined);
  assert.equal(buildSubqDecisionPayload({ state: { type: "text", text: "x" }, questions: {} }), undefined);
});

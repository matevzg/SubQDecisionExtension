import {
  decodeSystemOneResponse,
  encodeSystemOneQuestions,
  validateDecisionBatchV2,
  validateDecisionResultV2,
} from "openclaw/plugin-sdk/decisions";

export const PROVIDER_ID = "subq-decisions";
export const MODEL_IDS = Object.freeze(["subq-snap-1.3"]);
export const DEFAULT_MODEL_ID = MODEL_IDS[0];
export const MAX_QUESTIONS = 256;
export const MAX_REQUEST_TOKENS = 393_216;
export const MAX_CHOICE_OPTIONS = 2_500;
export const DEFAULT_BASE_URL = "https://api.subq.ai/v1";
export const ENDPOINT_PATH = "systemone";

export const DECISION_CAPABILITIES = Object.freeze({
  protocol: PROVIDER_ID,
  input: ["text"],
  reasoning: { modes: ["auto"] },
  questions: {
    boolean: { probabilities: "boolean", abstention: false },
    choice: { probabilities: "categorical", abstention: false, minOptions: 2, maxOptions: MAX_CHOICE_OPTIONS },
    score: { probabilities: "categorical", abstention: false, minOptions: 2, maxOptions: 10 },
  },
  confidence: "provider-specific",
  limits: { maxQuestions: MAX_QUESTIONS, maxRequestTokens: MAX_REQUEST_TOKENS },
});

const unavailable = (reason) => ({ status: "unavailable", reason });

function debugDecision(stage, batch, context, details = {}) {
  if (process.env.OPENCLAW_SUBQ_DECISIONS_DEBUG !== "1") return;
  const questionTypes = batch?.questions && typeof batch.questions === "object"
    ? Object.values(batch.questions).map((question) => question?.type ?? "unknown")
    : [];
  console.info("[subq-decisions]", JSON.stringify({
    stage,
    provider: context?.model?.provider ?? null,
    model: context?.model?.id ?? null,
    api: context?.model?.api ?? null,
    baseUrlAllowed: isSubqBaseUrl(context?.model?.baseUrl),
    reasoning: context?.reasoning ?? null,
    authMode: context?.auth?.mode ?? null,
    stateType: batch?.state?.type ?? typeof batch?.state,
    questionTypes,
    ...details,
  }));
}

export function isSubqBaseUrl(value) {
  if (typeof value !== "string" || value.trim() === "") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && url.hostname.toLowerCase().replace(/\.$/u, "") === "api.subq.ai"
      && !url.username
      && !url.password
      && !url.search
      && !url.hash;
  } catch {
    return false;
  }
}

function isValidBatch(batch) {
  try {
    return validateDecisionBatchV2(batch);
  } catch {
    return false;
  }
}

export function decodeSubqDecisionResponse(batch, payload, expectedModelId = DEFAULT_MODEL_ID) {
  if (!MODEL_IDS.includes(expectedModelId)) return undefined;
  const decoded = decodeSystemOneResponse(batch, payload, { confidence: "optional" });
  if (!decoded || decoded.model !== expectedModelId) return undefined;
  return validateDecisionResultV2(batch, decoded, DECISION_CAPABILITIES) ? decoded : undefined;
}

export function buildSubqDecisionPayload(batch, modelId = DEFAULT_MODEL_ID) {
  if (!MODEL_IDS.includes(modelId)) return undefined;
  if (!isValidBatch(batch)) return undefined;
  if (Object.keys(batch.questions).length > MAX_QUESTIONS) return undefined;
  if (batch.state.type !== "text" && batch.state.type !== "json") return undefined;
  for (const question of Object.values(batch.questions)) {
    if (question.type === "choice") {
      const options = Object.keys(question.criteria).length;
      if (options < 2 || options > MAX_CHOICE_OPTIONS) return undefined;
    }
    if (question.type === "score") {
      const levels = question.criteria.length;
      if (levels < 2 || levels > 10) return undefined;
    }
  }
  const state = batch.state.type === "text" ? batch.state.text : batch.state.value;
  return { model: modelId, state, questions: encodeSystemOneQuestions(batch) };
}

export function resolveSubqBaseUrl(modelBaseUrl, config) {
  const candidates = [
    modelBaseUrl,
    config?.models?.providers?.subq?.baseUrl,
    config?.models?.providers?.["subq-decisions"]?.baseUrl,
    DEFAULT_BASE_URL,
  ];
  return candidates.find((candidate) => isSubqBaseUrl(candidate));
}

export async function evaluateSubqDecision(batch, context) {
  context.signal.throwIfAborted();
  const batchValid = isValidBatch(batch);
  if (!batchValid) {
    debugDecision("reject-batch", batch, context, { batchValid });
    return unavailable("unsupported-input");
  }
  const model = context.model;
  if (model.provider !== PROVIDER_ID || !MODEL_IDS.includes(model.id) || context.reasoning !== undefined && context.reasoning !== "auto") {
    debugDecision("reject-model", batch, context);
    return unavailable("unsupported-input");
  }
  if (context.auth?.mode !== "api-key" || typeof context.auth.apiKey !== "string" || context.auth.apiKey.length === 0) {
    debugDecision("reject-auth", batch, context);
    return unavailable("credentials-unavailable");
  }
  const requestBody = buildSubqDecisionPayload(batch, model.id);
  const baseUrl = resolveSubqBaseUrl(model.baseUrl, context.config);
  if (!requestBody || !baseUrl) {
    debugDecision("reject-payload", batch, context, { hasBaseUrl: Boolean(baseUrl) });
    return unavailable("unsupported-input");
  }
  debugDecision("dispatch", batch, context);

  const { evaluateDecisionHttp } = await import("openclaw/plugin-sdk/decisions-http-runtime");
  context.signal.throwIfAborted();
  return evaluateDecisionHttp(context, {
    provider: PROVIDER_ID,
    baseUrl,
    endpointPath: ENDPOINT_PATH,
    body: JSON.stringify(requestBody),
    decode: (payload) => {
      const result = decodeSubqDecisionResponse(batch, payload, model.id);
      return result ? { status: "ok", result } : unavailable("invalid-response");
    },
  });
}

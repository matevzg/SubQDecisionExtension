import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { subqDecisionProvider } from "./decision-provider.js";

const PROVIDER_ID = "subq-decisions";
const DEFAULT_BASE_URL = "https://api.subq.ai/v1";
const SAVANT_MODEL_ID = "subq-savant-1.4";
const AUTH_BRIDGE_MARKER = "subq-decisions-auth-bridge";

function resolveSubqProvider(config) {
  const provider = config?.models?.providers?.subq;
  if (!provider) return undefined;
  if (provider.apiKey === undefined && !provider.models?.length) return undefined;
  return provider;
}

function createDecisionProviderDefinition(api) {
  const getRuntimeAuthForModel = api.runtime?.modelAuth?.getRuntimeAuthForModel;
  if (typeof getRuntimeAuthForModel !== "function") {
    throw new Error("SubQ Decisions requires OpenClaw runtime model-auth support.");
  }

  return {
    label: "SubQ Decisions",
    docsPath: "/plugins/subq",
    auth: [],
    resolveSyntheticAuth({ config }) {
      if (!resolveSubqProvider(config)) return undefined;
      return {
        apiKey: AUTH_BRIDGE_MARKER,
        source: "existing SubQ provider auth",
        mode: "api-key",
      };
    },
    async prepareRuntimeAuthV2(context) {
      context.signal?.throwIfAborted();
      const provider = resolveSubqProvider(context.config);
      if (!provider) return undefined;
      const baseUrl = provider.baseUrl ?? DEFAULT_BASE_URL;

      // Reuse the existing `subq` provider credential. `getRuntimeAuthForModel`
      // resolves by provider, so the chat model id only selects that provider's
      // profile; the returned key is then used for the Decisions endpoint.
      const auth = await getRuntimeAuthForModel({
        model: {
          id: SAVANT_MODEL_ID,
          name: "SubQ Savant",
          provider: "subq",
          api: provider.api ?? "openai-responses",
          baseUrl,
          ...(provider.headers ? { headers: provider.headers } : {}),
        },
        cfg: context.config,
        ...(context.workspaceDir ? { workspaceDir: context.workspaceDir } : {}),
      });
      context.signal?.throwIfAborted();
      if (auth?.mode !== "api-key" || typeof auth.apiKey !== "string" || auth.apiKey.length === 0) {
        return undefined;
      }

      return {
        apiKey: auth.apiKey,
        baseUrl: auth.baseUrl ?? baseUrl,
        ...(auth.request ? { request: auth.request } : {}),
      };
    },
  };
}

export default definePluginEntry({
  id: PROVIDER_ID,
  name: "SubQ Decisions",
  description: "OpenClaw Decision provider for SubQ Snap 1.3 using the existing SubQ API-key profile.",
  register(api) {
    api.registerDecisionProvider({
      ...subqDecisionProvider,
      provider: createDecisionProviderDefinition(api),
    });
  },
});

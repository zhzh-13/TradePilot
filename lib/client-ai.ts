"use client";

const configKey = "tradepilot.user_llm_config";
const configEvent = "tradepilot:user-ai-config";
export type UserAiConfig = {
  baseUrl: string;
  model: string;
  apiKey: string;
  visionModel?: string;
  visionBaseUrl?: string;
  visionApiKey?: string;
};
export const emptyUserAiConfig: UserAiConfig = {
  baseUrl: "", model: "", apiKey: "", visionModel: "", visionBaseUrl: "", visionApiKey: "",
};
export const ZHIPU_VISION_PRESET = {
  visionModel: "glm-4v-flash",
  visionBaseUrl: "https://open.bigmodel.cn/api/paas/v4",
} as const;

export function visionOrigin(url?: string) {
  const trimmed = url?.trim();
  if (!trimmed) return "";
  try {
    return new URL(trimmed).origin.toLowerCase();
  } catch {
    return "";
  }
}

export function effectiveVisionOrigin(config: Pick<UserAiConfig, "baseUrl" | "visionBaseUrl">) {
  return visionOrigin(config.visionBaseUrl) || visionOrigin(config.baseUrl);
}

export function updateTextBaseUrlConfig(
  config: UserAiConfig,
  baseUrl: string,
  boundOrigin = visionOrigin(config.baseUrl),
) {
  const nextOrigin = visionOrigin(baseUrl);
  const clearedKey = Boolean(config.apiKey.trim() && boundOrigin && nextOrigin && nextOrigin !== boundOrigin);
  return {
    config: { ...config, baseUrl, apiKey: clearedKey ? "" : config.apiKey },
    boundOrigin: nextOrigin || boundOrigin,
    clearedKey,
  };
}

export function updateVisionBaseUrlConfig(
  config: UserAiConfig,
  nextVisionBaseUrl: string,
  boundOrigin = config.visionApiKey?.trim() ? effectiveVisionOrigin(config) : "",
) {
  const nextOrigin = visionOrigin(nextVisionBaseUrl);
  const targetOrigin = nextOrigin || (!nextVisionBaseUrl.trim() ? visionOrigin(config.baseUrl) : "");
  const clearedKey = Boolean(config.visionApiKey?.trim()) && Boolean(boundOrigin) && Boolean(targetOrigin) && targetOrigin !== boundOrigin;
  return {
    config: {
      ...config,
      visionBaseUrl: nextVisionBaseUrl,
      ...(clearedKey && { visionApiKey: "" }),
    },
    boundOrigin: nextOrigin ? nextOrigin : (!nextVisionBaseUrl.trim() ? "" : boundOrigin),
    clearedKey,
  };
}

export function applyZhipuVisionPresetConfig(
  config: UserAiConfig,
  boundOrigin = config.visionApiKey?.trim() ? effectiveVisionOrigin(config) : "",
) {
  const updated = updateVisionBaseUrlConfig(config, ZHIPU_VISION_PRESET.visionBaseUrl, boundOrigin);
  return {
    ...updated,
    config: {
      ...updated.config,
      visionModel: ZHIPU_VISION_PRESET.visionModel,
    },
  };
}

export function getUserAiConfig(): UserAiConfig {
  if (typeof window === "undefined") return emptyUserAiConfig;
  try {
    const value = JSON.parse(localStorage.getItem(configKey) || "null");
    if (typeof value?.baseUrl === "string" && typeof value?.model === "string" && typeof value?.apiKey === "string") {
      return {
        ...value,
        visionModel: typeof value.visionModel === "string" ? value.visionModel : "",
        visionBaseUrl: typeof value.visionBaseUrl === "string" ? value.visionBaseUrl : "",
        visionApiKey: typeof value.visionApiKey === "string" ? value.visionApiKey : "",
      };
    }
  } catch {}
  return emptyUserAiConfig;
}

export function saveUserAiConfig(config: UserAiConfig | null) {
  if (config) localStorage.setItem(configKey, JSON.stringify(config));
  else localStorage.removeItem(configKey);
  window.dispatchEvent(new Event(configEvent));
}

export function getUserAiHeaders(config = getUserAiConfig()): Record<string, string> {
  const key = config.apiKey.trim();
  const visionModel = config.visionModel?.trim();
  const visionBaseUrl = config.visionBaseUrl?.trim();
  const visionApiKey = config.visionApiKey?.trim();
  if (!key && !(visionModel && visionBaseUrl && visionApiKey)) return {};
  return {
    ...(key && { "X-User-LLM-Key": key }),
    ...(key && config.baseUrl.trim() && { "X-User-LLM-Base-URL": config.baseUrl.trim() }),
    ...(key && config.model.trim() && { "X-User-LLM-Model": config.model.trim() }),
    ...(visionModel && { "X-User-LLM-Vision-Model": visionModel }),
    ...(visionBaseUrl && { "X-User-LLM-Vision-Base-URL": visionBaseUrl }),
    ...(visionApiKey && { "X-User-LLM-Vision-Key": visionApiKey }),
  };
}

export function subscribeUserAiConfig(listener: () => void) {
  const syncStorage = (event: StorageEvent) => {
    if (event.key === configKey || event.key === null) listener();
  };
  window.addEventListener(configEvent, listener);
  window.addEventListener("storage", syncStorage);
  return () => {
    window.removeEventListener(configEvent, listener);
    window.removeEventListener("storage", syncStorage);
  };
}

/** Operator-controlled local inference; never accepts an endpoint from a request. */
export function readLocalAIConfig(env: Record<string, string | undefined> = process.env) {
  const enabled = env.LOCAL_AI_ENABLED === "1";
  const only = env.LOCAL_AI_ONLY === "1";
  const model = env.LOCAL_AI_MODEL?.trim() || "qwen3.5:4b";
  const visionModel = env.LOCAL_AI_VISION_MODEL?.trim() || undefined;
  let baseUrl = "";

  try {
    const url = new URL(env.LOCAL_AI_BASE_URL || "http://127.0.0.1:11434/v1");
    if (
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) &&
      url.protocol === "http:" &&
      !url.username && !url.password && !url.search && !url.hash
    ) {
      baseUrl = url.toString().replace(/\/+$/, "");
    }
  } catch {
    // Invalid local configuration fails closed rather than sending data elsewhere.
  }

  const isLocalModel = (value: string) => !/(?:-cloud|:cloud)(?:$|:)/i.test(value);
  return {
    enabled,
    only,
    model,
    visionModel,
    baseUrl,
    configured: enabled && Boolean(baseUrl) && isLocalModel(model) &&
      (!visionModel || isLocalModel(visionModel)),
  };
}

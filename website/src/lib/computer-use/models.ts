import "server-only";
import { modelConfiguration } from "./policy";

export async function callComputerModel(role: "reasoning" | "grounding", body: Record<string, unknown>, signal?: AbortSignal) {
  const config = modelConfiguration(role);
  // Upstream labels all encoded images PNG. Electron uses bounded JPEG frames
  // to fit eight images through the server's request limit. Correct the MIME
  // label from the bytes without modifying the pinned upstream implementation.
  const messages = Array.isArray(body.messages) ? body.messages.map(message => ({ ...message,
    content: Array.isArray(message.content) ? message.content.map((part: { type: string; image_url?: { url: string } }) => {
      if (part.type !== "image_url" || !part.image_url) return part;
      const url = part.image_url.url;
      const data = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
      if (data[0] === 0xff && data[1] === 0xd8) return { ...part, image_url: { ...part.image_url, url: url.replace(/^data:image\/[^;]+/, "data:image/jpeg") } };
      return part;
    }) : message.content,
  })) : body.messages;
  const response = await fetch(config.url, {
    method: "POST", signal: AbortSignal.any([AbortSignal.timeout(90_000), ...(signal ? [signal] : [])]),
    headers: { Authorization: `Bearer ${config.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, messages, model: config.model, stream: false, max_tokens: Math.min(Number(body.max_tokens) || config.maxTokens, config.maxTokens) }),
  });
  if (!response.ok) throw new Error(`${role === "grounding" ? "OpenRouter grounding" : "NVIDIA vision"} returned HTTP ${response.status}. Check model access, credentials and credits.`);
  const result = await response.json();
  const content = result?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim() || content.length > 80_000) throw new Error(`${role} model returned no usable content.`);
  return { id: String(result.id || "rearvy-computer-use"), object: "chat.completion", created: Math.floor(Date.now() / 1000), model: `rearvy-agent-s-${role}`, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }], usage: result.usage };
}

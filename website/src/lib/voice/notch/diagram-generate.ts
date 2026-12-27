import {
  DIAGRAM_SYSTEM_PROMPT,
  buildDiagramUserText,
  diagramSearchQuery,
  parseDiagramSpec,
  type DiagramSpec,
} from "./diagram";
import type { ChatTurn, GenerateText } from "./screen-pipeline";

export type DiagramSearch = (query: string) => Promise<Array<{ title: string; snippet: string }>>;

const SEARCH_MS = 8_000;
const MODEL_MS = 45_000;

/**
 * Server side: a short web search for facts (when the request names a subject), then one text-model call that
 * must answer with the diagram as JSON. A second attempt is made once if the first reply is not usable.
 */
export async function generateDiagramSpec({
  generate,
  search,
  request,
  history = [],
  userId,
  onFail,
}: {
  generate: GenerateText;
  search: DiagramSearch;
  request: string;
  history?: readonly ChatTurn[];
  userId: string;
  /** Why an attempt produced no diagram, for the server log. */
  onFail?: (reason: string) => void;
}): Promise<DiagramSpec | null> {
  // "Explain it with a diagram" names no subject: search for what was being talked about.
  const lastUser = [...history].reverse().find((turn) => turn.role === "user")?.text ?? "";
  const query = diagramSearchQuery(request) || diagramSearchQuery(lastUser);
  let sources: Array<{ title: string; snippet: string }> = [];
  if (query) {
    try {
      sources = await Promise.race([
        search(query),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("search timed out")), SEARCH_MS)),
      ]);
    } catch {
      sources = [];
    }
  }

  const userText = buildDiagramUserText(request, sources, history);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const reply = await generate({
        task: "chat_assistant",
        system: attempt === 0 ? DIAGRAM_SYSTEM_PROMPT : `${DIAGRAM_SYSTEM_PROMPT}\nYour last reply was not valid JSON. Reply with the JSON object only.`,
        messages: [{ role: "user", content: [{ type: "text", text: userText }] }],
        temperature: 0.3,
        maxOutputTokens: 2_400,
        disableProviderReasoning: true,
        timeoutMs: MODEL_MS,
        userId,
      });
      const spec = parseDiagramSpec(typeof reply.text === "string" ? reply.text : "");
      if (spec) return spec;
      onFail?.(`attempt ${attempt + 1}: unusable reply (${String(reply.text ?? "").length} chars): ${String(reply.text ?? "").slice(-160)}`);
    } catch (error) {
      onFail?.(`attempt ${attempt + 1}: ${error instanceof Error ? error.message.slice(0, 160) : "failed"}`);
    }
  }
  return null;
}

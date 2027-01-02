import { createUIMessageStream, createUIMessageStreamResponse, type UIMessage } from "ai";

export type Provider = "chatgpt" | "claude";
export type ProviderRequest = (payload: {
  uid: string;
  provider: Provider;
  action: "login" | "status" | "chat" | "disconnect" | "cancel";
  key?: string;
  messages?: {role: "user" | "assistant"; content: string}[];
}) => Promise<boolean | string | undefined>;

export function desktopProvider(model: string) {
  return model === "desktop:claude" ? "claude" : model === "desktop:chatgpt" ? "chatgpt" : null;
}

export function textTurns(history: UIMessage[]) {
  if (history.at(-1)?.role !== "user" || history.at(-1)?.parts.some(p => p.type !== "text"))
    throw new Error("Connected models support text messages only.");
  const turns = history.slice(-40).flatMap(({ role, parts }) => {
    if (role !== "assistant" && role !== "user") return [];
    const content = parts.flatMap(p => p.type === "text" ? [p.text] : []).join("\n");
    return content.trim() ? [{ role, content }] : [];
  });
  return turns.slice(turns.findIndex(t => t.role === "user"));
}

export const providerFetch: typeof fetch = async (input, init) => {
  if (typeof input !== "string" || !input.startsWith("rearvy-provider:")) {
    const response = await fetch(input, init);
    const id = response.headers.get("X-Rearvy-Background");
    const signal = init?.signal;
    if (!id || !signal || !response.body || !/^[a-f0-9-]{36}$/.test(id)) return response;
    // Only an explicit SDK Stop sends a cancel request. Closing a tab or
    // losing the network leaves the server-owned answer running.
    const cancel = () => {
      void fetch(input, {
        method:"POST", headers:init?.headers, credentials:init?.credentials,
        body:JSON.stringify({cancelAnswer:id}),keepalive:true,
      }).catch(()=>{});
    };
    if (signal.aborted) cancel();
    else signal.addEventListener("abort",cancel,{once:true});
    const reader=response.body.getReader();
    const cleanup=()=>signal.removeEventListener("abort",cancel);
    const body=new ReadableStream<Uint8Array>({
      async pull(controller){
        try {
          const part=await reader.read();
          if(part.done){cleanup();controller.close();}
          else controller.enqueue(part.value);
        } catch(error){cleanup();controller.error(error);}
      },
      cancel(reason){cleanup();return reader.cancel(reason);},
    });
    return new Response(body,{status:response.status,headers:response.headers});
  }
  const provider = input.slice("rearvy-provider:".length);
  const bridge = window.electron?.chatProvider;
  if (!bridge || (provider !== "claude" && provider !== "chatgpt") || typeof init?.body !== "string")
    throw new Error("Open Rearvy desktop to use this model.");
  const { auth } = await import("@/lib/firebase/client");
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error("Sign in to Rearvy first.");
  const messages = textTurns(JSON.parse(init.body).messages);
  const cancel = () => void bridge({ uid, provider, action: "cancel" }).catch(() => {});
  init.signal?.throwIfAborted();
  init.signal?.addEventListener("abort", cancel, { once: true });
  try {
    const text = await bridge({ uid, provider, action: "chat", messages });
    init.signal?.throwIfAborted();
    if (typeof text !== "string" || !text) throw new Error("Empty provider reply.");
    return createUIMessageStreamResponse({ stream: createUIMessageStream({
      execute({ writer }) {
        writer.write({ type: "start" });
        writer.write({ type: "text-start", id: "reply" });
        writer.write({ type: "text-delta", id: "reply", delta: text });
        writer.write({ type: "text-end", id: "reply" });
        writer.write({ type: "finish" });
      },
    }) });
  } finally {
    init.signal?.removeEventListener("abort", cancel);
  }
};

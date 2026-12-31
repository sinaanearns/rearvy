"use client";
import { useState, useEffect } from "react";
import { PdfControls } from "./chat-reply-pdf";
import { toast } from "sonner";
import { chatApi } from "@/lib/chat/chat-api";
import { getIdToken } from "@/lib/firebase/auth";
import { useAuth } from "@/components/auth-provider";
import type { Grid } from "@/lib/manpower/domain";

async function post(input: FormData | object, signal?: AbortSignal) {
  const token = await getIdToken();
  if (!token) throw new Error("Sign in to use staffing records.");
  const headers = new Headers({ Authorization: "Bearer " + token });
  if (process.env.NEXT_PUBLIC_DESKTOP_BUILD === "true")
    headers.set("X-Rearvy-Desktop", "1");
  if (!(input instanceof FormData))
    headers.set("Content-Type", "application/json");
  const res = await fetch(chatApi("/api/manpower"), {
    method: "POST",
    cache: "no-store",
    signal,
    headers,
    body: input instanceof FormData ? input : JSON.stringify(input),
  });
  if (!res.ok)
    throw new Error(
      (await res.json().catch(() => null))?.error ||
        "Staffing unavailable. Check the connection.",
    );
  return res;
}
export async function staffingRequest(
  prompt: string,
  files: File[],
  previous: string | undefined,
  signal: AbortSignal,
  progress: (s: string) => void,
  waitIfPaused: () => Promise<void>,
) {
  const ids: string[] = [],
    failures: number[] = [];
  let lastError = "";
  const id = crypto.randomUUID();
  for (const [i, file] of files.entries()) {
    await waitIfPaused();
    if (signal.aborted) {
      if (ids.length)
        void post({
          action: "cancel",
          id: crypto.randomUUID(),
          files: ids,
        }).catch(() => {});
      throw new DOMException("Cancelled", "AbortError");
    }
    progress("Processing staffing file " + (i + 1) + " of " + files.length);
    const data = new FormData();
    data.set("prompt", prompt);
    data.set("file", file);
    data.set("batch", id);
    try {
      ids.push((await (await post(data, signal)).json()).file);
    } catch (e) {
      if (signal.aborted) {
        if (ids.length)
          void post({
            action: "cancel",
            id: crypto.randomUUID(),
            files: ids,
          }).catch(() => {});
        throw e;
      }
      lastError = e instanceof Error ? e.message : "Unable to read file";
      failures.push(i + 1);
    }
  }
  if (files.length && !ids.length) throw new Error(lastError);
  progress("Preparing workspace reply…");
  await post(
    { action: "run", id, prompt, files: ids, failures, previous },
    signal,
  );
  // A successful write can precede a route change or a failed chat stream.
  // Retain a way to open its protected receipt directly from the review.
  const review = /^\/(?:manpower|staffing)\s+confirm\s+([\w-]+)$/i.exec(
    prompt.trim(),
  );
  if (review)
    window.dispatchEvent(
      new CustomEvent("rearvy:staffing-confirmed", {
        detail: { review: review[1], receipt: id },
      }),
    );
  return "Manpower request #" + id;
}
type Report = {
  text: string;
  grid: Grid[];
  formats: string[];
  files: string[];
  confirm: boolean;
  receiptId?: string;
  connectionOrigin?: string;
  connectMode?: "broker" | "checkapps";
  pdf?: string;
};
// OAuth state stays in the signed-in web session. Only a non-sensitive
// prompt is handed to the browser when the chat runs in a packaged app.
function ConnectionActions({
  origin,
  mode,
  refresh,
}: {
  origin: string;
  mode?: Report["connectMode"];
  refresh: () => void;
}) {
  const labels = {
    "google-drive": "Google Sheets",
    excel: "Excel for Business",
    gmail: "Gmail",
    "google-calendar": "Google Calendar",
    alpaca: "Alpaca paper",
  };
  const providers: (keyof typeof labels)[] =
    mode === "broker"
      ? ["alpaca"]
      : mode === "checkapps"
        ? ["google-drive", "excel", "gmail", "google-calendar"]
        : ["google-drive", "excel"];
  async function connect(provider: keyof typeof labels) {
    const popup = window.open("about:blank", "_blank");
    if (!popup) return toast.error("Allow a pop-up to sign in.");
    popup.opener = null;
    try {
      const token = await getIdToken();
      if (!token) throw new Error("Sign in again.");
      const response = await fetch(
        "/api/integrations/" + provider + "/connect?staffing=1",
        {
          headers: { Authorization: "Bearer " + token },
          cache: "no-store",
          redirect: "error",
        },
      );
      if (!response.ok) throw new Error("Connection unavailable.");
      const url = new URL((await response.json()).url);
      if (
        url.origin !==
        (provider === "alpaca"
          ? "https://app.alpaca.markets"
          : provider === "excel"
            ? "https://login.microsoftonline.com"
            : "https://accounts.google.com")
      )
        throw new Error("Unexpected sign-in origin.");
      popup.location.replace(url.href);
    } catch {
      popup.close();
      toast.error("Could not start sign-in. Check the integration settings.");
    }
  }
  const local =
    window.location.origin === origin &&
    process.env.NEXT_PUBLIC_REARVY_EDGE_CHAT !== "1" &&
    process.env.NEXT_PUBLIC_DESKTOP_BUILD !== "true";
  return (
    <>
      {local ? (
        <>
          {providers.map((provider) => (
            <button
              key={provider}
              className="underline"
              onClick={() => connect(provider)}
            >
              Connect {labels[provider]}
            </button>
          ))}
        </>
      ) : (
        /^https:\/\/[a-z0-9.-]+$/i.test(origin) && (
          <a
            className="underline"
            href={
              origin +
              "/chat/new?prompt=" +
              encodeURIComponent(mode ? "/" + mode : "/manpower connections")
            }
            target="_blank"
            rel="noopener noreferrer"
          >
            Open signed-in web chat to connect accounts
          </a>
        )
      )}
      <button className="underline" onClick={refresh}>
        Refresh connections
      </button>
    </>
  );
}
export function StaffingReply({ id: reviewId }: { id: string }) {
  const [opened, setOpened] = useState<{ review: string; receipt: string }>();
  const id = opened?.review === reviewId ? opened.receipt : reviewId;
  const { user } = useAuth();
  const [data, setData] = useState<Report>();
  const [error, setError] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setData(undefined);
      if (!user || document.hidden) return;
      try {
        const result = await (
          await post({ action: "result", id }, controller.signal)
        ).json();
        if (!controller.signal.aborted && !document.hidden) {
          setData(result);
          setError("");
        }
      } catch (e) {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : "Result unavailable");
      }
    }
    function confirmed(event: Event) {
      const detail = (event as CustomEvent<{ review: string; receipt: string }>)
        .detail;
      if (detail?.review === id)
        setData(
          (report) =>
            report && { ...report, confirm: false, receiptId: detail.receipt },
        );
    }
    void load();
    window.addEventListener("rearvy:staffing-confirmed", confirmed);
    document.addEventListener("visibilitychange", load);
    return () => {
      controller.abort();
      window.removeEventListener("rearvy:staffing-confirmed", confirmed);
      document.removeEventListener("visibilitychange", load);
    };
  }, [id, user]);
  async function save(format: string, file?: string) {
    try {
      const res = await post(
        file
          ? { action: "original", id: file }
          : { action: "download", format, id },
      );
      const url = URL.createObjectURL(await res.blob());
      const name = res.headers.get("content-disposition")?.split("UTF-8''")[1];
      const a = document.createElement("a");
      a.href = url;
      a.download = name ? decodeURIComponent(name) : "Staffing." + format;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Download unavailable");
    }
  }
  if (!data) return <span>{error || "Checking workspace access…"}</span>;
  const keys = [...new Set(data.grid.flatMap((r) => Object.keys(r)))];
  const send = (text: string) =>
    window.dispatchEvent(
      new CustomEvent("rearvy:send-chat-prompt", { detail: { text } }),
    );
  return (
    <div className="space-y-2">
      <div className="whitespace-pre-wrap break-words">
        {data.text.replace(
          /\nReply \/manpower confirm .+ to apply this change\.$/,
          "",
        )}
      </div>
      {data.pdf && (
        <PdfControls
          text={data.pdf}
          authorize={async () => {
            try {
              const latest: Report = await (
                await post({ action: "result", id })
              ).json();
              if (latest.pdf === data.pdf && latest.formats.includes("pdf"))
                return true;
            } catch {
              /* Clear the private preview on revoked or unavailable access. */
            }
            setData(undefined);
            setError("Reopen the result to check PDF access.");
            return false;
          }}
        />
      )}
      {!!data.grid.length && (
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr>
                {keys.map((k) => (
                  <th className="p-2 text-left" key={k}>
                    {k}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.grid.slice(page * 12, page * 12 + 12).map((r, i) => (
                <tr className="border-t" key={i}>
                  {keys.map((k) => (
                    <td key={k} className="p-2 align-top">
                      {String(r[k] ?? "")}
                    </td>
                  ))}
                  {data.files[page * 12 + i] && (
                    <td>
                      <button
                        className="underline"
                        onClick={() => save("bin", data.files[page * 12 + i])}
                      >
                        Download
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap gap-3 text-sm">
        {page > 0 && (
          <button onClick={() => setPage(page - 1)}>Previous</button>
        )}
        {(page + 1) * 12 < data.grid.length && (
          <button onClick={() => setPage(page + 1)}>Next rows</button>
        )}
        {data.formats
          .filter((f) => f !== "pdf")
          .map((f) => (
            <button key={f} className="underline" onClick={() => save(f)}>
              Download {f.toUpperCase()}
            </button>
          ))}
        {data.connectionOrigin && (
          <ConnectionActions
            origin={data.connectionOrigin}
            mode={data.connectMode}
            refresh={() =>
              send(
                data.connectMode
                  ? "/" + data.connectMode
                  : "/manpower connections",
              )
            }
          />
        )}
        {data.receiptId && (
          <button
            className="underline"
            onClick={() => {
              if (data.receiptId) {
                setPage(0);
                setOpened({ review: reviewId, receipt: data.receiptId });
              }
            }}
          >
            View saved result
          </button>
        )}
        {data.confirm && (
          <button
            className="underline"
            onClick={() => send("/manpower confirm " + id)}
          >
            Confirm changes
          </button>
        )}
      </div>
    </div>
  );
}

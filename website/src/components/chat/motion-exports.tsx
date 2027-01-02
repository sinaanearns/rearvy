"use client";
import { useEffect, useState, useRef } from "react";
import { Button } from "@/components/ui/button";
import type { RenderState } from "@/lib/motion/export-plan";
import { MotionStudio, type MotionJob } from "./motion-studio";

async function api(uid: string, query = "", init: RequestInit = {}) {
  const { getIdToken, getCurrentUser } = await import("@/lib/firebase/auth");
  const token = await getIdToken();
  if (!token || getCurrentUser()?.uid !== uid)
    throw Error("Sign in again to open your exports.");
  const response = await fetch("/api/motion/exports" + query, {
    ...init,
    cache: "no-store",
    headers: { Authorization: "Bearer " + token },
  });
  if (!response.ok)
    throw Error(
      (await response.json().catch(() => null))?.error ||
        "Video exports unavailable.",
    );
  return response;
}
type Listing = { available: boolean; jobs: RenderState[] };
const active = (j: RenderState) =>
  j.state === "rendering" || j.state === "queued";
function ExportRow({
  job,
  uid,
  refresh,
}: {
  job: RenderState;
  uid: string;
  refresh: () => void;
}) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      controller.current?.abort();
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  async function action(open: boolean) {
    const cancel = active(job);
    if (
      !open &&
      !cancel &&
      job.state === "ready" &&
      !window.confirm("Delete this saved MP4 from Rearvy?")
    )
      return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError("");
    try {
      const response = await api(
        uid,
        "?id=" + job.id + (cancel ? "&cancel=1" : ""),
        { method: open ? "GET" : "DELETE", signal: abort.signal },
      );
      if (open) {
        const blob = await response.blob();
        if (!abort.signal.aborted) setUrl(URL.createObjectURL(blob));
      } else refresh();
    } catch (e) {
      if (!abort.signal.aborted)
        setError(e instanceof Error ? e.message : "Could not open export.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-2 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="break-words">
          {job.title} · {new Date(job.created).toLocaleString()} · {job.state}
          {active(job) ? " " + job.progress + "%" : ""}
        </span>
        {job.state === "ready" &&
          (url ? (
            <a
              className="underline"
              href={url}
              download={"Rearvy-" + job.id.slice(0, 8) + ".mp4"}
            >
              Download MP4
            </a>
          ) : (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => action(true)}
            >
              Open MP4
            </Button>
          ))}
        <Button variant="ghost" disabled={busy} onClick={() => action(false)}>
          {active(job) ? "Cancel" : "Remove"}
        </Button>
      </div>
      {url && <video className="max-h-96 w-full" controls src={url} />}
      {(job.error || error) && <p role="alert">{error || job.error}</p>}
    </div>
  );
}

export function MotionExports({
  uid,
  job,
  close,
}: {
  uid?: string;
  job: MotionJob | null;
  close: () => void;
}) {
  const [listing, setListing] = useState<Listing>();
  const [offline, setOffline] = useState(false);
  const [version, setVersion] = useState(0);
  const [expanded, expand] = useState(false);
  const refresh = () => setVersion((v) => v + 1);
  useEffect(() => {
    if (!uid) return;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const { signal } = controller;
    async function load(account: string) {
      try {
        const result: Listing = await (
          await api(account, "", { signal })
        ).json();
        if (signal.aborted) return;
        setListing(result);
        setOffline(false);
        if (result.jobs.some(active))
          timer = setTimeout(() => load(account), 2000);
      } catch {
        if (!signal.aborted) {
          setOffline(true);
          timer = setTimeout(() => load(account), 30000);
        }
      }
    }
    void load(uid);
    window.addEventListener("focus", refresh);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [uid, version]);
  const jobs = listing?.jobs ?? [];
  const running = jobs.find(active);
  async function submit(body: FormData) {
    const queued: RenderState = await (
      await api(uid!, "", { method: "POST", body })
    ).json();
    setListing({
      available: true,
      jobs: [queued, ...jobs.filter((j) => j.id !== queued.id)],
    });
    expand(true);
    refresh();
  }
  return (
    <>
      {job && (
        <MotionStudio
          key={job.id}
          job={job}
          close={close}
          checking={!!uid && !listing && !offline}
          submit={uid && listing?.available ? submit : undefined}
        />
      )}
      {uid && jobs.length > 0 && (
        <section className="mx-auto grid w-full max-w-xl gap-2 rounded-lg border bg-card p-4 text-sm">
          <button
            className="text-left"
            aria-expanded={expanded}
            onClick={() => expand(!expanded)}
          >
            <strong>Video exports ({jobs.length})</strong> ·{" "}
            {running
              ? "Rendering in background " + running.progress + "%"
              : expanded
                ? "Hide"
                : "Show"}{" "}
            {expanded ? "▴" : "▾"}
          </button>
          {offline && <p role="status">Reconnecting to video exports…</p>}
          {expanded && (
            <>
              <p>
                {running
                  ? "You can close Rearvy. Keep this computer awake. "
                  : ""}
                Exports are available here for 7 days.
              </p>
              {jobs.map((j) => (
                <ExportRow key={j.id} job={j} uid={uid} refresh={refresh} />
              ))}
            </>
          )}
        </section>
      )}
    </>
  );
}

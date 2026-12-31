"use client";
import { useEffect, useRef, useState } from "react";
import { brief, type Style } from "@/lib/motion/brief";
import { themes, type Theme } from "@/lib/motion/art";
import { register } from "@/lib/motion/register";
import { sceneSchema, type Artwork } from "@/lib/motion/scene";
import { mixNarration } from "@/lib/motion/mix";
import { Button } from "@/components/ui/button";

export type MotionJob = {
  id: string;
  session: string;
  text: string;
  files: File[];
};
export function MotionStudio({
  job,
  close,
}: {
  job: MotionJob;
  close: () => void;
}) {
  const initial = brief(job.text);
  const [settings, set] = useState({
    ...initial,
    title: initial.edit && !/["“]/.test(job.text) ? "" : initial.title,
  });
  const [source, setSource] = useState(
    initial.edit
      ? job.files.find((f) => f.type.startsWith("video/"))
      : undefined,
  );
  const [reference, setReference] = useState<File | undefined>(
    job.files.find((f) => f !== source && /^(image|video)\//.test(f.type)),
  );
  const [soundtrack, setSoundtrack] = useState<File | undefined>(
    job.files.find((f) => f.type.startsWith("audio/")),
  );
  const [custom, chooseCustom] = useState(true);
  const [direction, setDirection] = useState(job.text);
  const [art, setArt] = useState<Artwork>();
  const [speech, setSpeech] = useState("");
  const [speak, setSpeak] = useState(
    !/no (?:voice|narration)/i.test(job.text) && !soundtrack,
  );
  const [bed, setBed] = useState(
    !/no (?:music|backing)/i.test(job.text) && !soundtrack,
  );
  const [chosen, setTheme] = useState<Theme>();
  const theme =
    chosen ??
    (/growth|chart|analytics/i.test(job.text)
      ? "Growth"
      : /focus|timer/i.test(job.text)
        ? "Focus"
        : /growth|chart|analytics/i.test(reference?.name || "")
          ? "Growth"
          : /focus|timer/i.test(reference?.name || "")
            ? "Focus"
            : "Timeline");
  const bespoke = custom && !settings.edit;
  const design = bespoke ? art : undefined;
  const [style, setStyle] = useState<Style>();
  const [error, fail] = useState("");
  const [busy, progress] = useState<number | null>(null);
  const [video, show] = useState("");
  const controller = useRef<AbortController | null>(null);
  const player = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!video) return;
    const element = player.current;
    return () => {
      if (element?.getAttribute("src") === video) {
        element.pause();
        element.removeAttribute("src");
        element.load();
      }
      URL.revokeObjectURL(video);
    };
  }, [video]);
  useEffect(() => {
    let live = true;
    setStyle(undefined);
    fail("");
    import("@/lib/motion/render")
      .then(async (mod) =>
        reference ? mod.analyze(reference) : mod.defaultStyle,
      )
      .then((result) => {
        if (live) setStyle(result);
      })
      .catch(() => {
        if (live)
          fail("Could not read this reference. Choose another image or video.");
      });
    return () => {
      live = false;
    };
  }, [reference]);
  useEffect(() => {
    show("");
    if (!canvas.current || !style) return;
    const dest = canvas.current;
    dest.width = 0;
    fail("");
    if ((settings.edit && !source) || (bespoke && !design)) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      import("@/lib/motion/render")
        .then((mod) =>
          mod.preview(
            dest,
            settings,
            style,
            design ?? theme,
            source,
            abort.signal,
          ),
        )
        .catch((e) => {
          if (!abort.signal.aborted)
            fail(e instanceof Error ? e.message : "Preview failed.");
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [settings, theme, source, style, reference, soundtrack, bespoke, design]);
  useEffect(() => {
    show("");
  }, [speech, speak, bed]);
  async function request(payload: object, signal: AbortSignal) {
    const { getIdToken } = await import("@/lib/firebase/auth");
    const token = await getIdToken();
    if (!token) throw Error("Sign in to design or narrate a video.");
    const response = await fetch("/api/motion", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal,
    });
    if (!response.ok)
      throw Error(
        (await response.json().catch(() => null))?.error ||
          "Video service unavailable.",
      );
    return response;
  }
  async function generate() {
    const abort = new AbortController();
    controller.current = abort;
    progress(-1);
    fail("");
    try {
      const { referenceFrames } = await import("@/lib/motion/render");
      const { frames, image, samples, frameCount } = await referenceFrames(
        reference,
        abort.signal,
      );
      const res = await request(
        {
          prompt: direction,
          ratio: settings.ratio || style!.ratio,
          duration: settings.duration || 30,
          frames,
          frameCount,
        },
        abort.signal,
      );
      const scene = sceneSchema.parse(await res.json());
      if (!abort.signal.aborted) {
        setArt({
          scene: register(scene, image, settings.ratio || style!.ratio),
          image,
          samples,
        });
        setSpeech(scene.narration);
      }
    } catch (e) {
      if (!abort.signal.aborted)
        fail(e instanceof Error ? e.message : "Design failed.");
    } finally {
      if (controller.current === abort) progress(null);
    }
  }
  async function exportVideo() {
    const abort = new AbortController();
    controller.current = abort;
    progress(0);
    fail("");
    show("");
    try {
      const { render } = await import("@/lib/motion/render");
      let mix: AudioBuffer | undefined;
      if (bespoke && !settings.mute && (bed || speak)) {
        if (speak && !speech.trim())
          throw Error("Enter a script or switch off voiceover.");
        const voice = speak
          ? await (
              await request({ action: "voice", text: speech }, abort.signal)
            ).blob()
          : undefined;
        const music = bed
          ? await fetch("/motion/rearvy-vocals.mp3", { signal: abort.signal })
          : undefined;
        if (music && !music.ok) throw Error("Backing vocals unavailable.");
        mix = await mixNarration(
          settings.duration || 30,
          voice,
          await music?.blob(),
          soundtrack,
        );
      }
      const blob = await render(
        settings,
        style!,
        design ?? theme,
        source,
        abort.signal,
        progress,
        soundtrack,
        mix,
      );
      if (!abort.signal.aborted) show(URL.createObjectURL(blob));
    } catch (e) {
      if (!abort.signal.aborted)
        fail(
          e instanceof Error ? e.message : "Render failed. Try a shorter clip.",
        );
    } finally {
      if (controller.current === abort) progress(null);
    }
  }
  return (
    <section className="mx-auto grid w-full max-w-xl gap-3 rounded-lg border bg-card p-4 text-sm">
      <div className="flex items-center justify-between">
        <strong>Rearvy · Video studio</strong>
        <Button variant="ghost" onClick={close}>
          Close
        </Button>
      </div>
      <p className="break-words">{job.text}</p>
      {settings.edit && !source && (
        <p>
          Add footage for a three-frame preview. Try a square cut with a short
          title, or choose Motion graphic to see a sample Reel.
        </p>
      )}
      <fieldset disabled={busy !== null} className="grid gap-3">
        <label>
          Project{" "}
          <select
            className="bg-background p-1"
            value={settings.edit ? "edit" : "graphic"}
            onChange={(e) =>
              set({
                ...settings,
                edit: e.target.value === "edit",
                title:
                  e.target.value === "edit"
                    ? ""
                    : settings.title || initial.title,
              })
            }
          >
            <option value="edit">Edit footage</option>
            <option value="graphic">Motion graphic</option>
          </select>
        </label>
        {settings.edit && (
          <label>
            Source video · {source?.name || "Choose footage to trim or reframe"}
            <input
              className="block w-full"
              type="file"
              accept="video/*"
              onChange={(e) => setSource(e.target.files?.[0])}
            />
          </label>
        )}
        {!settings.edit && (
          <label>
            Voiceover or soundtrack · {soundtrack?.name || "optional"}
            <input
              className="block w-full"
              type="file"
              accept="audio/*"
              onChange={(e) => {
                setSoundtrack(e.target.files?.[0]);
                set({ ...settings, mute: false });
              }}
            />
          </label>
        )}
        <label>
          Style reference · {reference?.name || "Optional image or video"}
          <input
            className="block w-full"
            type="file"
            accept="image/*,video/*"
            onChange={(e) => {
              setReference(e.target.files?.[0]);
              setArt(undefined);
              chooseCustom(true);
            }}
          />
        </label>
        {reference && (
          <button
            type="button"
            className="text-left underline"
            onClick={() => {
              setReference(undefined);
              setArt(undefined);
            }}
          >
            Clear reference
          </button>
        )}
        {!settings.edit && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant={custom ? "default" : "outline"}
              onClick={() => chooseCustom(true)}
            >
              Custom
            </Button>
            {themes.map((name) => (
              <Button
                key={name}
                variant={!custom && theme === name ? "default" : "outline"}
                onClick={() => {
                  chooseCustom(false);
                  setTheme(name);
                }}
              >
                {name}
              </Button>
            ))}
          </div>
        )}
        {bespoke && (
          <>
            <label>
              Creative direction
              <textarea
                className="w-full rounded border bg-background p-2"
                rows={3}
                value={direction}
                maxLength={2400}
                onChange={(e) => {
                  setDirection(e.target.value);
                  setArt(undefined);
                }}
              />
            </label>
            <p className="text-muted-foreground">
              Design sends your brief and up to five reduced reference frames to
              Rearvy’s vision provider. Export sends the script for speech if
              enabled.
            </p>
            <Button disabled={!style || !direction.trim()} onClick={generate}>
              {design ? "Redesign" : "Design animation"}
            </Button>
            {design && (
              <>
                <p>
                  {design.scene.description} · {design.scene.layers.length}{" "}
                  layers
                </p>
                {design.scene.layers.map((l, index) =>
                  l.kind === "text" ? (
                    <label key={index}>
                      On-screen text
                      <input
                        className="w-full rounded border bg-background p-2"
                        maxLength={120}
                        value={l.text ?? ""}
                        onChange={(e) => {
                          const layers = design.scene.layers.slice();
                          layers[index] = { ...l, text: e.target.value };
                          setArt({
                            ...design,
                            scene: { ...design.scene, layers },
                          });
                        }}
                      />
                    </label>
                  ) : null,
                )}
                {!settings.mute && (
                  <>
                    <label>
                      <input
                        type="checkbox"
                        checked={speak}
                        onChange={(e) => setSpeak(e.target.checked)}
                      />{" "}
                      Voiceover
                    </label>
                    {speak && (
                      <textarea
                        aria-label="Voiceover script"
                        className="w-full rounded border bg-background p-2"
                        value={speech}
                        maxLength={1000}
                        onChange={(e) => setSpeech(e.target.value)}
                      />
                    )}
                    <label>
                      <input
                        type="checkbox"
                        checked={bed}
                        onChange={(e) => setBed(e.target.checked)}
                      />{" "}
                      Rearvy backing vocals · no instruments
                    </label>
                  </>
                )}
              </>
            )}
          </>
        )}
        {style && !bespoke && (
          <p className="text-muted-foreground">
            <span
              className="inline-block h-3 w-3 rounded-full"
              style={{ background: style.color }}
            />{" "}
            {style.color} ·{" "}
            {settings.edit
              ? "Full frame · reference color applies to title and margins"
              : theme +
                (soundtrack && !settings.mute
                  ? " · audio attached"
                  : " · silent animation")}
            {reference && !settings.edit
              ? " · " + style.cuts.length + " reference changes"
              : ""}
          </p>
        )}
        <canvas
          ref={canvas}
          hidden={!style || (settings.edit && !source) || (bespoke && !design)}
          width={1080}
          height={640}
          className="w-full"
          aria-label="Storyboard preview"
        />
        {!settings.edit && !custom && (
          <label>
            On-screen message{" "}
            <input
              className="w-full rounded border bg-background p-2"
              maxLength={60}
              placeholder={
                theme === "Growth"
                  ? "Track your growth."
                  : theme === "Focus"
                    ? "Time to focus."
                    : "Every cut counts."
              }
              value={settings.caption}
              onChange={(e) => set({ ...settings, caption: e.target.value })}
            />
          </label>
        )}
        <label hidden={bespoke}>
          Title{" "}
          <input
            className="w-full rounded border bg-background p-2"
            maxLength={60}
            placeholder="Optional"
            value={settings.title}
            onChange={(e) => set({ ...settings, title: e.target.value })}
          />
        </label>
        <div className="flex flex-wrap gap-3">
          <label>
            Format{" "}
            <select
              className="bg-background"
              value={settings.ratio}
              onChange={(e) => {
                set({ ...settings, ratio: e.target.value });
                setArt(undefined);
              }}
            >
              {["", "9:16", "16:9", "1:1"].map((r) => (
                <option key={r} value={r}>
                  {r || "Auto"}
                </option>
              ))}
            </select>
          </label>
          {settings.edit && (
            <label>
              Start (s){" "}
              <input
                className="w-16 border bg-background"
                type="number"
                min="0"
                value={settings.start}
                onChange={(e) =>
                  set({ ...settings, start: Number(e.target.value) })
                }
              />
            </label>
          )}
          <label>
            Length (s){" "}
            <input
              className="w-16 border bg-background"
              type="number"
              min="1"
              max="60"
              placeholder="Auto"
              value={settings.duration || ""}
              onChange={(e) => {
                set({ ...settings, duration: Number(e.target.value) });
                setArt(undefined);
              }}
            />
          </label>
          {(bespoke || settings.edit || soundtrack) && (
            <label>
              <input
                type="checkbox"
                checked={settings.mute}
                onChange={(e) => set({ ...settings, mute: e.target.checked })}
              />{" "}
              Mute
            </label>
          )}
        </div>
        {!settings.edit && (
          <label>
            <input
              type="checkbox"
              checked={settings.loop}
              onChange={(e) => set({ ...settings, loop: e.target.checked })}
            />{" "}
            Match the last frame to the first
          </label>
        )}
        <p>
          Local export · Auto uses up to 30 seconds. Download before leaving
          this chat.
        </p>
        <Button
          disabled={
            !style || (settings.edit && !source) || (bespoke && !design)
          }
          onClick={exportVideo}
        >
          Render MP4
        </Button>
      </fieldset>
      {busy !== null && (
        <Button variant="outline" onClick={() => controller.current?.abort()}>
          Cancel · {busy === -1 ? "Designing" : busy + "%"}
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
      {video && (
        <>
          <video
            ref={player}
            controls
            loop
            src={video}
            className="max-h-96 w-full"
          />
          <a className="underline" href={video} download="Rearvy.mp4">
            Download MP4
          </a>
        </>
      )}
    </section>
  );
}

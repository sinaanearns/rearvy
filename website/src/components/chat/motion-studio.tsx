"use client";
import { useEffect, useRef, useState } from "react";
import { sceneEdit } from "@/lib/motion/scene-edit";
import { brief, type Style } from "@/lib/motion/brief";
import { themes, type Theme } from "@/lib/motion/art";
import { register } from "@/lib/motion/register";
import { sceneSchema, type Artwork } from "@/lib/motion/scene";
import {
  isSample,
  referenceMotif,
  storyboard,
  wantsFilm,
  type Board,
} from "@/lib/motion/storyboard";
import { reelSchema, threeMovesSpot, type Reel } from "@/lib/motion/reel";
import { mixNarration } from "@/lib/motion/mix";
import { Button } from "@/components/ui/button";

export type MotionJob = {
  id: string;
  session: string;
  text: string;
  files: File[];
  revision?: { id: string; text: string };
};
export function MotionStudio({
  job,
  close,
  checking,
  submit,
}: {
  job: MotionJob;
  close: () => void;
  checking: boolean;
  submit?: (body: FormData) => Promise<void>;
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
    (/\bthree[ -]moves\b/i.test(job.text) && !initial.edit
      ? job.files.find((f) => /^three[- ]moves[- ]v3.*\.jpe?g$/i.test(f.name))
      : undefined) ??
      job.files.find((f) => f !== source && /^(image|video)\//.test(f.type)),
  );
  const [soundtrack, setSoundtrack] = useState<File | undefined>(
    job.files.find((f) => f.type.startsWith("audio/")),
  );
  const [custom, chooseCustom] = useState(true);
  const [direction, setDirection] = useState(job.text);
  const [art, setArt] = useState<Artwork | Reel>();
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
  const localFilm = isSample(direction);
  const [prior, setPrior] = useState<Board>();
  const referenceSet =
    reference && job.files.includes(reference)
      ? [
          reference,
          ...job.files.filter(
            (file) => file !== reference && file.type.startsWith("image/"),
          ),
        ].slice(0, 5)
      : reference
        ? [reference]
        : [];
  const [style, setStyle] = useState<Style>();
  const directed =
    (settings.ratio || style?.ratio) === "16:9" &&
    (wantsFilm(direction) || !!prior) &&
    !reference?.type.startsWith("video/");
  const [error, fail] = useState("");
  const [busy, progress] = useState<number | null>(null);
  const [video, show] = useState("");
  const controller = useRef<AbortController | null>(null);
  const applied = useRef("");
  const directionField = useRef<HTMLTextAreaElement>(null);
  function revise(text: string, update = text) {
    if (art && "shots" in art && art.treatment === "directed") {
      const snapshot = storyboard.safeParse(art);
      if (snapshot.success) setPrior(snapshot.data);
    }
    update = update.split(/\nRevision:/i).at(-1) ?? update;
    const parsed = brief(update);
    set((s) => ({
      ...s,
      ...(/\d+\s*[- ]?(?:s\b|sec)/i.test(update) && !sceneEdit(update, prior)
        ? { duration: parsed.duration }
        : {}),
      ...(/16:9|9:16|1:1|vertical|landscape|square|horizontal/i.test(update)
        ? { ratio: parsed.ratio }
        : {}),
      ...(/\b(?:silent|mute|no audio|unmute|with audio)\b/i.test(update)
        ? { mute: parsed.mute }
        : {}),
    }));
    setDirection(text);
    setArt(undefined);
    show("");
  }
  useEffect(() => {
    if (!job.revision || applied.current === job.revision.id || busy !== null)
      return;
    applied.current = job.revision.id;
    requestAnimationFrame(() => {
      const field = directionField.current;
      if (!field) return;
      field.scrollTop = field.scrollHeight;
      field.scrollIntoView({ block: "center" });
    });
    revise(
      (direction + "\nRevision: " + job.revision.text).slice(-2400),
      job.revision.text,
    );
  }, [job.revision, direction, busy, art, prior]);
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
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout("action" in payload ? 65_000 : 255_000),
      ]),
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
      if (localFilm) {
        if ((settings.ratio || style!.ratio) !== "16:9")
          throw Error("Choose landscape 16:9 for Three Moves.");
        if (
          reference &&
          (!reference.type.startsWith("image/") ||
            !image ||
            Math.abs(image.width / image.height - 16 / 9) > 0.01)
        )
          throw Error(
            "Use the 16:9 Three Moves portrait or clear the reference for a cube-only opening.",
          );
        const reel = threeMovesSpot(settings.duration);
        setPrior(undefined);
        setArt({ ...reel, portrait: image });
        setSpeech(reel.narration);
        return;
      }
      const previous =
        design && "shots" in design && design.treatment === "directed"
          ? storyboard.parse(design)
          : prior;
      const materials = directed
        ? await Promise.all(
            referenceSet.map(async (file) => {
              const { analyze } = await import("@/lib/motion/render");
              return {
                motif: referenceMotif(file.name),
                color:
                  file === reference
                    ? style!.color
                    : (await analyze(file)).color,
              };
            }),
          )
        : undefined;
      const res = await request(
        {
          prompt: direction,
          previous: directed ? previous : undefined,
          materials,
          redesign: Boolean(design || previous),
          ratio: settings.ratio || style!.ratio,
          duration: settings.duration || 30,
          frames: directed ? [] : frames,
          frameCount,
        },
        abort.signal,
      );
      const data = await res.json();
      if (abort.signal.aborted) return;
      if (data?.shots) {
        const reel: Reel = reelSchema.parse(data);
        const portrait = referenceSet.find(
          (f) => referenceMotif(f.name) === "puzzle",
        );
        if (
          reel.treatment === "directed" &&
          portrait &&
          reel.shots.some((s) => s.visual === "puzzle")
        ) {
          reel.portrait =
            portrait === reference
              ? image
              : (await referenceFrames(portrait, abort.signal)).image;
        }
        setPrior(
          reel.treatment === "directed" ? storyboard.parse(reel) : undefined,
        );
        setArt(reel);
        setSpeech(reel.narration);
        return;
      }
      const scene = sceneSchema.parse(data);
      if (!abort.signal.aborted) {
        setPrior(undefined);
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
    // Navigation may dispose the editor while the account's upload is in flight.
    if (!submit) controller.current = abort;
    progress(submit ? -2 : 0);
    fail("");
    show("");
    try {
      let mix: AudioBuffer | undefined;
      let voice: Blob | undefined, vocals: Blob | undefined;
      if (bespoke && !settings.mute && (bed || speak)) {
        if (speak && !speech.trim())
          throw Error("Enter a script or switch off voiceover.");
        voice = speak
          ? await (
              await request({ action: "voice", text: speech }, abort.signal)
            ).blob()
          : undefined;
        const music = bed
          ? await fetch("/motion/rearvy-vocals.mp3", { signal: abort.signal })
          : undefined;
        if (music && !music.ok) throw Error("Backing vocals unavailable.");
        vocals = await music?.blob();
        if (!submit)
          mix = await mixNarration(
            settings.duration || 30,
            voice,
            vocals,
            soundtrack,
          );
      }
      if (submit) {
        const body = new FormData();
        const artwork = design && "scene" in design ? design : undefined;
        const edit = sceneEdit(direction, prior);
        const revised =
          edit && design && "shots" in design
            ? design.shots[edit.index]
            : undefined;
        body.set(
          "plan",
          JSON.stringify({
            settings:
              edit && revised
                ? {
                    ...settings,
                    title: `Scene ${edit.index + 1} · ${revised.title} · ${settings.title}`,
                  }
                : settings,
            style,
            design: artwork
              ? { scene: artwork.scene }
              : design && "shots" in design
                ? reelSchema.parse(design)
                : theme,
          }),
        );
        if (settings.edit && source) body.set("source", source);
        if (!settings.edit && !settings.mute && soundtrack)
          body.set("soundtrack", soundtrack);
        if (voice) body.set("voice", voice);
        if (vocals) body.set("vocals", vocals);
        async function addFrame(name: string, frame: HTMLCanvasElement) {
          const png = await new Promise<Blob | null>((resolve) =>
            frame.toBlob(resolve, "image/png"),
          );
          if (!png) throw Error("Could not save a reference frame.");
          body.set(name, png);
        }
        if (design && "shots" in design && design.portrait)
          await addFrame("image", design.portrait);
        if (artwork?.image) await addFrame("image", artwork.image);
        for (const [i, frame] of (artwork?.samples ?? []).entries())
          await addFrame("sample" + i, frame);
        await submit(body);
        return;
      }
      const { render } = await import("@/lib/motion/render");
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
      if (submit || controller.current === abort) progress(null);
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
      <p className="break-words">{bespoke ? direction : job.text}</p>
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
          {directed && referenceSet.length > 1
            ? " + " + (referenceSet.length - 1) + " more"
            : ""}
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
                ref={directionField}
                className="w-full rounded border bg-background p-2"
                rows={3}
                value={direction}
                maxLength={2400}
                onChange={(e) => {
                  revise(e.target.value);
                }}
              />
            </label>
            {localFilm ? (
              <p className="text-muted-foreground">
                Three Moves uses the local illustrated storyboard. Attach the
                Three Moves V3 JPEG to include the figures. Mute keeps the
                export silent.
              </p>
            ) : directed ? (
              <p className="text-muted-foreground">
                Rearvy chooses scenes and motion from your brief and the five
                illustrated styles. The planner receives your text, prior
                storyboard and reference colors and motifs. Images stay local
                during planning.
              </p>
            ) : (
              <p className="text-muted-foreground">
                Design sends your brief and up to five reduced reference frames
                to Rearvy’s vision provider. Export sends the script for speech
                if enabled.
              </p>
            )}
            <Button disabled={!style || !direction.trim()} onClick={generate}>
              {design
                ? localFilm
                  ? "Reset storyboard"
                  : "Redesign"
                : "Design animation"}
            </Button>
            {design && (
              <>
                {"shots" in design ? (
                  design.shots.map((shot, index) => (
                    <details key={index}>
                      <summary>
                        {index + 1}. {shot.title}{" "}
                        {"visual" in shot
                          ? " · " +
                            shot.visual +
                            " · " +
                            Number(
                              (
                                (shot.seconds * (settings.duration || 30)) /
                                design.shots.reduce(
                                  (sum, item) =>
                                    sum +
                                    ("seconds" in item ? item.seconds : 0),
                                  0,
                                )
                              ).toFixed(2),
                            ) +
                            "s"
                          : ""}
                      </summary>
                      {[shot.title, ...shot.rows]
                        .slice(
                          0,
                          "visual" in shot
                            ? shot.visual === "panels" ||
                              shot.visual === "laptop"
                              ? 3
                              : shot.visual === "flow"
                                ? 4
                                : shot.visual === "drawing" ||
                                    shot.visual === "puzzle"
                                  ? 1
                                  : 2
                            : !design.treatment
                              ? 4
                              : index === 0 || shot.view === "checklist"
                                ? 1
                                : shot.view === "calendar"
                                  ? 2
                                  : 3,
                        )
                        .map((value, line) => (
                          <input
                            key={line}
                            className="w-full rounded border bg-background p-2"
                            aria-label={`Scene ${index + 1} ${line ? "line " + line : "title"}`}
                            maxLength={"visual" in shot ? 96 : 42}
                            value={value}
                            onChange={(e) => {
                              if (design.treatment === "directed") {
                                const value = e.target.value;
                                const shots = design.shots.slice();
                                const current = shots[index];
                                const rows = current.rows.slice();
                                if (line) rows[line - 1] = value;
                                const art =
                                  current.art && !line
                                    ? {
                                        ...current.art,
                                        layers: current.art.layers.map((l) =>
                                          l.kind === "text" &&
                                          l.text === current.title
                                            ? { ...l, text: value }
                                            : l,
                                        ),
                                      }
                                    : current.art;
                                shots[index] = {
                                  ...current,
                                  art,
                                  rows,
                                  title: line ? current.title : value,
                                };
                                setArt({ ...design, shots });
                                return;
                              }
                              const shots = design.shots.slice();
                              const rows = shot.rows.slice();
                              if (line) rows[line - 1] = e.target.value;
                              shots[index] = {
                                ...shot,
                                rows,
                                title: line ? shot.title : e.target.value,
                              };
                              const brand =
                                design.treatment &&
                                shot.view === "finish" &&
                                !line
                                  ? e.target.value.slice(0, 28)
                                  : design.brand;
                              setArt({ ...design, shots, brand });
                            }}
                          />
                        ))}
                    </details>
                  ))
                ) : (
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
                  </>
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
          {checking
            ? "Checking background rendering…"
            : submit
              ? "Background export · Wait until your video is queued before closing Rearvy."
              : "In-chat export · Keep this chat open until you download the MP4."}{" "}
          Auto uses up to 30 seconds.
        </p>
        <Button
          disabled={
            checking ||
            !style ||
            (settings.edit && !source) ||
            (bespoke && !design)
          }
          onClick={exportVideo}
        >
          Render MP4
        </Button>
      </fieldset>
      {busy === -2 && (
        <p role="status">Preparing export. Keep Rearvy open until queued…</p>
      )}
      {busy !== null && busy !== -2 && (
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

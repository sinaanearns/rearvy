import type { ExportPlan } from "./export-plan";
import type { Artwork } from "./scene";
import { render } from "./render";
import { mixNarration } from "./mix";

// This bundle runs in a disposable, signed-out renderer. It only reads the
// job's private loopback origin, never a chat session or external resources.
async function main() {
  const { settings, style, design, files } = (await (
    await fetch("plan")
  ).json()) as ExportPlan & { files: string[] };
  async function read(name: string) {
    if (!files.includes(name)) return;
    const response = await fetch(name);
    if (!response.ok) throw Error("A render input could not be loaded.");
    const blob = await response.blob();
    return new File([blob], name, { type: blob.type });
  }
  async function picture(name: string) {
    const file = await read(name);
    if (!file) return;
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    bitmap.close();
    return canvas;
  }
  let artwork: Artwork | undefined;
  const portrait =
    typeof design === "object" && "shots" in design && design.treatment
      ? await picture("image")
      : undefined;
  if (typeof design === "object" && "scene" in design) {
    const samples = [];
    for (let i = 0; i < 5; i++) {
      const frame = await picture("sample" + i);
      if (!frame) break;
      samples.push(frame);
    }
    artwork = { scene: design.scene, image: await picture("image"), samples };
  }
  const source = await read("source"),
    soundtrack = await read("soundtrack");
  const voice = await read("voice"),
    vocals = await read("vocals");
  const mix =
    voice || vocals
      ? await mixNarration(settings.duration || 30, voice, vocals, soundtrack)
      : undefined;
  let last = -1;
  const video = await render(
    settings,
    style,
    artwork ??
      (portrait && typeof design === "object" && "shots" in design
        ? { ...design, portrait }
        : design),
    source,
    new AbortController().signal,
    (n) => {
      if (n - last >= 3 && n < 100) {
        last = n;
        void fetch("progress/" + n, { method: "POST" }).catch(() => {});
      }
    },
    soundtrack,
    mix,
  );
  const result = await fetch("result", { method: "POST", body: video });
  if (!result.ok) throw Error("Could not save the MP4.");
}
void main().catch((error) =>
  fetch("failed", {
    method: "POST",
    body:
      error instanceof Error ? error.message.slice(0, 240) : "Render failed.",
  }),
);

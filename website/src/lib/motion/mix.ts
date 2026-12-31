export async function mixNarration(
  seconds: number,
  voice?: Blob,
  vocals?: Blob,
  uploaded?: Blob,
) {
  const rate = 44100;
  const context = new OfflineAudioContext(2, Math.round(seconds * rate), rate);
  const load = async (file: Blob) =>
    context.decodeAudioData(await file.arrayBuffer());
  async function add(blob: Blob, gain: number, loop = false, speech = false) {
    const source = context.createBufferSource();
    const volume = context.createGain();
    const buf = await load(blob);
    source.buffer = buf;
    source.loop = loop;
    if (speech) {
      const speed = Math.max(1, buf.duration / (seconds - 0.15));
      if (speed > 1.12)
        throw Error(
          "Narration is too long. Shorten the script or extend the animation.",
        );
      source.playbackRate.value = speed;
      let peak = 0;
      for (const x of buf.getChannelData(0)) peak = Math.max(peak, Math.abs(x));
      if (peak < 0.0001) throw Error("Narration was silent.");
      gain = 0.83 / peak;
    }
    volume.gain.setValueAtTime(gain, 0);
    volume.gain.setValueAtTime(
      gain,
      Math.max(0, seconds - (speech ? 0.06 : 0.45)),
    );
    volume.gain.linearRampToValueAtTime(0, seconds);
    source.connect(volume).connect(context.destination);
    source.start(speech ? 0.08 : 0);
  }
  await Promise.all([
    voice && add(voice, 1, false, true),
    vocals && add(vocals, voice ? 0.44 : 0.95, true),
    uploaded && add(uploaded, voice ? 0.23 : 0.8),
  ]);
  const result = await context.startRendering();
  let peak = 1;
  for (let i = 0; i < 2; i++)
    for (const x of result.getChannelData(i))
      peak = Math.max(peak, Math.abs(x));
  if (peak > 1)
    for (let i = 0; i < 2; i++) {
      const ch = result.getChannelData(i);
      for (let j = 0; j < ch.length; j++) ch[j] *= 0.98 / peak;
    }
  return result;
}

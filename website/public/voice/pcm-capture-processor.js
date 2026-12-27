// AudioWorklet input for AssemblyAI Voice Agent: 24 kHz mono PCM16 in 100 ms frames.
class RearvyVoicePcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Int16Array(2400);
    this.offset = 0;
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input) return true;

    for (let index = 0; index < input.length; index += 1) {
      const sample = Math.max(-1, Math.min(1, input[index]));
      this.frame[this.offset++] = sample < 0
        ? Math.round(sample * 32768)
        : Math.round(sample * 32767);

      if (this.offset === this.frame.length) {
        this.port.postMessage(this.frame.buffer, [this.frame.buffer]);
        this.frame = new Int16Array(2400);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor("rearvy-voice-pcm-capture", RearvyVoicePcmCaptureProcessor);

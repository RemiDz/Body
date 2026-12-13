// A soft, ascending sequence from C2 to C6. The same file path as imported
// audio drives the meter, tuner, recording and visuals. No microphone needed.
const notes = [36, 48, 55, 64, 69, 72, 84];
const sampleRate = 24000;
const samplesPerNote = 2 * sampleRate;

export function createDemoTrack() {
  const size = notes.length * samplesPerNote * 2;
  const bytes = new DataView(new ArrayBuffer(44 + size));
  function tag(offset, text) {
    for (let i = 0; i < text.length; i++) bytes.setUint8(offset + i, text.charCodeAt(i));
  }
  // 16-bit mono PCM WAV.
  tag(0, 'RIFF');
  bytes.setUint32(4, size + 36, true);
  tag(8, 'WAVEfmt ');
  bytes.setUint32(16, 16, true);
  bytes.setUint16(20, 1, true);
  bytes.setUint16(22, 1, true);
  bytes.setUint32(24, sampleRate, true);
  bytes.setUint32(28, sampleRate * 2, true);
  bytes.setUint16(32, 2, true);
  bytes.setUint16(34, 16, true);
  tag(36, 'data');
  bytes.setUint32(40, size, true);

  let cursor = 44;
  for (const note of notes) {
    const frequency = 440 * 2 ** ((note - 69) / 12);
    const step = 2 * Math.PI * frequency / sampleRate;
    for (let i = 0; i < samplesPerNote; i++) {
      const t = i / sampleRate;
      const envelope = Math.min(1, t / 0.045, (2 - t) / 0.32) * Math.exp(-0.88 * t);
      const phase = i * step;
      const sample = Math.sin(phase) + 0.075 * Math.exp(-2 * t) * Math.sin(phase * 2);
      bytes.setInt16(cursor, Math.round(6800 * envelope * sample), true);
      cursor += 2;
    }
  }
  return new File([bytes], 'Seven tones · Sonolux.wav', { type: 'audio/wav' });
}

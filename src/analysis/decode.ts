// Turns an audio file into the raw samples the analyzer needs: one channel
// (mono) at 44.1 kHz, which is what Essentia's rhythm and key algorithms
// expect.

export const ANALYSIS_SAMPLE_RATE = 44100;

export async function decodeForAnalysis(file: Blob): Promise<{ samples: Float32Array; duration: number }> {
  const bytes = await file.arrayBuffer();

  // Decode at the file's own rate first.
  const probe = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await probe.decodeAudioData(bytes);
  } catch {
    throw new Error("This file couldn't be decoded. Try an MP3, WAV, AAC/M4A or FLAC file.");
  } finally {
    void probe.close();
  }

  // Mix down to mono and resample to 44.1 kHz in one pass.
  const length = Math.ceil(decoded.duration * ANALYSIS_SAMPLE_RATE);
  const offline = new OfflineAudioContext(1, length, ANALYSIS_SAMPLE_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();

  return { samples: rendered.getChannelData(0), duration: decoded.duration };
}

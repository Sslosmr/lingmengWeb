export const waveformDurationLimit = 300;
const waveformSizeLimit = 16 * 1024 * 1024;
let waveformQueue = Promise.resolve();

export function readWaveformPeaks(src: string, signal: AbortSignal, bounded: boolean) {
  if (!bounded) return decodeWaveform(src, signal, false);

  // ACT: 每个节点插件内串行解码；多节点同时进入视口时，每个插件只保留一份在途 PCM。
  const task = waveformQueue.then(() => decodeWaveform(src, signal, true));
  waveformQueue = task.then(() => {}, () => {});
  return task;
}

async function decodeWaveform(src: string, signal: AbortSignal, bounded: boolean) {
  signal.throwIfAborted();
  const response = await fetch(src, { signal });
  if (!response.ok) throw new Error("无法读取音频");
  if (bounded && Number(response.headers.get("Content-Length")) > waveformSizeLimit) {
    await response.body?.cancel();
    return;
  }
  const content = await response.arrayBuffer();
  signal.throwIfAborted();
  if (bounded && content.byteLength > waveformSizeLimit) return;

  const context = new OfflineAudioContext(1, 1, bounded ? 16000 : 48000);
  const buffer = await context.decodeAudioData(content);
  signal.throwIfAborted();
  return getWaveformPeaks(Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index)));
}

export function getWaveformPeaks(channels: readonly Float32Array[], barCount = 128): number[] {
  if (!Number.isInteger(barCount) || barCount <= 0) throw new RangeError("波形条数必须为正整数");
  const peaks = Array<number>(barCount).fill(0);
  const sampleCount = channels.reduce((length, channel) => Math.max(length, channel.length), 0);
  let maximum = 0;
  for (let bar = 0; bar < barCount && sampleCount > 0; bar++) {
    const start = Math.floor(bar * sampleCount / barCount);
    // ACT: 极短音频复用当前样本填满显示条数，不插值或合并声道，避免反相抵消。
    const end = Math.max(start + 1, Math.floor((bar + 1) * sampleCount / barCount));
    for (const channel of channels) {
      for (let sample = start; sample < Math.min(end, channel.length); sample++) {
        const amplitude = Math.abs(channel[sample]!);
        if (Number.isFinite(amplitude)) peaks[bar] = Math.max(peaks[bar]!, amplitude);
      }
    }
    maximum = Math.max(maximum, peaks[bar]!);
  }
  return maximum > 0 ? peaks.map(peak => peak / maximum) : peaks;
}

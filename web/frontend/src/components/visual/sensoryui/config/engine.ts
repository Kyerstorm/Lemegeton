









let audioContext: AudioContext | null = null;
const bufferCache = new Map<string, AudioBuffer>();



let activePlayback: SoundPlayback | null = null;

export function getAudioContext(): AudioContext {
   
   
  if (audioContext?.state === "closed") {
    audioContext = null;
     
    bufferCache.clear();
  }
  if (!audioContext) {
    audioContext = new AudioContext();
  }
  return audioContext;
}

 
 
 









export type SoundSynthesizer = (
  ctx: AudioContext,
  options: PlaySoundOptions
) => SoundPlayback;






export type SoundSource = SoundSynthesizer | string;





async function decodeBase64DataUri(dataUri: string): Promise<AudioBuffer> {
  const cached = bufferCache.get(dataUri);
  if (cached) return cached;

  const ctx = getAudioContext();
  const base64 = dataUri.split(",")[1];
  if (!base64) throw new Error("[sensory-ui] Invalid data URI");

  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }

  const audioBuffer = await ctx.decodeAudioData(bytes.buffer.slice(0));
  bufferCache.set(dataUri, audioBuffer);
  return audioBuffer;
}






export async function decodeAudioData(source: string): Promise<AudioBuffer> {
   
  if (source.startsWith("data:")) {
    return decodeBase64DataUri(source);
  }

   
  const cached = bufferCache.get(source);
  if (cached) return cached;

  const ctx = getAudioContext();
  const response = await fetch(source);
  if (!response.ok) {
    throw new Error(`[sensory-ui] Failed to fetch audio: ${response.status} ${response.statusText}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  const audioBuffer = await ctx.decodeAudioData(arrayBuffer);

  bufferCache.set(source, audioBuffer);
  return audioBuffer;
}

export interface PlaySoundOptions {
   
  volume?: number;
   
  playbackRate?: number;
   
  onEnd?: () => void;
}

export interface SoundPlayback {
  stop: () => void;
}

export async function playSound(
  source: SoundSource,
  options: PlaySoundOptions = {}
): Promise<SoundPlayback> {
  const { volume = 1, playbackRate = 1, onEnd } = options;

  const ctx = getAudioContext();

   
   
   
  if (ctx.state !== "running") {
    await ctx.resume();
  }

   
   
  if (activePlayback) {
    try { activePlayback.stop(); } catch {   }
    activePlayback = null;
  }

   
  if (typeof source === "function") {
    const playback = source(ctx, {
      volume,
      playbackRate,
      onEnd: () => {
        if (activePlayback === playback) activePlayback = null;
        onEnd?.();
      },
    });
    activePlayback = playback;
    return playback;
  }

  const buffer = await decodeAudioData(source);
  const bufferSource = ctx.createBufferSource();
  const gain = ctx.createGain();

  bufferSource.buffer = buffer;
  bufferSource.playbackRate.value = playbackRate;
  gain.gain.value = Math.max(0, Math.min(1, volume));

  bufferSource.connect(gain);
  gain.connect(ctx.destination);

  bufferSource.onended = () => {
    if (activePlayback === playback) activePlayback = null;
    onEnd?.();
  };

  bufferSource.start(0);

  const playback: SoundPlayback = {
    stop: () => {
      try {
        bufferSource.stop();
      } catch {
         
      }
    },
  };

  activePlayback = playback;
  return playback;
}

export function clearBufferCache(): void {
  bufferCache.clear();
}

export async function closeAudioContext(): Promise<void> {
  if (audioContext) {
    await audioContext.close();
    audioContext = null;
     
     
    bufferCache.clear();
    activePlayback = null;
  }
}

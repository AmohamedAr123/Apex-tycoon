type SfxKey = 'click' | 'cash' | 'build' | 'contract' | 'research' | 'error';

const MUTE_STORAGE_KEY = 'apex_supply_muted';
const MUSIC_MUTE_STORAGE_KEY = 'apex_supply_music_muted';
const BGM_VOLUME = 0.22;
const SFX_VOLUME = 0.52;
const SFX_MIN_GAP_MS = 45;

const AUDIO_PATHS: Record<'bgm' | SfxKey, string> = {
  bgm: 'assets/audio/bgm_corporate.mp3',
  click: 'assets/audio/sfx_click.wav',
  cash: 'assets/audio/sfx_cash.wav',
  build: 'assets/audio/sfx_build.wav',
  contract: 'assets/audio/sfx_contract.wav',
  research: 'assets/audio/sfx_research.wav',
  error: 'assets/audio/sfx_error.wav',
};

let loaded = false;
let bgmStarted = false;
let muted = false;
let musicMuted = false;
try {
  muted = window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
  musicMuted = window.localStorage.getItem(MUSIC_MUTE_STORAGE_KEY) === '1';
} catch {
  muted = false;
  musicMuted = false;
}

let bgmAudio: HTMLAudioElement | null = null;
let audioCtx: AudioContext | null = null;
const sfxBuffers = new Map<SfxKey, AudioBuffer>();
const lastSfxTime = new Map<SfxKey, number>();

function ensureAudioContext(): AudioContext | null {
  if (audioCtx) return audioCtx;
  try {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor) audioCtx = new Ctor();
  } catch {
    audioCtx = null;
  }
  return audioCtx;
}

function isBgmSilenced(): boolean {
  return muted || musicMuted;
}

function applyBgmMuteState(): void {
  if (!bgmAudio) return;
  const silent = isBgmSilenced();
  bgmAudio.muted = silent;
  bgmAudio.volume = silent ? 0 : BGM_VOLUME;
}

function fadeInBgm(audio: HTMLAudioElement, targetVol: number, fadeMs: number): void {
  if (isBgmSilenced()) {
    audio.volume = 0;
    return;
  }
  audio.volume = 0;
  const start = performance.now();
  const step = () => {
    if (isBgmSilenced() || !bgmAudio) {
      if (bgmAudio) bgmAudio.volume = 0;
      return;
    }
    const t = Math.min(1, (performance.now() - start) / fadeMs);
    audio.volume = targetVol * t;
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export async function initAudioAssets(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    bgmAudio = new Audio(AUDIO_PATHS.bgm);
    bgmAudio.loop = true;
    bgmAudio.preload = 'auto';
    applyBgmMuteState();

    const ctx = ensureAudioContext();
    if (!ctx) return;
    const keys: SfxKey[] = ['click', 'cash', 'build', 'contract', 'research', 'error'];
    await Promise.all(
      keys.map(async (key) => {
        try {
          const res = await fetch(AUDIO_PATHS[key]);
          if (!res.ok) return;
          const data = await res.arrayBuffer();
          const buf = await ctx.decodeAudioData(data);
          sfxBuffers.set(key, buf);
        } catch {
          // Ignore individual SFX decode errors
        }
      })
    );
  } catch {
    // Non-fatal in headless environments
  }
}

export function unlockAndStartBgm(): void {
  try {
    const ctx = ensureAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume();
    }
    if (!bgmStarted) {
      bgmStarted = true;
      if (!bgmAudio) {
        bgmAudio = new Audio(AUDIO_PATHS.bgm);
        bgmAudio.loop = true;
        bgmAudio.preload = 'auto';
      }
      applyBgmMuteState();
      const playPromise = bgmAudio.play();
      if (playPromise) {
        playPromise
          .then(() => {
            if (bgmAudio) fadeInBgm(bgmAudio, BGM_VOLUME, 600);
          })
          .catch(() => {
            bgmStarted = false;
          });
      }
    }
  } catch {
    // Ignore autoplay errors
  }
}

export function playSfx(key: SfxKey): void {
  if (muted) return;
  try {
    const now = performance.now();
    const prev = lastSfxTime.get(key) ?? 0;
    if (now - prev < SFX_MIN_GAP_MS) return;
    lastSfxTime.set(key, now);

    const ctx = ensureAudioContext();
    const buffer = sfxBuffers.get(key);
    if (ctx && buffer) {
      if (ctx.state === 'suspended') void ctx.resume();
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      src.buffer = buffer;
      src.playbackRate.value = 1 + (Math.random() * 2 - 1) * 0.04;
      gain.gain.value = SFX_VOLUME;
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start(0);
    } else {
      const el = new Audio(AUDIO_PATHS[key]);
      el.volume = SFX_VOLUME;
      void el.play().catch(() => {});
    }
  } catch {
    // Ignore if locked
  }
}

export function toggleMute(): boolean {
  muted = !muted;
  try {
    window.localStorage.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
  applyBgmMuteState();
  return muted;
}

export function isMuted(): boolean {
  return muted;
}

export function toggleMusicMute(): boolean {
  musicMuted = !musicMuted;
  try {
    window.localStorage.setItem(MUSIC_MUTE_STORAGE_KEY, musicMuted ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
  applyBgmMuteState();
  return musicMuted;
}

export function isMusicMuted(): boolean {
  return musicMuted;
}

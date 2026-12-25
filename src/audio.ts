import { createAudio } from '@pillowfort/web-kit/audio';

const manager = createAudio({
  bgmVolume: 0.24,
  sfxVolume: 0.52,
  muteStorageKey: 'apex_supply_muted',
  defaultSfxMinGapMs: 45,
});

let loaded = false;
let bgmStarted = false;

export async function initAudioAssets(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    await manager.load({
      bgm: 'assets/audio/bgm_corporate.mp3',
      click: 'assets/audio/sfx_click.wav',
      cash: 'assets/audio/sfx_cash.wav',
      build: 'assets/audio/sfx_build.wav',
      contract: 'assets/audio/sfx_contract.wav',
      research: 'assets/audio/sfx_research.wav',
      error: 'assets/audio/sfx_error.wav',
    });
  } catch {
    // Non-fatal in headless environments
  }
}

export function unlockAndStartBgm(): void {
  try {
    manager.unlock();
    if (!bgmStarted) {
      bgmStarted = true;
      manager.playBgm('bgm', { loop: true, volume: 0.22, fadeMs: 600 });
    }
  } catch {
    // Ignore autoplay errors
  }
}

export function playSfx(key: 'click' | 'cash' | 'build' | 'contract' | 'research' | 'error'): void {
  try {
    manager.playSfx(key, { jitter: 0.04 });
  } catch {
    // Ignore if locked
  }
}

export function toggleMute(): boolean {
  return manager.toggleMute();
}

export function isMuted(): boolean {
  return manager.isMuted();
}

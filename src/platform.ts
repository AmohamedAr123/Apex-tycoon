export interface AutoSaveOptions {
  intervalMs: number;
  key: string;
}

export async function loadState<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function saveState<T>(key: string, value: T): Promise<void> {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function registerAutoSave<T>(
  getState: () => T | null,
  options: AutoSaveOptions
): () => void {
  const flush = () => {
    const current = getState();
    if (current !== null) {
      void saveState(options.key, current);
    }
  };

  const timer = window.setInterval(flush, options.intervalMs);
  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') flush();
  };

  window.addEventListener('beforeunload', flush);
  document.addEventListener('visibilitychange', onVisibilityChange);

  return () => {
    window.clearInterval(timer);
    window.removeEventListener('beforeunload', flush);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}

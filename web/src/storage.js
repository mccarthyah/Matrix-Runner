const STORAGE_KEY = 'matrix-runner-web-v1';

export function loadProgress() {
  const defaults = { best: 0, totalShards: 0, sound: true, reducedMotion: false };
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return {
      best: Math.max(0, Number(stored.best) || 0),
      totalShards: Math.max(0, Number(stored.totalShards) || 0),
      sound: stored.sound !== false,
      reducedMotion: Boolean(stored.reducedMotion),
    };
  } catch {
    return defaults;
  }
}

export function saveProgress(progress) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Private browsing or storage policy: the game remains fully playable.
  }
}

const STORAGE_KEY = 'matrix-runner-web-v1';

export function loadProgress() {
  const defaults = { best: 0, totalShards: 0, sound: true, reducedMotion: false, character: 'operative' };
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return {
      best: Math.max(0, Number(stored.best) || 0),
      totalShards: Math.max(0, Number(stored.totalShards) || 0),
      sound: stored.sound !== false,
      reducedMotion: Boolean(stored.reducedMotion),
      // Selected alternate character. Validity is checked by the caller, so a
      // save written by an older build cannot boot into a missing asset.
      character: typeof stored.character === 'string' ? stored.character : 'operative',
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

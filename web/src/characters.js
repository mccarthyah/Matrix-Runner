import config from '../../assets/game_config.json' with { type: 'json' };

// Keep URLs statically analyzable by Vite so project-subpath builds emit assets.
const modelUrls = {
  yiqi: new URL('../../assets/models/alternates/yiqi.glb', import.meta.url).href,
  'police-bot': new URL('../../assets/models/alternates/police-bot.glb', import.meta.url).href,
};
const menuIdleUrls = {
  operative: new URL('../../assets/models/menu-idle/operative.glb', import.meta.url).href,
  yiqi: new URL('../../assets/models/menu-idle/yiqi.glb', import.meta.url).href,
  'police-bot': new URL('../../assets/models/menu-idle/police-bot.glb', import.meta.url).href,
};
export const UNLOCK_ALL = config.unlock_all;
export const CAMERA = Object.freeze(config.camera);
export const INPUT = Object.freeze(config.input);
export const CHARACTER_LIGHTING = Object.freeze(config.character_lighting);
export const CHARACTERS = config.characters.map((entry) => Object.freeze({
  ...entry,
  url: entry.id === 'operative' ? null : modelUrls[entry.id],
  menuIdleUrl: menuIdleUrls[entry.id],
}));

/**
 * Resolve a licence notice against the page, never against the module bundle.
 *
 * Two traps, both of which broke the live site while passing locally:
 *
 * 1. Walking `../../` from the module only worked where the chunk sits two levels
 *    below the repo root. GitHub Pages serves the site from a `/Matrix-Runner/`
 *    subpath, so the walk landed outside it and 404'd the CC BY notice.
 * 2. Vite cannot statically resolve `new URL(template, import.meta.url)` and
 *    rewrites it to `Object.assign({})[...]`, i.e. `undefined`, so any dynamic
 *    path built against `import.meta.url` silently dies in the bundle.
 *
 * `document.baseURI` is the page the player actually loaded, so it is correct in
 * dev, in preview, and under a project subpath. The build copies every notice to
 * `<site root>/assets/models/`.
 */
export function licenseUrl(character) {
  if (!character.license) return null;
  const base = typeof document === 'undefined' ? 'http://localhost/' : document.baseURI;
  return new URL(`assets/models/${character.license}?no-inline`, base).href;
}

/** True when the player has met this character's unlock condition. */
export function isUnlocked(character, progress) {
  if (UNLOCK_ALL) return true;
  if (character.unlock === 'default') return true;
  if (typeof character.unlock !== 'object') return false;
  if (character.unlock.shards !== undefined && progress.totalShards >= character.unlock.shards) return true;
  if (character.unlock.best !== undefined && progress.best >= character.unlock.best) return true;
  return false;
}

export function characterById(id) {
  return CHARACTERS.find((entry) => entry.id === id) ?? CHARACTERS[0];
}

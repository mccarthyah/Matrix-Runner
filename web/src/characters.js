/**
 * Alternate unlockable characters.
 *
 * Each entry is a GLB baked by tools/prepare_alternate_character.mjs: the five
 * authored clips retargeted through rest-pose deltas onto that rig, with the
 * character normalised to the game's 2.0625-unit collision height.
 *
 * Unlocks were earned: a character stayed hidden until its condition was met, so
 * the roster doubled as a progression track. For now every character is offered
 * regardless of progress — see UNLOCK_ALL below. The per-character conditions are
 * kept so the progression track can be switched back on in one place.
 */

/** Every character is selectable regardless of shard/best progress, for now. */
export const UNLOCK_ALL = true;
export const CHARACTERS = [
  {
    id: 'operative',
    name: 'OPERATIVE',
    subtitle: '4d_Bob · CC BY 4.0',
    url: null,
    // Animation-only GLB baked by tools/make_menu_idle.mjs from the Mixamo
    // `Idle-for-main.fbx`: a `MenuIdle` clip on this character's own bones,
    // played while the menu faces the runner toward the camera. Kept out of
    // the character GLB itself because that file is SHA-256 locked.
    menuIdleUrl: new URL('../../assets/models/menu-idle/operative.glb', import.meta.url).href,
    credit: 'CHARACTER: 4d_Bob  /  CC BY 4.0  ↗',
    license: 'LICENSE-cyberpunk.txt',
    unlock: 'default',
    unlockLabel: 'STARTER',
  },
  {
    id: 'yiqi',
    name: 'YIQI',
    subtitle: 'yiqi · CC BY 4.0',
    url: new URL('../../assets/models/alternates/yiqi.glb', import.meta.url).href,
    menuIdleUrl: new URL('../../assets/models/menu-idle/yiqi.glb', import.meta.url).href,
    credit: 'CHARACTER: yiqi  /  CC BY 4.0  ↗',
    license: 'alternates/LICENSE-yiqi.txt',
    unlock: { shards: 60 },
    unlockLabel: 'COLLECT 60 SHARDS',
  },
  {
    id: 'police-bot',
    name: 'POLICE BOT',
    subtitle: 'everlasting17th · CC BY 4.0',
    url: new URL('../../assets/models/alternates/police-bot.glb', import.meta.url).href,
    menuIdleUrl: new URL('../../assets/models/menu-idle/police-bot.glb', import.meta.url).href,
    credit: 'CHARACTER: everlasting17th  /  CC BY 4.0  ↗',
    license: 'alternates/LICENSE-police-bot.txt',
    unlock: { shards: 120 },
    unlockLabel: 'COLLECT 120 SHARDS',
  },
];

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

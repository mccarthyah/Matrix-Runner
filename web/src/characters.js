/**
 * Alternate unlockable characters.
 *
 * Each entry is a GLB baked by tools/prepare_alternate_character.mjs: the five
 * authored clips retargeted through rest-pose deltas onto that rig, with the
 * character normalised to the game's 2.0625-unit collision height.
 *
 * Unlocks are earned, never granted silently: a character stays hidden until its
 * condition is met, so the roster doubles as a progression track.
 */
export const CHARACTERS = [
  {
    id: 'operative',
    name: 'OPERATIVE',
    subtitle: '4d_Bob · CC BY 4.0',
    url: null,
    credit: 'CHARACTER: 4d_Bob  /  CC BY 4.0  ↗',
    license: '../../assets/models/LICENSE-cyberpunk.txt',
    unlock: 'default',
    unlockLabel: 'STARTER',
  },
  {
    id: 'yiqi',
    name: 'YIQI',
    subtitle: 'yiqi · CC BY 4.0',
    url: new URL('../../assets/models/alternates/yiqi.glb', import.meta.url).href,
    credit: 'CHARACTER: yiqi  /  CC BY 4.0  ↗',
    license: '../../assets/models/alternates/LICENSE-yiqi.txt',
    unlock: { shards: 60 },
    unlockLabel: 'COLLECT 60 SHARDS',
  },
];

/**
 * Resolve a licence notice next to the module, not against the page.
 *
 * The notice ships with the bundle so the visible credit works on GitHub Pages
 * and on a local preview without leaving the game.
 */
export function licenseUrl(character) {
  if (!character.license) return null;
  return new URL(`${character.license}?no-inline`, import.meta.url).href;
}

/** True when the player has met this character's unlock condition. */
export function isUnlocked(character, progress) {
  if (character.unlock === 'default') return true;
  if (typeof character.unlock !== 'object') return false;
  if (character.unlock.shards !== undefined && progress.totalShards >= character.unlock.shards) return true;
  if (character.unlock.best !== undefined && progress.best >= character.unlock.best) return true;
  return false;
}

export function characterById(id) {
  return CHARACTERS.find((entry) => entry.id === id) ?? CHARACTERS[0];
}

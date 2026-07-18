/**
 * Package-like effect IDs used only by the cross-layer Builder v1 fixture.
 * Keeping them outside the generic registry implementation prevents the core
 * contract from presenting personal-site capabilities as built-in behavior.
 */
export const FIXTURE_EFFECTS = Object.freeze([
  { id: 'scroll-reveal', conflicts: [] },
  { id: 'magnetic-pointer', conflicts: [] },
  { id: 'spotlight-surface', conflicts: [] },
  { id: 'kinetic-heading', conflicts: [] },
  { id: 'depth-tilt', conflicts: [] },
  { id: 'particle-field', conflicts: ['shader-gradient'] },
  { id: 'shader-gradient', conflicts: ['particle-field'] },
  { id: 'image-distortion', conflicts: [] },
  { id: 'project-orbit', conflicts: [] },
  { id: 'terminal-sequence', conflicts: [] },
] as const)

export const FIXTURE_HERO_EFFECT_IDS = Object.freeze([
  FIXTURE_EFFECTS[0].id,
  FIXTURE_EFFECTS[5].id,
  FIXTURE_EFFECTS[6].id,
])

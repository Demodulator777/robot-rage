// Speed-boost battery rules.
//
// Boost draws far more battery than normal driving, and the multiplier depends on the
// engine size: small engines 10x, medium engines 6x and large engines 3x. Even the
// large-engine multiplier is a general 3x increase over the old boost draw, and small
// engines (especially Small Engine DeLuxe, which Advanced league allows) can no longer
// hold boost for a whole race.

/** Multiplier applied to the boost battery draw for each engine part id. */
export const BOOST_ENGINE_DRAIN_MULTIPLIER: Readonly<Record<string, number>> = Object.freeze({
  ma1: 10, // Small Engine
  mb1: 10, // Small Engine DeLuxe
  ma2: 6, // Medium Engine
  mb2: 6, // Medium Engine DeLuxe
  ma3: 3, // Large Engine
  mb3: 3, // Large Engine DeLuxe
});

/** Engine-size boost battery multiplier for an engine id (string or Lingo symbol). */
export function boostEngineDrainMultiplier(engine: unknown): number {
  let id = '';
  if (typeof engine === 'string') id = engine;
  else if (engine && typeof engine === 'object') {
    const name = (engine as { name?: unknown }).name;
    if (typeof name === 'string') id = name;
  }
  return BOOST_ENGINE_DRAIN_MULTIPLIER[id.trim().replace(/^#/, '').toLowerCase()] ?? 1;
}

/**
 * Battery draw amount for one 20 fps boost tick, as passed to RobotBehavior.spendEnergy.
 * The base draw is the old `motorkonst * battkonst * 15 + 0.5`, multiplied by the
 * engine-size multiplier.
 */
export function boostEnergySpend(motorkonst: number, battkonst: number, engineMultiplier = 1): number {
  return (motorkonst * battkonst * 15 + 0.5) * engineMultiplier;
}

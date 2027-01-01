/** How worn the runner's current shoes are, from Garmin's own gear tracking. */

import { arr, cleanText, garminJson, metric, obj, reading, round, type Json } from './garminJson';
import { GarminError } from './garminClient';
import type { GarminTokens } from './garminTokens';

export const gearName = (gear: Json): string | undefined =>
  cleanText(gear.displayName) ?? cleanText(gear.customMakeModel);

/** Shoes still in use. Garmin lists bikes and retired pairs in the same place. */
export function activeShoes(raw: unknown): Json[] {
  const is = (value: unknown, expected: string) =>
    typeof value !== 'string' || value.toLowerCase() === expected;
  return arr(raw).filter((g) => is(g.gearTypeName, 'shoes') && is(g.gearStatusName, 'active'));
}

/** `stats` is undefined when it could not be fetched: the distance is then left out. */
export function toShoe(gear: Json, stats: unknown) {
  const meters = reading(obj(stats).totalDistance);
  const limit = metric(gear, 'maximumMeters');
  const known = meters !== undefined && limit !== undefined;
  return {
    name: gearName(gear),
    usedSince: typeof gear.dateBegin === 'string' ? gear.dateBegin.slice(0, 10) : undefined,
    distanceKm: round(meters === undefined ? undefined : meters / 1000, 1),
    activities: reading(obj(stats).totalActivities),
    limitKm: round(limit === undefined ? undefined : limit / 1000),
    remainingKm: known ? round((limit - meters) / 1000, 1) : undefined,
    percentUsed: known ? round((meters / limit) * 100) : undefined,
  };
}

export async function fetchShoes(tokens: GarminTokens) {
  const profileId = reading(
    obj(await garminJson(tokens, '/userprofile-service/socialProfile')).profileId,
  );
  if (profileId === undefined) {
    throw new GarminError(502, 'garmin_error', 'Garmin did not return a user profile.');
  }
  const gear = await garminJson(tokens, `/gear-service/gear/filterGear?userProfilePk=${profileId}`);
  const shoes = await Promise.all(
    activeShoes(gear).map(async (shoe) => {
      // The id goes into a URL, so accept only what a Garmin id looks like.
      const id = typeof shoe.uuid === 'string' && /^[0-9a-f-]{32,36}$/i.test(shoe.uuid) && shoe.uuid;
      const stats = id
        ? await garminJson(tokens, `/gear-service/gear/stats/${id}`).catch(() => undefined)
        : undefined;
      return toShoe(shoe, stats);
    }),
  );
  return {
    shoes,
    unavailable: shoes.some((s) => s.distanceKm === undefined) ? ['distanceKm'] : undefined,
  };
}

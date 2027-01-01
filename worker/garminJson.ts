/**
 * Defensive readers for Garmin's undocumented JSON, shared by the MCP tools.
 * An unexpected shape must become a missing field, never a crash or a guess.
 */

import { garminGet, GarminError } from './garminClient';
import type { GarminTokens } from './garminTokens';

export type Json = Record<string, unknown>;

export const obj = (v: unknown): Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : {};

export const arr = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);

/** Any real number, including zero and below: temperature, seconds in a zone. */
export const reading = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/** Garmin's value under the first key that holds a real reading. Absent or
 * zero means "not recorded", and the metric is then omitted (hard rule). */
export function metric(source: Json, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const v = reading(source[key]);
    if (v !== undefined && v > 0) return v;
  }
  return undefined;
}

export const round = (n: number | undefined, digits = 0): number | undefined =>
  n === undefined ? undefined : Number(n.toFixed(digits));

/** Free text from Garmin: drop control characters and cap the length. */
export function cleanText(text: unknown): string | undefined {
  if (typeof text !== 'string') return undefined;
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 100) || undefined;
}

/** The object, or undefined when it holds no value at all. */
export function orNothing<T extends object>(value: T): T | undefined {
  return Object.values(value).some((v) => v !== undefined) ? value : undefined;
}

/** GET and parse. Garmin says "no data" with 404 or an empty 204: both give undefined. */
export async function garminJson(tokens: GarminTokens, path: string): Promise<unknown> {
  try {
    const text = await (await garminGet(tokens, path)).text();
    return text ? JSON.parse(text) : undefined;
  } catch (e) {
    if (e instanceof GarminError && e.code === 'garmin_not_found') return undefined;
    throw e;
  }
}

/**
 * Wait for several independent requests, keeping what worked. Failures are
 * named in `unavailable`, so the assistant can tell "couldn't fetch" from "not
 * recorded". Throws only when nothing at all came back.
 */
export async function gather<K extends string>(parts: Record<K, Promise<unknown>>) {
  const names = Object.keys(parts) as K[];
  const settled = await Promise.allSettled(names.map((name) => parts[name]));
  const data: Partial<Record<K, unknown>> = {};
  const unavailable: K[] = [];
  settled.forEach((result, i) => {
    if (result.status === 'fulfilled') data[names[i]] = result.value;
    else unavailable.push(names[i]);
  });
  const first = settled[0];
  if (unavailable.length === names.length && first?.status === 'rejected') throw first.reason;
  return { data, unavailable: unavailable.length > 0 ? unavailable : undefined };
}

/**
 * Recovery and fitness data for the MCP tools. More sensitive than runs, so the
 * tools that use this require the user's separate opt-in on the consent page.
 *
 * Every output field is picked by name (see the whitelist rule in mcpTools.ts).
 */

import { GarminError } from './garminClient';
import { arr, cleanText, garminJson, gather, metric, obj, orNothing, reading, round } from './garminJson';
import type { GarminTokens } from './garminTokens';

/** Some endpoints are addressed by the user's display name. It goes into the URL only. */
async function displayName(tokens: GarminTokens): Promise<string> {
  const name = obj(await garminJson(tokens, '/userprofile-service/socialProfile')).displayName;
  if (typeof name !== 'string' || !name) {
    throw new GarminError(502, 'garmin_error', 'Garmin did not return a user profile.');
  }
  return encodeURIComponent(name);
}

export type RecoverySource =
  | 'sleep'
  | 'hrv'
  | 'restingHeartRate'
  | 'stress'
  | 'bodyBattery'
  | 'trainingReadiness';

/** Merge the per-source series into one entry per day, oldest first. */
export function toRecoveryDays(data: Partial<Record<RecoverySource, unknown>>) {
  const days = new Map<string, Record<string, unknown>>();
  const add = (date: unknown, key: RecoverySource, value: unknown) => {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(date) || value === undefined) return;
    const day = date.slice(0, 10);
    days.set(day, { ...days.get(day), [key]: value });
  };

  for (const row of arr(obj(data.sleep).individualStats)) {
    const v = obj(row.values);
    add(
      row.calendarDate,
      'sleep',
      orNothing({
        score: round(metric(v, 'sleepScore')),
        totalSeconds: metric(v, 'totalSleepTimeInSeconds'),
        deepSeconds: metric(v, 'deepTime'),
        lightSeconds: metric(v, 'lightTime'),
        remSeconds: metric(v, 'remTime'),
        awakeSeconds: metric(v, 'awakeTime'),
      }),
    );
  }

  for (const row of arr(obj(data.hrv).hrvSummaries)) {
    const baseline = obj(row.baseline);
    add(
      row.calendarDate,
      'hrv',
      orNothing({
        lastNightAvgMs: metric(row, 'lastNightAvg'),
        weeklyAvgMs: metric(row, 'weeklyAvg'),
        baselineLowMs: metric(baseline, 'balancedLow'),
        baselineHighMs: metric(baseline, 'balancedUpper'),
        status: cleanText(row.status),
      }),
    );
  }

  const resting = obj(obj(obj(data.restingHeartRate).allMetrics).metricsMap);
  for (const row of arr(resting.WELLNESS_RESTING_HEART_RATE)) {
    add(row.calendarDate, 'restingHeartRate', round(metric(row, 'value')));
  }

  for (const row of arr(data.stress)) {
    add(row.calendarDate, 'stress', round(metric(obj(row.values), 'overallStressLevel')));
  }

  for (const row of arr(data.bodyBattery)) {
    // [timestamp, level] pairs through the day; only the extremes are passed on.
    const samples = Array.isArray(row.bodyBatteryValuesArray) ? row.bodyBatteryValuesArray : [];
    const levels = samples
      .map((s) => (Array.isArray(s) ? reading(s[1]) : undefined))
      .filter((n): n is number => n !== undefined);
    add(
      row.date,
      'bodyBattery',
      orNothing({
        charged: metric(row, 'charged'),
        drained: metric(row, 'drained'),
        highest: levels.length > 0 ? Math.max(...levels) : undefined,
        lowest: levels.length > 0 ? Math.min(...levels) : undefined,
      }),
    );
  }

  // Garmin recalculates readiness during the day. Keep the after-waking score,
  // the one its morning report shows; some watches don't label it, so fall back
  // to the first entry.
  const readiness = new Map<unknown, ReturnType<typeof obj>>();
  for (const row of arr(data.trainingReadiness)) {
    if (!readiness.has(row.calendarDate) || row.inputContext === 'AFTER_WAKEUP_RESET') {
      readiness.set(row.calendarDate, row);
    }
  }
  for (const [date, row] of readiness) {
    // Garmin leaves the last assigned minutes in place once recovery completes.
    const recovered = row.recoveryTimeChangePhrase === 'REACHED_ZERO';
    const minutes = metric(row, 'recoveryTime');
    add(
      date,
      'trainingReadiness',
      orNothing({
        score: metric(row, 'score'),
        level: cleanText(row.level),
        recoveryHours: recovered ? 0 : round(minutes === undefined ? undefined : minutes / 60, 1),
      }),
    );
  }

  return [...days]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, values]) => ({ date, ...values }));
}

export async function fetchRecovery(tokens: GarminTokens, from: string, to: string) {
  const restingHeartRate = displayName(tokens).then((name) =>
    garminJson(
      tokens,
      `/userstats-service/wellness/daily/${name}?fromDate=${from}&untilDate=${to}&metricId=60`,
    ),
  );
  const { data, unavailable } = await gather<RecoverySource>({
    sleep: garminJson(tokens, `/sleep-service/stats/sleep/daily/${from}/${to}`),
    hrv: garminJson(tokens, `/hrv-service/hrv/daily/${from}/${to}`),
    restingHeartRate,
    stress: garminJson(tokens, `/usersummary-service/stats/stress/daily/${from}/${to}`),
    bodyBattery: garminJson(
      tokens,
      `/wellness-service/wellness/bodyBattery/reports/daily?startDate=${from}&endDate=${to}`,
    ),
    trainingReadiness: garminJson(tokens, `/metrics-service/metrics/trainingreadiness/${from}/${to}`),
  });
  return { days: toRecoveryDays(data), unavailable };
}

/** Garmin's record type ids for running; the rest are other sports and steps. */
const RUNNING_RECORDS: Record<number, string> = {
  1: '1 km',
  2: '1 mile',
  3: '5 km',
  4: '10 km',
  5: 'half marathon',
  6: 'marathon',
  7: 'longest run',
};
const LONGEST_RUN = 7;

export type FitnessSource = 'trainingStatus' | 'racePredictions' | 'heartRateZones' | 'personalRecords';

function toTrainingStatus(raw: unknown) {
  const source = obj(raw);
  const vo2 = obj(obj(source.mostRecentVO2Max).generic);
  // Keyed by device id: prefer the watch Garmin treats as primary.
  const byDevice = Object.values(
    obj(obj(source.mostRecentTrainingStatus).latestTrainingStatusData),
  ).map(obj);
  const status = byDevice.find((d) => d.primaryTrainingDevice === true) ?? byDevice[0] ?? {};
  const load = obj(status.acuteTrainingLoadDTO);
  return {
    vo2Max: round(metric(vo2, 'vo2MaxPreciseValue', 'vo2MaxValue'), 1),
    trainingStatus: orNothing({
      status: cleanText(status.trainingStatusFeedbackPhrase),
      acuteLoad: round(metric(load, 'dailyTrainingLoadAcute')),
      chronicLoad: round(metric(load, 'dailyTrainingLoadChronic')),
      loadRatioStatus: cleanText(load.acwrStatus),
    }),
  };
}

export function toFitness(data: Partial<Record<FitnessSource, unknown>>) {
  const predictions = obj(data.racePredictions);
  const sports = arr(data.heartRateZones);
  const zones =
    sports.find((z) => z.sport === 'RUNNING') ?? sports.find((z) => z.sport === 'DEFAULT') ?? {};
  const records = arr(data.personalRecords).flatMap((r) => {
    const typeId = reading(r.typeId);
    const type = typeId === undefined ? undefined : RUNNING_RECORDS[typeId];
    const value = metric(r, 'value');
    if (!type || value === undefined) return [];
    const at = metric(r, 'prStartTimeGmt');
    return [
      {
        type,
        ...(typeId === LONGEST_RUN
          ? { distanceKm: round(value / 1000, 2) }
          : { timeSeconds: round(value) }),
        // The guard keeps a bad timestamp from throwing in toISOString.
        date: at !== undefined && at < 8.64e15 ? new Date(at).toISOString().slice(0, 10) : undefined,
      },
    ];
  });
  return {
    ...toTrainingStatus(data.trainingStatus),
    racePredictionSeconds: orNothing({
      '5k': round(metric(predictions, 'time5K')),
      '10k': round(metric(predictions, 'time10K')),
      halfMarathon: round(metric(predictions, 'timeHalfMarathon')),
      marathon: round(metric(predictions, 'timeMarathon')),
    }),
    heartRateZones: orNothing({
      zone1From: metric(zones, 'zone1Floor'),
      zone2From: metric(zones, 'zone2Floor'),
      zone3From: metric(zones, 'zone3Floor'),
      zone4From: metric(zones, 'zone4Floor'),
      zone5From: metric(zones, 'zone5Floor'),
      maxHeartRate: metric(zones, 'maxHeartRateUsed'),
    }),
    personalRecords: records.length > 0 ? records : undefined,
  };
}

export async function fetchFitness(tokens: GarminTokens) {
  const today = new Date().toISOString().slice(0, 10);
  const name = displayName(tokens);
  const { data, unavailable } = await gather<FitnessSource>({
    trainingStatus: garminJson(tokens, `/metrics-service/metrics/trainingstatus/aggregated/${today}`),
    racePredictions: name.then((n) =>
      garminJson(tokens, `/metrics-service/metrics/racepredictions/latest/${n}`),
    ),
    heartRateZones: garminJson(tokens, '/biometric-service/heartRateZones'),
    personalRecords: name.then((n) =>
      garminJson(tokens, `/personalrecord-service/personalrecord/prs/${n}`),
    ),
  });
  return { ...toFitness(data), unavailable };
}

import { gaussian, seededRandom } from "./stats.ts";
import type { MinuteBar, Session } from "./types.ts";

/**
 * Pure-noise minute data: a random walk with no intraday momentum at all.
 * A correct backtester should find NO edge here after costs, which makes this
 * the calibration test for the whole pipeline (`npm run backtest -- demo`).
 */
export function randomWalkSessions(options: {
  days: number;
  seed?: number;
  startPrice?: number;
  /** Daily volatility of the walk, e.g. 0.01 for 1%. */
  dailyVol?: number;
  startDate?: string;
}): Session[] {
  const rand = seededRandom(options.seed ?? 7);
  const minutes = 390;
  const minuteVol = (options.dailyVol ?? 0.01) / Math.sqrt(minutes);
  const overnightVol = (options.dailyVol ?? 0.01) * 0.4;
  let price = options.startPrice ?? 200;
  const sessions: Session[] = [];
  const date = new Date(`${options.startDate ?? "2016-01-04"}T12:00:00Z`);

  while (sessions.length < options.days) {
    const weekday = date.getUTCDay();
    if (weekday !== 0 && weekday !== 6) {
      price *= Math.exp(overnightVol * gaussian(rand));
      const bars: MinuteBar[] = [];
      for (let i = 0; i < minutes; i++) {
        const o = price;
        const path = [o];
        for (let step = 0; step < 4; step++) {
          price *= Math.exp((minuteVol / 2) * gaussian(rand));
          path.push(price);
        }
        const c = price;
        const h = Math.max(...path);
        const l = Math.min(...path);
        const v = Math.round(20_000 + rand() * 80_000);
        bars.push({
          o: round(o),
          h: round(h),
          l: round(l),
          c: round(c),
          v,
          vw: round((h + l + c) / 3),
        });
      }
      sessions.push({
        date: date.toISOString().slice(0, 10),
        openMinute: 570,
        closeMinute: 960,
        bars,
        filledMinutes: 0,
      });
    }
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return sessions;
}

function round(x: number): number {
  return Math.round(x * 100) / 100;
}

import type { MinuteBar, Session } from "./types.ts";

/** Test helper: a regular 390-minute session whose every bar is flat at `price(i)`. */
export function flatSession(
  date: string,
  price: (index: number) => number,
  overrides: Record<number, Partial<MinuteBar>> = {},
  minutes = 390,
): Session {
  const bars: MinuteBar[] = [];
  for (let i = 0; i < minutes; i++) {
    const p = price(i);
    bars.push({ o: p, h: p, l: p, c: p, v: 1000, vw: p, ...overrides[i] });
  }
  return { date, openMinute: 570, closeMinute: 570 + minutes, bars, filledMinutes: 0 };
}

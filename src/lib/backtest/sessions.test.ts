import { describe, expect, it } from "vitest";
import {
  buildSessions,
  newYorkMinuteToUtcMs,
  newYorkOffsetMinutes,
  type RawBar,
} from "./sessions.ts";

describe("New York time", () => {
  it("knows standard and daylight time, including the first trading day after each switch", () => {
    expect(newYorkOffsetMinutes("2026-01-15")).toBe(-300);
    expect(newYorkOffsetMinutes("2026-07-15")).toBe(-240);
    expect(newYorkOffsetMinutes("2026-03-09")).toBe(-240); // DST began Sunday 8 March
    expect(newYorkOffsetMinutes("2026-11-02")).toBe(-300); // DST ended Sunday 1 November
  });

  it("places the 09:30 open at 14:30 UTC in winter and 13:30 UTC in summer", () => {
    expect(new Date(newYorkMinuteToUtcMs("2026-01-15", 570)).toISOString()).toBe(
      "2026-01-15T14:30:00.000Z",
    );
    expect(new Date(newYorkMinuteToUtcMs("2026-07-15", 570)).toISOString()).toBe(
      "2026-07-15T13:30:00.000Z",
    );
  });
});

function bar(iso: string, price: number): RawBar {
  return {
    t: Date.parse(iso),
    o: price,
    h: price + 0.1,
    l: price - 0.1,
    c: price,
    v: 500,
    vw: price,
  };
}

describe("buildSessions", () => {
  it("keeps regular hours only and forward-fills missing minutes", () => {
    const bars: RawBar[] = [bar("2026-01-15T14:00:00Z", 1)]; // pre-market, dropped
    for (let i = 0; i < 390; i++) {
      if (i === 5 || i === 6) continue; // two missing minutes
      bars.push(
        bar(new Date(Date.parse("2026-01-15T14:30:00Z") + i * 60_000).toISOString(), 100 + i),
      );
    }
    bars.push(bar("2026-01-15T21:00:00Z", 1)); // after hours, dropped
    const { sessions, skipped } = buildSessions(
      [{ date: "2026-01-15", open: "09:30", close: "16:00" }],
      bars,
    );
    expect(skipped).toEqual([]);
    expect(sessions).toHaveLength(1);
    const s = sessions[0];
    expect(s.bars).toHaveLength(390);
    expect(s.filledMinutes).toBe(2);
    expect(s.bars[0].o).toBe(100);
    expect(s.bars[5]).toEqual({ o: 104, h: 104, l: 104, c: 104, v: 0, vw: 104 });
    expect(s.bars[389].c).toBe(489);
  });

  it("uses the calendar's early close", () => {
    const bars: RawBar[] = [];
    for (let i = 0; i < 390; i++) {
      bars.push(bar(new Date(Date.parse("2026-11-27T14:30:00Z") + i * 60_000).toISOString(), 50));
    }
    const { sessions } = buildSessions(
      [{ date: "2026-11-27", open: "09:30", close: "13:00" }],
      bars,
    );
    expect(sessions[0].bars).toHaveLength(210);
    expect(sessions[0].closeMinute).toBe(780);
  });

  it("skips days with too little data", () => {
    const bars = [bar("2026-01-15T14:30:00Z", 100), bar("2026-01-15T14:31:00Z", 100)];
    const { sessions, skipped } = buildSessions(
      [{ date: "2026-01-15", open: "09:30", close: "16:00" }],
      bars,
    );
    expect(sessions).toEqual([]);
    expect(skipped[0].reason).toMatch(/only 2 of 390/);
  });
});

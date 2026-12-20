import { describe, expect, it } from "vitest";
import { flatSession } from "./fixtures.ts";
import { noiseBands, noiseSigmas, targetPosition } from "./noise-area.ts";

describe("noiseSigmas", () => {
  it("averages each minute's absolute move from the open over the prior days only", () => {
    // Day d sits at 100 at the open and at 100 × (1 + d%) from bar 1 on.
    const sessions = [0, 1, 2, 3].map((d) =>
      flatSession(`2026-01-0${d + 5}`, (i) => (i === 0 ? 100 : 100 * (1 + d / 100))),
    );
    const sigmas = noiseSigmas(sessions, 2);
    expect(sigmas[0]).toBeNull();
    expect(sigmas[1]).toBeNull();
    // Day 2 uses days 0 and 1: at minute 30 the moves were 0% and 1%.
    expect(sigmas[2]![30]).toBeCloseTo(0.005, 12);
    // Day 3 uses days 1 and 2 (1% and 2%), never its own move of 3%.
    expect(sigmas[3]![30]).toBeCloseTo(0.015, 12);
    // Minute 1 is the close of the opening bar, which was at the open price.
    expect(sigmas[3]![1]).toBeCloseTo(0, 12);
  });
});

describe("noiseBands", () => {
  it("anchors the upper band on the higher and the lower band on the lower of open and prior close", () => {
    const { upper, lower } = noiseBands(0.01, 100, 102, 1);
    expect(upper).toBeCloseTo(103.02, 10);
    expect(lower).toBeCloseTo(99, 10);
    expect(noiseBands(0.01, 100, 102, 1.5).upper).toBeCloseTo(102 * 1.015, 10);
  });
});

describe("targetPosition", () => {
  const base = { upper: 101, lower: 99, current: 0 as const, allowShorts: true };

  it("band_vwap needs the price beyond both the band and VWAP", () => {
    expect(targetPosition({ ...base, rule: "band_vwap", price: 102, vwap: 100 })).toBe(1);
    expect(targetPosition({ ...base, rule: "band_vwap", price: 102, vwap: 103 })).toBe(0);
    expect(targetPosition({ ...base, rule: "band_vwap", price: 98, vwap: 100 })).toBe(-1);
    expect(
      targetPosition({ ...base, rule: "band_vwap", price: 98, vwap: 100, allowShorts: false }),
    ).toBe(0);
    expect(targetPosition({ ...base, rule: "band_vwap", price: 100, vwap: 100, current: 1 })).toBe(
      0,
    );
  });

  it("opposite_band holds until the other band is crossed", () => {
    expect(
      targetPosition({ ...base, rule: "opposite_band", price: 100, vwap: 0, current: 1 }),
    ).toBe(1);
    expect(
      targetPosition({ ...base, rule: "opposite_band", price: 98.5, vwap: 0, current: 1 }),
    ).toBe(-1);
    expect(
      targetPosition({
        ...base,
        rule: "opposite_band",
        price: 98.5,
        vwap: 0,
        current: 1,
        allowShorts: false,
      }),
    ).toBe(0);
    expect(
      targetPosition({ ...base, rule: "opposite_band", price: 100, vwap: 0, current: -1 }),
    ).toBe(-1);
    expect(
      targetPosition({ ...base, rule: "opposite_band", price: 101.5, vwap: 0, current: -1 }),
    ).toBe(1);
  });
});

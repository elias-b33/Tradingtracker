/**
 * Small statistics toolkit: moments, the normal distribution, and the
 * Probabilistic / Deflated Sharpe Ratio from Bailey & López de Prado (2014),
 * "The Deflated Sharpe Ratio: Correcting for Selection Bias, Backtest
 * Overfitting and Non-Normality".
 */

const EULER_GAMMA = 0.5772156649015329;

export function mean(xs: readonly number[]): number {
  if (!xs.length) return 0;
  let sum = 0;
  for (const x of xs) sum += x;
  return sum / xs.length;
}

/** Sample standard deviation (n − 1). */
export function stdev(xs: readonly number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  let sum = 0;
  for (const x of xs) sum += (x - m) ** 2;
  return Math.sqrt(sum / (xs.length - 1));
}

export function variance(xs: readonly number[]): number {
  return stdev(xs) ** 2;
}

/** Population skewness (third standardized moment), as in the DSR paper. */
export function skewness(xs: readonly number[]): number {
  if (xs.length < 3) return 0;
  const m = mean(xs);
  let m2 = 0;
  let m3 = 0;
  for (const x of xs) {
    const d = x - m;
    m2 += d * d;
    m3 += d * d * d;
  }
  m2 /= xs.length;
  m3 /= xs.length;
  return m2 > 0 ? m3 / m2 ** 1.5 : 0;
}

/** Population kurtosis, NOT excess: a normal distribution gives 3. */
export function kurtosis(xs: readonly number[]): number {
  if (xs.length < 4) return 3;
  const m = mean(xs);
  let m2 = 0;
  let m4 = 0;
  for (const x of xs) {
    const d = x - m;
    m2 += d * d;
    m4 += d * d * d * d;
  }
  m2 /= xs.length;
  m4 /= xs.length;
  return m2 > 0 ? m4 / (m2 * m2) : 3;
}

/** Complementary error function, Numerical Recipes' Chebyshev fit (|error| < 1.2e-7). */
function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t *
                              (-1.13520398 +
                                t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? r : 2 - r;
}

/** Standard normal cumulative distribution function. */
export function normCdf(x: number): number {
  return 0.5 * erfc(-x / Math.SQRT2);
}

/** Inverse standard normal CDF (Acklam's rational approximation plus one Halley step). */
export function normInv(p: number): number {
  if (!(p > 0 && p < 1)) {
    if (p === 0) return -Infinity;
    if (p === 1) return Infinity;
    return Number.NaN;
  }
  const a = [
    -39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716,
    2.506628277459239,
  ];
  const b = [
    -54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972,
    -13.28068155288572,
  ];
  const c = [
    -0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734,
    4.374664141464968, 2.938163982698783,
  ];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const low = 0.02425;
  let x: number;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    x =
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p > 1 - low) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    x =
      -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else {
    const q = p - 0.5;
    const r = q * q;
    x =
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  // One Halley refinement step brings the error close to machine precision.
  const e = normCdf(x) - p;
  const u = e * Math.sqrt(2 * Math.PI) * Math.exp((x * x) / 2);
  return x - u / (1 + (x * u) / 2);
}

/** Per-period Sharpe ratio (mean / sample stdev), risk-free rate taken as zero. */
export function sharpe(returns: readonly number[]): number {
  const sd = stdev(returns);
  return sd > 0 ? mean(returns) / sd : 0;
}

/**
 * Probabilistic Sharpe Ratio: the probability that the true per-period Sharpe
 * exceeds `benchmark`, given the sample length, skewness and kurtosis.
 */
export function probabilisticSharpe(
  sr: number,
  observations: number,
  skew: number,
  kurt: number,
  benchmark = 0,
): number {
  if (observations < 2) return 0;
  const denom = 1 - skew * sr + ((kurt - 1) / 4) * sr * sr;
  if (!(denom > 0)) return 0;
  return normCdf(((sr - benchmark) * Math.sqrt(observations - 1)) / Math.sqrt(denom));
}

/**
 * Expected maximum per-period Sharpe among `trials` strategies with zero true
 * Sharpe, whose estimated Sharpes have variance `trialSharpeVariance`.
 */
export function expectedMaxSharpe(trials: number, trialSharpeVariance: number): number {
  if (trials <= 1 || !(trialSharpeVariance > 0)) return 0;
  return (
    Math.sqrt(trialSharpeVariance) *
    ((1 - EULER_GAMMA) * normInv(1 - 1 / trials) + EULER_GAMMA * normInv(1 - 1 / (trials * Math.E)))
  );
}

/**
 * Deflated Sharpe Ratio: the PSR measured against the Sharpe you would expect
 * from the best of `trials` worthless strategies. 0.95 or more is the bar.
 */
export function deflatedSharpe(input: {
  sr: number;
  observations: number;
  skew: number;
  kurt: number;
  trials: number;
  trialSharpeVariance: number;
}): { dsr: number; benchmark: number } {
  const benchmark = expectedMaxSharpe(input.trials, input.trialSharpeVariance);
  return {
    dsr: probabilisticSharpe(input.sr, input.observations, input.skew, input.kurt, benchmark),
    benchmark,
  };
}

/** Deterministic pseudo-random generator (mulberry32) for repeatable tests and demos. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal draw via Box-Muller from a uniform generator. */
export function gaussian(rand: () => number): number {
  let u = 0;
  while (u === 0) u = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

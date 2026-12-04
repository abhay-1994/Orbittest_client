// Tiny, generic, fixed-bucket latency histogram — O(1) memory and O(1) per-sample update
// regardless of how many samples are recorded. Needed because Surge (load testing) can generate
// far more samples than Beacon's bounded 600-entry ring buffer ever holds, so the full-sort +
// nearest-rank percentile approach in src/lib/beacon-metrics.ts's computeMetrics() (holds every
// sample, O(n log n) per computation) isn't viable here. Deliberately a separate, plain-JS module
// rather than sharing code with beacon.cjs's private LAT_EDGES histogram or beacon-metrics.ts's TS
// version — CJS (electron/lib) can't import a .ts module, and beacon.cjs's version is tuned to its
// own capture-specific concerns. The interpolation approach mirrors the one already proven in
// beacon-metrics.ts's histPercentile (approximate but monotonic).

const DEFAULT_EDGES = [10, 25, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000];

function createHistogram(edges = DEFAULT_EDGES) {
  return { edges, buckets: new Array(edges.length + 1).fill(0), count: 0, sum: 0, min: Infinity, max: 0 };
}

function bucketIndex(edges, value) {
  for (let i = 0; i < edges.length; i++) if (value < edges[i]) return i;
  return edges.length;
}

function record(hist, value) {
  const v = Math.max(0, Number(value) || 0);
  hist.buckets[bucketIndex(hist.edges, v)]++;
  hist.count++;
  hist.sum += v;
  if (v < hist.min) hist.min = v;
  if (v > hist.max) hist.max = v;
}

// Linear interpolation over the cumulative histogram, same approach as beacon-metrics.ts's
// histPercentile. When every recorded value is identical (including a single-sample histogram)
// this returns that exact value rather than an interpolated approximation.
function percentile(hist, p) {
  if (!hist.count) return 0;
  if (hist.min === hist.max) return hist.min;
  const target = (p / 100) * hist.count;
  let cumulative = 0;
  for (let i = 0; i < hist.buckets.length; i++) {
    const bucketCount = hist.buckets[i];
    const next = cumulative + bucketCount;
    if (next >= target) {
      const lo = i === 0 ? 0 : hist.edges[i - 1];
      const hi = i < hist.edges.length ? hist.edges[i] : Math.max(hist.max, lo);
      if (bucketCount === 0 || hi === lo) return lo;
      const frac = (target - cumulative) / bucketCount;
      return lo + frac * (hi - lo);
    }
    cumulative = next;
  }
  return hist.max;
}

function mean(hist) {
  return hist.count ? hist.sum / hist.count : 0;
}

module.exports = { createHistogram, record, percentile, mean, DEFAULT_EDGES };

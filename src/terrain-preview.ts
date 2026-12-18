import type { Config } from './config';
import { erosionControls } from './erosion';
import type { Terrain } from './terrain';

export interface TerrainRequest {
  config: Config;
  previewId?: string;
  interactive?: boolean;
  reference?: { id: number; config: Config };
}
export interface TerrainResponse { terrain?: Terrain; reference?: Terrain; error?: string }

export function interactiveConfig(config: Config, resolutionOverride?: number): Config {
  const tuning = config.erosionParameters;
  const hydraulic = config.erosion?.hydraulic;
  const eroding = Object.values(config.erosion ?? {}).some(Boolean);
  const resolution = resolutionOverride ?? Math.min(config.chunk.resolution, hydraulic ? 64 : eroding ? 40 : 56);
  const gridRatio = resolution / config.chunk.resolution;
  return {
    ...config,
    chunk: { ...config.chunk, resolution },
    erosionParameters: hydraulic && gridRatio < 1 ? {
      ...tuning,
      rainfall: (tuning?.rainfall ?? erosionControls.rainfall.value) * 0.8,
      // Keep distances close to their world-space size on a coarser grid.
      // The center of the brush still needs a cell for sub-cell radii.
      brushRadius: 1 + ((tuning?.brushRadius ?? erosionControls.brushRadius.value) - 1) * gridRatio,
      dropletSteps: Math.max(1, (tuning?.dropletSteps ?? erosionControls.dropletSteps.value) * gridRatio),
    } : tuning,
  };
}

// Use the coarse simulation only for its change from the same coarse baseline.
// Rendering that change on the original mesh retains detail and prevents a
// visible resolution drop at the start of a slider drag.
export function applyPreviewDelta(full: Terrain, reference: Terrain, draft: Terrain): Terrain {
  const n = full.chunk.resolution, m = draft.chunk.resolution;
  const stride = n + 1, coarseStride = m + 1;
  const index = new Uint16Array(stride);
  const fraction = new Float64Array(stride);
  for (let i = 0; i <= n; i++) {
    const position = i * m / n;
    index[i] = Math.min(m - 1, Math.floor(position));
    fraction[i] = position - index[i];
  }
  const heights = new Float64Array(full.heights.length);
  const slopes = new Float32Array(full.slopes.length);
  const baseHeights = full.baseHeights ? new Float64Array(full.heights.length) : undefined;
  const heightDelta = draft.heights.map((value, i) => value - reference.heights[i]);
  const slopeDelta = draft.slopes.map((value, i) => value - reference.slopes[i]);
  const referenceBase = reference.baseHeights ?? reference.heights;
  const baseDelta = baseHeights ? (draft.baseHeights ?? draft.heights).map((value, i) => value - referenceBase[i]) : undefined;

  const sample = (values: Float64Array | Float32Array, cell: number, x: number, z: number) => {
    const north = values[cell] * (1 - x) + values[cell + 1] * x;
    const south = values[cell + coarseStride] * (1 - x) + values[cell + coarseStride + 1] * x;
    return north * (1 - z) + south * z;
  };
  let min = Infinity, max = -Infinity, sum = 0, slopeSum = 0, maxSlope = 0, baseMin = Infinity;
  for (let z = 0; z <= n; z++) {
    for (let x = 0; x <= n; x++) {
      const i = z * stride + x;
      const cell = index[z] * coarseStride + index[x];
      const u = fraction[x], v = fraction[z];
      const height = full.heights[i] + sample(heightDelta, cell, u, v);
      const slope = Math.max(0, Math.min(90, full.slopes[i] + sample(slopeDelta, cell, u, v)));
      heights[i] = height;
      slopes[i] = slope;
      if (baseHeights && baseDelta && full.baseHeights) {
        baseHeights[i] = full.baseHeights[i] + sample(baseDelta, cell, u, v);
        baseMin = Math.min(baseMin, baseHeights[i]);
      }
      min = Math.min(min, height);
      max = Math.max(max, height);
      sum += height;
      slopeSum += slope;
      maxSlope = Math.max(maxSlope, slope);
    }
  }
  return {
    ...full, heights, slopes, baseHeights, baseMin: baseHeights ? baseMin : min,
    stats: { ...full.stats, min, max, mean: sum / heights.length, maxSlope,
      meanSlope: slopeSum / slopes.length, milliseconds: draft.stats.milliseconds },
  };
}

// Briefly reconcile the approximate surface with the exact result. Both
// surfaces already use the same mesh, so no geometry needs to be swapped.
export function blendPreviewToExact(from: Terrain, to: Terrain, t: number): Terrain {
  const mix = (a: number, b: number) => a + (b - a) * t;
  const heights = from.heights.map((height, i) => mix(height, to.heights[i]));
  const slopes = from.slopes.map((slope, i) => mix(slope, to.slopes[i]));
  const sourceBase = from.baseHeights ?? from.heights, targetBase = to.baseHeights ?? to.heights;
  const baseHeights = from.baseHeights || to.baseHeights ? sourceBase.map((height, i) => mix(height, targetBase[i])) : undefined;
  let min = Infinity, max = -Infinity, sum = 0, maxSlope = 0, slopeSum = 0, baseMin = Infinity;
  for (let i = 0; i < heights.length; i++) {
    min = Math.min(min, heights[i]);
    max = Math.max(max, heights[i]);
    sum += heights[i];
    maxSlope = Math.max(maxSlope, slopes[i]);
    slopeSum += slopes[i];
    baseMin = Math.min(baseMin, baseHeights?.[i] ?? heights[i]);
  }
  return {
    ...to, heights, slopes, baseHeights, baseMin,
    stats: { ...to.stats, min, max, mean: sum / heights.length, maxSlope, meanSlope: slopeSum / slopes.length },
  };
}

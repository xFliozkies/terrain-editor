import type { Chunk, Config } from './config';
import { erodeHeightmap, hasActiveErosion, type ErosionParameters, type ErosionSettings } from './erosion';

export function generateTerrain(chunk: Chunk, evaluate: (x: number, z: number) => number, erosion?: ErosionSettings, tuning?: ErosionParameters) {
  const start = performance.now();
  const segments = chunk.resolution;
  const stride = segments + 1;
  const count = stride ** 2;
  const heights = new Float64Array(count);
  const slopes = new Float32Array(count);
  let min = Infinity, max = -Infinity, sum = 0, maxSlope = 0, slopeSum = 0;
  const dx = Math.min(0.01, chunk.width / segments / 4);
  const dz = Math.min(0.01, chunk.length / segments / 4);
  function sample(x: number, z: number) {
    try {
      const y = evaluate(x, z);
      if (!Number.isFinite(y) || Math.abs(y) > 1e12) throw new Error('Elevation must be finite and within ±10¹²');
      return y;
    } catch (error) {
      throw new Error(`${(error as Error).message} at x=${x.toFixed(4)}, z=${z.toFixed(4)}.`);
    }
  }
  function derivative(ax: number, az: number, bx: number, bz: number, step: number, center: number) {
    let a = NaN, b = NaN;
    try { a = sample(ax, az); } catch { /* Try a one-sided derivative at the domain boundary. */ }
    try { b = sample(bx, bz); } catch { /* Try the opposite direction. */ }
    if (Number.isFinite(a) && Number.isFinite(b)) return (b - a) / (2 * step);
    if (Number.isFinite(b)) return (b - center) / step;
    if (Number.isFinite(a)) return (center - a) / step;
    return NaN;
  }
  const coordinate = (tile: number, span: number, i: number) => i === segments ? (tile + 1) * span : tile * span + i * span / segments;
  const region = erosion && hasActiveErosion(erosion, tuning) ? buildErosionRegion(chunk, sample, erosion, tuning) : undefined;
  const baseHeights = region ? new Float64Array(count) : undefined;
  let baseMin = Infinity;
  for (let j = 0; j <= segments; j++) {
    const z = coordinate(chunk.z, chunk.length, j);
    for (let i = 0; i <= segments; i++) {
      const x = coordinate(chunk.x, chunk.width, i);
      const index = j * stride + i;
      const regionX = i + (region?.offsetX ?? 0), regionZ = j + (region?.offsetZ ?? 0);
      const regionIndex = region ? regionZ * region.size + regionX : 0;
      const y = region ? region.heights[regionIndex] : sample(x, z);
      const baseHeight = region ? region.base[regionIndex] : y;
      if (baseHeights) baseHeights[index] = baseHeight;
      baseMin = Math.min(baseMin, baseHeight);
      const regionInterior = region && regionX > 0 && regionX < region.size - 1 && regionZ > 0 && regionZ < region.size - 1;
      let gx: number, gz: number;
      if (regionInterior) {
        gx = (region.heights[regionIndex + 1] - region.heights[regionIndex - 1]) / (2 * region.dx);
        gz = (region.heights[regionIndex + region.size] - region.heights[regionIndex - region.size]) / (2 * region.dz);
      } else {
        gx = derivative(x - dx, z, x + dx, z, dx, y);
        gz = derivative(x, z - dz, x, z + dz, dz, y);
      }
      if (!Number.isFinite(gx) || !Number.isFinite(gz)) {
        throw new Error(`Slope is undefined at x=${x.toFixed(4)}, z=${z.toFixed(4)}.`);
      }
      const slope = Math.atan(Math.hypot(gx, gz)) * 180 / Math.PI;
      heights[index] = y;
      slopes[index] = slope;
      min = Math.min(min, y);
      max = Math.max(max, y);
      sum += y;
      maxSlope = Math.max(maxSlope, slope);
      slopeSum += slope;
    }
  }
  return { chunk, heights, baseHeights, baseMin, slopes, stats: { min, max, mean: sum / count, maxSlope, meanSlope: slopeSum / count, vertices: count, triangles: segments ** 2 * 2, milliseconds: performance.now() - start } };
}
export type Terrain = ReturnType<typeof generateTerrain> & Pick<Config, "surfaceStyle" | "surfaceColors" | "layerColors">;

// Simulate four chunks together. At boundaries between regions, taper only the
// erosion delta to zero so independently generated neighbors still share edges.
function buildErosionRegion(chunk: Chunk, sample: (x: number, z: number) => number, erosion: ErosionSettings, tuning?: ErosionParameters) {
  const n = chunk.resolution, size = 2 * n + 1;
  const originX = Math.floor(chunk.x / 2) * 2, originZ = Math.floor(chunk.z / 2) * 2;
  const dx = chunk.width / n, dz = chunk.length / n;
  const offsetX = (chunk.x - originX) * n, offsetZ = (chunk.z - originZ) * n;
  const coordinate = (origin: number, span: number, i: number) =>
    (origin + Math.floor(i / n)) * span + (i % n) * span / n;
  const base = new Float64Array(size ** 2);
  for (let j = 0; j < size; j++) {
    const z = coordinate(originZ, chunk.length, j);
    for (let i = 0; i < size; i++) base[j * size + i] = sample(coordinate(originX, chunk.width, i), z);
  }
  const heights = base.slice();
  const seed = chunk.seed ^ Math.imul(originX, 73856093) ^ Math.imul(originZ, 19349663);
  erodeHeightmap({ heights, size, dx, dz }, erosion, seed, tuning);
  const fadeWidth = Math.min(16, Math.max(2, Math.floor(n / 4)));
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const index = j * size + i;
      const edge = Math.min(i, j, size - 1 - i, size - 1 - j);
      const t = Math.min(1, edge / fadeWidth);
      heights[index] = edge === 0 ? base[index] : base[index] + (heights[index] - base[index]) * t * t * (3 - 2 * t);
      if (!Number.isFinite(heights[index])) throw new Error('Erosion produced a non-finite elevation.');
    }
  }
  return { heights, base, size, dx, dz, offsetX, offsetZ };
}

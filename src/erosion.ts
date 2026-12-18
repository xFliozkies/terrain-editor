export const erosionMethods = {
  hydraulic: { label: 'Hydraulic', description: 'Rain droplets carve channels and deposit sediment.' },
  thermal: { label: 'Thermal', description: 'Loose material slides down steep slopes.' },
  streamPower: { label: 'Stream power', description: 'Concentrated runoff cuts into downhill routes.' },
};
export type ErosionMethod = keyof typeof erosionMethods;
export type ErosionSettings = Partial<Record<ErosionMethod, boolean>>;
export const erosionControls = {
  rainfall: { label: 'Droplets per cell', value: 1.5, min: 0.25, max: 4, step: 0.25 },
  brushRadius: { label: 'Brush radius (cells)', value: 3, min: 2, max: 5, step: 1 },
  dropletSteps: { label: 'Max droplet steps', value: 30, min: 10, max: 96, step: 1 },
  pickup: { label: 'Sediment pickup', value: 0.2, min: 0, max: 1, step: 0.05 },
  deposition: { label: 'Sediment deposition', value: 0.3, min: 0, max: 1, step: 0.05 },
  settlingPasses: { label: 'Sediment smoothing passes', value: 0, min: 0, max: 6, step: 1 },
  hydraulicDepth: { label: 'Hydraulic cut limit (m)', value: 5, min: 0, max: 40, step: 0.5 },
  thermalPasses: { label: 'Thermal passes', value: 24, min: 1, max: 48, step: 1 },
  talusAngle: { label: 'Talus angle (°)', value: 30, min: 0, max: 85, step: 1 },
  thermalRate: { label: 'Material transfer', value: 0.25, min: 0, max: 0.5, step: 0.05 },
  streamPasses: { label: 'Stream passes', value: 8, min: 1, max: 24, step: 1 },
  incision: { label: 'Incision strength', value: 0.04, min: 0, max: 0.25, step: 0.005 },
  streamDepth: { label: 'Stream cut limit (m)', value: 4, min: 0, max: 40, step: 0.5 },
};
export type ErosionControl = keyof typeof erosionControls;
export type ErosionParameters = Partial<Record<ErosionControl, number>>;
export const controlsByMethod = {
  hydraulic: ['rainfall', 'brushRadius', 'dropletSteps', 'pickup', 'deposition', 'hydraulicDepth', 'settlingPasses'],
  thermal: ['thermalPasses', 'talusAngle', 'thermalRate'],
  streamPower: ['streamPasses', 'incision', 'streamDepth'],
} satisfies Record<ErosionMethod, ErosionControl[]>;
const valueOf = (settings: ErosionParameters, key: ErosionControl) => settings[key] ?? erosionControls[key].value;

export function hasActiveErosion(settings?: ErosionSettings, tuning: ErosionParameters = {}) {
  return !!((settings?.hydraulic && valueOf(tuning, 'pickup') && valueOf(tuning, 'hydraulicDepth'))
    || (settings?.thermal && valueOf(tuning, 'thermalRate'))
    || (settings?.streamPower && valueOf(tuning, 'incision') && valueOf(tuning, 'streamDepth')));
}

interface Grid { heights: Float64Array; size: number; dx: number; dz: number }

function hydraulic({ heights, size, dx, dz }: Grid, seed: number, tuning: ErosionParameters) {
  const pickup = valueOf(tuning, 'pickup'), deposition = valueOf(tuning, 'deposition');
  const maxDepth = valueOf(tuning, 'hydraulicDepth');
  if (!pickup || !maxDepth) return;
  const initial = heights.slice();
  let state = seed | 0;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const radius = valueOf(tuning, 'brushRadius');
  const lifetime = valueOf(tuning, 'dropletSteps');
  const wholeSteps = Math.floor(lifetime), extraStep = lifetime - wholeSteps;
  const brushExtent = Math.floor(radius);
  const brush: { x: number; z: number; offset: number; weight: number }[] = [];
  for (let z = -brushExtent; z <= brushExtent; z++) {
    for (let x = -brushExtent; x <= brushExtent; x++) {
      const weight = 1 - Math.hypot(x, z) / radius;
      if (weight > 0) brush.push({ x, z, offset: z * size + x, weight });
    }
  }
  const brushWeight = brush.reduce((sum, point) => sum + point.weight, 0);
  const step = Math.min(dx, dz);
  const droplets = Math.min(230000, Math.round((size - 1) ** 2 * valueOf(tuning, 'rainfall')));
  const cell = { index: 0, ix: 0, iz: 0, u: 0, v: 0, height: 0, gx: 0, gz: 0 };
  function sample(x: number, z: number, gradient = false) {
    const ix = Math.floor(x), iz = Math.floor(z);
    const index = iz * size + ix, u = x - ix, v = z - iz;
    const nw = heights[index], ne = heights[index + 1], sw = heights[index + size], se = heights[index + size + 1];
    const north = nw + (ne - nw) * u, south = sw + (se - sw) * u;
    const height = north + (south - north) * v;
    if (gradient) {
      cell.index = index;
      cell.ix = ix;
      cell.iz = iz;
      cell.u = u;
      cell.v = v;
      cell.height = height;
      cell.gx = ((ne - nw) * (1 - v) + (se - sw) * v) / dx;
      cell.gz = (south - north) / dz;
    }
    return height;
  }
  function depositAt(index: number, amount: number) {
    if (amount === 0) return 0;
    const x = index % size, z = Math.floor(index / size);
    let rim = -Infinity;
    if (x > 0) rim = Math.max(rim, heights[index - 1]);
    if (x < size - 1) rim = Math.max(rim, heights[index + 1]);
    if (z > 0) rim = Math.max(rim, heights[index - size]);
    if (z < size - 1) rim = Math.max(rim, heights[index + size]);
    // Sediment can fill a low point up to its neighboring surface. Any excess
    // remains suspended instead of accumulating on a single vertex.
    return Math.min(amount, Math.max(0, rim - heights[index]));
  }
  function deposit({ index, u, v }: typeof cell, amount: number) {
    if (amount === 0) return 0;
    const east = index + 1, south = index + size, southeast = south + 1;
    const nw = depositAt(index, amount * (1 - u) * (1 - v));
    const ne = depositAt(east, amount * u * (1 - v));
    const sw = depositAt(south, amount * (1 - u) * v);
    const se = depositAt(southeast, amount * u * v);
    heights[index] += nw;
    heights[east] += ne;
    heights[south] += sw;
    heights[southeast] += se;
    return nw + ne + sw + se;
  }
  for (let drop = 0; drop < droplets; drop++) {
    let x = random() * (size - 1), z = random() * (size - 1);
    let vx = 0, vz = 0, speed = 1, water = 1, sediment = 0;
    // Fractional preview lifetimes distribute the extra step without changing rainfall.
    const steps = wholeSteps + Number(extraStep > 0 && (Math.imul(drop, 0x9e3779b9) >>> 0) / 4294967296 < extraStep);
    for (let age = 0; age < steps; age++) {
      sample(x, z, true);
      vx = 0.05 * vx - 0.95 * cell.gx;
      vz = 0.05 * vz - 0.95 * cell.gz;
      const norm = Math.hypot(vx, vz);
      if (norm === 0 || water < 0.05) {
        deposit(cell, sediment * deposition);
        break;
      }
      vx /= norm;
      vz /= norm;
      const nextX = x + vx * step / dx, nextZ = z + vz * step / dz;
      if (nextX < 0 || nextZ < 0 || nextX >= size - 1 || nextZ >= size - 1) break;
      const rise = sample(nextX, nextZ) - cell.height;
      const capacity = Math.max(-rise * speed * water * 4, 0.01);
      if (rise > 0 || sediment > capacity) {
        const amount = rise > 0 ? Math.min(rise, sediment) * deposition : (sediment - capacity) * deposition;
        sediment = Math.max(0, sediment - deposit(cell, amount));
      } else {
        const amount = Math.min((capacity - sediment) * pickup, -rise);
        const { ix, iz } = cell;
        const interior = ix >= radius && iz >= radius && ix < size - radius && iz < size - radius;
        for (const point of brush) {
          if (!interior && (ix + point.x < 0 || iz + point.z < 0 || ix + point.x >= size || iz + point.z >= size)) continue;
          const index = cell.index + point.offset;
          const remaining = Math.max(0, heights[index] - initial[index] + maxDepth);
          const removed = Math.min(remaining, amount * point.weight / brushWeight);
          heights[index] -= removed;
          sediment += removed;
        }
      }
      speed = Math.sqrt(Math.max(0, speed ** 2 - rise * 4));
      water *= 0.99;
      x = nextX;
      z = nextZ;
      if (age === steps - 1) {
        sample(x, z, true);
        deposit(cell, sediment * deposition);
      }
    }
  }
  const settlingPasses = valueOf(tuning, 'settlingPasses');
  if (settlingPasses) smoothHydraulicDelta(heights, initial, size, maxDepth, settlingPasses);
}

// Blend the simulated changes while preserving the structure of the base terrain.
function smoothHydraulicDelta(heights: Float64Array, initial: Float64Array, size: number, maxDepth: number, passes: number) {
  let delta = heights.map((height, i) => height - initial[i]);
  let next = delta.slice();
  for (let pass = 0; pass < passes; pass++) {
    for (let z = 1; z < size - 1; z++) {
      for (let x = 1; x < size - 1; x++) {
        const i = z * size + x;
        next[i] = 0.5 * delta[i] + 0.125 * (delta[i - 1] + delta[i + 1] + delta[i - size] + delta[i + size]);
      }
    }
    [delta, next] = [next, delta];
  }
  for (let i = 0; i < heights.length; i++) heights[i] = initial[i] + Math.max(-maxDepth, delta[i]);
}

function neighbors({ size, dx, dz }: Grid) {
  return [-1, 0, 1].flatMap(z => [-1, 0, 1].filter(x => x || z).map(x =>
    ({ offset: z * size + x, distance: Math.hypot(x * dx, z * dz) })));
}

function thermal(grid: Grid, tuning: ErosionParameters) {
  const { heights, size } = grid;
  const adjacent = neighbors(grid);
  const change = new Float64Array(heights.length);
  const talus = Math.tan(valueOf(tuning, 'talusAngle') * Math.PI / 180);
  const passes = valueOf(tuning, 'thermalPasses'), rate = valueOf(tuning, 'thermalRate');
  if (!rate) return;
  for (let pass = 0; pass < passes; pass++) {
    change.fill(0);
    for (let z = 1; z < size - 1; z++) {
      for (let x = 1; x < size - 1; x++) {
        const i = z * size + x;
        let excess = 0, target = i;
        for (const { offset, distance } of adjacent) {
          const instability = heights[i] - heights[i + offset] - distance * talus;
          if (instability > excess) {
            excess = instability;
            target = i + offset;
          }
        }
        const moved = excess * rate;
        change[i] -= moved;
        change[target] += moved;
      }
    }
    for (let i = 0; i < heights.length; i++) heights[i] += change[i];
  }
}

function streamPower(grid: Grid, tuning: ErosionParameters) {
  const { heights, size, dx, dz } = grid;
  const strength = valueOf(tuning, 'incision'), maxDepth = valueOf(tuning, 'streamDepth');
  if (!strength || !maxDepth) return;
  const passes = valueOf(tuning, 'streamPasses');
  const adjacent = neighbors(grid);
  const initial = heights.slice();
  const area = new Float64Array(heights.length);
  const cut = new Float64Array(heights.length);
  const order = Int32Array.from(heights, (_, i) => i);
  const weights = new Float64Array(adjacent.length);
  for (let pass = 0; pass < passes; pass++) {
    area.fill(dx * dz);
    cut.fill(0);
    order.sort((a, b) => heights[b] - heights[a] || a - b);
    for (const i of order) {
      const x = i % size, z = Math.floor(i / size);
      if (x === 0 || z === 0 || x === size - 1 || z === size - 1) continue;
      let total = 0, steepest = 0, drop = 0;
      for (let k = 0; k < adjacent.length; k++) {
        const { offset, distance } = adjacent[k];
        const fall = Math.max(0, heights[i] - heights[i + offset]);
        const slope = fall / distance;
        weights[k] = slope ** 2;
        total += weights[k];
        if (slope > steepest) { steepest = slope; drop = fall; }
      }
      if (total === 0) continue;
      for (let k = 0; k < adjacent.length; k++) area[i + adjacent[k].offset] += area[i] * weights[k] / total;
      cut[i] = Math.min(drop * 0.25, strength * Math.sqrt(area[i]) * steepest);
    }
    // Blend nearby incision to avoid isolated one-cell trenches.
    for (let z = 1; z < size - 1; z++) {
      for (let x = 1; x < size - 1; x++) {
        const i = z * size + x;
        const surrounding = (cut[i - 1] + cut[i + 1] + cut[i - size] + cut[i + size]) / 4;
        heights[i] = Math.max(initial[i] - maxDepth, heights[i] - (0.8 * cut[i] + 0.2 * surrounding));
      }
    }
  }
}

export function erodeHeightmap(grid: Grid, settings: ErosionSettings, seed: number, tuning: ErosionParameters = {}) {
  if (settings.hydraulic) hydraulic(grid, seed, tuning);
  if (settings.thermal) thermal(grid, tuning);
  if (settings.streamPower) streamPower(grid, tuning);
}

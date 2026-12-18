import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultChunk, loadConfig, parseConfig, presets, saveConfig, type Config } from '../src/config';
import { compile } from '../src/math';
import { generateTerrain } from '../src/terrain';

const config = (expression: string): Config => ({ chunk: { ...defaultChunk, resolution: 8 }, functions: [], parameters: [], expression });
test('evaluates safe expressions with precedence, coordinates, and built-ins', () => {
  assert.equal(compile(config('-2^2 + 2^3^2 + x * z + 2^-2'))(2, 3), 514.25);
  assert.equal(compile(config('clamp(lerp(0, 20, .5), 3, 8) + smoothstep(0, 1, .5)'))(0, 0), 8.5);
  assert.equal(compile(config('abs(-1) + sqrt(4) + floor(1.9) + ceil(1.1) + round(2.5) + max(1,2,3) - min(1,2) + pow(3,2) + log(exp(1))'))(0, 0), 21);
  for (const expression of ['globalThis.alert(1)', 'x.constructor', 'sin(1, 2)', '1 +', 'x = 3', 'toString()']) {
    assert.throws(() => compile(config(expression)));
  }
  for (const expression of ['1 / 0', 'sqrt(-1)', 'exp(9999)', 'min(1 / 0, 0)']) {
    assert.throws(() => compile(config(expression))(0, 0), /non-finite/);
  }
});
test('uses live parameter values, nested definitions, and independent previews', () => {
  const project = config('detail(x, z) + 1');
  project.parameters = [{ id: 'amp', name: 'amp', min: 0, max: 10, step: 1, value: 2 }];
  project.functions = [{ id: 'a', name: 'base', expression: 'amp * x' }, { id: 'b', name: 'detail', expression: 'base(z, x) * 2' }];
  assert.equal(compile(project)(4, 3), 13);
  assert.equal(compile(project, 'a')(4, 3), 8);
  project.parameters[0].value = 5;
  assert.equal(generateTerrain(project.chunk, compile(project)).stats.min, 1);
  assert.equal(compile(project)(4, 3), 31);
  project.expression = 'unknown';
  assert.equal(compile(project, 'a')(4, 3), 20);
  project.functions[0].expression = 'detail(x, z)';
  assert.throws(() => compile(project, 'a'), /Circular dependency: base → detail → base/);
});
test('noise is seeded and bounded across all built-in families', () => {
  for (const [expression, min] of [['perlin(x,z)', -1], ['simplex(x,z)', -1], ['fbm(x,z,4)', -1], ['ridged(x,z,4)', 0]] as const) {
    const project = config(expression);
    const first = compile(project);
    const second = compile(project);
    const changed = compile({ ...project, chunk: { ...project.chunk, seed: 2026 } });
    let different = false;
    for (let i = 0; i < 100; i++) {
      const x = i / 37, z = -i / 49;
      const value = first(x, z);
      assert.ok(value >= min && value <= 1);
      assert.equal(value, second(x, z));
      different ||= value !== changed(x, z);
    }
    assert.equal(different, true);
  }
});
test('samples both shared boundaries exactly and measures real gradients at any visual scale', () => {
  const project = config('4 * simplex(x/31, z/17) + x/3');
  const fn = compile(project);
  const chunk = { ...project.chunk, width: 73, length: 91, x: -3, z: 4 };
  const run = generateTerrain(chunk, fn);
  const east = generateTerrain({ ...chunk, x: chunk.x + 1 }, fn);
  const south = generateTerrain({ ...chunk, z: chunk.z + 1 }, fn);
  const n = chunk.resolution, stride = n + 1;
  for (let i = 0; i <= n; i++) {
    assert.equal(run.heights[i * stride + n], east.heights[i * stride]);
    assert.equal(run.heights[n * stride + i], south.heights[i]);
    assert.equal(run.slopes[i * stride + n], east.slopes[i * stride]);
    assert.equal(run.slopes[n * stride + i], south.slopes[i]);
  }
  const plane = (x: number, z: number) => 3 * x + 4 * z;
  const terrain = generateTerrain(project.chunk, plane);
  const scaled = generateTerrain({ ...project.chunk, scale: 10 }, plane);
  const { milliseconds, ...stats } = terrain.stats;
  const { milliseconds: scaledTime, ...scaledStats } = scaled.stats;
  assert.ok(milliseconds >= 0 && scaledTime >= 0);
  assert.deepEqual(stats, scaledStats);
  assert.equal(stats.vertices, 81);
  assert.equal(stats.triangles, 128);
  assert.equal(stats.min, 0);
  assert.equal(stats.max, 896);
  assert.equal(stats.mean, 448);
  assert.ok(Math.abs(stats.meanSlope - Math.atan(5) * 180 / Math.PI) < 1e-8);
  assert.throws(() => generateTerrain(project.chunk, () => NaN), /x=0.0000, z=0.0000/);
  assert.doesNotThrow(() => generateTerrain(project.chunk, x => Math.sqrt(x)));
});
test('all presets generate terrain and round trip with browser storage and JSON', () => {
  const data = new Map<string, string>();
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
  assert.throws(() => loadConfig(storage), /No configuration/);
  for (const project of Object.values(presets)) {
    assert.doesNotThrow(() => generateTerrain({ ...project.chunk, resolution: 8 }, compile(project)));
    saveConfig(storage, project);
    assert.deepEqual(loadConfig(storage), project);
    assert.deepEqual(parseConfig(JSON.stringify(project)), project);
  }
  assert.throws(() => parseConfig('{}'), /Expected a Terrain Lab configuration/);
  assert.throws(() => parseConfig(JSON.stringify({ ...presets['Alpine Ridge'], chunk: { ...defaultChunk, resolution: 999 } })), /Invalid chunk setting/);
});

test('each Fractal Terrain preset slider affects the preview', () => {
  const project = presets['Fractal Terrain'];
  const sample = (settings: Config) => {
    const evaluate = compile(settings);
    return [[17, 29], [65, 98], [113, 37]].map(([x, z]) => evaluate(x, z));
  };
  const original = sample(project);
  assert.deepEqual(original, sample({ ...project, expression: '32 * fbm(x / 52, z / 52, 6)' }));
  for (const control of project.parameters) {
    const changed = { ...project, parameters: project.parameters.map(p => p === control ? { ...p, value: p.min } : p) };
    assert.notDeepEqual(sample(changed), original, control.name);
  }
});

test('erosion toggles change fractal heights deterministically and preserve boundaries', () => {
  const project = presets['Fractal Terrain'];
  const chunk = { ...project.chunk, resolution: 16, width: 65, length: 47 };
  const fn = compile(project);
  const original = generateTerrain(chunk, fn);
  assert.deepEqual(generateTerrain(chunk, fn, { hydraulic: false }).heights, original.heights);

  for (const method of ['hydraulic', 'thermal', 'streamPower'] as const) {
    const settings = { [method]: true };
    const changed = generateTerrain(chunk, fn, settings);
    assert.notDeepEqual(changed.heights, original.heights, method);
    assert.deepEqual(generateTerrain(chunk, fn, settings).heights, changed.heights, method);
    assert.ok(changed.heights.every(Number.isFinite) && changed.slopes.every(Number.isFinite));
    assert.equal(changed.stats.min, Math.min(...changed.heights));
    assert.equal(changed.stats.max, Math.max(...changed.heights));
    assert.deepEqual(generateTerrain({ ...chunk, scale: 3 }, fn, settings).slopes, changed.slopes);
  }

  const erosion = { hydraulic: true, thermal: true, streamPower: true };
  const center = generateTerrain(chunk, fn, erosion);
  const west = generateTerrain({ ...chunk, x: -1 }, fn, erosion);
  const east = generateTerrain({ ...chunk, x: 1 }, fn, erosion);
  const south = generateTerrain({ ...chunk, z: 1 }, fn, erosion);
  const north = generateTerrain({ ...chunk, z: -1 }, fn, erosion);
  const n = chunk.resolution, stride = n + 1;
  for (const field of ['heights', 'slopes'] as const) {
    for (let i = 0; i <= n; i++) {
      assert.equal(center[field][i * stride], west[field][i * stride + n]);
      assert.equal(center[field][i * stride + n], east[field][i * stride]);
      assert.equal(center[field][i], north[field][n * stride + i]);
      assert.equal(center[field][n * stride + i], south[field][i]);
    }
  }
  const json = JSON.stringify({ ...project, erosion });
  assert.deepEqual(parseConfig(json).erosion, erosion);
  assert.throws(() => parseConfig(JSON.stringify({ ...project, erosion: { hydraulic: 'yes' } })), /Invalid erosion settings/);
});

test('erosion tuning preserves the original strata datum and bounds incision', () => {
  const project = presets['Fractal Terrain'];
  const evaluate = compile(project);
  const baseline = generateTerrain(project.chunk, evaluate);
  for (const [method, control] of [['hydraulic', 'hydraulicDepth'], ['streamPower', 'streamDepth']] as const) {
    const settings = { [method]: true };
    const tuning = { [control]: 2 };
    const shallow = generateTerrain(project.chunk, evaluate, settings, tuning);
    assert.equal(shallow.baseMin, baseline.stats.min);
    assert.deepEqual(shallow.baseHeights, baseline.heights);
    assert.ok(shallow.heights.every((height, i) => height >= baseline.heights[i] - 2 - 1e-9));
    assert.notDeepEqual(shallow.heights, baseline.heights);
    assert.deepEqual(generateTerrain(project.chunk, evaluate, settings, { [control]: 0 }).heights, baseline.heights);
    assert.deepEqual(generateTerrain(project.chunk, evaluate, settings, { [control]: 0 }).slopes, baseline.slopes);
    assert.deepEqual(parseConfig(JSON.stringify({ ...project, erosion: settings, erosionParameters: tuning })).erosionParameters, tuning);
  }
  assert.throws(() => parseConfig(JSON.stringify({ ...project, erosionParameters: { thermalPasses: 4.5 } })), /Invalid erosion parameter/);
});

test('the Hydraulic Mountains preset adds tunable, bounded fine detail', () => {
  const project = presets['Hydraulic Mountains'];
  const chunk = { ...project.chunk, resolution: 32 };
  const evaluate = compile(project);
  const baseline = generateTerrain(chunk, evaluate);
  const eroded = generateTerrain(chunk, evaluate, project.erosion, project.erosionParameters);
  const unsmoothed = generateTerrain(chunk, evaluate, project.erosion, { ...project.erosionParameters, settlingPasses: 0 });
  assert.deepEqual(eroded.baseHeights, baseline.heights);
  assert.notDeepEqual(eroded.heights, baseline.heights);
  assert.notDeepEqual(eroded.heights, unsmoothed.heights);
  assert.ok(eroded.heights.every((height, i) =>
    height >= baseline.heights[i] - project.erosionParameters.hydraulicDepth - 1e-9));
});

test('interactive terrain previews reduce work without changing saved settings', async () => {
  const { interactiveConfig } = await import('../src/terrain-preview');
  const hydraulic = presets['Hydraulic Mountains'];
  const original = structuredClone(hydraulic);
  const preview = interactiveConfig(hydraulic);
  assert.equal(preview.chunk.resolution, 64);
  assert.equal(preview.erosionParameters?.rainfall, hydraulic.erosionParameters.rainfall * 0.8);
  assert.equal(preview.erosionParameters?.hydraulicDepth, hydraulic.erosionParameters.hydraulicDepth);
  assert.deepEqual(hydraulic, original);
  const alpine = presets['Alpine Ridge'];
  assert.equal(interactiveConfig(alpine).chunk.resolution, 56);
  assert.equal(interactiveConfig({ ...alpine, chunk: { ...alpine.chunk, resolution: 16 } }).chunk.resolution, 16);
});

test('live previews preserve detailed topology and land exactly on their anchor', async () => {
  const { applyPreviewDelta, interactiveConfig } = await import('../src/terrain-preview');
  const project = { ...presets['Hydraulic Mountains'], chunk: { ...presets['Hydraulic Mountains'].chunk, resolution: 80 } };
  const evaluate = compile(project);
  const full = generateTerrain(project.chunk, evaluate, project.erosion, project.erosionParameters);
  const coarse = interactiveConfig(project);
  const reference = generateTerrain(coarse.chunk, evaluate, coarse.erosion, coarse.erosionParameters);
  const settled = applyPreviewDelta(full, reference, reference);
  assert.equal(settled.chunk.resolution, 80);
  assert.deepEqual(settled.heights, full.heights);
  assert.deepEqual(settled.slopes, full.slopes);
  assert.deepEqual(settled.baseHeights, full.baseHeights);
  const draft = generateTerrain(coarse.chunk, evaluate, coarse.erosion, { ...coarse.erosionParameters, pickup: 0.6 });
  const adjusted = applyPreviewDelta(full, reference, draft);
  assert.equal(adjusted.stats.vertices, full.stats.vertices);
  assert.notDeepEqual(adjusted.heights, full.heights);
  assert.deepEqual(adjusted.baseHeights, full.baseHeights);
});

test('slider refinement interpolates the same mesh between preview and exact terrain', async () => {
  const { blendPreviewToExact } = await import('../src/terrain-preview');
  const { chunk } = config('0');
  const start = generateTerrain(chunk, () => 2);
  const finish = generateTerrain(chunk, () => 6);
  const midpoint = blendPreviewToExact(start, finish, 0.5);
  assert.ok(midpoint.heights.every(height => height === 4));
  assert.equal(midpoint.stats.min, 4);
  assert.equal(midpoint.stats.mean, 4);
  assert.equal(midpoint.stats.vertices, finish.stats.vertices);
  assert.equal(midpoint.baseMin, 4);
  assert.ok(finish.heights.every(height => height === 6));
});

test('hydraulic sediment fills low points without creating spikes on Fractal Terrain', () => {
  const project = presets['Fractal Terrain'];
  const evaluate = compile(project);
  const original = generateTerrain(project.chunk, evaluate);
  const eroded = generateTerrain(project.chunk, evaluate, { hydraulic: true });
  assert.ok(eroded.stats.max < original.stats.max);
  assert.ok(eroded.stats.maxSlope <= original.stats.maxSlope + 1e-8);
  assert.ok(eroded.heights.some((height, i) => height > original.heights[i] + 0.5));
  const withoutDeposition = generateTerrain(project.chunk, evaluate, { hydraulic: true }, { deposition: 0 });
  assert.ok(withoutDeposition.heights.every((height, i) => height <= original.heights[i]));
});

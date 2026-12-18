import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

async function loadEngine(directory) {
  const load = name => import(pathToFileURL(resolve(directory, 'src', `${name}.ts`)).href);
  const [{ presets }, { compile }, { generateTerrain }] = await Promise.all([
    load('config'), load('math'), load('terrain'),
  ]);
  return { presets, compile, generateTerrain };
}

const [baselineDirectory, optimizedDirectory = '.'] = process.argv.slice(2);
if (!baselineDirectory) {
  throw new Error('Usage: node --import tsx tools/benchmark-terrain.mjs BASELINE_DIRECTORY [OPTIMIZED_DIRECTORY]');
}
const [baseline, optimized] = await Promise.all([loadEngine(baselineDirectory), loadEngine(optimizedDirectory)]);
const presets = baseline.presets;
const fractal = presets['Fractal Terrain'];
const cases = [
  ['Alpine 128', presets['Alpine Ridge']],
  ['Fractal 256', { ...fractal, chunk: { ...fractal.chunk, resolution: 256 } }],
  ['Hydraulic 320', presets['Hydraulic Mountains']],
  ['All erosion 128', { ...fractal, erosion: { hydraulic: true, thermal: true, streamPower: true } }],
];
for (const [name, config] of cases) {
  const times = { baseline: [], optimized: [] };
  const variants = Object.entries({ baseline, optimized });
  let hash;
  for (let i = 0; i < 7; i++) {
    // Alternate order to avoid systematically favoring the second version.
    for (const [label, engine] of i % 2 ? variants.toReversed() : variants) {
      const start = performance.now();
      const terrain = engine.generateTerrain(config.chunk, engine.compile(config), config.erosion, config.erosionParameters);
      const elapsed = performance.now() - start;
      if (i >= 2) times[label].push(elapsed);
      const { milliseconds, ...stats } = terrain.stats;
      const next = createHash('sha256')
        .update(Buffer.from(terrain.heights.buffer))
        .update(Buffer.from(terrain.slopes.buffer))
        .update(JSON.stringify(stats))
        .digest('hex');
      if (hash && hash !== next) throw new Error(`Output mismatch for ${name} (${label}).`);
      hash = next;
    }
  }
  for (const samples of Object.values(times)) samples.sort((a, b) => a - b);
  const before = times.baseline[2], after = times.optimized[2];
  console.log(`${name}: ${before.toFixed(2)} → ${after.toFixed(2)} ms (${((before - after) / before * 100).toFixed(1)}% less time), identical output`);
}

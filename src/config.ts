import { erosionControls, erosionMethods, type ErosionControl, type ErosionParameters, type ErosionSettings } from './erosion';

export interface Definition { id: string; name: string; expression: string }
export interface Parameter { id: string; name: string; value: number; min: number; max: number; step: number }
export interface Chunk { width: number; length: number; resolution: number; seed: number; x: number; z: number; depth: number; scale: number }
export const surfaceStyles = ["alpine-pass", "canyon", "cliff-terrain", "coastal-cliffs", "grassland", "river-valley", "savannah", "volcanic-caldera", "cliff"] as const;
export interface Config { surfaceStyle?: (typeof surfaceStyles)[number]; layerColors?: string[]; surfaceColors?: { low: string; middle: string; upper: string; high: string; rock: string }; functions: Definition[]; parameters: Parameter[]; expression: string; chunk: Chunk; erosion?: ErosionSettings; erosionParameters?: ErosionParameters }
export const chunkFields = {
  width: { label: 'Width', min: 1, max: 100000, step: 1 },
  length: { label: 'Length', min: 1, max: 100000, step: 1 },
  resolution: { label: 'Resolution', min: 8, max: 384, step: 1 },
  seed: { label: 'Seed', min: -2147483648, max: 2147483647, step: 1 },
  x: { label: 'Chunk X', min: -1000000, max: 1000000, step: 1 },
  z: { label: 'Chunk Z', min: -1000000, max: 1000000, step: 1 },
  depth: { label: 'Base depth', min: 0.1, max: 100000, step: 0.1 },
  scale: { label: 'Vertical scale', min: 0.01, max: 100, step: 0.01 },
} satisfies Record<keyof Chunk, {label: string; min: number; max: number; step: number}>;
export const defaultChunk: Chunk = { width: 128, length: 128, resolution: 128, seed: 42, x: 0, z: 0, depth: 29, scale: 1 };
const definition = (name: string, expression: string): Definition => ({ id: name, name, expression });
const parameter = (name: string, value: number, min: number, max: number, step: number): Parameter => ({ id: name, name, value, min, max, step });
const preset = (expression: string, functions: Definition[] = [], parameters: Parameter[] = []): Config =>
  ({ expression, functions, parameters, chunk: { ...defaultChunk } });
export const presets = {
  'Alpine Ridge': preset('base(x, z) + ridge(x, z)\n+ detail(x, z)', [
    definition('base', '8 * fbm(x / 68, z / 68, 4)'),
    definition('ridge', 'amplitude * exp(\n  -((x - 70)^2 + (z - 63)^2)\n  / spread^2\n) * (0.36 + 0.64 * ridged(\n  x * frequency, z * frequency, 5\n))'),
    definition('detail', '3 * fbm(x / 12, z / 12, 3)'),
  ], [parameter('amplitude', 48, 0, 80, 1), parameter('frequency', 0.032, 0.005, 0.09, 0.001), parameter('spread', 51, 10, 100, 1)]),
  'Flat Terrain': preset('0'),
  'Gaussian Mountain': preset('mountain(x, z)', [definition('mountain', 'amplitude * exp(-((x - 64)^2 + (z - 64)^2) / spread^2)')], [parameter('amplitude', 35, 0, 80, 1), parameter('spread', 28, 5, 100, 1)]),
  'Rolling Hills': preset('hills(x, z)', [definition('hills', 'amplitude * sin(x / 14) * cos(z / 17)')], [parameter('amplitude', 9, 0, 30, 0.5)]),
  'Mountain Ranges': preset('range(x, z)', [definition('range', 'amplitude * ridged(x / 46, z / 46, 5)')], [parameter('amplitude', 34, 0, 80, 1)]),
  'Hydraulic Mountains': {
    ...preset('massif(x, z) + texture(x, z)', [
      definition('massif', 'height_scale * (\n  exp(-4 * ((x - 40)^2 / 680 + (z - 51)^2 / 850))\n  + 0.92^4 * exp(-4 * ((x - 91)^2 / 560 + (z - 59)^2 / 1050))\n  + 0.60^4 * exp(-4 * ((x - 73)^2 / 1180 + (z - 88)^2 / 450))\n)^0.25'),
      definition('texture', 'detail_scale * fbm(x / 42, z / 42, 3, 2, 0.4)'),
    ], [parameter('height_scale', 44, 10, 75, 1), parameter('detail_scale', 5, 0, 15, 0.5)]),
    chunk: { ...defaultChunk, resolution: 320 },
    erosion: { hydraulic: true },
    erosionParameters: { rainfall: 0.75, brushRadius: 3, dropletSteps: 72, pickup: 0.12, deposition: 0.4, hydraulicDepth: 2.5, settlingPasses: 4 },
  },
  'Fractal Terrain': preset('fractal(x, z)', [
    definition('fractal', 'amplitude * fbm(\n  x / feature_size,\n  z / feature_size,\n  octaves, lacunarity, gain\n)'),
  ], [
    parameter('amplitude', 32, 0, 80, 1),
    parameter('feature_size', 52, 8, 160, 1),
    parameter('octaves', 6, 1, 12, 1),
    parameter('lacunarity', 2, 1, 4, 0.1),
    parameter('gain', 0.5, 0, 1, 0.05),
  ]),
};
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
export function parseConfig(json: string): Config {
  const input: unknown = JSON.parse(json);
  if (!record(input) || !Array.isArray(input.functions) || !Array.isArray(input.parameters) || typeof input.expression !== 'string' || !record(input.chunk)) {
    throw new Error('Expected a Terrain Lab configuration with functions, parameters, an expression, and chunk settings.');
  }
  if (input.layerColors !== undefined && (!Array.isArray(input.layerColors) || input.layerColors.length !== 7
    || input.layerColors.some(color => typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)))) {
    throw new Error('Expected seven geological layer colors.');
  }
  if (input.surfaceColors !== undefined) {
    const colors = input.surfaceColors;
    if (!record(colors) || ["low", "middle", "upper", "high", "rock"].some(key => {
      const value = colors[key];
      return typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value);
    })) throw new Error("Invalid surface colors.");
  }
  if (input.surfaceStyle !== undefined && !surfaceStyles.some(style => style === input.surfaceStyle)) throw new Error("Invalid surface style.");
  if (input.erosion !== undefined && (!record(input.erosion)
    || Object.entries(input.erosion).some(([method, enabled]) => !Object.hasOwn(erosionMethods, method) || typeof enabled !== 'boolean'))) {
    throw new Error('Invalid erosion settings.');
  }
  if (input.erosionParameters !== undefined) {
    if (!record(input.erosionParameters)) throw new Error('Invalid erosion parameters.');
    for (const [key, value] of Object.entries(input.erosionParameters)) {
      const control = Object.hasOwn(erosionControls, key) ? erosionControls[key as ErosionControl] : undefined;
      if (!control || !finite(value) || value < control.min || value > control.max || (control.step === 1 && !Number.isInteger(value))) {
        throw new Error(`Invalid erosion parameter: ${control?.label ?? key}.`);
      }
    }
  }
  for (const [key, limits] of Object.entries(chunkFields)) {
    const value = input.chunk[key];
    if (!finite(value) || value < limits.min || value > limits.max || (limits.step === 1 && !Number.isInteger(value))) {
      throw new Error(`Invalid chunk setting: ${limits.label}.`);
    }
  }
  for (const item of input.functions) {
    if (!record(item) || typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.expression !== 'string') throw new Error('Invalid function entry.');
  }
  for (const item of input.parameters) {
    if (!record(item) || typeof item.id !== 'string' || typeof item.name !== 'string' || !finite(item.value) || !finite(item.min) || !finite(item.max) || !finite(item.step) || item.min >= item.max || item.step <= 0 || item.value < item.min || item.value > item.max) throw new Error('Invalid parameter entry.');
  }
  for (const entries of [input.functions, input.parameters]) {
    if (new Set(entries.map(item => item.id)).size !== entries.length) throw new Error('Configuration contains duplicate entry IDs.');
  }
  return input as unknown as Config;
}
export const storageKey = 'terrain-lab.configuration.v1';
export function saveConfig(storage: Pick<Storage, 'setItem'>, config: Config) {
  storage.setItem(storageKey, JSON.stringify(config));
}
export function loadConfig(storage: Pick<Storage, 'getItem'>) {
  const saved = storage.getItem(storageKey);
  if (saved === null) throw new Error('No configuration has been saved in this browser.');
  return parseConfig(saved);
}

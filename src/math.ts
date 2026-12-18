import { createNoise2D } from 'simplex-noise';
import type { Config } from './config';

type Evaluate = (x: number, z: number) => number;
type Operation = (...args: number[]) => number;
type Builtin = { args: string; range: string; min: number; max: number; run: Operation };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

function noiseFunctions(seed: number) {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let n = Math.imul(state ^ (state >>> 15), 1 | state);
    n ^= n + Math.imul(n ^ (n >>> 7), 61 | n);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
  const simplex = createNoise2D(random);
  const permutation = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [permutation[i], permutation[j]] = [permutation[j], permutation[i]];
  }
  const gradients = [[1, 0], [-1, 0], [0, 1], [0, -1], [Math.SQRT1_2, Math.SQRT1_2], [-Math.SQRT1_2, Math.SQRT1_2], [Math.SQRT1_2, -Math.SQRT1_2], [-Math.SQRT1_2, -Math.SQRT1_2]];
  const dot = (x: number, z: number, dx: number, dz: number) => {
    const [gx, gz] = gradients[permutation[(permutation[x & 255] + z) & 255] & 7];
    return gx * dx + gz * dz;
  };
  const perlin = (x: number, z: number) => {
    const ix = Math.floor(x), iz = Math.floor(z), dx = x - ix, dz = z - iz;
    return clamp(Math.SQRT2 * mix(
      mix(dot(ix, iz, dx, dz), dot(ix + 1, iz, dx - 1, dz), fade(dx)),
      mix(dot(ix, iz + 1, dx, dz - 1), dot(ix + 1, iz + 1, dx - 1, dz - 1), fade(dx)), fade(dz)), -1, 1);
  };
  const fractal = (x: number, z: number, octaves = 5, lacunarity = 2, gain = 0.5, ridged = false) => {
    if (!Number.isInteger(octaves) || octaves < 1 || octaves > 12 || lacunarity <= 0 || gain < 0 || gain > 1) return NaN;
    let weight = 1, sum = 0, total = 0;
    for (let octave = 0; octave < octaves; octave++) {
      const value = clamp(simplex(x, z), -1, 1);
      sum += weight * (ridged ? (1 - Math.abs(value)) ** 2 : value);
      total += weight;
      weight *= gain;
      x *= lacunarity;
      z *= lacunarity;
    }
    return sum / total;
  };
  return { perlin, simplex: (x: number, z: number) => clamp(simplex(x, z), -1, 1), fractal };
}

function builtins(seed: number): Record<string, Builtin> {
  const { perlin, simplex, fractal } = noiseFunctions(seed);
  const fixed = (args: string, range: string, run: Operation): Builtin => {
    const count = args.split(',').length;
    return { args, range, run, min: count, max: count };
  };
  return {
    sin: fixed('angle', '−1 to 1. Angle in radians.', Math.sin),
    cos: fixed('angle', '−1 to 1. Angle in radians.', Math.cos),
    tan: fixed('angle', 'Any real value. Angle in radians, with poles at π/2 + kπ.', Math.tan),
    abs: fixed('value', '0 or greater.', Math.abs),
    sqrt: fixed('value', '0 or greater. Input must be nonnegative.', Math.sqrt),
    exp: fixed('value', 'Positive. Computes e raised to the input.', Math.exp),
    log: fixed('value', 'Any real value. Natural logarithm, requires positive input.', Math.log),
    min: { args: 'a, b, …', range: 'Smallest argument.', min: 2, max: Infinity, run: Math.min },
    max: { args: 'a, b, …', range: 'Largest argument.', min: 2, max: Infinity, run: Math.max },
    clamp: fixed('value, low, high', 'Between low and high, inclusive.', (v, a, b) => a <= b ? clamp(v, a, b) : NaN),
    floor: fixed('value', 'Integer rounded toward −∞.', Math.floor),
    ceil: fixed('value', 'Integer rounded toward +∞.', Math.ceil),
    round: fixed('value', 'Nearest integer. Ties round toward +∞.', Math.round),
    pow: fixed('base, exponent', 'Any real result where defined. Equivalent to base ^ exponent.', Math.pow),
    lerp: fixed('a, b, t', 'Between a and b for t in [0, 1]. Extrapolates outside that interval.', mix),
    smoothstep: fixed('low, high, value', '0 to 1 with cubic easing. Requires low < high.', (a, b, v) => {
      if (a >= b) return NaN;
      const t = clamp((v - a) / (b - a), 0, 1);
      return t * t * (3 - 2 * t);
    }),
    noise: fixed('x, z', '−1 to 1. Alias for seeded Perlin noise.', perlin),
    perlin: fixed('x, z', '−1 to 1. Seeded gradient noise.', perlin),
    simplex: fixed('x, z', '−1 to 1. Seeded simplex noise.', simplex),
    fbm: { args: 'x, z, [octaves, lacunarity, gain]', range: '−1 to 1. Weighted simplex noise. Octaves add detail layers (1–12 whole layers). Lacunarity multiplies frequency per layer. Gain controls how much weight each successive layer gets (0–1). Defaults are 5, 2, and 0.5. Try one slider at a time in the Fractal Terrain preset.', min: 2, max: 5, run: (x, z, o, l, g) => fractal(x, z, o, l, g) },
    ridged: { args: 'x, z, [octaves, lacunarity, gain]', range: '0 to 1. Weighted squared ridges. Same optional arguments as fbm.', min: 2, max: 5, run: (x, z, o, l, g) => fractal(x, z, o, l, g, true) },
  };
}
export const reference = Object.entries(builtins(0)).map(([name, { args, range }]) => ({ name, args, range }));

const operators: Record<string, [number, Operation]> = {
  '+': [1, (a, b) => a + b], '-': [1, (a, b) => a - b],
  '*': [2, (a, b) => a * b], '/': [2, (a, b) => a / b],
  '^': [4, Math.pow],
};
const identifier = /^[a-zA-Z_][a-zA-Z_0-9]*$/;
const tokenPattern = /\s+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z_]\w*|[+\-*/^(),]|./gs;
const checked = (value: number) => {
  if (!Number.isFinite(value)) throw new Error('Undefined or non-finite result');
  return value;
};

// Bind common arities while compiling so sampling does not allocate argument arrays.
function bindCall(run: Operation, args: Evaluate[]): Evaluate {
  const [a, b, c, d, e] = args;
  switch (args.length) {
    case 1: return (x, z) => checked(run(a(x, z)));
    case 2: return (x, z) => checked(run(a(x, z), b(x, z)));
    case 3: return (x, z) => checked(run(a(x, z), b(x, z), c(x, z)));
    case 4: return (x, z) => checked(run(a(x, z), b(x, z), c(x, z), d(x, z)));
    case 5: return (x, z) => checked(run(a(x, z), b(x, z), c(x, z), d(x, z), e(x, z)));
    default: return (x, z) => checked(run(...args.map(arg => arg(x, z))));
  }
}

function parse(source: string, variables: Map<string, Evaluate>, resolve: (name: string) => Pick<Builtin, 'run' | 'min' | 'max'>): Evaluate {
  if (source.length > 4000) throw new Error('Expression exceeds 4,000 characters.');
  const tokens = Array.from(source.matchAll(tokenPattern)).filter(token => !/^\s+$/.test(token[0]));
  let cursor = 0;
  const peek = () => tokens[cursor]?.[0];
  const fail = (message: string): never => { throw new Error(`${message} at column ${(tokens[cursor]?.index ?? source.length) + 1}.`); };
  const expect = (token: string) => {
    if (peek() !== token) fail(`Expected "${token}"`);
    cursor++;
  };
  function expression(min = 0, depth = 0): Evaluate {
    if (depth > 100) fail('Expression nesting exceeds 100 levels');
    const token = peek();
    let left: Evaluate;
    if (token === '+' || token === '-') {
      cursor++;
      const next = expression(3, depth + 1);
      left = token === '+' ? next : (x, z) => -next(x, z);
    } else if (token === '(') {
      cursor++;
      left = expression(0, depth + 1);
      expect(')');
    } else if (token && /^[\d.]/.test(token)) {
      const value = Number(token);
      if (!Number.isFinite(value)) fail('Invalid number');
      cursor++;
      left = () => value;
    } else if (token && identifier.test(token)) {
      cursor++;
      if (peek() === '(') {
        cursor++;
        const args: Evaluate[] = [];
        if (peek() !== ')') {
          args.push(expression(0, depth + 1));
          while (peek() === ',') {
            cursor++;
            args.push(expression(0, depth + 1));
          }
        }
        expect(')');
        const { run, min, max } = resolve(token);
        if (args.length < min || args.length > max) throw new Error(`${token} expects ${min === max ? min : max === Infinity ? `at least ${min}` : `${min}–${max}`} arguments.`);
        left = bindCall(run, args);
      } else {
        const variable = variables.get(token);
        if (!variable) throw new Error(`Unknown variable "${token}".`);
        left = variable;
      }
    } else {
      return fail(token ? `Unexpected "${token}"` : 'Expected an expression');
    }
    while (peek() && Object.hasOwn(operators, peek())) {
      const op = peek();
      const [precedence, run] = operators[op];
      if (precedence < min) break;
      cursor++;
      const previous = left;
      const right = expression(precedence + (op === '^' ? 0 : 1), depth + 1);
      left = (x, z) => checked(run(previous(x, z), right(x, z)));
    }
    return left;
  }
  const result = expression();
  if (peek()) fail(`Unexpected "${peek()}"`);
  return result;
}

export function compile(config: Config, previewId?: string): Evaluate {
  const standard = builtins(config.chunk.seed);
  const named = new Map<string, Evaluate>();
  const pending = new Set<string>();
  const definitions = new Map(config.functions.map(fn => [fn.name, fn]));
  const variables = new Map<string, Evaluate>([['x', x => x], ['z', (_, z) => z], ['pi', () => Math.PI], ['e', () => Math.E]]);
  const reserved = new Set([...Object.keys(standard), ...variables.keys(), 'height']);
  for (const item of [...config.parameters, ...config.functions]) {
    if (!identifier.test(item.name)) throw new Error(`Invalid name "${item.name}". Use letters, digits, or underscores and start with a letter or underscore.`);
    if (reserved.has(item.name)) throw new Error(`Name "${item.name}" is reserved or already in use.`);
    reserved.add(item.name);
  }
  for (const parameter of config.parameters) variables.set(parameter.name, () => parameter.value);
  let calls = 0;
  const resolve = (name: string) => {
    if (Object.hasOwn(standard, name)) return standard[name];
    if (!definitions.has(name)) throw new Error(`Unknown function "${name}".`);
    const run = build(name);
    return { run: (x: number, z: number) => {
      if (++calls > 2048) throw new Error('Custom function evaluation exceeded 2,048 calls for one sample.');
      return run(x, z);
    }, min: 2, max: 2 };
  };
  function build(name: string): Evaluate {
    const existing = named.get(name);
    if (existing) return existing;
    if (pending.has(name)) throw new Error(`Circular dependency: ${[...pending, name].join(' → ')}.`);
    if (pending.size >= 100) throw new Error('Function dependency exceeds 100 levels.');
    pending.add(name);
    try {
      const result = parse(definitions.get(name)!.expression, variables, resolve);
      named.set(name, result);
      return result;
    } catch (error) {
      if (pending.size === 1) throw new Error(`${name}(x, z): ${(error as Error).message}`);
      throw error;
    } finally {
      pending.delete(name);
    }
  }
  if (!previewId) for (const name of definitions.keys()) build(name);
  const selected = config.functions.find(fn => fn.id === previewId);
  const result = selected ? build(selected.name) : parse(config.expression, variables, resolve);
  return (x, z) => {
    calls = 0;
    return checked(result(x, z));
  };
}

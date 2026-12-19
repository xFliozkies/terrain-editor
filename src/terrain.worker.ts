/// <reference lib="webworker" />
const worker = self as unknown as DedicatedWorkerGlobalScope;
import { compile } from './math';
import { generateTerrain, type Terrain } from './terrain';
import type { Config } from './config';
import { interactiveConfig, type TerrainRequest } from './terrain-preview';

let cachedReference: { id: number; resolution: number; terrain: Terrain } | undefined;

function generate(config: Config, previewId?: string) {
  return { ...generateTerrain(config.chunk, compile(config, previewId), config.erosion, config.erosionParameters), surfaceStyle: config.surfaceStyle, surfaceColors: config.surfaceColors, layerColors: config.layerColors };
}

worker.onmessage = ({ data }: MessageEvent<TerrainRequest>) => {
  try {
    const config = data.interactive ? interactiveConfig(data.config) : data.config;
    const terrain = generate(config, data.previewId);
    let reference: Terrain | undefined;
    if (data.reference) {
      const { id } = data.reference;
      const resolution = config.chunk.resolution;
      if (cachedReference?.id !== id || cachedReference.resolution !== resolution) {
        const anchor = interactiveConfig(data.reference.config, resolution);
        cachedReference = { id, resolution, terrain: generate(anchor, data.previewId) };
      }
      reference = cachedReference.terrain;
    }
    const buffers = [terrain.heights.buffer, terrain.slopes.buffer];
    if (terrain.baseHeights) buffers.push(terrain.baseHeights.buffer);
    worker.postMessage({ terrain, reference }, buffers);
  } catch (error) {
    worker.postMessage({ error: (error as Error).message });
  }
};

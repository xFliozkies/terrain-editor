/// <reference lib="webworker" />
const worker = self as unknown as DedicatedWorkerGlobalScope;
import { compile } from './math';
import { generateTerrain } from './terrain';
import { interactiveConfig, type TerrainRequest } from './terrain-preview';

worker.onmessage = ({ data }: MessageEvent<TerrainRequest>) => {
  try {
    const config = data.interactive ? interactiveConfig(data.config) : data.config;
    const terrain = generateTerrain(config.chunk, compile(config, data.previewId), config.erosion, config.erosionParameters);
    const buffers = [terrain.heights.buffer, terrain.slopes.buffer];
    if (terrain.baseHeights) buffers.push(terrain.baseHeights.buffer);
    worker.postMessage({ terrain }, buffers);
  } catch (error) {
    worker.postMessage({ error: (error as Error).message });
  }
};

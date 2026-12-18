/// <reference lib="webworker" />
const worker = self as unknown as DedicatedWorkerGlobalScope;
import { compile } from './math';
import { generateTerrain } from './terrain';
import type { Config } from './config';

worker.onmessage = ({ data }: MessageEvent<{ config: Config; previewId?: string }>) => {
  try {
    const terrain = generateTerrain(data.config.chunk, compile(data.config, data.previewId), data.config.erosion, data.config.erosionParameters);
    const buffers = [terrain.heights.buffer, terrain.slopes.buffer];
    if (terrain.baseHeights) buffers.push(terrain.baseHeights.buffer);
    worker.postMessage({ terrain }, buffers);
  } catch (error) {
    worker.postMessage({ error: (error as Error).message });
  }
};

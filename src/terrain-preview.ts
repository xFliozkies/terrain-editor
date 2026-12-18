import type { Config } from './config';
import { erosionControls, hasActiveErosion } from './erosion';
import type { Terrain } from './terrain';

export interface TerrainRequest { config: Config; previewId?: string; interactive?: boolean }
export interface TerrainResponse { terrain?: Terrain; error?: string }

export function interactiveConfig(config: Config): Config {
  const tuning = config.erosionParameters;
  const eroding = hasActiveErosion(config.erosion, tuning);
  const resolution = Math.min(config.chunk.resolution, eroding ? 40 : 56);
  return {
    ...config,
    chunk: { ...config.chunk, resolution },
    erosionParameters: eroding ? {
      ...tuning,
      rainfall: (tuning?.rainfall ?? erosionControls.rainfall.value) * 0.35,
    } : tuning,
  };
}

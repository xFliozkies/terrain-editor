import { useEffect, useRef, useState } from 'react';
import type { Config } from './config';
import type { Terrain } from './terrain';
import { applyPreviewDelta, blendPreviewToExact, type TerrainRequest, type TerrainResponse } from './terrain-preview';

function createWorker() {
  return new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' });
}

type LiveJob = TerrainRequest & { session: number };

// A persistent live worker runs at most one preview and keeps only the newest
// waiting input. A separate, cancellable worker computes the exact result.
export function useTerrainPreview(config: Config, previewId?: string) {
  const [terrain, setTerrain] = useState<Terrain>();
  const [draft, setDraft] = useState(false);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const displayed = useRef<{ terrain: Terrain; draft: boolean }>(undefined);
  const refineNow = useRef<() => void>(undefined);
  const lastValid = useRef<{ id: number; config: Config; previewId?: string; terrain: Terrain }>(undefined);
  const nextReference = useRef(0);
  const sliderEdit = useRef(false);
  const pointer = useRef<number>(undefined);
  const live = useRef<{ worker?: Worker; running?: LiveJob; queued?: LiveJob; session: number; acceptsResults: boolean }>({
    session: 0, acceptsResults: false,
  });

  function warmPreviewWorker() {
    const state = live.current;
    if (state.worker) return state.worker;
    const worker = createWorker();
    state.worker = worker;
    worker.onmessage = ({ data }: MessageEvent<TerrainResponse>) => {
      const finished = state.running;
      state.running = undefined;
      if (finished?.session === state.session && state.acceptsResults && data.terrain) {
        const full = lastValid.current;
        const terrain = full && data.reference && finished.reference?.id === full.id
          ? applyPreviewDelta(full.terrain, data.reference, data.terrain)
          : data.terrain;
        displayed.current = { terrain, draft: true };
        setTerrain(terrain);
        setDraft(true);
        setError('');
      }
      sendNextPreview();
    };
    worker.onerror = () => {
      worker.terminate();
      state.worker = undefined;
      state.running = undefined;
      sendNextPreview();
    };
    return worker;
  }

  function sendNextPreview() {
    const state = live.current;
    if (!state.acceptsResults || state.running || !state.queued) return;
    const worker = warmPreviewWorker();
    state.running = state.queued;
    state.queued = undefined;
    worker.postMessage(state.running);
  }

  useEffect(() => {
    const state = live.current;
    warmPreviewWorker();
    const endGesture = () => {
      if (pointer.current === undefined) return;
      pointer.current = undefined;
      refineNow.current?.();
    };
    const release = (event: PointerEvent) => {
      if (event.pointerId === pointer.current) endGesture();
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('blur', endGesture);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      window.removeEventListener('blur', endGesture);
      state.worker?.terminate();
      state.worker = state.running = state.queued = undefined;
    };
  }, []);

  useEffect(() => {
    const state = live.current;
    const slider = sliderEdit.current;
    sliderEdit.current = false;
    const request = { config, previewId };
    setPending(true);

    if (slider) {
      state.acceptsResults = true;
      const full = lastValid.current;
      const reference = full && full.previewId === previewId
        && full.config.functions === config.functions && full.config.expression === config.expression
        && full.config.chunk === config.chunk
        ? { id: full.id, config: full.config } : undefined;
      state.queued = { ...request, interactive: true, session: state.session, reference };
      sendNextPreview();
    } else {
      state.session++;
      state.acceptsResults = false;
      state.queued = undefined;
    }
    let worker: Worker | undefined;
    let handle: number;
    let animation: number | undefined;
    let started = false;
    function settle(terrain: Terrain | undefined, error?: string) {
      displayed.current = terrain ? { terrain, draft: false } : undefined;
      setTerrain(terrain);
      setDraft(false);
      setError(error ?? '');
      setPending(false);
    }
    function finish(data: TerrainResponse) {
      worker?.terminate();
      state.session++;
      state.acceptsResults = false;
      state.queued = undefined;
      const exact = data.terrain;
      if (!exact) {
        settle(lastValid.current?.terrain, data.error);
        return;
      }
      lastValid.current = { ...request, id: ++nextReference.current, terrain: exact };
      const previous = displayed.current;
      const from = previous?.terrain.chunk;
      const to = exact.chunk;
      if (!slider || !previous?.draft || !from || from.resolution !== to.resolution
        || from.width !== to.width || from.length !== to.length || from.x !== to.x || from.z !== to.z) {
        settle(exact);
        return;
      }
      const source = previous.terrain, target = exact;
      const start = performance.now();
      function blend(now: number) {
        const t = Math.max(0, Math.min(1, (now - start) / 220));
        if (t === 1) {
          settle(exact);
          return;
        }
        const terrain = blendPreviewToExact(source, target, t * t * (3 - 2 * t));
        displayed.current = { terrain, draft: true };
        setTerrain(terrain);
        animation = requestAnimationFrame(blend);
      }
      animation = requestAnimationFrame(blend);
    }
    function startExact() {
      if (started) return;
      started = true;
      clearTimeout(handle);
      worker = createWorker();
      worker.onmessage = ({ data }: MessageEvent<TerrainResponse>) => finish(data);
      worker.onerror = () => finish({ error: 'Terrain generation stopped unexpectedly.' });
      worker.postMessage(request);
    }
    // Refine during a pause in the drag as well. Releasing starts any queued
    // work immediately, while an already-running exact simulation carries on.
    handle = window.setTimeout(startExact, slider ? 140 : 180);
    refineNow.current = slider ? startExact : undefined;
    return () => {
      refineNow.current = undefined;
      clearTimeout(handle);
      if (animation !== undefined) cancelAnimationFrame(animation);
      worker?.terminate();
    };
  }, [config, previewId]);

  return {
    terrain, draft, pending, error,
    beginSlider: (event: React.PointerEvent<HTMLInputElement>) => {
      if (event.isPrimary && event.button === 0) pointer.current = event.pointerId;
    },
    markSliderEdit: () => { sliderEdit.current = true; },
  };
}

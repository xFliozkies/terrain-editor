import { useEffect, useRef, useState } from 'react';
import type { Config } from './config';
import type { Terrain } from './terrain';
import { applyPreviewDelta, type TerrainRequest, type TerrainResponse } from './terrain-preview';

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
  const [releases, setReleases] = useState(0);
  const lastRelease = useRef(0);
  const lastValid = useRef<{ id: number; config: Config; previewId?: string; terrain: Terrain }>(undefined);
  const nextReference = useRef(0);
  const sliderEdit = useRef(false);
  const pointer = useRef<{ id: number; edited: boolean }>(undefined);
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
      const edited = pointer.current?.edited;
      pointer.current = undefined;
      if (edited) setReleases(count => count + 1);
    };
    const release = (event: PointerEvent) => {
      if (event.pointerId === pointer.current?.id) endGesture();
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
    const released = lastRelease.current !== releases;
    lastRelease.current = releases;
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
      if (pointer.current !== undefined && !released) return;
    } else if (!released) {
      state.session++;
      state.acceptsResults = false;
      state.queued = undefined;
    }
    let worker: Worker | undefined;
    function finish(data: TerrainResponse) {
      worker?.terminate();
      state.session++;
      state.acceptsResults = false;
      state.queued = undefined;
      if (data.terrain) lastValid.current = { ...request, id: ++nextReference.current, terrain: data.terrain };
      setTerrain(lastValid.current?.terrain);
      setDraft(false);
      setError(data.error ?? '');
      setPending(false);
    }
    const handle = window.setTimeout(() => {
      worker = createWorker();
      worker.onmessage = ({ data }: MessageEvent<TerrainResponse>) => finish(data);
      worker.onerror = () => finish({ error: 'Terrain generation stopped unexpectedly.' });
      worker.postMessage(request);
    }, released ? 0 : slider ? 100 : 180);
    return () => {
      clearTimeout(handle);
      worker?.terminate();
    };
  }, [config, previewId, releases]);

  return {
    terrain, draft, pending, error,
    beginSlider: (event: React.PointerEvent<HTMLInputElement>) => {
      if (event.isPrimary && event.button === 0) pointer.current = { id: event.pointerId, edited: false };
    },
    markSliderEdit: () => {
      sliderEdit.current = true;
      if (pointer.current) pointer.current.edited = true;
    },
  };
}

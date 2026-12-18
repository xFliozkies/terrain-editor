import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity, BookOpen, ChevronDown, CircleHelp, Code2, Copy, Crosshair, Download, Eye, FolderOpen, Layers3,
  LocateFixed, Maximize, Mountain, Plus, RotateCcw, Save, Settings2, SlidersHorizontal, Trash2, Upload, X,
} from 'lucide-react';
import { chunkFields, loadConfig, parseConfig, presets, saveConfig, type Chunk, type Config, type Definition, type Parameter } from './config';
import { reference } from './math';
import { controlsByMethod, erosionControls, erosionMethods } from './erosion';
import type { Terrain } from './terrain';
import { Viewport, type Mode } from './viewport';
import './style.css';

const modes: Mode[] = ['Natural', 'Relief', 'Elevation', 'Slope', 'Wireframe'];
const numberFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const integerFormat = new Intl.NumberFormat('en-US');
const initialPreset = 'Alpine Ridge';
const uid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function nextName(prefix: string, config: Config, start = 1) {
  const names = new Set([...config.functions, ...config.parameters].map(item => item.name));
  let number = start;
  while (names.has(`${prefix}${number}`)) number++;
  return `${prefix}${number}`;
}

function renameReferences(config: Config, before: string, after: string, callable: boolean): Config {
  if (before === after || !/^[a-zA-Z_]\w*$/.test(before)) return config;
  const replace = (expression: string) => expression.replace(/(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z_]\w*/g, (word, offset: number) => {
    const call = /^\s*\(/.test(expression.slice(offset + word.length));
    return word === before && call === callable ? after : word;
  });
  return { ...config, expression: replace(config.expression), functions: config.functions.map(fn => ({ ...fn, expression: replace(fn.expression) })) };
}

function NumberField({ value, onChange, min, max, step = 1, label, integer = false }: { value: number; onChange: (n: number) => void; min: number; max: number; step?: number; label: string; integer?: boolean }) {
  const [draft, setDraft] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setDraft(String(value)); }, [value]);
  const limit = (n: number) => Math.max(min, Math.min(max, integer ? Math.round(n) : n));
  return <input aria-label={label} className="number-field" type="number" value={draft} min={min} max={max} step={step}
    onFocus={() => { focused.current = true; }}
    onChange={event => {
      const { value: text } = event.target;
      setDraft(text);
      const n = Number(text);
      if (text.trim() && Number.isFinite(n) && n >= min && n <= max && (!integer || Number.isInteger(n))) onChange(n);
    }}
    onBlur={() => {
      focused.current = false;
      const n = draft.trim() && Number.isFinite(Number(draft)) ? limit(Number(draft)) : value;
      setDraft(String(n));
      if (n !== value) onChange(n);
    }}
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />;
}

function ExpressionEditor({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  const content = useRef<HTMLPreElement>(null);
  const lineNumbers = useRef<HTMLDivElement>(null);
  const tokens = value.split(/([a-zA-Z_]\w*(?=\s*\()|\b\d+(?:\.\d+)?\b|[+*/^=-])/);
  return <div className="expression-editor">
    <div className="line-numbers" ref={lineNumbers} aria-hidden="true">{value.split('\n').map((_, i) => <div key={i}>{i + 1}</div>)}</div>
    <div className="expression-content">
      <pre ref={content} aria-hidden="true">{tokens.map((token, i) => <span className={i % 2 ? /^\d/.test(token) ? 'token-number' : /^\w/.test(token) ? 'token-function' : 'token-op' : undefined} key={i}>{token}</span>)}{'\n'}</pre>
      <textarea wrap="off" spellCheck={false} aria-label={label} value={value} onChange={event => onChange(event.target.value)} onScroll={event => {
        if (content.current) {
          content.current.scrollTop = event.currentTarget.scrollTop;
          content.current.scrollLeft = event.currentTarget.scrollLeft;
        }
        if (lineNumbers.current) lineNumbers.current.scrollTop = event.currentTarget.scrollTop;
      }} />
    </div>
  </div>;
}

function App() {
  const [config, setConfig] = useState<Config>(() => structuredClone(presets[initialPreset]));
  const [presetName, setPresetName] = useState<string>(initialPreset);
  const [selected, setSelected] = useState('ridge');
  const [preview, setPreview] = useState<string>();
  const [mode, setMode] = useState<Mode>('Natural');
  const [block, setBlock] = useState(true);
  const [reset, setReset] = useState(0);
  const [terrain, setTerrain] = useState<Terrain>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(true);
  const [notice, setNotice] = useState('');
  const [parameterDraft, setParameterDraft] = useState<Parameter>();
  const [modalError, setModalError] = useState('');
  const [referenceOpen, setReferenceOpen] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const stage = useRef<HTMLElement>(null);
  const fn = config.functions.find(item => item.id === selected);

  useEffect(() => {
    let worker: Worker | undefined;
    const debounce = window.setTimeout(() => {
      setPending(true);
      worker = new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<{ terrain?: Terrain; error?: string }>) => {
        if (data.terrain) setTerrain(data.terrain);
        setError(data.error ?? '');
        setPending(false);
        worker?.terminate();
      };
      worker.onerror = () => {
        setError('Terrain generation stopped unexpectedly.');
        setPending(false);
        worker?.terminate();
      };
      worker.postMessage({ config, previewId: preview });
    }, 180);
    return () => { clearTimeout(debounce); worker?.terminate(); };
  }, [config, preview]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!parameterDraft && !referenceOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setParameterDraft(undefined); setReferenceOpen(false); }
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [Boolean(parameterDraft), referenceOpen]);

  function install(next: Config, name = 'Custom configuration') {
    setConfig(next);
    setPresetName(name);
    setSelected(next.functions[0]?.id ?? '');
    setPreview(undefined);
  }

  function addFunction(copy?: Definition) {
    const id = uid();
    const name = nextName(copy ? `${copy.name}_copy` : 'function', config);
    setConfig({ ...config, functions: [...config.functions, { id, name, expression: copy?.expression ?? '0' }] });
    setSelected(id);
  }

  function editFunction(patch: Partial<Definition>) {
    setConfig(current => {
      const previous = current.functions.find(item => item.id === selected);
      if (!previous) return current;
      const next = { ...current, functions: current.functions.map(item => item.id === selected ? { ...item, ...patch } : item) };
      return patch.name === undefined ? next : renameReferences(next, previous.name, patch.name, true);
    });
  }

  function deleteFunction() {
    const functions = config.functions.filter(item => item.id !== selected);
    setConfig({ ...config, functions });
    if (preview === selected) setPreview(undefined);
    setSelected(functions[0]?.id ?? '');
  }

  function editParameter(parameter?: Parameter) {
    setModalError('');
    setParameterDraft(parameter ?? { id: uid(), name: nextName('parameter', config), value: 0, min: 0, max: 10, step: 0.1 });
  }

  function storeParameter() {
    if (!parameterDraft) return;
    const { name, min, max, value, step } = parameterDraft;
    if (!/^[a-zA-Z_]\w*$/.test(name) || ['x', 'z', 'pi', 'e', 'height', ...reference.map(item => item.name)].includes(name)
      || config.functions.some(fn => fn.name === name) || config.parameters.some(p => p.id !== parameterDraft.id && p.name === name)) {
      setModalError('Enter a unique name using letters, digits, and underscores. Start with a letter or underscore.');
      return;
    }
    if (![min, max, value, step].every(Number.isFinite) || min >= max || step <= 0 || value < min || value > max) {
      setModalError('Use a positive step and keep the value within the minimum and maximum.');
      return;
    }
    const old = config.parameters.find(p => p.id === parameterDraft.id);
    const next = { ...config, parameters: old ? config.parameters.map(p => p.id === old.id ? parameterDraft : p) : [...config.parameters, parameterDraft] };
    setConfig(old ? renameReferences(next, old.name, name, false) : next);
    setParameterDraft(undefined);
  }

  function updateParameter(id: string, value: number) {
    setConfig(current => ({ ...current, parameters: current.parameters.map(p => p.id === id ? { ...p, value } : p) }));
  }

  function runStorage(action: () => void) {
    try { action(); } catch (failure) { setNotice((failure as Error).message); }
  }

  function exportConfig() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'terrain-lab.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice('Configuration exported');
  }

  const stats = terrain?.stats;
  const statistics = [
    ['Min elevation', stats && `${numberFormat.format(stats.min)} m`], ['Max elevation', stats && `${numberFormat.format(stats.max)} m`],
    ['Avg elevation', stats && `${numberFormat.format(stats.mean)} m`], ['Max slope', stats && `${numberFormat.format(stats.maxSlope)}°`],
    ['Avg slope', stats && `${numberFormat.format(stats.meanSlope)}°`], ['Vertices', stats && integerFormat.format(stats.vertices)],
    ['Triangles', stats && integerFormat.format(stats.triangles)], ['Generation time', stats && `${numberFormat.format(stats.milliseconds)} ms`],
  ];
  const activeChunk = terrain?.chunk ?? config.chunk;
  const activeName = config.functions.find(item => item.id === preview)?.name ?? 'height';

  return <div className="app">
    <header className="topbar">
      <div className="brand"><span className="brand-icon"><Mountain size={21} strokeWidth={1.8} /></span><div><h1>Terrain Lab</h1><p>Procedural terrain sandbox</p></div></div>
      <div className="top-controls">
        <div className="preset"><label htmlFor="preset">Preset</label><select id="preset" value={presetName} onChange={event => {
          const name = event.target.value as keyof typeof presets;
          if (Object.hasOwn(presets, name)) install(structuredClone(presets[name]), name);
        }}>
          {!(presetName in presets) && <option>{presetName}</option>}
          {Object.keys(presets).map(name => <option key={name}>{name}</option>)}
        </select><ChevronDown size={14} /></div>
        <span className="top-divider" />
        <button title="Save configuration locally" onClick={() => runStorage(() => { saveConfig(localStorage, config); setNotice('Configuration saved locally'); })}><Save size={15} />Save</button>
        <button title="Load local configuration" onClick={() => runStorage(() => { install(loadConfig(localStorage)); setNotice('Saved configuration loaded'); })}><FolderOpen size={15} />Load</button>
        <button title="Import JSON" onClick={() => file.current?.click()}><Upload size={15} />Import</button>
        <button className="export" title="Export JSON" onClick={exportConfig}><Download size={15} />Export</button>
        <input ref={file} hidden type="file" accept=".json,application/json" onChange={async event => {
          const input = event.currentTarget;
          const source = input.files?.[0];
          if (!source) return;
          input.value = '';
          try { install(parseConfig(await source.text())); setNotice('Configuration imported'); }
          catch (failure) { setNotice((failure as Error).message); }
        }} />
      </div>
    </header>

    <main className="workspace">
      <aside className="left sidebar" aria-label="Function editor">
        <section className="panel function-panel">
          <div className="section-title"><Code2 size={16} /><h2>Functions</h2><span className="count">{config.functions.length}</span><button className="icon-button add" title="Add function" aria-label="Add function" onClick={() => addFunction()}><Plus size={16} /></button></div>
          <div className="function-list">{config.functions.map(item => <button key={item.id} className={item.id === selected ? 'function-row selected' : 'function-row'} onClick={() => setSelected(item.id)}><span className="function-symbol">ƒ</span><span>{item.name}<i>(x, z)</i></span>{preview === item.id && <Eye size={14} className="preview-eye" />}</button>)}</div>
          {fn && <div className="function-edit">
            <div className="field-heading"><label htmlFor="function-name">Function editor</label><div>
              <button className="icon-button" title="Duplicate function" aria-label="Duplicate function" onClick={() => addFunction(fn)}><Copy size={14} /></button>
              <button className="icon-button" title="Delete function" aria-label="Delete function" onClick={deleteFunction}><Trash2 size={14} /></button>
            </div></div>
            <div className="signature"><input key={fn.id} id="function-name" aria-label="Function name" defaultValue={fn.name} spellCheck={false} onBlur={event => {
              const next = event.target.value.trim();
              if (next === fn.name) return;
              if (!/^[a-zA-Z_]\w*$/.test(next) || ['x', 'z', 'pi', 'e', 'height', ...reference.map(item => item.name)].includes(next)
                || config.functions.some(item => item.id !== fn.id && item.name === next) || config.parameters.some(p => p.name === next)) {
                setNotice('Enter a unique function name using letters, digits, and underscores.'); event.target.value = fn.name; return;
              }
              editFunction({ name: next });
            }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} /><span>(x, z)</span></div>
            <ExpressionEditor label="Function expression" value={fn.expression} onChange={expression => editFunction({ expression })} />
            <button className={preview === fn.id ? 'wide-button active' : 'wide-button'} aria-pressed={preview === fn.id} onClick={() => setPreview(fn.id)}><Eye size={14} /> Preview function</button>
          </div>}
        </section>
        <section className="panel final-panel">
          <div className="section-title"><Activity size={16} /><h2>Final height</h2></div>
          <div className="final-body"><div className="formula-name">height<span>(x, z)</span> <i>=</i></div>
            <ExpressionEditor label="Final height expression" value={config.expression} onChange={expression => setConfig(current => ({ ...current, expression }))} />
            <button className={!preview ? 'wide-button active' : 'wide-button'} aria-pressed={!preview} onClick={() => setPreview(undefined)}><Eye size={14} /> Preview final height</button>
          </div>
        </section>
        <button className="reference-button" onClick={() => setReferenceOpen(true)}><BookOpen size={16} /> Built-in function reference <CircleHelp size={14} /></button>
      </aside>

      <section className="stage" ref={stage} aria-label="Terrain viewport">
        <div className="viewport-toolbar">
          <div className="viewport-label"><Crosshair size={16} /> <span>Terrain viewport</span></div>
          <div className="modes" aria-label="Visualization modes">{modes.map(item => <button key={item} aria-pressed={item === mode} className={item === mode ? 'active' : ''} onClick={() => setMode(item)}>{item}</button>)}</div>
          <div className="camera-actions">
            <button className={block ? 'icon-button active' : 'icon-button'} title="Toggle geological block" aria-label="Toggle geological block" aria-pressed={block} onClick={() => setBlock(!block)}><Layers3 size={16} /></button>
            <button className="icon-button" title="Reset camera" aria-label="Reset camera" onClick={() => setReset(reset + 1)}><RotateCcw size={16} /></button>
            <button className="icon-button" title="Toggle fullscreen" aria-label="Toggle fullscreen" onClick={() => {
              const operation = document.fullscreenElement ? document.exitFullscreen() : stage.current?.requestFullscreen?.();
              if (operation) void operation.catch(() => setNotice('Fullscreen is unavailable.'));
            }}><Maximize size={16} /></button>
          </div>
        </div>
        <div className="viewport">
          <Viewport terrain={terrain} mode={mode} block={block} reset={reset} />
          <div className="viewport-overlay"><div className="preview-tag"><span />{activeName}(x, z)</div><div className="chunk-tag">CHUNK [{activeChunk.x}, {activeChunk.z}]</div></div>
          {error && <div className="terrain-error" role="alert">{error}{terrain && <small>Showing the last valid terrain.</small>}</div>}
          {(mode === 'Elevation' || mode === 'Slope') && <div className="legend"><div className={mode.toLowerCase()} /><span>{mode === 'Slope' ? '0°' : `${numberFormat.format(stats?.min ?? 0)} m`}</span><span>{mode === 'Slope' ? '90°' : `${numberFormat.format(stats?.max ?? 0)} m`}</span></div>}
          <div className="orbit-hint"><span><b>Drag</b> orbit</span><span><b>Scroll</b> zoom</span><span><b>Right drag</b> pan</span></div>
        </div>
        <div className="viewport-footer"><span><LocateFixed size={14} /> World space</span><span>{activeChunk.width} × {activeChunk.length} m</span><span>{activeChunk.resolution} × {activeChunk.resolution} cells</span></div>
      </section>

      <aside className="right sidebar" aria-label="Terrain controls">
        <section className="panel parameters">
          <div className="section-title"><SlidersHorizontal size={16} /><h2>Parameters</h2><span className="count">{config.parameters.length}</span><button className="icon-button add" aria-label="Add parameter" title="Add parameter" onClick={() => editParameter()}><Plus size={16} /></button></div>
          <div className="parameter-list">{config.parameters.map(p => <div key={p.id} className="parameter">
            <div className="parameter-top"><button className="parameter-name" title={`Edit ${p.name}`} onClick={() => editParameter(p)}>{p.name}</button><button className="icon-button parameter-settings" aria-label={`Edit ${p.name}`} title={`Edit ${p.name}`} onClick={() => editParameter(p)}><Settings2 size={13} /></button><NumberField label={`${p.name} value`} value={p.value} min={p.min} max={p.max} step={p.step} onChange={value => updateParameter(p.id, value)} /></div>
            <input type="range" aria-label={`${p.name} slider`} min={p.min} max={p.max} step={p.step} value={p.value} style={{ '--fill': `${(p.value - p.min) / (p.max - p.min) * 100}%` } as React.CSSProperties} onChange={event => updateParameter(p.id, Number(event.target.value))} />
            <div className="range-labels"><span>{p.min}</span><span>{p.max}</span></div>
          </div>)}{!config.parameters.length && <p className="empty">Add a parameter to use it in an expression.</p>}</div>
        </section>
        <section className="panel erosion-panel">
          <div className="section-title"><Mountain size={16} /><h2>Erosion</h2></div>
          <div className="erosion-options">{(Object.keys(erosionMethods) as (keyof typeof erosionMethods)[]).map(method => {
            const { label, description } = erosionMethods[method];
            const enabled = config.erosion?.[method] ?? false;
            return <div className="erosion-method" key={method}><label>
              <input type="checkbox" aria-label={label} aria-describedby={`erosion-${method}`} checked={enabled}
                onChange={event => {
                  const enabled = event.currentTarget.checked;
                  setConfig(current => ({ ...current, erosion: { ...current.erosion, [method]: enabled } }));
                }} />
              <span><strong>{label}</strong><small id={`erosion-${method}`}>{description}</small></span>
            </label>{enabled && <div className="erosion-tuning">{controlsByMethod[method].map(key => {
              const field = erosionControls[key];
              const value = config.erosionParameters?.[key] ?? field.value;
              const update = (next: number) => setConfig(current => ({
                ...current, erosionParameters: { ...current.erosionParameters, [key]: next },
              }));
              return <div key={key} className="erosion-control">
                <div><span>{field.label}</span><NumberField {...field} integer={field.step === 1} value={value} onChange={update} /></div>
                <input type="range" aria-label={`${field.label} slider`} min={field.min} max={field.max} step={field.step}
                  value={value} onChange={event => update(event.currentTarget.valueAsNumber)} />
              </div>;
            })}</div>}</div>;
          })}</div>
        </section>
        <section className="panel chunk-panel">
          <div className="section-title"><Settings2 size={16} /><h2>Chunk settings</h2></div>
          <div className="chunk-fields">{(Object.keys(chunkFields) as (keyof Chunk)[]).map(key => {
            const field = chunkFields[key];
            return <label key={key}><span>{field.label}</span><NumberField {...field} integer={field.step === 1} value={config.chunk[key]} onChange={value => setConfig(current => ({ ...current, chunk: { ...current.chunk, [key]: value } }))} /></label>;
          })}</div>
        </section>
        <section className="panel analysis">
          <div className="section-title"><Activity size={16} /><h2>Terrain analysis</h2></div>
          <dl>{statistics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>
        </section>
      </aside>
    </main>
    <footer className="statusbar"><span className={error ? 'status error' : 'status'}><i />{pending ? 'Generating terrain…' : error ? 'Expression error' : 'Terrain ready'}</span><span className="status-seed">Seed <b>{activeChunk.seed}</b></span><span className="status-end">Terrain Lab <b>MVP</b></span></footer>
    {notice && <div role="status" className="toast">{notice}<button className="icon-button" aria-label="Dismiss notification" onClick={() => setNotice('')}><X size={15} /></button></div>}
    {referenceOpen && <div className="modal-backdrop" onClick={() => setReferenceOpen(false)}><section role="dialog" aria-modal="true" aria-label="Built-in function reference" className="modal reference-modal" onClick={event => event.stopPropagation()}>
      <div className="section-title"><BookOpen size={17} /><h2>Built-in function reference</h2><button className="icon-button add" autoFocus aria-label="Close reference" onClick={() => setReferenceOpen(false)}><X size={17} /></button></div>
      <div className="reference-content"><p>Use <code>x</code> and <code>z</code> for world coordinates, <code>pi</code> and <code>e</code> for constants, and <code>+ - * / ^</code> for arithmetic. Parentheses group expressions. Angles use radians. Noise uses the global seed.</p>
        <dl>{reference.map(item => <div key={item.name}><dt><code>{item.name}({item.args})</code></dt><dd>{item.range}</dd></div>)}</dl>
      </div>
    </section></div>}
    {parameterDraft && <div className="modal-backdrop" onClick={() => setParameterDraft(undefined)}><form role="dialog" aria-modal="true" aria-label="Parameter settings" className="modal parameter-modal" onClick={event => event.stopPropagation()} onSubmit={event => { event.preventDefault(); storeParameter(); }}>
      <div className="section-title"><SlidersHorizontal size={17} /><h2>Parameter settings</h2><button type="button" className="icon-button add" aria-label="Close parameter settings" onClick={() => setParameterDraft(undefined)}><X size={17} /></button></div>
      <div className="parameter-form"><label>Name<input autoFocus value={parameterDraft.name} required onChange={event => setParameterDraft({ ...parameterDraft, name: event.target.value })} /></label>
        {(['value', 'min', 'max', 'step'] as const).map(key => <label key={key}>{({ value: 'Value', min: 'Minimum', max: 'Maximum', step: 'Step' })[key]}<input type="number" step="any" required value={Number.isNaN(parameterDraft[key]) ? '' : parameterDraft[key]} onChange={event => setParameterDraft({ ...parameterDraft, [key]: event.target.valueAsNumber })} /></label>)}
        {modalError && <p className="modal-error" role="alert">{modalError}</p>}
        <div className="modal-actions">{config.parameters.some(p => p.id === parameterDraft.id) && <button type="button" onClick={() => { setConfig({ ...config, parameters: config.parameters.filter(p => p.id !== parameterDraft.id) }); setParameterDraft(undefined); }}><Trash2 size={15} /> Delete</button>}<button className="active" type="submit">Apply parameter</button></div>
      </div>
    </form></div>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);

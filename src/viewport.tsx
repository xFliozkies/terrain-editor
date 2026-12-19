import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Terrain } from './terrain';

export type Mode = 'Natural' | 'Relief' | 'Elevation' | 'Slope' | 'Wireframe';
const axisColors = { x: '#ffae71', z: '#80c8ff' };
const natural = ['#474f36', '#69734a', '#8c8b5f', '#a8a17c', '#ccc4a7'].map(color => new THREE.Color(color));
const terrainPalettes = {
  "alpine-pass": ["#263943", "#596c77", "#a7c0c8", "#eef5f4", "#56616a"],
  "canyon": ["#725739", "#a37a52", "#be8e63", "#d7b183", "#9b5034"],
  "cliff-terrain": ["#304a32", "#54744d", "#989777", "#b2ac92", "#77736e"],
  "coastal-cliffs": ["#294f62", "#477d8d", "#bfb296", "#6d8749", "#858078"],
  "grassland": ["#465c2f", "#627f39", "#8aa451", "#a5ad66", "#8c7957"],
  "river-valley": ["#284f59", "#618377", "#587b42", "#9c9b62", "#827360"],
  "savannah": ["#747940", "#a39b51", "#ba9c53", "#cfb37a", "#8f6749"],
  "volcanic-caldera": ["#4a4840", "#59534b", "#75716d", "#958175", "#3d3838"],
};
const elevation = ['#283b89', '#387ec0', '#52c6ac', '#f3ce62', '#e36135'].map(color => new THREE.Color(color));
const gradient = ['#39535e', '#669777', '#d4ba58', '#e3863a', '#c63e38'].map(color => new THREE.Color(color));
const rock = ['#72714e', '#776148', '#594739', '#766052', '#4e413e', '#61534c', '#3e3634'].map(color => new THREE.Color(color));
const palette = (colors: THREE.Color[], value: number, target: THREE.Color) => {
  const index = THREE.MathUtils.clamp(value, 0, 1) * (colors.length - 1);
  return target.copy(colors[Math.floor(index)]).lerp(colors[Math.ceil(index)], index % 1);
};

function makeSurface(segments: number) {
  const stride = segments + 1;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(stride ** 2 * 3), 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(stride ** 2 * 3), 3));
  const indices = [];
  for (let z = 0; z < segments; z++) {
    for (let x = 0; x < segments; x++) {
      const a = z * stride + x;
      indices.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
    }
  }
  geometry.setIndex(indices);
  return geometry;
}

function paintSurface(geometry: THREE.BufferGeometry, terrain: Terrain, mode: Mode) {
  const { heights, slopes, stats } = terrain;
  const colors = geometry.getAttribute('color');
  const color = new THREE.Color();
  const style = terrain.surfaceStyle === 'cliff' ? 'cliff-terrain' : terrain.surfaceStyle;
  const custom = terrain.surfaceColors;
  const colorValues = custom
    ? [custom.low, custom.middle, custom.upper, custom.high, custom.rock]
    : style && terrainPalettes[style];
  const terrainColors = colorValues && colorValues.map(color => new THREE.Color(color));
  const groundColors = terrainColors && terrainColors.slice(0, -1);
  const stoneColor = terrainColors?.at(-1);
  for (let i = 0; i < heights.length; i++) {
    const relative = (heights[i] - stats.min) / (stats.max - stats.min || 1);
    if (mode === 'Relief') color.set('#958674');
    else if (mode === 'Wireframe') color.set('#a7b185');
    else if (mode === 'Slope') palette(gradient, slopes[i] / 90, color);
    else if (mode === 'Elevation') palette(elevation, relative, color);
    else if (groundColors && stoneColor) {
      palette(groundColors, relative, color);
      color.lerp(stoneColor, THREE.MathUtils.smoothstep(slopes[i], 28, 63));
    } else {
      palette(natural, 0.15 + 0.85 * relative, color);
      color.lerp(rock[1], 0.23 * Math.min(slopes[i] / 60, 1));
    }
    colors.setXYZ(i, color.r, color.g, color.b);
  }
  colors.needsUpdate = true;
}

function makeBlock() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));
  return geometry;
}

function updateBlock(geometry: THREE.BufferGeometry, terrain: Terrain, base: number, datum: number, nominalBase: number) {
  const { chunk, heights, baseHeights } = terrain;
  const layerColors = terrain.layerColors?.map(color => new THREE.Color(color)) ?? rock;
  const n = chunk.resolution, stride = n + 1;
  const layers = [0, 0.075, 0.18, 0.33, 0.49, 0.62, 0.79, 1];
  const vertices = 4 * n * rock.length * 6 + 6;
  if (geometry.getAttribute('position').count !== vertices) {
    geometry.dispose();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertices * 3), 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(vertices * 3), 3));
  }
  const positions = geometry.getAttribute('position'), colors = geometry.getAttribute('color');
  const w = chunk.width / 2, l = chunk.length / 2;
  const corners = [[-w, -l], [w, -l], [w, l], [-w, l]];
  const boundary = [(i: number) => i, (i: number) => i * stride + n, (i: number) => n * stride + n - i, (i: number) => (n - i) * stride];
  let offset = 0;
  const color = new THREE.Color();
  function vertex(x: number, y: number, z: number) {
    positions.setXYZ(offset, x, y, z);
    colors.setXYZ(offset++, color.r, color.g, color.b);
  }
  for (let side = 0; side < 4; side++) {
    const [ax, az] = corners[side], [bx, bz] = corners[(side + 1) % 4];
    const sample = (i: number, layer: number) => {
      const t = i / n;
      const x = THREE.MathUtils.lerp(ax, bx, t), z = THREE.MathUtils.lerp(az, bz, t);
      const index = boundary[side](i);
      const ground = (heights[index] - datum) * chunk.scale;
      const originalGround = ((baseHeights?.[index] ?? heights[index]) - datum) * chunk.scale;
      const stratum = layers[layer];
      const relief = Math.sin((x + z) * 0.11) * 0.014 + Math.cos(x * 0.26 - z * 0.19) * 0.008;
      const fraction = stratum + relief * Math.sin(Math.PI * stratum);
      const originalLayer = THREE.MathUtils.lerp(originalGround, nominalBase, fraction);
      const y = layer === 0 ? ground : layer === layers.length - 1 ? base : Math.min(ground, originalLayer);
      return [x, y, z] as const;
    };
    for (let layer = 0; layer < rock.length; layer++) {
      color.copy(layerColors[layer]);
      for (let i = 0; i < n; i++) {
        const a = sample(i, layer), b = sample(i + 1, layer), c = sample(i, layer + 1), d = sample(i + 1, layer + 1);
        color.copy(layerColors[layer]).multiplyScalar(0.94 + 0.06 * Math.sin(i * 0.22 + layer * 1.4));
        vertex(...a); vertex(...b); vertex(...c);
        vertex(...b); vertex(...d); vertex(...c);
      }
    }
  }
  color.copy(layerColors[6]);
  for (const index of [0, 1, 2, 0, 2, 3]) vertex(corners[index][0], base, corners[index][1]);
  positions.needsUpdate = true;
  colors.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
}

export function Viewport({ terrain, mode, block, reset }: { terrain?: Terrain; mode: Mode; block: boolean; reset: number }) {
  const host = useRef<HTMLDivElement>(null);
  const orientation = useRef<HTMLDivElement>(null);
  const engine = useRef<ReturnType<typeof createScene> | null>(null);
  const laidOut = useRef(false);
  const [error, setError] = useState('');
  useEffect(() => {
    try {
      const scene = createScene(host.current!, orientation.current!);
      engine.current = scene;
      return () => {
        scene.dispose();
        engine.current = null;
        laidOut.current = false;
      };
    } catch {
      setError('WebGL is unavailable. Terrain statistics and the expression editor are still available.');
    }
  }, []);
  useEffect(() => {
    if (!terrain || !engine.current) return;
    engine.current.update(terrain);
    if (!laidOut.current) {
      engine.current.reset();
      laidOut.current = true;
    }
  }, [terrain]);
  useEffect(() => {
    if (terrain && engine.current) engine.current.paint(terrain, mode);
  }, [terrain, mode]);
  useEffect(() => { engine.current?.setBlockVisible(block); }, [block]);
  useEffect(() => { if (laidOut.current) engine.current?.reset(); }, [reset]);
  return <>
    <div className="canvas-host" ref={host}>{error && <p className="webgl-error">{error}</p>}</div>
    <div className="axis-guide" ref={orientation} role="img" aria-label="World orientation. Orange points toward increasing X. Blue points toward increasing Z." hidden={!!error}>
      <span className="axis-origin" />
      <span className="axis-x" style={{ color: axisColors.x }}><i /><b>+X</b></span>
      <span className="axis-z" style={{ color: axisColors.z }}><i /><b>+Z</b></span>
    </div>
  </>;
}

function createScene(host: HTMLDivElement, orientation: HTMLDivElement) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  host.append(renderer.domElement);
  renderer.domElement.setAttribute('aria-label', 'Interactive 3D terrain. Drag to orbit, right drag to pan, and scroll to zoom.');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  const inverseRotation = new THREE.Quaternion();
  const axisX = new THREE.Vector3();
  const axisZ = new THREE.Vector3();
  function updateOrientation() {
    inverseRotation.copy(camera.quaternion).invert();
    axisX.set(1, 0, 0).applyQuaternion(inverseRotation);
    axisZ.set(0, 0, 1).applyQuaternion(inverseRotation);
    for (const [name, axis] of [['x', axisX], ['z', axisZ]] as const) {
      const length = Math.hypot(axis.x, axis.y);
      orientation.style.setProperty(`--${name}-length`, `${length * 29}px`);
      orientation.style.setProperty(`--${name}-angle`, `${Math.atan2(-axis.y, axis.x)}rad`);
      orientation.style.setProperty(`--${name}-left`, `${axis.x * 35}px`);
      orientation.style.setProperty(`--${name}-top`, `${-axis.y * 35}px`);
    }
    const overlapping = Math.abs(axisX.x - axisZ.x) < 0.62 && Math.abs(axisX.y - axisZ.y) < 0.55;
    orientation.classList.toggle('axis-labels-close', overlapping);
  }
  updateOrientation();
  const hemi = new THREE.HemisphereLight('#fff5de', '#736757', 1.65);
  const sun = new THREE.DirectionalLight('#fff0d7', 2.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = 0.35;
  sun.shadow.bias = -0.00012;
  scene.add(hemi, sun, sun.target);

  const surfaceMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96 });
  const surface = new THREE.Mesh(makeSurface(8), surfaceMaterial);
  surface.castShadow = true;
  surface.receiveShadow = true;
  const block = new THREE.Mesh(makeBlock(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide }));
  block.castShadow = true;
  block.receiveShadow = true;
  surface.visible = block.visible = false;
  scene.add(surface, block);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.3 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const grid = new THREE.GridHelper(1, 24, '#31352e', '#31352e');
  const gridPositions = grid.geometry.getAttribute('position');
  const gridColors = grid.geometry.getAttribute('color');
  const xColor = new THREE.Color(axisColors.x);
  const zColor = new THREE.Color(axisColors.z);
  const atCenter = (coordinate: number) => Math.abs(coordinate) < 1e-6;
  for (let i = 0; i < gridPositions.count; i += 2) {
    const color = atCenter(gridPositions.getZ(i)) && atCenter(gridPositions.getZ(i + 1)) ? xColor
      : atCenter(gridPositions.getX(i)) && atCenter(gridPositions.getX(i + 1)) ? zColor : undefined;
    if (color) {
      gridColors.setXYZ(i, color.r, color.g, color.b);
      gridColors.setXYZ(i + 1, color.r, color.g, color.b);
    }
  }
  scene.add(grid);
  let segments = 8, extent = 130, centerY = 0, baseY = -30;
  let blockShown = true;
  let currentMode: Mode = 'Natural';
  function lightTerrain() {
    const relief = currentMode === 'Relief';
    hemi.intensity = relief ? 0.60 : 1.65;
    sun.intensity = relief ? 3 : 2.5;
    sun.position.set(-extent, extent * (relief ? 0.48 : 1.7) + centerY, extent * (relief ? 0.34 : -0.6));
    sun.shadow.normalBias = extent / (relief ? 340 : 420);
  }
  let animation: number | undefined;
  function requestRender() {
    animation ??= requestAnimationFrame(render);
  }
  function render() {
    animation = undefined;
    controls.update();
    renderer.render(scene, camera);
  }
  function updateCamera() {
    updateOrientation();
    requestRender();
  }
  function updateScene() {
    renderer.shadowMap.needsUpdate = true;
    requestRender();
  }
  controls.addEventListener('change', updateCamera);
  renderer.domElement.addEventListener('webglcontextrestored', updateScene);
  function resize() {
    const width = host.clientWidth, height = host.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    requestRender();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  return {
    setBlockVisible(visible: boolean) {
      blockShown = visible;
      block.visible = visible && surface.visible;
      updateScene();
    },
    reset() {
      controls.enableDamping = false;
      controls.update();
      controls.target.set(0, centerY - extent * 0.16, 0);
      const distance = extent * 2.38 / Math.min(1, camera.aspect);
      camera.position.copy(new THREE.Vector3(1.03, 0.89, 1.32).normalize().multiplyScalar(distance)).add(controls.target);
      controls.update();
      controls.enableDamping = true;
      requestRender();
    },
    update(terrain: Terrain) {
      const { chunk, stats, heights } = terrain;
      if (segments !== chunk.resolution) {
        segments = chunk.resolution;
        surface.geometry.dispose();
        surface.geometry = makeSurface(segments);
      }
      const stride = segments + 1;
      const datum = Math.min(terrain.baseMin, 0);
      const positions = surface.geometry.getAttribute('position');
      for (let j = 0; j < stride; j++) {
        for (let i = 0; i < stride; i++) {
          const index = j * stride + i;
          positions.setXYZ(index, (i / segments - 0.5) * chunk.width, (heights[index] - datum) * chunk.scale, (j / segments - 0.5) * chunk.length);
        }
      }
      positions.needsUpdate = true;
      surface.geometry.computeVertexNormals();
      surface.geometry.computeBoundingSphere();
      const nominalBase = -chunk.depth * chunk.scale;
      baseY = Math.min(nominalBase, (stats.min - datum - 0.01) * chunk.scale);
      updateBlock(block.geometry, terrain, baseY, datum, nominalBase);
      surface.visible = true;
      block.visible = blockShown;
      extent = Math.max(chunk.width, chunk.length, (stats.max - datum) * chunk.scale - baseY);
      centerY = ((stats.max - datum) * chunk.scale + baseY) / 2;
      grid.position.y = baseY - extent * 0.014;
      grid.scale.setScalar(extent * 3);
      floor.position.y = grid.position.y - extent * 0.002;
      floor.scale.setScalar(extent * 3);
      lightTerrain();
      sun.target.position.y = centerY;
      const shadow = sun.shadow.camera;
      shadow.left = shadow.bottom = -extent;
      shadow.right = shadow.top = extent;
      shadow.far = extent * 6;
      shadow.updateProjectionMatrix();
      camera.near = Math.max(extent / 2000, 0.01);
      camera.far = extent * 30;
      camera.updateProjectionMatrix();
      controls.minDistance = extent * 0.06;
      controls.maxDistance = extent * 12;
      updateScene();
    },
    paint(terrain: Terrain, mode: Mode) {
      currentMode = mode;
      lightTerrain();
      surfaceMaterial.wireframe = mode === 'Wireframe';
      paintSurface(surface.geometry, terrain, mode);
      updateScene();
    },
    dispose() {
      if (animation !== undefined) cancelAnimationFrame(animation);
      observer.disconnect();
      controls.removeEventListener('change', updateCamera);
      renderer.domElement.removeEventListener('webglcontextrestored', updateScene);
      controls.dispose();
      surface.geometry.dispose();
      surfaceMaterial.dispose();
      block.geometry.dispose();
      block.material.dispose();
      floor.geometry.dispose();
      floor.material.dispose();
      grid.dispose();
      sun.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

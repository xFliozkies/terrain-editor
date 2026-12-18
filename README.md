# Terrain Lab

Terrain Lab is a local browser workspace for composing procedural height functions and inspecting a sampled terrain chunk in Three.js.

## Run locally

Install Node.js 20.19+ or 22.12+, then run the following commands from this directory.

```sh
npm ci
npm run dev
```

Open http://localhost:5173. For access from another device on your local network, start Vite with `npm run dev -- --host 0.0.0.0` and open `http://<computer-LAN-IP>:5173` on that device. Allow the port through your local firewall if necessary.

Run `npm test` for the evaluator, sampling, and persistence tests. Run `npm run build` to type-check and build the static application into `dist/`.

## Experiment with terrain

- Choose an editable preset or add custom functions. In each function editor, enter the right-hand side of the function. Reference custom functions as `name(x, z)` in other definitions and in the final height expression.
- Create named numerical parameters using **Parameters**, then use them by name in expressions. Changing values or expressions refreshes the preview automatically. If generation fails, the last valid terrain stays visible.
- Drag to orbit, scroll to zoom, and right-drag to pan. Use the viewport toolbar to reset the camera, hide the geological block, or inspect elevations, slopes, and mesh topology.
- Use **Save** and **Load** for the browser's local configuration slot, or **Export** and **Import** to keep multiple JSON configurations.
- Chunk coordinates are integer indices. Each axis samples from `chunkIndex * chunkSize` through `(chunkIndex + 1) * chunkSize`, inclusive. Mesh resolution is the number of cells per axis. Statistics count only the sampled surface. Slope uses numerical derivatives in world units. The block base is the configured depth below the lower of zero and the minimum pre-erosion elevation, and the vertical scale applies only to the rendered geometry.

## Erosion

Select **Fractal Terrain**, then turn on a method in the **Erosion** panel. Each toggle applies to the current preview. Try one method at a time to compare them, or combine them. Combined passes run in hydraulic, thermal, then stream-power order. Enabled methods show sliders and numerical inputs for their parameters. Settings are included in local saves and JSON exports. The cutaway layers follow the pre-erosion surface, and the eroded surface trims or covers those layers. If a cut reaches below the configured base, the floor extends just far enough to keep the block closed.

- **Hydraulic** follows the droplet technique described by [Sebastian Lague](https://github.com/SebLague/Hydraulic-Erosion/blob/master/Assets/Scripts/Erosion.cs). Seeded droplets follow the slope with inertia, pick up sediment through a weighted brush, deposit it locally, and evaporate.
- **Thermal** moves material toward lower neighbors when a slope exceeds the adjustable talus angle (30° by default).
- **Stream power** splits drainage among downhill neighbors, cuts based on slope and upstream area, and blends nearby incision to soften grid artifacts. Hydraulic and stream-power cuts have adjustable depth limits.

Erosion runs on the sampled heightmap in the terrain worker. It simulates aligned regions of 2 × 2 chunks and gradually fades the erosion effect at the outer region boundaries to preserve matching elevations between neighboring chunks with compatible settings. Elevation and slope analysis reflects the eroded surface.

For a controlled visual comparison, choose **Hydraulic Mountains**, switch the viewport to **Relief**, and hide the geological block. This preset starts with smooth peaks and a 320-cell mesh. Toggle **Hydraulic** to compare the same surface before and after erosion. **Brush radius** controls how widely each droplet removes material, **Max droplet steps** controls its travel limit, and **Sediment smoothing passes** soften small pits and spikes in the hydraulic height change.

## Compare generation performance

From this checkout, run `node --import tsx tools/benchmark-terrain.mjs /path/to/baseline`. Both checkouts need their dependencies installed. The script compares median evaluation and terrain generation times across five measured runs after two warmups, and checks that heights, slopes, and statistics match. Browser rendering time is measured separately.

Dragging a terrain or erosion slider runs a lower-resolution simulation with a smaller droplet budget. The viewport applies the resulting changes to the existing detailed mesh, so its resolution stays stable during the drag. The viewport status identifies the approximation. The hydraulic preview scales brush size and droplet travel for its coarser grid. Full-resolution refinement begins when the slider pauses or is released, and the displayed mesh blends into the exact result when it is ready.

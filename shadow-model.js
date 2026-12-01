// Coordinates: x right, y up, z from the wall into the room. All lengths are mm.
(() => {
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  function oval(x, y, cx, cy, width, height, angle) {
    const dx = x - cx;
    const dy = y - cy;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return ((dx * c + dy * s) / width) ** 2 + ((dy * c - dx * s) / height) ** 2 < 1;
  }

  function butterfly(x, y) {
    x = Math.abs(x);
    if (Math.abs(x - Math.abs(y)) <= 0.013) return false;
    const wings = oval(x, y, 0.247, 0.180, 0.240, 0.111, 0.52)
      || oval(x, y, 0.226, -0.162, 0.147, 0.079, -0.53);
    const marks = oval(x, y, 0.30, -0.30, 0.039, 0.017, -0.55)
      || oval(x, y, 0.20, 0.38, 0.066, 0.015, 0.87);
    const cuts = oval(x, y, 0.424, 0.224, 0.135, 0.016, 0.45)
      || oval(x, y, 0.313, -0.205, 0.102, 0.012, -0.64);
    return marks || (wings && !cuts);
  }

  function sampleImage(source, x, y, threshold) {
    if (!source) return butterfly(x, y);
    const { width, height, gray } = source;
    const scale = Math.max(width, height);
    const px = Math.floor(x * scale + width / 2);
    const py = Math.floor(-y * scale + height / 2);
    return px >= 0 && py >= 0 && px < width && py < height && gray[py * width + px] < threshold;
  }

  function componentsIn(mask, cols, rows, markParts = false) {
    const seen = new Uint8Array(mask.length);
    const queue = new Int32Array(mask.length);
    const largest = [];
    let count = 0;
    for (let start = 0; start < mask.length; start++) {
      if (!mask[start] || seen[start]) continue;
      count++;
      // The FDM check only needs to know whether the eroded material splits.
      if (!markParts && count > 1) return { count };
      let end = 1;
      seen[start] = 1;
      queue[0] = start;
      for (let head = 0; head < end; head++) {
        const k = queue[head];
        const x = k % cols;
        const y = Math.floor(k / cols);
        for (let side = 0; side < 4; side++) {
          if ((side === 0 && x === 0) || (side === 1 && x === cols - 1) ||
              (side === 2 && y === 0) || (side === 3 && y === rows - 1)) continue;
          const next = k + (side === 0 ? -1 : side === 1 ? 1 : side === 2 ? -cols : cols);
          if (mask[next] && !seen[next]) {
            seen[next] = 1;
            queue[end++] = next;
          }
        }
      }
      if (markParts && (largest.length < 17 || end > largest.at(-1).cells)) {
        largest.push({ x: start % cols, y: Math.floor(start / cols), cells: end });
        largest.sort((a, b) => b.cells - a.cells);
        if (largest.length > 17) largest.pop();
      }
    }
    return { count, markers: largest.slice(1) };
  }

  function printableCore(mask, cols, rows, cellWidth, cellDepth, targetWidth) {
    // Measure whether a disk of the target width fits around each cell centre.
    // A horizontal run gives the distance to the material edge at every column.
    const clearance = new Uint16Array(mask.length);
    for (let y = 0; y < rows; y++) {
      const start = y * cols;
      for (let x = 0, run = 0; x < cols; x++) {
        const k = start + x;
        run = mask[k] ? run + 1 : 0;
        clearance[k] = run;
      }
      for (let x = cols - 1, run = 0; x >= 0; x--) {
        const k = start + x;
        run = mask[k] ? run + 1 : 0;
        clearance[k] = Math.min(clearance[k], run);
      }
    }

    const radius = targetWidth / 2;
    const reach = Math.max(0, Math.ceil(radius / cellDepth - 0.5));
    const slices = [];
    for (let row = -reach; row <= reach; row++) {
      const dy = Math.max(0, Math.abs(row) - 0.5) * cellDepth;
      if (dy >= radius) continue;
      const dx = Math.sqrt(radius * radius - dy * dy);
      const minCells = Math.ceil(dx / cellWidth + 0.5 - 1e-8);
      slices.push({ row, minCells });
    }

    const core = new Uint8Array(mask.length);
    for (let y = reach; y < rows - reach; y++) {
      for (let x = 0; x < cols; x++) {
        const k = y * cols + x;
        if (!clearance[k]) continue;
        let fits = true;
        for (const { row, minCells } of slices) {
          if (clearance[k + row * cols] < minCells) {
            fits = false;
            break;
          }
        }
        core[k] = Number(fits);
      }
    }
    return core;
  }

  function build(settings, source) {
    const { body, depth, thickness, step, gap, led, field, dx, dy, threshold, polarity } = settings;
    const width = body + thickness;
    const half = width / 2;
    const cols = Math.ceil(width / step);
    const rows = Math.ceil(depth / step);
    const masks = Array.from({ length: 4 }, () => new Uint8Array(cols * rows).fill(255));
    let apertures = 0;
    for (let row = 0; row < rows; row++) {
      const localDepth = (row + 0.5) * depth / rows;
      if (localDepth >= led) break;
      const magnification = (gap + led) / (led - localDepth);
      const r = half * magnification;
      for (let col = 0; col < cols; col++) {
        const u = ((col + 0.5) * width / cols - half) * magnification;
        for (let side = 0; side < 4; side++) {
          const x = side === 0 ? u : side === 1 ? r : side === 2 ? -u : -r;
          const y = side === 0 ? r : side === 1 ? -u : side === 2 ? -r : u;
          const wallX = (x - dx) / field;
          const wallY = (y + dy) / field;
          const dark = sampleImage(source, wallX, wallY, threshold);
          const invert = settings.invert && Math.abs(wallX) <= 0.5 && Math.abs(wallY) <= 0.5;
          if ((dark === (polarity === "light")) !== Boolean(invert)) {
            masks[side][row * cols + col] = 0;
            apertures++;
          }
        }
      }
    }
    const diagnostics = masks.map(mask => {
      const { count, markers } = componentsIn(mask, cols, rows, true);
      let fdm = null;
      if (count === 1 && settings.fdmWidth > 0) {
        const core = printableCore(mask, cols, rows, width / cols, depth / rows, settings.fdmWidth);
        const result = componentsIn(core, cols, rows).count;
        if (result === 0) fdm = "thin";
        if (result > 1) fdm = "neck";
      }
      return { count, markers, fdm };
    });
    return { width, cols, rows, masks, apertures, diagnostics };
  }

  // Follow the union boundary of the actual material. Adjacent cells share no cut line.
  function contours(mask, cols, rows) {
    const stride = cols + 1;
    const outgoing = new Uint8Array(stride * (rows + 1));
    const advance = [1, stride, -1, -stride];
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const k = y * cols + x;
        if (!mask[k]) continue;
        const a = y * stride + x;
        if (!y || !mask[k - cols]) outgoing[a] |= 1;
        if (x === cols - 1 || !mask[k + 1]) outgoing[a + 1] |= 2;
        if (y === rows - 1 || !mask[k + cols]) outgoing[a + stride + 1] |= 4;
        if (!x || !mask[k - 1]) outgoing[a + stride] |= 8;
      }
    }
    const loops = [];
    for (let start = 0; start < outgoing.length; start++) {
      while (outgoing[start]) {
        let direction = [0, 1, 2, 3].find(d => outgoing[start] & (1 << d));
        let at = start;
        const points = [start];
        do {
          outgoing[at] &= ~(1 << direction);
          at += advance[direction];
          if (at === start) break;
          const next = [1, 0, 3, 2].map(turn => (direction + turn) % 4)
            .find(d => outgoing[at] & (1 << d));
          if (next !== direction) points.push(at);
          direction = next;
        } while (direction !== undefined);
        loops.push(points.map(p => [p % stride, Math.floor(p / stride)]));
      }
    }
    return loops;
  }

  function path(model, side, depth) {
    return contours(model.masks[side], model.cols, model.rows).map(loop =>
      loop.map(([x, y], i) => (i ? "L" : "M") +
        (x * model.width / model.cols).toFixed(3) + " " + (y * depth / model.rows).toFixed(3)
      ).join("") + "Z"
    ).join("");
  }

  // One ideal point-source ray for the 2D fallback. The main 3D view also samples LED radius.
  function isLit(x, y, s, model) {
    const extent = Math.max(Math.abs(x), Math.abs(y));
    const half = s.body / 2;
    if (s.rearPlate !== false && extent * s.led / (s.gap + s.led) <= half + s.thickness) return false;
    if (extent === 0) return true;
    const side = Math.abs(y) >= Math.abs(x) ? (y > 0 ? 0 : 2) : (x > 0 ? 1 : 3);
    const tangent = side === 0 ? x : side === 1 ? -y : side === 2 ? -x : y;
    for (const r of [half, half + s.thickness / 2, half + s.thickness]) {
      const t = r / extent;
      const d = (1 - t) * (s.gap + s.led) - s.gap;
      if (d < 0 || d >= s.depth) continue;
      const u = tangent * t;
      if (Math.abs(u) > model.width / 2) continue;
      const col = clamp(Math.floor((u / model.width + 0.5) * model.cols), 0, model.cols - 1);
      const row = clamp(Math.floor(d / s.depth * model.rows), 0, model.rows - 1);
      if (model.masks[side][row * model.cols + col]) return false;
    }
    return true;
  }

  globalThis.ShadowModel = { clamp, build, path, sampleImage, isLit };
})();

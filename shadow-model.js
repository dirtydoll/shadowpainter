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

  function cornerContacts(mask, cols, rows) {
    let count = 0;
    for (let y = 0; y + 1 < rows; y++) {
      for (let x = 0; x + 1 < cols; x++) {
        const k = y * cols + x;
        const a = mask[k], b = mask[k + 1], c = mask[k + cols], d = mask[k + cols + 1];
        if (a === d && b === c && a !== b) count++;
      }
    }
    return count;
  }

  function panelProfile(settings) {
    const { body, thickness, depth, led, rim = 0 } = settings;
    const half = body / 2;
    const midline = half + thickness / 2;
    const width = body + thickness;
    // At each corner one panel meets the end of the next. All four blanks are identical.
    const tangentOrigin = half + thickness;
    const ratios = [half / midline, (half + thickness) / midline];
    function safeRange(pivot, size) {
      const low = Math.max(...ratios.map(r => pivot + (rim - pivot) / r));
      const high = Math.min(...ratios.map(r => pivot + (size - rim - pivot) / r));
      return [low, high];
    }
    return {
      half, midline, width, tangentOrigin, depth, led, thickness,
      xSafe: safeRange(tangentOrigin, width), ySafe: safeRange(led, depth)
    };
  }

  function facePoint(profile, x, y, outer) {
    const { half, midline, thickness, tangentOrigin, width, depth, led, xSafe, ySafe } = profile;
    const ratio = (half + (outer ? thickness : 0)) / midline;
    // Leave the rectangular blank fixed. The solid margin transitions to the ray-aligned section.
    function warp(value, pivot, size, [lo, hi]) {
      const target = q => pivot + (q - pivot) * ratio;
      if (value < lo && lo > 0) return value / lo * target(lo);
      if (value > hi && hi < size) return size - (size - value) / (size - hi) * (size - target(hi));
      return target(value);
    }
    return [warp(x, tangentOrigin, width, xSafe), warp(y, led, depth, ySafe), outer ? thickness : 0];
  }

  function build(settings, source) {
    const { depth, step, gap, led, field, dx, dy, threshold, polarity } = settings;
    const profile = panelProfile(settings);
    const { width, midline, tangentOrigin, xSafe, ySafe } = profile;
    const cols = Math.ceil(width / step);
    const rows = Math.ceil(depth / step);
    const cellWidth = width / cols, cellDepth = depth / rows;
    const rim = settings.rim ?? 0;
    const [x0, x1] = settings.aimed ? xSafe : [rim, width - rim];
    const [y0, y1] = settings.aimed ? ySafe : [rim, depth - rim];
    const masks = Array.from({ length: 4 }, () => new Uint8Array(cols * rows).fill(255));
    let apertures = 0;
    for (let row = 0; row < rows; row++) {
      const localDepth = (row + 0.5) * cellDepth;
      if (localDepth >= led) break;
      if (row * cellDepth < y0 - 1e-8 || (row + 1) * cellDepth > y1 + 1e-8) continue;
      const magnification = (gap + led) / (led - localDepth);
      const r = midline * magnification;
      for (let col = 0; col < cols; col++) {
        if (col * cellWidth < x0 - 1e-8 || (col + 1) * cellWidth > x1 + 1e-8) continue;
        const u = ((col + 0.5) * cellWidth - tangentOrigin) * magnification;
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
        const scale = settings.aimed ? profile.half / midline : 1;
        const core = printableCore(mask, cols, rows, cellWidth * scale, cellDepth * scale, settings.fdmWidth);
        const result = componentsIn(core, cols, rows).count;
        if (result === 0) fdm = "thin";
        if (result > 1) fdm = "neck";
      }
      return { count, markers, fdm, corners: cornerContacts(mask, cols, rows) };
    });
    return { width, cols, rows, masks, apertures, diagnostics, profile };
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

  // Point-source ray for the placement search and 2D fallback.
  function isLit(x, y, s, model) {
    const extent = Math.max(Math.abs(x), Math.abs(y));
    const half = s.body / 2;
    const distance = s.gap + s.led;
    if (s.rearPlate !== false && extent * (s.led - 2) / distance <= half + s.thickness + 2.5) return false;
    if (extent === 0) return true;
    const { midline, tangentOrigin } = model.profile;
    for (let side = 0; side < 4; side++) {
      const radial = side === 0 ? y : side === 1 ? x : side === 2 ? -y : -x;
      if (radial <= half) continue;
      const tangent = side === 0 ? x : side === 1 ? -y : side === 2 ? -x : y;
      for (let face = 0; face < 3; face++) {
        const r = half + face * s.thickness / 2;
        const t = r / radial;
        let depth = s.led - t * distance;
        let u = tangent * t + tangentOrigin;
        if (u < 0 || u > model.width || depth < 0 || depth >= s.depth) continue;
        if (s.aimed) {
          u = tangent * midline / radial + tangentOrigin;
          depth = s.led - midline / radial * distance;
          if (u < 0 || u > model.width || depth < 0 || depth >= s.depth) return false;
        }
        const col = clamp(Math.floor(u / model.width * model.cols), 0, model.cols - 1);
        const row = clamp(Math.floor(depth / s.depth * model.rows), 0, model.rows - 1);
        if (model.masks[side][row * model.cols + col]) return false;
      }
    }
    return true;
  }

  function suggestPlacement(settings, source) {
    const grid = 50;
    const samples = [];
    for (let iy = 0; iy < grid; iy++) {
      for (let ix = 0; ix < grid; ix++) {
        const ux = (ix + 0.5) / grid - 0.5, uy = (iy + 0.5) / grid - 0.5;
        const dark = sampleImage(source, ux, uy, settings.threshold);
        samples.push({ x: ux * settings.field, y: uy * settings.field, dark,
          lit: (dark === (settings.polarity === "light")) !== Boolean(settings.invert) });
      }
    }
    function candidate(dx, dy, fine) {
      const s = { ...settings, dx, dy };
      if (!fine) {
        s.step = Math.max(0.65, settings.step * 2);
        s.fdmWidth = 0;
      }
      const model = build(s, source);
      let lost = 0, subject = 0, falseLight = 0;
      for (const p of samples) {
        const lit = isLit(p.x + dx, p.y - dy, s, model);
        if (p.dark) {
          subject++;
          lost += Number(lit !== p.lit);
        } else {
          falseLight += Number(lit !== p.lit);
        }
      }
      const islands = model.diagnostics.reduce((n, d) => n + (d.count ? d.count - 1 : 1), 0);
      const corners = model.diagnostics.reduce((n, d) => n + d.corners, 0);
      const thin = model.diagnostics.filter(d => d.fdm).length;
      const error = 0.8 * lost / Math.max(1, subject) + 0.2 * falseLight / Math.max(1, samples.length - subject);
      const movement = Math.hypot(dx - settings.dx, dy - settings.dy);
      return { dx, dy, islands, corners, thin, error, movement };
    }
    const compare = (a, b) => a.islands - b.islands || a.corners - b.corners || a.thin - b.thin ||
      a.error - b.error || a.movement - b.movement;
    const offsets = [-48, -24, 0, 24, 48];
    const keys = new Set();
    const coarse = [];
    for (const x of offsets) {
      for (const y of offsets) {
        const dx = clamp(settings.dx + x, -120, 120), dy = clamp(settings.dy + y, -120, 120);
        const key = dx + "," + dy;
        if (keys.has(key)) continue;
        keys.add(key);
        coarse.push(candidate(dx, dy, false));
      }
    }
    const start = candidate(settings.dx, settings.dy, true);
    const finalists = coarse.sort(compare).filter(a => a.dx !== settings.dx || a.dy !== settings.dy).slice(0, 4);
    return { best: [start, ...finalists.map(a => candidate(a.dx, a.dy, true))].sort(compare)[0], start };
  }

  globalThis.ShadowModel = { clamp, build, path, sampleImage, isLit, facePoint, suggestPlacement };
})();

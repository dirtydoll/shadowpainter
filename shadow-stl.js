// Extrude the exact panel mask into a binary STL in millimetres.
(() => {
  function rowBands(mask, cols, rows) {
    const bands = [];
    for (let y = 0; y < rows; y++) {
      const edges = [];
      let before = false;
      for (let x = 0; x <= cols; x++) {
        const stock = x < cols && !!mask[y * cols + x];
        if (stock !== before) edges.push(x);
        before = stock;
      }
      const previous = bands.at(-1);
      if (previous && previous.edges.length === edges.length && edges.every((x, i) => x === previous.edges[i])) {
        previous.end = y + 1;
      } else {
        bands.push({ start: y, end: y + 1, edges });
      }
    }
    return bands;
  }

  function upperBound(edges, x) {
    let low = 0;
    let high = edges.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (edges[mid] <= x) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  function partition(left, right, other) {
    const points = [left];
    for (let i = upperBound(other, left); i < other.length && other[i] < right; i++) points.push(other[i]);
    points.push(right);
    return points;
  }

  function mesh(model, side, depth, thickness, aimed = false) {
    const mask = model.masks[side];
    const bands = rowBands(mask, model.cols, model.rows);
    const sx = model.width / model.cols;
    const sy = depth / model.rows;
    const writer = stlWriter("ShadowPainter panel");
    const { triangle } = writer;
    const point = (x, y, outer) => aimed
      ? ShadowModel.facePoint(model.profile, x, y, outer)
      : [x, y, outer ? thickness : 0];

    for (let i = 0; i < bands.length; i++) {
      const { start, end, edges } = bands[i];
      const above = bands[i - 1]?.edges ?? [];
      const below = bands[i + 1]?.edges ?? [];
      for (let j = 0; j < edges.length; j += 2) {
        const left = edges[j], right = edges[j + 1];
        const cx = (left + right) * sx / 2, cy = (start + end) * sy / 2;
        const centerInner = point(cx, cy, false), centerOuter = point(cx, cy, true);
        const top = partition(left, right, above);
        const bottom = partition(left, right, below);

        function edge(ax, ay, bx, by, exposed) {
          const a0 = point(ax * sx, ay * sy, false), b0 = point(bx * sx, by * sy, false);
          const a1 = point(ax * sx, ay * sy, true), b1 = point(bx * sx, by * sy, true);
          triangle(centerOuter, a1, b1);
          triangle(centerInner, b0, a0);
          if (exposed) {
            triangle(b1, a1, a0);
            triangle(b1, a0, b0);
          }
        }

        // Include adjacent band junctions so triangles share the full edge at each seam.
        for (let k = 1; k < top.length; k++) {
          const x = (top[k - 1] + top[k]) / 2;
          edge(top[k - 1], start, top[k], start, upperBound(above, x) % 2 === 0);
        }
        edge(right, start, right, end, true);
        for (let k = bottom.length - 1; k > 0; k--) {
          const x = (bottom[k] + bottom[k - 1]) / 2;
          edge(bottom[k], end, bottom[k - 1], end, upperBound(below, x) % 2 === 0);
        }
        edge(left, end, left, start, true);
      }
    }

    return writer.finish();
  }

  function stlWriter(label) {
    const blockSize = 4096;
    const blocks = [];
    let buffer, count = 0;

    function triangle(a, b, c) {
      if (count >= 1500000) throw new Error("Слишком много деталей для STL. Увеличьте шаг сетки.");
      const offset = (count % blockSize) * 50;
      if (!offset) {
        buffer = new DataView(new ArrayBuffer(blockSize * 50));
        blocks.push(buffer.buffer);
      }
      const u = b.map((v, i) => v - a[i]);
      const v = c.map((val, i) => val - a[i]);
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const length = Math.hypot(...n);
      for (let i = 0; i < 3; i++) {
        buffer.setFloat32(offset + i * 4, n[i] / length, true);
        buffer.setFloat32(offset + (i + 3) * 4, a[i], true);
        buffer.setFloat32(offset + (i + 6) * 4, b[i], true);
        buffer.setFloat32(offset + (i + 9) * 4, c[i], true);
      }
      count++;
    }

    function finish() {
      const header = new DataView(new ArrayBuffer(84));
      new Uint8Array(header.buffer).set(new TextEncoder().encode(label + " | millimetres"));
      header.setUint32(80, count, true);
      if (count % blockSize) blocks[blocks.length - 1] = blocks.at(-1).slice(0, count % blockSize * 50);
      return new Blob([header.buffer, ...blocks], { type: "model/stl" });
    }

    return { triangle, finish };
  }

  function gaugeWidths(thickness) {
    return [0.15, 0.25, 0.35, 0.45].map(clearance => Math.round((thickness + clearance) * 20) / 20);
  }

  function gauge(thickness) {
    const width = 40, depth = 14, grid = 20;
    const cols = width * grid, rows = depth * grid;
    const mask = new Uint8Array(cols * rows).fill(255);
    for (const [i, slot] of gaugeWidths(thickness).entries()) {
      const start = (5 + i * 10) * grid - Math.floor(slot * grid / 2);
      const end = start + Math.round(slot * grid);
      for (let y = rows - 8 * grid; y < rows; y++) {
        mask.fill(0, y * cols + start, y * cols + end);
      }
    }
    for (let y = 0; y < 2 * grid; y++) mask.fill(0, y * cols, y * cols + 2 * grid);
    return mesh({ width, cols, rows, masks: [mask] }, 0, depth, 3);
  }

  // A square, closed end plate with a continuous two-millimetre seating groove.
  function cap(settings, clearance) {
    const r = settings.body / 2;
    const slotInner = r - clearance / 2, slotOuter = r + settings.thickness + clearance / 2;
    const size = r + settings.thickness + 2.5;
    const axes = [-size, -slotOuter, -slotInner, slotInner, slotOuter, size].map(v => v + size);
    const cells = axes.length - 1;
    const base = 3, high = 5;
    const writer = stlWriter("ShadowPainter square grooved end plate");
    const { triangle } = writer;

    function height(x, y) {
      if (x < 0 || y < 0 || x >= cells || y >= cells) return 0;
      return x === 0 || x === cells - 1 || y === 0 || y === cells - 1 || (x === 2 && y === 2) ? high : base;
    }

    for (let y = 0; y < cells; y++) {
      for (let x = 0; x < cells; x++) {
        const h = height(x, y);
        const square = [[axes[x], axes[y]], [axes[x + 1], axes[y]], [axes[x + 1], axes[y + 1]], [axes[x], axes[y + 1]]];
        const top = square.map(p => [...p, h]), bottom = square.map(p => [...p, 0]);
        triangle(top[0], top[1], top[2]);
        triangle(top[0], top[2], top[3]);
        triangle(bottom[2], bottom[1], bottom[0]);
        triangle(bottom[3], bottom[2], bottom[0]);
        const adjacent = [height(x, y - 1), height(x + 1, y), height(x, y + 1), height(x - 1, y)];
        for (let i = 0; i < 4; i++) {
          const a = square[i], b = square[(i + 1) % 4];
          for (const [low, upper] of [[0, base], [base, high]]) {
            if (adjacent[i] > low || h < upper) continue;
            triangle([...b, upper], [...a, upper], [...a, low]);
            triangle([...b, upper], [...a, low], [...b, low]);
          }
        }
      }
    }
    return writer.finish();
  }

  globalThis.ShadowStl = { mesh, gaugeWidths, gauge, cap };
})();

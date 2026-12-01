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

  function mesh(model, side, depth, thickness) {
    const mask = model.masks[side];
    const bands = rowBands(mask, model.cols, model.rows);
    const sx = model.width / model.cols;
    const sy = depth / model.rows;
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

    for (let i = 0; i < bands.length; i++) {
      const { start, end, edges } = bands[i];
      const above = bands[i - 1]?.edges ?? [];
      const below = bands[i + 1]?.edges ?? [];
      for (let j = 0; j < edges.length; j += 2) {
        const left = edges[j], right = edges[j + 1];
        const cx = (left + right) * sx / 2, cy = (start + end) * sy / 2;
        const top = partition(left, right, above);
        const bottom = partition(left, right, below);

        function edge(ax, ay, bx, by, exposed) {
          const a0 = [ax * sx, ay * sy, 0], b0 = [bx * sx, by * sy, 0];
          const a1 = [a0[0], a0[1], thickness], b1 = [b0[0], b0[1], thickness];
          triangle([cx, cy, thickness], a1, b1);
          triangle([cx, cy, 0], b0, a0);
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

    const header = new DataView(new ArrayBuffer(84));
    new Uint8Array(header.buffer).set(new TextEncoder().encode("ShadowPainter panel | millimetres"));
    header.setUint32(80, count, true);
    if (count % blockSize) blocks[blocks.length - 1] = blocks.at(-1).slice(0, count % blockSize * 50);
    return new Blob([header.buffer, ...blocks], { type: "model/stl" });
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

  globalThis.ShadowStl = { mesh, gaugeWidths, gauge };
})();

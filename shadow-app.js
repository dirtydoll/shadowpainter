(() => {
  const $ = id => document.getElementById(id);
  const { clamp, build, path, suggestPlacement } = ShadowModel;
  const standard = { width: 120, depth: 80, thickness: 2 };
  const names = ["Верхняя", "Правая", "Нижняя", "Левая"];
  const panelKeys = ["top", "right", "bottom", "left"];
  const stage = $("stage");
  const view = { yaw: 0.49, pitch: 0.25, mode: "orbit" };
  let source = null;
  let sourceRevision = 0;
  let fileRevision = 0;
  let current = null;
  let preview = null;
  let geometryKey;
  let desired = 0;
  let pending = null;
  let active = null;
  let frame = 0;
  let drag = null;
  let paths = [];
  let worker = null;
  let render3d;
  let placing = null, placementId = 0, priorPosition = null, packing = false;

  $("panels").innerHTML = names.map((name, i) => `
    <article class="panel" id="panel${i}">
      <h3>${name}</h3>
      <canvas id="p${i}" aria-label="Контуры панели: ${name.toLowerCase()}"></canvas>
      <p class="panel-status" id="status${i}" hidden></p>
      <div class="actions">
        <button type="button" data-side="${i}" data-format="svg" disabled>SVG</button>
        <button type="button" data-side="${i}" data-format="stl" disabled>STL</button>
        <button type="button" data-side="${i}" data-format="scad" disabled>OpenSCAD</button>
      </div>
    </article>
  `).join("");

  function readNumber(id) {
    const node = $(id);
    const raw = Number.isFinite(node.valueAsNumber) ? node.valueAsNumber : Number(node.defaultValue);
    return clamp(raw, Number(node.min), Number(node.max));
  }

  function readSettings() {
    const custom = $("customFormat").checked;
    const depth = custom ? readNumber("depth") : standard.depth;
    const thickness = custom ? readNumber("thickness") : standard.thickness;
    const width = custom ? readNumber("body") : standard.width;
    $("carriage").max = Math.floor(depth - 3);
    const color = $("color").value;
    return {
      body: width - thickness,
      depth,
      gap: readNumber("gap"),
      led: readNumber("carriage"),
      field: readNumber("field"),
      thickness,
      rim: 2.5,
      aimed: $("channel").value === "aimed",
      step: readNumber("cell"),
      dx: readNumber("x"),
      dy: readNumber("y"),
      threshold: readNumber("thr"),
      polarity: $("polarity").value,
      invert: $("invert").checked,
      frontLid: $("frontLid").checked,
      rearPlate: $("rearPlate").checked,
      fdmWidth: readNumber("lineWidth") * Number($("lines").value),
      radius: readNumber("radius"),
      color: [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255)
    };
  }

  const number = new Intl.NumberFormat("ru", { maximumFractionDigits: 2 });
  const mm = n => number.format(n) + " мм";
  const dimensions = (...values) => values.map(v => number.format(v)).join(" × ") + " мм";
  function updateLabels(s) {
    for (const [id, value] of Object.entries({
      gap: s.gap, carriage: s.led, x: s.dx, y: s.dy, cell: s.step, radius: s.radius
    })) $(id + "Out").textContent = mm(value);
    $("thrOut").textContent = s.threshold;
    $("formatControls").hidden = !$("customFormat").checked;
    $("formatSummary").textContent = ($("customFormat").checked ? "Формат " : "Стандарт ") +
      dimensions(s.body + s.thickness, s.depth, s.thickness) + " · 4 одинаковые заготовки";
    $("profileHint").textContent = s.fdmWidth
      ? "Ориентир " + mm(s.fdmWidth) + " в плоскости панели. Траектории проверьте в слайсере."
      : "Включите проверку, выбрав количество линий.";
    $("gaugeHint").textContent = "Ширина пазов слева направо: " +
      ShadowStl.gaugeWidths(s.thickness).map(value => number.format(value)).join(" / ") + " мм.";
  }

  function span(s) {
    return (Math.max(s.field, s.body * 2.7) + 100) / readNumber("zoom");
  }

  function renderFrame() {
    frame = 0;
    if (!preview) return;
    const display = readSettings();
    const s = { ...preview.settings, color: display.color, radius: display.radius,
      frontLid: display.frontLid, rearPlate: display.rearPlate };
    if (render3d) render3d(s, preview.model, view, span(s));
    else ShadowView.fallback($("fallback"), s, preview.model, span(s));
  }

  function updateStageNote() {
    if (!current) return;
    const { settings, model } = current;
    const blocked = (settings.body + 2 * settings.thickness + 5) * (settings.gap + settings.led) / (settings.led - 2);
    if (!$("rearPlate").checked) {
      $("stageNote").textContent = "Задняя стенка снята: свет может идти к стене напрямую, мимо панелей.";
    } else if (!model.apertures) {
      $("stageNote").textContent = "Световых прорезей нет. Увеличьте поле, сдвиньте рисунок или поменяйте контраст.";
    } else if (!$("frontLid").checked) {
      $("stageNote").textContent = "Передняя крышка снята: свет свободно выходит в комнату. На стене остаётся тень задней стенки.";
    } else {
      $("stageNote").textContent = "Тень задней стенки — примерно " + mm(Math.round(blocked)) + " по стороне.";
    }
  }

  function requestFrame() {
    if (!frame) frame = requestAnimationFrame(renderFrame);
  }

  function setFallback() {
    render3d = null;
    $("view").hidden = true;
    $("fallback").hidden = false;
    $("angle").disabled = true;
    $("orbit").disabled = true;
    setView(false);
    setMode("move");
    $("stageMessage").textContent = "WebGL недоступен · вид спереди";
    $("stageMessage").hidden = false;
    requestFrame();
  }

  try {
    render3d = ShadowView.create($("view"));
  } catch (error) {
    console.warn("WebGL:", error);
  }
  if (!render3d) setFallback();
  $("view").addEventListener("webglcontextlost", event => {
    event.preventDefault();
    setFallback();
  });

  function drawPanel(canvas, mask, cols, rows, width, depth, markers) {
    canvas.width = cols;
    canvas.height = rows;
    canvas.style.aspectRatio = width + " / " + depth;
    const context = canvas.getContext("2d");
    const image = context.createImageData(cols, rows);
    for (let i = 0; i < mask.length; i++) {
      const tone = mask[i] ? 38 : 223;
      const offset = i * 4;
      image.data[offset] = image.data[offset + 1] = tone;
      image.data[offset + 2] = tone + 3;
      image.data[offset + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    if (markers.length) {
      const scale = cols / Math.max(1, canvas.clientWidth || 160);
      context.strokeStyle = "#ff675e";
      context.lineWidth = 1.6 * scale;
      for (const { x, y } of markers) {
        context.beginPath();
        context.arc(x + 0.5, y + 0.5, 4 * scale, 0, 2 * Math.PI);
        context.stroke();
      }
    }
  }

  function exportsEnabled(enabled) {
    $("print").disabled = !enabled;
    $("kit").disabled = !enabled || packing;
    for (const button of $("panels").querySelectorAll("button")) {
      button.disabled = !enabled || (button.dataset.format === "scad" && current.settings.aimed);
      if (button.dataset.format === "svg") button.title = enabled && current.settings.aimed
        ? "Среднее сечение. Для резки с прогнозом света выберите прямые прорези." : "Контур для резки";
    }
  }

  function commit(settings, model) {
    current = { settings, model };
    preview = current;
    paths = [];
    model.masks.forEach((mask, i) => {
      const { count, markers, fdm, corners } = model.diagnostics[i];
      drawPanel($("p" + i), mask, model.cols, model.rows, model.width, settings.depth, markers);
      const panel = $("panel" + i);
      const invalid = count !== 1 || corners > 0;
      panel.classList.toggle("invalid", invalid);
      panel.classList.toggle("caution", !invalid && Boolean(fdm));
      const status = $("status" + i);
      status.hidden = count === 1 && !fdm && !corners;
      if (count > 1) status.textContent = "Отдельные фрагменты: " + (count - 1);
      else if (!count) status.textContent = "Нет материала панели";
      else if (corners) status.textContent = "Касания в точке: " + corners + " · проверьте STL";
      else if (fdm === "neck") status.textContent = "Узкое соединение · ориентир " + mm(settings.fdmWidth);
      else if (fdm === "thin") status.textContent = "Материал слишком узкий для " + mm(settings.fdmWidth);
      else status.textContent = "";
    });
    $("panelSize").textContent = dimensions(model.width, settings.depth, settings.thickness) + " на панель";
    $("panelLegend").textContent = settings.aimed
      ? "STL учитывает наклон каналов. SVG и печать 1:1 показывают среднее сечение. Красные метки — отдельные фрагменты."
      : "Тёмное — материал панели, светлое — вырез. Красные метки — отдельные фрагменты.";
    updateStageNote();
    if (render3d) $("stageMessage").hidden = true;
    exportsEnabled(true);
    requestFrame();
  }

  function finish(id, model) {
    const job = active;
    if (!job || job.id !== id) return;
    active = null;
    if (id === desired) {
      commit(job.settings, model);
    } else if (drag && view.mode === "move" && job.sourceRevision === sourceRevision) {
      preview = { settings: job.settings, model };
      requestFrame();
    }
    startJob();
  }

  function startJob() {
    if (active || !pending) return;
    active = pending;
    pending = null;
    const job = active;
    if (worker) {
      worker.postMessage({ id: job.id, settings: job.settings });
    } else {
      setTimeout(() => finish(job.id, build(job.settings, job.source)), 0);
    }
  }

  function setSource(next) {
    source = next;
    sourceRevision++;
    worker?.postMessage({ source });
    sync();
  }

  if (location.protocol !== "file:" && typeof Worker !== "undefined") {
    try {
      worker = new Worker("model-worker.js");
      worker.onmessage = ({ data }) => {
        if ("placement" in data) finishPlacement(data.placement, data.result);
        else finish(data.id, data.model);
      };
      worker.onerror = event => {
        event.preventDefault();
        worker.terminate();
        worker = null;
        if (placing) {
          placing = null;
          $("autoPlace").disabled = false;
          $("placeStatus").textContent = "Не удалось подобрать положение. Попробуйте ещё раз.";
        }
        if (!pending) pending = active;
        active = null;
        startJob();
      };
    } catch (error) {
      console.warn("Worker:", error);
    }
  }

  function sync() {
    const s = readSettings();
    updateLabels(s);
    const { color, radius, frontLid, rearPlate, ...geometry } = s;
    const key = JSON.stringify([geometry, sourceRevision]);
    if (key !== geometryKey) {
      geometryKey = key;
      exportsEnabled(false);
      pending = { id: ++desired, settings: s, source, sourceRevision };
      startJob();
    } else {
      updateStageNote();
      requestFrame();
    }
  }

  for (const id of ["body", "depth", "gap", "carriage", "field", "thickness", "customFormat", "channel",
    "cell", "x", "y", "thr", "polarity", "invert", "frontLid", "rearPlate", "color", "radius", "lineWidth", "lines"]) {
    $(id).addEventListener("input", event => {
      const input = event.target;
      if (input.type === "number" && input.valueAsNumber > Number(input.max)) input.value = input.max;
      sync();
    });
    $(id).addEventListener("change", event => {
      const input = event.target;
      if (input.type === "number") input.value = readNumber(input.id);
      sync();
    });
  }

  function finishPlacement(id, result) {
    if (placing?.id !== id) return;
    const job = placing;
    placing = null;
    $("autoPlace").disabled = false;
    const status = $("placeStatus");
    if (job.geometry !== geometryKey || job.settings.rearPlate !== $("rearPlate").checked) {
      status.textContent = "Настройки изменились. Запустите подбор ещё раз.";
      return;
    }
    const { best, start } = result;
    const checks = candidate => "Отдельных фрагментов: " + candidate.islands +
      (candidate.corners ? ", касаний в точке: " + candidate.corners : "") + ".";
    if (!best.movement) {
      status.textContent = "Текущее положение лучше в проверенных точках. " + checks(start);
      return;
    }
    priorPosition = [start.dx, start.dy];
    $("x").value = best.dx;
    $("y").value = best.dy;
    $("undoPlace").hidden = false;
    status.textContent = "X " + mm(best.dx) + ", Y " + mm(best.dy) + ". " + checks(best);
    sync();
  }

  $("autoPlace").onclick = () => {
    const status = $("placeStatus");
    status.hidden = false;
    status.textContent = "Сравниваем положения рисунка…";
    $("autoPlace").disabled = true;
    const job = placing = { id: ++placementId, geometry: geometryKey, settings: readSettings(), source };
    if (worker) worker.postMessage({ placement: job.id, settings: job.settings });
    else setTimeout(() => finishPlacement(job.id, suggestPlacement(job.settings, job.source)), 0);
  };
  $("undoPlace").onclick = () => {
    if (!priorPosition) return;
    [$("x").value, $("y").value] = priorPosition;
    priorPosition = null;
    $("undoPlace").hidden = true;
    $("placeStatus").hidden = true;
    sync();
  };

  $("zoom").addEventListener("input", requestFrame);
  new ResizeObserver(requestFrame).observe(stage);
  function setView(angled) {
    view.yaw = angled ? 0.49 : 0;
    view.pitch = angled ? 0.25 : 0;
    $("front").setAttribute("aria-pressed", String(!angled));
    $("angle").setAttribute("aria-pressed", String(angled));
    requestFrame();
  }
  function setMode(mode) {
    view.mode = mode;
    $("orbit").setAttribute("aria-pressed", String(mode === "orbit"));
    $("move").setAttribute("aria-pressed", String(mode === "move"));
  }
  $("front").onclick = () => setView(false);
  $("angle").onclick = () => setView(true);
  $("orbit").onclick = () => setMode("orbit");
  $("move").onclick = () => setMode("move");
  stage.addEventListener("pointerdown", event => {
    if (event.button !== 0 || drag) return;
    const s = readSettings();
    drag = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      dx: s.dx, dy: s.dy, yaw: view.yaw, pitch: view.pitch, scale: span(s) / stage.clientHeight
    };
    stage.setPointerCapture(event.pointerId);
    stage.classList.add("dragging");
  });
  stage.addEventListener("pointermove", event => {
    if (!drag || drag.id !== event.pointerId) return;
    const x = event.clientX - drag.x;
    const y = event.clientY - drag.y;
    if (view.mode === "orbit") {
      view.yaw = clamp(drag.yaw + x * 0.007, -1.02, 1.02);
      view.pitch = clamp(drag.pitch + y * 0.007, -0.75, 0.75);
      $("front").setAttribute("aria-pressed", "false");
      $("angle").setAttribute("aria-pressed", "true");
      requestFrame();
    } else {
      const dx = x * drag.scale / Math.cos(drag.yaw);
      const dy = (y * drag.scale - Math.sin(drag.pitch) * Math.sin(drag.yaw) * dx) / Math.cos(drag.pitch);
      $("x").value = clamp(Math.round(drag.dx + dx), -120, 120);
      $("y").value = clamp(Math.round(drag.dy + dy), -120, 120);
      sync();
    }
  });
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
    stage.addEventListener(event, e => {
      if (drag?.id !== e.pointerId) return;
      drag = null;
      stage.classList.remove("dragging");
    });
  }

  async function decode(file) {
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 1200 / Math.max(image.naturalWidth, image.naturalHeight));
      const width = canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(image, 0, 0, width, height);
      const pixels = ctx.getImageData(0, 0, width, height).data;
      const gray = new Uint8Array(width * height);
      for (let i = 0; i < gray.length; i++) {
        gray[i] = Math.round(pixels[4 * i] * 0.2126 + pixels[4 * i + 1] * 0.7152 + pixels[4 * i + 2] * 0.0722);
      }
      return { width, height, gray };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  $("file").onchange = async () => {
    const file = $("file").files[0];
    if (!file) return;
    const revision = ++fileRevision;
    $("sourceName").textContent = "Читаем изображение…";
    try {
      const next = await decode(file);
      if (revision !== fileRevision) return;
      $("sourceName").textContent = file.name;
      setSource(next);
    } catch {
      if (revision === fileRevision) $("sourceName").textContent = "Не удалось открыть изображение. Попробуйте PNG или JPEG.";
    } finally {
      if (revision === fileRevision) $("file").value = "";
    }
  };
  $("demo").onclick = () => {
    fileRevision++;
    $("sourceName").textContent = "Бабочка";
    $("polarity").value = "light";
    $("invert").checked = false;
    $("x").value = $("y").value = 0;
    priorPosition = null;
    $("undoPlace").hidden = true;
    $("placeStatus").hidden = true;
    setSource(null);
  };

  function svg(side, paper = false) {
    const { model, settings } = current;
    const d = paths[side] ?? (paths[side] = path(model, side, settings.depth));
    const { width } = model;
    const { depth } = settings;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${depth}mm" viewBox="0 0 ${width} ${depth}"><path fill="${paper ? "#ddd" : "#000"}" fill-rule="evenodd"${paper ? ' stroke="#000" stroke-width="0.18"' : ""} d="${d}"/></svg>`;
  }
  function save(name, contents, type) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([contents], { type }));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 2000);
  }
  $("gauge").onclick = () => {
    save("shadowpainter-slot-gauge.stl", ShadowStl.gauge(readSettings().thickness), "model/stl");
  };
  $("panels").onclick = event => {
    const button = event.target.closest("button[data-side]");
    if (!button || button.disabled || !current) return;
    const side = Number(button.dataset.side);
    const name = "panel-" + panelKeys[side];
    if (button.dataset.format === "svg") {
      save(name + ".svg", svg(side), "image/svg+xml");
    } else if (button.dataset.format === "stl") {
      const { model, settings } = current;
      try {
        save(name + ".stl", ShadowStl.mesh(model, side, settings.depth, settings.thickness, settings.aimed), "model/stl");
      } catch (error) {
        $("status" + side).hidden = false;
        $("status" + side).textContent = error.message;
      }
    } else {
      save(name + ".scad", `// Поместите ${name}.svg рядом с этим файлом.\nlinear_extrude(height = ${current.settings.thickness}) import("${name}.svg");\n`, "text/plain");
    }
  };
  $("kit").onclick = async () => {
    if (!current || $("kit").disabled) return;
    const { model, settings } = current;
    const display = readSettings();
    const clearance = readNumber("slotGap");
    const status = $("kitStatus");
    packing = true;
    $("kit").disabled = true;
    status.hidden = false;
    status.textContent = "Собираем комплект…";
    try {
      const entries = panelKeys.map((key, side) => [
        "panel-" + key + ".stl", ShadowStl.mesh(model, side, settings.depth, settings.thickness, settings.aimed)
      ]);
      if (!settings.aimed) panelKeys.forEach((key, i) => entries.push(["panel-" + key + ".svg", svg(i)]));
      entries.push(["end-plate-print-twice.stl", ShadowStl.cap(settings, clearance)]);
      entries.push(["slot-gauge.stl", ShadowStl.gauge(settings.thickness)]);
      const manifest = {
        format: "ShadowPainter kit 1",
        units: "mm",
        panel: { width: model.width, depth: settings.depth, thickness: settings.thickness, solidRim: settings.rim },
        slot: { width: settings.thickness + clearance, depth: 2 },
        squareInside: settings.body,
        light: { fromRearPanelEdge: settings.led, fromWall: settings.gap + settings.led, radius: display.radius, color: $("color").value },
        drawing: { name: $("sourceName").textContent, field: settings.field, x: settings.dx, y: settings.dy,
          threshold: settings.threshold, polarity: settings.polarity, inverted: settings.invert },
        coversInPreview: { front: display.frontLid, rear: display.rearPlate },
        channels: settings.aimed ? "ray-aligned" : "straight",
        panels: panelKeys.map((side, i) => ({
          side, parts: model.diagnostics[i].count, cornerContacts: model.diagnostics[i].corners, fdm: model.diagnostics[i].fdm
        }))
      };
      entries.push(["settings.json", JSON.stringify(manifest, null, 2)]);
      entries.push(["ASSEMBLY.txt", [
        "ShadowPainter · сменный квадратный комплект",
        "Панели " + dimensions(model.width, settings.depth, settings.thickness) + ". Печатать плашмя, Z = 0 на столе.",
        "TOP / RIGHT / BOTTOM / LEFT — положение при взгляде из комнаты.",
        "В STL панелей край Y = 0 обращён к стене, плоскость Z = 0 — к LED.",
        "Край X = 0 у верхней панели смотрит влево, у правой — вверх, у нижней — вправо, у левой — вниз.",
        "В плане каждая панель перекрывает торец соседней с одной стороны. Пазы обеих пластин смотрят внутрь.",
        "Ширина паза " + mm(settings.thickness + clearance) + ". Проверьте посадку на slot-gauge.stl.",
        "end-plate-print-twice.stl — две одинаковые пластины для примерки. Крепление к стене, каретку и проводку подберите отдельно.",
        "Зазор до линии заднего края панели " + mm(settings.gap) + "; LED от неё " + mm(settings.led) + ".",
        ...manifest.panels.map((p, i) => names[i] + ": частей " + p.parts + ", касаний в точке " + p.cornerContacts +
          (p.fdm ? ", проверьте узкое место в слайсере" : "")),
        "Перед печатью проверьте траектории, посадку и охлаждение на одном прототипе."
      ].join("\r\n")]);
      const zip = await ShadowZip.pack(entries);
      save("shadowpainter-kit.zip", zip, "application/zip");
      const invalid = manifest.panels.some(p => p.parts !== 1 || p.cornerContacts);
      status.textContent = invalid ? "Комплект скачан. Проверьте красные панели перед печатью." : "Комплект скачан.";
    } catch (error) {
      status.textContent = "Не удалось собрать комплект. " + error.message;
    } finally {
      packing = false;
      $("kit").disabled = Boolean(active || pending);
    }
  };
  $("print").onclick = () => {
    if (!current) return;
    $("printSheets").innerHTML = names.map((name, i) => `
      <section class="print-panel">
        <h2>${name} панель · ${mm(current.model.width).replace(" мм", "")} × ${mm(current.settings.depth)}</h2>
        ${svg(i, true)}
      </section>
    `).join("");
    window.print();
  };
  sync();
})();

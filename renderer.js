/* Local canvas hair brushes. All positions and brush diameters use image pixels. */
(() => {
  "use strict";

  function canvas(width, height) {
    const element = document.createElement("canvas");
    element.width = width;
    element.height = height;
    return element;
  }

  function makeSampler(source) {
    const scale = Math.min(1, 512 / Math.max(source.width, source.height));
    const sample = canvas(Math.max(1, Math.round(source.width * scale)),
                          Math.max(1, Math.round(source.height * scale)));
    const ctx = sample.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, sample.width, sample.height);
    const pixels = ctx.getImageData(0, 0, sample.width, sample.height).data;
    return (x, y) => {
      const col = Math.floor(x * sample.width / source.width);
      const row = Math.floor(y * sample.height / source.height);
      if (col < 0 || row < 0 || col >= sample.width || row >= sample.height) return null;
      const i = 4 * (row * sample.width + col);
      return pixels[i + 3] > 48 ? [pixels[i], pixels[i + 1], pixels[i + 2]] : null;
    };
  }

  function pathThrough(ctx, points, size) {
    ctx.beginPath();
    const first = points[0];
    if (points.length === 1) {
      ctx.arc(first.x, first.y, size / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.lineWidth = size;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.stroke();
  }

  // Distance along the user's gesture keeps the result independent of pointer-event frequency.
  function measure(points) {
    const distances = [0];
    for (let i = 1; i < points.length; i++) {
      distances.push(distances[i - 1] + Math.hypot(points[i].x - points[i - 1].x,
                                                 points[i].y - points[i - 1].y));
    }
    const length = distances[distances.length - 1];
    function at(distance) {
      if (distance <= 0) return points[0];
      if (distance >= length) return points[points.length - 1];
      let lo = 0, hi = points.length - 1;
      while (hi - lo > 1) {
        const mid = (hi + lo) >>> 1;
        if (distances[mid] <= distance) lo = mid;
        else hi = mid;
      }
      const t = (distance - distances[lo]) / (distances[hi] - distances[lo]);
      return { x: points[lo].x + (points[hi].x - points[lo].x) * t,
               y: points[lo].y + (points[hi].y - points[lo].y) * t };
    }
    return { at, length };
  }

  function tangent(path, distance, radius) {
    const a = path.at(distance - radius);
    const b = path.at(distance + radius);
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    return length > 0 ? { x: (b.x - a.x) / length, y: (b.y - a.y) / length }
                      : { x: 0, y: 1 };
  }

  function strokeColor(path, size, sample) {
    const colors = [];
    const count = Math.min(16, Math.max(2, Math.ceil(path.length / size)));
    for (let i = 0; i < count; i++) {
      const distance = path.length * i / (count - 1);
      const point = path.at(distance);
      const dir = tangent(path, distance, size / 4);
      for (const offset of [-0.85, -0.42, 0, 0.42, 0.85]) {
        const color = sample(point.x - offset * size * dir.y, point.y + offset * size * dir.x);
        if (color) colors.push(color);
      }
    }
    if (!colors.length) return [70, 54, 48];
    const luma = c => 0.21 * c[0] + 0.72 * c[1] + 0.07 * c[2];
    colors.sort((a, b) => luma(a) - luma(b));
    const color = colors[Math.floor((colors.length - 1) * 0.18)];
    // Nearby shadows often capture the existing hair color at the hairline.
    const light = luma(color);
    const shade = 0.83 - 0.28 * light / 255;
    return color.map(channel => (channel * 0.78 + light * 0.22) * shade);
  }

  function ink(color, factor) {
    return "rgb(" + color.map(n => Math.max(0, Math.min(255, Math.round(n * factor)))).join(",") + ")";
  }

  function randomFor(first, last, size, dense) {
    let state = Math.imul(Math.round(first.x * 8), 73856093) ^
                Math.imul(Math.round(first.y * 8), 19349663) ^
                Math.imul(Math.round((last.x + last.y) * 8), 83492791) ^
                Math.round(size * 16) ^ Number(dense);
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }

  function drawFibers(ctx, path, size, color, dense, random) {
    const rows = Math.max(2, Math.min(80, Math.round(size * (dense ? 0.62 : 0.30))));
    const sectionCount = Math.max(1, Math.ceil(path.length / (size * 3)));
    const section = path.length / sectionCount;
    // Cache a shared centerline with smoothed normals even when a stroke has thousands of points.
    const steps = Math.max(8, Math.ceil(path.length / Math.max(1.5, size / 9)));
    const frames = [];
    for (let k = 0; k <= steps; k++) {
      const distance = path.length * k / steps;
      const p = path.at(distance);
      const dir = tangent(path, distance, size * 0.15);
      frames.push({ x: p.x, y: p.y, nx: -dir.y, ny: dir.x });
    }
    function offsetAt(distance, offset) {
      const index = Math.min(steps, Math.max(0, distance * steps / path.length));
      const lo = Math.floor(index);
      const a = frames[lo], b = frames[Math.min(steps, lo + 1)];
      const t = index - lo;
      return { x: a.x + (b.x - a.x) * t + offset * (a.nx + (b.nx - a.nx) * t),
               y: a.y + (b.y - a.y) * t + offset * (a.ny + (b.ny - a.ny) * t) };
    }

    for (let s = 0; s < sectionCount; s++) {
      for (let row = 0; row < rows; row++) {
        const offset = ((row + random()) / rows - 0.5) * size * 0.86;
        const start = Math.max(0, (s - 0.23 + 0.35 * random()) * section);
        const end = Math.min(path.length, (s + 0.74 + 0.45 * random()) * section);
        const bend = (random() - 0.5) * size * 0.13;
        const drift = (random() - 0.5) * size * 0.14;
        const width = Math.max(0.45, Math.min(4.5, size * (0.012 + 0.014 * random())));
        const segments = Math.max(5, Math.ceil((end - start) / Math.max(2, size / 5)));
        const rightEdge = [];
        ctx.fillStyle = ink(color, 0.72 + 0.72 * random());
        ctx.globalAlpha = (dense ? 0.48 : 0.63) + random() * 0.29;
        ctx.beginPath();
        for (let k = 0; k <= segments; k++) {
          const t = k / segments;
          const distance = start + (end - start) * t;
          const center = offset + Math.sin(t * Math.PI) * bend + t * drift;
          const half = width * Math.sin(Math.PI * (0.07 + 0.93 * t)) / 2;
          const left = offsetAt(distance, center - half);
          if (k === 0) ctx.moveTo(left.x, left.y);
          else ctx.lineTo(left.x, left.y);
          rightEdge.push(offsetAt(distance, center + half));
        }
        for (let k = rightEdge.length - 1; k >= 0; k--) ctx.lineTo(rightEdge[k].x, rightEdge[k].y);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  function paint(ctx, points, size, dense, sample) {
    const first = points[0], last = points[points.length - 1];
    let path = measure(points);
    // A single tap also leaves a small tuft, confined by the circular brush mask.
    if (path.length < size * 0.20) {
      const dir = tangent(path, 0, size);
      path = measure([{ x: first.x - dir.x * size * 0.37, y: first.y - dir.y * size * 0.37 },
                      first, { x: first.x + dir.x * size * 0.37, y: first.y + dir.y * size * 0.37 }]);
    }
    const color = strokeColor(path, size, sample);
    if (dense) {
      ctx.strokeStyle = ctx.fillStyle = ink(color, 1.08);
      for (const diameter of [0.87, 0.70, 0.49]) {
        ctx.globalAlpha = 0.10;
        pathThrough(ctx, points, size * diameter);
      }
    }
    drawFibers(ctx, path, size, color, dense, randomFor(first, last, size, dense));
  }

  function render(baseCanvas, maskCanvas, strokes) {
    const { width, height } = baseCanvas;
    const output = canvas(width, height);
    if (!width || !height) return output;
    const result = output.getContext("2d");
    result.drawImage(baseCanvas, 0, 0);
    if (!strokes.length) return output;
    const sample = makeSampler(baseCanvas);
    const effects = canvas(width, height);
    const ctx = effects.getContext("2d");
    for (const stroke of strokes) {
      const { size, points, mode } = stroke;
      if (!points.length || !Number.isFinite(size) || size <= 0) continue;
      ctx.save();
      if (mode === "erase") {
        ctx.globalCompositeOperation = "destination-out";
        // Cover the antialiased outer pixel when the eraser retraces the same brush.
        pathThrough(ctx, points, size + 3);
      } else if (mode === "strand" || mode === "dense") {
        paint(ctx, points, size, mode === "dense", sample);
      }
      ctx.restore();
    }
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(maskCanvas, 0, 0, width, height);
    result.drawImage(effects, 0, 0);
    effects.width = effects.height = 0;
    return output;
  }

  window.HairRenderer = Object.freeze({ render });
})();

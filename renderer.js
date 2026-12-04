/* Directional texture transfer using pixels from the original photograph. */
(() => {
  "use strict";

  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  function smooth(value) {
    const t = clamp(value, 0, 1);
    return t * t * (3 - 2 * t);
  }
  function canvas(width, height) {
    const element = document.createElement("canvas");
    element.width = width;
    element.height = height;
    return element;
  }
  function unavailable() {
    const error = new Error("請選取有清楚髮絲紋理的位置。");
    error.code = "HAIR_TEXTURE_UNAVAILABLE";
    return error;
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
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.stroke();
  }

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

  function direction(path, distance, radius) {
    const a = path.at(distance - radius), b = path.at(distance + radius);
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    return length ? { x: (b.x - a.x) / length, y: (b.y - a.y) / length } : { x: 0, y: 1 };
  }

  // Average the recorded gesture at equal arc-length intervals. Pointer events
  // arrive at uneven rates, especially during a slow diagonal touch gesture.
  function hairPath(points, size) {
    const raw = measure(points);
    if (points.length < 3 || raw.length < 2) return raw;
    const radius = Math.min(size * 0.28, raw.length * 0.2, 20);
    const count = Math.max(2, Math.ceil(raw.length / clamp(radius * 0.4, 1, 5)));
    const centers = [points[0]];
    for (let i = 1; i < count; i++) {
      const s = raw.length * i / count;
      const span = Math.min(radius, s, raw.length - s);
      const p = raw.at(s);
      let x = p.x * 4, y = p.y * 4;
      for (const sign of [-1, 1]) {
        const near = raw.at(s + sign * span / 2), far = raw.at(s + sign * span);
        x += 2 * near.x + far.x;
        y += 2 * near.y + far.y;
      }
      centers.push({ x: x / 10, y: y / 10 });
    }
    centers.push(points[points.length - 1]);
    return measure(centers);
  }

  function readSource(image) {
    const width = image.width, height = image.height;
    const bytes = image.getContext("2d").getImageData(0, 0, width, height).data;
    function light(x, y) {
      const i = 4 * (clamp(Math.round(y), 0, height - 1) * width + clamp(Math.round(x), 0, width - 1));
      return (54 * bytes[i] + 183 * bytes[i + 1] + 19 * bytes[i + 2]) / 256;
    }
    return { image, bytes, width, height, light };
  }

  // The main direction of intensity change is across the strands. Balanced
  // positive/negative gradients favor repeated fibers over a single silhouette.
  function inspect(source, x, y, radius) {
    const gradients = [];
    let xx = 0, xy = 0, yy = 0;
    for (let j = -4; j <= 4; j++) {
      for (let i = -4; i <= 4; i++) {
        const px = Math.round(x + radius * (i + 0.12 * Math.sin(j)) / 4);
        const py = Math.round(y + radius * (j + 0.12 * Math.cos(i)) / 4);
        if (px < 1 || py < 1 || px + 1 >= source.width || py + 1 >= source.height) continue;
        if (source.bytes[(py * source.width + px) * 4 + 3] < 160) continue;
        const gx = source.light(px + 1, py) - source.light(px - 1, py);
        const gy = source.light(px, py + 1) - source.light(px, py - 1);
        const weight = 1 / (1 + Math.hypot(gx, gy) / 45);
        xx += gx * gx * weight;
        xy += gx * gy * weight;
        yy += gy * gy * weight;
        gradients.push(gx, gy);
      }
    }
    const angle = Math.atan2(2 * xy, xx - yy) / 2;
    const nx = Math.cos(angle), ny = Math.sin(angle);
    let positive = 0, negative = 0;
    for (let i = 0; i < gradients.length; i += 2) {
      const projection = clamp(gradients[i] * nx + gradients[i + 1] * ny, -38, 38);
      positive += Math.max(0, projection);
      negative += Math.max(0, -projection);
    }
    const coherence = Math.hypot(xx - yy, 2 * xy) / (xx + yy + 1);
    const score = 2 * Math.min(positive, negative) / 81 * (0.08 + 0.92 * coherence);
    return { x, y, dx: -ny, dy: nx, score,
             directionalStrength: coherence * Math.sqrt((xx + yy) / 81) };
  }

  function chooseDonor(source, path, size, manual) {
    const radius = clamp(size * 0.31, 5, 42);
    const intended = direction(path, 0, size / 2);
    let best;
    if (manual) {
      best = inspect(source, manual.x, manual.y, radius);
      if (best.score < 0.7) {
        const wider = inspect(source, manual.x, manual.y, Math.min(58, radius * 1.7));
        if (wider.directionalStrength > best.directionalStrength) best = wider;
      }
    } else {
      const root = path.at(0), mid = path.at(Math.min(path.length / 2, size * 1.5));
      let bestRank = -1;
      function consider(x, y, distance) {
        if (x < 0 || y < 0 || x >= source.width || y >= source.height) return;
        const candidate = inspect(source, x, y, radius);
        const alignment = Math.abs(candidate.dx * intended.x + candidate.dy * intended.y);
        const rank = candidate.score * (0.68 + 0.32 * alignment) / (1 + 0.25 * distance);
        if (rank > bestRank) { bestRank = rank; best = candidate; }
      }
      consider(root.x, root.y, 0);
      consider(mid.x, mid.y, 0.4);
      const spacing = Math.max(12, Math.min(size, Math.min(source.width, source.height) * 0.16));
      for (const distance of [0.58, 1.18, 2.05, 3.3]) {
        for (let i = 0; i < 12; i++) {
          const angle = (i + distance * 0.16) * Math.PI / 6;
          consider(root.x + Math.cos(angle) * distance * spacing,
                   root.y + Math.sin(angle) * distance * spacing, distance);
        }
      }
    }
    if (!best || (best.score < (manual ? 0.2 : 0.65) &&
        (!manual || best.directionalStrength < 0.38))) throw unavailable();
    if (best.dx * intended.x + best.dy * intended.y < 0) {
      best.dx *= -1;
      best.dy *= -1;
    }
    return best;
  }

  // Rotate a small, full-resolution source patch into strand coordinates. Its
  // RGB channels remain the source photograph, including dyes and highlights.
  function extractTexture(source, donor, size, dense, analysis, targetLight) {
    const matchSample = Number.isFinite(targetLight);
    const weight = analysis?.confidence === "high" ? 1 : analysis?.confidence === "medium" ? 0.5 : 0;
    const strandScale = 1 + weight * ({ fine: -0.15, coarse: 0.18 }[analysis?.strandWidth] || 0);
    // For curved hair, retain the measured flow of a slightly shorter source
    // patch instead of averaging across bends. Original RGB is always sampled.
    const curvature = weight * ({ wavy: 0.07, curly: 0.13, coily: 0.17 }[analysis?.texture] || 0);
    const w = Math.round(clamp(size, 12, matchSample ? Math.max(source.width, source.height) : 272));
    const h = Math.round(clamp(size * 1.3 * (1 - curvature), 16, 280));
    const tile = canvas(w, h);
    const ctx = tile.getContext("2d", { willReadFrequently: true });
    const nx = -donor.dy, ny = donor.dx;
    ctx.setTransform(nx, donor.dx, ny, donor.dy,
                     w / 2 - nx * donor.x - ny * donor.y,
                     h / 2 - donor.dx * donor.x - donor.dy * donor.y);
    ctx.drawImage(source.image, 0, 0);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const luma = new Float32Array(w * h);
    const samples = [];
    for (let i = 0; i < luma.length; i++) {
      const k = i * 4;
      luma[i] = (54 * rgba[k] + 183 * rgba[k + 1] + 19 * rgba[k + 2]) / 256;
      if (rgba[k + 3] > 160 && i % 5 === 0) samples.push(luma[i]);
    }
    if (!samples.length) throw unavailable();
    samples.sort((a, b) => a - b);
    const low = samples[Math.floor((samples.length - 1) * 0.10)];
    const median = samples[Math.floor((samples.length - 1) * 0.5)];
    const high = samples[Math.floor((samples.length - 1) * 0.90)];
    const contact = source.light(donor.x, donor.y);
    const center = (2 * contact + median) / 3;
    const span = high - low;
    if (matchSample) {
      // Preserve the donor's actual cross-section, including its subpixel
      // edges. Construct a matte against the donor's measured background tone
      // so a fine fiber stays fine when transferred onto a different color.
      const percentile = p => samples[Math.floor((samples.length - 1) * p)];
      const dark = percentile(0.025), light = percentile(0.975);
      const pale = dark > 135 || (light >= 118 && (contact > median + Math.max(8, span * 0.18) ||
        (center > 142 && contact >= median - 8 && median < (light + dark) / 2)));
      const background = pale ? dark : light;
      const foreground = pale ? light : dark;
      const contrast = foreground - background;
      const bg = [0, 0, 0];
      let count = 0, gradientPower = 0, gradientCount = 0;
      for (let i = 0; i < luma.length; i++) {
        const k = i * 4;
        if (i % w > 0 && i % w < w - 1 && rgba[k - 1] > 160 && rgba[k + 7] > 160) {
          gradientPower += ((luma[i + 1] - luma[i - 1]) / 2) ** 2;
          gradientCount++;
        }
        if (rgba[k + 3] < 160 || Math.abs(luma[i] - background) > 3) continue;
        for (let c = 0; c < 3; c++) bg[c] += rgba[k + c];
        count++;
      }
      for (let c = 0; c < 3; c++) bg[c] = count ? bg[c] / count : background;
      const gradient = Math.sqrt(gradientPower / Math.max(1, gradientCount)) / Math.max(4, Math.abs(contrast));
      // A defocused band has a gradual transverse gradient. Blend its boundary
      // into the new hairline; retain sharp donor edges at their native width.
      const softness = 1 - smooth((gradient - 0.045) / 0.065);
      const softBand = softness * (1 - smooth((Math.abs(contrast) - 40) / 40));
      const baseCoverage = dense ? 0.90 : 0.32;
      const relativeContrast = Math.min(1, Math.abs(contrast) / Math.max(1, Math.abs(targetLight - foreground)));
      for (let i = 0; i < luma.length; i++) {
        const k = i * 4;
        if (!rgba[k + 3]) continue;
        const signal = Math.abs(contrast) < 2 ? 1 : clamp((luma[i] - background) / contrast, 0, 1);
        // A dense lock retains its internal highlights. If the donor spans
        // hair and bright skin (or light hair on dark ground), separate them.
        const floor = dense && Math.abs(contrast) < 80 ? 0.96 : 0;
        // On a defocused, low-contrast lock the lightest pixels are still hair.
        // Treating them as holes would amplify a small tonal difference into
        // opaque stripes on skin. Retain the measured contrast at the target.
        const bandCoverage = baseCoverage + (1 - baseCoverage) * signal * relativeContrast;
        const alpha = (1 - softBand) * (floor + (1 - floor) * signal) + softBand * bandCoverage;
        if (alpha > 0.005 && Math.abs(contrast) >= 80) {
          for (let c = 0; c < 3; c++) {
            rgba[k + c] = clamp((rgba[k + c] - (1 - alpha) * bg[c]) / alpha, 0, 255);
          }
        }
        rgba[k + 3] = Math.round(rgba[k + 3] * alpha);
      }
      tile.width = tile.height = 0;
      return { width: w, height: h, rgba, softness, originalScale: true };
    }
    // Short, along-strand averaging rejects sensor grain while retaining the
    // spacing and lateral motion of the sampled individual fibers.
    const aligned = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const prev = Math.max(0, y - 2) * w, next = Math.min(h - 1, y + 2) * w;
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        aligned[i] = (2 * luma[i] + luma[prev + x] + luma[next + x]) / 4;
      }
    }
    // Follow the source fibers over several scanlines. Profiling in this
    // coordinate system keeps soft hair continuous through JPEG/sensor noise.
    const shifts = new Float32Array(h);
    const middle = Math.floor(h / 2);
    for (const step of [-1, 1]) {
      let last = middle;
      while ((last > 0 && step < 0) || (last < h - 1 && step > 0)) {
        const row = clamp(last + 4 * step, 0, h - 1);
        let bestShift = 0, bestCost = Infinity;
        for (let shift = -2; shift <= 2; shift++) {
          let sum = 0, squares = 0, count = 0;
          for (let x = 2; x < w - 2; x += 2) {
            const diff = aligned[row * w + x + shift] - aligned[last * w + x];
            sum += diff;
            squares += diff * diff;
            count++;
          }
          const cost = squares / count - (sum / count) ** 2 + 0.21 * Math.abs(shift);
          if (cost < bestCost) { bestCost = cost; bestShift = shift; }
        }
        const nextShift = clamp(shifts[last] + bestShift, -w * 0.19, w * 0.19);
        for (let y = last + step; y !== row + step; y += step) {
          shifts[y] = shifts[last] + (nextShift - shifts[last]) * (y - last) / (row - last);
        }
        last = row;
      }
    }
    const profile = new Float32Array(w);
    for (let x = 0; x < w; x++) {
      let weight = 0;
      for (let y = 0; y < h; y++) {
        const pos = y * w + clamp(Math.round(x + shifts[y]), 0, w - 1);
        const contribution = (1 - 0.76 * Math.abs(y - middle) / middle) * rgba[pos * 4 + 3] / 255;
        profile[x] += aligned[pos] * contribution;
        weight += contribution;
      }
      if (weight) profile[x] /= weight;
    }
    const radius = Math.round(clamp(size * strandScale / 13, 2, 7));
    const relief = new Float32Array(w);
    let positive = 0, negative = 0;
    for (let x = 0; x < w; x++) {
      const near = profile[Math.max(0, x - radius)] + profile[Math.min(w - 1, x + radius)];
      const far = profile[Math.max(0, x - 2 * radius)] + profile[Math.min(w - 1, x + 2 * radius)];
      relief[x] = profile[x] - (near * 0.34 + far * 0.16);
      positive += Math.max(0, relief[x]) ** 2;
      negative += Math.min(0, relief[x]) ** 2;
    }
    // A light lock on dark hair and a dark lock on skin must both survive.
    let polarity = positive >= negative ? 1 : -1;
    if (contact < median - Math.max(7, span * 0.14)) polarity = -1;
    if (contact > median + Math.max(7, span * 0.14)) polarity = 1;
    const strengths = new Float32Array(w);
    let strongest = 0, slopePower = 0, curvaturePower = 0;
    for (let x = 1; x < w - 1; x++) {
      const edgeSignal = Math.abs(profile[x + 1] - profile[x - 1]);
      slopePower += edgeSignal * edgeSignal;
      curvaturePower += (profile[x + 1] + profile[x - 1] - 2 * profile[x]) ** 2;
      strengths[x] = Math.max(0, polarity * relief[x]) + edgeSignal * 0.24;
      strongest = Math.max(strongest, strengths[x]);
    }
    const coverage = new Float32Array(w);
    const frequency = Math.sqrt(curvaturePower / (slopePower + 0.01));
    const measuredSoftness = 1 - smooth((frequency - 0.13) / 0.22) * smooth((Math.sqrt(slopePower / w) - 1.0) / 4);
    const focusBias = weight * ({ soft: 0.13, sharp: -0.09 }[analysis?.focus] || 0);
    const softness = clamp(measuredSoftness + focusBias, 0, 1);
    const sigma = clamp((0.58 + softness + size * 0.0015) * strandScale, 0.6, 2);
    for (let x = 1; x < w - 1; x++) {
      const value = strengths[x];
      if (value < Math.max(0.09, strongest * 0.10) ||
          value < strengths[x - 1] || value <= strengths[x + 1]) continue;
      const height = (0.48 + 0.50 * Math.sqrt(value / strongest)) * (1 - 0.45 * softness);
      const reach = Math.ceil(sigma * 3);
      for (let j = Math.max(0, x - reach); j <= Math.min(w - 1, x + reach); j++) {
        const distance = (j - x) / sigma;
        coverage[j] = Math.max(coverage[j], height * Math.exp(-0.5 * distance * distance));
      }
    }
    // A visibly defocused donor contains broad tonal bands. Transport that
    // measured band profile instead of sharpening a soft lock into thin lines.
    const sorted = Float32Array.from(profile).sort();
    const floor = sorted[Math.floor((w - 1) * 0.07)], ceiling = sorted[Math.floor((w - 1) * 0.93)];
    for (let x = 0; x < w; x++) {
      const tone = clamp((profile[x] - floor) / Math.max(2, ceiling - floor), 0, 1);
      const broad = center > 143 ? tone : 1 - tone;
      coverage[x] = (1 - softness) * coverage[x] + softness * smooth(broad) * 0.54;
    }
    const drift = new Float32Array(h);
    const window = Math.max(2, Math.round(0.17 * h));
    for (let y = 0; y < h; y++) {
      const start = Math.max(0, y - window), stop = Math.min(h - 1, y + window);
      let sum = 0;
      for (let j = start; j <= stop; j++) sum += shifts[j];
      drift[y] = (1 - 0.88 * softness) * sum / (stop - start + 1);
    }
    for (let i = 0; i < luma.length; i++) {
      const k = i * 4;
      const x = i % w, y = Math.floor(i / w);
      const pos = clamp(x - drift[y], 0, w - 1);
      const left = Math.floor(pos), frac = pos - left;
      const ridge = (1 - frac) * coverage[left] + frac * coverage[Math.min(w - 1, left + 1)];
      // Keep a selected dark lock separate from a bright forehead behind it,
      // and symmetrically keep a selected pale lock separate from a dark mass.
      let affinity = 1;
      if (center < 130 && high > center + 55) {
        const warm = smooth((rgba[k] - rgba[k + 2] - 16) / 36);
        affinity -= 0.89 * warm * smooth((luma[i] - center - 42) / 58);
      }
      if (center > 146 && low < center - 55) affinity -= 0.78 * smooth((center - luma[i] - 43) / 75);
      // Retain dark roots and highlights where the source has a strong fiber.
      // Fade the ends along the brush path instead of washing out the whole lock.
      const fiber = 1 - (1 - clamp(ridge, 0, 1)) ** 2.3;
      const opacity = dense ? 0.38 + 0.61 * fiber : fiber;
      rgba[k + 3] = Math.round(rgba[k + 3] * opacity * affinity);
    }
    tile.width = tile.height = 0;
    return { width: w, height: h, rgba, softness };
  }

  function reflected(value, range) {
    const phase = Math.abs(value % (2 * range));
    return phase <= range ? phase : 2 * range - phase;
  }

  // The four neighbors are blended with premultiplied alpha so that isolated
  // strands can taper to transparency without a skin-colored border.
  function copyTexel(texture, u, v, opacity, data, dst) {
    const x = reflected(u, texture.width - 1), y = reflected(v, texture.height - 1);
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const n = (iy * texture.width + ix) * 4;
    const right = ix + 1 < texture.width ? 4 : 0;
    const down = iy + 1 < texture.height ? texture.width * 4 : 0;
    const src = texture.rgba;
    const a = (1 - fx) * (1 - fy) * src[n + 3], b = fx * (1 - fy) * src[n + right + 3];
    const c = (1 - fx) * fy * src[n + down + 3], d = fx * fy * src[n + down + right + 3];
    const total = a + b + c + d;
    const alpha = Math.round(opacity * total);
    if (!alpha || data[dst + 3] >= alpha) return;
    for (let i = 0; i < 3; i++) {
      data[dst + i] = (a * src[n + i] + b * src[n + right + i] +
                       c * src[n + down + i] + d * src[n + down + right + i]) / total;
    }
    data[dst + 3] = alpha;
  }

  // Some mobile canvases omit context.filter. Three separable box passes
  // approximate the same Gaussian radius, with transparent pixels at the edge.
  function softenPixels(image, sigma) {
    const { data, width, height } = image;
    const work = new Uint8ClampedArray(data.length);
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3] / 255;
      for (let channel = 0; channel < 3; channel++) data[i + channel] *= alpha;
    }
    function pass(src, dst, lines, length, lineStride, step, radius) {
      const divisor = 2 * radius + 1;
      for (let line = 0; line < lines; line++) {
        for (let channel = 0; channel < 4; channel++) {
          const start = line * lineStride + channel;
          let sum = 0;
          for (let t = 0; t <= radius && t < length; t++) sum += src[start + t * step];
          for (let t = 0; t < length; t++) {
            const index = start + t * step;
            dst[index] = sum / divisor;
            if (t >= radius) sum -= src[index - radius * step];
            if (t + radius + 1 < length) sum += src[index + (radius + 1) * step];
          }
        }
      }
    }
    const small = Math.floor(Math.sqrt(sigma * sigma + 0.25) - 0.5);
    const wider = Math.round(3 * (sigma * sigma - small * (small + 1)) / (2 * (small + 1)));
    for (let i = 0; i < 3; i++) {
      const radius = small + (i < wider ? 1 : 0);
      if (!radius) continue;
      pass(data, work, height, width, width * 4, 4, radius);
      pass(work, data, width, height, 4, width * 4, radius);
    }
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue;
      const scale = 255 / data[i + 3];
      for (let channel = 0; channel < 3; channel++) data[i + channel] *= scale;
    }
  }

  function paint(ctx, stroke, source, analysis) {
    const { points, size } = stroke;
    const dense = stroke.mode === "dense";
    let path = hairPath(points, size);
    const donor = chooseDonor(source, path, size, stroke.source);
    const middle = path.at(path.length / 2);
    const targetLight = stroke.source ? source.light(middle.x, middle.y) : null;
    const texture = extractTexture(source, donor, size, dense, analysis, targetLight);
    const first = points[0];
    if (path.length < size * 0.18) {
      path = measure([{ x: first.x - size * 0.46 * donor.dx, y: first.y - size * 0.46 * donor.dy },
                      { x: first.x + size * 0.46 * donor.dx, y: first.y + size * 0.46 * donor.dy }]);
    }

    const frames = [];
    let left = source.width, right = 0, top = source.height, bottom = 0;
    const length = path.length;
    const stepCount = Math.max(4, Math.ceil(length / clamp(size * 0.09, 1.2, 7)));
    for (let i = 0; i <= stepCount; i++) {
      const s = length * i / stepCount, p = path.at(s);
      const dir = direction(path, s, Math.max(1, Math.min(size / 5, length / 4)));
      const tip = smooth((length - s) / Math.min(size * 1.3, length * 0.65));
      const root = smooth(s / Math.min(size * 0.45, length * 0.29));
      const radius = size * 0.5 * (0.72 + 0.28 * root) * (0.09 + 0.91 * tip);
      const extent = texture.originalScale ? radius : size / 2;
      const a = { x: p.x + dir.y * radius, y: p.y - dir.x * radius, u: -1, across: -extent, s };
      const b = { x: p.x - dir.y * radius, y: p.y + dir.x * radius, u: 1, across: extent, s };
      frames.push([a, b]);
      left = Math.min(left, a.x, b.x); right = Math.max(right, a.x, b.x);
      top = Math.min(top, a.y, b.y); bottom = Math.max(bottom, a.y, b.y);
    }
    const blur = texture.softness > 0.25 ? clamp(size * 0.065, 0.5, 4.5) * texture.softness : 0;
    const pad = Math.ceil(3 * blur);
    left = clamp(Math.floor(left) - pad, 0, source.width); right = clamp(Math.ceil(right) + pad, 0, source.width);
    top = clamp(Math.floor(top) - pad, 0, source.height); bottom = clamp(Math.ceil(bottom) + pad, 0, source.height);
    if (right <= left || bottom <= top) return;
    const patch = canvas(right - left, bottom - top);
    const pc = patch.getContext("2d");
    const pixels = pc.createImageData(patch.width, patch.height);
    const focusWeight = analysis?.confidence === 'high' ? 1 : analysis?.confidence === 'medium' ? 0.5 : 0;
    const focusEdge = texture.originalScale ? focusWeight * ({soft: 0.06, sharp: -0.04}[analysis?.focus] || 0) : 0;
    const edge = (dense ? 0.43 : 0.33) + focusEdge;
    const rootFade = Math.min(size * 0.23, length * 0.2);
    const tipFade = Math.min(size * (0.42 + 0.24 * texture.softness), length * 0.32);

    function triangle(a, b, c) {
      const abx = b.x - a.x, aby = b.y - a.y, acx = c.x - a.x, acy = c.y - a.y;
      const det = abx * acy - aby * acx;
      if (Math.abs(det) < 0.001) return;
      const x0 = Math.max(left, Math.floor(Math.min(a.x, b.x, c.x)));
      const x1 = Math.min(right, Math.ceil(Math.max(a.x, b.x, c.x)));
      const y0 = Math.max(top, Math.floor(Math.min(a.y, b.y, c.y)));
      const y1 = Math.min(bottom, Math.ceil(Math.max(a.y, b.y, c.y)));
      for (let y = y0; y < y1; y++) {
        const py = y + 0.5 - a.y;
        for (let x = x0; x < x1; x++) {
          const px = x + 0.5 - a.x;
          const beta = (px * acy - py * acx) / det;
          const gamma = (abx * py - aby * px) / det;
          if (beta < -0.00001 || gamma < -0.00001 || beta + gamma > 1.00001) continue;
          const u = a.u + beta * (b.u - a.u) + gamma * (c.u - a.u);
          const s = a.s + beta * (b.s - a.s) + gamma * (c.s - a.s);
          const opacity = smooth((1 - Math.abs(u)) / edge) * smooth(s / rootFade) * smooth((length - s) / tipFade);
          // Canvas transforms use pixel edges; the sampled array indexes centers.
          const centerOffset = texture.originalScale ? 0.5 : 0;
          const across = texture.width / 2 - centerOffset + a.across + beta * (b.across - a.across) + gamma * (c.across - a.across);
          const along = texture.height / 2 - centerOffset + s - Math.min(size / 3, length / 3);
          copyTexel(texture, across, along, opacity, pixels.data, ((y - top) * patch.width + x - left) * 4);
        }
      }
    }
    for (let i = 1; i < frames.length; i++) {
      const [a,b] = frames[i - 1], [c,d] = frames[i];
      triangle(a, b, c);
      triangle(c, b, d);
    }
    if (blur && "filter" in ctx) ctx.filter = "blur(" + blur.toFixed(2) + "px)";
    else if (blur) softenPixels(pixels, blur);
    pc.putImageData(pixels, 0, 0);
    ctx.drawImage(patch, left, top);
    patch.width = patch.height = 0;
  }

  function cloneStroke(ctx, original, stroke) {
    const { points, size, source } = stroke;
    if (!source || !Number.isFinite(source.x) || !Number.isFinite(source.y) ||
        source.x < 0 || source.y < 0 || source.x >= original.width || source.y >= original.height) {
      const error = new Error("請先點選原圖中要複製的髮束。");
      error.code = "CLONE_SOURCE_REQUIRED";
      throw error;
    }
    // Translate pixel centers by whole pixels: the pixel under the source tap
    // lands exactly under the first destination tap, including fractional taps.
    const dx = Math.floor(points[0].x) - Math.floor(source.x);
    const dy = Math.floor(points[0].y) - Math.floor(source.y);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const point of points) {
      minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
    }
    const pad = size / 2 + 1;
    const left = Math.max(0, dx, Math.floor(minX - pad));
    const top = Math.max(0, dy, Math.floor(minY - pad));
    const right = Math.min(ctx.canvas.width, dx + original.width, Math.ceil(maxX + pad));
    const bottom = Math.min(ctx.canvas.height, dy + original.height, Math.ceil(maxY + pad));
    if (right <= left || bottom <= top) return;
    const tile = canvas(right - left, bottom - top);
    const stamp = tile.getContext("2d");
    stamp.translate(-left, -top);
    pathThrough(stamp, points, size);
    stamp.globalCompositeOperation = "source-in";
    stamp.drawImage(original, dx, dy);
    ctx.drawImage(tile, left, top);
    tile.width = tile.height = 0;
  }

  function render(baseCanvas, maskCanvas, strokes, originalCanvas = baseCanvas, analysis = null) {
    const { width, height } = baseCanvas;
    const output = canvas(width, height);
    if (!width || !height) return output;
    const result = output.getContext("2d");
    result.drawImage(baseCanvas, 0, 0);
    if (!strokes.length) return output;
    let source;
    const effects = canvas(width, height);
    const ctx = effects.getContext("2d");
    const failed = new Map();
    for (const stroke of strokes) {
      const { size, points, mode } = stroke;
      if (!points.length || !Number.isFinite(size) || size <= 0) continue;
      ctx.save();
      let failure = null;
      try {
        if (mode === "erase") {
          ctx.globalCompositeOperation = "destination-out";
          pathThrough(ctx, points, size + 3);
        } else if (mode === "clone") {
          cloneStroke(ctx, originalCanvas, stroke);
        } else if (mode === "strand" || mode === "dense") {
          source ||= readSource(originalCanvas);
          paint(ctx, stroke, source, analysis);
        }
      } catch (error) {
        if (error.code !== "HAIR_TEXTURE_UNAVAILABLE" && error.code !== "CLONE_SOURCE_REQUIRED") throw error;
        failure = error;
        if (!failed.has(error.code)) {
          const mask = canvas(width, height).getContext("2d", { willReadFrequently: true });
          failed.set(error.code, { mask, error });
        }
      }
      ctx.restore();
      for (const { mask, error } of failed.values()) {
        if (failure && failure.code !== error.code) continue;
        mask.globalCompositeOperation = failure ? "source-over" : "destination-out";
        pathThrough(mask, points, size + (failure ? 0 : 3));
      }
    }
    // A missing donor only matters if its region still needs an edit after
    // later eraser or replacement brush strokes.
    for (const { mask, error } of failed.values()) {
      mask.globalCompositeOperation = "destination-in";
      mask.drawImage(maskCanvas, 0, 0, width, height);
      const alpha = mask.getImageData(0, 0, width, height).data;
      mask.canvas.width = mask.canvas.height = 0;
      for (let i = 3; i < alpha.length; i += 4) if (alpha[i] > 8) throw error;
    }
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(maskCanvas, 0, 0, width, height);
    result.drawImage(effects, 0, 0);
    effects.width = effects.height = 0;
    return output;
  }

  window.HairRenderer = Object.freeze({ render });
})();

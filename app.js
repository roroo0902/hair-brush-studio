(() => {
  'use strict';

  const byId = id => document.getElementById(id);
  const canvas = byId('canvas');
  const ctx = canvas.getContext('2d');
  const mask = document.createElement('canvas');
  const maskCtx = mask.getContext('2d', { willReadFrequently: true });
  const loupe = byId('loupe');
  const modes = [...document.querySelectorAll('[data-mode]')];
  const fileInput = byId('file-input');
  const size = byId('size');
  const pickTexture = byId('pick-texture');
  const autoTexture = byId('auto-texture');
  const swatch = byId('texture-swatch');
  const sourceMarker = byId('source-marker');
  const privateStudio = !!window.google?.script?.run;
  const driveLimit = 16 * 1024 * 1024;
  const profileLabels = {
    strandWidth: {fine:'細髮', medium:'中等髮絲', coarse:'粗髮'},
    texture: {straight:'直髮', wavy:'波浪', curly:'捲髮', coily:'緊密捲髮'},
    focus: {soft:'柔焦', balanced:'自然焦距', sharp:'清晰'},
    confidence: {low:'低', medium:'中', high:'高'}
  };

  let original, base, preview, baseMarker;
  let history = [], cursor = 0, pending = [];
  let mode = 'strand', active = null, pointerId = null;
  let donor = null, cloneSource = null, picking = false, pickPoint = null;
  let profile = null, originalFile = null, aiReady = null, cloudBusy = false;
  let saveIds = new WeakMap();
  let hasMarks = false, comparing = false, busy = false;
  let imageName = '', loadId = 0, frame = 0;
  const say = message => { byId('status').textContent = message; };

  function controls() {
    const locked = busy || cloudBusy || !!preview || comparing || !!active || picking;
    modes.forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
      button.disabled = locked;
    });
    size.disabled = locked;
    const percent = Math.round(100 * (Number(size.value) - Number(size.min)) / (Number(size.max) - Number(size.min))) + '%';
    byId('size-value').value = percent;
    size.setAttribute('aria-valuetext', percent);
    byId('undo').disabled = locked || !cursor;
    byId('redo').disabled = locked || cursor === history.length;
    byId('preview').hidden = !!preview;
    byId('preview').disabled = locked || !hasMarks;
    byId('apply').hidden = byId('back').hidden = !preview;
    byId('apply').disabled = byId('back').disabled = busy || cloudBusy || comparing;
    byId('compare').disabled = busy || cloudBusy || picking || !!active || !(preview || cursor);
    byId('compare').setAttribute('aria-pressed', String(comparing));
    byId('download').disabled = locked || hasMarks;
    pickTexture.disabled = autoTexture.disabled = busy || cloudBusy || !!preview || comparing || !!active || !!pickPoint;
    pickTexture.setAttribute('aria-pressed', String(picking));
    autoTexture.hidden = mode === 'clone' || !donor;
    swatch.hidden = !(mode === 'clone' ? cloneSource : donor);
    byId('analyze').hidden = !privateStudio || mode === 'clone' || mode === 'erase';
    byId('analyze').disabled = locked;
    byId('save-original').disabled = busy || cloudBusy || !!active || picking;
    byId('save-edited').disabled = locked || hasMarks || !baseMarker;
    fileInput.disabled = byId('demo').disabled = cloudBusy;
    canvas.style.cursor = locked && !active && !picking ? 'default' : 'crosshair';
  }

  function paint() {
    frame = 0;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(comparing || picking ? original : preview || base, 0, 0);
    if (!comparing && !picking && !preview) {
      ctx.globalAlpha = 0.57;
      ctx.drawImage(mask, 0, 0);
      ctx.globalAlpha = 1;
    }
    if (active) drawLoupe(active.points[active.points.length - 1], active.size);
    if (pickPoint) drawLoupe(pickPoint, 0);
    positionSourceMarker();
  }

  function positionSourceMarker() {
    sourceMarker.hidden = mode !== 'clone' || !cloneSource || !!preview || comparing || picking;
    if (sourceMarker.hidden) return;
    const point = active?.points[active.points.length - 1];
    const dx = point ? point.x - active.points[0].x : 0;
    const dy = point ? point.y - active.points[0].y : 0;
    const x = cloneSource.x + dx, y = cloneSource.y + dy;
    if (x < 0 || x >= canvas.width || y < 0 || y >= canvas.height) { sourceMarker.hidden = true; return; }
    const bounds = canvas.getBoundingClientRect(), stage = byId('stage').getBoundingClientRect();
    sourceMarker.style.left = (bounds.left - stage.left + x * bounds.width / canvas.width) + 'px';
    sourceMarker.style.top = (bounds.top - stage.top + y * bounds.height / canvas.height) + 'px';
  }

  function schedulePaint() {
    if (!frame) frame = requestAnimationFrame(paint);
  }

  function drawLoupe(point, diameter) {
    const side = loupe.width;
    const scale = canvas.width / canvas.getBoundingClientRect().width;
    const view = Math.min(canvas.width, canvas.height, Math.max(diameter * 1.8, scale * 42));
    const x = Math.max(0, Math.min(canvas.width - view, point.x - view / 2));
    const y = Math.max(0, Math.min(canvas.height - view, point.y - view / 2));
    const lens = loupe.getContext('2d');
    lens.clearRect(0, 0, side, side);
    lens.drawImage(canvas, x, y, view, view, 0, 0, side, side);
    lens.beginPath();
    const cx = (point.x - x) * side / view, cy = (point.y - y) * side / view;
    if (diameter) {
      lens.arc(cx, cy, diameter * side / view / 2, 0, Math.PI * 2);
    } else {
      lens.moveTo(cx - 10, cy); lens.lineTo(cx + 10, cy);
      lens.moveTo(cx, cy - 10); lens.lineTo(cx, cy + 10);
    }
    lens.strokeStyle = 'rgba(0,0,0,.6)';
    lens.lineWidth = 4;
    lens.stroke();
    lens.strokeStyle = '#fff';
    lens.lineWidth = 1.7;
    lens.stroke();
  }

  function brushDiameter() {
    // At the reference slider position (39), the observed brush spans
    // about 4.23% of the image width on both the phone and desktop.
    return canvas.width * 0.0423 * Number(size.value) / 39;
  }

  function ink(stroke, points) {
    const diameter = stroke.mode === 'erase' ? stroke.size + 3 : stroke.size;
    maskCtx.save();
    maskCtx.globalCompositeOperation = stroke.mode === 'erase' ? 'destination-out' : 'source-over';
    maskCtx.fillStyle = maskCtx.strokeStyle = '#ed596b';
    maskCtx.lineWidth = diameter;
    maskCtx.lineCap = maskCtx.lineJoin = 'round';
    if (points.length > 1 && stroke !== active && (stroke.mode === 'strand' || stroke.mode === 'dense')) {
      taperMask(points, diameter);
      maskCtx.restore();
      return;
    }
    maskCtx.beginPath();
    if (points.length === 1) {
      maskCtx.arc(points[0].x, points[0].y, diameter / 2, 0, Math.PI * 2);
      maskCtx.fill();
    } else {
      maskCtx.moveTo(points[0].x, points[0].y);
      for (const point of points.slice(1)) maskCtx.lineTo(point.x, point.y);
      maskCtx.stroke();
    }
    maskCtx.restore();
  }

  // When the gesture finishes its length is known. Round joins follow the
  // gesture, then progressively smaller discs form the tapered tip.
  function taperMask(points, diameter) {
    const lengths = [0];
    for (let i = 1; i < points.length; i++) {
      lengths.push(lengths[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
    }
    const total = lengths[lengths.length - 1];
    const taper = Math.min(total * 0.56, diameter * 2);
    const radius = distance => diameter * 0.5 * (0.06 + 0.94 * Math.min(1, (total - distance) / Math.max(0.01, taper)));
    maskCtx.beginPath();
    function cap(x, y, r) {
      maskCtx.moveTo(x + r, y);
      maskCtx.arc(x, y, r, 0, Math.PI * 2);
    }
    cap(points[0].x, points[0].y, radius(0));
    for (let i = 1; i < points.length; i++) {
      const start = points[i - 1], end = points[i];
      const length = lengths[i] - lengths[i - 1];
      if (!length) continue;
      const dx = (end.x - start.x) / length, dy = (end.y - start.y) / length;
      const turn = total - taper - lengths[i - 1];
      const stops = turn > 0 && turn < length ? [turn, length] : [length];
      let previous = 0;
      for (const stop of stops) {
        const r0 = radius(lengths[i - 1] + previous), r1 = radius(lengths[i - 1] + stop);
        const x0 = start.x + dx * previous, y0 = start.y + dy * previous;
        const x1 = start.x + dx * stop, y1 = start.y + dy * stop;
        maskCtx.moveTo(x0 + dy * r0, y0 - dx * r0);
        maskCtx.lineTo(x1 + dy * r1, y1 - dx * r1);
        maskCtx.lineTo(x1 - dy * r1, y1 + dx * r1);
        maskCtx.lineTo(x0 - dy * r0, y0 + dx * r0);
        maskCtx.closePath();
        cap(x1, y1, r1);
        previous = stop;
      }
    }
    maskCtx.fill();
  }

  function rebuildMask(strokes) {
    maskCtx.clearRect(0, 0, mask.width, mask.height);
    for (const stroke of strokes) ink(stroke, stroke.points);
  }

  function checkMarks() {
    if (!pending.length) return false;
    if (pending[pending.length - 1].mode !== 'erase') return true;
    const pixels = maskCtx.getImageData(0, 0, mask.width, mask.height).data;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) return true;
    return false;
  }

  function showTexture() {
    const cloning = mode === 'clone';
    const sample = cloning ? cloneSource : donor;
    byId('source-section').hidden = mode === 'erase';
    byId('source-heading').textContent = cloning ? '複製來源' : '髮質來源';
    byId('source-label').textContent = cloning ? (cloneSource ? '換複製來源' : '選複製來源') : '從原圖取樣';
    if (cloning) {
      byId('texture-hint').textContent = '1:1 平移原圖，筆刷圈內的頭髮和背景都會一起複製。';
    } else {
      byId('texture-hint').textContent = picking ? '點選原圖中的髮束，放開即可取樣。' :
        donor ? '碎髮與濃密髮會參考這處髮質。' : '直接沿髮流畫，會自動從附近取樣。';
    }
    const info = byId('profile-info');
    info.hidden = !privateStudio || cloning || mode === 'erase';
    if (!info.hidden) {
      if (profile) {
        const description = [profileLabels.strandWidth[profile.strandWidth], profileLabels.texture[profile.texture], profileLabels.focus[profile.focus]].join(' · ');
        info.textContent = profile.confidence === 'low' ? description + '（信心較低，本次沿用原圖取樣）' : description + '（已用於本次補髮）';
      } else {
        info.textContent = aiReady === false ? 'AI 尚待設定 GAS 金鑰。' : '按 AI 分析會將選取的髮束裁圖送至 OpenAI。';
      }
    }
    if (!sample) return;
    const diameter = brushDiameter();
    const { x, y, side } = cloning
      ? { x: sample.x - diameter / 2, y: sample.y - diameter / 2, side: diameter }
      : sampleBounds();
    const thumb = swatch.getContext('2d');
    thumb.clearRect(0, 0, swatch.width, swatch.height);
    thumb.drawImage(original, x, y, side, side, 0, 0, swatch.width, swatch.height);
  }

  function sampleBounds() {
    const shortest = Math.min(original.width, original.height);
    const side = Math.max(1, Math.min(256, Math.ceil(shortest / 3)));
    return {
      side,
      x: Math.max(0, Math.min(original.width - side, Math.round(donor.x - side / 2))),
      y: Math.max(0, Math.min(original.height - side, Math.round(donor.y - side / 2)))
    };
  }

  function renderBatch(strokes, texture, analysis) {
    const sourced = texture ? strokes.map(stroke =>
      stroke.mode === 'strand' || stroke.mode === 'dense' ? { ...stroke, source: texture } : stroke
    ) : strokes;
    return HairRenderer.render(base, mask, sourced, original, analysis);
  }

  // A commit marker groups the preceding brush strokes into one applied edit.
  // History retains the paths so undoing across an apply need not store full-size bitmaps.
  function restore() {
    const actions = history.slice(0, cursor);
    const last = actions.findLastIndex(action => action.apply);
    const marker = actions[last];
    if (marker !== baseMarker) {
      base = original;
      let group = [];
      for (const action of actions.slice(0, last + 1)) {
        if (action.apply) {
          rebuildMask(group);
          base = renderBatch(group, action.source, action.profile);
          group = [];
        } else group.push(action);
      }
      baseMarker = marker;
    }
    pending = actions.slice(last + 1);
    rebuildMask(pending);
    hasMarks = checkMarks();
    schedulePaint();
    controls();
  }

  function push(action) {
    history.length = cursor;
    history.push(action);
    cursor++;
  }

  function stopStroke() {
    const captured = pointerId;
    active = pickPoint = null;
    pointerId = null;
    loupe.hidden = true;
    if (captured !== null && canvas.hasPointerCapture(captured)) canvas.releasePointerCapture(captured);
  }

  function canStoreOriginal(file) {
    return file && file.size <= driveLimit && ['image/jpeg', 'image/png', 'image/webp'].includes(file.type);
  }

  function reset(image, name, note, file = null) {
    stopStroke();
    original = base = image;
    picking = false;
    donor = null;
    cloneSource = null;
    profile = null;
    originalFile = file;
    saveIds = new WeakMap();
    const saveWorkingCopy = file && !canStoreOriginal(file);
    byId('save-original').textContent = saveWorkingCopy ? '底圖存 Drive' : '原圖存 Drive';
    byId('save-original').title = saveWorkingCopy ? '此原檔的大小或格式超出支援範圍，將儲存編輯尺寸的 PNG。' : '';
    byId('save-info').hidden = true;
    byId('save-info').replaceChildren();
    mode = 'strand';
    preview = baseMarker = undefined;
    history = []; cursor = 0; pending = [];
    comparing = hasMarks = busy = false;
    imageName = name;
    canvas.width = mask.width = image.width;
    canvas.height = mask.height = image.height;
    byId('filename').textContent = name;
    showTexture();
    schedulePaint();
    controls();
    say(saveWorkingCopy && privateStudio ? '此原檔的大小或格式超出 Drive 儲存範圍，可選「底圖存 Drive」保存編輯尺寸的 PNG。' : note);
  }

  function openDemo() {
    ++loadId;
    reset(BrushDemo.create(), '髮型示範圖', '沿髮流畫出紅色範圍，再按「生成預覽」。按「選照片」可換成自己的照片。');
  }

  function location(event) {
    const bounds = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) * canvas.width / bounds.width,
      y: (event.clientY - bounds.top) * canvas.height / bounds.height
    };
  }

  function setPicking(on) {
    stopStroke();
    picking = on;
    showTexture();
    schedulePaint();
    controls();
    if (on) canvas.scrollIntoView({ block: 'nearest' });
  }

  pickTexture.onclick = () => {
    setPicking(!picking);
    say(picking ? (mode === 'clone' ? '點選要複製的髮束，放開即可設定下一筆的來源。' : '請在原圖點選一處光線、髮流與補髮處相近的頭髮。') : '已取消取樣。');
  };
  autoTexture.onclick = () => {
    donor = null;
    profile = null;
    setPicking(false);
    say('已改為自動取樣，可重新預覽目前的筆跡。');
  };
  document.addEventListener('keydown', event => {
    if (picking && event.key === 'Escape') { setPicking(false); say('已取消取樣。'); }
  });

  // The canvas owns the touch gesture. Ending a brush drag must leave the
  // next tap on the sampling and preview controls available immediately.
  canvas.addEventListener('touchstart', event => {
    if (event.cancelable) event.preventDefault();
  }, { passive: false });
  canvas.addEventListener('pointerdown', event => {
    if (busy || cloudBusy || preview || comparing || pointerId !== null || event.button !== 0 || !event.isPrimary) return;
    if (picking || (mode === 'clone' && !cloneSource)) {
      pickPoint = location(event);
      picking = true;
      pointerId = event.pointerId;
      canvas.setPointerCapture(pointerId);
      loupe.hidden = false;
      controls();
      schedulePaint();
      return;
    }
    if (mode === 'erase' && !hasMarks) { say('先用畫筆標記要修改的位置。'); return; }
    pointerId = event.pointerId;
    canvas.setPointerCapture(pointerId);
    active = { mode, size: brushDiameter(), points: [location(event)] };
    if (mode === 'clone') active.source = { ...cloneSource };
    ink(active, active.points);
    loupe.hidden = false;
    controls();
    schedulePaint();
  });

  function extend(event) {
    const point = location(event);
    const previous = active.points[active.points.length - 1];
    if (Math.hypot(point.x - previous.x, point.y - previous.y) < 0.25) return;
    active.points.push(point);
    ink(active, [previous, point]);
  }

  canvas.addEventListener('pointermove', event => {
    if (event.pointerId !== pointerId) return;
    if (picking) { pickPoint = location(event); schedulePaint(); return; }
    const samples = event.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [event]) extend(sample);
    schedulePaint();
  });
  canvas.addEventListener('pointerup', event => {
    if (event.pointerId !== pointerId) return;
    if (picking) {
      const point = location(event);
      stopStroke();
      if (point.x >= 0 && point.x < original.width && point.y >= 0 && point.y < original.height &&
          original.getContext('2d').getImageData(Math.floor(point.x), Math.floor(point.y), 1, 1).data[3] > 32) {
        if (mode === 'clone') cloneSource = point;
        else { donor = point; profile = null; }
        setPicking(false);
        if (mode === 'clone') say('來源已選好。點一下或塗過要放的位置，再按「生成預覽」。');
        else say(hasMarks ? '已更新髮質，可直接重新預覽目前的筆跡。' : '已取樣。沿著想延伸的方向畫出補髮範圍。');
      } else {
        schedulePaint(); controls(); say('請在圖片內有頭髮的位置取樣。');
      }
      return;
    }
    extend(event);
    const stroke = active;
    stopStroke();
    push(stroke);
    pending.push(stroke);
    rebuildMask(pending);
    hasMarks = checkMarks();
    schedulePaint();
    controls();
    say(hasMarks ? '已標記範圍，可繼續畫或預覽效果。' : '標記已清除。');
  });
  function cancelStroke(event) {
    if (event.pointerId !== pointerId) return;
    stopStroke();
    rebuildMask(pending);
    schedulePaint();
    controls();
  }
  canvas.addEventListener('pointercancel', cancelStroke);
  canvas.addEventListener('lostpointercapture', cancelStroke);

  modes.forEach(button => button.addEventListener('click', () => {
    mode = button.dataset.mode;
    say({ strand: '沿著髮流畫出紅色範圍，再按「生成預覽」。', dense: '在需要加深髮量的範圍順著髮流塗抹。',
      clone: cloneSource ? '點一下或塗過要放的位置；換一束頭髮可按「換複製來源」。' : '先在原圖點一下要複製的髮束，再點或塗過要放的位置。',
      erase: '在紅色標記上塗抹，擦去多餘範圍。' }[mode]);
    showTexture();
    schedulePaint();
    controls();
  }));
  size.addEventListener('input', () => { controls(); if (mode === 'clone') showTexture(); });
  new ResizeObserver(positionSourceMarker).observe(canvas);
  function moveHistory(delta) {
    const crossed = history[delta < 0 ? cursor - 1 : cursor];
    if (crossed.apply) {
      donor = crossed.source || null; cloneSource = crossed.cloneSource || null;
      profile = crossed.profile || null; showTexture();
    }
    cursor += delta;
    restore();
    say(delta < 0 ? '已復原一步。' : '已重做一步。');
  }
  byId('undo').onclick = () => moveHistory(-1);
  byId('redo').onclick = () => moveHistory(1);
  byId('preview').onclick = () => {
    const generation = loadId;
    busy = true;
    controls();
    say('正在繪製髮絲…');
    requestAnimationFrame(() => setTimeout(() => {
      if (generation !== loadId) return;
      try {
        preview = renderBatch(pending, donor, profile);
        say('效果預覽中。可以比較原圖、返回調整，或套用這次修改。');
      } catch (error) {
        say(error.code === 'HAIR_TEXTURE_UNAVAILABLE'
          ? '找不到清楚的髮絲紋理。請按「從原圖取樣」，點選紋理清楚且光線相近的髮束，再產生預覽。'
          : '這次預覽無法完成，請縮小標記範圍後再試一次。');
      }
      busy = false;
      schedulePaint();
      controls();
    }, 0));
  };
  byId('back').onclick = () => {
    preview = undefined;
    schedulePaint(); controls(); say('已返回畫筆，剛才的標記仍保留。');
  };
  byId('apply').onclick = () => {
    baseMarker = { apply: true, source: donor, cloneSource, profile };
    push(baseMarker);
    base = preview;
    preview = undefined;
    pending = [];
    rebuildMask(pending);
    hasMarks = false;
    schedulePaint(); controls(); say('效果已套用。可以下載 PNG，也可以繼續編輯。');
  };
  byId('compare').onclick = () => {
    comparing = !comparing;
    schedulePaint(); controls();
    say(comparing ? '正在顯示最初的原圖，再按一次即可返回。' : '已返回編輯畫面。');
  };

  byId('download').onclick = () => {
    const filename = imageName.replace(/\.[^.]+$/, '') + '-髮筆.png';
    base.toBlob(blob => {
      if (!blob) { say('無法匯出圖片，請再試一次。'); return; }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob); link.download = filename;
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      say('PNG 已準備完成。');
    }, 'image/png');
  };

  function allowReplace() {
    return !cursor || window.confirm('更換圖片會清除目前這張圖的編輯紀錄。要繼續嗎？');
  }
  byId('demo').onclick = () => { if (allowReplace()) openDemo(); };
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file || !allowReplace()) return;
    const generation = ++loadId;
    const url = URL.createObjectURL(file);
    busy = true; controls();
    say('正在讀取圖片…');
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (generation !== loadId) return;
      const scale = Math.min(1, 2400 / Math.max(image.naturalWidth, image.naturalHeight), Math.sqrt(4000000 / (image.naturalWidth * image.naturalHeight)));
      const source = document.createElement('canvas');
      source.width = Math.max(1, Math.round(image.naturalWidth * scale));
      source.height = Math.max(1, Math.round(image.naturalHeight * scale));
      source.getContext('2d', { willReadFrequently: true }).drawImage(image, 0, 0, source.width, source.height);
      reset(source, file.name, '已開啟 ' + source.width + ' × ' + source.height + ' 圖片。取樣或沿髮流畫出補髮範圍。', file);
    } catch {
      if (generation === loadId) say('無法讀取這個圖片檔，請選擇 JPG、PNG 或 WebP。');
    } finally {
      URL.revokeObjectURL(url);
      if (generation === loadId) { busy = false; controls(); }
    }
  });
  function callServer(method, payload) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('連線逾時，請重試同一項操作。')), 75000);
      const runner = window.google.script.run.withSuccessHandler(value => {
        clearTimeout(timeout); resolve(value);
      }).withFailureHandler(error => {
        clearTimeout(timeout); reject(new Error(error?.message || '無法連線到私人工作室。'));
      });
      if (payload === undefined) runner[method]();
      else runner[method](payload);
    });
  }

  function readAsDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('目前無法讀取照片。'));
      reader.readAsDataURL(blob);
    });
  }

  function toPng(image) {
    return new Promise((resolve, reject) => image.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('瀏覽器無法產生這張 PNG。'));
    }, 'image/png'));
  }

  function saveId(version) {
    let id = saveIds.get(version);
    if (!id) {
      id = crypto.randomUUID();
      saveIds.set(version, id);
    }
    return id;
  }

  async function savePhoto(kind) {
    if (cloudBusy || busy) return;
    cloudBusy = true; controls();
    const info = byId('save-info');
    info.hidden = false;
    info.textContent = '正在存入私人 Drive…';
    try {
      const edited = kind === 'edited';
      const useFile = !edited && canStoreOriginal(originalFile);
      const blob = useFile ? originalFile : await toPng(edited ? base : original);
      if (blob.size > driveLimit) throw new Error('這張圖片超過 16 MiB，請先下載 PNG 保存到裝置。');
      const stem = imageName.replace(/\.[^.]+$/, '');
      const suffix = edited ? '-修髮.png' : originalFile ? '-編輯底圖.png' : '.png';
      const result = await callServer('savePhoto', {
        requestId: saveId(edited ? baseMarker : original), kind,
        name: useFile ? originalFile.name : stem + suffix, dataUrl: await readAsDataUrl(blob)
      });
      const url = new URL(result.url);
      if (url.origin !== 'https://drive.google.com') throw new Error('已收到存檔回應，請在試算表的照片紀錄核對。');
      const link = document.createElement('a');
      link.href = url.href; link.rel = 'noopener'; link.target = '_blank'; link.textContent = '在 Drive 開啟';
      const saved = edited ? '成品' : !useFile && originalFile ? '編輯尺寸底圖' : '原圖';
      info.replaceChildren(saved + '已儲存。', link);
    } catch (error) { info.textContent = error.message; }
    finally { cloudBusy = false; controls(); }
  }

  function checkedProfile(data) {
    const result = {};
    for (const [field, allowed] of Object.entries(profileLabels)) {
      if (!data || !Object.prototype.hasOwnProperty.call(allowed, data[field])) throw new Error('AI 回傳的髮質資料無法套用。');
      result[field] = data[field];
    }
    return Object.freeze(result);
  }

  async function analyzeSample() {
    if (cloudBusy || busy) return;
    cloudBusy = true; controls();
    try {
      if (!aiReady) aiReady = !!(await callServer('studioStatus')).aiReady;
      if (!aiReady) throw new Error('請在 Apps Script 的「專案設定 → 指令碼屬性」加入 OPENAI_API_KEY，再按分析。');
      if (!donor) {
        setPicking(true);
        say('請點選要分析的髮束，再按「AI 分析髮質」。只會傳送選取位置附近的裁圖。');
        return;
      }
      const { x, y, side } = sampleBounds();
      if (side < 12) throw new Error('圖片太小，請選擇較清楚的髮束照片。');
      const crop = document.createElement('canvas');
      crop.width = crop.height = side;
      const cropCtx = crop.getContext('2d');
      cropCtx.fillStyle = '#fafafa'; cropCtx.fillRect(0, 0, side, side);
      cropCtx.drawImage(original, x, y, side, side, 0, 0, side, side);
      say('正在分析選取的髮束…');
      const response = await callServer('analyzeTexture', { dataUrl: crop.toDataURL('image/jpeg', 0.91) });
      profile = checkedProfile(response);
      say(profile.confidence === 'low' ? '這處髮絲不夠清楚，可換一處重新分析。' : '髮質已分析，可以畫出範圍並預覽效果。');
    } catch (error) { say(error.message); }
    finally { cloudBusy = false; showTexture(); controls(); }
  }

  if (privateStudio) {
    byId('analyze').hidden = byId('save-original').hidden = byId('save-edited').hidden = false;
    byId('analyze').onclick = analyzeSample;
    byId('save-original').onclick = () => savePhoto('original');
    byId('save-edited').onclick = () => savePhoto('edited');
    callServer('studioStatus').then(status => { aiReady = !!status.aiReady; showTexture(); }).catch(() => {});
  } else if (byId('private-studio').hasAttribute('href')) {
    byId('private-studio').hidden = false;
  }
  openDemo();
})();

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

  let original, base, preview, baseMarker;
  let history = [], cursor = 0, pending = [];
  let mode = 'strand', active = null, pointerId = null;
  let donor = null, picking = false, pickPoint = null;
  let hasMarks = false, comparing = false, busy = false;
  let imageName = '', loadId = 0, frame = 0;
  const say = message => { byId('status').textContent = message; };

  function controls() {
    const locked = busy || !!preview || comparing || !!active || picking;
    modes.forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
      button.disabled = locked;
    });
    size.disabled = locked;
    byId('size-value').value = size.value;
    byId('undo').disabled = locked || !cursor;
    byId('redo').disabled = locked || cursor === history.length;
    byId('preview').hidden = !!preview;
    byId('preview').disabled = locked || !hasMarks;
    byId('apply').hidden = byId('back').hidden = !preview;
    byId('apply').disabled = byId('back').disabled = busy || comparing;
    byId('compare').disabled = busy || picking || !!active || !(preview || cursor);
    byId('compare').setAttribute('aria-pressed', String(comparing));
    byId('download').disabled = busy || picking || !!active || !!preview || hasMarks || comparing;
    pickTexture.disabled = autoTexture.disabled = busy || !!preview || comparing || !!active || !!pickPoint;
    pickTexture.setAttribute('aria-pressed', String(picking));
    autoTexture.hidden = !donor;
    swatch.hidden = !donor;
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

  function ink(stroke, points) {
    const diameter = stroke.mode === 'erase' ? stroke.size + 3 : stroke.size;
    maskCtx.save();
    maskCtx.globalCompositeOperation = stroke.mode === 'erase' ? 'destination-out' : 'source-over';
    maskCtx.fillStyle = maskCtx.strokeStyle = '#ed596b';
    maskCtx.lineWidth = diameter;
    maskCtx.lineCap = maskCtx.lineJoin = 'round';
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
    byId('texture-hint').textContent = picking ? '點選原圖中的髮束，放開即可取樣。' :
      donor ? '本次預覽使用這處原圖髮質。' : '自動從落筆附近尋找髮質。';
    if (!donor) return;
    const side = Math.min(48, original.width, original.height);
    const x = Math.max(0, Math.min(original.width - side, donor.x - side / 2));
    const y = Math.max(0, Math.min(original.height - side, donor.y - side / 2));
    const thumb = swatch.getContext('2d');
    thumb.clearRect(0, 0, swatch.width, swatch.height);
    thumb.drawImage(original, x, y, side, side, 0, 0, swatch.width, swatch.height);
  }

  function renderBatch(strokes, texture) {
    const sourced = texture ? strokes.map(stroke => ({ ...stroke, source: texture })) : strokes;
    return HairRenderer.render(base, mask, sourced, original);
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
          base = renderBatch(group, action.source);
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

  function reset(image, name, note) {
    stopStroke();
    original = base = image;
    picking = false;
    donor = null;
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
    say(note);
  }

  function openDemo() {
    ++loadId;
    reset(BrushDemo.create(), '髮型示範圖', '可在範例上試畫，或按「上傳圖片」開啟自己的照片。');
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
    say(picking ? '請在原圖點選一處光線、髮流與補髮處相近的頭髮。' : '已取消取樣。');
  };
  autoTexture.onclick = () => {
    donor = null;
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
    if (busy || preview || comparing || pointerId !== null || event.button !== 0 || !event.isPrimary) return;
    if (picking) {
      pickPoint = location(event);
      pointerId = event.pointerId;
      canvas.setPointerCapture(pointerId);
      loupe.hidden = false;
      controls();
      schedulePaint();
      return;
    }
    if (mode === 'erase' && !hasMarks) { say('先用碎髮或濃密髮標記要修改的位置。'); return; }
    pointerId = event.pointerId;
    canvas.setPointerCapture(pointerId);
    active = { mode, size: Number(size.value) * canvas.width / canvas.getBoundingClientRect().width, points: [location(event)] };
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
        donor = point;
        setPicking(false);
        say(hasMarks ? '已更新髮質，可直接重新預覽目前的筆跡。' : '已取樣。沿著想延伸的方向畫出補髮範圍。');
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
    say({ strand: '沿著髮流畫線，指定要增加細髮的位置。', dense: '在需要加深髮量的範圍順著髮流塗抹。', erase: '在紅色標記上塗抹，擦去多餘範圍。' }[mode]);
    controls();
  }));
  size.addEventListener('input', controls);
  function moveHistory(delta) {
    const crossed = history[delta < 0 ? cursor - 1 : cursor];
    if (crossed.apply) { donor = crossed.source || null; showTexture(); }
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
        preview = renderBatch(pending, donor);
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
    baseMarker = { apply: true, source: donor };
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
      source.getContext('2d').drawImage(image, 0, 0, source.width, source.height);
      reset(source, file.name, '圖片已開啟，編輯尺寸為 ' + source.width + ' × ' + source.height + ' 像素。');
    } catch {
      if (generation === loadId) say('無法讀取這個圖片檔，請選擇 JPG、PNG 或 WebP。');
    } finally {
      URL.revokeObjectURL(url);
      if (generation === loadId) { busy = false; controls(); }
    }
  });
  openDemo();
})();

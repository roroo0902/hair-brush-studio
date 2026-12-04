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

  let original, base, preview, baseMarker;
  let history = [], cursor = 0, pending = [];
  let mode = 'strand', active = null, pointerId = null;
  let hasMarks = false, comparing = false, busy = false;
  let imageName = '', loadId = 0, frame = 0;
  const say = message => { byId('status').textContent = message; };

  function controls() {
    const locked = busy || !!preview || comparing || !!active;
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
    byId('compare').disabled = busy || !!active || !(preview || cursor);
    byId('compare').setAttribute('aria-pressed', String(comparing));
    byId('download').disabled = busy || !!active || !!preview || hasMarks || comparing;
    canvas.style.cursor = locked && !active ? 'default' : 'crosshair';
  }

  function paint() {
    frame = 0;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(comparing ? original : preview || base, 0, 0);
    if (!comparing && !preview) {
      ctx.globalAlpha = 0.57;
      ctx.drawImage(mask, 0, 0);
      ctx.globalAlpha = 1;
    }
    if (active) drawLoupe(active.points[active.points.length - 1]);
  }

  function schedulePaint() {
    if (!frame) frame = requestAnimationFrame(paint);
  }

  function drawLoupe(point) {
    const side = loupe.width;
    const scale = canvas.width / canvas.getBoundingClientRect().width;
    const view = Math.min(canvas.width, canvas.height, Math.max(active.size * 1.8, scale * 42));
    const x = Math.max(0, Math.min(canvas.width - view, point.x - view / 2));
    const y = Math.max(0, Math.min(canvas.height - view, point.y - view / 2));
    const lens = loupe.getContext('2d');
    lens.clearRect(0, 0, side, side);
    lens.drawImage(canvas, x, y, view, view, 0, 0, side, side);
    lens.beginPath();
    lens.arc((point.x - x) * side / view, (point.y - y) * side / view, active.size * side / view / 2, 0, Math.PI * 2);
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
          base = HairRenderer.render(base, mask, group);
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
    active = null;
    pointerId = null;
    loupe.hidden = true;
    if (captured !== null && canvas.hasPointerCapture(captured)) canvas.releasePointerCapture(captured);
  }

  function reset(image, name, note) {
    stopStroke();
    original = base = image;
    mode = 'strand';
    preview = baseMarker = undefined;
    history = []; cursor = 0; pending = [];
    comparing = hasMarks = busy = false;
    imageName = name;
    canvas.width = mask.width = image.width;
    canvas.height = mask.height = image.height;
    byId('filename').textContent = name;
    schedulePaint();
    controls();
    say(note);
  }

  function openDemo() {
    ++loadId;
    reset(BrushDemo.create(), '髮型示範圖', '選擇畫筆，沿著瀏海生長的方向畫一筆。');
  }

  function location(event) {
    const bounds = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) * canvas.width / bounds.width,
      y: (event.clientY - bounds.top) * canvas.height / bounds.height
    };
  }

  canvas.addEventListener('pointerdown', event => {
    if (busy || preview || comparing || active || event.button !== 0 || !event.isPrimary) return;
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
    const samples = event.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [event]) extend(sample);
    schedulePaint();
  });
  canvas.addEventListener('pointerup', event => {
    if (event.pointerId !== pointerId) return;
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
  byId('undo').onclick = () => { cursor--; restore(); say('已復原一步。'); };
  byId('redo').onclick = () => { cursor++; restore(); say('已重做一步。'); };
  byId('preview').onclick = () => {
    const generation = loadId;
    busy = true;
    controls();
    say('正在繪製髮絲…');
    requestAnimationFrame(() => setTimeout(() => {
      if (generation !== loadId) return;
      try {
        preview = HairRenderer.render(base, mask, pending);
        say('效果預覽中。可以比較原圖、返回調整，或套用這次修改。');
      } catch { say('這次預覽無法完成，請縮小標記範圍後再試一次。'); }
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
    baseMarker = { apply: true };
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

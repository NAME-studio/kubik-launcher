'use strict';

/* Зимняя тема: снег с сугробами и «физичная» гирлянда.
   Всё рисуется на одном canvas и считается в одном requestAnimationFrame,
   поэтому на встроенной графике держится 60 FPS. */

(() => {
  const CELL = 14;
  const MAX_FLAKES = 140;
  const WIND_RADIUS = 70;

  const DEFAULTS = {
    color: '#ffd166',
    brightness: 0.9,
    mode: 'breath',
    speed: 1,
    density: 16,
    snow: true,
    garlands: true,
  };

  let canvas = null;
  let ctx = null;
  let fcanvas = null;
  let fctx = null;
  let bokeh = [];
  let raf = 0;
  let running = false;
  let last = 0;
  let time = 0;
  let savedAccent = null;

  let flakes = [];
  let width = 0;
  let height = 0;

  let rope = [];
  let ropeCount = 0;
  let ropeSeg = 0;
  let bulbSprite = null;
  let spriteColor = '';
  let spriteAlpha = 1;

  const config = { ...DEFAULTS };
  const mouse = { x: -999, y: -999, px: -999, py: -999, vx: 0, vy: 0, active: false };

  const rand = (min, max) => min + Math.random() * (max - min);
  const reduced = () => window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ── сцена ─────────────────────────────────────────────────────── */

  function applyWinterAccent() {
    if (!window.Effects || !window.Effects.applyAccent) return;
    const root = document.documentElement;
    if (savedAccent === null) {
      savedAccent = root.style.getPropertyValue('--accent') || root.dataset.accent || 'lime';
    }
    window.Effects.applyAccent('#62b4ff');
  }

  function restoreAccent() {
    if (savedAccent === null) return;
    if (window.Effects && window.Effects.applyAccent) window.Effects.applyAccent(savedAccent);
    savedAccent = null;
  }

  function resize() {
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (fcanvas) {
      fcanvas.width = Math.floor(width * dpr);
      fcanvas.height = Math.floor(height * dpr);
      fcanvas.style.width = width + 'px';
      fcanvas.style.height = height + 'px';
      fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    buildFlakes();
    buildBokeh();
    buildRope();
  }

  function buildFlakes() {
    const target = Math.min(MAX_FLAKES, Math.max(40, Math.round(width / 22)));
    flakes = Array.from({ length: target }, (_, i) => {
      const layer = i % 3;              // 0 — дальний план, 2 — ближний
      const near = layer === 2;
      const mid = layer === 1;
      return {
        layer,
        x: Math.random() * width,
        y: Math.random() * height,
        r: near ? rand(1.5, 2.4) : (mid ? rand(0.9, 1.5) : rand(0.5, 0.9)),
        vy: near ? rand(52, 86) : (mid ? rand(26, 52) : rand(12, 26)),
        vx: near ? rand(-14, 14) : rand(-7, 7),
        sway: rand(0.4, 1.6),
        phase: rand(0, Math.PI * 2),
        a: near ? rand(0.55, 0.95) : (mid ? rand(0.35, 0.7) : rand(0.18, 0.42)),
      };
    });
  }

  /* крупные мягкие снежинки на переднем плане: дают глубину, но не мешают читать */
  function buildBokeh() {
    const count = Math.max(5, Math.min(12, Math.round(width / 170)));
    bokeh = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: rand(2.2, 4.6),
      vy: rand(8, 18),
      vx: rand(-6, 6),
      a: rand(0.04, 0.10),
      phase: rand(0, Math.PI * 2),
    }));
  }

  function stepBokeh(dt) {
    if (!fctx) return;
    for (const f of bokeh) {
      f.phase += dt * 0.8;
      f.x += (f.vx + Math.sin(f.phase) * 6) * dt;
      f.y += f.vy * dt;
      if (f.y > height + 10) {
        f.x = Math.random() * width;
        f.y = -12;
      }
      if (f.x < -12) f.x = width + 12;
      if (f.x > width + 12) f.x = -12;

      const grad = fctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r * 1.9);
      grad.addColorStop(0, `rgba(240, 248, 255, ${f.a + 0.1})`);
      grad.addColorStop(1, 'rgba(240, 248, 255, 0)');
      fctx.beginPath();
      fctx.fillStyle = grad;
      fctx.arc(f.x, f.y, f.r * 1.9, 0, Math.PI * 2);
      fctx.fill();
    }
  }

  function ropeSize() {
    const density = Math.max(6, Math.min(32, Number(config.density) || 16));
    return Math.max(12, Math.min(44, Math.round((width / 90) * (density / 16)) + 6));
  }

  function topInset() {
    const bar = document.querySelector('.titlebar');
    return (bar ? bar.offsetHeight : 46) + 4;
  }

  function buildRope() {
    const count = ropeSize();
    if (count === ropeCount && rope.length) return;
    ropeCount = count;
    rope = [];

    const margin = Math.max(18, width * 0.02);
    ropeSeg = (width - margin * 2) / count;
    const base = topInset();
    const sag = Math.max(16, Math.min(32, width * 0.018));

    for (let i = 0; i <= count; i += 1) {
      const t = i / count;
      const x = margin + t * (width - margin * 2);
      const y = base + Math.sin(t * Math.PI) * sag;
      rope.push({ x, y, vx: 0, vy: 0, hx: x, hy: y });
    }
  }

  function bulbTile() {
    const color = config.color || DEFAULTS.color;
    const alpha = Math.max(0.15, Math.min(1.6, Number(config.brightness) || 0.9));
    if (bulbSprite && spriteColor === color && spriteAlpha === alpha) return bulbSprite;

    const size = 64;
    const sprite = document.createElement('canvas');
    sprite.width = size;
    sprite.height = size;
    const s = sprite.getContext('2d');
    const rgb = hexToRgb(color);
    const r = Math.round(rgb.r);
    const g = Math.round(rgb.g);
    const b = Math.round(rgb.b);

    const glow = s.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
    glow.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${0.95 * alpha})`);
    glow.addColorStop(0.35, `rgba(${r}, ${g}, ${b}, ${0.45 * alpha})`);
    glow.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
    s.fillStyle = glow;
    s.fillRect(0, 0, size, size);

    s.beginPath();
    s.arc(size / 2, size / 2, 5, 0, Math.PI * 2);
    s.fillStyle = `rgba(${r}, ${g}, ${b}, ${Math.min(1, alpha)})`;
    s.fill();

    // тёплое ядро: лампочка не выглядит плоской точкой
    s.beginPath();
    s.arc(size / 2, size / 2, 2.4, 0, Math.PI * 2);
    s.fillStyle = `rgba(255, 255, 255, ${Math.min(0.9, 0.5 * alpha)})`;
    s.fill();

    bulbSprite = sprite;
    spriteColor = color;
    spriteAlpha = alpha;
    return sprite;
  }

  function hexToRgb(hex) {
    const clean = String(hex || '').replace('#', '');
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
    if (!/^[0-9a-f]{6}$/i.test(full)) return { r: 255, g: 209, b: 102 };
    return {
      r: parseInt(full.slice(0, 2), 16),
      g: parseInt(full.slice(2, 4), 16),
      b: parseInt(full.slice(4, 6), 16),
    };
  }

  /* ── снег ──────────────────────────────────────────────────────── */

  function stepSnow(dt) {
    for (const f of flakes) {
      f.phase += f.sway * dt;
      f.x += (f.vx + Math.sin(f.phase) * 12) * dt;
      f.y += f.vy * dt;

      if (mouse.active) {
        const dx = f.x - mouse.x;
        const dy = f.y - mouse.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < WIND_RADIUS * WIND_RADIUS && d2 > 1) {
          const d = Math.sqrt(d2);
          const force = (1 - d / WIND_RADIUS) * 900 * dt;
          f.x += (dx / d) * force;
          f.y += (dy / d) * force;
        }
      }

      if (f.x < -8) f.x = width + 8;
      if (f.x > width + 8) f.x = -8;

      if (f.y >= height) {
        f.x = Math.random() * width;
        f.y = -rand(4, 60);
        f.phase = rand(0, Math.PI * 2);
        continue;
      }

      if (f.layer === 2) {
        ctx.beginPath();
        ctx.fillStyle = `rgba(200, 226, 255, ${f.a * 0.22})`;
        ctx.arc(f.x, f.y, f.r * 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.fillStyle = `rgba(236, 245, 255, ${f.a})`;
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /* ── гирлянда ──────────────────────────────────────────────────── */

  function stepRope(dt) {
    if (!rope.length) return;
    if (rope.length !== ropeCount + 1) buildRope();

    const spring = 32;
    const damp = Math.pow(0.978, dt * 60);

    for (let i = 1; i < rope.length - 1; i += 1) {
      const p = rope[i];

      // пружина к своей точке на кривой: гирлянда всегда возвращается в форму
      p.vx += (p.hx - p.x) * spring * dt;
      p.vy += (p.hy - p.y) * spring * dt;

      if (mouse.active) {
        const dx = p.x - mouse.x;
        const dy = p.y - mouse.y;
        const dist = Math.hypot(dx, dy);
        if (dist < WIND_RADIUS && dist > 0.5) {
          const falloff = Math.pow(1 - dist / WIND_RADIUS, 1.3);
          p.vx += ((dx / dist) * 3000 + mouse.vx * 52) * falloff * dt;
          p.vy += ((dy / dist) * 3000 + mouse.vy * 52) * falloff * dt;
        }
      }

      p.vx *= damp;
      p.vy *= damp;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }

    // связи: держим равные расстояния между лампочками
    const seg = ropeSeg || width / Math.max(1, ropeCount);
    for (let pass = 0; pass < 3; pass += 1) {
      for (let i = 0; i < rope.length - 1; i += 1) {
        const a = rope[i];
        const b = rope[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.0001;
        const diff = (dist - seg) / dist;
        const wa = i === 0 ? 0 : 0.5;
        const wb = i + 1 === rope.length - 1 ? 0 : 0.5;
        a.x += dx * diff * wa;
        a.y += dy * diff * wa;
        b.x -= dx * diff * wb;
        b.y -= dy * diff * wb;
      }
      rope[0].x = rope[0].hx;
      rope[0].y = rope[0].hy;
      const last = rope[rope.length - 1];
      last.x = last.hx;
      last.y = last.hy;
    }
  }

  function drawRope() {
    if (!rope.length || !fctx) return;

    fctx.beginPath();
    fctx.moveTo(rope[0].x, rope[0].y);
    for (let i = 1; i < rope.length - 1; i += 1) {
      const mx = (rope[i].x + rope[i + 1].x) / 2;
      const my = (rope[i].y + rope[i + 1].y) / 2;
      fctx.quadraticCurveTo(rope[i].x, rope[i].y, mx, my);
    }
    fctx.lineTo(rope[rope.length - 1].x, rope[rope.length - 1].y);
    fctx.strokeStyle = 'rgba(150, 172, 200, 0.55)';
    fctx.lineWidth = 1.6;
    fctx.lineCap = 'round';
    fctx.stroke();

    const sprite = bulbTile();
    const mode = config.mode || 'breath';
    const speed = Math.max(0.2, Number(config.speed) || 1);
    const step = Math.max(1, Math.floor(rope.length / Math.max(4, Math.round(rope.length * 0.55))));

    for (let i = 1; i < rope.length - 1; i += step) {
      const p = rope[i];
      const phase = time * speed + i * 0.55;
      let alpha = 1;
      if (mode === 'breath') alpha = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(phase * 2.2));
      else if (mode === 'blink') alpha = (Math.sin(phase * 3.1) > 0.2 ? 1 : 0.18);
      else if (mode === 'chase') alpha = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(phase * 2 + i));
      else alpha = 1;

      fctx.globalAlpha = alpha;
      const bulb = Math.max(18, Math.min(30, Math.round(width / 70)));
      const drop = bulb * 0.42;

      // короткий шнурок от провода к лампочке
      fctx.globalAlpha = Math.min(1, alpha * 0.55);
      fctx.beginPath();
      fctx.moveTo(rope[i].x, rope[i].y);
      fctx.lineTo(rope[i].x, rope[i].y + drop);
      fctx.strokeStyle = 'rgba(150, 172, 200, 0.5)';
      fctx.lineWidth = 1.2;
      fctx.stroke();

      fctx.globalAlpha = alpha;
      fctx.drawImage(sprite, rope[i].x - bulb / 2, rope[i].y + drop - bulb / 2, bulb, bulb);
    }
    fctx.globalAlpha = 1;
  }

  /* ── сугробы по низу окна ──────────────────────────────────────── */

  function drawDrifts() {
    const h = Math.max(24, Math.min(58, height * 0.045));
    const t = time * 0.18;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, height);
    ctx.lineTo(0, height - h);
    for (let x = 0; x <= width; x += 22) {
      const y = height - h
        + Math.sin(x * 0.011 + t) * 7
        + Math.sin(x * 0.028 - t * 1.3) * 3;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(width, height);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, height - h, 0, height);
    grad.addColorStop(0, 'rgba(226, 240, 255, 0.08)');
    grad.addColorStop(1, 'rgba(226, 240, 255, 0.26)');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();
  }

  /* ── цикл ──────────────────────────────────────────────────────── */


  function frame(now) {
    if (!running) return;

    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    time += dt;

    ctx.clearRect(0, 0, width, height);
    if (fctx) fctx.clearRect(0, 0, width, height);

    if (config.snow) {
      stepSnow(dt);
      drawDrifts();
      stepBokeh(dt);
    }
    if (config.garlands) {
      stepRope(dt);
      drawRope();
    }

    if (mouse.active) {
      mouse.vx *= 0.86;
      mouse.vy *= 0.86;
    }

    raf = requestAnimationFrame(frame);
  }

  function ensureLoop() {
    if (raf) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }

  function stopLoop() {
    cancelAnimationFrame(raf);
    raf = 0;
    if (ctx && canvas) ctx.clearRect(0, 0, width, height);
  }

  function onMove(event) {
    mouse.px = mouse.x;
    mouse.py = mouse.y;
    mouse.x = event.clientX;
    mouse.y = event.clientY;
    if (!mouse.active) {
      mouse.vx = 0;
      mouse.vy = 0;
    } else {
      mouse.vx = mouse.x - mouse.px;
      mouse.vy = mouse.y - mouse.py;
    }
    mouse.active = true;
  }

  function onLeave() {
    mouse.active = false;
    mouse.vx = 0;
    mouse.vy = 0;
  }

  function onVisibility() {
    if (document.hidden) stopLoop();
    else if (running) ensureLoop();
  }

  /* ── публичный API ─────────────────────────────────────────────── */

  function start(cfg) {
    Object.assign(config, DEFAULTS, cfg || {});

    if (!canvas) {
      canvas = document.getElementById('winter-snow');
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.id = 'winter-snow';
        document.body.append(canvas);
      }
    }
    ctx = canvas.getContext('2d');

    if (!fcanvas) {
      fcanvas = document.getElementById('winter-fx');
      if (!fcanvas) {
        fcanvas = document.createElement('canvas');
        fcanvas.id = 'winter-fx';
        document.body.append(fcanvas);
      }
    }
    fctx = fcanvas.getContext('2d');
    if (!running) {
      running = true;
      window.addEventListener('resize', resize);
      window.addEventListener('mousemove', onMove, { passive: true });
      document.addEventListener('mouseleave', onLeave);
      document.addEventListener('visibilitychange', onVisibility);
    }
    document.documentElement.classList.add('winter');
    applyWinterAccent();
    resize();
    if (!reduced()) ensureLoop();
  }

  function stop() {
    running = false;
    stopLoop();
    window.removeEventListener('resize', resize);
    window.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseleave', onLeave);
    document.removeEventListener('visibilitychange', onVisibility);
    document.documentElement.classList.remove('winter');
    restoreAccent();
    if (canvas) {
      canvas.remove();
      canvas = null;
    }
    if (fcanvas) {
      fcanvas.remove();
      fcanvas = null;
    }
    ctx = null;
    fctx = null;
    bokeh = [];
    flakes = [];
    rope = [];
  }

  function update(cfg) {
    const densityChanged = cfg && cfg.density !== undefined && cfg.density !== config.density;
    Object.assign(config, cfg || {});
    if (spriteColor !== config.color || spriteAlpha !== Number(config.brightness)) bulbSprite = null;
    if (!running) return;
    if (densityChanged) {
      ropeCount = 0;
      buildRope();
    }
    if (config.snow || config.garlands) ensureLoop();
    else stopLoop();
  }

  window.Winter = {
    start,
    stop,
    update,
    defaults: DEFAULTS,
    isOn: () => running,
    // зима по календарю: декабрь, январь, февраль
    inSeason: (date = new Date()) => {
      const month = date.getMonth();
      return month === 11 || month === 0 || month === 1;
    },
    parts: () => ({ snow: config.snow, garlands: config.garlands }),
    ropeSnapshot: () => rope.map((p) => Math.round(p.y)),
  ropePoints: () => rope.map((p) => [Math.round(p.x), Math.round(p.y)]),
  };
})();

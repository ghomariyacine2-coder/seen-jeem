/* Small dependency-free confetti in Algerian colours. */
(function () {
  'use strict';
  const COLORS = ['#17a85a', '#ffffff', '#e0243f', '#f6c445', '#0d7a3f'];
  let raf = null;

  function start(durationMs) {
    const canvas = document.getElementById('confetti');
    if (!canvas || raf) return;
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      canvas.width = innerWidth * dpr;
      canvas.height = innerHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    addEventListener('resize', resize);
    canvas.classList.remove('hidden');

    const pieces = [];
    const spawn = (n) => {
      for (let i = 0; i < n; i++) {
        pieces.push({
          x: Math.random() * innerWidth,
          y: -20 - Math.random() * innerHeight * 0.5,
          w: 6 + Math.random() * 6,
          h: 10 + Math.random() * 8,
          vx: -1.5 + Math.random() * 3,
          vy: 2 + Math.random() * 3,
          rot: Math.random() * Math.PI,
          vr: -0.15 + Math.random() * 0.3,
          color: COLORS[(Math.random() * COLORS.length) | 0],
        });
      }
    };
    spawn(160);
    // First burst starts on screen so it is visible right away.
    pieces.forEach((p, i) => { if (i % 2 === 0) p.y = Math.random() * innerHeight * 0.45 - 20; });
    const endAt = performance.now() + (durationMs || 6000);

    const tick = (now) => {
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      if (now < endAt && pieces.length < 260) spawn(3);
      for (let i = pieces.length - 1; i >= 0; i--) {
        const p = pieces[i];
        p.x += p.vx + Math.sin(now / 400 + i) * 0.4;
        p.y += p.vy;
        p.rot += p.vr;
        if (p.y > innerHeight + 30) { pieces.splice(i, 1); continue; }
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (now < endAt || pieces.length) {
        raf = requestAnimationFrame(tick);
      } else {
        stop();
      }
    };
    raf = requestAnimationFrame(tick);

    function stop() {
      cancelAnimationFrame(raf);
      raf = null;
      removeEventListener('resize', resize);
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      canvas.classList.add('hidden');
    }
    start.stop = stop;
  }

  window.Confetti = {
    start,
    stop() { if (start.stop) start.stop(); },
  };
})();

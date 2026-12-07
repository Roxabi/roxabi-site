/*!
 * kinetic-grid — spring-physics deforming grid mesh (Canvas2D background).
 * Source: radiant by Paul Bakaus — https://github.com/pbakaus/radiant (MIT, © 2025).
 * Adapted for Roxabi: amber recolor, targets #hero-bg, subtle background,
 * light-theme palette (amber ink on paper), reduced-motion frozen frame,
 * graceful WebGL/2D degrade.
 */
(function () {
  'use strict';
  var started = false;

  function init(canvas) {
    if (!canvas || started) return;

    var prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    started = true;
    canvas.setAttribute('data-light', ''); // styles.css: this shader may show in light theme

    // ── Tunable parameters (toned down vs original for background use) ──
    var IMPULSE_RATE     = 0.55;   // slightly slower than original 0.7
    var SPRING_TENSION   = 1.0;
    var IMPULSE_STRENGTH = 0.7;    // reduced to keep it calm behind copy

    // ── Grid dimensions ──
    var COLS        = 40;
    var ROWS        = 25;
    var DAMPING     = 0.978;
    var RETURN_FORCE = 0.003;
    var SPRING_K_BASE = 0.12;

    // ── Node storage (flat arrays for performance) ──
    var nodeCount = COLS * ROWS;
    var posX  = new Float32Array(nodeCount);
    var posY  = new Float32Array(nodeCount);
    var velX  = new Float32Array(nodeCount);
    var velY  = new Float32Array(nodeCount);
    var restX = new Float32Array(nodeCount);
    var restY = new Float32Array(nodeCount);

    // ── Spring storage: [indexA, indexB, restLength, …] ──
    var springs = [];

    // ── Impulse flash effects ──
    var flashes = [];

    // ── Timing ──
    var lastTime        = 0;
    var timeSinceImpulse = 0;
    var impulseInterval  = 1.0 / IMPULSE_RATE;

    // ── Layout helpers ──
    var spacingX = 0;
    var spacingY = 0;
    var marginX  = 0;
    var marginY  = 0;

    // ── Screen flash state ──
    var screenFlash = 0;

    // ── Running flag (paused when tab hidden) ──
    var running = true;

    // ── Logical canvas size (CSS pixels) ──
    var W = 0;
    var H = 0;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);

    // ── rAF handle for cleanup ──
    var rafId = 0;

    function idx(col, row) {
      return row * COLS + col;
    }

    function buildGrid() {
      marginX  = W * 0.06;
      marginY  = H * 0.06;
      spacingX = (W - marginX * 2) / (COLS - 1);
      spacingY = (H - marginY * 2) / (ROWS - 1);

      for (var r = 0; r < ROWS; r++) {
        for (var c = 0; c < COLS; c++) {
          var i = idx(c, r);
          var x = marginX + c * spacingX;
          var y = marginY + r * spacingY;
          restX[i] = x;
          restY[i] = y;
          posX[i]  = x;
          posY[i]  = y;
          velX[i]  = 0;
          velY[i]  = 0;
        }
      }

      springs = [];
      for (var r = 0; r < ROWS; r++) {
        for (var c = 0; c < COLS; c++) {
          var i = idx(c, r);
          if (c < COLS - 1) springs.push(i, idx(c + 1, r), spacingX);
          if (r < ROWS - 1) springs.push(i, idx(c, r + 1), spacingY);
        }
      }
    }

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W   = canvas.clientWidth;
      H   = canvas.clientHeight;
      canvas.width  = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildGrid();
    }

    window.addEventListener('resize', resize);
    resize();

    // ── Palettes, switched live on <html data-theme> ──
    // Dark (canon): amber light on near-black, additive — resting lines near-black
    // gold, rising with spring tension through deep gold, #f0b429, #fbbf24 to #fde68a.
    // Light: amber ink, multiplied so it only darkens — resting lines warm grey,
    // tension deepens towards #b45309. No backdrop (bg/clear null): trails and the
    // vignette erase towards transparent, so the page's own hero background shows.
    // Ramps are [stop, r, g, b] rows, linear between stops; `gain` scales line alpha
    // (ink on paper reads fainter than light on black); `edge` is the vignette depth.
    var PALETTES = {
      dark: {
        blend: 'lighter', clear: '#0a0a0a', bg: '10, 8, 6', gain: 1, edge: 0.65,
        tension: [[0, 22, 14, 2], [0.1, 42, 28, 4], [0.3, 191, 138, 31], [0.55, 240, 180, 41], [0.8, 251, 191, 36], [1, 253, 230, 138]],
        node: [[0, 80, 50, 5], [0.25, 191, 138, 31], [0.6, 251, 191, 36], [1, 253, 230, 138]],
        haloLo: [191, 138, 31], haloHi: [240, 180, 41],
        hot: '253, 230, 138', accent: '240, 180, 41', deep: '191, 138, 31', fade: '80, 50, 5'
      },
      light: {
        blend: 'multiply', clear: null, bg: null, gain: 1.6, edge: 0.92,
        tension: [[0, 190, 178, 162], [0.1, 180, 162, 140], [0.3, 226, 150, 60], [0.55, 217, 119, 6], [0.8, 194, 96, 8], [1, 180, 83, 9]],
        node: [[0, 205, 190, 170], [0.25, 226, 150, 60], [0.6, 217, 119, 6], [1, 180, 83, 9]],
        haloLo: [226, 150, 60], haloHi: [217, 119, 6],
        hot: '180, 83, 9', accent: '217, 119, 6', deep: '245, 180, 90', fade: '250, 220, 170'
      }
    };
    var root = document.documentElement;
    var pal;
    function pickPalette() {
      pal = PALETTES[root.getAttribute('data-theme') === 'light' ? 'light' : 'dark'];
    }
    pickPalette();

    // Sample a ramp at t (clamped to [0, 1]) into the shared `rgb` scratch.
    var rgb = [0, 0, 0];
    function ramp(stops, t) {
      if (t < 0) t = 0; else if (t > 1) t = 1;
      var i = 1;
      while (i < stops.length - 1 && t >= stops[i][0]) i++;
      var a = stops[i - 1], b = stops[i];
      var f = (t - a[0]) / (b[0] - a[0]);
      rgb[0] = a[1] + f * (b[1] - a[1]);
      rgb[1] = a[2] + f * (b[2] - a[2]);
      rgb[2] = a[3] + f * (b[3] - a[3]);
    }
    function rgbStr() {
      return Math.round(rgb[0]) + ',' + Math.round(rgb[1]) + ',' + Math.round(rgb[2]);
    }

    // Fill the whole canvas towards the backdrop: dark paints its near-black,
    // light erases towards transparent.
    function backdrop(a) {
      return 'rgba(' + (pal.bg || '0, 0, 0') + ', ' + a + ')';
    }
    function toBackdrop(style) {
      ctx.globalCompositeOperation = pal.bg ? 'source-over' : 'destination-out';
      ctx.fillStyle = style;
      ctx.fillRect(0, 0, W, H);
    }
    function clearAll() {
      ctx.globalCompositeOperation = 'source-over';
      if (pal.clear) {
        ctx.fillStyle = pal.clear;
        ctx.fillRect(0, 0, W, H);
      } else {
        ctx.clearRect(0, 0, W, H);
      }
    }

    // ── Inject impulse from a random edge ──
    function injectSingleImpulse(edge, strength) {
      var regionSize = 4 + Math.floor(Math.random() * 6);
      var startNode, flashX, flashY;

      if (edge === 0) {
        startNode = Math.floor(Math.random() * Math.max(1, COLS - regionSize));
        flashX = marginX + (startNode + regionSize * 0.5) * spacingX;
        flashY = marginY;
        for (var c = startNode; c < startNode + regionSize && c < COLS; c++) {
          var i = idx(c, 0);
          var falloff = 1 - Math.abs(c - startNode - regionSize * 0.5) / (regionSize * 0.5);
          velY[i] += strength * falloff * falloff;
        }
      } else if (edge === 1) {
        startNode = Math.floor(Math.random() * Math.max(1, ROWS - regionSize));
        flashX = marginX + (COLS - 1) * spacingX;
        flashY = marginY + (startNode + regionSize * 0.5) * spacingY;
        for (var r = startNode; r < startNode + regionSize && r < ROWS; r++) {
          var i = idx(COLS - 1, r);
          var falloff = 1 - Math.abs(r - startNode - regionSize * 0.5) / (regionSize * 0.5);
          velX[i] -= strength * falloff * falloff;
        }
      } else if (edge === 2) {
        startNode = Math.floor(Math.random() * Math.max(1, COLS - regionSize));
        flashX = marginX + (startNode + regionSize * 0.5) * spacingX;
        flashY = marginY + (ROWS - 1) * spacingY;
        for (var c = startNode; c < startNode + regionSize && c < COLS; c++) {
          var i = idx(c, ROWS - 1);
          var falloff = 1 - Math.abs(c - startNode - regionSize * 0.5) / (regionSize * 0.5);
          velY[i] -= strength * falloff * falloff;
        }
      } else {
        startNode = Math.floor(Math.random() * Math.max(1, ROWS - regionSize));
        flashX = marginX;
        flashY = marginY + (startNode + regionSize * 0.5) * spacingY;
        for (var r = startNode; r < startNode + regionSize && r < ROWS; r++) {
          var i = idx(0, r);
          var falloff = 1 - Math.abs(r - startNode - regionSize * 0.5) / (regionSize * 0.5);
          velX[i] += strength * falloff * falloff;
        }
      }

      flashes.push({ x: flashX, y: flashY, life: 1.0, ring: 1.0 });
    }

    function injectImpulse() {
      var baseStrength = (16 + Math.random() * 10) * IMPULSE_STRENGTH; // calmer than original 22..36
      var edge = Math.floor(Math.random() * 4);
      injectSingleImpulse(edge, baseStrength);
      screenFlash = 0.025; // subtler than original 0.04
    }

    // ── Physics step ──
    function simulate() {
      var springK     = SPRING_K_BASE * SPRING_TENSION;
      var springCount = springs.length / 3;

      for (var s = 0; s < springCount; s++) {
        var s3 = s * 3;
        var a = springs[s3];
        var b = springs[s3 + 1];
        var restLen = springs[s3 + 2];

        var dx = posX[b] - posX[a];
        var dy = posY[b] - posY[a];
        var dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < 0.001) continue;

        var stretch = dist - restLen;
        var force   = springK * stretch / dist;
        var fx = dx * force;
        var fy = dy * force;

        velX[a] += fx;
        velY[a] += fy;
        velX[b] -= fx;
        velY[b] -= fy;
      }

      for (var i = 0; i < nodeCount; i++) {
        velX[i] += (restX[i] - posX[i]) * RETURN_FORCE;
        velY[i] += (restY[i] - posY[i]) * RETURN_FORCE;
        velX[i] *= DAMPING;
        velY[i] *= DAMPING;
        posX[i] += velX[i];
        posY[i] += velY[i];
      }
    }

    // ── Draw one frame (used for both static and animated paths) ──
    function drawFrame(time, dt, isStatic) {
      if (!isStatic) {
        // Impulse scheduling
        timeSinceImpulse += dt;
        impulseInterval = 1.8 / IMPULSE_RATE;
        if (timeSinceImpulse >= impulseInterval) {
          injectImpulse();
          timeSinceImpulse -= impulseInterval;
          timeSinceImpulse -= Math.random() * impulseInterval * 0.3;
        }
        simulate();
      }

      // Trail persistence — slightly more opaque fill for subtlety
      toBackdrop(backdrop('0.40'));

      // Screen flash overlay (amber, brief brightness bump on impulse)
      if (!isStatic && screenFlash > 0.001) {
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = 'rgba(' + pal.accent + ', ' + screenFlash.toFixed(4) + ')';
        ctx.fillRect(0, 0, W, H);
        screenFlash *= 0.85;
      }

      var avgSpacing  = (spacingX + spacingY) * 0.5;
      var tensionScale = 1.0 / (avgSpacing * 0.35);

      // Slow, gentle breathe — reduced amplitude for background role
      var breathe = 0.88 + 0.12 * Math.sin(time * 0.7);

      ctx.globalCompositeOperation = pal.blend;
      ctx.lineCap = 'round';

      var springCount = springs.length / 3;

      // ── Layer 1: Soft wide glow pass (neon tube bloom) ──
      for (var s = 0; s < springCount; s++) {
        var s3 = s * 3;
        var a = springs[s3];
        var b = springs[s3 + 1];
        var restLen = springs[s3 + 2];

        var ax = posX[a], ay = posY[a];
        var bx = posX[b], by = posY[b];

        var dx = bx - ax;
        var dy = by - ay;
        var dist = Math.sqrt(dx * dx + dy * dy);
        var stretch = Math.abs(dist - restLen);
        var tension = stretch * tensionScale;

        ramp(pal.tension, tension);

        // Reduced base glow alpha (background subtlety)
        var baseGlowAlpha = (0.028 + tension * 0.13) * breathe * pal.gain;
        if (baseGlowAlpha > 0.005) {
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.strokeStyle = 'rgba(' + rgbStr() + ',' + baseGlowAlpha.toFixed(4) + ')';
          ctx.lineWidth = 3.0 + tension * 6;
          ctx.stroke();
        }
      }

      // ── Layer 2: Sharp core connection lines ──
      for (var s = 0; s < springCount; s++) {
        var s3 = s * 3;
        var a = springs[s3];
        var b = springs[s3 + 1];
        var restLen = springs[s3 + 2];

        var ax = posX[a], ay = posY[a];
        var bx = posX[b], by = posY[b];

        var dx = bx - ax;
        var dy = by - ay;
        var dist = Math.sqrt(dx * dx + dy * dy);
        var stretch = Math.abs(dist - restLen);
        var tension = stretch * tensionScale;

        ramp(pal.tension, tension);

        // Core alpha: slightly dimmer for background use
        var coreAlpha = (0.08 + tension * 0.50) * breathe * pal.gain;
        if (coreAlpha > 1) coreAlpha = 1;

        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.strokeStyle = 'rgba(' + rgbStr() + ',' + coreAlpha.toFixed(4) + ')';
        ctx.lineWidth = 0.5 + tension * 1.4;
        ctx.stroke();
      }

      // ── Layer 3: Node points + wavefront bloom ──
      var velocityThreshold = 3.0;
      for (var i = 0; i < nodeCount; i++) {
        var vx = velX[i];
        var vy = velY[i];
        var speed = Math.sqrt(vx * vx + vy * vy);
        var brightness = speed * 0.18; // slightly toned down

        if (brightness < 0.02) continue;
        if (brightness > 1) brightness = 1;

        // Node color: palette ramp — dim to most intense
        ramp(pal.node, brightness);

        var nodeAlpha  = 0.10 + brightness * 0.65;
        var nodeRadius = 0.7  + brightness * 1.8;

        // Wavefront bloom (amber halo, reduced intensity for background)
        if (speed > velocityThreshold) {
          var bloomIntensity = (speed - velocityThreshold) / 15.0;
          if (bloomIntensity > 1) bloomIntensity = 1;

          // Outer halo — palette halo ramp
          var haloRadius = 3 + bloomIntensity * 10;
          var haloAlpha  = bloomIntensity * 0.25;
          var lo = pal.haloLo, hi = pal.haloHi;
          var haloR = Math.round(lo[0] + bloomIntensity * (hi[0] - lo[0]));
          var haloG = Math.round(lo[1] + bloomIntensity * (hi[1] - lo[1]));
          var haloB = Math.round(lo[2] + bloomIntensity * (hi[2] - lo[2]));

          ctx.beginPath();
          ctx.arc(posX[i], posY[i], haloRadius, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(' + haloR + ',' + haloG + ',' + haloB + ',' + haloAlpha.toFixed(3) + ')';
          ctx.fill();

          // Most intense centre
          var coreBloomRadius = 1.5 + bloomIntensity * 3;
          var coreBloomAlpha  = bloomIntensity * 0.50;
          ctx.beginPath();
          ctx.arc(posX[i], posY[i], coreBloomRadius, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(' + pal.hot + ', ' + coreBloomAlpha.toFixed(3) + ')';
          ctx.fill();
        }

        // Normal node dot
        ctx.beginPath();
        ctx.arc(posX[i], posY[i], nodeRadius, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(' + rgbStr() + ',' + nodeAlpha.toFixed(3) + ')';
        ctx.fill();
      }

      // ── Layer 4: Impulse flashes (amber radial glow + ring) ──
      for (var fi = flashes.length - 1; fi >= 0; fi--) {
        var flash = flashes[fi];
        if (!isStatic) {
          flash.life -= dt * 2.0;
          if (flash.ring !== undefined) flash.ring -= dt * 1.8;
        }
        if (flash.life <= 0) {
          flashes.splice(fi, 1);
          continue;
        }

        var fl = flash.life;

        // Radial glow — palette tones only
        var flashRadius = (1 - fl) * 100 + 20;
        var flashAlpha  = fl * fl * 0.65; // subtler than original 0.8

        var grad = ctx.createRadialGradient(flash.x, flash.y, 0, flash.x, flash.y, flashRadius);
        grad.addColorStop(0,   'rgba(' + pal.hot + ', ' + flashAlpha.toFixed(3) + ')');
        grad.addColorStop(0.2, 'rgba(' + pal.accent + ', ' + (flashAlpha * 0.55).toFixed(3) + ')');
        grad.addColorStop(0.5, 'rgba(' + pal.deep + ', ' + (flashAlpha * 0.22).toFixed(3) + ')');
        grad.addColorStop(1,   'rgba(' + pal.fade + ', 0)');

        ctx.beginPath();
        ctx.arc(flash.x, flash.y, flashRadius, 0, Math.PI * 2);
        ctx.fillStyle = grad;
        ctx.fill();

        // Expanding ring — amber
        if (flash.ring !== undefined && flash.ring > 0) {
          var ringProgress = 1 - flash.ring;
          var ringRadius   = 15 + ringProgress * 120;
          var ringAlpha    = flash.ring * flash.ring * 0.40;
          ctx.beginPath();
          ctx.arc(flash.x, flash.y, ringRadius, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(' + pal.accent + ', ' + ringAlpha.toFixed(3) + ')';
          ctx.lineWidth   = 1.8 * flash.ring;
          ctx.stroke();
        }
      }

      // ── Vignette — fade to the backdrop at the edges ──
      var vcx = W * 0.5;
      var vcy = H * 0.5;
      var maxDim = Math.max(W, H);
      var vignette = ctx.createRadialGradient(vcx, vcy, maxDim * 0.25, vcx, vcy, maxDim * 0.72);
      vignette.addColorStop(0, backdrop(0));
      vignette.addColorStop(1, backdrop(pal.edge));
      toBackdrop(vignette);
    }

    // ── Initial clear ──
    clearAll();

    // ── Theme toggle: swap palette, drop the other theme's trails at once ──
    new MutationObserver(function () {
      var prev = pal;
      pickPalette();
      if (pal === prev) return;
      clearAll();
      if (prefersReduced) drawFrame(0, 0, true);
    }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });

    // ── Reduced motion: one static frame, then stop ──
    if (prefersReduced) {
      injectImpulse();
      simulate();
      drawFrame(0, 0, true);
      return;
    }

    // Fire an initial impulse so the grid is alive from frame one
    injectImpulse();

    // ── Animated render loop ──
    function render(now) {
      if (!running) {
        rafId = requestAnimationFrame(render);
        return;
      }

      var time = now * 0.001;
      var dt = lastTime === 0 ? 0.016 : (time - lastTime);
      if (dt > 0.1) dt = 0.016;
      lastTime = time;

      drawFrame(time, dt, false);

      rafId = requestAnimationFrame(render);
    }

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        running = false;
      } else {
        running = true;
        lastTime = 0;
      }
    });

    rafId = requestAnimationFrame(render);
  }

  window.RadiantKineticGrid = { init: init };
  // Runs in both themes (palette follows data-theme); app.js may also call init()
  // on a switch to dark — the `started` guard keeps that idempotent.
  document.addEventListener('DOMContentLoaded', function () {
    var c = document.getElementById('hero-bg');
    if (c) init(c);
  });
})();

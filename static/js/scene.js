// The scene behind the page: a fjord flown through at night, drawn in
// perspective on a canvas. Mountains in contour lines with their
// reflection in the water, aurora curtains above, and a constellation of
// relays where a connection hops through three of them. Everything is
// computed here; nothing is loaded from anywhere.
(() => {
  const canvas = document.getElementById("scene");
  if (!canvas?.getContext) return;
  const ctx = canvas.getContext("2d");
  const still = matchMedia("(prefers-reduced-motion: reduce)");

  let W = 0, H = 0, DPR = 1, F = 1;
  // The scene's time, in milliseconds. It starts a little way in, where
  // the fjord looks its best, and stands still with reduced motion.
  let START = 18000, clock = START, calm = false;
  function resize() {
    // A phone's address bar comes and goes as the reader scrolls. The
    // canvas keeps the taller size, so the scene doesn't jump.
    if (innerWidth === W && innerHeight <= H && innerHeight > H - 160) return;
    DPR = Math.min(window.devicePixelRatio || 1, 1.5);
    W = innerWidth; H = innerHeight;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    F = Math.max(W, 700) * 0.78;
    if (still.matches || calm) frame(clock);
  }

  // Value noise, smooth enough for mountains.
  function hash(x, y) {
    const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return h - Math.floor(h);
  }
  function noise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, y) {
    let s = 0, amp = 0.5;
    for (let i = 0; i < 4; i++) { s += amp * noise(x, y); x *= 2.03; y *= 2.03; amp *= 0.5; }
    return s;
  }
  function smooth(a, b, x) { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); }

  // The fjord winds: its middle moves from side to side as it goes on.
  function course(z) { return Math.sin(z * 0.018) * 12 + Math.sin(z * 0.047) * 4; }
  function height(x, z) {
    const side = smooth(9, 44, Math.abs(x - course(z)));
    let h = side * (3 + 15 * fbm(x * 0.04 + 40, z * 0.04)) + side * 1.6 * fbm(x * 0.2, z * 0.2) - 1.2;
    const isle = smooth(0.56, 0.78, fbm(x * 0.07 + 9, z * 0.07 - 3)) * (1 - side);
    h = Math.max(h, isle * (2.5 + 5 * fbm(x * 0.3, z * 0.3)) - 0.4);
    return Math.max(h , 0);
  }

  // Camera, with the pointer and the scroll easing into it.
  let cam = { x: 0, y: 9, z: 0, yaw: 0 }, aim = { yaw: 0, lift: 0 }, lift = 0, sink = 0;
  const HZ = 0.74;
  // The turn of the camera, set once a frame: a frame projects thousands
  // of points.
  let turnC = 1, turnS = 0;
  function project(x, y, z, out) {
    const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
    const rx = dx * turnC - dz * turnS, rz = dx * turnS + dz * turnC;
    if (rz < 0.8) return false;
    out.x = W / 2 + rx * F / rz;
    out.y = H * HZ + lift - dy * F / rz;
    out.z = rz;
    return true;
  }

  // Stars on a far sphere: only the camera's turn moves them.
  const stars = [];
  for (let i = 0; i < 260; i++) {
    stars.push({ a: hash(i, 1) * 2.4 - 1.2, e: hash(i, 2) ** 1.6 * 0.62 + 0.03, r: hash(i, 3) * 1.1 + 0.3, p: hash(i, 4) * 6.3 });
  }

  // Relays: a cluster that floats ahead of the camera and turns slowly.
  const nodes = [], edges = [];
  for (i = 0; i < 46; i++) {
    nodes.push({ x: (hash(i, 7) - 0.5) * 78, y: (hash(i, 8) - 0.5) * 16, z: (hash(i, 9) - 0.5) * 56, p: { x: 0, y: 0, z: 0 }, ok: false });
  }
  for (i = 0; i < nodes.length; i++) {
    const near = nodes.map((n, j) => {
      const dx = n.x - nodes[i].x, dy = n.y - nodes[i].y, dz = n.z - nodes[i].z;
      return { j: j, d: dx * dx + dy * dy + dz * dz };
    }).sort((a, b) => a.d - b.d);
    edges.push([i, near[1].j], [i, near[2].j]);
  }
  function place(n, t) {
    const a = t * 0.00004, c = Math.cos(a), s = Math.sin(a);
    return { x: cam.x + n.x * c - n.z * s, y: 24 + n.y + Math.sin(t * 0.0005 + n.x) * 0.6, z: cam.z + 96 + n.x * s + n.z * c };
  }

  // A connection, all inside the cloud: a program, a guard, a middle, an
  // exit and a server, each drawn from the next band across it, in either
  // direction. A new one every few seconds, never the same twice running.
  let route = null;
  function pick(from, to, taken) {
    const pool = [];
    for (let j = 0; j < nodes.length; j++) {
      if (nodes[j].x >= from && nodes[j].x < to && taken.indexOf(j) < 0) pool.push(j);
    }
    if (!pool.length) for (j = 0; j < nodes.length; j++) if (taken.indexOf(j) < 0) pool.push(j);
    return pool[Math.floor(Math.random() * pool.length)];
  }
  function newRoute(t) {
    const hops = [], flip = Math.random() < 0.5;
    for (let b = 0; b < 5; b++) {
      const band = flip ? 4 - b : b;
      hops.push(pick(-39 + band * 15.6, -39 + (band + 1) * 15.6, hops.concat(route ? [route.hops[0], route.hops[4]] : [])));
    }
    route = { start: t, hops: hops };
  }

  const pt = { x: 0, y: 0, z: 0 }, pb = { x: 0, y: 0, z: 0 }, pm = { x: 0, y: 0, z: 0 };

  // Gradients are painted once into small images, which each frame then
  // stretches into place. A new gradient for every cloud and every strand
  // of aurora, every frame, is more than some browsers can paint in time.
  function sprite(w, h, paint) {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    paint(c.getContext("2d"));
    return c;
  }
  const cloudSprite = sprite(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, "rgba(4,6,11,1)");
    r.addColorStop(1, "rgba(4,6,11,0)");
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  });
  function strand(col) {
    return sprite(1, 64, (g) => {
      const l = g.createLinearGradient(0, 0, 0, 64);
      l.addColorStop(0, `rgba(${col},0)`);
      l.addColorStop(0.75, `rgba(${col},0.11)`);
      l.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = l; g.fillRect(0, 0, 1, 64);
    });
  }

  // A bank of mist at one depth: soft clouds that drift across the fjord
  // and thicken and thin with the noise.
  function mist(z, d, t) {
    const depth = Math.min(1, d / 40) * (1 - d / far);
    if (depth <= 0.02) return;
    const drift = t * 0.0016, first = Math.floor((-70 - drift) / 22);
    for (let m = first; m <= first + 7; m++) {
      const mx = course(z) + m * 22 + drift + Math.sin(t * 0.00009 + z) * 8;
      const dense = noise(m * 1.7 + z * 0.1, t * 0.0002);
      if (dense < 0.35) continue;
      if (!project(mx, 2.2 + dense * 2, z, pm)) continue;
      const rad = (26 + dense * 22) * F / d;
      ctx.globalAlpha = (dense - 0.35) * 0.3 * depth;
      ctx.drawImage(cloudSprite, pm.x - rad * 2.6, pm.y - rad * 0.55, rad * 5.2, rad * 1.1);
    }
    ctx.globalAlpha = 1;
  }
  const curtains = [
    { z: 150, y: 46, len: 26, img: strand("80,120,255"), amp: 7, sp: 0.00018, off: 0 },
    { z: 175, y: 52, len: 30, img: strand("150,110,255"), amp: 9, sp: 0.00013, off: 2.1 },
    { z: 130, y: 40, len: 16, img: strand("255,96,64"), amp: 5, sp: 0.00022, off: 4.2 }
  ];
  const ROWS = 84, STEP = 2.2, X0 = -78, X1 = 78, DX = 1.7;
  const far = ROWS * STEP;

  // The terrain is a fixed grid in the world, so each height is computed
  // once, when its row comes into view, and dropped once the camera has
  // passed it. Recomputing the noise for every point of every frame costs
  // far more than a frame has, in some browsers.
  const heights = new Map();
  function gridRow(iz) {
    let row = heights.get(iz);
    if (!row) { row = new Map(); heights.set(iz, row); }
    return row;
  }
  function gridHeight(row, ix, iz) {
    let h = row.get(ix);
    if (h === undefined) { h = height(ix * DX, iz * STEP); row.set(ix, h); }
    return h;
  }
  function forget(before) {
    heights.forEach((_row, iz) => { if (iz < before) heights.delete(iz); });
  }

  function frame(t) {
    // Ease toward where the pointer and the scroll ask.
    cam.z = t * 0.0032;
    cam.x += (course(cam.z + 26) - cam.x) * 0.04;
    cam.yaw += (aim.yaw - cam.yaw) * 0.04;
    lift += (aim.lift - lift) * 0.06;
    const scrolled = Math.min(window.scrollY / Math.max(H, 1), 1.4);
    sink += (scrolled - sink) * 0.08;
    cam.y = 9 - sink * 5.5;
    if (still.matches) cam.x = course(cam.z + 26);
    turnC = Math.cos(cam.yaw); turnS = Math.sin(cam.yaw);

    ctx.clearRect(0, 0, W, H);
    const horizon = H * HZ + lift;

    // Stars.
    for (let i = 0; i < stars.length; i++) {
      const st = stars[i];
      const sx = W / 2 + (st.a - cam.yaw) * F * 0.9, sy = horizon - st.e * H * 1.05;
      if (sx < 0 || sx > W || sy < 0) continue;
      const tw = 0.45 + 0.4 * Math.sin(t * 0.0012 + st.p);
      ctx.fillStyle = `rgba(226,238,250,${(tw * 0.8).toFixed(3)})`;
      ctx.fillRect(sx, sy, st.r, st.r);
    }

    // Aurora: curtains far off, hanging from a line that waves.
    ctx.globalCompositeOperation = "lighter";
    for (let c = 0; c < curtains.length; c++) {
      const cu = curtains[c];
      for (let x = -120; x <= 120; x += 1.6) {
        const wz = cam.z + cu.z + Math.sin(x * 0.05 + t * cu.sp * 3 + cu.off) * cu.amp * 2;
        const top = cu.y + Math.sin(x * 0.07 + t * cu.sp * 5 + cu.off) * cu.amp;
        if (!project(cam.x + x, top, wz, pt)) continue;
        if (!project(cam.x + x, top - cu.len, wz, pb)) continue;
        let glow = 0.6 + 0.25 * Math.sin(x * 0.11 + t * cu.sp * 9 + cu.off);
        glow *= smooth(120, 60, Math.abs(x));
        const lw = Math.max(1, 2.6 * F / wz);
        ctx.globalAlpha = glow;
        ctx.drawImage(cu.img, pt.x - lw / 2, pt.y, lw, pb.y - pt.y);
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";

    // Far down the fjord, a light with no source, and its trail on the water.
    const lz = cam.z + far * 0.98;
    if (project(course(lz), 3, lz, pt)) {
      const pulse = 0.9 + 0.08 * Math.sin(t * 0.0007);
      const glow = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, H * 0.32);
      glow.addColorStop(0, `rgba(255,120,80,${(0.4 * pulse).toFixed(3)})`);
      glow.addColorStop(0.3, `rgba(200,90,110,${(0.12 * pulse).toFixed(3)})`);
      glow.addColorStop(1, "rgba(120,90,200,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(pt.x - H * 0.32, pt.y - H * 0.32, H * 0.64, H * 0.64);
      const lx = pt.x;
      for (let gz = far * 0.95; gz > 6; gz *= 0.93) {
        const wz2 = cam.z + gz;
        if (!project(course(wz2) * 0.3 + course(lz) * 0.7, 0, wz2, pb)) continue;
        const spread = 0.7 + 0.3 * noise(gz * 0.3, t * 0.0012);
        const half = (6 + 420 / gz) * spread;
        ctx.fillStyle = `rgba(255,110,80,${(0.22 * spread * (gz / far + 0.15)).toFixed(3)})`;
        ctx.fillRect(lx + (pb.x - lx) * 0.15 - half, pb.y, half * 2, 1);
      }
    }
    const haze = ctx.createLinearGradient(0, horizon - H * 0.16, 0, horizon + H * 0.05);
    haze.addColorStop(0, "rgba(4,6,11,0)");
    haze.addColorStop(0.7, "rgba(4,6,11,0.2)");
    haze.addColorStop(1, "rgba(4,6,11,0)");
    ctx.fillStyle = haze;
    ctx.fillRect(0, horizon - H * 0.16, W, H * 0.21);

    // The terrain, back to front. First the reflection, faint and
    // rippling; then each row of mountains, filled beneath its line down
    // to the water so that nearer rows hide the ones behind.
    const first = Math.floor(cam.z / STEP);
    forget(first);
    const row = [], mirror = [], water = [];
    for (let pass = 0; pass < 2; pass++) {
      for (let r = ROWS; r >= 1; r--) {
        const iz = first + r, z = iz * STEP, d = z - cam.z;
        if (d < 1.2) continue;
        const fog = (1 - d / far) ** 1.8 * smooth(far, far * 0.45, d) * smooth(1.2, 10, d);
        if (fog <= 0.01) continue;
        row.length = 0; mirror.length = 0; water.length = 0;
        // Only the part of the row in view: near rows run far past the
        // window. The margin covers the camera's turn.
        const half = d * (W / (2 * F) + 0.15) + 3 * DX;
        const known = gridRow(iz);
        const ix1 = Math.floor((cam.x + Math.min(X1, half)) / DX);
        for (let ix = Math.floor((cam.x + Math.max(X0, -half)) / DX); ix <= ix1; ix++) {
          const xx = ix * DX, h = gridHeight(known, ix, iz);
          if (pass === 0) {
            const ripple = Math.sin(z * 0.9 + t * 0.0016 + xx * 0.05) * 0.35;
            if (project(xx + ripple, -h * 0.92, z, pt)) mirror.push(pt.x, pt.y);
          } else {
            if (project(xx, h, z, pt)) row.push(pt.x, pt.y);
            if (project(xx, 0, z, pb)) water.push(pb.x, pb.y);
          }
        }
        if (pass === 0) {
          if (mirror.length < 4) continue;
          ctx.strokeStyle = `rgba(142,201,240,${(fog * 0.09).toFixed(3)})`;
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(mirror[0], mirror[1]);
          for (let k = 2; k < mirror.length; k += 2) ctx.lineTo(mirror[k], mirror[k + 1]);
          ctx.stroke();
        } else {
          const wr = Math.round(z / STEP);
          if (wr % 7 === 0) mist(z, d, t);
          if (row.length < 4) continue;
          ctx.beginPath(); ctx.moveTo(row[0], row[1]);
          for (k = 2; k < row.length; k += 2) ctx.lineTo(row[k], row[k + 1]);
          for (k = water.length - 2; k >= 0; k -= 2) ctx.lineTo(water[k], water[k + 1]);
          ctx.closePath();
          const away = (d / far) ** 1.3, solid = smooth(far, far * 0.3, d) ** 1.6 * smooth(1.2, 5, d);
          ctx.fillStyle = `rgba(${Math.round(4 + 5 * away)},${Math.round(6 + 7 * away)},${Math.round(11 + 12 * away)},${solid.toFixed(3)})`;
          ctx.fill();
          ctx.beginPath();
          let pen = false;
          for (k = 0; k < row.length; k += 2) {
            const land = row[k + 1] < water[k + 1] - 0.6;
            if (land && pen) ctx.lineTo(row[k], row[k + 1]);
            else if (land) { ctx.moveTo(row[k], row[k + 1]); pen = true; }
            else pen = false;
          }
          ctx.strokeStyle = `rgba(170,214,244,${(fog * 0.27).toFixed(3)})`;
          ctx.lineWidth = d < 30 ? 1.2 : 1;
          ctx.stroke();
          if (wr % 3 === 0) {
            ctx.beginPath(); ctx.moveTo(water[0], water[1]);
            for (k = 2; k < water.length; k += 2) ctx.lineTo(water[k], water[k + 1]);
            ctx.strokeStyle = `rgba(142,201,240,${(fog * 0.07).toFixed(3)})`;
            ctx.stroke();
          }
        }
      }
    }

    // Relays and the links between them.
    for (i = 0; i < nodes.length; i++) {
      const w = place(nodes[i], t);
      nodes[i].ok = project(w.x, w.y, w.z, nodes[i].p);
    }
    ctx.lineWidth = 1;
    for (i = 0; i < edges.length; i++) {
      const a = nodes[edges[i][0]], b = nodes[edges[i][1]];
      if (!a.ok || !b.ok) continue;
      const f = Math.min(1, 100 / ((a.p.z + b.p.z) / 2));
      ctx.strokeStyle = `rgba(142,201,240,${(0.07 * f).toFixed(3)})`;
      ctx.beginPath(); ctx.moveTo(a.p.x, a.p.y); ctx.lineTo(b.p.x, b.p.y); ctx.stroke();
    }
    for (i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (!n.ok) continue;
      const sz = Math.max(1.4, 2.6 * 60 / n.p.z), al = Math.min(1, 100 / n.p.z) * 0.55;
      ctx.save(); ctx.translate(n.p.x, n.p.y); ctx.rotate(Math.PI / 4);
      ctx.strokeStyle = `rgba(200,228,250,${al.toFixed(3)})`;
      ctx.strokeRect(-sz, -sz, sz * 2, sz * 2);
      ctx.restore();
    }

    // The connection: the path is drawn as it is travelled, with a glow at
    // its head, then fades before the next one.
    if (!still.matches) {
      if (!route || t - route.start > 6200) newRoute(t);
      const age = t - route.start, travel = Math.min(age / 3600, 1), fade = age > 4800 ? 1 - (age - 4800) / 1400 : 1;
      const pts = [];
      for (i = 0; i < 5; i++) { const hn = nodes[route.hops[i]]; if (hn.ok) pts.push({ x: hn.p.x, y: hn.p.y }); }
      if (pts.length === 5) {
        const seg = travel * 4, whole = Math.floor(seg), part = seg - whole;
        ctx.strokeStyle = `rgba(255,90,60,${(0.85 * fade).toFixed(3)})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
        for (i = 1; i <= Math.min(whole, 4); i++) ctx.lineTo(pts[i].x, pts[i].y);
        let hx = pts[0].x, hy = pts[0].y;
        if (whole < 4) {
          hx = pts[whole].x + (pts[whole + 1].x - pts[whole].x) * part;
          hy = pts[whole].y + (pts[whole + 1].y - pts[whole].y) * part;
          ctx.lineTo(hx, hy);
        } else { hx = pts[4].x; hy = pts[4].y; }
        ctx.stroke();
        for (i = 1; i <= 3; i++) {
          if (i > whole) break;
          ctx.save(); ctx.translate(pts[i].x, pts[i].y); ctx.rotate(Math.PI / 4);
          ctx.fillStyle = `rgba(255,90,60,${fade.toFixed(3)})`;
          ctx.fillRect(-3.5, -3.5, 7, 7);
          ctx.restore();
        }
        ctx.strokeStyle = `rgba(255,90,60,${fade.toFixed(3)})`;
        ctx.save(); ctx.translate(pts[0].x, pts[0].y); ctx.rotate(Math.PI / 4);
        ctx.strokeRect(-6, -6, 12, 12); ctx.fillStyle = ctx.strokeStyle; ctx.fillRect(-2, -2, 4, 4);
        ctx.restore();
        if (whole >= 4) ctx.strokeRect(pts[4].x - 5.5, pts[4].y - 5.5, 11, 11);
        const halo = ctx.createRadialGradient(hx, hy, 0, hx, hy, 26);
        halo.addColorStop(0, `rgba(255,170,140,${(0.9 * fade).toFixed(3)})`);
        halo.addColorStop(0.25, `rgba(255,90,60,${(0.35 * fade).toFixed(3)})`);
        halo.addColorStop(1, "rgba(255,90,60,0)");
        ctx.fillStyle = halo;
        ctx.fillRect(hx - 26, hy - 26, 52, 52);
      }
    }

    // The scene steps back as the reader moves into the page.
    canvas.style.opacity = (1 - Math.min(sink, 1) * 0.6).toFixed(3);
  }

  addEventListener("resize", resize);
  addEventListener("pointermove", (e) => {
    aim.yaw = (e.clientX / W - 0.5) * 0.14;
    aim.lift = (e.clientY / H - 0.5) * -26;
  }, { passive: true });

  // Where the browser draws too slowly, as it does without a graphics
  // processor, the scene would take the whole machine. After a second and
  // a half of slow frames it holds still. A long gap is a pause of the
  // page, not a slow frame.
  let pending = 0, drawn = 0, before = 0, slow = 0;
  function loop(now) {
    const gap = now - before;
    before = now;
    if (gap < 250) slow = gap > 26 ? slow + gap : Math.max(0, slow - gap * 2);
    if (slow > 1500) { calm = true; return; }
    pending = requestAnimationFrame(loop);
    // No more than 60 frames a second, on a faster screen too.
    if (now - drawn < 15) return;
    drawn = now;
    clock = now + START;
    frame(clock);
  }
  function run() {
    cancelAnimationFrame(pending);
    if (still.matches) frame(clock);
    else if (!calm) pending = requestAnimationFrame(loop);
  }
  still.addEventListener("change", run);
  resize();
  run();
})();

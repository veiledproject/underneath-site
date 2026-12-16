document.body.classList.remove("no-js");

// Copy buttons: the install command, and the code of the tab in view,
// one line per line, without the note markers. The clipboard API needs a
// secure page; elsewhere, such as a file opened from disk, a selection
// is copied instead.
function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  return new Promise(function (ok, fail) {
    var area = document.createElement("textarea");
    area.value = text; area.setAttribute("readonly", "");
    area.style.position = "fixed"; area.style.opacity = "0";
    document.body.appendChild(area); area.select();
    var done = false;
    try { done = document.execCommand("copy"); } catch (e) {}
    document.body.removeChild(area);
    done ? ok() : fail();
  });
}
function codeInView() {
  var panel = Array.from(document.querySelectorAll(".term .panel")).find(function (p) {
    return getComputedStyle(p).display !== "none";
  });
  var lines = panel.querySelectorAll(".giallo-l");
  return Array.from(lines, function (line) { return line.textContent; }).join("\n") + "\n";
}
document.querySelectorAll(".copy").forEach(function (button) {
  button.hidden = false;
  button.addEventListener("click", function () {
    var install = button.closest(".install");
    var text = install ? install.querySelector(".command").textContent : codeInView();
    copyText(text).then(function () {
      button.classList.add("done");
      var said = document.getElementById("copied");
      said.textContent = "Copied";
      setTimeout(function () { said.textContent = ""; }, 1600);
      setTimeout(function () { button.classList.remove("done"); }, 1600);
    }, function () {});
  });
});

// The bar shows its wordmark only when the large one is out of view.
(function () {
  var nav = document.querySelector("nav"), word = document.querySelector("h1.word");
  if (!nav || !word || !("IntersectionObserver" in window)) { if (nav) nav.classList.remove("at-top"); return; }
  new IntersectionObserver(function (entries) {
    nav.classList.toggle("at-top", entries[0].isIntersecting);
  }).observe(word);
})();

// The six links and the wordmark need room even at tablet widths.
(function () {
  var bar = document.querySelector(".topbar");
  var menu = document.querySelector(".product-menu");
  var summary = menu.querySelector("summary");
  var links = Array.from(menu.querySelectorAll('a[href^="#"]'));
  var narrow;
  function layout(width) {
    var small = width < 560 || (width < 820 && links.length > 3);
    if (small === narrow) return;
    narrow = small;
    menu.open = !narrow;
    summary.hidden = !narrow;
  }
  layout(bar.clientWidth);
  if ("ResizeObserver" in window) {
    new ResizeObserver(function (entries) { layout(entries[0].contentRect.width); }).observe(bar);
  } else {
    addEventListener("resize", function () { layout(bar.clientWidth); });
  }
  menu.addEventListener("click", function (event) {
    if (narrow && event.target.closest("a")) menu.open = false;
  });
  menu.addEventListener("keydown", function (event) {
    if (narrow && event.key === "Escape") {
      menu.open = false;
      summary.focus({ preventScroll: true });
    }
  });

  function currentSection() {
    var start = bar.offsetHeight + 20;
    var current = links.filter(function (link) {
      return document.getElementById(link.hash.slice(1)).getBoundingClientRect().top <= start;
    }).pop();
    links.forEach(function (link) {
      if (link === current) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
  }
  addEventListener("scroll", currentSection, { passive: true });
  addEventListener("resize", currentSection);
  currentSection();
})();

// Sections fade in once, as they reach the view.
if ("IntersectionObserver" in window) {
  var seen = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (entry.isIntersecting) { entry.target.classList.add("in"); seen.unobserve(entry.target); }
    });
  }, { threshold: 0.12 });
  document.querySelectorAll(".reveal").forEach(function (el) { seen.observe(el); });
} else {
  document.querySelectorAll(".reveal").forEach(function (el) { el.classList.add("in"); });
}

// The scene behind the page: a fjord flown through at night, drawn in
// perspective on a canvas. Mountains in contour lines with their
// reflection in the water, aurora curtains above, and a constellation of
// relays where a connection hops through three of them. Everything is
// computed here; nothing is loaded from anywhere.
(function () {
  var canvas = document.getElementById("scene");
  if (!canvas || !canvas.getContext) return;
  var ctx = canvas.getContext("2d");
  var still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;

  var W = 0, H = 0, DPR = 1, F = 1;
  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 1.5);
    W = innerWidth; H = innerHeight;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    canvas.style.width = W + "px"; canvas.style.height = H + "px";
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    F = Math.max(W, 700) * 0.78;
    if (still) frame(18000);
  }

  // Value noise, smooth enough for mountains.
  function hash(x, y) {
    var h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return h - Math.floor(h);
  }
  function noise(x, y) {
    var xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    var u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    var a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, y) {
    var s = 0, amp = 0.5;
    for (var i = 0; i < 4; i++) { s += amp * noise(x, y); x *= 2.03; y *= 2.03; amp *= 0.5; }
    return s;
  }
  function smooth(a, b, x) { var t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); }

  // The fjord winds: its middle moves from side to side as it goes on.
  function course(z) { return Math.sin(z * 0.018) * 12 + Math.sin(z * 0.047) * 4; }
  function height(x, z) {
    var side = smooth(9, 44, Math.abs(x - course(z)));
    var h = side * (3 + 15 * fbm(x * 0.04 + 40, z * 0.04)) + side * 1.6 * fbm(x * 0.2, z * 0.2) - 1.2;
    var isle = smooth(0.56, 0.78, fbm(x * 0.07 + 9, z * 0.07 - 3)) * (1 - side);
    h = Math.max(h, isle * (2.5 + 5 * fbm(x * 0.3, z * 0.3)) - 0.4);
    return h > 0 ? h : 0;
  }

  // Camera, with the pointer and the scroll easing into it.
  var cam = { x: 0, y: 9, z: 0, yaw: 0 }, aim = { yaw: 0, lift: 0 }, lift = 0, sink = 0;
  var HZ = 0.74;
  function project(x, y, z, out) {
    var dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
    var c = Math.cos(cam.yaw), s = Math.sin(cam.yaw);
    var rx = dx * c - dz * s, rz = dx * s + dz * c;
    if (rz < 0.8) return false;
    out.x = W / 2 + rx * F / rz;
    out.y = H * HZ + lift - dy * F / rz;
    out.z = rz;
    return true;
  }

  // Stars on a far sphere: only the camera's turn moves them.
  var stars = [];
  for (var i = 0; i < 260; i++) {
    stars.push({ a: hash(i, 1) * 2.4 - 1.2, e: Math.pow(hash(i, 2), 1.6) * 0.62 + 0.03, r: hash(i, 3) * 1.1 + 0.3, p: hash(i, 4) * 6.3 });
  }

  // Relays: a cluster that floats ahead of the camera and turns slowly.
  var nodes = [], edges = [];
  for (i = 0; i < 46; i++) {
    nodes.push({ x: (hash(i, 7) - 0.5) * 78, y: (hash(i, 8) - 0.5) * 16, z: (hash(i, 9) - 0.5) * 56, p: { x: 0, y: 0, z: 0 }, ok: false });
  }
  for (i = 0; i < nodes.length; i++) {
    var near = nodes.map(function (n, j) {
      var dx = n.x - nodes[i].x, dy = n.y - nodes[i].y, dz = n.z - nodes[i].z;
      return { j: j, d: dx * dx + dy * dy + dz * dz };
    }).sort(function (a, b) { return a.d - b.d; });
    edges.push([i, near[1].j], [i, near[2].j]);
  }
  function place(n, t) {
    var a = t * 0.00004, c = Math.cos(a), s = Math.sin(a);
    return { x: cam.x + n.x * c - n.z * s, y: 24 + n.y + Math.sin(t * 0.0005 + n.x) * 0.6, z: cam.z + 96 + n.x * s + n.z * c };
  }

  // A connection, all inside the cloud: a program, a guard, a middle, an
  // exit and a server, each drawn from the next band across it, in either
  // direction. A new one every few seconds, never the same twice running.
  var route = null;
  function pick(from, to, taken) {
    var pool = [];
    for (var j = 0; j < nodes.length; j++) {
      if (nodes[j].x >= from && nodes[j].x < to && taken.indexOf(j) < 0) pool.push(j);
    }
    if (!pool.length) for (j = 0; j < nodes.length; j++) if (taken.indexOf(j) < 0) pool.push(j);
    return pool[Math.floor(Math.random() * pool.length)];
  }
  function newRoute(t) {
    var hops = [], flip = Math.random() < 0.5;
    for (var b = 0; b < 5; b++) {
      var band = flip ? 4 - b : b;
      hops.push(pick(-39 + band * 15.6, -39 + (band + 1) * 15.6, hops.concat(route ? [route.hops[0], route.hops[4]] : [])));
    }
    route = { start: t, hops: hops };
  }

  var pt = { x: 0, y: 0, z: 0 }, pb = { x: 0, y: 0, z: 0 }, pm = { x: 0, y: 0, z: 0 };

  // Gradients are painted once into small images, which each frame then
  // stretches into place. A new gradient for every cloud and every strand
  // of aurora, every frame, is more than some browsers can paint in time.
  function sprite(w, h, paint) {
    var c = document.createElement("canvas");
    c.width = w; c.height = h;
    paint(c.getContext("2d"));
    return c;
  }
  var cloudSprite = sprite(64, 64, function (g) {
    var r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, "rgba(4,6,11,1)");
    r.addColorStop(1, "rgba(4,6,11,0)");
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  });
  function strand(col) {
    return sprite(1, 64, function (g) {
      var l = g.createLinearGradient(0, 0, 0, 64);
      l.addColorStop(0, "rgba(" + col + ",0)");
      l.addColorStop(0.75, "rgba(" + col + ",0.11)");
      l.addColorStop(1, "rgba(" + col + ",0)");
      g.fillStyle = l; g.fillRect(0, 0, 1, 64);
    });
  }

  // A bank of mist at one depth: soft clouds that drift across the fjord
  // and thicken and thin with the noise.
  function mist(z, d, t) {
    var depth = Math.min(1, d / 40) * (1 - d / far);
    if (depth <= 0.02) return;
    var drift = t * 0.0016, first = Math.floor((-70 - drift) / 22);
    for (var m = first; m <= first + 7; m++) {
      var mx = course(z) + m * 22 + drift + Math.sin(t * 0.00009 + z) * 8;
      var dense = noise(m * 1.7 + z * 0.1, t * 0.0002);
      if (dense < 0.35) continue;
      if (!project(mx, 2.2 + dense * 2, z, pm)) continue;
      var rad = (26 + dense * 22) * F / d;
      ctx.globalAlpha = (dense - 0.35) * 0.3 * depth;
      ctx.drawImage(cloudSprite, pm.x - rad * 2.6, pm.y - rad * 0.55, rad * 5.2, rad * 1.1);
    }
    ctx.globalAlpha = 1;
  }
  var curtains = [
    { z: 150, y: 46, len: 26, img: strand("80,120,255"), amp: 7, sp: 0.00018, off: 0 },
    { z: 175, y: 52, len: 30, img: strand("150,110,255"), amp: 9, sp: 0.00013, off: 2.1 },
    { z: 130, y: 40, len: 16, img: strand("255,96,64"), amp: 5, sp: 0.00022, off: 4.2 }
  ];
  var ROWS = 84, STEP = 2.2, X0 = -78, X1 = 78, DX = 1.7;
  var far = ROWS * STEP;

  // The terrain is a fixed grid in the world, so each height is computed
  // once, when its row comes into view, and dropped once the camera has
  // passed it. Recomputing the noise for every point of every frame costs
  // far more than a frame has, in some browsers.
  var heights = new Map();
  function gridHeight(ix, iz) {
    var row = heights.get(iz);
    if (!row) { row = new Map(); heights.set(iz, row); }
    var h = row.get(ix);
    if (h === undefined) { h = height(ix * DX, iz * STEP); row.set(ix, h); }
    return h;
  }
  function forget(before) {
    heights.forEach(function (row, iz) { if (iz < before) heights.delete(iz); });
  }

  function frame(t) {
    // Ease toward where the pointer and the scroll ask.
    cam.z = t * 0.0032;
    cam.x += (course(cam.z + 26) - cam.x) * 0.04;
    cam.yaw += (aim.yaw - cam.yaw) * 0.04;
    lift += (aim.lift - lift) * 0.06;
    var scrolled = Math.min(window.scrollY / Math.max(H, 1), 1.4);
    sink += (scrolled - sink) * 0.08;
    cam.y = 9 - sink * 5.5;
    if (still) { cam.x = course(cam.z + 26); }

    ctx.clearRect(0, 0, W, H);
    var horizon = H * HZ + lift;

    // Stars.
    for (var i = 0; i < stars.length; i++) {
      var st = stars[i];
      var sx = W / 2 + (st.a - cam.yaw) * F * 0.9, sy = horizon - st.e * H * 1.05;
      if (sx < 0 || sx > W || sy < 0) continue;
      var tw = 0.45 + 0.4 * Math.sin(t * 0.0012 + st.p);
      ctx.fillStyle = "rgba(226,238,250," + (tw * 0.8).toFixed(3) + ")";
      ctx.fillRect(sx, sy, st.r, st.r);
    }

    // Aurora: curtains far off, hanging from a line that waves.
    ctx.globalCompositeOperation = "lighter";
    for (var c = 0; c < curtains.length; c++) {
      var cu = curtains[c];
      for (var x = -120; x <= 120; x += 1.6) {
        var wz = cam.z + cu.z + Math.sin(x * 0.05 + t * cu.sp * 3 + cu.off) * cu.amp * 2;
        var top = cu.y + Math.sin(x * 0.07 + t * cu.sp * 5 + cu.off) * cu.amp;
        if (!project(cam.x + x, top, wz, pt)) continue;
        if (!project(cam.x + x, top - cu.len, wz, pb)) continue;
        var glow = 0.6 + 0.25 * Math.sin(x * 0.11 + t * cu.sp * 9 + cu.off);
        glow *= smooth(120, 60, Math.abs(x));
        var lw = Math.max(1, 2.6 * F / wz);
        ctx.globalAlpha = glow;
        ctx.drawImage(cu.img, pt.x - lw / 2, pt.y, lw, pb.y - pt.y);
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";

    // Far down the fjord, a light with no source, and its trail on the water.
    var lz = cam.z + far * 0.98;
    if (project(course(lz), 3, lz, pt)) {
      var pulse = 0.9 + 0.08 * Math.sin(t * 0.0007);
      var glow = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, H * 0.32);
      glow.addColorStop(0, "rgba(255,120,80," + (0.4 * pulse).toFixed(3) + ")");
      glow.addColorStop(0.3, "rgba(200,90,110," + (0.12 * pulse).toFixed(3) + ")");
      glow.addColorStop(1, "rgba(120,90,200,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(pt.x - H * 0.32, pt.y - H * 0.32, H * 0.64, H * 0.64);
      var lx = pt.x;
      for (var gz = far * 0.95; gz > 6; gz *= 0.93) {
        var wz2 = cam.z + gz;
        if (!project(course(wz2) * 0.3 + course(lz) * 0.7, 0, wz2, pb)) continue;
        var spread = 0.7 + 0.3 * noise(gz * 0.3, t * 0.0012);
        var half = (6 + 420 / gz) * spread;
        ctx.fillStyle = "rgba(255,110,80," + (0.22 * spread * (gz / far + 0.15)).toFixed(3) + ")";
        ctx.fillRect(lx + (pb.x - lx) * 0.15 - half, pb.y, half * 2, 1);
      }
    }
    var haze = ctx.createLinearGradient(0, horizon - H * 0.16, 0, horizon + H * 0.05);
    haze.addColorStop(0, "rgba(4,6,11,0)");
    haze.addColorStop(0.7, "rgba(4,6,11,0.2)");
    haze.addColorStop(1, "rgba(4,6,11,0)");
    ctx.fillStyle = haze;
    ctx.fillRect(0, horizon - H * 0.16, W, H * 0.21);

    // The terrain, back to front. First the reflection, faint and
    // rippling; then each row of mountains, filled beneath its line down
    // to the water so that nearer rows hide the ones behind.
    var first = Math.floor(cam.z / STEP);
    forget(first);
    var row = [], mirror = [], water = [];
    for (var pass = 0; pass < 2; pass++) {
      for (var r = ROWS; r >= 1; r--) {
        var iz = first + r, z = iz * STEP, d = z - cam.z;
        if (d < 1.2) continue;
        var fog = Math.pow(1 - d / far, 1.8) * smooth(far, far * 0.45, d) * smooth(1.2, 10, d);
        if (fog <= 0.01) continue;
        row.length = 0; mirror.length = 0; water.length = 0;
        var ix1 = Math.floor((cam.x + X1) / DX);
        for (var ix = Math.floor((cam.x + X0) / DX); ix <= ix1; ix++) {
          var xx = ix * DX, h = gridHeight(ix, iz);
          if (pass === 0) {
            var ripple = Math.sin(z * 0.9 + t * 0.0016 + xx * 0.05) * 0.35;
            if (project(xx + ripple, -h * 0.92, z, pt)) mirror.push(pt.x, pt.y);
          } else {
            if (project(xx, h, z, pt)) row.push(pt.x, pt.y);
            if (project(xx, 0, z, pb)) water.push(pb.x, pb.y);
          }
        }
        if (pass === 0) {
          if (mirror.length < 4) continue;
          ctx.strokeStyle = "rgba(142,201,240," + (fog * 0.09).toFixed(3) + ")";
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(mirror[0], mirror[1]);
          for (var k = 2; k < mirror.length; k += 2) ctx.lineTo(mirror[k], mirror[k + 1]);
          ctx.stroke();
        } else {
          var wr = Math.round(z / STEP);
          if (wr % 7 === 0) mist(z, d, t);
          if (row.length < 4) continue;
          ctx.beginPath(); ctx.moveTo(row[0], row[1]);
          for (k = 2; k < row.length; k += 2) ctx.lineTo(row[k], row[k + 1]);
          for (k = water.length - 2; k >= 0; k -= 2) ctx.lineTo(water[k], water[k + 1]);
          ctx.closePath();
          var away = Math.pow(d / far, 1.3), solid = Math.pow(smooth(far, far * 0.3, d), 1.6) * smooth(1.2, 5, d);
          ctx.fillStyle = "rgba(" + Math.round(4 + 5 * away) + "," + Math.round(6 + 7 * away) + "," + Math.round(11 + 12 * away) + "," + solid.toFixed(3) + ")";
          ctx.fill();
          ctx.beginPath();
          var pen = false;
          for (k = 0; k < row.length; k += 2) {
            var land = row[k + 1] < water[k + 1] - 0.6;
            if (land && pen) ctx.lineTo(row[k], row[k + 1]);
            else if (land) { ctx.moveTo(row[k], row[k + 1]); pen = true; }
            else pen = false;
          }
          ctx.strokeStyle = "rgba(170,214,244," + (fog * 0.27).toFixed(3) + ")";
          ctx.lineWidth = d < 30 ? 1.2 : 1;
          ctx.stroke();
          if (wr % 3 === 0) {
            ctx.beginPath(); ctx.moveTo(water[0], water[1]);
            for (k = 2; k < water.length; k += 2) ctx.lineTo(water[k], water[k + 1]);
            ctx.strokeStyle = "rgba(142,201,240," + (fog * 0.07).toFixed(3) + ")";
            ctx.stroke();
          }
        }
      }
    }

    // Relays and the links between them.
    for (i = 0; i < nodes.length; i++) {
      var w = place(nodes[i], t);
      nodes[i].ok = project(w.x, w.y, w.z, nodes[i].p);
    }
    ctx.lineWidth = 1;
    for (i = 0; i < edges.length; i++) {
      var a = nodes[edges[i][0]], b = nodes[edges[i][1]];
      if (!a.ok || !b.ok) continue;
      var f = Math.min(1, 100 / ((a.p.z + b.p.z) / 2));
      ctx.strokeStyle = "rgba(142,201,240," + (0.07 * f).toFixed(3) + ")";
      ctx.beginPath(); ctx.moveTo(a.p.x, a.p.y); ctx.lineTo(b.p.x, b.p.y); ctx.stroke();
    }
    for (i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (!n.ok) continue;
      var sz = Math.max(1.4, 2.6 * 60 / n.p.z), al = Math.min(1, 100 / n.p.z) * 0.55;
      ctx.save(); ctx.translate(n.p.x, n.p.y); ctx.rotate(Math.PI / 4);
      ctx.strokeStyle = "rgba(200,228,250," + al.toFixed(3) + ")";
      ctx.strokeRect(-sz, -sz, sz * 2, sz * 2);
      ctx.restore();
    }

    // The connection: the path is drawn as it is travelled, with a glow at
    // its head, then fades before the next one.
    if (!still) {
      if (!route || t - route.start > 6200) newRoute(t);
      var age = t - route.start, travel = Math.min(age / 3600, 1), fade = age > 4800 ? 1 - (age - 4800) / 1400 : 1;
      var pts = [];
      for (i = 0; i < 5; i++) { var hn = nodes[route.hops[i]]; if (hn.ok) pts.push({ x: hn.p.x, y: hn.p.y }); }
      if (pts.length === 5) {
        var seg = travel * 4, whole = Math.floor(seg), part = seg - whole;
        ctx.strokeStyle = "rgba(255,90,60," + (0.85 * fade).toFixed(3) + ")";
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
        for (i = 1; i <= Math.min(whole, 4); i++) ctx.lineTo(pts[i].x, pts[i].y);
        var hx = pts[0].x, hy = pts[0].y;
        if (whole < 4) {
          hx = pts[whole].x + (pts[whole + 1].x - pts[whole].x) * part;
          hy = pts[whole].y + (pts[whole + 1].y - pts[whole].y) * part;
          ctx.lineTo(hx, hy);
        } else { hx = pts[4].x; hy = pts[4].y; }
        ctx.stroke();
        for (i = 1; i <= 3; i++) {
          if (i > whole) break;
          ctx.save(); ctx.translate(pts[i].x, pts[i].y); ctx.rotate(Math.PI / 4);
          ctx.fillStyle = "rgba(255,90,60," + fade.toFixed(3) + ")";
          ctx.fillRect(-3.5, -3.5, 7, 7);
          ctx.restore();
        }
        ctx.strokeStyle = "rgba(255,90,60," + fade.toFixed(3) + ")";
        ctx.save(); ctx.translate(pts[0].x, pts[0].y); ctx.rotate(Math.PI / 4);
        ctx.strokeRect(-6, -6, 12, 12); ctx.fillStyle = ctx.strokeStyle; ctx.fillRect(-2, -2, 4, 4);
        ctx.restore();
        if (whole >= 4) ctx.strokeRect(pts[4].x - 5.5, pts[4].y - 5.5, 11, 11);
        var halo = ctx.createRadialGradient(hx, hy, 0, hx, hy, 26);
        halo.addColorStop(0, "rgba(255,170,140," + (0.9 * fade).toFixed(3) + ")");
        halo.addColorStop(0.25, "rgba(255,90,60," + (0.35 * fade).toFixed(3) + ")");
        halo.addColorStop(1, "rgba(255,90,60,0)");
        ctx.fillStyle = halo;
        ctx.fillRect(hx - 26, hy - 26, 52, 52);
      }
    }

    // The scene steps back as the reader moves into the page.
    canvas.style.opacity = (1 - Math.min(sink, 1) * 0.6).toFixed(3);
  }

  addEventListener("resize", resize);
  addEventListener("pointermove", function (e) {
    aim.yaw = (e.clientX / W - 0.5) * 0.14;
    aim.lift = (e.clientY / H - 0.5) * -26;
  }, { passive: true });

  resize();
  if (!still) {
    var loop = function (t) { frame(t + 18000); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }
})();

// The circuit: a slow spotlight moves from the program to the server and
// shows what each one can see: the segments beside it light up, the rest
// stay dim, and the caption says it in words. Pointing at a node, or
// focusing it, holds the spotlight there.
(function () {
  var stage = document.querySelector(".circuit-stage");
  if (!stage) return;
  var caption = document.querySelector(".circuit-caption");
  var still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var views = [
    { segs: [0, 1, 2, 3], nodes: [0, 1, 2, 3, 4], text: "Your program wraps each message in three layers, one for each relay." },
    { segs: [0, 1], nodes: [0, 1, 2], text: "The guard removes its layer. It sees your address and the next relay, not where the data goes." },
    { segs: [1, 2], nodes: [1, 2, 3], text: "The middle removes its layer. It sees only the two relays beside it." },
    { segs: [2, 3], nodes: [2, 3, 4], text: "The exit removes the last layer and sends the data on. It sees where it goes, never who sent it." },
    { segs: [3], nodes: [3, 4], text: "The server sees a connection from the exit. Nothing points back to you." }
  ];
  var segs = stage.querySelectorAll(".seg"), nodes = stage.querySelectorAll(".node");
  var current = -1, held = false, timer = null;

  // Rotate the strands on narrow screens and keep the labels upright.
  const svg = stage.querySelector("svg");
  const tracks = svg.querySelector(".seg").parentNode;
  function orient(width) {
    const narrow = width < 560;
    svg.classList.toggle("vertical", narrow);
    svg.setAttribute("viewBox", narrow ? "0 0 280 380" : "0 0 1000 112");
    tracks.setAttribute("transform", narrow ? "matrix(0 .36 -1 0 88 10)" : "matrix(1 0 0 1 0 0)");
    nodes.forEach((node, i) => {
      const x = 110 + 195 * i;
      node.setAttribute("transform", narrow ? "translate(42 " + (10 + x * .36) + ")" : "translate(" + x + " 46)");
      const label = node.querySelector("text");
      label.setAttribute("x", narrow ? "40" : "0");
      label.setAttribute("y", narrow ? "5" : "44");
      label.setAttribute("text-anchor", narrow ? "start" : "middle");
      node.querySelector(".tick").setAttribute("d", narrow ? "M40 14h20" : "M-8 54H8");
      const target = node.querySelector("rect");
      const box = narrow ? [-28, -29, 240, 58] : [-80, -30, 160, 80];
      ["x", "y", "width", "height"].forEach((attr, j) => target.setAttribute(attr, box[j]));
    });
  }
  orient(stage.clientWidth);
  if ("ResizeObserver" in window) new ResizeObserver(([entry]) => orient(entry.contentRect.width)).observe(stage);

  function show(n) {
    if (n === current) return;
    current = n;
    var v = views[n];
    segs.forEach(function (el, i) { el.classList.toggle("lit", v.segs.indexOf(i) >= 0); });
    nodes.forEach(function (el, i) {
      el.classList.toggle("lit", v.nodes.indexOf(i) >= 0);
      el.classList.toggle("on", i === n);
      el.setAttribute("aria-pressed", String(i === n));
    });
    caption.classList.add("out");
    setTimeout(function () { caption.textContent = v.text; caption.classList.remove("out"); }, 600);
  }
  function step() {
    if (!held) show((current + 1) % views.length);
    timer = setTimeout(step, 5200);
  }

  nodes.forEach(function (el, i) {
    // A node picked by the reader is announced; the slow rotation is not.
    function hold() { held = true; caption.setAttribute("aria-live", "polite"); show(i); }
    function release() { held = false; caption.setAttribute("aria-live", "off"); }
    el.addEventListener("pointerenter", hold);
    el.addEventListener("pointerleave", release);
    el.addEventListener("focus", hold);
    el.addEventListener("blur", release);
    el.addEventListener("click", hold);
    el.addEventListener("keydown", function (event) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        // Repeat the caption even if focus has already selected this relay.
        current = -1;
        hold();
      }
    });
  });

  show(0);
  if (!still) timer = setTimeout(step, 5200);
})();

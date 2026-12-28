document.body.classList.remove("no-js");

// Copy buttons: the install command, and the code of the tab in view
// in the button's panel, one line per line, without the note markers. The clipboard API needs a
// secure page; elsewhere, such as a file opened from disk, a selection
// is copied instead.
function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  return new Promise((ok, fail) => {
    const area = document.createElement("textarea");
    area.value = text; area.setAttribute("readonly", "");
    area.style.position = "fixed"; area.style.opacity = "0";
    document.body.appendChild(area); area.select();
    let done = false;
    try { done = document.execCommand("copy"); } catch (_e) {}
    document.body.removeChild(area);
    done ? ok() : fail();
  });
}
function codeInView(term) {
  const panel = Array.from(term.querySelectorAll(".panel")).find((p) => getComputedStyle(p).display !== "none");
  const lines = panel.querySelectorAll(".giallo-l");
  return `${Array.from(lines, (line) => line.textContent).join("\n")}\n`;
}
document.querySelectorAll(".copy").forEach((button) => {
  button.hidden = false;
  button.addEventListener("click", () => {
    const install = button.closest(".install");
    const text = install ? install.querySelector(".command").textContent : codeInView(button.closest(".term"));
    copyText(text).then(() => {
      button.classList.add("done");
      const said = document.getElementById("copied");
      said.textContent = "Copied";
      setTimeout(() => { said.textContent = ""; }, 1600);
      setTimeout(() => { button.classList.remove("done"); }, 1600);
    }, () => {});
  });
});

// The bar shows its wordmark only when the large one is out of view.
(() => {
  const nav = document.querySelector(".topbar"), word = document.querySelector("h1.word");
  if (!nav || !word || !("IntersectionObserver" in window)) { if (nav) nav.classList.remove("at-top"); return; }
  new IntersectionObserver((entries) => {
    nav.classList.toggle("at-top", entries[0].isIntersecting);
  }).observe(word);
})();

// The links, the languages and the wordmark need the width of a desktop.
(() => {
  const bar = document.querySelector(".topbar");
  if (!bar) return;
  const menu = document.querySelector(".product-menu");
  const summary = menu.querySelector("summary");
  const links = Array.from(menu.querySelectorAll('a[href^="#"]'));
  const languages = Array.from(bar.querySelectorAll(".languages a:not([aria-current])"));
  let narrow;
  function layout(width) {
    const small = width < 1100;
    if (small === narrow) return;
    narrow = small;
    menu.open = !narrow;
    summary.hidden = !narrow;
  }
  layout(bar.clientWidth);
  if ("ResizeObserver" in window) {
    new ResizeObserver((entries) => { layout(entries[0].contentRect.width); }).observe(bar);
  } else {
    addEventListener("resize", () => { layout(bar.clientWidth); });
  }
  menu.addEventListener("click", (event) => {
    if (narrow && event.target.closest("a")) menu.open = false;
  });
  menu.addEventListener("keydown", (event) => {
    if (narrow && event.key === "Escape") {
      menu.open = false;
      summary.focus({ preventScroll: true });
    }
  });

  function currentSection() {
    const start = bar.offsetHeight + 20;
    const current = links.filter((link) => document.getElementById(link.hash.slice(1)).getBoundingClientRect().top <= start).pop();
    links.forEach((link) => {
      if (link === current) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
    // Another language's page opens at the section in view here.
    languages.forEach((link) => { link.hash = current ? current.hash : ""; });
  }
  addEventListener("scroll", currentSection, { passive: true });
  addEventListener("resize", currentSection);
  currentSection();
})();

// Sections fade in once, as they reach the view.
if ("IntersectionObserver" in window) {
  const seen = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) { entry.target.classList.add("in"); seen.unobserve(entry.target); }
    });
  }, { threshold: 0.12 });
  document.querySelectorAll(".reveal").forEach((el) => { seen.observe(el); });
} else {
  document.querySelectorAll(".reveal").forEach((el) => { el.classList.add("in"); });
}

// The circuit: a slow spotlight moves from the program to the server and
// shows what each one can see: the segments beside it light up, the rest
// stay dim, and the caption says it in words. Pointing at a node, or
// focusing it, holds the spotlight there.
(() => {
  const stage = document.querySelector(".circuit-stage");
  if (!stage) return;
  const caption = document.querySelector(".circuit-caption");
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const views = [
    { segs: [0, 1, 2, 3], nodes: [0, 1, 2, 3, 4], text: "Your program wraps each message in three layers, one for each relay." },
    { segs: [0, 1], nodes: [0, 1, 2], text: "The guard removes its layer. It sees your address and the next relay, not where the data goes." },
    { segs: [1, 2], nodes: [1, 2, 3], text: "The middle removes its layer. It sees only the two relays beside it." },
    { segs: [2, 3], nodes: [2, 3, 4], text: "The exit removes the last layer and sends the data on. It sees where it goes, never who sent it." },
    { segs: [3], nodes: [3, 4], text: "The server sees a connection from the exit. Nothing points back to you." }
  ];
  const segs = stage.querySelectorAll(".seg"), nodes = stage.querySelectorAll(".node");
  let current = -1, held = false;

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
      node.setAttribute("transform", narrow ? `translate(42 ${10 + x * .36})` : `translate(${x} 46)`);
      const label = node.querySelector("text");
      label.setAttribute("x", narrow ? "40" : "0");
      label.setAttribute("y", narrow ? "5" : "44");
      label.setAttribute("text-anchor", narrow ? "start" : "middle");
      node.querySelector(".tick").setAttribute("d", narrow ? "M40 14h20" : "M-8 54H8");
      const target = node.querySelector("rect");
      const box = narrow ? [-28, -29, 240, 58] : [-80, -30, 160, 80];
      ["x", "y", "width", "height"].forEach((attr, j) => { target.setAttribute(attr, box[j]); });
    });
  }
  orient(stage.clientWidth);
  if ("ResizeObserver" in window) new ResizeObserver(([entry]) => orient(entry.contentRect.width)).observe(stage);

  function show(n) {
    if (n === current) return;
    current = n;
    const v = views[n];
    segs.forEach((el, i) => { el.classList.toggle("lit", v.segs.indexOf(i) >= 0); });
    nodes.forEach((el, i) => {
      el.classList.toggle("lit", v.nodes.indexOf(i) >= 0);
      el.classList.toggle("on", i === n);
      el.setAttribute("aria-pressed", String(i === n));
    });
    caption.classList.add("out");
    setTimeout(() => { caption.textContent = v.text; caption.classList.remove("out"); }, 600);
  }
  function step() {
    if (!held && !still.matches) show((current + 1) % views.length);
    setTimeout(step, 5200);
  }

  nodes.forEach((el, i) => {
    // A node picked by the reader is announced; the slow rotation is not.
    function hold() { held = true; caption.setAttribute("aria-live", "polite"); show(i); }
    function release() { held = false; caption.setAttribute("aria-live", "off"); }
    el.addEventListener("pointerenter", hold);
    el.addEventListener("pointerleave", release);
    el.addEventListener("focus", hold);
    el.addEventListener("blur", release);
    el.addEventListener("click", hold);
    el.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        // Repeat the caption even if focus has already selected this relay.
        current = -1;
        hold();
      }
    });
  });

  show(0);
  setTimeout(step, 5200);
})();

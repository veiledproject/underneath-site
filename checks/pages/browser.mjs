#!/usr/bin/env node
// Tries pages in a headless Chrome, as readers with different screens and
// settings meet them. Needs Node.js 22 or later and Chrome or Chromium.
//
//   node checks/pages/browser.mjs [option]... SITE [PAGE]...
//
//   --rules FILE    what differs for this site, below, instead of the file
//                   checks/pages/rules.json, which need not be there
//   --shots FOLDER  keeps a picture of every screen of every page at every size.
//                   Look at them: the measures miss what an eye sees at once
//   --webkit        tries the pages in Safari's engine as well, on a Mac: errors,
//                   hosts, width and blank, by webkit.swift beside this file
//   --complete      what the rules name under later has to be there: for a site that is
//                   about to be published
//   --before FILE   a script that runs in every page before its own, such as one that
//                   opens a session. With env:NAME it is the text of that variable, so
//                   that a secret is in no file and on no command line
//
// SITE is the folder of a built site, which it serves itself, or the address of a
// server on this machine. PAGE is a path such as /guide/; without one it tries
// every page of the folder, or / of an address.
//
// For every page it checks, at each size, that
//
//   errors    no script fails, nothing it loads is missing or blocked. This and the next
//             hold in each of the ways below too, such as without scripts, and on the
//             way down the page
//   hosts     it asks for nothing from another host. Chrome would not reach it
//   width     nothing is wider than the screen
//   moves     nothing moves by itself while it loads
//   blank     there is something to see
//   weight    it loads no more than the rules allow, at the first size
//
// and once, on a middle screen, that
//
//   scripts   its text is there without scripts, and can be seen. What a button or
//             another control says is not counted: it may need its script
//   motion    nothing keeps moving for a reader who asked for less motion: no
//             animation without end, no film, no canvas that is drawn again
//   colours   it is not blank in forced colours, nor in the dark or light scheme
//   contrast  its text stands out from what is behind it, by 4.5 to 1, or by 3 where
//             it is large, in the dark and the light scheme; so do what a field holds
//             and its placeholder; and one side at least of a field, a box to tick or
//             a switch, or of what is close around it, by 3. It is measured in
//             pictures, a few letters at a time, so what is behind may be anything.
//             Not measured: text in a
//             picture, of ::before and ::after and in a list of options, an icon, a
//             control that is drawn in place of a hidden one, and what is disabled,
//             unless the rules ask for that. Nor is decoration, which is aria-hidden
//   focus     the Tab key reaches its first links and buttons, and each shows that it
//             has the focus, by 3 to 1 against how it looks without, in both schemes
//   fonts     each character of a text that asks for a font of the site's own first is in
//             one that the site brings, that or another. One that is in none is drawn in
//             whatever font the machine has
//
// The rules are JSON, every key optional:
//
//   { "sizes": [[1440, 813], [768, 1024], [390, 844], [320, 568]],
//     "webgl": true,
//     "ready": "main .loaded",
//     "weight": { "bytes": 500000, "requests": 30 },
//     "contrast": { "large": 4.5, "disabled": 4.5 },
//     "leave": ["/api/"],
//     "allow": [{ "page": "/map/", "check": "width", "why": "a map scrolls" }] }
//
// `webgl` draws 3D in software, which makes every page slower. Without it a page that
// asks for WebGL has an error, since it is not tried as readers see it.
//
// `ready` is a selector, for pages that a server or a socket fills: each try waits up to
// 10 s until it shows, but for those without scripts and in WebKit.
//
// `contrast` asks for more than the above, of `text` and of `large` text, and measures
// `disabled` text too.
//
// `leave` names paths whose pages another tool wrote. The first page of each is tried,
// at the first size, for errors, hosts and blank. An exception holds for a page and
// everything below it, or as "=/" for that page alone, needs its reason, and is itself an error once nothing needs it.
// One for hosts or errors may name a "host" as well, and then excuses only what is asked of
// that one by https. Chrome still does not reach it, so the page is seen without.
// The keys `site` and `later`, and other checks, are for files.py.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { cpus } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { launch, open, PIXELS, REST, serve, soft } from "./chrome.mjs";

const CHECKS = ["errors", "hosts", "width", "moves", "blank", "weight", "scripts", "motion", "colours", "contrast", "focus", "fonts"];
const OTHERS = ["loads", "policy", "metadata", "form"];
const SIZES = [
  [1440, 813],
  [768, 1024],
  [390, 844],
  [320, 568],
];

class Wrong extends Error {}

function read(text) {
  const rules = JSON.parse(text);
  const wrong = (what) => {
    throw new Wrong(`the rules: ${what}`);
  };
  for (const key of Object.keys(rules)) {
    if (!["sizes", "weight", "webgl", "leave", "allow", "site", "later", "contrast", "ready"].includes(key)) wrong(`no key ${key}`);
  }
  const { sizes = SIZES, weight = {}, leave = [], allow = [], later = [], webgl = false, contrast = {}, ready = "" } = rules;
  if (typeof webgl !== "boolean") wrong("webgl is true or false");
  if (typeof ready !== "string" || ("ready" in rules && !ready.trim())) wrong("ready is a selector");
  for (const [key, most] of Object.entries(weight)) {
    if (!["bytes", "requests"].includes(key) || !Number.isInteger(most) || most < 1) wrong("weight has bytes and requests");
  }
  const least = { text: 4.5, large: 3, disabled: 1 };
  for (const [key, needs] of Object.entries(contrast)) {
    if (!(key in least) || !(needs >= least[key] && needs <= 21)) wrong("contrast has text from 4.5, large from 3 and disabled, up to 21");
  }
  if (!sizes.length || !sizes.every((one) => one.length === 2 && one.every((n) => Number.isInteger(n) && n > 0))) {
    wrong("a size is [width, height]");
  }
  if (!leave.every((one) => typeof one === "string" && one.startsWith("/"))) wrong("leave has paths that begin with /");
  for (const one of allow) {
    const { host, ...rest } = one;
    if (Object.keys(rest).sort().join() !== "check,page,why") wrong("an exception has page, check and why");
    if (host !== undefined && !(["loads", "hosts", "errors"].includes(one.check) && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host))) {
      wrong("an exception for loads, hosts or errors may name a host");
    }
    if (![...CHECKS, ...OTHERS].includes(one.check)) wrong(`no check ${one.check}`);
    if (!/^=?\//.test(one.page) || !one.why.trim()) wrong("an exception needs a path and a reason");
  }
  return { sizes, weight, webgl, ready, contrast: { ...least, disabled: 0, ...contrast }, leave, later, allow: allow.filter((one) => CHECKS.includes(one.check)) };
}

function pagesOf(folder) {
  return readdirSync(folder, { recursive: true })
    .map((one) => "/" + one.split(path.sep).join("/"))
    .filter((one) => one.endsWith(".html"))
    .map((one) => one.replace(/\/index\.html$/, "/"))
    .sort();
}

// Runs in the page.
const WIDE = `(() => {
  const room = document.documentElement.clientWidth, over = document.documentElement.scrollWidth - room;
  if (over <= 0) return "";
  const cut = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement)
    if (getComputedStyle(p).overflowX !== "visible") return true; return false; };
  const name = (e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : e.classList[0] ? "." + e.classList[0] : "");
  const wide = [...document.body.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > room + 0.5 && !cut(e));
  return over + " px too wide: " + ([...new Set(wide.map(name))].slice(-3).join(", ") || "its body");
})()`;
// Chrome counts a new size of the screen as an input, so `hadRecentInput` is true of
// what moves in the half second after it. Nobody touches the page here: all counts.
const SHIFT = `window.__moved = []; new PerformanceObserver((list) => { for (const one of list.getEntries()) __moved.push([one.value, (one.sources ?? []).map((s) => s.node?.nodeName?.toLowerCase()).filter(Boolean).slice(0, 3).join(", ")]);
}).observe({ type: "layout-shift", buffered: true });`;
const FLAT = `{ const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...more) {
  if (/webgl/.test(kind) && !window.__told) { window.__told = true; console.error("it asks for WebGL, which is off: set webgl in the rules"); }
  return get.call(this, kind, ...more); }; }`;
const RUNS = `document.getAnimations().filter((a) => a.playState === "running" && a.effect?.getComputedTiming().endTime === Infinity)
  .map((a) => a.animationName ?? a.id ?? "an animation").slice(0, 3).join(", ")`;
// The text of a page, piece by piece: with scripts what is there, but for the controls,
// and without them what can be seen, which is not what has no opacity. What appears as
// one scrolls is seen once its animation has ended.
const TEXT = (without) => `(() => { const found = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const shows = (e) => e.checkVisibility({ opacityProperty: ${without}, visibilityProperty: true });
  const all = []; for (let one; (one = walk.nextNode()); ) if (one.data.trim() && !one.parentElement.closest("script, style, noscript, template")) all.push(one);
  const seen = new Set(all.filter((one) => shows(one.parentElement)));
  if (${without}) { for (const one of document.getAnimations()) if (Number.isFinite(one.effect?.getComputedTiming().iterations)) try { one.finish(); } catch {}
    for (const one of all) if (shows(one.parentElement)) seen.add(one); }
  for (const one of all) if (seen.has(one) && (${without} || !one.parentElement.closest("button, select, label, output, [role=button], [role=tab], [role=switch], [role=status], [aria-live], [aria-hidden=true]")))
    found.push(one.data.replace(/\\s+/g, " ").trim());
  return found; })()`;
const PLAYS = `[...document.querySelectorAll("video, audio")].filter((e) => !e.paused && !e.ended).map((e) => e.localName).join(", ")`;
// Each line of text on the screen, with its colour and what it needs.
const LINES = (asked) => `(() => { const lines = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const shows = (e) => !e.closest("[aria-hidden=true], option") && e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const isOff = (e) => e.closest(":disabled, [aria-disabled=true]");
  const paints = (e, s = getComputedStyle(e)) => !/^rgba\\(.*, 0(\\.\\d+)?\\)$/.test(s.backgroundColor) || s.backgroundImage !== "none" || e.matches("img, picture, video, canvas, svg");
  // What is clear as a whole with its own ground is not what its colour says.
  const over = (e) => { let opacity = 1, odd = false, grounds = false;
    for (let p = e; p; p = p.parentElement) { const s = getComputedStyle(p); grounds ||= !/^rgba\\(.*, 0\\)$/.test(s.backgroundColor) || s.backgroundImage !== "none";
      opacity *= s.opacity; odd ||= s.filter !== "none" || s.mixBlendMode !== "normal" || s.backgroundClip.includes("text") || (s.opacity < 1 && (grounds || !!p.querySelector("img, picture, video, canvas, svg"))); }
    return { opacity, odd }; };
  // Whether what is at a place could be seen there: not where something lies on it or it is cut off.
  const isOpen = (e, x, y) => { if (e instanceof SVGElement) return true; const all = document.elementsFromPoint(x, y), at = all.indexOf(e);
    return at < 0 ? getComputedStyle(e).pointerEvents === "none" : !all.slice(0, at).some((one) => !one.contains(e) && paints(one)); };
  const needs = (e, style) => { const size = parseFloat(style.fontSize);
    return isOff(e) ? ${asked.disabled} : size >= 24 || (size >= 18.66 && style.fontWeight >= 700) ? ${asked.large} : ${asked.text}; };
  const place = (at) => [at.x + scrollX, at.y + scrollY].map(Math.round).join();
  for (let one; (one = walk.nextNode()); ) {
    const e = one.parentElement, text = one.data.replace(/\\s+/g, " ").trim();
    if (!text) continue;
    const range = document.createRange(); range.selectNodeContents(one);
    const rects = [...range.getClientRects()].filter((at) => { const y = at.y + at.height / 2, x = at.x + at.width / 2;
      return at.width >= 2 && y >= 0 && y <= innerHeight && x >= 0 && x <= innerWidth; });
    if (!rects.length || !shows(e) || (isOff(e) && !${asked.disabled})) continue;
    // A few letters at a time: a line may be read at one end and not at the other.
    const style = getComputedStyle(e), how = over(e), parts = [], isDrawn = e instanceof SVGElement;
    for (const some of one.data.matchAll(/\\S{1,6}/gu)) { range.setStart(one, some.index); range.setEnd(one, some.index + some[0].length);
      for (const at of range.getClientRects()) if (at.width >= 1) parts.push({ at: [at.x, at.y, at.width, at.height], x: at.x + at.width / 2, y: at.y + at.height / 2, isWord: /[\\p{L}\\p{N}]/u.test(some[0]) }); }
    for (const at of rects) {
      const its = parts.filter(({ x, y }) => x >= at.x && x <= at.right && y >= at.y && y <= at.bottom && x >= 0 && x <= innerWidth);
      for (const [number, part] of its.entries()) lines.push({ place: place(at) + "." + number, text: text.slice(0, 40), name: e.localName, color: isDrawn ? style.fill : style.webkitTextFillColor, ...how,
        inks: !isDrawn && style.webkitTextFillColor === style.color && !style.backgroundClip.includes("text"), isWord: part.isWord || !its.some((one) => one.isWord),
        needs: needs(e, style), at: part.at, open: isOpen(e, part.x, part.y) });
    }
  }
  for (const e of document.querySelectorAll("input, textarea, select, [role=switch], [role=checkbox], [role=radio], [role=textbox]")) {
    const at = e.getBoundingClientRect(), style = getComputedStyle(e), y = at.y + at.height / 2, x = at.x + at.width / 2;
    if (at.width < 8 || at.height < 8 || y < 0 || y > innerHeight || x < 0 || x > innerWidth || !shows(e) || (isOff(e) && !${asked.disabled})) continue;
    const kind = e.localName === "input" ? e.type : e.localName, ticks = ["checkbox", "radio"].includes(kind);
    if (e.localName === "input" && ["range", "file", "color", "image"].includes(kind)) continue;
    const isPressed = e.localName === "input" && ["submit", "button", "reset"].includes(kind);
    const called = (e.getAttribute("aria-label") || e.labels?.[0]?.innerText || e.name || e.id || kind).trim().slice(0, 40);
    const holds = ticks ? "" : kind === "select" ? e.selectedOptions[0]?.text : ["input", "textarea"].includes(e.localName) ? e.value || e.placeholder : "";
    if (holds?.trim()) {
      const waits = kind !== "select" && !e.value, of = waits ? getComputedStyle(e, "::placeholder") : style, { opacity, odd } = over(e);
      const [t, r, b, l] = ["Top", "Right", "Bottom", "Left"].map((one) => parseFloat(style["padding" + one]) + parseFloat(style["border" + one + "Width"]));
      lines.push({ place: place(at), text: holds.trim().slice(0, 40), name: waits ? "placeholder" : e.localName, color: waits ? of.color : of.webkitTextFillColor,
        opacity: waits ? opacity * of.opacity : opacity, odd, isWord: true, open: isOpen(e, x, y), needs: needs(e, of), at: [at.x + l, at.y + t, at.width - l - r, at.height - t - b] });
    }
    // A button that says what it is needs no edge.
    if (isPressed && holds?.trim()) continue;
    if (e.hasAttribute("role") && !["input", "textarea"].includes(e.localName) && e.getAttribute("role") !== "textbox" && e.innerText.trim()) continue;
    // The edge of a field is often that of what is close around it.
    const boxes = [at];
    for (let p = e.parentElement; !ticks && p && boxes.length < 3; p = p.parentElement) { const box = p.getBoundingClientRect(); if (box.height > 2 * at.height + 16) break; boxes.push(box); }
    lines.push({ place: "edge " + place(at), text: called, name: "the edge of " + kind, needs: isOff(e) ? Math.min(3, ${asked.disabled}) : 3, edges: boxes.map((one) => [one.x, one.y, one.width, one.height]) });
  }
  return lines; })()`;
// Takes the text from the screen and leaves all else, and puts it back. A sheet that is
// made by a script is not bound by the page's policy.
const HIDE = `(() => { const sheet = new CSSStyleSheet();
  sheet.replaceSync("*, *::before, *::after, *::placeholder { -webkit-text-fill-color: transparent !important; text-decoration-color: transparent !important; transition: none !important } text, tspan { fill: transparent !important }");
  const clipped = [...document.querySelectorAll("*")].filter((e) => getComputedStyle(e).backgroundClip.includes("text")).map((e) => [e, e.getAttribute("style")]);
  for (const [e] of clipped) e.style.setProperty("background-image", "none", "important");
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  window.__back = () => { document.adoptedStyleSheets = document.adoptedStyleSheets.filter((one) => one !== sheet && one !== window.__ink); CSS.highlights?.delete("ink-of-the-check");
    for (const [e, was] of clipped) was === null ? e.removeAttribute("style") : e.setAttribute("style", was); };
})()`;
// Fills the place of each text with its colour, beneath whatever filter or group it is in.
const INK = `(() => { const all = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let one; (one = walk.nextNode()); ) if (one.data.trim()) { const range = document.createRange(); range.selectNodeContents(one); all.push(range); }
  window.__ink = new CSSStyleSheet(); __ink.replaceSync("::highlight(ink-of-the-check) { background-color: currentcolor }");
  CSS.highlights.set("ink-of-the-check", new Highlight(...all)); document.adoptedStyleSheets = [...document.adoptedStyleSheets, __ink]; })()`;
// What a scheme changes: a page that looks the same in both is measured once.
const LOOKS = `[...document.querySelectorAll("*")].map((e) => { const s = getComputedStyle(e);
  return [s.color, s.backgroundColor, s.backgroundImage, s.webkitTextFillColor, s.fill, s.opacity, s.filter, s.display, e.currentSrc].join(); }).join("\\n")`;
// Whether a style asks for the scheme, or can't be read, so that what only the focus shows may
// differ on a page that looks the same.
const SCHEMED = `(() => { const asks = (sheet) => { if (/prefers-color-scheme/.test(sheet.media?.mediaText)) return true;
    let rules; try { rules = [...sheet.cssRules]; } catch { return true; }
    return rules.some((one) => /prefers-color-scheme|light-dark\\(|color-scheme/.test(one.cssText) || (one.styleSheet && asks(one.styleSheet))); };
  return !!document.querySelector("meta[name=color-scheme], [style*=color-scheme], [style*=light-dark]") || [...document.styleSheets, ...document.adoptedStyleSheets].some(asks); })()`;
// Runs beside the page, with a picture of its text and one without. What is behind a
// line is known from the second, and whether it is seen at all from both.
const CONTRAST = `async (withText, without, withInk, lines) => { ${PIXELS}
  const [seen, behind, ink] = [await pixels(withText), await pixels(without), withInk && (await pixels(withInk))], W = seen.width, H = seen.height;
  const light = (r, g, b) => { const [x, y, z] = [r, g, b].map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * x + 0.7152 * y + 0.0722 * z; };
  const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  const pen = new OffscreenCanvas(1, 1).getContext("2d");
  const found = [];
  const of = ({ data }, x, y) => { const k = 4 * (Math.round(y) * W + Math.round(x)); return x >= 0 && y >= 0 && x < W && y < H ? light(data[k], data[k + 1], data[k + 2]) : null; };
  // How a side stands out: from what is a little outside it to what is a little within,
  // the strongest, at the middle one of its points.
  const side = (x, y, dx, dy, length) => { const each = [];
    for (let along = 0.25 * length; along <= 0.75 * length; along++) { const at = (out) => of(behind, x + dx * out + (dx ? 0 : along), y + dy * out + (dy ? 0 : along));
      const ground = at(7); if (ground === null) continue;
      each.push(Math.max(...[5, 4, 3, 2, 1, 0, -1, -2, -3, -4].map((out) => ratio(at(out) ?? ground, ground)))); }
    return each.sort((m, n) => m - n)[Math.floor(each.length / 2)]; };
  for (const { place, text, name, needs, edges } of lines) {
    const sides = (edges ?? []).flatMap(([x, y, w, h]) => [side(x, y, 0, -1, w), side(x, y + h - 1, 0, 1, w), side(x, y, -1, 0, h), side(x + w - 1, y, 1, 0, h)]).filter(Boolean);
    if (sides.length) found.push([place, name + " " + JSON.stringify(text), Math.max(...sides), needs]);
  }
  for (const { place, text, name, color, opacity, odd, inks, isWord, open, needs, at: [x, y, w, h] } of lines.filter((one) => one.at)) {
    pen.clearRect(0, 0, 1, 1); pen.fillStyle = color; pen.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data, alpha = (a / 255) * opacity;
    const each = [], filled = []; let differs = false, most = 1, isFilled = false;
    for (let j = Math.max(0, Math.round(y)); j < Math.min(H, y + h); j++) for (let i = Math.max(0, Math.round(x)); i < Math.min(W, x + w); i++) {
      const k = 4 * (j * W + i), p = seen.data, q = behind.data;
      const back = light(q[k], q[k + 1], q[k + 2]);
      if (p[k] !== q[k] || p[k + 1] !== q[k + 1] || p[k + 2] !== q[k + 2]) { differs = true; most = Math.max(most, ratio(light(p[k], p[k + 1], p[k + 2]), back)); }
      each.push(ratio(light(...[r, g, b].map((v, c) => v * alpha + q[k + c] * (1 - alpha))), back));
      // Its middle alone: the fill may be less high than the text.
      if (odd && inks && ink && j >= y + h / 4 && j < y + (3 * h) / 4) { const f = ink.data; isFilled ||= [0, 1, 2].some((c) => f[k + c] !== q[k + c]); filled.push(ratio(light(f[k], f[k + 1], f[k + 2]), back)); }
    }
    // Something may reach into its corner that nobody minds: so not the very least.
    const low = (all) => all.sort((m, n) => m - n)[Math.floor(all.length * 0.15)];
    // Where a filter or a group changes its colour, the fill tells, or else its strongest point.
    if (odd && !isFilled && differs && !isWord) continue;
    const least = !odd ? low(each) : isFilled ? low(filled) : most;
    // Text that makes no difference is covered or cut off, or has the colour of its ground.
    if (!each.length || (!differs && (!open || least > 1.1))) continue;
    found.push([place, name + " " + JSON.stringify(text), least, needs]);
  }
  return found;
}`;
// Where two pictures differ, or nothing. Chrome may draw a shade another way the next
// time, which nobody sees.
const DIFFERS = `async (one, other) => { ${PIXELS}
  const a = await pixels(one), b = await pixels(other);
  if (a.width !== b.width || a.height !== b.height) return "the page changes its size";
  const p = a.data, q = b.data, far = (k) => Math.abs(p[k] - q[k]) > 8;
  let left = Infinity, top = Infinity, right = -1, bottom = -1, count = 0;
  for (let i = 0; i < p.length / 4; i++) if (far(4 * i) || far(4 * i + 1) || far(4 * i + 2)) { count++; const x = i % a.width, y = (i - x) / a.width;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
  return count < 10 ? "" : "what is " + (right - left + 1) + "x" + (bottom - top + 1) + " at " + left + "," + top + " changes by itself";
}`;
const FOCUS = `(() => { const e = document.activeElement; if (!e || e === document.body) return null;
  const look = () => { const s = getComputedStyle(e), b = getComputedStyle(e, "::before"), a = getComputedStyle(e, "::after");
    return [s, b, a].map((c) => [c.outlineStyle, c.outlineWidth, c.outlineColor, c.boxShadow, c.borderColor, c.backgroundColor, c.color,
      c.textDecorationLine, c.textDecorationColor, c.opacity, c.transform, c.clipPath].join()).join("|"); };
  for (const one of document.getAnimations()) if (one.effect?.getComputedTiming().endTime !== Infinity) one.finish();
  const on = look(); e.blur();
  for (const one of document.getAnimations()) if (one.effect?.getComputedTiming().endTime !== Infinity) one.finish();
  const off = look(); e.focus({ focusVisible: true, preventScroll: true });
  return { name: e.tagName.toLowerCase() + " " + JSON.stringify((e.innerText || e.getAttribute("aria-label") || e.id || "").trim().slice(0, 40)), shows: on !== off };
})()`;

// What has the focus, and how wide it is.
const HELD = `(() => { const e = document.activeElement; if (!e || e === document.body) return null;
  if (!window.__still) { window.__still = new CSSStyleSheet(); __still.replaceSync("* { caret-color: transparent !important }"); document.adoptedStyleSheets = [...document.adoptedStyleSheets, __still]; }
  window.__held = e;
  return { name: e.tagName.toLowerCase() + " " + JSON.stringify((e.innerText || e.getAttribute("aria-label") || e.id || "").trim().slice(0, 40)), width: Math.min(innerWidth, e.getBoundingClientRect().width) };
})()`;
// How strongly the focus shows: by what so many points differ as half its width has.
// They may be anywhere, such as around its label or a row that it opens, but not where
// something changes by itself.
const SIGN = `async (on, off, again, width) => { ${PIXELS}
  const [a, b, c] = [await pixels(on), await pixels(off), await pixels(again)];
  const light = (d, k) => { const [x, y, z] = [0, 1, 2].map((c) => (d[k + c] / 255)).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * x + 0.7152 * y + 0.0722 * z; };
  const each = [];
  for (let k = 0; k < a.data.length; k += 4) {
    if ([0, 1, 2].every((one) => a.data[k + one] === b.data[k + one]) || [0, 1, 2].some((one) => Math.abs(a.data[k + one] - c.data[k + one]) > 8)) continue;
    const [m, n] = [light(a.data, k), light(b.data, k)];
    each.push((Math.max(m, n) + 0.05) / (Math.min(m, n) + 0.05));
  }
  return each.sort((m, n) => n - m)[Math.round(Math.max(4, width / 2))] ?? 1;
}`;
// Shows, for each way in which a font of the site's own is asked for first, the
// characters that ask for it, for Chrome to say in which font it draws them.
const LETTERS = `(async () => { const plain = (name) => name.trim().replace(/^["']|["']$/g, ""), own = new Set([...document.fonts].map((one) => plain(one.family))), ways = new Map();
  const add = (style, text) => { const first = plain(style.fontFamily.split(",")[0]); if (!own.has(first)) return;
    if (style.textTransform === "uppercase") text = text.toUpperCase();
    const font = [style.fontFamily, style.fontWeight, style.fontStyle], key = font.join("|");
    if (!ways.has(key)) ways.set(key, { first, font, letters: new Set() });
    for (const one of text.replace(/[\\p{C}\\p{Z}\\s]/gu, "")) ways.get(key).letters.add(one); };
  for (const e of document.body.querySelectorAll("*")) {
    if (e.matches("script, style, noscript, template") || !e.checkVisibility({ visibilityProperty: true })) continue;
    const text = [...e.childNodes].filter((one) => one.nodeType === 3).map((one) => one.data).join("");
    if (text.trim()) add(getComputedStyle(e), text);
    // What a field or its button says, but for a password, which nobody sees.
    if (e.matches("textarea, input:not([type=checkbox], [type=radio], [type=range], [type=file], [type=color], [type=image])")) {
      if (e.value && e.type !== "password") add(getComputedStyle(e), e.value); else if (!e.value && e.placeholder) add(getComputedStyle(e, "::placeholder"), e.placeholder); }
    for (const part of ["::before", "::after"]) { const style = getComputedStyle(e, part), said = /^"((?:[^"\\\\]|\\\\.)*)"/.exec(style.content); if (said?.[1].trim()) add(style, said[1]); }
  }
  const box = document.createElement("div"); box.id = "letters-of-the-page"; box.style.position = "fixed"; box.style.top = 0;
  for (const { font, letters } of ways.values()) { const one = document.createElement("span"); [one.style.fontFamily, one.style.fontWeight, one.style.fontStyle] = font; one.textContent = [...letters].join(" "); box.append(one); }
  document.body.append(box); await document.fonts.ready;
  return [...ways.values()].map(({ first, letters }) => [first, [...letters]]);
})()`;

const file = (name, end) => `${name.replace(/[^\w.-]+/g, "_").replace(/^_|_$/g, "") || "start"}-${end}.png`;

/** Tries every page in WebKit, and says each problem by the number of its page. */
async function inWebkit(base, pages, { sizes, shots, before }, say) {
  const swift = spawn("swift", [fileURLToPath(new URL("webkit.swift", import.meta.url))], { stdio: ["pipe", "pipe", "inherit"] });
  const ended = new Promise((done, fail) => {
    swift.on("error", (error) => fail(new Error(`WebKit is not tried: ${error.message}`)));
    swift.on("close", done);
  });
  // The program may take half a minute to be compiled, and each page has its limit.
  const timer = setTimeout(() => swift.kill(), 60_000 + pages.length * sizes.length * 6_000);
  swift.stdin.on("error", () => {});
  swift.stdin.end(
    JSON.stringify({
      pages: pages.map((name) => new URL(name, base).href),
      sizes,
      wide: WIDE,
      before,
      shots: shots ? pages.map((name) => sizes.map(([W]) => path.resolve(shots, file(name, `${W}-webkit`)))) : [],
    }),
  );
  let text = "";
  swift.stdout.setEncoding("utf8").on("data", (part) => (text += part));
  try {
    await ended;
  } finally {
    clearTimeout(timer);
  }
  const lines = text.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  if (lines.pop()?.tried !== pages.length * sizes.length) throw new Error("WebKit did not try every page");
  for (const [page, size, check, what, at] of lines) say(pages[page], check, `${sizes[size].join("x")} in WebKit`, what.split("\n")[0].slice(0, 160), at);
}

/** Says what went wrong since the last time, and what was asked of another host, each
 * with its whole address. */
function heard(page, base, how, say) {
  for (const problem of new Set(page.problems.splice(0))) say("errors", how, problem.split("\n")[0], page.about.get(problem));
  const others = page.asked.splice(0).filter((one) => !/^(data|blob|about):/.test(one) && new URL(one).host !== new URL(base).host);
  for (const one of new Set(others)) say("hosts", how, one.slice(0, 120), one);
}

/** Opens an address, and waits until what the rules name under `ready` can be seen. */
async function visit(page, url, ready, ms) {
  await page.go(url, ms);
  if (!ready) return;
  const there = `new Promise((done) => { const end = performance.now() + 10000, look = () => {
    if (document.querySelector(${JSON.stringify(ready)})?.checkVisibility({ visibilityProperty: true })) done(true);
    else if (performance.now() > end) done(false); else setTimeout(look, 50); }; look(); })`;
  if (!(await page.run(there))) throw new Error(`${ready}, which the rules have as ready, does not show within 10 s`);
}

async function atSizes(chrome, base, name, { sizes, shots, before, webgl, ready, weight = {} }, say) {
  const page = await open({ chrome });
  if (before) await page.send("Page.addScriptToEvaluateOnNewDocument", { source: before });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: SHIFT });
  if (!webgl) await page.send("Page.addScriptToEvaluateOnNewDocument", { source: FLAT });
  for (const [W, H] of sizes) {
    const at = `${W}x${H}`;
    await page.size(W, H, 1, W < 800);
    await visit(page, new URL(name, base).href, ready, 300);
    for (const [what, most] of W === sizes[0][0] && H === sizes[0][1] ? Object.entries(weight) : []) {
      if (page.weight[what] > most) say("weight", at, `${page.weight[what]} ${what}, of ${most} at most`);
    }
    // Before the picture, which makes the page as tall as it is and so moves it.
    const wide = await page.run(WIDE);
    if (wide) say("width", at, wide);
    const moved = await page.run("window.__moved ?? []");
    const sum = moved.reduce((all, [value]) => all + value, 0);
    if (sum >= 0.001) say("moves", at, `${sum.toFixed(3)}: ${[...new Set(moved.map(([, what]) => what))].join("; ")}`);
    await page.shot(undefined, { whole: true }).catch((error) => {
      if (!/ is blank$/.test(error.message)) throw error;
      say("blank", at, "nothing to see");
    });
    // One of the whole page would show what appears on the way down as it is before.
    if (shots) await page.screens((number) => page.shot(path.join(shots, file(name, `${W}-${number}`)), { blank: true }));
    heard(page, base, at, say);
  }
  await page.close();
}

/** Holds the text of every screen to its ground. */
async function contrast(page, how, asked, say) {
  // Each line where it is seen best: a bar at the top covers it elsewhere.
  const best = new Map();
  await page.screens(async () => {
    const lines = await page.run(LINES(asked));
    if (!lines.length) return;
    const seen = await page.shot(undefined, { blank: true });
    await page.run(HIDE);
    const behind = await page.shot(undefined, { blank: true });
    const inks = lines.some((one) => one.odd && one.inks);
    if (inks) await page.run(INK);
    const ink = inks ? (await page.shot(undefined, { blank: true })).toString("base64") : null;
    await page.run("__back()");
    for (const [place, text, least, needs] of await page.beside(CONTRAST, seen.toString("base64"), behind.toString("base64"), ink, lines)) {
      if (!(best.get(place + text)?.[1] >= least)) best.set(place + text, [text, least, needs]);
    }
  }, 0.7);
  // And of the lines with one text the worst.
  const worst = new Map();
  for (const [text, least, needs] of best.values()) {
    if (least < needs - 0.005 && !(worst.get(text)?.[0] <= least)) worst.set(text, [least, needs]);
  }
  for (const [text, [least, needs]] of worst) say("contrast", how, `${text} stands out by ${least.toFixed(2)}, and needs ${needs}`);
}

/** Presses Tab as `asOthers` does, and holds what shows the focus to the same without it.
 * Returns the names of those that don't show it. */
async function signs(page, how, known, say) {
  const weak = [];
  for (let i = 0; i < 12; i++) {
    await page.key("Tab", 9);
    const held = await page.run(HELD);
    if (!held) break;
    if (known.has(held.name)) continue;
    await page.run(`(async () => { ${REST} })()`);
    const on = await page.shot(undefined, { blank: true });
    await page.run(`(async () => { __held.blur(); ${REST} })()`);
    const off = await page.shot(undefined, { blank: true });
    await page.run(`(async () => { __held.focus({ focusVisible: true, preventScroll: true }); ${REST} })()`);
    const again = await page.shot(undefined, { blank: true });
    const by = await page.beside(SIGN, ...[on, off, again].map((one) => one.toString("base64")), held.width);
    if (by >= 2.995) continue;
    weak.push(held.name);
    say("focus", how, `${held.name} shows that it has the focus by ${by.toFixed(2)}, and needs 3`);
  }
  return weak;
}

/** Asks Chrome in which font it draws what a font of the site's own should. */
async function fonts(page, say) {
  const ways = await page.run(LETTERS);
  if (!ways.length) return;
  for (const part of ["DOM", "CSS"]) await page.send(`${part}.enable`);
  const { root } = await page.send("DOM.getDocument", { depth: 0 });
  const { nodeIds } = await page.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector: "#letters-of-the-page > span" });
  const others = async (nodeId) => (await page.send("CSS.getPlatformFontsForNode", { nodeId })).fonts.filter((one) => !one.isCustomFont).map((one) => one.familyName);
  const lost = new Map();
  for (const [at, nodeId] of nodeIds.entries()) {
    if (!(await others(nodeId)).length) continue;
    const [first, letters] = ways[at];
    for (const letter of letters) {
      await page.run(`{ const one = (document.querySelectorAll("#letters-of-the-page > span")[${at}]); one.textContent = ${JSON.stringify(letter)}; one.offsetWidth; }`);
      const [other] = await others(nodeId);
      if (other) lost.set(first, (lost.get(first) ?? new Map()).set(letter, other));
    }
  }
  for (const part of ["CSS", "DOM"]) await page.send(`${part}.disable`);
  for (const [first, letters] of lost) {
    const some = [...letters].slice(0, 8).map(([letter, other]) => `${letter} (U+${letter.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}, in ${other})`);
    say("fonts", "1024x768", `${first} lacks ${letters.size} of its characters: ${some.join(", ")}`);
  }
}

async function asOthers(chrome, base, name, { shots, before, ready, contrast: asked }, say) {
  const page = await open({ chrome, W: 1024, H: 768 });
  if (before) await page.send("Page.addScriptToEvaluateOnNewDocument", { source: before });
  const url = new URL(name, base).href;
  const seen = async (check, how) => {
    const shot = shots && path.join(shots, file(name, how.replace(/ /g, "-")));
    await page.shot(shot || undefined).catch((error) => {
      if (!/ is blank$/.test(error.message)) throw error;
      say(check, how, "nothing to see");
    });
  };
  // Each way may load what no other does. What shows in several is told once.
  const told = new Set();
  const listen = (how) =>
    heard(page, base, how, (check, at, what, address) => {
      if (!told.has(check + what)) say(check, at, what, address);
      told.add(check + what);
    });
  await visit(page, url, ready);
  const words = await page.run(TEXT(false));
  const known = new Set();
  // From the top, as someone who came with a keyboard.
  for (let i = 0; i < 12; i++) {
    await page.key("Tab", 9);
    const on = await page.run(FOCUS);
    if (!on) {
      const there = i === 0 && (await page.run(`[...document.querySelectorAll("a[href], button, input, select, textarea")].some((e) => e.offsetWidth && !e.disabled)`));
      if (there) say("focus", "Tab key", "it reaches nothing");
      break;
    }
    if (on.shows) continue;
    known.add(on.name);
    say("focus", "Tab key", `${on.name} does not show that it has the focus`);
  }
  await fonts(page, say);
  listen("1024x768");
  await page.media({ "prefers-reduced-motion": "reduce" });
  await visit(page, url, ready, 300);
  await page.run(`(async () => { ${REST} })()`);
  const runs = [await page.run(RUNS), await page.run(PLAYS)].filter(Boolean).join(", ");
  if (runs) say("motion", "reduced motion", runs);
  else {
    // The first of the whole page changes the size of its window, and so is no measure.
    await page.shot(undefined, { whole: true, blank: true });
    const one = await page.shot(undefined, { whole: true, blank: true });
    // At uneven times, since what blinks may look the same at even ones, and at several,
    // since a busy machine moves them.
    for (const time of [150, 350, 600, 250, 450]) {
      await page.run(`new Promise((done) => setTimeout(done, ${time}))`);
      const other = await page.shot(undefined, { whole: true, blank: true });
      const what = one.equals(other) ? "" : await page.beside(DIFFERS, one.toString("base64"), other.toString("base64"));
      if (what) {
        say("motion", "reduced motion", what);
        break;
      }
    }
  }
  listen("reduced motion");
  for (const [how, settings] of [
    ["forced colours", { "forced-colors": "active" }],
    ["dark scheme", { "prefers-color-scheme": "dark" }],
    ["light scheme", { "prefers-color-scheme": "light" }],
  ]) {
    await page.media(settings);
    await visit(page, url, ready);
    await seen("colours", how);
    listen(how);
  }
  let dark, weak;
  for (const scheme of ["dark", "light"]) {
    await page.media({ "prefers-reduced-motion": "reduce", "prefers-color-scheme": scheme });
    await visit(page, url, ready);
    await page.run(`(async () => { ${REST} })()`);
    const now = [await page.run(LOOKS), (await page.shot(undefined, { blank: true })).toString("base64")];
    const isSame = dark?.[0] === now[0] && !(await page.beside(DIFFERS, dark[1], now[1]));
    dark ??= now;
    if (!isSame) await contrast(page, `${scheme} scheme`, asked, say);
    // What has the focus may look otherwise in the one scheme alone.
    if (!isSame || (await page.run(SCHEMED))) weak = await signs(page, `${scheme} scheme`, isSame ? new Set([...known, ...weak]) : known, say);
    listen(`${scheme} scheme`);
  }
  await page.media();
  await page.scripts(false);
  await page.go(url);
  await seen("scripts", "no scripts");
  listen("no scripts");
  // A script may cut a line in pieces, so spaces tell nothing.
  const left = (await page.run(TEXT(true)).catch(() => [])).join("").replace(/\s/g, "");
  const lost = words.filter((one) => !left.includes(one.replace(/\s/g, "")));
  if (lost.length) say("scripts", "no scripts", `${lost.length} of ${words.length} texts can't be seen: ${lost.slice(0, 3).map((one) => JSON.stringify(one.slice(0, 40))).join(", ")}`);
  await page.close();
}

async function main(words) {
  const options = {};
  while (words[0]?.startsWith("--")) {
    if (["--webkit", "--complete"].includes(words[0])) {
      options[words.shift().slice(2)] = true;
      continue;
    }
    const [name, value] = words.splice(0, 2);
    if (!["--rules", "--shots", "--before"].includes(name) || !value) throw new Wrong(`no option ${name}, or it needs a value`);
    options[name.slice(2)] = value;
  }
  const [site, ...named] = words;
  if (!site) throw new Wrong("which site? See the head of this file");
  const usual = "checks/pages/rules.json";
  const from = options.rules ?? (existsSync(usual) ? usual : null);
  const rules = read(from ? readFileSync(from, "utf8") : "{}");
  if (options.complete) rules.later = [];
  const variable = /^env:(.+)$/.exec(options.before ?? "")?.[1];
  const before = variable ? process.env[variable] : options.before && readFileSync(options.before, "utf8");
  if (options.before && !before) throw new Wrong(`--before ${options.before} has no text`);
  const how = { ...rules, shots: options.shots, before };
  if (options.shots) mkdirSync(options.shots, { recursive: true });

  const address = /^https?:\/\//.test(site) ? new URL(site) : null;
  if (address && !["127.0.0.1", "localhost"].includes(address.hostname)) throw new Wrong("the server is on this machine only");
  if (!address && !statSync(site, { throwIfNoEntry: false })?.isDirectory()) throw new Wrong(`no folder ${site}: build the site first`);
  const all = named.length ? named : address ? ["/"] : pagesOf(site);
  const under = (page, one) => page === one || "=" + page === one || (one.endsWith("/") && page.startsWith(one));
  const pages = named.length ? named : all.filter((page) => !rules.leave.some((one) => under(page, one)));
  if (!pages.length) throw new Wrong("there is no page to try");
  if (!named.length) {
    for (const one of rules.leave) {
      if (!all.some((page) => under(page, one)) && !rules.later.some((late) => under(one, late.page))) throw new Wrong(`the rules leave ${one}, which is not there`);
    }
  }

  const web = address ? { url: address.href, close() {} } : await serve(site);
  const chrome = await launch(rules.webgl ? { flags: soft } : {});
  const found = new Set(),
    used = new Set(),
    unfinished = new Set();
  const broke = (name, error) => {
    found.add(`${name}: ${error.message}`);
    unfinished.add(name);
  };
  // `at` is the address that a problem is about. One without is nobody else's.
  const tell = (name, check, how, what, at) => {
    const there = URL.canParse(at) ? new URL(at) : null;
    const fits = (rule) => !rule.host || (there?.protocol === "https:" && there.host === rule.host);
    const one = rules.allow.find((rule) => rule.check === check && under(name, rule.page) && fits(rule));
    if (one) used.add(one);
    else found.add(`${name} at ${how}: ${check}: ${what}`);
  };
  const jobs = pages.flatMap((name) => {
    const say = (...problem) => tell(name, ...problem);
    return [
      () => atSizes(chrome, web.url, name, how, say),
      () => asOthers(chrome, web.url, name, how, say),
    ].map((job) => () => job().catch((error) => broke(name, error)));
  });
  // Of what another tool wrote, one page tells whether it works where it was put.
  const samples = named.length ? [] : rules.leave.map((one) => all.find((page) => under(page, one))).filter(Boolean);
  for (const name of new Set(samples)) {
    const say = (check, ...problem) => ["errors", "hosts", "blank"].includes(check) && tell(name, check, ...problem);
    const job = () => atSizes(chrome, web.url, name, { sizes: rules.sizes.slice(0, 1), before, webgl: rules.webgl }, say);
    jobs.push(() => job().catch((error) => broke(name, error)));
  }
  try {
    const webkit = options.webkit ? inWebkit(web.url, pages, how, tell) : null;
    // It is waited for below, whatever becomes of the rest.
    webkit?.catch((error) => {
      found.add(error.message);
      for (const name of pages) unfinished.add(name);
    });
    await Promise.all(
      Array.from({ length: Math.min(10, cpus().length) }, async () => {
        for (let job; (job = jobs.shift()); ) await job();
      }),
    );
    await webkit?.catch(() => {});
  } finally {
    await chrome.close();
    web.close();
  }
  if (!named.length) {
    // Of a page that wasn't tried to its end, nobody knows what it needs.
    const known = (one) => ![...unfinished].some((name) => under(name, one.page));
    for (const one of rules.allow) if (!used.has(one) && known(one)) found.add(`${one.page}: nothing needs its exception for ${one.check}`);
  }
  for (const one of [...found].sort()) console.log(one);
  console.log(`${pages.length} pages tried, ${found.size} problems`);
  return found.size ? 1 : 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof Wrong) && !(error instanceof SyntaxError)) throw error;
  console.error(error.message);
  process.exitCode = 2;
}

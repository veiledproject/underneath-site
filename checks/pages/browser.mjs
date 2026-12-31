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
//   --against FOLDER  holds the pictures to those in FOLDER, which --shots kept of
//                   another build, and fails where a page looks different. Needs --shots,
//                   and leaves there a picture of where, NAME-differs.png
//   --webkit        tries the pages in Safari's engine as well, on a Mac: errors,
//                   hosts, width and blank, by webkit.swift beside this file
//   --firefox       tries them in Firefox as well, for the same. FIREFOX names the
//                   program where it is not found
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
//     "allow": [{ "page": "/map/", "check": "width", "why": "a map scrolls" },
//               { "page": "=/play/", "check": "errors", "message": "the sound is off",
//                 "browser": "firefox", "why": "Firefox plays nothing before a click" }] }
//
// Chrome has 20 s for each answer: to load a page at one size, or to take one picture.
// `webgl` draws 3D in software, which makes every page slower, so an answer may then take
// 60 s. Without it a page that asks for WebGL has an error, since it is not tried as
// readers see it. Firefox has the same time, and WebKit 20 s to load a page at one size.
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
//
// With a "message" it excuses only the problems that have this text in what is printed after
// the name of the check, as it is written there. Every other problem of that check still
// fails. The text has 8 characters or more. Leave out what changes, such as a number.
// With a "browser", chrome, webkit or firefox, it holds in that one alone, and is no error
// where that one isn't tried. Two browsers rarely word a message in the same way.
//
// For the pictures a page is held still, so that two runs on one build give the same: its
// clock starts at one date and goes on in steps, chance is the same each time, what moves
// has ended or stands at its beginning, and a film shows its first frame. A page of a
// server keeps the date of today. Not held still: a GIF that moves, and a clock in a worker.
// Two pictures are the same where fewer than 10 points differ by more than 2 of 255.
// The keys `site` and `later`, and other checks, are for files.py.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import { cpus, tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { launch, open, PIXELS, REST, serve, soft, wait } from "./chrome.mjs";

const CHECKS = ["errors", "hosts", "width", "moves", "blank", "weight", "scripts", "motion", "colours", "contrast", "focus", "fonts"];
const OTHERS = ["loads", "policy", "metadata", "form"];
// What the other browsers are tried for.
const FEW = ["errors", "hosts", "width", "blank"];
const SIZES = [
  [1440, 813],
  [768, 1024],
  [390, 844],
  [320, 568],
];

// The date on a page while its pictures are taken.
const DATE = Date.UTC(2030, 0, 1, 12);
// How far a colour may be from what it was, of 255, and how few points may be further, for
// a picture to count as the same: Chrome doesn't draw every shade alike twice.
const NEAR = 2;
const POINTS = 10;
// The file beside the pictures that says what each is of.
const LIST = "pictures.json";
// How many pages WebKit and Firefox try at once, and how many seconds WebKit gives one
// to load at one size.
const TOGETHER = 4;
const LOADS = 20;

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
    const { host, message, browser, ...rest } = one;
    if (Object.keys(rest).sort().join() !== "check,page,why") wrong("an exception has page, check and why");
    if (host !== undefined && !(["loads", "hosts", "errors"].includes(one.check) && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host))) {
      wrong("an exception for loads, hosts or errors may name a host");
    }
    if (![...CHECKS, ...OTHERS].includes(one.check)) wrong(`no check ${one.check}`);
    if (message !== undefined && !(CHECKS.includes(one.check) && typeof message === "string" && message.trim().length >= 8 && !message.includes("\n"))) {
      wrong("the message of an exception is a line of 8 characters or more, for a check of browser.mjs");
    }
    if (browser !== undefined && !(browser === "chrome" ? CHECKS : ["webkit", "firefox"].includes(browser) ? FEW : []).includes(one.check)) {
      wrong(`the browser of an exception is chrome, or webkit or firefox for ${FEW.join(", ")}`);
    }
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

// Runs before a page's own scripts, and gives them a clock that stands until `__step`
// moves it, and the same chance each time. `from` is the date at its beginning.
const CLOCK = (from) => `(() => {
  const frame = requestAnimationFrame.bind(window), Real = Date, start = ${from} ?? Real.now();
  const timers = new Map(), frames = new Map(), { port1, port2 } = new MessageChannel();
  let now = 0, last = 0, asked = 0;
  // Who waits in a loop for the time to pass would wait for ever.
  const clock = () => (++asked > 1000 ? (now += 0.1) : now);
  const later = (does, ms, args, every) => (timers.set(++last, { at: now + Math.max(1, +ms || 0), does, args, every }), last);
  window.setTimeout = (does, ms, ...args) => later(does, ms, args, 0);
  window.setInterval = (does, ms, ...args) => later(does, ms, args, Math.max(1, +ms || 0));
  window.clearTimeout = window.clearInterval = (id) => void timers.delete(id);
  window.requestAnimationFrame = (does) => (frames.set(++last, does), last);
  window.cancelAnimationFrame = (id) => void frames.delete(id);
  performance.now = clock;
  Real.now = () => Math.floor(start + clock());
  window.Date = Real.prototype.constructor = new Proxy(Real, { apply: () => new Real(Real.now()).toString(),
    construct: (of, args, as) => Reflect.construct(of, args.length ? args : [Real.now()], as) });
  let seed = 1;
  Math.random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const call = (does, ...args) => { try { typeof does === "function" ? does(...args) : (0, eval)(does); } catch (error) { reportError(error); } };
  // What waits for a timer has its turn before the next one.
  const turn = () => new Promise((done) => { port1.onmessage = done; port2.postMessage(0); });
  // Moves the clock on, draws once, and says whether anything still waits for it.
  window.__step = async (ms) => {
    const end = now + ms;
    asked = 0;
    for (let i = 0; i < 1000; i++) {
      const [id, one] = [...timers].reduce((first, one) => (one[1].at <= end && !(first[1]?.at <= one[1].at) ? one : first), []);
      if (!one) break;
      now = Math.max(now, one.at);
      if (one.every) one.at += one.every; else timers.delete(id);
      call(one.does, ...one.args);
      await turn();
    }
    now = Math.max(now, end);
    const all = [...frames.values()];
    frames.clear();
    for (const one of all) call(one, now);
    let goes = false;
    for (let i = 0; i < window.length; i++) try { goes = (await window[i].__step?.(ms)) || goes; } catch {}
    await new Promise((done) => frame(done));
    return goes || timers.size + frames.size > 0;
  };
})();`;
// Runs beside the page: ends what moves, or puts it at its beginning where it has no end,
// films too, takes the caret away, and waits for the pictures on the screen.
const HOLD = `async () => {
  const all = (of) => [of, ...[...of.querySelectorAll("iframe")].flatMap((e) => (e.contentDocument ? all(e.contentDocument) : []))], pages = all(document);
  const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const within = (ms, what) => Promise.race([what, new Promise((done) => setTimeout(done, ms))]);
  for (const page of pages) if (!page.adoptedStyleSheets.some((one) => one.cssRules[0]?.cssText.includes("caret-color: transparent"))) {
    const sheet = new page.defaultView.CSSStyleSheet(); sheet.replaceSync("* { caret-color: transparent !important }"); page.adoptedStyleSheets = [...page.adoptedStyleSheets, sheet]; }
  // The end of one may be the beginning of another.
  for (let i = 0; i < 10; i++) { let some = false;
    for (const page of pages) for (const one of page.getAnimations()) try {
      if (one.timeline !== page.timeline) continue;
      if (one.effect?.getComputedTiming().endTime !== Infinity) { if (one.playState === "running") { one.finish(); some = true; } }
      else if (one.playState !== "paused" || one.currentTime !== 0) { one.pause(); one.currentTime = 0; some = true; }
    } catch {}
    await frame();
    if (!some) break; }
  for (const page of pages) {
    for (const one of page.querySelectorAll("svg")) if (!one.ownerSVGElement) { one.pauseAnimations(); one.setCurrentTime(0); }
    for (const one of page.querySelectorAll("video")) { one.pause(); if (one.currentTime) await within(2000, new Promise((done) => { one.addEventListener("seeked", done, { once: true }); one.currentTime = 0; })); }
    const seen = [...page.images].filter((one) => { const at = one.getBoundingClientRect(); return at.bottom > 0 && at.top < innerHeight; });
    await within(2000, Promise.all(seen.map((one) => one.decode().catch(() => {}))));
  }
  // Chrome keeps what it drew of a part that moved, a fraction of a point away from where it
  // came to rest. What was hidden is drawn anew.
  const sheets = pages.map((page) => { const [still, hides] = ["transition: none", "visibility: hidden"].map((what) => { const one = new page.defaultView.CSSStyleSheet();
    one.replaceSync("*, *::before, *::after { " + what + " !important }"); return one; });
    page.adoptedStyleSheets = [...page.adoptedStyleSheets, still, hides]; return [page, still, hides]; });
  await frame();
  for (const [page, , hides] of sheets) page.adoptedStyleSheets = page.adoptedStyleSheets.filter((one) => one !== hides);
  await frame();
  for (const [page, still] of sheets) page.adoptedStyleSheets = page.adoptedStyleSheets.filter((one) => one !== still);
  await frame();
}`;
// How much of a picture differs from an earlier one, and a picture that shows where: the
// new one pale, with a frame around all that differs, which is red.
const COMPARE = `async (before, after) => { ${PIXELS}
  const a = await pixels(before), b = await pixels(after), W = Math.max(a.width, b.width), H = Math.max(a.height, b.height);
  const canvas = new OffscreenCanvas(W, H), pen = canvas.getContext("2d");
  pen.fillStyle = "#fff"; pen.fillRect(0, 0, W, H);
  const out = pen.getImageData(0, 0, W, H), d = out.data;
  let count = 0, left = W, top = H, right = -1, bottom = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = 4 * (y * a.width + x), j = 4 * (y * b.width + x), k = 4 * (y * W + x), isB = x < b.width && y < b.height;
    if (isB) for (let c = 0; c < 3; c++) d[k + c] = 191 + b.data[j + c] / 4;
    if (isB && x < a.width && y < a.height && [0, 1, 2].every((c) => Math.abs(a.data[i + c] - b.data[j + c]) <= ${NEAR})) continue;
    count++; d[k] = 220; d[k + 1] = d[k + 2] = 0;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  if (count < ${POINTS}) return null;
  pen.putImageData(out, 0, 0);
  pen.strokeStyle = "#dc0000"; pen.lineWidth = 2; pen.strokeRect(left - 6, top - 6, right - left + 13, bottom - top + 13);
  const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()), parts = [];
  for (let i = 0; i < bytes.length; i += 32768) parts.push(String.fromCharCode(...bytes.subarray(i, i + 32768)));
  return { share: count / (W * H), picture: btoa(parts.join("")) };
}`;

const file = (name, end) => `${name.replace(/[^\w.-]+/g, "_").replace(/^_|_$/g, "") || "start"}-${end}.png`;
/** What the names of the pictures of one size have: its width, and its height where another
 * has that width too. */
const called = ([W, H], sizes) => (sizes.filter((one) => one[0] === W).length > 1 ? `${W}x${H}` : `${W}`);

/** Tries every page in WebKit, and says each problem by the number of its page. */
async function inWebkit(base, pages, { sizes, shots, before }, say) {
  const swift = spawn("swift", [fileURLToPath(new URL("webkit.swift", import.meta.url))], { stdio: ["pipe", "pipe", "inherit"] });
  const ended = new Promise((done, fail) => {
    swift.on("error", (error) => fail(new Error(`WebKit is not tried: ${error.message}`)));
    swift.on("close", done);
  });
  // A minute to compile the program, and then the longest that it can take: every page at
  // every size to its limit, with 5 s for its picture.
  const most = 60 + Math.ceil(pages.length / TOGETHER) * sizes.length * (LOADS + 5);
  let isLate = false;
  const timer = setTimeout(() => ((isLate = true), swift.kill()), most * 1000);
  swift.stdin.on("error", () => {});
  swift.stdin.end(
    JSON.stringify({
      pages: pages.map((name) => new URL(name, base).href),
      sizes,
      wide: WIDE,
      limit: LOADS,
      together: TOGETHER,
      before,
      shots: shots ? pages.map((name) => sizes.map((one) => path.resolve(shots, file(name, `${called(one, sizes)}-webkit`)))) : [],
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
  if (isLate) throw new Error(`WebKit did not try every page in ${most} s`);
  if (lines.pop()?.tried !== pages.length * sizes.length) throw new Error("WebKit did not try every page");
  for (const [page, size, check, what, at] of lines) say(pages[page], check, `${sizes[size].join("x")} in WebKit`, what.split("\n")[0], at, "webkit");
}

/** Finds Firefox. */
function firefox() {
  const places = {
    darwin: ["/Applications/Firefox.app/Contents/MacOS/firefox"],
    win32: ["ProgramFiles", "ProgramFiles(x86)"].filter((one) => process.env[one]).map((one) => path.join(process.env[one], "Mozilla Firefox/firefox.exe")),
  }[process.platform] ?? ["/usr/bin/firefox", "/usr/bin/firefox-esr"];
  const found = (process.env.FIREFOX ? [process.env.FIREFOX] : places).find((one) => statSync(one, { throwIfNoEntry: false })?.isFile());
  if (found) return found;
  const how = { darwin: "`brew install --cask firefox` installs it", win32: "`winget install Mozilla.Firefox` installs it" }[process.platform] ?? "install the package firefox or firefox-esr";
  throw new Wrong(process.env.FIREFOX ? `FIREFOX names ${process.env.FIREFOX}, which is not there` : `no Firefox is found: ${how}, and FIREFOX names one that is elsewhere`);
}

/** The settings of a Firefox that reaches only this machine: all else goes to a proxy,
 * which refuses it. */
const settings = (proxy, webgl) => ({
  "network.proxy.type": 1,
  ...Object.fromEntries(["http", "ssl", "socks"].flatMap((one) => [[`network.proxy.${one}`, "127.0.0.1"], [`network.proxy.${one}_port`, proxy]])),
  // Any other address of this machine is another host too.
  "network.proxy.allow_hijacking_localhost": true,
  "network.proxy.no_proxies_on": "127.0.0.1, localhost",
  // Neither a page nor Firefox itself goes on without the proxy.
  "network.proxy.failover_direct": false,
  "network.proxy.allow_bypass": false,
  "network.proxy.socks_remote_dns": true,
  // What would look up a name or send without a connection.
  "network.dns.disablePrefetch": true,
  "network.predictor.enabled": false,
  "network.prefetch-next": false,
  "network.http.speculative-parallel-limit": 0,
  "network.http.http3.enable": false,
  "network.webtransport.enabled": false,
  "network.trr.mode": 5,
  "media.peerconnection.ice.proxy_only": true,
  "network.captive-portal-service.enabled": false,
  "network.connectivity-service.enabled": false,
  // What Firefox asks for of itself.
  "app.update.auto": false,
  "app.update.disabledForTesting": true,
  "app.normandy.enabled": false,
  "browser.region.update.enabled": false,
  "browser.safebrowsing.downloads.remote.enabled": false,
  "browser.safebrowsing.malware.enabled": false,
  "browser.safebrowsing.phishing.enabled": false,
  "browser.search.update": false,
  "browser.startup.homepage_override.mstone": "ignore",
  "datareporting.healthreport.uploadEnabled": false,
  "datareporting.policy.dataSubmissionEnabled": false,
  "dom.push.connection.enabled": false,
  "extensions.getAddons.cache.enabled": false,
  "extensions.systemAddon.update.enabled": false,
  "extensions.update.enabled": false,
  "media.gmp-manager.updateEnabled": false,
  "services.settings.server": "data:,",
  "toolkit.telemetry.enabled": false,
  "toolkit.telemetry.server": "",
  "toolkit.telemetry.unified": false,
  // An icon that a page names is for files.py to find.
  "browser.chrome.site_icons": false,
  // What a page shows never depends on the settings of this machine. Firefox still words some
  // messages in the language in which it was installed.
  "intl.accept_languages": "en-US, en",
  "intl.locale.requested": "en-US",
  "layout.css.prefers-color-scheme.content-override": 1,
  "ui.prefersReducedMotion": 0,
  "ui.useOverlayScrollbars": 1,
  "webgl.disabled": !webgl,
});

/** Starts a Firefox that nobody sees, with a new profile, and speaks to it by WebDriver BiDi. */
async function startFirefox(webgl) {
  const program = firefox();
  const refuses = net.createServer((one) => one.on("error", () => {}).destroy());
  await new Promise((done) => refuses.listen(0, "127.0.0.1", done));
  const profile = mkdtempSync(path.join(tmpdir(), "pages-"));
  // It is its home as well, so that Firefox never sees the files of whoever runs this. A
  // Mac keeps folders that it makes there itself from being removed.
  for (const one of ["Library/Application Support", "Library/Caches", "Library/Preferences", "Downloads", "Desktop"]) mkdirSync(path.join(profile, one), { recursive: true });
  writeFileSync(
    path.join(profile, "user.js"),
    Object.entries(settings(refuses.address().port, webgl)).map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});\n`).join(""),
  );
  const child = spawn(program, ["--headless", "--no-remote", ...(process.platform === "win32" ? ["--wait-for-browser"] : []), "--remote-debugging-port=0", "--profile", profile, "about:blank"], {
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, HOME: profile, CFFIXED_USER_HOME: profile, MOZ_CRASHREPORTER_DISABLE: "1" },
  });
  const gone = new Promise((done) => (child.once("exit", done), child.once("error", done)));
  const remove = () => {
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {}
  };
  const end = () => (child.kill("SIGKILL"), remove());
  process.on("exit", end);
  const limit = webgl ? 60_000 : 20_000;
  const within = (promise, what, ms = limit) => {
    let timer;
    const late = new Promise((_, fail) => (timer = setTimeout(() => fail(new Error(`${what}: no answer from Firefox in ${ms / 1000} s`)), ms)));
    return Promise.race([promise, late]).finally(() => clearTimeout(timer));
  };
  let socket;
  const close = async () => {
    socket?.close();
    child.kill();
    const slow = setTimeout(() => child.kill("SIGKILL"), 3000);
    await gone;
    clearTimeout(slow);
    child.stderr.destroy();
    refuses.close();
    process.off("exit", end);
    remove();
  };
  try {
    // The first start of a new version takes longer.
    const address = await within(
      new Promise((done, fail) => {
        let said = "";
        child.stderr.on("data", (part) => {
          said = (said + part).slice(-100000);
          const found = /BiDi listening on (ws:\/\/\S+)/.exec(said);
          if (found) done(found[1]);
        });
        child.once("error", fail);
        gone.then(() => fail(new Error(`Firefox did not start: ${said.slice(-600)}`)));
      }),
      "its start",
      60_000,
    );
    socket = new WebSocket(`${address}/session`);
    await within(new Promise((done, fail) => ((socket.onopen = done), (socket.onerror = () => fail(new Error("Firefox takes no connection"))))), "its start");
    const waiting = new Map(),
      heard = new Map(),
      parents = new Map();
    let last = 0;
    socket.onmessage = ({ data }) => {
      const said = JSON.parse(data);
      if (said.type === "event") {
        const of = said.params;
        if (said.method === "browsingContext.contextCreated") return of.parent && parents.set(of.context, of.parent);
        // What a frame does is of the page that it is in.
        let at = of.context ?? of.source?.context;
        while (parents.has(at)) at = parents.get(at);
        return heard.get(at)?.(said.method, of);
      }
      const { done, fail, method } = waiting.get(said.id) ?? {};
      waiting.delete(said.id);
      if (said.type === "error") fail?.(new Error(`${method}: ${said.message}`));
      else done?.(said.result);
    };
    socket.onclose = () => {
      for (const { fail, method } of waiting.values()) fail(new Error(`${method}: Firefox ended`));
      waiting.clear();
    };
    const send = (method, params = {}) =>
      within(
        new Promise((done, fail) => {
          waiting.set(++last, { done, fail, method });
          socket.send(JSON.stringify({ id: last, method, params }));
        }),
        method,
      );
    await send("session.new", { capabilities: {} });
    await send("session.subscribe", {
      events: ["browsingContext.contextCreated", "log.entryAdded", "network.beforeRequestSent", "network.responseCompleted", "network.fetchError", "script.message"],
    });
    await send("network.setCacheBehavior", { cacheBehavior: "bypass" });
    return { send, heard, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** Tries every page in Firefox, for the same as WebKit. */
async function inFirefox(base, pages, { sizes, shots, before, webgl }, say) {
  const { send, heard, close } = await startFirefox(webgl);
  const isOther = (url) => !/^(data|blob|about):/.test(url) && URL.canParse(url) && new URL(url).host !== new URL(base).host;
  // Firefox can't open two windows at the same time.
  let turn = Promise.resolve();
  const opened = (userContext) => (turn = turn.catch(() => {}).then(() => send("browsingContext.create", { type: "window", userContext })));
  const one = async (name) => {
    const { userContext } = await send("browser.createUserContext");
    // A policy says what it blocks to the page alone.
    await send("script.addPreloadScript", {
      functionDeclaration: `(say) => addEventListener("securitypolicyviolation", (e) => say(JSON.stringify([e.violatedDirective + " blocks " + e.blockedURI, e.blockedURI])))`,
      arguments: [{ type: "channel", value: { channel: "policy" } }],
      userContexts: [userContext],
    });
    if (before) await send("script.addPreloadScript", { functionDeclaration: `() => { if (/^https?:/.test(location.href)) { ${before}\n} }`, userContexts: [userContext] });
    // In a window of its own, since a page behind another draws nothing.
    const { context } = await opened(userContext);
    let found = [];
    const pending = new Set();
    heard.set(context, (method, of) => {
      const id = of.request?.request,
        url = of.request?.url;
      if (method === "log.entryAdded") {
        // What a policy blocks is told below, with its address.
        if (of.level !== "error" || /^Content-Security-Policy/.test(of.text)) return;
        const at = of.type === "javascript" && /^Cross-Origin Request Blocked.*? (https:\/\/[^\s)]+)/.exec(of.text)?.[1];
        found.push(["errors", String(of.text), at || undefined]);
      } else if (method === "script.message") {
        if (of.channel === "policy") found.push(["errors", ...JSON.parse(of.data.value)]);
      } else if (method === "network.beforeRequestSent") {
        pending.add(id);
        // Firefox names a socket by the https that opens it.
        const at = of.request.headers.some((one) => one.name.toLowerCase() === "sec-websocket-key") ? url.replace(/^http/, "ws") : url;
        if (isOther(at)) found.push(["hosts", at, at]);
      } else {
        pending.delete(id);
        if (isOther(url)) return;
        if (method === "network.responseCompleted" && of.response.status >= 400) found.push(["errors", `${url} is missing: ${of.response.status}`, url]);
        // What a page gives up by itself, or by going, is no fault.
        if (method === "network.fetchError" && of.errorText !== "NS_BINDING_ABORTED") found.push(["errors", `${url} is not loaded: ${of.errorText}`, url]);
      }
    });
    const ask = async (expression, sandbox) => {
      const { type, result, exceptionDetails } = await send("script.evaluate", { expression, awaitPromise: true, target: { context, sandbox } });
      if (type === "exception") throw new Error(exceptionDetails.text);
      return result.value;
    };
    for (const size of sizes) {
      const at = `${size.join("x")} in Firefox`;
      await send("browsingContext.setViewport", { context, viewport: { width: size[0], height: size[1] }, devicePixelRatio: 1 });
      pending.clear();
      found = [];
      await send("browsingContext.navigate", { context, url: new URL(name, base).href, wait: "complete" });
      for (let still = 0, tries = 0; still < 4 && tries < 60; tries++) {
        await wait(50);
        still = pending.size ? 0 : still + 1;
      }
      await ask(`document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => done(""))))`, "check");
      await wait(300);
      const wide = await ask(WIDE);
      if (wide) found.push(["width", wide]);
      const { data } = await send("browsingContext.captureScreenshot", { context });
      if (shots) writeFileSync(path.join(shots, file(name, `${called(size, sizes)}-firefox`)), Buffer.from(data, "base64"));
      if (await ask(`(async () => { ${PIXELS} const all = new Uint32Array((await pixels("${data}")).data.buffer); return all.every((one) => one === all[0]); })()`, "check")) found.push(["blank", "nothing to see"]);
      for (const [check, what, about] of found) say(name, check, at, what.split("\n")[0], about, "firefox");
    }
    heard.delete(context);
    await send("browser.removeUserContext", { userContext });
  };
  const left = [...pages];
  try {
    await Promise.all(
      Array.from({ length: TOGETHER }, async () => {
        for (let name; (name = left.shift()); ) await one(name).catch((error) => say(name, null, "Firefox", error.message));
      }),
    );
  } finally {
    await close();
  }
}

/** Says what went wrong since the last time, and what was asked of another host, each
 * with its whole address. */
function heard(page, base, how, say) {
  for (const problem of new Set(page.problems.splice(0))) say("errors", how, problem.split("\n")[0], page.about.get(problem));
  const others = page.asked.splice(0).filter((one) => !/^(data|blob|about):/.test(one) && new URL(one).host !== new URL(base).host);
  for (const one of new Set(others)) say("hosts", how, one, one);
}

const late = (ready) => new Error(`${ready}, which the rules have as ready, does not show within 10 s`);
/** Opens an address, and waits until what the rules name under `ready` can be seen. */
async function visit(page, url, ready, ms) {
  await page.go(url, ms);
  if (!ready) return;
  const there = `new Promise((done) => { const end = performance.now() + 10000, look = () => {
    if (document.querySelector(${JSON.stringify(ready)})?.checkVisibility({ visibilityProperty: true })) done(true);
    else if (performance.now() > end) done(false); else setTimeout(look, 50); }; look(); })`;
  if (!(await page.run(there))) throw late(ready);
}

async function atSizes(chrome, base, name, { sizes, before, webgl, ready, weight = {} }, say) {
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
    heard(page, base, at, say);
  }
  await page.close();
}

const WAYS = [
  ["forced colours", { "forced-colors": "active" }],
  ["dark scheme", { "prefers-color-scheme": "dark" }],
  ["light scheme", { "prefers-color-scheme": "light" }],
];

/** Takes the pictures of a page, which it holds still, and gives each to `keep`. It does so
 * in a page of its own, since what is held still is not what the checks are about. */
async function pictures(chrome, base, name, { sizes, before, ready, from }, keep) {
  const page = await open({ chrome });
  await page.send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: CLOCK(from) });
  if (before) await page.send("Page.addScriptToEvaluateOnNewDocument", { source: before });
  const url = new URL(name, base).href;
  let isEndless;
  const step = async () => {
    const goes = await page.run("__step(100)");
    // What it asked for is there before the clock goes on. A stream never is.
    if (!isEndless) isEndless = !(await page.quiet());
    return goes;
  };
  /** Lets two seconds pass, or less where nothing waits for them. */
  const rest = async () => {
    for (let i = 0, idle = 0; i < 20 && idle < 2; i++) idle = (await step()) ? 0 : idle + 1;
    await page.beside(HOLD);
  };
  const visited = async () => {
    isEndless = false;
    await page.go(url);
    const shows = `!!document.querySelector(${JSON.stringify(ready || "*")})?.checkVisibility({ visibilityProperty: true })`;
    for (let i = 0; ready && !(await page.run(shows)); i++) {
      if (i === 100) throw late(ready);
      await step();
      await wait(50);
    }
    await rest();
  };
  for (const size of sizes) {
    const [W, H] = size;
    await page.size(W, H, 1, W < 800);
    await visited();
    // One of the whole page would show what appears on the way down as it is before.
    for (let i = 0, more = true; more && i < 100; i++) {
      await page.beside(`async (top) => { scrollTo({ top, behavior: "instant" }); await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); }`, i * H);
      await page.quiet(2);
      await rest();
      await keep(page, file(name, `${called(size, sizes)}-${i + 1}`), `${W}x${H}`, i + 1);
      more = await page.beside(`() => scrollY + innerHeight < document.documentElement.scrollHeight - 1`);
    }
  }
  await page.size(1024, 768);
  for (const [how, settings] of WAYS) {
    await page.media(settings);
    await visited();
    await keep(page, file(name, how.replace(/ /g, "-")), how);
  }
  await page.media();
  await page.scripts(false);
  await page.go(url);
  await page.beside(HOLD);
  await keep(page, file(name, "no-scripts"), "no scripts");
  await page.close();
}

/** Keeps the pictures of a run, with a list of them, and holds them to those of another. */
function album(shots, against) {
  const list = path.join(shots, LIST);
  let was;
  if (against) {
    if (path.resolve(against) === path.resolve(shots)) throw new Wrong("--against and --shots are two folders");
    if (!existsSync(path.join(against, LIST))) throw new Wrong(`${against} has no ${LIST}: take its pictures with --shots of this program`);
    was = JSON.parse(readFileSync(path.join(against, LIST), "utf8"));
  }
  mkdirSync(shots, { recursive: true });
  rmSync(list, { force: true });
  const kept = {},
    differs = new Map();
  const note = (page, how, what) => differs.set(`${page} at ${how}`, [...(differs.get(`${page} at ${how}`) ?? []), what]);
  const screen = (number) => (number ? `screen ${number}` : "it");
  const keep = async (tab, name, page, how, number) => {
    if (kept[name]) throw new Error(`its picture ${name} has the name of one of ${kept[name][0]}`);
    kept[name] = [page, how, number];
    const now = await tab.shot(path.join(shots, name), { blank: true });
    const where = name.replace(/\.png$/, "-differs.png");
    rmSync(path.join(shots, where), { force: true });
    if (!was?.pictures[name]) return;
    const before = readFileSync(path.join(against, name));
    const found = before.equals(now) ? null : await tab.beside(COMPARE, before.toString("base64"), now.toString("base64"));
    if (!found) return;
    writeFileSync(path.join(shots, where), Buffer.from(found.picture, "base64"));
    const share = 100 * found.share;
    note(page, how, `${screen(number)} differs by ${share < 0.01 ? "less than 0.01" : share.toFixed(2)} %, see ${where}`);
  };
  /** Writes the list, and returns what differs, but nothing of the pages that `skips` names. */
  const end = (browser, skips) => {
    const system = `${browser} on ${process.platform} ${process.arch}`;
    writeFileSync(list, JSON.stringify({ system, pictures: kept }, null, 1) + "\n");
    if (!was) return [];
    if (was.system !== system) console.log(`the pictures in ${against} are of ${was.system}, and these of ${system}, which may draw otherwise`);
    const pagesOf = (all) => new Set(Object.values(all).map(([page]) => page));
    const [old, now] = [pagesOf(was.pictures), pagesOf(kept)],
      whole = new Set();
    for (const [all, others, pages, what] of [[kept, was.pictures, old, "new"], [was.pictures, kept, now, "gone"]]) {
      for (const [name, [page, how, number]] of Object.entries(all)) {
        if (others[name] || skips(page)) continue;
        if (!pages.has(page)) whole.add(`${page}: against: the page is ${what}`);
        else note(page, how, `${screen(number)} is ${what}`);
      }
    }
    return [...whole, ...[...differs].map(([at, all]) => `${at}: against: ${all.join("; ")}`)];
  };
  return { keep, end };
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

async function asOthers(chrome, base, name, { before, ready, contrast: asked }, say) {
  const page = await open({ chrome, W: 1024, H: 768 });
  if (before) await page.send("Page.addScriptToEvaluateOnNewDocument", { source: before });
  const url = new URL(name, base).href;
  const seen = async (check, how) => {
    await page.shot().catch((error) => {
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
  for (const [how, settings] of WAYS) {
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
    if (["--webkit", "--firefox", "--complete"].includes(words[0])) {
      options[words.shift().slice(2)] = true;
      continue;
    }
    const [name, value] = words.splice(0, 2);
    if (!["--rules", "--shots", "--against", "--before"].includes(name) || !value) throw new Wrong(`no option ${name}, or it needs a value`);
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
  if (options.against && !options.shots) throw new Wrong("--against needs --shots, for the pictures of this run");
  if (options.firefox) firefox();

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

  const book = options.shots && album(options.shots, options.against);
  // A session at a server ends by the real date.
  const how = { ...rules, shots: options.shots, before, from: address ? null : DATE };
  const web = address ? { url: address.href, close() {} } : await serve(site);
  const chrome = await launch(rules.webgl ? { flags: soft, limit: 60000 } : {});
  const found = new Set(),
    used = new Set(),
    unfinished = new Set();
  const broke = (name, error) => {
    found.add(`${name}: ${error.message}`);
    unfinished.add(name);
  };
  // `at` is the address that a problem is about. One without is nobody else's.
  const tell = (name, check, how, what, at, browser = "chrome") => {
    if (!check) return broke(name, new Error(`${how}: ${what}`));
    const there = URL.canParse(at) ? new URL(at) : null;
    // The site has another port each time.
    const text = what.replaceAll(new URL(web.url).origin + "/", "/");
    const fits = (rule) =>
      (!rule.host || (there?.protocol === "https:" && there.host === rule.host)) && (!rule.message || text.includes(rule.message)) && (!rule.browser || rule.browser === browser);
    const one = rules.allow.find((rule) => rule.check === check && under(name, rule.page) && fits(rule));
    if (one) used.add(one);
    else found.add(`${name} at ${how}: ${check}: ${text.length > 300 ? text.slice(0, 300) + "…" : text}`);
  };
  const jobs = pages.flatMap((name) => {
    const say = (...problem) => tell(name, ...problem);
    return [
      () => atSizes(chrome, web.url, name, how, say),
      () => asOthers(chrome, web.url, name, how, say),
    ].map((job) => () => job().catch((error) => broke(name, error)));
  });
  if (book) jobs.push(...pages.map((name) => () => pictures(chrome, web.url, name, how, (tab, ...of) => book.keep(tab, of[0], name, ...of.slice(1))).catch((error) => broke(name, error))));
  // Of what another tool wrote, one page tells whether it works where it was put.
  const samples = named.length ? [] : rules.leave.map((one) => all.find((page) => under(page, one))).filter(Boolean);
  for (const name of new Set(samples)) {
    const say = (check, ...problem) => ["errors", "hosts", "blank"].includes(check) && tell(name, check, ...problem);
    const job = () => atSizes(chrome, web.url, name, { sizes: rules.sizes.slice(0, 1), before, webgl: rules.webgl }, say);
    jobs.push(() => job().catch((error) => broke(name, error)));
  }
  let version;
  try {
    version = (await chrome.send("Browser.getVersion")).product;
    // They are waited for below, whatever becomes of the rest.
    const others = [options.webkit && inWebkit, options.firefox && inFirefox].filter(Boolean).map((tries) =>
      tries(web.url, pages, how, tell).catch((error) => {
        found.add(error.message);
        for (const name of pages) unfinished.add(name);
      }),
    );
    await Promise.all(
      Array.from({ length: Math.min(10, cpus().length) }, async () => {
        for (let job; (job = jobs.shift()); ) await job();
      }),
    );
    await Promise.all(others);
  } finally {
    await chrome.close();
    web.close();
  }
  for (const one of book?.end(version, (page) => unfinished.has(page) || (named.length > 0 && !named.includes(page))) ?? []) found.add(one);
  if (!named.length) {
    // Of a page that wasn't tried to its end, nobody knows what it needs, nor of a browser
    // that wasn't tried.
    const known = (one) => ![...unfinished].some((name) => under(name, one.page)) && (!one.browser || one.browser === "chrome" || options[one.browser]);
    const only = (one) => [one.host && ` of ${one.host}`, one.message && ` with ${JSON.stringify(one.message)}`, one.browser && ` in ${one.browser}`].filter(Boolean).join("");
    for (const one of rules.allow) if (!used.has(one) && known(one)) found.add(`${one.page}: nothing needs its exception for ${one.check}${only(one)}`);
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

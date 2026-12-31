// A headless Chrome over its debugging protocol, and a small server for files,
// for checks of pages and tools that draw them. Needs Node.js 22 or later and
// Chrome or Chromium: CHROME names the program where it is not found.
//
//   import { open, serve } from "./chrome.mjs";
//   const web = await serve("public"), page = await open();
//   await page.go(web.url);
//   console.log(await page.run("document.title"), page.problems);
//   await page.close(); web.close();
//
// Chrome reaches only this machine, whatever a page asks for, and never uses the
// graphics processor: it has no 3D, or with the flags `soft` draws it in software,
// which makes every page several times slower.
import { spawn } from "node:child_process";
import { accessSync, createReadStream, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

export const soft = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
export const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".avif": "image/avif",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".webmanifest": "application/manifest+json",
};

/** Serves the first of the folders that has the file, on a free port. Any other
 * path gets the site's 404.html, where there is one. */
export async function serve(...folders) {
  const find = (name) => {
    for (const folder of folders) {
      const file = path.join(folder, name);
      if (!path.resolve(file).startsWith(path.resolve(folder))) continue;
      const found = statSync(file, { throwIfNoEntry: false });
      if (found?.isFile()) return { file, size: found.size };
    }
  };
  const server = http.createServer((ask, answer) => {
    let name;
    try {
      name = path.normalize(decodeURIComponent(ask.url.split("?")[0])).replace(/[\\/]$/, "/index.html");
    } catch {
      return answer.writeHead(400).end();
    }
    const found = find(name);
    if (!found) {
      const page = find("/404.html");
      answer.writeHead(404, { "Content-Type": TYPES[".html"] });
      return page ? createReadStream(page.file).pipe(answer) : answer.end();
    }
    const head = {
      "Content-Type": TYPES[path.extname(name).toLowerCase()] || "application/octet-stream",
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
    };
    const part = /^bytes=(\d+)-(\d*)$/.exec(ask.headers.range || "");
    const from = part ? +part[1] : 0;
    const to = Math.min(part?.[2] ? +part[2] : Infinity, found.size - 1);
    if (part && from > to) return answer.writeHead(416, { "Content-Range": `bytes */${found.size}` }).end();
    if (part) head["Content-Range"] = `bytes ${from}-${to}/${found.size}`;
    answer.writeHead(part ? 206 : 200, { ...head, "Content-Length": Math.max(to - from + 1, 0) });
    if (ask.method === "HEAD" || !found.size) return answer.end();
    createReadStream(found.file, { start: from, end: to }).pipe(answer);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${server.address().port}/`,
    close: () => (server.close(), server.closeAllConnections()),
  };
}

export function program() {
  if (process.env.CHROME) return process.env.CHROME;
  const places = {
    darwin: [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ],
    win32: ["ProgramFiles", "ProgramFiles(x86)", "LocalAppData"]
      .filter((one) => process.env[one])
      .map((one) => path.join(process.env[one], "Google/Chrome/Application/chrome.exe")),
  }[process.platform] ?? [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  for (const place of places) {
    try {
      accessSync(place);
      return place;
    } catch {}
  }
  throw new Error("no Chrome is installed; CHROME names one that is elsewhere");
}

/** Starts a Chrome of its own, with a new profile. `open` gives a page of it. `limit` is
 * how many ms Chrome may take for one answer, such as a picture, and a page to load. */
export async function launch({ flags = ["--disable-3d-apis"], limit = 20000 } = {}) {
  const profile = mkdtempSync(path.join(tmpdir(), "pages-"));
  const chrome = spawn(
    program(),
    [
      "--headless=new",
      ...flags,
      "--hide-scrollbars",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-sync",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      // No name is ever looked up, and no other address reached.
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost",
      // A container has no place for Chrome's own sandbox.
      ...(process.env.CHROME_NO_SANDBOX ? ["--no-sandbox"] : []),
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    {
      stdio: ["ignore", "ignore", "pipe"],
      // Its reports of crashes would be with those of whoever runs this, and sent where
      // they agreed to that.
      env: { ...process.env, BREAKPAD_DUMP_LOCATION: profile },
    },
  );
  // Not "close", which waits for all that has its output, and that may be a program
  // which Chrome started and which outlives it.
  const gone = new Promise((done) => chrome.once("exit", done));
  // Chrome writes its profile until it has ended.
  const remove = () => {
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {}
  };
  const end = () => (chrome.kill("SIGKILL"), remove());
  process.on("exit", end);
  const within = (promise, what) => {
    let timer;
    const late = new Promise((_, fail) => {
      timer = setTimeout(() => fail(new Error(`${what}: no answer in ${limit / 1000} s`)), limit);
    });
    return Promise.race([promise, late]).finally(() => clearTimeout(timer));
  };

  const address = await within(
    new Promise((done, fail) => {
      let said = "";
      chrome.stderr.on("data", (part) => {
        said = (said + part).slice(-100000);
        const found = /ws:\/\/\S+/.exec(said);
        if (found) done(found[0]);
      });
      chrome.once("error", fail);
      gone.then(() => fail(new Error(`Chrome did not start: ${said.slice(-600)}`)));
    }),
    "Chrome",
  );
  const socket = new WebSocket(address);
  await within(new Promise((done, fail) => ((socket.onopen = done), (socket.onerror = fail))), "Chrome");
  let last = 0;
  const waiting = new Map(),
    heard = new Map();
  socket.onmessage = ({ data }) => {
    const said = JSON.parse(data);
    if (!said.id) return heard.get(said.sessionId)?.(said.method, said.params);
    const { done, fail, method } = waiting.get(said.id) ?? {};
    waiting.delete(said.id);
    if (said.error) fail?.(new Error(`${method}: ${said.error.message}`));
    else done?.(said.result);
  };
  socket.onclose = () => {
    for (const { fail, method } of waiting.values()) fail(new Error(`${method}: Chrome ended`));
    waiting.clear();
  };
  const send = (method, params = {}, sessionId = undefined) =>
    within(
      new Promise((done, fail) => {
        waiting.set(++last, { done, fail, method });
        socket.send(JSON.stringify({ id: last, method, params, sessionId }));
      }),
      method,
    );

  const close = async () => {
    socket.close();
    chrome.kill();
    const slow = setTimeout(() => chrome.kill("SIGKILL"), 3000);
    await gone;
    clearTimeout(slow);
    chrome.stderr.destroy();
    process.off("exit", end);
    remove();
  };
  return { send, heard, close, limit };
}

/** For the text of a function that runs `beside` a page: `pixels` reads a picture. */
export const PIXELS = `const pixels = async (data) => {
  const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (one) => one.charCodeAt(0))]));
  const pen = new OffscreenCanvas(picture.width, picture.height).getContext("2d");
  pen.drawImage(picture, 0, 0);
  return pen.getImageData(0, 0, picture.width, picture.height);
};`;

/** For a script in a page: waits until what moves has come to rest, for two seconds at
 * most, and not for what takes longer. */
export const REST = `for (const end = performance.now() + 2000; performance.now() < end; ) {
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const left = (a) => (a.effect?.getComputedTiming().endTime - a.currentTime) / (a.playbackRate || 1);
  if (!document.getAnimations().some((a) => a.playState === "running" && left(a) <= end - performance.now())) break;
}`;

/** The settings of the system that a page starts with. */
const PLAIN = {
  "prefers-color-scheme": "light",
  "prefers-reduced-motion": "no-preference",
  "prefers-contrast": "no-preference",
  "forced-colors": "none",
};

/** Opens a page. It has a Chrome of its own unless it is given one of `launch`,
 * and in it a store of its own, so that pages don't see each other. */
export async function open({ chrome, flags, limit, W = 1440, H = 813, dpr = 1, mobile = false } = {}) {
  const browser = chrome ?? (await launch({ flags, limit }));
  // How long a page may take to load, which is as long as an answer.
  const limits = browser.limit;
  const { browserContextId } = await browser.send("Target.createBrowserContext");
  // In a window of its own: a page behind another draws nothing, and waits.
  const { targetId } = await browser.send("Target.createTarget", {
    url: "about:blank",
    browserContextId,
    newWindow: true,
  });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (method, params) => browser.send(method, params, sessionId);

  /** What went wrong on the page: errors of scripts, what could not be loaded
   * and what its own policy blocked. `about` has the address of what could not be
   * loaded or was blocked, by the problem. `asked` has every address it asked for,
   * and `weight` what came over the network since the last `go`. */
  const problems = [],
    about = new Map(),
    asked = [],
    weight = { requests: 0, bytes: 0 };
  const pending = new Set(),
    kinds = new Map();
  const own = (id, url) => (kinds.get(id) ?? "Other") === "Other" && /^https?:\/\/[^/]+\/favicon\.ico$/.test(url ?? "");
  let loaded = () => {},
    live = true;
  browser.heard.set(sessionId, (method, of) => {
    if (method === "Runtime.exceptionThrown") {
      const { exception, text } = of.exceptionDetails;
      problems.push(exception?.description || text);
    } else if (method === "Runtime.consoleAPICalled" && (of.type === "error" || of.type === "assert")) {
      problems.push(of.args.map((one) => one.description ?? String(one.value)).join(" "));
    } else if (method === "Log.entryAdded" && of.entry.level === "error") {
      // Now and then Chrome asks for this on its own, and not always before it tells
      // of the failure. An icon that a page names is for files.py to find.
      if (own(of.entry.networkRequestId, of.entry.url)) return;
      const problem = `${of.entry.text} ${of.entry.url || ""}`.trim();
      problems.push(problem);
      // Of what was blocked, the address of the entry is that of the page.
      const at = of.entry.networkRequestId ? of.entry.url : /'([a-z]+:\/\/[^']+)'/i.exec(of.entry.text)?.[1];
      if (at) about.set(problem, at);
    } else if (method === "Network.requestWillBeSent") {
      asked.push(of.request.url);
      pending.add(of.requestId);
      kinds.set(of.requestId, of.type);
      if (/^https?:/.test(of.request.url) && !own(of.requestId, of.request.url)) weight.requests++;
    } else if (method === "Network.webSocketCreated") {
      asked.push(of.url);
    } else if (method === "Network.loadingFinished" || method === "Network.loadingFailed") {
      pending.delete(of.requestId);
      weight.bytes += of.encodedDataLength ?? 0;
    } else if (method === "Page.loadEventFired") {
      loaded();
    }
  });

  const run = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const size = (width, height, deviceScaleFactor = dpr, as = mobile) =>
    send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile: as });
  /** Goes to an address, and waits until the page has loaded, its fonts are there
   * and it has asked for nothing for a while; and then `more` ms. */
  const go = async (url, more = 0) => {
    pending.clear();
    weight.requests = weight.bytes = 0;
    let timer;
    const over = new Promise((done, fail) => {
      loaded = done;
      timer = setTimeout(() => fail(new Error(`${url} did not load in ${limits / 1000} s`)), limits);
    });
    over.catch(() => {});
    try {
      const { errorText } = await send("Page.navigate", { url });
      if (errorText) throw new Error(`${url}: ${errorText}`);
      await over;
    } finally {
      clearTimeout(timer);
    }
    await quiet(4);
    // Without scripts nothing on the page can say when it is ready.
    if (live) await beside("() => document.fonts.ready.then(() => new Promise((done) => requestAnimationFrame(() => done())))");
    else await wait(200);
    await wait(more);
  };
  /** Waits until the page has asked for nothing `times` times in a row, 50 ms apart. A film
   * or a stream may never end, so this ends after 3 s in any case, and returns whether the
   * page was quiet. */
  const quiet = async (times = 1) => {
    let still = 0;
    for (let tries = 0; still < times && tries < 60; tries++) {
      if (tries || times > 1) await wait(50);
      still = pending.size ? 0 : still + 1;
    }
    return still >= times;
  };
  const mouse = (type, x, y, buttons = 0) =>
    send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1, buttons });
  const key = async (name, code, text) => {
    for (const type of ["keyDown", "keyUp"]) {
      await send("Input.dispatchKeyEvent", {
        type,
        key: name,
        code: name === " " ? "Space" : name,
        text: type === "keyDown" ? text : undefined,
        windowsVirtualKeyCode: code,
      });
    }
  };
  /** The page as it would be for someone with these settings of the system, such
   * as { "prefers-reduced-motion": "reduce" }. An empty one takes them back, to those
   * of `PLAIN`: what a page shows never depends on the machine that tries it. */
  const media = (settings = {}) =>
    send("Emulation.setEmulatedMedia", {
      features: Object.entries({ ...PLAIN, ...settings }).map(([name, value]) => ({ name, value })),
    });
  const scripts = (on) => {
    live = on;
    return send("Emulation.setScriptExecutionDisabled", { value: !on });
  };
  /** Takes a picture into a file, of the whole page if asked. A blank one, all of
   * one colour, is an error, unless `blank` allows it. */
  const shot = async (file, { whole = false, blank = false } = {}) => {
    const taken = await send("Page.captureScreenshot", { format: "png", optimizeForSpeed: !file, captureBeyondViewport: whole, ...(whole && { clip: await full() }) });
    const picture = Buffer.from(taken.data, "base64");
    if (file) writeFileSync(file, picture);
    if (!blank && (await oneColour(taken.data))) throw new Error(`the picture of ${await run("location.href")} is blank`);
    return picture;
  };
  const full = async () => {
    const { cssContentSize: at } = await send("Page.getLayoutMetrics");
    return { x: 0, y: 0, width: at.width, height: Math.min(at.height, 16000), scale: 1 };
  };
  /** Runs a function of its text and values, beside the page: in a world of its
   * own, which the page's policy does not bind, such as to look at a picture. */
  const beside = async (functionDeclaration, ...values) => {
    const { frameTree } = await send("Page.getFrameTree");
    const { executionContextId } = await send("Page.createIsolatedWorld", { frameId: frameTree.frame.id });
    const { result, exceptionDetails } = await send("Runtime.callFunctionOn", {
      executionContextId,
      awaitPromise: true,
      returnByValue: true,
      arguments: values.map((value) => ({ value })),
      functionDeclaration,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const oneColour = (data) =>
    beside(
      `async (data) => {
        ${PIXELS}
        const seen = new Uint32Array((await pixels(data)).data.buffer);
        return seen.every((one) => one === seen[0]);
      }`,
      data,
    );
  /** Goes down the page a screen at a time, and calls `see` with the number of each
   * once what appears there has come to rest; then goes back to the top. With a
   * `step` below 1 the screens overlap, so that what a bar at the top covers in one
   * is free in another. */
  const screens = async (see, step = 1) => {
    const height = Math.round((await run("innerHeight")) * step);
    for (let i = 0; i < 100; i++) {
      // Beside the page, whose own clock may be held still.
      const more = await beside(
        `async (top) => {
          scrollTo({ top, behavior: "instant" });
          ${REST}
          return scrollY + innerHeight < document.documentElement.scrollHeight - 1;
        }`,
        i * height,
      );
      await see(i + 1);
      if (!more) break;
    }
    await run(`scrollTo({ top: 0, behavior: "instant" })`);
  };

  for (const part of ["Runtime", "Log", "Page", "Network"]) await send(`${part}.enable`);
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await media();
  await size(W, H);
  return {
    send,
    run,
    size,
    go,
    quiet,
    key,
    media,
    scripts,
    shot,
    beside,
    screens,
    problems,
    about,
    asked,
    weight,
    /** The page as another system would have it: Chrome's name for itself, and how many
     * fingers its screen knows. Both hold from the next `go`. */
    system: async (userAgent, touches = 0) => {
      await send("Emulation.setUserAgentOverride", { userAgent });
      await send("Emulation.setTouchEmulationEnabled", { enabled: touches > 0, maxTouchPoints: touches || 1 });
    },
    /** Lets no address load that has one of these in it, `*` standing for anything; none
     * lets all load again. */
    block: (...urls) => send("Network.setBlockedURLs", { urls }),
    /** Drags a finger, on a page that knows one, by `mobile` and `system`. */
    swipe: async (x, y, by, steps = 10) => {
      const finger = (type, at) =>
        send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: at, y }] });
      await finger("touchStart", x);
      for (let i = 1; i <= steps; i++) {
        await finger("touchMove", x + (by * i) / steps);
        await wait(16);
      }
      await finger("touchEnd");
    },
    click: async (x, y) => (await mouse("mousePressed", x, y, 1), await mouse("mouseReleased", x, y)),
    drag: async (x, y, by, steps = 10) => {
      await mouse("mousePressed", x, y, 1);
      for (let i = 1; i <= steps; i++) {
        await mouse("mouseMoved", x + (by * i) / steps, y, 1);
        await wait(16);
      }
      await mouse("mouseReleased", x + by, y);
    },
    close: async () => {
      browser.heard.delete(sessionId);
      if (chrome) await browser.send("Target.disposeBrowserContext", { browserContextId });
      else await browser.close();
    },
  };
}

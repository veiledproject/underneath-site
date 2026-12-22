#!/usr/bin/env python3
"""Checks every page of the built site before it is published.

Build the site with `zola build`, then run from the repository's root,
with Python 3.9 or later and nothing else:

    python3 checks/check.py [public]

It reads the files of the built site (`public/` unless another folder is
given) and opens no connection. For each HTML file it checks that:

- the elements are closed in order and no id is used twice;
- every link to an anchor on the same page names an id that exists;
- every relative link names a file or folder that exists in the built site,
  and so does everything the page loads;
- nothing is loaded from another host: no script, style, image, font,
  frame or icon by URL, no CSS url() or @import outside the page, and no
  script that fetches anything;
- its Content-Security-Policy lets the browser load nothing by default;
- the page declares its language and has a title;
- nothing of a template is left unfilled: no `{{`, `{%` or `{#`.

It also reads every CSS and JavaScript file and web manifest: no stylesheet
loads from another host by url() or @import, no script fetches anything,
and every file that one of them names exists.

A folder listed in `checks/generated.txt`, one path of the built site per
line, holds pages another tool wrote, such as an API reference. Its pages
are checked only for what they load: the rest is the generating tool's.

It exits with status 1 and lists the problems if any check fails.
"""

import json
import pathlib
import re
import sys
from html.parser import HTMLParser
from urllib.parse import urlsplit

ROOT = pathlib.Path(__file__).resolve().parent.parent
GENERATED = ROOT / "checks" / "generated.txt"
UNFILLED = re.compile(r"\{[{%#]")

# Elements that have no closing tag, in HTML and in inline SVG.
VOID = {
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
    "meta", "source", "track", "wbr",
    "circle", "ellipse", "line", "path", "polygon", "polyline", "rect",
    "stop", "use", "mpath", "animate", "animatemotion",
}

# Attributes through which a browser loads something on its own.
LOADS = {"src", "srcset", "imagesrcset", "poster", "data", "background"}

FETCHES = re.compile(r"\b(fetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|import\s*\()")


class Page(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.open = []
        self.ids = []
        self.links = []
        self.loads = []
        self.problems = []
        self.lang = False
        self.title = False
        self.policy = ""
        self.in_script = False
        self.in_style = False
        self.scripts = []
        self.styles = []

    def handle_starttag(self, tag, attrs):
        self._element(tag, dict(attrs))
        if tag not in VOID:
            self.open.append((tag, self.getpos()))

    def handle_startendtag(self, tag, attrs):
        self._element(tag, dict(attrs))

    def _element(self, tag, attrs):
        if tag == "html" and attrs.get("lang"):
            self.lang = True
        if tag == "title":
            self.title = True
        if tag == "meta" and (attrs.get("http-equiv") or "").lower() == "content-security-policy":
            self.policy = attrs.get("content") or ""
        if "id" in attrs:
            self.ids.append(attrs["id"])
        for name in LOADS & attrs.keys():
            value = attrs[name] or ""
            # A set of images names each with its width: "a.png 1x, b.png 2x".
            for url in re.findall(r"(\S+)(?:\s+[^,]+)?(?:,|$)", value) if name.endswith("srcset") else [value]:
                self.loads.append((tag, name, url))
        # A canonical or alternate link names an address; it loads nothing.
        if tag == "link" and attrs.get("href") and attrs.get("rel") not in ("canonical", "alternate"):
            self.loads.append((tag, "href", attrs["href"]))
        if tag == "a" and attrs.get("href") is not None:
            self.links.append((attrs["href"], self.getpos()))
        if tag in ("use", "mpath"):
            ref = attrs.get("href") or attrs.get("xlink:href") or ""
            self.loads.append((tag, "href", ref))
        self.in_script = tag == "script"
        self.in_style = tag == "style"
        if "style" in attrs:
            self.styles.append(attrs["style"])

    def handle_endtag(self, tag):
        if tag in VOID:
            return
        self.in_script = self.in_style = False
        if self.open and self.open[-1][0] == tag:
            self.open.pop()
            return
        line = self.getpos()[0]
        self.problems.append(f"line {line}: </{tag}> does not close the open <{self.open[-1][0] if self.open else 'nothing'}>")

    def handle_data(self, data):
        if self.in_script:
            self.scripts.append(data)
        elif self.in_style:
            self.styles.append(data)


def external(url):
    """Whether a URL reaches another host. Data URLs and fragments do not."""
    url = url.strip()
    if not url or url.startswith(("#", "data:")):
        return False
    parts = urlsplit(url)
    return bool(parts.scheme or parts.netloc) or url.startswith("//")


def missing(url, base):
    """Whether a URL names a file of this site that is not there. `base` is
    the file that holds the URL."""
    url = url.strip()
    ref = urlsplit(url).path
    if not ref or external(url) or url.startswith("data:"):
        return False
    return not (SITE / ref.lstrip("/") if ref.startswith("/") else base.parent / ref).exists()


def css_problems(css, path, inline):
    """What a stylesheet loads from another host, or in vain. A page's own
    styles import nothing; a stylesheet file may import one of the site's."""
    problems = []
    for url in re.findall(r"url\(\s*['\"]?([^'\")]+)", css):
        if external(url):
            problems.append(f"CSS url() loads from another host: {url[:80]}")
        elif missing(url, path):
            problems.append(f"CSS url() names no file in the built site: {url[:80]}")
    if inline and "@import" in css:
        problems.append("CSS uses @import")
    for url in re.findall(r"@import\s+(?:url\(\s*)?['\"]?([^'\")\s;]+)", css):
        if external(url):
            problems.append(f"CSS @import loads from another host: {url[:80]}")
        elif missing(url, path):
            problems.append(f"CSS @import names no file in the built site: {url[:80]}")
    return problems


def script_problems(script, path):
    problems = [f"a script fetches with {found.strip()}" for found in FETCHES.findall(script)]
    for url in re.findall(r"""["'](/[\w./-]+\.\w+)["']""", script):
        if missing(url, path):
            problems.append(f"a script names no file in the built site: {url}")
    return problems


def check(path, generated=False):
    text = path.read_text(encoding="utf-8")
    page = Page()
    page.feed(text)
    page.close()
    name = path.relative_to(SITE)
    problems = []
    for tag, attr, url in page.loads:
        if external(url):
            problems.append(f"<{tag} {attr}> loads from another host: {url[:80]}")
    for css in page.styles:
        problems += css_problems(css, path, inline=True)
    for script in page.scripts:
        problems += script_problems(script, path)
    if generated:
        return [f"{name}: {p}" for p in problems]

    problems += page.problems
    for tag, attr, url in page.loads:
        if missing(url, path):
            problems.append(f"<{tag} {attr}> names no file in the built site: {url[:80]}")
    if "default-src 'none'" not in page.policy:
        problems.append("no Content-Security-Policy with default-src 'none'")
    for tag, pos in page.open:
        problems.append(f"line {pos[0]}: <{tag}> is never closed")
    for dup in sorted({i for i in page.ids if page.ids.count(i) > 1}):
        problems.append(f'id "{dup}" is used more than once')
    if not page.lang:
        problems.append("<html> has no lang attribute")
    if not page.title:
        problems.append("the page has no <title>")

    for href, pos in page.links:
        if href.startswith("#"):
            if href != "#" and href[1:] not in page.ids:
                problems.append(f"line {pos[0]}: {href} names no id on the page")
        elif not external(href) and not href.startswith("mailto:"):
            if missing(href, path):
                problems.append(f"line {pos[0]}: {href} names no file in the built site")

    for line_no, line in enumerate(text.splitlines(), 1):
        if UNFILLED.search(line):
            problems.append(f"line {line_no}: a template marker is left unfilled")

    return [f"{name}: {p}" for p in problems]


def main():
    global SITE
    SITE = (ROOT / (sys.argv[1] if len(sys.argv) > 1 else "public")).resolve()
    if not SITE.is_dir():
        print(f"{SITE} does not exist: run `zola build` first")
        return 1
    generated = []
    if GENERATED.is_file():
        for line in GENERATED.read_text(encoding="utf-8").splitlines():
            if line.strip():
                generated.append((SITE / line.strip().strip("/")).resolve())

    def is_generated(path):
        return any(path == folder or folder in path.parents for folder in generated)

    pages = sorted(SITE.rglob("*.html"))
    problems = [p for page in pages for p in check(page, is_generated(page))]
    for path in sorted(SITE.rglob("*.css")):
        found = css_problems(path.read_text(encoding="utf-8"), path, inline=False)
        problems += [f"{path.relative_to(SITE)}: {p}" for p in found]
    for path in sorted(SITE.rglob("*.js")):
        found = script_problems(path.read_text(encoding="utf-8"), path)
        problems += [f"{path.relative_to(SITE)}: {p}" for p in found]
    for path in sorted(SITE.rglob("*.webmanifest")):
        icons = json.loads(path.read_text(encoding="utf-8")).get("icons", [])
        problems += [f"{path.relative_to(SITE)}: no icon {i['src']}" for i in icons if external(i["src"]) or missing(i["src"], path)]
    for problem in problems:
        print(problem)
    print(f"{len(pages)} pages checked, {len(problems)} problems")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())

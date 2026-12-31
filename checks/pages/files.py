#!/usr/bin/env python3
"""Checks every page of the built site before it is published.

Build the site, then run from the repository's root, with Python 3.9 or later
and nothing else:

    python3 checks/pages/files.py [--rules FILE] [--complete] [public]

It reads the files of the built site (`public/` unless another folder is
given) and opens no connection. For each HTML file it checks that:

- the elements are closed in order, no id is used twice and no attribute given twice;
- every link to an anchor, on the same page or on another of the site, names an
  id that exists;
- every relative link names a file or folder that exists in the built site,
  and so does everything the page loads, in the same case, since the server
  tells `Logo.svg` from `logo.svg` even where this machine does not;
- every image has an `alt`, which is empty where the image says nothing;
- nothing is loaded from another host: no script, style, image, font,
  frame or icon by URL, no CSS url(), image-set() or @import outside the
  page, no script that imports from there, takes an element's source from there
  or fetches anything, and no page that sends its reader there by itself;
- it has no <base>, which would change where every address leads;
- its Content-Security-Policy lets the browser load nothing by default, and
  otherwise only from the site itself. No script in the page runs unless the
  policy has its hash. `base-uri` and `form-action` have to be there, since
  `default-src` is not about them. Styles in the page are left to the site. A
  browser holds only what comes after the policy to it, and only where it is in
  the head, so nothing that loads or runs may come before it;
- the page declares its language and has a title;
- nothing of a template is left unfilled: no `{{`, `{%` or `{#`.

It also reads every CSS and JavaScript file and web manifest: no stylesheet
loads from another host by url() or @import, no script fetches anything,
and every file that one of them names exists.

What differs for a site is in `checks/pages/rules.json`, or in the FILE given,
which `browser.mjs` reads too. Every key is optional, and of these the rest
are for that one:

    { "site": "https://www.example.org",
      "leave": ["/api/"],
      "later": [{ "page": "/api/", "why": "built when the site is published" }],
      "allow": [{ "page": "/play/", "check": "loads", "why": "it fetches a file" }] }

`leave` names what another tool wrote, such as an API reference. Its pages are
checked only for what they load: the rest is the generating tool's. `later`
names what may not be there yet, and links to it are not followed then. With
`--complete` it excuses nothing: use that where the site is published.

An exception holds for a page and everything below it, or with `=` before it, as
`=/`, for that page alone, and is an error once nothing needs it. The checks here are
`loads`, `policy`, `metadata`, and `form` for everything else. One for `loads` may name
a `host` as well, such as "fonts.example.org": it then excuses what is loaded from
there by https, and nothing else.

With `site`, the address that the site is published at, search engines and
whoever shares a link are thought of as well:

- each page has a description and names its own address as the canonical one;
- a picture for shared links is one of the site's, by its whole address, and
  has the size that the page gives;
- `sitemap.xml` lists every page and nothing else, but for `404.html` and pages
  that ask not to be found, which need all the rest, and `robots.txt` names it;
- the links in `llms.txt`, if there is one, lead somewhere.

It exits with status 1 and lists the problems if any check fails, and with 2
where the rules can't be read.
"""

import functools
import json
import os
import pathlib
import re
import struct
import sys
import xml.etree.ElementTree
from html.parser import HTMLParser
from urllib.parse import unquote, urlsplit

ROOT = pathlib.Path.cwd()
CHECKS = ("loads", "policy", "metadata", "form")
# Those of browser.mjs, which has the same rules.
ITS_CHECKS = ("errors", "hosts", "width", "moves", "blank", "weight", "scripts", "motion",
              "colours", "contrast", "focus", "fonts")
# Those whose exception may be for one host.
OF_A_HOST = ("loads", "hosts", "errors")
KEYS = {"site": str, "leave": list, "later": list, "allow": list, "sizes": list, "weight": dict,
        "webgl": bool, "contrast": dict, "ready": str}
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
# Those of a drawing that may name one with url(), as a stylesheet does.
DRAWN = {"fill", "stroke", "filter", "mask", "clip-path", "cursor", "marker", "marker-start", "marker-mid", "marker-end"}

# What another host can be loaded by: a static import, or an export of its parts.
IMPORTS = re.compile(r"""\b(?:import|from)\s*["']((?i:https?:)?//[^"']+)""")
# A worker takes others by a call, which is no fetch where it names them.
WORKER_TAKES = re.compile(r"\bimportScripts\s*\(([^)]*)\)")
# A script, a picture or a frame that a script makes or changes.
SOURCES = re.compile(r"""(?:\.src\s*=|\bsetAttribute\(\s*["']src["']\s*,)\s*["'`]((?i:https?:)?//[^"'`]+)""")
# What the policy of a page may let a browser load from, beside nothing.
OWN = {"'self'"}
EMBEDDED = {"img-src", "font-src", "media-src"}
FETCHED = {
    "child-src", "connect-src", "font-src", "frame-src", "img-src", "manifest-src", "media-src", "object-src",
    "script-src", "script-src-attr", "script-src-elem", "style-src", "style-src-attr", "style-src-elem", "worker-src",
}
MAPPED = re.compile(r""":\s*"((?i:https?:)?//[^"]+)\"""")
HASH = re.compile(r"'sha(?:256|384|512)-[A-Za-z0-9+/_-]+={0,2}'")

FETCHES = re.compile(r"\b(fetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|import\s*\()")


def candidates(value):
    """The addresses in a set of images: "a.png, b.png 2x". What follows one, up to a comma,
    says when it is taken, and a comma right behind one ends it."""
    found, at = [], 0
    while part := re.compile(r"[\s,]*([^\s,]\S*)").match(value, at):
        url, at = part[1], part.end()
        found.append(url.rstrip(","))
        if not url.endswith(","):
            at = re.compile(r"(?:[^,(]|\([^)]*\)?)*").match(value, at).end()
    return found


def refreshed(content):
    """The address to which a refresh leads: "0; url=/a/", where `url=` may be left out."""
    part = re.match(r"[\s\d.]*[;,\s]\s*(?:url\s*=\s*)?(.*)", content, re.I | re.S)
    url = part[1].strip() if part else ""
    return url[1:].split(url[0])[0] if url[:1] in ("'", '"') else url


class Page(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.open = []
        self.ids = []
        self.links = []
        self.loads = []
        self.unread = []
        self.problems = []
        self.lang = False
        self.title = False
        self.policy = None
        # The first thing that a policy behind it does not hold.
        self.began = None
        self.metadata = {}
        self.canonical = None
        self.late = None
        self.in_script = False
        self.in_style = False
        self.scripts = []
        self.styles = []

    def handle_starttag(self, tag, attrs):
        self._element(tag, self._first(attrs))
        if tag not in VOID:
            self.open.append((tag, self.getpos()))

    def handle_startendtag(self, tag, attrs):
        self._element(tag, self._first(attrs))

    def _first(self, attrs):
        """The attributes by their names. Of two with one name a browser takes the first."""
        found = {}
        for name, value in attrs:
            if name in found:
                self.problems.append(f"line {self.getpos()[0]}: a second {name}, which a browser leaves out")
            found.setdefault(name, value)
        return found

    def _element(self, tag, attrs):
        if tag == "html" and attrs.get("lang"):
            self.lang = True
        if tag == "title":
            self.title = True
        if tag == "meta" and (attrs.get("http-equiv") or "").lower() == "content-security-policy":
            # Of two, both hold. That is a trap, and one is enough.
            if self.policy is not None:
                self.problems.append(f"line {self.getpos()[0]}: a second Content-Security-Policy")
            elif self.began:
                self.late = f"the policy at line {self.getpos()[0]} does not hold {self.began}, which comes before it"
            self.policy = attrs.get("content") or ""
        loaded = len(self.loads)
        if tag == "meta" and (attrs.get("http-equiv") or "").lower() == "refresh":
            url = refreshed(attrs.get("content") or "")
            if url:
                self.loads.append((tag, "refresh", url))
        if tag == "meta" and (attrs.get("name") or attrs.get("property")):
            self.metadata.setdefault((attrs.get("name") or attrs["property"]).lower(), attrs.get("content") or "")
        if tag == "link" and attrs.get("rel") == "canonical":
            self.canonical = attrs.get("href")
        if tag == "base":
            self.unread.append("<base> changes where every address leads, which nothing here follows")
        if "srcdoc" in attrs:
            self.unread.append(f"<{tag} srcdoc> is a page that nothing here reads")
        if tag == "img" and "alt" not in attrs:
            self.problems.append(f"line {self.getpos()[0]}: an image has no alt: {(attrs.get('src') or '')[:80]}")
        if "id" in attrs:
            self.ids.append(attrs["id"])
        for name in LOADS & attrs.keys():
            value = attrs[name] or ""
            for url in candidates(value) if name.endswith("srcset") else [value]:
                self.loads.append((tag, name, url))
        # A canonical or alternate link names an address; it loads nothing.
        if tag == "link" and attrs.get("href") and attrs.get("rel") not in ("canonical", "alternate"):
            self.loads.append((tag, "href", attrs["href"]))
        if tag == "a" and attrs.get("href") is not None:
            self.links.append((attrs["href"], self.getpos()))
        if tag in ("use", "mpath", "image", "feimage", "textpath") or (tag == "script" and "src" not in attrs and {"href", "xlink:href"} & attrs.keys()):
            ref = attrs.get("href") or attrs.get("xlink:href") or ""
            self.loads.append((tag, "href", ref))
        if not self.began and (len(self.loads) > loaded or tag not in ("html", "head", "title", "meta", "link", "base")):
            self.began = f"<{tag}> at line {self.getpos()[0]}"
        self.in_script = tag == "script"
        self.in_style = tag == "style"
        self.styles += [attrs[name] for name in ("style", *sorted(DRAWN)) if attrs.get(name)]
        # What runs at an event, such as `onclick`.
        self.scripts += [value for name, value in attrs.items() if name.startswith("on") and value]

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
        elif data.strip() and not self.began and not (self.open and self.open[-1][0] == "title"):
            self.began = f"the text at line {self.getpos()[0]}"


def external(url):
    """Whether a URL reaches another host. Data URLs and fragments do not."""
    # A browser reads both strokes alike.
    url = url.strip().replace("\\", "/")
    if not url or url.startswith("#") or url[:5].lower() == "data:":
        return False
    try:
        parts = urlsplit(url)
    except ValueError:
        return True
    return bool(parts.scheme or parts.netloc) or url.startswith("//")


def missing(url, base):
    """Whether a URL names a file of this site that is not there. `base` is
    the file that holds the URL."""
    if external(url) or url.strip()[:5].lower() == "data:" or not urlsplit(url.strip()).path:
        return False
    return not exists(place(url, base))


def place(url, base):
    """The path in the site that a relative URL names."""
    ref = unquote(urlsplit(url.strip()).path)
    return pathlib.Path(os.path.normpath(SITE / ref.lstrip("/") if ref.startswith("/") else base.parent / ref))


@functools.lru_cache(maxsize=None)
def names(folder):
    return frozenset(os.listdir(folder)) if folder.is_dir() else frozenset()


def exists(path):
    """Whether a path is in the site, in the same case."""
    if path == SITE:
        return True
    return SITE in path.parents and path.name in names(path.parent) and exists(path.parent)


@functools.lru_cache(maxsize=None)
def ids(path):
    page = Page()
    page.feed(path.read_text(encoding="utf-8"))
    return frozenset(page.ids)


def hides(path):
    """Whether a page asks search engines to leave it out."""
    page = Page()
    page.feed(path.read_text(encoding="utf-8"))
    return "noindex" in page.metadata.get("robots", "")


def css_problems(css, path, inline):
    """What a stylesheet loads from another host, or in vain. A page's own
    styles import nothing; a stylesheet file may import one of the site's. Names in CSS are
    the same in capitals."""
    problems = []
    for url in re.findall(r"url\(\s*['\"]?([^'\")]+)", css, re.I):
        if external(url):
            problems.append(f"CSS url() loads from another host: {url[:80]}")
        elif missing(url, path):
            problems.append(f"CSS url() names no file in the built site: {url[:80]}")
    # A set of images may name each without url().
    for one in re.findall(r"image-set\(((?:[^()]|\([^()]*\))*)\)", css, re.I):
        for url in re.findall(r"""(?<!url\()(?<!type\()["']([^"']+)["']""", one, re.I):
            if external(url):
                problems.append(f"CSS image-set() loads from another host: {url[:80]}")
            elif missing(url, path):
                problems.append(f"CSS image-set() names no file in the built site: {url[:80]}")
    if inline and "@import" in css.lower():
        problems.append("CSS uses @import")
    # A tool that makes it smaller leaves no space before the address.
    for url in re.findall(r"@import(?:\s|/\*.*?\*/)*(?:url\(\s*)?['\"]?([^'\")\s;]+)", css, re.I | re.S):
        if external(url):
            problems.append(f"CSS @import loads from another host: {url[:80]}")
        elif missing(url, path):
            problems.append(f"CSS @import names no file in the built site: {url[:80]}")
    return problems


def script_problems(script, path):
    # What writes JSON may put a stroke before each other one.
    script = script.replace("\\/", "/")
    problems = [f"a script fetches with {found.strip()}" for found in FETCHES.findall(script)]
    problems += [f"a script imports from another host: {url[:80]}" for url in IMPORTS.findall(script)]
    problems += [f"a script takes a source from another host: {url[:80]}" for url in SOURCES.findall(script)]
    for taken in WORKER_TAKES.findall(script):
        urls = re.findall(r"""["'`]([^"'`]+)["'`]""", taken)
        problems += [f"a script imports from another host: {url[:80]}" for url in urls if external(url)]
        problems += [f"a script names no file in the built site: {url[:80]}" for url in urls if missing(url, path)]
        if re.sub(r"""["'`][^"'`$]+["'`]|[\s,]""", "", taken):
            problems.append(f"a script fetches with importScripts({taken.strip()[:80]}), which names no file")
    # A map of imports gives the addresses of names.
    problems += [f"a map of imports leads to another host: {url[:80]}" for url in MAPPED.findall(script) if '"imports"' in script]
    for url in re.findall(r"""["'](/[\w./-]+\.\w+)["']""", script):
        if missing(url, path):
            problems.append(f"a script names no file in the built site: {url}")
    return problems


def policy_problems(policy):
    """What a policy lets a browser do that a site of files needs not."""
    if policy is None:
        return ["no Content-Security-Policy"]
    rules, problems = {}, []
    for part in policy.split(";"):
        name, *sources = part.split() or [""]
        name = name.lower()
        if name in rules:
            problems.append(f"the policy has {name} twice, and only the first holds")
        elif name:
            rules[name] = [one.lower() if one.lower() in ("'self'", "'none'") else one for one in sources]
    if rules.get("default-src") != ["'none'"]:
        problems.append("the Content-Security-Policy has no default-src 'none' alone")
    for name in ("base-uri", "form-action"):
        if rules.get(name) not in (["'none'"], ["'self'"]):
            problems.append(f"the policy has no {name} 'none' or 'self'")
    for name, sources in rules.items():
        if name in ("frame-ancestors", "report-uri", "sandbox"):
            problems.append(f"the policy has {name}, which a browser takes from the server alone")
        elif name not in FETCHED | {"default-src", "base-uri", "form-action", "upgrade-insecure-requests",
                                    "require-trusted-types-for", "trusted-types", "report-to"}:
            problems.append(f"the policy has {name}, which is no directive")
        if name not in FETCHED or sources == ["'none'"]:
            continue
        for source in sources:
            fits = source in OWN or (source in ("data:", "blob:") and name in EMBEDDED)
            if name.startswith("script-src"):
                fits = fits or HASH.fullmatch(source) or source == "'wasm-unsafe-eval'"
            if name.startswith("style-src"):
                fits = fits or HASH.fullmatch(source) or source == "'unsafe-inline'"
            if not fits:
                problems.append(f"the policy lets {name} be {source}")
    return problems


def size_of(path):
    """The width and height of a PNG, JPEG or WebP picture, or None."""
    data = path.read_bytes()
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return struct.unpack(">II", data[16:24])
    if data[:4] == b"RIFF" and data[8:16] == b"WEBPVP8X":
        return tuple(int.from_bytes(data[at:at + 3], "little") + 1 for at in (24, 27))
    if data[:4] == b"RIFF" and data[8:16] == b"WEBPVP8L":
        bits = int.from_bytes(data[21:25], "little")
        return (bits & 0x3FFF) + 1, (bits >> 14 & 0x3FFF) + 1
    if data[:4] == b"RIFF" and data[8:16] == b"WEBPVP8 ":
        return tuple(size & 0x3FFF for size in struct.unpack("<HH", data[26:30]))
    at = 2
    while data[:2] == b"\xff\xd8" and at + 9 < len(data) and data[at] == 0xFF:
        kind, length = data[at + 1], int.from_bytes(data[at + 2:at + 4], "big")
        if 0xC0 <= kind <= 0xCF and kind not in (0xC4, 0xC8, 0xCC):
            height, width = struct.unpack(">HH", data[at + 5:at + 9])
            return width, height
        at += 2 + length
    return None


def address_of(path):
    """The path of a page's address, as a server gives it."""
    name = "/" + path.relative_to(SITE).as_posix()
    return name[: -len("index.html")] if name.endswith("/index.html") else name


def metadata_problems(page, path, site):
    problems = []
    if not page.metadata.get("description", "").strip():
        problems.append("the page has no description")
    if page.canonical is None:
        problems.append("the page names no canonical address")
    elif page.canonical != site + address_of(path):
        problems.append(f"the canonical address is {page.canonical}, not {site + address_of(path)}")
    picture = page.metadata.get("og:image")
    if picture is not None:
        if not picture.startswith(site + "/"):
            return problems + [f"the picture for shared links is not {site}/…: {picture[:80]}"]
        file = place(picture[len(site):], path)
        if not exists(file) or not file.is_file():
            return problems + [f"the picture for shared links is not in the built site: {picture[:80]}"]
        size, said = size_of(file), tuple(page.metadata.get(f"og:image:{one}") for one in ("width", "height"))
        if size is None:
            problems.append(f"the picture for shared links is no PNG, JPEG or WebP: {picture[:80]}")
        elif said != (None, None) and said != tuple(map(str, size)):
            problems.append(f"the picture for shared links is {size[0]}x{size[1]}, not {said[0]}x{said[1]}")
    return problems


def site_problems(site, pages):
    """What is wrong with the files for search engines and other programs. `pages` has
    those that want to be found."""
    found = []
    sitemap, robots, llms = SITE / "sitemap.xml", SITE / "robots.txt", SITE / "llms.txt"
    if not sitemap.is_file():
        found.append(("sitemap.xml", "it is not there"))
    else:
        try:
            tree = xml.etree.ElementTree.parse(sitemap).getroot()
        except xml.etree.ElementTree.ParseError as error:
            found.append(("sitemap.xml", f"it can't be read: {error}"))
        else:
            if not tree.tag.endswith("}urlset"):
                found.append(("sitemap.xml", "it is no list of pages, and a list of lists is not read here"))
            listed = {(one.text or "").strip() for one in tree.iter() if one.tag.endswith("}loc")}
            wanted = {site + address_of(path) for path in pages}
            found += [("sitemap.xml", f"it lists {one}, which is no page to be found") for one in sorted(listed - wanted)]
            found += [("sitemap.xml", f"it does not list {one}") for one in sorted(wanted - listed)]
    text = robots.read_text(encoding="utf-8") if robots.is_file() else ""
    if f"{site}/sitemap.xml" not in re.findall(r"(?im)^sitemap:\s*(\S+)\s*$", text):
        found.append(("robots.txt", f"it does not name {site}/sitemap.xml"))
    if llms.is_file():
        for url in re.findall(r"\]\(([^)\s]+)", llms.read_text(encoding="utf-8")):
            own = url[len(site):] or "/" if url == site or url.startswith(site + "/") else url
            if not external(own) and missing(own, llms) and not is_later(place(own, llms)):
                found.append(("llms.txt", f"{url} names no file in the built site"))
    return found


def check(path, generated, site):
    """Yields each problem of a page, after the check that found it."""
    text = path.read_text(encoding="utf-8")
    page = Page()
    page.feed(text)
    page.close()
    problems = list(page.unread)
    for tag, attr, url in page.loads:
        if external(url):
            problems.append(f"<{tag} {attr}> loads from another host: {url[:80]}")
    for css in page.styles:
        problems += css_problems(css, path, inline=True)
    for script in page.scripts:
        problems += script_problems(script, path)
    yield from (("loads", one) for one in problems)
    if generated:
        return
    yield from (("policy", one) for one in policy_problems(page.policy))
    if page.late:
        yield "policy", page.late
    if site and path != SITE / "404.html":
        yield from (("metadata", one) for one in metadata_problems(page, path, site))

    problems = page.problems
    for tag, attr, url in page.loads:
        if missing(url, path):
            problems.append(f"<{tag} {attr}> names no file in the built site: {url[:80]}")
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
            if missing(href, path) and is_later(place(href, path)):
                continue
            if missing(href, path):
                problems.append(f"line {pos[0]}: {href} names no file in the built site")
                continue
            other, anchor = place(href, path), unquote(urlsplit(href).fragment)
            other = other / "index.html" if other.is_dir() else other
            if anchor and other.suffix == ".html" and other.is_file() and anchor not in ids(other):
                problems.append(f"line {pos[0]}: {href} names no id on that page")

    for line_no, line in enumerate(text.splitlines(), 1):
        if UNFILLED.search(line):
            problems.append(f"line {line_no}: a template marker is left unfilled")

    yield from (("form", one) for one in problems)


class Wrong(Exception):
    pass


def read_rules(file):
    """Reads the rules, and fails for what nothing here knows."""
    rules = {key: kind() for key, kind in KEYS.items()}
    if file.is_file():
        given = json.loads(file.read_text(encoding="utf-8"))
        for key, value in given.items():
            if key not in KEYS or not isinstance(value, KEYS[key]):
                raise Wrong(f"no key {key} of that form")
        rules.update(given)
    if rules["site"] and not re.fullmatch(r"https://[a-z0-9.-]+(/[\w./-]*[\w-])?", rules["site"]):
        raise Wrong("site is https://, a host, and no slash at the end")
    if not all(isinstance(one, str) and one.startswith("/") for one in rules["leave"]):
        raise Wrong("leave has paths that begin with /")
    for name, keys in (("later", {"page", "why"}), ("allow", {"page", "check", "why"})):
        for one in rules[name]:
            of_a_host = {"host"} if isinstance(one, dict) and name == "allow" and one.get("check") in OF_A_HOST and "host" in one else set()
            if of_a_host and not re.fullmatch(r"[a-z0-9-]+(\.[a-z0-9-]+)+", str(one["host"])):
                raise Wrong(f"{one['host']} is no name of a host")
            # What these two may hold is held by browser.mjs, whose checks alone take them.
            of_a_browser = set(one) & {"message", "browser"} if isinstance(one, dict) and name == "allow" and one.get("check") in ITS_CHECKS else set()
            if not isinstance(one, dict) or set(one) != keys | of_a_host | of_a_browser or not all(isinstance(v, str) and v.strip() for v in one.values()):
                raise Wrong(f"an entry of {name} has {', '.join(sorted(keys))}")
            if not one["page"][name == "allow" and one["page"].startswith("="):].startswith("/") or one.get("check", "form") not in CHECKS + ITS_CHECKS:
                raise Wrong(f"{one} names no path, or no check")
    return rules


def is_at(url, host):
    """Whether an address is one of that host, by https and at its usual port."""
    try:
        parts = urlsplit(url)
    except ValueError:
        return False
    return (parts.scheme, parts.netloc.lower()) == ("https", host)


def under(address, one):
    if one.startswith("="):
        return address == one[1:]
    return address == one or (one.endswith("/") and address.startswith(one))


def is_later(path):
    address = "/" + path.relative_to(SITE).as_posix() if SITE in path.parents else ""
    return any(under(address, one["page"]) or address + "/" == one["page"] for one in RULES["later"])


def main():
    global SITE, RULES
    words = sys.argv[1:]
    rules = ROOT / "checks" / "pages" / "rules.json"
    complete = False
    try:
        while words and words[0].startswith("-"):
            if words[0] == "--complete":
                complete, words = True, words[1:]
                continue
            if words[0] != "--rules" or len(words) < 2 or not (ROOT / words[1]).is_file():
                raise Wrong(f"no option {words[0]}, or it needs a file")
            rules, words = ROOT / words[1], words[2:]
        if len(words) > 1:
            raise Wrong(f"options go before the folder, and there is one folder: {' '.join(words)}")
        if (ROOT / "checks" / "generated.txt").is_file():
            raise Wrong("checks/generated.txt is not read: name its folders under leave, as /api/")
        RULES = read_rules(rules)
        if complete:
            RULES["later"] = []
    except (Wrong, ValueError) as error:
        print(f"the rules: {error}")
        return 2
    SITE = (ROOT / (words[0] if words else "public")).resolve()
    if not SITE.is_dir():
        print(f"{SITE} does not exist: build the site first")
        return 1
    site, used, problems = RULES["site"], set(), []

    def is_generated(path):
        return any(under("/" + path.relative_to(SITE).as_posix(), one) for one in RULES["leave"])

    def tell(path, check, problem):
        there = problem.partition("another host: ")[2]
        for number, one in enumerate(RULES["allow"]):
            from_there = "host" not in one or is_at(there, one["host"])
            if one["check"] == check and under(address_of(path), one["page"]) and from_there:
                used.add(number)
                return
        problems.append(f"{path.relative_to(SITE)}: {problem}")

    pages = sorted(SITE.rglob("*.html"))
    if not pages:
        print(f"{SITE} holds no page")
        return 1
    for page in pages:
        for found in check(page, is_generated(page), site):
            tell(page, *found)
    for path in sorted(SITE.rglob("*.css")):
        for problem in css_problems(path.read_text(encoding="utf-8"), path, inline=False):
            tell(path, "loads", problem)
    for path in sorted([*SITE.rglob("*.js"), *SITE.rglob("*.mjs")]):
        for problem in script_problems(path.read_text(encoding="utf-8"), path):
            tell(path, "loads", problem)
    for path in sorted(SITE.rglob("*.webmanifest")):
        for icon in json.loads(path.read_text(encoding="utf-8")).get("icons", []):
            if external(icon["src"]) or missing(icon["src"], path):
                tell(path, "loads", f"no icon {icon['src']}")
    if site:
        wanted = [one for one in pages if one != SITE / "404.html" and not is_generated(one) and not hides(one)]
        for name, problem in site_problems(site, wanted):
            tell(SITE / name, "metadata", problem)
    for number, one in enumerate(RULES["allow"]):
        if one["check"] in CHECKS and number not in used:
            problems.append(f"{one['page']}: nothing needs its exception for {one['check']}")
    for one in RULES["leave"]:
        if not any(under("/" + page.relative_to(SITE).as_posix(), one) for page in pages) and not any(
                under(one, later["page"]) for later in RULES["later"]):
            problems.append(f"the rules leave {one}, which is not there")
    for problem in problems:
        print(problem)
    print(f"{len(pages)} pages checked, {len(problems)} problems")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())

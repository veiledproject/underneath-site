#!/usr/bin/env python3
"""Serves the newest Underneath for Node.js API reference at /node/api/.

Run after `zola build`, from the repository's root, with Python 3.9 or
later and nothing else:

    python3 build/reference.py [public]

Each release of Underneath for Node.js adds its reference, as TypeDoc
writes it, in `static/node/api/<version>/`, and Zola copies it to the
built site unchanged. This script copies the highest release's folder
to `node/api/` itself, so the repository holds each release once and
`/node/api/` is always the newest. A pre-release, such as `0.2.0-rc.1`,
keeps its own folder and never becomes the newest.

It also writes into the built `robots.txt` a rule that keeps every
version folder out of search engines, since each of their pages names
its address under `/node/api/` as canonical, and the reference's own
sitemap when the release has one.

Without a reference it changes nothing. It fails on anything in
`static/node/api/` other than version folders, and on a link inside
one, which could point outside the site.
"""

import pathlib
import re
import shutil
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SOURCE = ROOT / "static" / "node" / "api"
SITE_URL = "https://underneath.dev"
RELEASE = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")
PRERELEASE = re.compile(RELEASE.pattern + r"-[0-9A-Za-z.-]+")


def versions():
    """Returns the version folders, and fails on anything else there."""
    found = []
    for entry in sorted(SOURCE.iterdir()):
        if entry.is_symlink() or not entry.is_dir():
            sys.exit(f"static/node/api/{entry.name}: only version folders belong here")
        if not (RELEASE.fullmatch(entry.name) or PRERELEASE.fullmatch(entry.name)):
            sys.exit(f"static/node/api/{entry.name}: not a version")
        for path in entry.rglob("*"):
            if path.is_symlink():
                sys.exit(f"{path.relative_to(ROOT)}: a link has no place in the reference")
        found.append(entry.name)
    return found


def main():
    site = (ROOT / (sys.argv[1] if len(sys.argv) > 1 else "public")).resolve()
    if not SOURCE.is_dir():
        return
    folders = versions()
    releases = [name for name in folders if RELEASE.fullmatch(name)]
    if not releases:
        return
    newest = max(releases, key=lambda name: tuple(int(part) for part in name.split(".")))

    target = site / "node" / "api"
    shutil.copytree(target / newest, target, dirs_exist_ok=True)

    robots = site / "robots.txt"
    lines = robots.read_text(encoding="utf-8").splitlines()
    group = lines.index("User-agent: *") + 1
    lines[group:group] = [f"Disallow: /node/api/{name}/" for name in folders]
    if (target / "sitemap.xml").is_file():
        lines.append(f"Sitemap: {SITE_URL}/node/api/sitemap.xml")
    robots.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"/node/api/ serves {newest}")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Serves the API reference of every release of Underneath for Node.js.

Run after `zola build`, from the repository's root, with Python 3.12 or
later and nothing else:

    python3 build/reference.py [public]

Each GitHub release of veiledproject/underneath-node carries its API
reference, as TypeDoc writes it, as the asset
`underneath-node-api-docs-v<version>.tar.gz`, or
`reference-v<version>.tar.gz` in the releases before that name. This script downloads the reference of
every release, checks it against the SHA-256 digest GitHub gives for the
asset, and unpacks it into `node/api/<version>/` of the built site. It
then copies the highest release's reference to `node/api/` itself, so
`/node/api/` is always the newest. A pre-release, such as `0.2.0-rc.1`,
keeps its own folder and never becomes the newest.

It also writes into the built `robots.txt` a rule that keeps every
version folder out of search engines, since each of their pages names
its address under `/node/api/` as canonical, and the reference's own
sitemap when the release has one.

With `GH_TOKEN` set, it reads GitHub's API with that token, which lifts
the limit GitHub sets on reads without one. A failed read, a digest that
does not match, or an archive that holds anything but plain files and
folders fails the build, so the site never serves a reference it could
not check.
"""

import hashlib
import io
import json
import os
import pathlib
import re
import shutil
import sys
import tarfile
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE_URL = "https://underneath.dev"
REPOSITORY = "veiledproject/underneath-node"
RELEASES = f"https://api.github.com/repos/{REPOSITORY}/releases?per_page=100"
USER_AGENT = "underneath-site build (https://underneath.dev)"
RELEASE = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)")
PRERELEASE = re.compile(RELEASE.pattern + r"-[0-9A-Za-z.-]+")

# Bounds on what is read from GitHub. A reference is under a megabyte
# packed and a few megabytes unpacked; these leave room to grow.
MAX_LISTING = 4 * 1024 * 1024
MAX_ARCHIVE = 64 * 1024 * 1024
MAX_UNPACKED = 512 * 1024 * 1024
MAX_MEMBERS = 50_000
TIMEOUT = 60


def fetch(url, limit, api=False):
    """Returns the body at `url`, and fails past `limit` bytes."""
    headers = {"User-Agent": USER_AGENT}
    token = os.environ.get("GH_TOKEN")
    if api:
        headers["Accept"] = "application/vnd.github+json"
        headers["X-GitHub-Api-Version"] = "2022-11-28"
        if token:
            headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
        body = response.read(limit + 1)
    if len(body) > limit:
        sys.exit(f"{url}: larger than {limit} bytes")
    return body


def references():
    """Returns (version, asset) for each release that carries a reference."""
    found = []
    for release in json.loads(fetch(RELEASES, MAX_LISTING, api=True)):
        if release.get("draft"):
            continue
        tag = release.get("tag_name", "")
        version = tag.removeprefix("v")
        if not tag.startswith("v") or not (
            RELEASE.fullmatch(version) or PRERELEASE.fullmatch(version)
        ):
            continue
        # The newer name first; 0.1.0 carries the older one.
        by_name = {asset.get("name"): asset for asset in release.get("assets", [])}
        for name in (f"underneath-node-api-docs-{tag}.tar.gz", f"reference-{tag}.tar.gz"):
            if name in by_name:
                found.append((version, by_name[name]))
                break
    return found


def unpack(version, asset, target):
    """Downloads one reference, checks its digest and unpacks it."""
    name = asset["name"]
    digest = asset.get("digest") or ""
    if not digest.startswith("sha256:"):
        sys.exit(f"{name}: GitHub gives no SHA-256 digest for it")
    if asset.get("size", 0) > MAX_ARCHIVE:
        sys.exit(f"{name}: larger than {MAX_ARCHIVE} bytes")
    body = fetch(asset["browser_download_url"], MAX_ARCHIVE)
    if hashlib.sha256(body).hexdigest() != digest.removeprefix("sha256:"):
        sys.exit(f"{name}: does not match its digest")

    folder = target / version
    if folder.exists():
        sys.exit(f"node/api/{version}: already in the built site")
    total = 0
    with tarfile.open(fileobj=io.BytesIO(body), mode="r:gz") as archive:
        members = archive.getmembers()
        if len(members) > MAX_MEMBERS:
            sys.exit(f"{name}: more than {MAX_MEMBERS} entries")
        for member in members:
            parts = pathlib.PurePosixPath(member.name).parts
            if member.name.startswith("/") or ".." in parts:
                sys.exit(f"{name}: {member.name} points outside its folder")
            if not (member.isfile() or member.isdir()):
                sys.exit(f"{name}: {member.name} is neither a file nor a folder")
            total += member.size
            if total > MAX_UNPACKED:
                sys.exit(f"{name}: larger than {MAX_UNPACKED} bytes unpacked")
        folder.mkdir(parents=True)
        archive.extractall(folder, members=members, filter="data")


def main():
    site = (ROOT / (sys.argv[1] if len(sys.argv) > 1 else "public")).resolve()
    target = site / "node" / "api"
    found = references()
    for version, asset in found:
        unpack(version, asset, target)
    folders = sorted(version for version, _ in found)
    releases = [name for name in folders if RELEASE.fullmatch(name)]
    if not releases:
        print("no release of Underneath for Node.js carries a reference")
        return
    newest = max(releases, key=lambda name: tuple(int(part) for part in name.split(".")))
    shutil.copytree(target / newest, target, dirs_exist_ok=True)

    robots = site / "robots.txt"
    lines = robots.read_text(encoding="utf-8").splitlines()
    group = lines.index("User-agent: *") + 1
    lines[group:group] = [f"Disallow: /node/api/{name}/" for name in folders]
    if (target / "sitemap.xml").is_file():
        lines.append(f"Sitemap: {SITE_URL}/node/api/sitemap.xml")
    robots.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"/node/api/ serves {newest}, of {', '.join(folders)}")


if __name__ == "__main__":
    main()

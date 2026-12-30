#!/usr/bin/env python3
"""Points the links of llms.txt at the releases that the pages show.

Run after `zola build`, from the repository's root, with nothing but
Python:

    python3 build/links.py [public]

`static/llms.txt` links to each package's documents on `main`, which can
describe what no release has yet. The pages link to them by the tag of the
release they show. This script reads that tag from the built page of each
language and puts it in place of `main`. It reads no network.
"""

import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
PAGES = {"rust": "underneath", "node": "underneath-node"}


def main():
    site = (ROOT / (sys.argv[1] if len(sys.argv) > 1 else "public")).resolve()
    listing = site / "llms.txt"
    text = listing.read_text(encoding="utf-8")
    for page, repository in PAGES.items():
        built = (site / page / "index.html").read_text(encoding="utf-8")
        base = f"github.com/veiledproject/{repository}"
        tags = set(re.findall(rf"{re.escape(base)}/blob/([^/\"]+)/", built))
        if len(tags) != 1:
            sys.exit(f"/{page}/: links to {sorted(tags) or 'no document'}, not to one release")
        tag = tags.pop()
        raw = f"raw.githubusercontent.com/veiledproject/{repository}"
        text, count = re.subn(
            rf"({re.escape(raw)}/|{re.escape(base)}/(?:blob|tree)/)main/", rf"\g<1>{tag}/", text
        )
        if not count:
            sys.exit(f"llms.txt: no link to a document of {repository} on main")
        print(f"llms.txt: {count} links to {repository} {tag}")
    listing.write_text(text, encoding="utf-8")


if __name__ == "__main__":
    main()

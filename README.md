# Underneath's website

The website of Underneath, a networking library for Rust and Node.js in
which every connection is anonymous by default, served at `https://underneath.dev/`
and built with [Zola](https://www.getzola.org/).

| Path | What it is |
|------|------------|
| `config.toml` | Zola's settings, the highlighting of the code samples included, and the languages the site lists, in order. |
| `templates/base.html` | What every page shares: the head, the bar, the hero and the footer, and the build-time lookup of release information. A page may replace the social preview in its `og_image` block, as Node.js's does with `static/node/social-preview.png`. |
| `templates/lang/<language>.html` | A language's page, such as `lang/rust.html` at `/rust/`. |
| `templates/index.html` | The root: what Underneath is, and a card that leads to each language's page. |
| `templates/names.html` | The listed languages in a sentence, for the root's title and description. |
| `templates/partials/` | Parts that several pages include: the install line, the bar's switch between languages, How it works, and the policy that keeps the browser from loading anything from another host. |
| `templates/sample.html` | Marks the highlighted lines in the code panel and numbers the runs in the Async sample. |
| `templates/sitemap.xml` | The sitemap, without unlisted languages' pages. |
| `templates/404.html` | The page for an address that does not exist. |
| `content/_index.md` | The root, built from `templates/index.html`. |
| `content/<language>/` | A language's page, and in `samples/` its code samples, as Markdown. |
| `themes/veiled-night.json` | The colours the code samples are highlighted in. |
| `static/css/site.css`, `static/css/tokens.css`, `static/css/grain.svg` | The styles, design tokens and sky texture shared by the family's sites. |
| `static/css/page.css` | Styles specific to Underneath, loaded after the shared styles. |
| `static/js/tabs.js` | Shared keyboard controls for tabs and fades at the edges of scrolling content. |
| `static/js/page.js` | The navigation, copy buttons and relay path. |
| `static/js/scene.js` | The fjord scene behind the page. |
| `static/llms.txt` | The links a coding agent needs to use Underneath, in the form of [llmstxt.org](https://llmstxt.org/). |
| `static/` | Also holds the icons, the web manifest and the image a shared link shows. Zola copies everything here as it is. |
| `build/links.py` | Run after the build: points the links of `llms.txt` at the releases that the pages show. |
| `build/reference.py` | Run after the build: downloads the API reference of each release of Underneath for Node.js and serves the newest at `/node/api/`. |
| `checks/pages/files.py` | Reads the files of the built site: links, structure, metadata, the policy, and nothing loaded from another host. |
| `checks/pages/browser.mjs` | Tries the built site in Chrome, with `chrome.mjs` beside it, in Safari's engine, with `webkit.swift`, and in Firefox. |
| `checks/pages/rules.json` | What `files.py` and `browser.mjs` need to know of this site, such as the folder that another tool writes, which they read only for what it loads. |
| `checks/pages/live.py` | Compares the published site with the build, and tries its certificate, redirects and 404. |
| `checks/source/documents.py` | Checks the Markdown files: links, headings and code blocks. |
| `checks/source/pinned.py` | Checks that the Zola image and the workflow's actions are pinned. |
| `.github/workflows/pages.yml` | Builds and deploys the site with GitHub Actions. |
| `.github/zola/Dockerfile` | The Zola release the site is built with: its official image, pinned by digest. |
| `.github/dependabot.yml` | Proposes updates of the pinned actions and the Zola image each week, a week after their release. |
| `LICENSE-MIT`, `MAINTAINERS.md` | The licence of the site, and who maintains it. |

## How the page is built

`zola build` writes the site to `public/`, which is never committed.

- **Versions come from the registries.** At build time each page reads
  its package's record: Rust's from crates.io, with the latest stable
  release and the oldest Rust it supports, from its `rust-version`, and
  Node.js's from npm, with its `latest` release. The package's own
  manifest is the only place either is written. A version below 0.1.0,
  or none, shows the page as unreleased; below 1.0 the page says the
  interface may still change. A failed read fails the build, so a page
  never shows a state it could not check. Only the build reads the
  registries; the page itself loads nothing from another host.
- **Links lead to the documents of the release shown**, by its tag, since
  `main` can describe what is not released yet. In a page, start such a link
  with `{{ docs }}`. In `static/llms.txt`, write `main`: `build/links.py` puts
  the tag in its place.
- **One page per language.** Each language listed in `config.toml` has
  a page at `/<language>/` that extends `templates/base.html`, so every
  page shares the same bar, hero and footer. The bar switches between
  the languages and keeps the section in view. The root,
  `templates/index.html`, has the hero and a card for each listed
  language, with its `summary` and `topics` from `config.toml` and its
  sample `card`, and no bar. A topic is a section of the language's
  page. An unlisted language's page is built, but stays out
  of the language switch, the root and the sitemap, and asks search
  engines not to index it.
- **Code samples are highlighted at build time**, from
  `content/<language>/samples/`. The lines a sample highlights are listed in its
  fence (`hl_lines`), and in Rust's Async sample and every Node.js sample
  each run of them is numbered to match the notes beside the panel. The
  root's cards show samples without notes, so it passes `pins={false}`.
- **Rust's API documentation is docs.rs's.** docs.rs builds and serves
  every release published to crates.io; the page only links there.
- **Node.js's API reference is served here**, at `/node/api/`, and each
  release at `/node/api/<version>/`. Each GitHub release of
  Underneath for Node.js carries its reference, as TypeDoc writes it,
  as the asset `underneath-node-api-docs-v<version>.tar.gz`
  (`reference-v<version>.tar.gz` in 0.1.0). After the build,
  `build/reference.py` downloads each one, checks it against the digest
  GitHub gives, unpacks it, copies the highest release to `/node/api/`,
  and keeps the version folders out of search engines in `robots.txt`.
  The repository holds no reference. The checks
  read the reference only for what it loads: nothing may come from
  another host.

- **Styles and scripts carry a hash of their content** in their address,
  so a browser never pairs a new page with an old copy of them.
- **The scene is light to draw.** It draws only what is in view, at most
  60 times a second, and holds still where the browser draws slowly.

The page keeps these rules:

- **It loads nothing from another host**, so that no third party learns
  who reads it. The page's Content-Security-Policy makes the browser
  refuse such a load, and the checks look for one.
- **It works without JavaScript.**
- **It respects reduced motion.**
- **Every code sample compiles** against the release the page describes.

## Building and checking

You need Zola, at the release named in
[`.github/zola/Dockerfile`](.github/zola/Dockerfile),
and Python 3.9 or later. The build reads crates.io,
npm and GitHub, so it needs the network.

    zola build
    python3 build/links.py
    python3 build/reference.py
    python3 checks/pages/files.py

The release is named in one place, that Dockerfile. To build with
exactly the image the published site uses:

    docker build --tag zola .github/zola
    docker run --rm --user "$(id -u):$(id -g)" --volume "$PWD:/site" --workdir /site zola build

`files.py` reads `public/` only. It fails on an element left open, an id
used twice, a link or a loaded file that does not exist, a page without a
language, a title or a description, a template value left unfilled, a page
without a strict Content-Security-Policy, and anything that would be loaded
from another host.

After a change to how a page looks or behaves, try it in a browser too:

    node checks/pages/browser.mjs --shots shots public

It needs Node.js 22 or later and Chrome or Chromium. At several sizes it
looks for errors, requests to other hosts, parts wider than the screen and
anything that moves while the page loads. It also tries the page without
scripts, with reduced motion, in forced colours and by keyboard, and measures
contrast. Look at the pictures it leaves in `shots/`. `--firefox` tries
Firefox as well and, on a Mac with Xcode's command line tools, `--webkit`
tries Safari's engine. To see what a change does to the pictures, keep those
of the build before it, and compare:

    node checks/pages/browser.mjs --shots shots/before public
    node checks/pages/browser.mjs --shots shots/after --against shots/before public

After a change to a Markdown file, the Zola image or the workflow:

    python3 checks/source/documents.py
    python3 checks/source/pinned.py

To look at the page while you change it:

    zola serve --interface 127.0.0.1

and open `http://127.0.0.1:1111/`. Stop it with Ctrl+C when you are done.

## Publishing

`.github/workflows/pages.yml` builds the site with a pinned Zola release,
serves the newest API reference, runs the checks, and deploys `public/`
to GitHub Pages from Actions. It rebuilds on every push to `main`, every
day, and on demand. The release workflows of Underneath and of Underneath
for Node.js start it once a release is published, so the site shows each
release, and its reference, within minutes. GitHub turns off scheduled
workflows in a repository with no activity for 60 days; run the workflow
by hand to turn the daily rebuild back on.

Once the site is deployed, the last job of the workflow compares it with the
build that it uploaded, by `checks/pages/live.py`. The host may serve the old
files for some minutes, so the job tries for up to ten.

To serve it at `https://underneath.dev/`:

1. In the repository's Pages settings, choose GitHub Actions as the source.
2. Nothing to pin by hand: the workflow's actions are pinned by commit
   hash, and Zola by the image digest in `.github/zola/Dockerfile`;
   Dependabot proposes updates of both.
3. Verify the domain for the GitHub organization.
4. Point the domain at GitHub Pages: `A` records for `185.199.108.153`,
   `185.199.109.153`, `185.199.110.153` and `185.199.111.153`, `AAAA`
   records for `2606:50c0:8000::153`, `2606:50c0:8001::153`,
   `2606:50c0:8002::153` and `2606:50c0:8003::153`, and `www` as a
   `CNAME` to `veiledproject.github.io`, never to the apex. Check these
   against GitHub's documentation at the time.
5. Set the custom domain in the Pages settings only once `www` resolves
   as above: the certificate covers the names that resolve to GitHub
   when the domain is set. Turn on HTTPS once GitHub has issued the
   certificate. A `.dev` domain is reached over HTTPS only.

## Trademarks

The MIT licence covers this site's code and text, not the names and marks
it shows. Tor is a trademark of The Tor Project; this site is not
endorsed or sponsored by, or affiliated with, the Tor Project. The
GitHub mark is a trademark of GitHub, Inc., drawn from its Octicons
(MIT). Rust is a trademark of the Rust Foundation.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

MIT: see [LICENSE-MIT](LICENSE-MIT).

Maintainers: see [MAINTAINERS.md](MAINTAINERS.md).

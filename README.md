# Underneath's website

The website of Underneath, a networking library for Rust in which every
connection is anonymous by default, served at `https://underneath.dev/`
and built with [Zola](https://www.getzola.org/).

| Path | What it is |
|------|------------|
| `config.toml` | Zola's settings, the highlighting of the code samples included. |
| `templates/index.html` | The home page and the build-time lookup of release information. |
| `templates/sample.html` | Marks the highlighted lines in the code panel and numbers the runs in the Async sample. |
| `templates/404.html` | The page for an address that does not exist. |
| `content/samples/` | The three code samples shown in the code panel, as Markdown. |
| `themes/veiled-night.json` | The colours the code samples are highlighted in. |
| `data/crate.json` | Stands in for crates.io's record of the crate until its first release. |
| `static/css/site.css`, `static/css/tokens.css`, `static/css/grain.svg` | The styles, design tokens and sky texture shared by the family's sites. |
| `static/css/page.css` | Styles specific to Underneath, loaded after the shared styles. |
| `static/js/tabs.js` | Shared keyboard controls for tabs and fades at the edges of scrolling content. |
| `static/js/page.js` | The fjord scene, navigation, copy buttons, section transitions and relay path. |
| `static/` | Also holds the icons and web manifest. Zola copies everything here as it is. |
| `checks/check.py` | The checks the built page must pass. |
| `.github/workflows/pages.yml` | Builds and deploys the site with GitHub Actions. |
| `.github/zola/Dockerfile` | The Zola release the site is built with: its official image, pinned by digest. |
| `.github/dependabot.yml` | Proposes updates of the pinned actions and the Zola image each week, a week after their release. |
| `LICENSE-MIT`, `MAINTAINERS.md` | The licence of the site, and who maintains it. |

## How the page is built

`zola build` writes the site to `public/`, which is never committed.

- **Versions come from crates.io.** At build time the page reads
  Underneath's record from crates.io: the latest stable release, and the
  oldest Rust that release supports, from its `rust-version`. Underneath's
  own Cargo.toml is the only place either is written. Until Underneath is on crates.io,
  `data/crate.json` stands in, and the page says it is unreleased and
  shows the crates.io and docs.rs buttons dimmed. Delete that file once
  Underneath is released: from then on a failed read of crates.io fails
  the build instead of publishing a page that calls the crate unreleased. Below 1.0 it says the
  interface may still change. Only the build reads crates.io; the page
  itself loads nothing from another host.
- **Code samples are highlighted at build time**, from
  `content/samples/`. The lines a sample highlights are listed in its
  fence (`hl_lines`), and in the Async sample each run of them is numbered
  to match the notes beside the panel.
- **The API documentation is docs.rs's.** docs.rs builds and serves every
  release published to crates.io; the page only links there.

The page keeps these rules: it loads nothing from another host, it works
without JavaScript, it respects reduced motion, and every code sample on
it compiles against the release it describes.

## Building and checking

You need Zola, at the release named in
[`.github/zola/Dockerfile`](.github/zola/Dockerfile),
and Python 3.9 or later. The build reads crates.io, so
it needs the network; with no network it falls back on `data/crate.json`.

    zola build
    python3 checks/check.py

The release is named in one place, that Dockerfile. To build with
exactly the image the published site uses:

    docker build --tag zola .github/zola
    docker run --rm --user "$(id -u):$(id -g)" --volume "$PWD:/site" --workdir /site zola build

The checks read `public/` only. To look at the page while you change it:

    zola serve --interface 127.0.0.1

and open `http://127.0.0.1:1111/`. Stop it with Ctrl+C when you are done.

## Publishing

`.github/workflows/pages.yml` builds the site with a pinned Zola release,
runs the checks, and deploys `public/` to GitHub Pages from Actions. It
rebuilds on every push to `main`, every day, and on demand. GitHub turns
off scheduled workflows in a repository with no activity for 60 days; run
the workflow by hand to turn the daily rebuild back on.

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

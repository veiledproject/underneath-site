# Contributing

Issues and pull requests in this repository are open to its
collaborators only. A change is welcome when it keeps
the rules in [README.md](README.md): nothing loaded from another host,
pages that work without JavaScript and with reduced motion, and code
samples that compile. The site is built with Zola, at
the release named in
[`.github/zola/Dockerfile`](.github/zola/Dockerfile).

The Veiled Project's
[code of conduct](https://github.com/veiledproject/.github/blob/main/CODE_OF_CONDUCT.md)
applies here.

## Making a change

1. Edit a language's page in `templates/lang/<language>.html`, what
   every page shares in `templates/base.html` and `templates/partials/`,
   or a code sample in `content/<language>/samples/`. The sample template in `templates/sample.html` reads
   Zola's highlights and numbers the runs that match the notes: in
   Rust's Async sample and in every Node.js sample.
   Edit the scene in `static/js/scene.js`, the page's interactions in
   `static/js/page.js`, and their styles in `static/css/page.css`. Make
   reusable changes in the shared files and keep `site.css`,
   `tokens.css`, `grain.svg` and `tabs.js` in sync across the family's
   sites.
2. Run `zola serve --interface 127.0.0.1` and look at the page at a wide
   and a narrow window, and with your system set to reduce motion.
   Check the bar before and after the large wordmark scrolls away.
   Try the code tabs with the keyboard and with JavaScript off.
3. If you changed a code sample, build it against Underneath: put the
   sample in a new binary crate that depends on Underneath
   (`cargo add underneath`), and run `cargo check`. A Node.js sample is checked the same way: save
   it as an `.mts` file in a new folder that has the `underneath` package
   and the libraries it imports installed, and run `tsc --noEmit` with
   `"module": "nodenext"`, `"strict": true` and `"noImplicitAny": false`,
   since the samples are JavaScript.
4. Run `zola build`, `python3 build/links.py`, which points `llms.txt` at
   the releases shown, `python3 build/reference.py`, which downloads the
   API reference from GitHub, and
   `python3 checks/pages/files.py` from the repository's root. The checks must
   report no problems. After a change to how a page looks
   or behaves, run `node checks/pages/browser.mjs --shots shots public` too,
   and look at the pictures. After a change to a Markdown file, the Zola
   image or the workflow, run `python3 checks/source/documents.py` and
   `python3 checks/source/pinned.py`.

Never write a version or a minimum Rust into the page: the build reads
them from crates.io.

## Commit messages

Begin the first line with the area the change touches, then say what the
change does, in the imperative and lowercase, with no full stop and
within about 72 characters: `scene: slow the drift of the fog`. A change
to the whole site names no area. After a blank line, explain why, where
the first line does not say it. A pull request's title takes the same
form, since a squash merge makes it the commit's first line.

| Area | What it covers |
|------|----------------|
| `page` | The markup and text of the pages: `templates/` except `sample.html`, `content/_index.md`, each language's `_index.md`, and `static/js/page.js`. |
| `samples` | The code samples in `content/<language>/samples/` and `templates/sample.html`. |
| `style` | `static/css/`. |
| `scene` | The animation in `static/js/scene.js` and its styles. |
| `icons` | The favicons, icons and web manifest in `static/`. |
| `links` | `build/links.py`, and how the site links to the documents of a release. |
| `checks` | `checks/`. |
| `reference` | `build/reference.py`, which serves the API reference of each release of Underneath for Node.js from the release's assets. |
| `ci` | The workflow in `.github/workflows/`. |
| `deps` | The pinned actions and the Zola image; Dependabot uses this area. |
| `docs` | README.md, CONTRIBUTING.md and MAINTAINERS.md. |

## Writing

Write plain, direct English. Say what the software does, as its own
documentation says it, and claim nothing it does not do. Avoid marketing
words such as "powerful", "seamless" or "robust", and exclamation marks.

A page that names Tor follows the Tor Project's trademark policy: the
notice "Tor is a trademark of The Tor Project; all rights reserved.", a
link to <https://www.torproject.org>, a line saying the project is not
endorsed or sponsored by, or affiliated with, the Tor Project, and the
™ mark on the first mention of Tor.

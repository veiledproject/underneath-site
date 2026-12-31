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

1. Make the change. The table in [README.md](README.md) says which file holds
   what. Keep `site.css`, `tokens.css`, `grain.svg` and `tabs.js` the same in
   all of the family's sites that have them. If you change the lines that a
   sample highlights, change the numbered notes beside it too.
2. Run `zola serve --interface 127.0.0.1` and look at the page at a wide
   and a narrow window, and with your system set to reduce motion.
   Check the bar before and after the large wordmark scrolls away.
   Try the code tabs with the keyboard and with JavaScript off.
3. If you changed a code sample, compile it, outside this repository:
   - **Rust:** put it in a new binary crate, add Underneath with
     `cargo add underneath`, and run `cargo check`.
   - **Node.js:** save it as an `.mts` file in a new folder, install the
     `underneath` package and the libraries that it imports, and run
     `tsc --noEmit` with `"module": "nodenext"`, `"strict": true` and
     `"noImplicitAny": false`, since the samples are JavaScript.
4. Run the checks that the next section names.

Never write a version or a minimum Rust into the page: the build reads
them from crates.io.

## What to run

[README.md](README.md#building-and-checking) gives the commands. All that you run
must report no problems.

| After a change to | Run | Takes |
|-------------------|-----|-------|
| Text | `zola build`, `build/links.py`, `files.py` | Some seconds |
| A code sample | The same, and compile it, as step 3 says | A minute or more |
| `build/`, and before a pull request | Those for text, and `build/reference.py` before `files.py` | A minute |
| How a page looks or behaves | Those for text, then `browser.mjs`, and look at the pictures | About 45 seconds |
| A Markdown file, the Zola image or the workflow | `documents.py`, `pinned.py` | A second |

The checks find every page by themselves, so a new page needs no test of its own.
If a page has a good reason to differ from what they ask, give it an entry with
that reason in `checks/pages/rules.json`.

If the page and the software disagree, find out which is wrong. The page describes
the release that it shows, and never promises more. A fault in Underneath is
fixed there.

## Review

No check runs on a pull request, only once it is merged, so say in it what you
ran and what you looked at. It needs one approval, with every thread resolved,
and is merged by squash or rebase.

A contribution is taken under the licence of this repository, the
[MIT licence](LICENSE-MIT).

## Commit messages

Begin the first line with the area the change touches, then say what the
change does, in the imperative and lowercase, with no full stop and
within about 72 characters: `scene: slow the drift of the fog`. A change
to the whole site names no area. After a blank line, explain why, where
the first line does not say it. A pull request's title takes the same
form, since a squash merge makes it the commit's first line.

| Area | What it covers |
|------|----------------|
| `page` | The markup and text of the pages, `config.toml` and `static/llms.txt`: `templates/` except `sample.html`, `content/_index.md`, each language's `_index.md`, and `static/js/page.js`. |
| `samples` | The code samples in `content/<language>/samples/`, `templates/sample.html` and `themes/`. |
| `style` | `static/css/` and `static/js/tabs.js`. |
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

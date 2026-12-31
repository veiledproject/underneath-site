#!/usr/bin/env python3
"""Checks that a published site is the one that was built, and answers as it should.

    python3 checks/pages/live.py [option]... https://example.org FOLDER

FOLDER is the site as it was built. Every file of it has to be there, byte for byte; an
`index.html` is asked for by its folder. An address that no page has answers with 404, and
with 404.html where FOLDER has one. The certificate is valid for the name, and for some
time yet, and http:// leads to https://.

    --alias NAME         another name, such as www.example.org, which leads here with its
                         path kept, over http and https
    --redirect FROM=TO   a path, and the path or address that it leads to
    --header NAME=TEXT   a header that every page has, with this text in it
    --except PATTERN     files of FOLDER that are not published, such as "*.map"
    --differs PATTERN    files that the host changes: they have to be there, that is all
    --days N             how long the certificate has to be valid still, in place of 14
    --wait SECONDS       asks again for what differs, and for that alone, until this time is
                         over: a host may serve the old files for some minutes
    --to HOST:PORT       asks this server in place of the names' own, over https alone, as
                         before the names lead there
    --authority FILE     trusts this authority alone, for a test

An answer that a host gives when it has too much to do, 429, 502, 503 or 504, and a connection
that breaks are asked for again a few times before they count.

It asks the network, so it belongs after a deployment and in no check of the source. It exits
with 1 where something differs, and with 2 where it can't be tried.
"""

import argparse
import concurrent.futures
import fnmatch
import http.client
import pathlib
import secrets
import socket
import ssl
import sys
import threading
import time
import urllib.parse

WAIT = 30
MOST = 64 << 20
# What says that the host has too much to do, and how long to wait before each further try.
BUSY = (429, 502, 503, 504)
PAUSES = (1, 3, 9)
# How long to wait with --wait before what differs is asked for again.
AGAIN = 20


class Busy(OSError):
    """An answer that another try may better."""


class Direct(http.client.HTTPSConnection):
    """A connection to `to`, which has to be the server of `host` all the same."""

    def __init__(self, host, to, context):
        super().__init__(host, 443, timeout=WAIT, context=context)
        self.to, self.trusted = to, context

    def connect(self):
        plain = socket.create_connection(self.to or (self.host, self.port), WAIT)
        self.sock = self.trusted.wrap_socket(plain, server_hostname=self.host)


class Site:
    def __init__(self, to=None, authority=None):
        self.to = None
        if to:
            host, _, port = to.rpartition(":")
            self.to = (host.strip("[]"), int(port))
        self.context = ssl.create_default_context(cafile=authority)
        # Each thread keeps its connections, since a site may have thousands of files.
        self.kept = threading.local()

    def ask(self, address):
        """Returns the status, the headers and the body of one answer; follows nothing."""
        url = urllib.parse.urlsplit(address)
        kept = self.kept.__dict__.setdefault("connections", {})
        connection = kept.pop((url.scheme, url.hostname), None)
        if connection:
            try:
                return self._ask(connection, url, kept)
            except (OSError, http.client.HTTPException):
                # The server may have closed it since. A new one says what is wrong.
                pass
        connection = (Direct(url.hostname, self.to, self.context) if url.scheme == "https"
                      else http.client.HTTPConnection(url.hostname, timeout=WAIT))
        return self._ask(connection, url, kept)

    def _ask(self, connection, url, kept):
        done = False
        try:
            path = urllib.parse.quote(url.path or "/", safe="/%~!$&'()*+,;=:@")
            # What the site holds, not what a cache between has of it.
            connection.request("GET", path, headers={"Accept-Encoding": "identity", "Cache-Control": "no-cache",
                                                     "User-Agent": "live-check"})
            answer = connection.getresponse()
            body = answer.read(MOST + 1)
            if len(body) > MOST:
                raise ValueError(f"it is longer than {MOST} bytes")
            if answer.status in BUSY:
                raise Busy(f"it answers {answer.status}")
            done = not answer.will_close
            return answer.status, answer.headers, body
        finally:
            if done:
                kept[url.scheme, url.hostname] = connection
            else:
                connection.close()

    def days(self, host):
        """Returns how many days the certificate of a name is valid still."""
        with socket.create_connection(self.to or (host, 443), WAIT) as plain, \
                self.context.wrap_socket(plain, server_hostname=host) as secure:
            return (ssl.cert_time_to_seconds(secure.getpeercert()["notAfter"]) - time.time()) / 86400


def path_of(file):
    """Returns the path that a file of the folder has on the site."""
    path = "/" + file.as_posix()
    return path.removesuffix("index.html") if path.endswith("/index.html") else path


def leads(site, start, end):
    """Says what is wrong with where an address leads, which has to be `end` in one step."""
    status, headers, _ = site.ask(start)
    to = urllib.parse.urljoin(start, headers.get("Location", ""))
    if status not in (301, 302, 307, 308) or not headers.get("Location"):
        return [f"{start}: it answers {status}, and leads nowhere"]
    return [] if to == end else [f"{start}: it leads to {to}, not to {end}"]


def differences(site, address, folder, asked):
    """Returns what is to be tried, each as what it is about and a call that says what is wrong."""
    host = urllib.parse.urlsplit(address).hostname
    files = sorted(file.relative_to(folder) for file in folder.rglob("*") if file.is_file())

    def matches(file, patterns):
        return any(fnmatch.fnmatch(file.as_posix(), one) for one in patterns)

    for pattern in (*asked.excepted, *asked.differs):
        if not any(matches(file, [pattern]) for file in files):
            yield pattern, lambda one=pattern: [f"{one}: no file of {folder} is so named"]
    # `.well-known` is published; what else begins with a dot is the host's own.
    files = [file for file in files if not matches(file, asked.excepted)
             and not any(part.startswith(".") and part != ".well-known" for part in file.parts)]
    if not any(file.suffix == ".html" for file in files):
        yield str(folder), lambda: [f"{folder} holds no page"]

    def same(file):
        at = address + path_of(file)
        status, headers, body = site.ask(at)
        if status != 200:
            return [f"{at}: it answers {status}"]
        found = []
        if not matches(file, asked.differs) and body != (folder / file).read_bytes():
            found.append(f"{at}: it is not the file {file} that was built")
        if file.suffix == ".html":
            for header in asked.header:
                name, _, text = header.partition("=")
                if text not in (headers.get(name) or "") or name not in headers:
                    found.append(f"{at}: its header {name} is {headers.get(name)!r}, without {text!r}")
        return found

    for file in files:
        # The page for what is missing may answer 404 under its own name too.
        if file.as_posix() != "404.html":
            yield str(file), lambda one=file: same(one)

    def missing():
        at = f"{address}/no-such-page-{secrets.token_hex(4)}"
        status, _, body = site.ask(at)
        if status != 404:
            return [f"{at}: no page is there, and it answers {status}"]
        page = folder / "404.html"
        if page.is_file() and not matches(pathlib.Path("404.html"), asked.differs) and body != page.read_bytes():
            return [f"{at}: it does not show 404.html"]
        return []

    yield "a page that is missing", missing

    def lasts(name):
        left = site.days(name)
        return [f"{name}: its certificate ends in {left:.0f} days"] if left < asked.days else []

    # A path that shows whether it is kept.
    deeper = next((path_of(file) for file in files if len(file.parts) > 1), "/")
    for name in (host, *asked.alias):
        yield f"the certificate of {name}", lambda one=name: lasts(one)
        if not site.to:
            yield f"http://{name}", lambda one=name: over_http(one)
        if name != host:
            yield name, lambda one=name: leads(site, f"https://{one}{deeper}", address + deeper)

    def over_http(name):
        start, own = f"http://{name}{deeper}", f"https://{name}{deeper}"
        # An alias may lead to its own https first, which then leads here.
        found = leads(site, start, address + deeper)
        return found if found and (name == host or leads(site, start, own)) else []

    for redirect in asked.redirect:
        start, _, end = redirect.partition("=")
        yield start, lambda a=start, b=end: leads(site, address + a, urllib.parse.urljoin(address + "/", b))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--alias", action="append", default=[])
    parser.add_argument("--redirect", action="append", default=[])
    parser.add_argument("--header", action="append", default=[])
    parser.add_argument("--except", dest="excepted", action="append", default=[])
    parser.add_argument("--differs", action="append", default=[])
    parser.add_argument("--days", type=int, default=14)
    parser.add_argument("--wait", type=int, default=0)
    parser.add_argument("--to")
    parser.add_argument("--authority")
    parser.add_argument("address")
    parser.add_argument("folder", type=pathlib.Path)
    asked = parser.parse_args()
    url = urllib.parse.urlsplit(asked.address)
    if url.scheme != "https" or not url.hostname or url.path not in ("", "/") or url.query or url.port:
        parser.error(f"{asked.address} is no address such as https://example.org")
    if not asked.folder.is_dir():
        parser.error(f"{asked.folder} is no folder")
    if any("=" not in one for one in (*asked.redirect, *asked.header)):
        parser.error("--redirect and --header take two parts with = between")
    address = f"https://{url.hostname}"
    site = Site(asked.to, asked.authority)
    end = time.monotonic() + asked.wait
    while True:
        try:
            site.days(url.hostname)
            break
        except OSError as error:
            if time.monotonic() < end:
                time.sleep(min(AGAIN, max(0, end - time.monotonic())))
            elif isinstance(error, ssl.SSLError):
                print(f"{address}: {error}")
                return 1
            else:
                print(f"{address} does not answer: {error}", file=sys.stderr)
                return 2

    def tried(one):
        what, call = one
        for pause in (*PAUSES, None):
            try:
                return call()
            except (OSError, ValueError, http.client.HTTPException) as error:
                if pause is None or isinstance(error, (ValueError, ssl.SSLCertVerificationError)):
                    return [f"{what}: {error or type(error).__name__}"]
            time.sleep(pause)

    every = left = list(differences(site, address, asked.folder, asked))
    with concurrent.futures.ThreadPoolExecutor(8) as pool:
        while True:
            said = list(pool.map(tried, left))
            left = [one for one, lines in zip(left, said) if lines]
            if not left or time.monotonic() >= end:
                break
            print(f"{len(left)} of {len(every)} differ still, such as {left[0][0]}", flush=True)
            time.sleep(min(AGAIN, max(0, end - time.monotonic())))
    found = [line for lines in said for line in lines]
    print("\n".join(found) if found else f"{address} is the site of {asked.folder}: {len(every)} things tried")
    return bool(found)


if __name__ == "__main__":
    sys.exit(main())

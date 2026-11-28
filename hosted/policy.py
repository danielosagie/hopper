"""Request policy for the mitmproxy process. The browser has no network route."""
import asyncio
from dataclasses import dataclass, field
import hmac
import http.client as http_client
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import ssl
import time
import unicodedata
from urllib.parse import parse_qsl, quote, unquote, urlencode, urljoin, urlsplit, urlunsplit

from mitmproxy import http

RUNTIME = Path("/run/fc")
PROXY_PORT = 8080
FIXTURES = os.environ.get("HOPPER_HOSTED_FIXTURES") == "1"
FIXTURE_HOSTS = {"fixture.test", "receiver.test"}
DOMAIN = re.compile(r"(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$")
PROTECTED_HOST = re.compile(r"(?:^|[.-])(?:auth|login|signin|accounts|captcha|recaptcha|hcaptcha|challenges|turnstile)(?:[.-]|$)")
PROTECTED_PATH = re.compile(
    r"^(?:submit(?:-application)?|publish|createAccount|signIn|sign[-_]?up|log[-_]?in|logout|auth|oauth2?|"
    r"register|checkout|captcha|challenge|unsubscribe|confirm|accept|withdraw|cancel|approve|follow|vote|"
    r"like|delete|remove)(?:$|[-_])", re.I,
)
PROTECTED_QUERY = re.compile(
    r"^(?:_?method|action|cmd|task|mutation|unsubscribe|confirm|accept|withdraw|cancel|approve|follow|"
    r"vote|like|delete|remove)$", re.I,
)
LEVER_PAGE = re.compile(r"/[^/]+/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/apply/?$", re.I)
GREENHOUSE = re.compile(r"(?:job-)?boards\.(?:eu\.)?greenhouse\.io$")
GREENHOUSE_PAGE = re.compile(r"/[^/]+/jobs/\d+/?$")
TLS = ssl.create_default_context()
LOG_KEY = secrets.token_bytes(32)


def receipt(decision, reason, session=None, method=None, url=None, **details):
    row = {"decision": decision, "reason": reason, "session": session, "method": method, **details}
    if url:
        row["request"] = hmac.digest(LOG_KEY, url.encode(), "sha256").hex()
        if FIXTURES:
            try:
                parsed = urlsplit(url)
                if parsed.hostname in FIXTURE_HOSTS and re.fullmatch(r"[/a-z0-9.-]+", parsed.path):
                    row["fixturePath"] = parsed.path
            except ValueError:
                pass
    print(json.dumps(row, separators=(",", ":")), flush=True)


def approved_host(host):
    return bool(DOMAIN.fullmatch(host) and not PROTECTED_HOST.search(host) and
                (not host.endswith((".test", ".invalid", ".localhost", ".local", ".onion", ".internal")) or
                 FIXTURES and host in FIXTURE_HOSTS))


def fixture_origin(host, port):
    return FIXTURES and host in FIXTURE_HOSTS and port in (8443, 8081)


def target(raw):
    try:
        url = urlsplit(raw)
        port = url.port or (443 if url.scheme == "https" else 80)
        if (not url.hostname or url.username is not None or url.password is not None
                or not approved_host(url.hostname) or url.scheme not in ("http", "https")
                or port != (443 if url.scheme == "https" else 80) and not fixture_origin(url.hostname, port)):
            return
        path = unquote(url.path, errors="strict")
        segments = [part for part in re.split(r"[/\\;]+", path) if part]
        if (re.search(r"%[0-9a-f]{2}", path, re.I) or any(PROTECTED_PATH.match(part) for part in segments)
                or re.search(r"/api/listings(?:/|$)", path, re.I)
                or any(re.fullmatch(r"applications?", part, re.I) and
                       (part.lower() != "application" or index != len(segments) - 1)
                       for index, part in enumerate(segments))
                or "graphql" in path.lower()
                or any(PROTECTED_QUERY.fullmatch(key) or key.lower() in ("op", "operation", "operationname") and
                       PROTECTED_PATH.match(value) for key, value in parse_qsl(url.query, keep_blank_values=True))):
            return
        return url
    except (UnicodeError, ValueError):
        return


def without_fragment(url):
    return urlunsplit(url._replace(fragment=""))


def origin(url):
    return urlunsplit((url.scheme, url.netloc, "", "", ""))


def option_urls(raw, query):
    if not raw or not isinstance(query, str) or not 2 <= len(query) <= 100 or not query[0].isalpha():
        return set()
    if not all(char.isalpha() or char in " .,'’()-" or unicodedata.category(char).startswith("M")
               for char in query):
        return set()
    page = urlsplit(raw)
    if page.scheme != "https" or page.port:
        return set()
    if page.hostname in ("jobs.lever.co", "jobs.eu.lever.co") and LEVER_PAGE.fullmatch(page.path):
        return {origin(page) + "/searchLocations?" + urlencode({"text": query})}
    params = parse_qsl(page.query)
    if GREENHOUSE.fullmatch(page.hostname) and (GREENHOUSE_PAGE.fullmatch(page.path) or
            page.path == "/embed/job_app" and any(key == "token" and value.isdecimal() for key, value in params)):
        base = "https://api-geocode-earth-proxy.greenhouse.io/v1/autocomplete?"
        fields = {"api_key": "ge-39f1178289d5d0c5", "layers": "locality"}
        return {base + urlencode({**fixed, "text": query})
                for fixed in (fields, {**fields, "lang": "en"})}
    return set()


def normalized(raw):
    url = urlsplit(raw)
    return url._replace(query=urlencode(sorted(parse_qsl(url.query, keep_blank_values=True)))).geturl()


def resolve(host, port):
    addresses = [value[4][0] for value in socket.getaddrinfo(host + ".", port, socket.AF_INET, socket.SOCK_STREAM)]
    if fixture_origin(host, port):
        return addresses[0]
    if not addresses or any(not ipaddress.ip_address(address).is_global for address in addresses):
        raise ValueError("address denied")
    return addresses[0]


def read_robots(scheme, host, port):
    address = resolve(host, port)
    if scheme == "https":
        request = http_client.HTTPSConnection(host, port, timeout=4, context=TLS)
    else:
        request = http_client.HTTPConnection(host, port, timeout=4)
    request._create_connection = lambda _target, *args: socket.create_connection((address, port), *args)
    try:
        request.request("GET", "/robots.txt", headers={"User-Agent": "Hopper"})
        response = request.getresponse()
        receipt("allow", "robots-fetch", method="GET",
                url=f"{scheme}://{host}/robots.txt", status=response.status)
        if response.status in (404, 410):
            return True
        if response.status != 200:
            return False
        data = response.read(512000).decode("utf-8", "replace")
        if re.search(r"the use of robots or other automated means.*(?:prohibited|permission)", data, re.I):
            return False
        # Match the service parser's longest rule, wildcard and end-of-path behavior.
        return robots_rules(data)
    finally:
        request.close()


def robots_rules(data):
    groups = []
    for line in data.splitlines():
        key, _, value = line.split("#", 1)[0].partition(":")
        key, value = key.strip().lower(), value.strip()
        if key == "user-agent" and value:
            if not groups or groups[-1][1]:
                groups.append(([], []))
            groups[-1][0].append(value.lower())
        elif key in ("allow", "disallow") and groups:
            groups[-1][1].append((key == "allow", value))
    exact = [rules for agents, rules in groups if "hopper" in agents]
    legacy = [rules for agents, rules in groups if "formcompiler" in agents]
    wildcard = [rules for agents, rules in groups if "*" in agents]
    sets = [exact, legacy] if exact else [legacy or wildcard]
    return [sorted(((len(value.rstrip("$").replace("*", "")), allow, re.compile(
        "^" + ".*".join(re.escape(robots_path(piece)) for piece in value.rstrip("$").split("*")) +
        ("$" if value.endswith("$") else ""))) for group in rules for allow, value in group if value),
        key=lambda rule: (rule[0], rule[1]), reverse=True) for rules in sets]


def robots_path(value):
    def escape(match):
        char = chr(int(match[0][1:], 16))
        return char if re.fullmatch(r"[A-Za-z0-9._~-]", char) else match[0].upper()

    return re.sub(r"%[0-9a-fA-F]{2}", escape, quote(value, safe="/?:&=;%~!$'()+,@[]"))


@dataclass
class Session:
    phase: str = "idle"
    revision: int = 0
    document: str | None = None
    expected: str | None = None
    visited: set = field(default_factory=set)
    written: bool = False
    grant: dict = field(default_factory=dict)
    expires: float = 0
    addresses: dict = field(default_factory=dict)
    connections: set = field(default_factory=set)


class Policy:
    def __init__(self):
        self.sessions = {}
        self.peers = {}
        self.robots = {}

    async def running(self):
        shutil.copyfile("/tmp/fc-mitm/mitmproxy-ca-cert.pem", RUNTIME / "ca.pem")
        self.control = await asyncio.start_unix_server(self.command, path=RUNTIME / "control.sock")
        self.ingress = await asyncio.start_unix_server(self.relay, path=RUNTIME / "egress.sock")
        receipt("ready", "policy-online")

    def cutoff(self, session, phase):
        session.phase = phase
        session.revision += 1
        session.grant.clear()
        session.addresses.clear()
        for incoming, outgoing in tuple(session.connections):
            incoming.transport.abort()
            outgoing.transport.abort()

    async def permitted(self, url):
        port = url.port or (443 if url.scheme == "https" else 80)
        if fixture_origin(url.hostname, port):
            return True
        key = (url.scheme, url.hostname, port)
        expires, task = self.robots.get(key, (0, None))
        if expires <= time.monotonic():
            task = asyncio.create_task(asyncio.to_thread(read_robots, *key))
            self.robots[key] = (time.monotonic() + 3600, task)
        try:
            rules = await asyncio.wait_for(asyncio.shield(task), timeout=6)
        except (ValueError, OSError, http_client.HTTPException):
            return False
        if isinstance(rules, bool):
            return rules
        path = robots_path(url.path + ("?" + url.query if url.query else ""))
        return all(next((allow for _, allow, pattern in group if pattern.search(path)), True) for group in rules)

    async def command(self, reader, writer):
        try:
            data = json.loads(await asyncio.wait_for(reader.readline(), 5))
            action, identifier = data["action"], data["id"]
            if not re.fullmatch(r"[0-9a-f-]{36}", identifier):
                raise ValueError("invalid session")
            result = True
            if action == "open" and identifier not in self.sessions:
                self.sessions[identifier] = Session()
            else:
                session = self.sessions[identifier]
                if action in ("browse", "admit"):
                    url = target(data["url"])
                    result = bool(url and await self.permitted(url))
                    if action == "browse" and result:
                        expected = without_fragment(url)
                        if session.written or expected in session.visited:
                            raise ValueError("navigation closed")
                        self.cutoff(session, "loading")
                        session.expected = expected
                        session.document = None
                elif action == "freeze":
                    self.cutoff(session, "frozen")
                elif action == "write" and session.phase == "frozen":
                    session.written = True
                elif action == "grant" and session.phase == "frozen":
                    session.grant = {normalized(url): url for url in option_urls(session.document, data["query"])}
                    session.expires = time.monotonic() + 2
                    result = bool(session.grant)
                elif action == "revoke":
                    session.grant.clear()
                elif action == "close":
                    self.cutoff(session, "closed")
                    del self.sessions[identifier]
                else:
                    raise ValueError("invalid transition")
            response = {"ok": True, "result": result}
        except (KeyError, TypeError, ValueError, OSError):
            response = {"ok": False}
        except Exception as error:
            receipt("error", "control", error=type(error).__name__)
            response = {"ok": False}
        try:
            writer.write(json.dumps(response).encode() + b"\n")
            await writer.drain()
        finally:
            writer.close()

    async def relay(self, reader, writer):
        upstream = None
        peer = None
        try:
            identifier = (await asyncio.wait_for(reader.readexactly(36), 5)).decode("ascii")
            session = self.sessions[identifier]
            transport = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            try:
                transport.setblocking(False)
                transport.bind(("127.0.0.1", 0))
                peer = transport.getsockname()[1]
                self.peers[peer] = identifier
                revision = session.revision
                await asyncio.get_running_loop().sock_connect(transport, ("127.0.0.1", PROXY_PORT))
                proxy, upstream = await asyncio.open_connection(sock=transport)
            except BaseException:
                transport.close()
                raise
            if session.revision != revision:
                return
            session.connections.add((writer, upstream))

            async def copy(source, destination):
                while chunk := await source.read(65536):
                    destination.write(chunk)
                    await destination.drain()

            tasks = [asyncio.create_task(copy(reader, upstream)), asyncio.create_task(copy(proxy, writer))]
            try:
                await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            finally:
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
        except (KeyError, OSError, UnicodeError, asyncio.IncompleteReadError):
            pass
        finally:
            if peer is not None:
                self.peers.pop(peer, None)
            if upstream:
                session.connections.discard((writer, upstream))
                upstream.close()
            writer.close()

    def session(self, flow):
        identifier = self.peers.get(flow.client_conn.peername[1])
        return identifier, self.sessions.get(identifier)

    def http_connect(self, flow):
        identifier, session = self.session(flow)
        host, port = flow.request.host, flow.request.port
        allowed = session and session.phase in ("loading", "frozen") and approved_host(host) and (
            port == 443 or fixture_origin(host, port))
        receipt("allow" if allowed else "deny", "tls-intercept" if allowed else "connect-destination",
                identifier, "CONNECT", url="https://" + flow.request.authority)
        if not allowed:
            flow.response = http.Response.make(403)

    def requestheaders(self, flow):
        identifier, session = self.session(flow)
        request = flow.request
        if request.method != "GET" or "content-length" in request.headers or "transfer-encoding" in request.headers:
            self.deny(flow, identifier, "method-or-body")
        elif "upgrade" in request.headers or "sec-websocket-key" in request.headers:
            self.deny(flow, identifier, "protocol-upgrade")
        elif request.headers.get("sec-fetch-dest") in ("serviceworker", "sharedworker"):
            self.deny(flow, identifier, "worker")
        elif request.headers.get("sec-purpose", request.headers.get("purpose", "")):
            self.deny(flow, identifier, "speculative-read")
        elif not session:
            self.deny(flow, identifier, "unknown-session")

    def deny(self, flow, identifier, reason):
        receipt("deny", reason, identifier, flow.request.method, flow.request.url)
        flow.response = http.Response.make(403, b"Hosted egress policy", {"Connection": "close"})

    async def request(self, flow):
        if flow.response:
            return
        # A failed hook must leave a local response even on a reused connection.
        flow.response = http.Response.make(403, b"Hosted egress policy", {"Connection": "close"})
        identifier, session = self.session(flow)
        request = flow.request
        if not session or request.raw_content:
            self.deny(flow, identifier, "body-or-closed-session")
            return
        url = target(request.url)
        if not url:
            self.deny(flow, identifier, "destination")
            return
        raw = without_fragment(url)
        document = request.headers.get("sec-fetch-mode") == "navigate"
        revision = session.revision
        recipe = session.phase == "frozen" and time.monotonic() <= session.expires and not document
        candidate = raw if session.phase == "loading" else normalized(raw)
        if session.phase == "loading" and document and raw == session.expected:
            reason = "document"
        elif session.phase == "loading" and not document and session.document:
            reason = "hydration-get"
        elif recipe and candidate in session.grant and request.headers.get("sec-fetch-dest", "empty") == "empty":
            reason = "recipe-get"
        else:
            self.deny(flow, identifier, "navigation" if session.phase == "loading" else "frozen")
            return
        try:
            if reason == "document" and not await self.permitted(url):
                self.deny(flow, identifier, "robots")
                return
            port = request.port
            address = await asyncio.wait_for(asyncio.to_thread(resolve, request.host, port), 5)
        except (ValueError, OSError):
            self.deny(flow, identifier, "address")
            return
        if session.revision != revision or (reason == "document" and session.expected != raw) or (
                reason == "recipe-get" and (candidate not in session.grant or time.monotonic() > session.expires)):
            self.deny(flow, identifier, "grant-ended")
            return
        if reason == "document":
            session.expected = None
            session.document = raw
            session.visited.add(raw)
        if reason == "recipe-get":
            request.url = session.grant[candidate]
            session.grant.clear()
        # Allow only browser metadata. Rebuild recipe headers from the trusted document.
        kept = ("accept", "accept-language", "user-agent", "origin", "sec-fetch-site", "sec-fetch-mode", "sec-fetch-dest")
        headers = {name: request.headers[name] for name in kept if name in request.headers}
        request.headers = http.Headers()
        if reason == "recipe-get":
            request.headers["Origin"] = origin(urlsplit(session.document))
        else:
            for name, value in headers.items():
                request.headers[name] = value
        request.headers["Host"] = url.netloc
        flow.metadata["policy"] = reason
        flow.metadata["revision"] = revision
        session.addresses[(flow.client_conn.id, request.host, port)] = (address, time.monotonic() + 5)
        receipt("allow", reason, identifier, request.method, raw)
        flow.response = None

    async def server_connect(self, data):
        identifier = self.peers.get(data.client.peername[1])
        session = self.sessions.get(identifier)
        pin = session and data.server.address and session.addresses.pop((data.client.id, *data.server.address), None)
        if not pin or time.monotonic() > pin[1]:
            data.server.error = "No approved HTTP request"
            return
        host, port = data.server.address
        if data.server.tls:
            data.server.sni = host
        data.server.address = (pin[0], port)

    def response(self, flow):
        identifier, session = self.session(flow)
        response = flow.response
        reason = flow.metadata.get("policy")
        if not reason:
            return
        receipt("response", reason, identifier, flow.request.method, flow.request.url, status=response.status_code)
        if response.headers.get("Content-Disposition", "").lower().strip().startswith("attachment"):
            self.deny(flow, identifier, "attachment")
            return
        for name in ("Set-Cookie", "Set-Cookie2", "Link", "Alt-Svc", "NEL", "Report-To", "Reporting-Endpoints",
                     "Speculation-Rules", "Clear-Site-Data", "Content-Security-Policy-Report-Only", "Service-Worker-Allowed"):
            response.headers.pop(name, None)
        response.headers["X-DNS-Prefetch-Control"] = "off"
        for csp in response.headers.get_all("Content-Security-Policy"):
            cleaned = ",".join(";".join(part for part in policy.split(";") if not
                re.match(r"\s*report-(?:to|uri)(?:\s|$)", part, re.I)) for policy in csp.split(","))
            response.headers.set_all("Content-Security-Policy", [cleaned])
        if 300 <= response.status_code < 400 and "location" in response.headers:
            destination = target(urljoin(flow.request.url, response.headers["location"]))
            if (reason != "document" or not session or session.phase != "loading" or
                    session.revision != flow.metadata["revision"] or not destination or
                    without_fragment(destination) in session.visited or len(session.visited) >= 5):
                self.deny(flow, identifier, "redirect")
            else:
                session.expected = without_fragment(destination)

    def error(self, flow):
        identifier, _ = self.session(flow)
        receipt("error", "transport", identifier, flow.request.method, flow.request.url)


addons = [Policy()]

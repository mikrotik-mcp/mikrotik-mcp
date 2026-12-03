"""Offline backend DNS regression. Run with: python3 dualstack.py IMAGE linux/arm64"""

import contextlib
import csv
import hashlib
import io
import ipaddress
from pathlib import Path
import socket
import socketserver
import struct
import subprocess
import sys
import tempfile
import threading
import time
import uuid


class DNS(socketserver.BaseRequestHandler):
    def handle(self):
        query, udp = self.request
        offset = 12
        while query[offset]:
            offset += query[offset] + 1
        question = query[12:offset + 5]
        kind = struct.unpack_from("!H", query, offset + 1)[0]
        address = {1: self.server.ipv4, 28: "2001:db8::abad"}.get(kind)
        answer = b""
        if address:
            data = ipaddress.ip_address(address).packed
            answer = b"\xc0\x0c" + struct.pack("!HHIH", kind, 1, 15, len(data)) + data
        header = query[:2] + struct.pack("!HHHHH", 0x8180, 1, int(bool(answer)), 0, 0)
        udp.sendto(header + question + answer, self.client_address)


class Echo(socketserver.StreamRequestHandler):
    def handle(self):
        if self.server.server_address[1] == 5222:
            if not self.rfile.readline(128).startswith(b"PROXY "):
                return
        data = self.rfile.readline(128)
        if self.server.server_address[1] == 443 and data == b"upload\n":
            digest = hashlib.sha256(self.rfile.read()).hexdigest().encode()
            time.sleep(2)
            self.wfile.write(digest)
            return
        if data:
            self.wfile.write(data)


def fixture():
    ipv4 = socket.gethostbyname(socket.gethostname())
    with contextlib.ExitStack() as stack:
        dns = stack.enter_context(socketserver.ThreadingUDPServer(("0.0.0.0", 53), DNS))
        dns.ipv4 = ipv4
        servers = [dns]
        for port in (5222, 443):
            servers.append(stack.enter_context(socketserver.ThreadingTCPServer(("0.0.0.0", port), Echo)))
        for server in servers:
            server.daemon_threads = True
            threading.Thread(target=server.serve_forever, daemon=True).start()
        threading.Event().wait()


def check_transports(host):
    for port in (5222, 587):
        with socket.create_connection((host, port), timeout=3) as sock:
            sock.sendall(b"probe\n")
            if sock.makefile("rb").readline(128) != b"probe\n":
                raise ValueError(f"TCP {port} did not reach its IPv4 origin")


def check_media_receipt(host):
    payload = bytes(range(256)) * 8192
    with socket.create_connection((host, 587), timeout=8) as sock:
        sock.sendall(b"upload\n" + payload)
        sock.shutdown(socket.SHUT_WR)
        if sock.makefile("rb").read() != hashlib.sha256(payload).hexdigest().encode():
            raise ValueError("Missing or incomplete media upload receipt")


def docker(*args, check=True):
    return subprocess.run(["docker", *args], check=check, capture_output=True,
                          text=True, timeout=90).stdout.strip()


def container_ip(name):
    return docker("inspect", "--format", "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}", name)


def test(image, platform):
    prefix = "wa-dual-" + uuid.uuid4().hex[:8]
    net, origin, proxy = (prefix + suffix for suffix in ("-net", "-origin", "-proxy"))
    script = str(Path(__file__).resolve())
    try:
        # An internal IPv4-only bridge reproduces the router's lack of an IPv6 route.
        docker("network", "create", "--internal", "--ipv6=false", net)
        docker("run", "-d", "--network", net, "--name", origin, "-v", script + ":/test.py:ro",
               "python:3.13-alpine", "python", "/test.py", "--fixture")
        with tempfile.TemporaryDirectory() as work:
            resolver = Path(work) / "resolv.conf"
            resolver.write_text("nameserver " + container_ip(origin) + "\n")
            docker("run", "-d", "--network", net, "--platform", platform, "--name", proxy,
                   "-v", str(resolver) + ":/etc/resolv.conf:ro", "-e", "WA_ACCESS_MODE=public", image)
            for host in ("g.whatsapp.net", "whatsapp.net"):
                for kind, answer in (("a", container_ip(origin)), ("aaaa", "2001:db8::abad")):
                    result = docker("exec", proxy, "nslookup", "-query=" + kind, host, container_ip(origin))
                    if answer not in result.split("Name:")[-1]:
                        raise ValueError(f"DNS fixture failed: {kind} {host}")
            # The packaged backends run their healthy L4 checks every 60s.
            deadline = time.monotonic() + 90
            while time.monotonic() < deadline:
                try:
                    docker("exec", origin, "python", "/test.py", "--probe", container_ip(proxy))
                    body = docker("exec", proxy, "curl", "-fsS", "http://127.0.0.1:8199/;csv")
                    rows = list(csv.DictReader(io.StringIO(body.removeprefix("# "))))
                    statuses = {row["svname"]: row["check_status"] for row in rows}
                    if all(statuses.get(key) == "L4OK" for key in ("g_whatsapp_net_5222", "whatsapp_net_443")):
                        break
                except (ValueError, subprocess.CalledProcessError):
                    pass
                time.sleep(1)
            else:
                raise RuntimeError("chat or media failed to reach its IPv4 origin")
            try:
                docker("exec", origin, "python", "/test.py", "--media-receipt", container_ip(proxy))
            except subprocess.CalledProcessError as err:
                raise RuntimeError(err.stderr.strip()) from err
            print(platform, "chat and media forwarded over IPv4; delayed 2 MiB upload receipt verified")
    finally:
        docker("rm", "-f", proxy, origin, check=False)
        docker("network", "rm", net, check=False)


if __name__ == "__main__":
    if sys.argv[1] == "--fixture":
        fixture()
    elif sys.argv[1] == "--probe":
        check_transports(sys.argv[2])
    elif sys.argv[1] == "--media-receipt":
        check_media_receipt(sys.argv[2])
    else:
        test(sys.argv[1], sys.argv[2])

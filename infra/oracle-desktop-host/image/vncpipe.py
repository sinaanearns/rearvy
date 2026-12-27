#!/usr/bin/env python3
"""Pipes stdin/stdout to the screen's VNC server (localhost only). The host runs this with `docker exec -i`
so a viewer reaches only its own desktop; nothing listens on the container network."""
import os
import select
import socket
import sys

sock = socket.create_connection(("127.0.0.1", 5900), timeout=5)
sock.settimeout(None)
stdin, stdout = sys.stdin.fileno(), sys.stdout.fileno()
while True:
    ready, _, _ = select.select([stdin, sock], [], [])
    if stdin in ready:
        data = os.read(stdin, 65536)
        if not data:
            break
        sock.sendall(data)
    if sock in ready:
        data = sock.recv(65536)
        if not data:
            break
        os.write(stdout, data)

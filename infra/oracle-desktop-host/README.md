# Rearvy desktop host

Gives every Rearvy client their own private cloud computer (a Linux desktop with a browser, office apps and a shell
workspace) on a machine you already have, for example an **Oracle Cloud Always Free** instance. No per-minute bill.

```
Rearvy (website)  ──HTTPS + secret──▶  host (server.mjs)  ──docker──▶  one container per client
```

- One container per client, with its own disk (files survive restarts), 1.5 GB RAM, 1 CPU, no extra privileges.
- Desktops reach the public internet and **nothing internal**: private ranges, other desktops and the cloud metadata
  address are blocked by firewall rules `setup-oracle.sh` installs.
- The host stops a desktop after 5 idle minutes and refuses new ones past `MAX_RUNNING` (default 6).

## 1. Get the free machine

Oracle Cloud → Compute → create an instance, shape **VM.Standard.A1.Flex (Ampere ARM)**, 4 OCPU / 24 GB (the Always
Free maximum), image **Ubuntu 22.04/24.04 aarch64**. Add your SSH key. You do **not** need to open any inbound port.

## 2. Install the host

```bash
git clone <your repo> && cd rearvy2.0/infra/oracle-desktop-host
sudo bash setup-oracle.sh
```

It installs Docker and Node, builds the image, adds the firewall rules, and starts the service on
`127.0.0.1:8787`. At the end it prints your **secret**; it is also in `/opt/rearvy-desktop-host/host.env`.

## 3. Make it reachable over HTTPS (free)

Use a Cloudflare Tunnel so no port is opened on the machine:

```bash
# on the Oracle machine, with a free Cloudflare account and a domain on it
sudo cloudflared tunnel login
sudo cloudflared tunnel create rearvy-desktops
sudo cloudflared tunnel route dns rearvy-desktops desktops.yourdomain.com
sudo cloudflared tunnel run --url http://127.0.0.1:8787 rearvy-desktops   # or install it as a service
```

## 4. Tell Rearvy

In `website/.env.local` (and on your host, for production):

```
ORACLE_DESKTOP_URL=https://desktops.yourdomain.com
ORACLE_DESKTOP_TOKEN=<the secret from step 2>
# optional
ORACLE_MAX_CONCURRENT=6          # keep equal to MAX_RUNNING on the host
ORACLE_FREE_MONTHLY_SECONDS=     # empty = no provider cap
```

The host is tried before Orgo and E2B. When it is full or unreachable, work falls through to them.

## Checking it

```bash
curl -s -H "Authorization: Bearer $TOKEN" https://desktops.yourdomain.com/health
```

## Sizing and limits

A 4-core / 24 GB machine runs about 6–10 busy desktops at once; idle ones are stopped, so it serves many more
clients over a day. Raise `MAX_RUNNING` only if memory allows (each desktop is capped at `CONTAINER_MEMORY`).
Containers are strong isolation but not a VM: keep the host patched (`apt upgrade`, rebuild the image monthly) and
treat the secret like a password. Rotating it: edit `host.env`, `systemctl restart rearvy-desktop-host`, update
`ORACLE_DESKTOP_TOKEN`.

## Tests

`node --test test/actions.test.mjs`

## Live view

Each desktop runs `x11vnc` on its own localhost. The browser (noVNC) connects to `ws(s)://<host>/live?ticket=...`; the host checks the ticket (signed with `HOST_TOKEN`, names one computer, expires in two minutes) and pipes the socket into that container with `docker exec -i ... vncpipe.py`, so nothing listens on the container network and a viewer can only ever reach its own desktop. Rearvy mints the ticket at `POST /api/work/computer/live`. If the browser reaches the host at a different address than the server does, set `ORACLE_DESKTOP_PUBLIC_URL` (production needs https so the page may open `wss://`). After changing the image, rebuild it and remove old containers (`docker rm -f $(docker ps -aq --filter label=rearvy=desktop)`); their files live in volumes and survive.

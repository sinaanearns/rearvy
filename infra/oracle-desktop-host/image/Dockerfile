# One Linux desktop per Rearvy client: a virtual screen, a window manager, browsers and a shell workspace.
# Builds on x86 and on Oracle's free ARM (Ampere) machines alike.
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive DISPLAY=:99 LANG=C.UTF-8
RUN apt-get update && apt-get install -y --no-install-recommends \
      xvfb openbox xdotool imagemagick x11-utils dbus-x11 x11vnc x11-xserver-utils tint2 xterm pcmanfm adwaita-icon-theme papirus-icon-theme jgmenu \
      chromium firefox-esr fonts-liberation fonts-noto-color-emoji \
      libreoffice-writer libreoffice-calc \
      python3 python3-pip python3-websockets nodejs npm git curl ca-certificates unzip zip procps \
    && rm -rf /var/lib/apt/lists/*

# The container is the sandbox, so the browser's own sandbox (which needs privileges we drop) is off.
RUN mkdir -p /etc/chromium.d /etc/chromium/policies/managed \
 && echo 'export CHROMIUM_FLAGS="$CHROMIUM_FLAGS --no-sandbox --disable-dev-shm-usage --no-first-run --no-default-browser-check --test-type --disable-session-crashed-bubble --hide-crash-restore-bubble --remote-debugging-port=9222 --user-data-dir=/home/agent/chromium-profile --start-maximized --window-position=0,0 --window-size=1024,768"' > /etc/chromium.d/rearvy \
 && echo '{"DownloadDirectory":"/vercel/sandbox/downloads","PromptForDownloadLocation":false,"DefaultBrowserSettingEnabled":false}' > /etc/chromium/policies/managed/rearvy.json

# The workspace path the Rearvy tools use (COMPUTER_WORKDIR).
RUN useradd --create-home --uid 1000 --shell /bin/bash agent \
 && mkdir -p /vercel/sandbox/downloads \
 && chown -R agent:agent /vercel/sandbox

COPY entrypoint.sh cdp.py vncpipe.py /usr/local/bin/
RUN chmod +x /usr/local/bin/entrypoint.sh /usr/local/bin/cdp.py /usr/local/bin/vncpipe.py
USER agent
WORKDIR /vercel/sandbox
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]

#!/bin/sh
# Starts the virtual screen and window manager, then stays alive until the container is stopped.
rm -f /tmp/.X99-lock
Xvfb :99 -screen 0 1024x768x24 -nolisten tcp &
for i in 1 2 3 4 5 6 7 8 9 10; do xdpyinfo -display :99 >/dev/null 2>&1 && break; sleep 0.3; done
openbox &
# A normal desktop: a wallpaper colour and a taskbar with launchers, so the screen is never an empty black box
# when the last window is closed. Apps that are not installed are simply missing from the launcher.
xsetroot -display :99 -solid "#1f2a44" 2>/dev/null
mkdir -p "$HOME/.config/tint2" "$HOME/.local/share/applications" "$HOME/.local/share/icons" "$HOME/.config/gtk-3.0" "$HOME/.config/jgmenu"
# Windows 11 look: Papirus icons, a centred taskbar with a Start button that opens the app menu.
printf '[Settings]\ngtk-icon-theme-name=Papirus\ngtk-theme-name=Adwaita\ngtk-font-name=Sans 10\n' > "$HOME/.config/gtk-3.0/settings.ini"
cat > "$HOME/.local/share/icons/rearvy-start.svg" <<'SVG'
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><g fill="#4cc2ff"><rect x="6" y="6" width="17" height="17" rx="2"/><rect x="25" y="6" width="17" height="17" rx="2"/><rect x="6" y="25" width="17" height="17" rx="2"/><rect x="25" y="25" width="17" height="17" rx="2"/></g></svg>
SVG
printf '[Desktop Entry]\nType=Application\nName=Start\nExec=jgmenu_run\nIcon=%s\nTerminal=false\n' "$HOME/.local/share/icons/rearvy-start.svg" > "$HOME/.local/share/applications/rearvy-start.desktop"
printf 'csv_cmd = pmenu\nmenu_halign = center\nmenu_valign = bottom\nmenu_margin_y = 44\nmenu_width = 300\nmenu_radius = 8\ncolor_menu_bg = #1c2333 96\ncolor_norm_fg = #ffffff 100\ncolor_sel_bg = #33405c 100\nicon_size = 22\nfont = Sans 11\nitem_height = 30\n' > "$HOME/.config/jgmenu/jgmenurc"
{
  echo "panel_items = :LT:C"
  echo "panel_padding = 8 2 8"
  echo "panel_position = bottom center horizontal"
  echo "panel_size = 100% 44"
  echo "taskbar_mode = single_desktop"
  echo "launcher_icon_size = 28"
  echo "launcher_padding = 6 4 8"
  echo "launcher_item_app = $HOME/.local/share/applications/rearvy-start.desktop"
  for app in chromium firefox-esr pcmanfm libreoffice-writer libreoffice-calc xterm; do
    for dir in /usr/share/applications "$HOME/.local/share/applications"; do
      [ -f "$dir/$app.desktop" ] && echo "launcher_item_app = $dir/$app.desktop"
    done
  done
  echo "time1_format = %H:%M"
  echo "time1_font = sans 10"
  echo "background_color = #101828 100"
} > "$HOME/.config/tint2/tint2rc"
tint2 -c "$HOME/.config/tint2/tint2rc" >/dev/null 2>&1 &

# Wallpaper and desktop icons, like an ordinary PC: a deep blue screen with a magenta glow, and the apps on it.
WALLPAPER="$HOME/wallpaper.png"
convert -size 1024x768 -define gradient:center=512,560 -define gradient:radii=560,430 radial-gradient:'#c026d3-#0b1038' "$WALLPAPER" 2>/dev/null
mkdir -p "$HOME/Desktop" "$HOME/.config/pcmanfm/default" "$HOME/.config/libfm"
for app in chromium firefox-esr libreoffice-writer libreoffice-calc xterm pcmanfm; do
  [ -f "/usr/share/applications/$app.desktop" ] && cp "/usr/share/applications/$app.desktop" "$HOME/Desktop/$app.desktop" && chmod +x "$HOME/Desktop/$app.desktop"
done
ln -sfn /vercel/sandbox/downloads "$HOME/Desktop/Downloads"
printf '[config]\nquick_exec=1\n' > "$HOME/.config/libfm/libfm.conf"
printf '[*]\nwallpaper_mode=crop\nwallpaper=%s\ndesktop_bg=#0b1038\ndesktop_fg=#ffffff\ndesktop_shadow=#000000\nshow_wm_menu=0\nsort=mtime;ascending;\nshow_documents=0\nshow_trash=0\nshow_mounts=0\n' "$WALLPAPER" > "$HOME/.config/pcmanfm/default/desktop-items-0.conf"
pcmanfm --desktop --profile default >/dev/null 2>&1 &
# The live view: VNC on localhost only, reached through the host (vncpipe.py), never over the container network.
x11vnc -display :99 -localhost -rfbport 5900 -forever -shared -nopw -noxdamage -quiet >/dev/null 2>&1 &
exec sleep infinity

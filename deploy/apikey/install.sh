#!/usr/bin/env bash
# Installs the /apikey host watcher (run as root from the bot checkout):
#
#   sudo deploy/apikey/install.sh
#
# Copies the apply script to /usr/local/sbin, the units to /etc/systemd/system,
# prepares the exchange folder data/apikey/ (uid 1000 = node in the bot image) and
# enables sweepline-apikey.path.
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bot_dir="$(cd "$script_dir/../.." && pwd)"
exchange_dir="$bot_dir/data/apikey"

[[ $EUID -eq 0 ]] || { echo "please run as root" >&2; exit 1; }
if [[ "$bot_dir" != /root/workspace/Xclipsen-Bot ]]; then
  echo "note: the units watch /root/workspace/Xclipsen-Bot; adjust them for $bot_dir" >&2
fi

install -m 700 -o root -g root "$script_dir/sweepline-apikey-apply" /usr/local/sbin/sweepline-apikey-apply
install -m 644 -o root -g root "$script_dir/sweepline-apikey.path" /etc/systemd/system/sweepline-apikey.path
install -m 644 -o root -g root "$script_dir/sweepline-apikey.service" /etc/systemd/system/sweepline-apikey.service
install -d -m 700 -o 1000 -g 1000 "$exchange_dir"
install -d -m 700 -o root -g root /var/lib/sweepline-apikey

systemctl daemon-reload
systemctl enable --now sweepline-apikey.path
systemctl --no-pager status sweepline-apikey.path | head -n 5

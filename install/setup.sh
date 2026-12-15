#!/usr/bin/env bash
# Installs or updates PanelAtlas on Debian/Ubuntu (for example inside a Proxmox LXC).
# Run as root from the unpacked repository:  bash install/setup.sh
# Data lives in /var/lib/verteiler and is kept on updates.
set -euo pipefail
# Port: VERTEILER_PORT, else the port of the existing installation (updates keep it), else 8080
PORT="${VERTEILER_PORT:-$(grep -o -- '--port [0-9]*' /etc/systemd/system/verteiler.service 2>/dev/null | grep -o '[0-9]*' || true)}"
PORT="${PORT:-8080}"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ "$(id -u)" = 0 ] || { echo "Please run as root."; exit 1; }

export DEBIAN_FRONTEND=noninteractive
# apt: retries and timeouts, so a hanging mirror does not block for minutes.
# IPv4 is forced (broken IPv6 is the most common cause of hanging downloads); disable with VERTEILER_IPV6=1.
APT_OPTS=(-o Acquire::Retries=3 -o Acquire::http::Timeout=25 -o Acquire::https::Timeout=25 -o Dpkg::Use-Pty=0)
[ "${VERTEILER_IPV6:-0}" = 1 ] || APT_OPTS+=(-o Acquire::ForceIPv4=true)
echo "==> [1/4] Updating package lists"
apt-get "${APT_OPTS[@]}" update
echo "==> [2/4] Installing system packages (Python, Cairo, fonts, rclone)"
apt-get "${APT_OPTS[@]}" install -y --no-install-recommends python3 python3-venv python3-pip libcairo2 fonts-dejavu-core ca-certificates curl rclone

id verteiler >/dev/null 2>&1 || useradd --system --create-home --home-dir /var/lib/verteiler --shell /usr/sbin/nologin verteiler
mkdir -p /opt/verteiler /var/lib/verteiler
rm -rf /opt/verteiler/app
cp -r "$SRC/app" "$SRC/requirements.txt" /opt/verteiler/
find /opt/verteiler/app -name __pycache__ -type d -prune -exec rm -rf {} +
echo "==> [3/4] Installing Python packages"
[ -d /opt/verteiler/venv ] || python3 -m venv /opt/verteiler/venv
/opt/verteiler/venv/bin/pip install --disable-pip-version-check --progress-bar off --timeout 30 --retries 3 -r /opt/verteiler/requirements.txt
chown -R verteiler:verteiler /var/lib/verteiler

echo "==> [4/4] Setting up and starting the service"
cat > /etc/systemd/system/verteiler.service <<UNIT
[Unit]
Description=PanelAtlas
After=network-online.target
Wants=network-online.target

[Service]
User=verteiler
Group=verteiler
WorkingDirectory=/opt/verteiler
Environment=VERTEILER_DATA=/var/lib/verteiler
ExecStart=/opt/verteiler/venv/bin/uvicorn app.main:app --host 0.0.0.0 --port ${PORT}
Restart=on-failure
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
UNIT
# Update from the web interface: the app creates /var/lib/verteiler/update-request, systemd then runs
# self-update.sh as root (downloads the current version from GitHub and runs this script again).
install -m 0755 "$SRC/install/self-update.sh" /opt/verteiler/self-update.sh
cat > /etc/systemd/system/verteiler-update.service <<UNIT
[Unit]
Description=PanelAtlas update from GitHub

[Service]
Type=oneshot
ExecStart=/opt/verteiler/self-update.sh
TimeoutStartSec=1800
UNIT
cat > /etc/systemd/system/verteiler-update.path <<UNIT
[Unit]
Description=PanelAtlas update request from the web interface

[Path]
PathExists=/var/lib/verteiler/update-request

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable -q verteiler
systemctl enable -q --now verteiler-update.path
systemctl restart verteiler
sleep 2
systemctl is-active -q verteiler || { journalctl -u verteiler -n 30 --no-pager; echo "The service does not start."; exit 1; }
IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo
echo "Done. Web interface: http://${IP:-<container-ip>}:${PORT}"
echo "Data: /var/lib/verteiler   Service: systemctl status verteiler   Logs: journalctl -u verteiler"

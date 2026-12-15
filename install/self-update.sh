#!/usr/bin/env bash
# Update aus der App heraus. Läuft als root über verteiler-update.service, sobald die App die Datei
# /var/lib/verteiler/update-request anlegt (verteiler-update.path). Lädt den aktuellen Stand von GitHub und
# führt install/setup.sh aus; die Daten bleiben erhalten. Ergebnis: update-status.json und update.log.
# Alles steckt in main(), damit bash das Skript komplett gelesen hat, bevor setup.sh es ersetzt.
set -uo pipefail

main() {
  local data=/var/lib/verteiler repo="${PANELATLAS_REPO:-xpistaki-bit/PanelAtlas}" branch="${PANELATLAS_BRANCH:-main}"
  local log="$data/update.log" st="$data/update-status.json" src
  rm -f "$data/update-request"
  exec >"$log" 2>&1
  status() {
    printf '{"state":"%s","time":"%s","detail":"%s"}\n' "$1" "$(date -Iseconds)" "$2" >"$st"
    chown verteiler:verteiler "$st" "$log" 2>/dev/null || true
  }
  status running ""
  echo "==> Update von https://github.com/$repo ($branch), $(date)"
  src="$(mktemp -d /tmp/verteiler-src-XXXXXX)"
  if ! curl -fsSL --retry 3 --max-time 300 "https://github.com/$repo/archive/refs/heads/$branch.tar.gz" | tar -xz -C "$src" --strip-components=1 \
     || [ ! -f "$src/install/setup.sh" ]; then
    echo "Download fehlgeschlagen"; status failed "download"; rm -rf "$src"; return 1
  fi
  # Sicherung der Daten vor dem Update (die letzten drei bleiben erhalten)
  mkdir -p /var/backups/verteiler
  tar -czf "/var/backups/verteiler/daten-$(date +%Y%m%d-%H%M%S).tar.gz" -C /var/lib --exclude=verteiler/tmp verteiler || true
  ls -1t /var/backups/verteiler/daten-*.tar.gz 2>/dev/null | tail -n +4 | xargs -r rm -f
  if bash "$src/install/setup.sh"; then
    status done ""
  else
    status failed "setup"
  fi
  rm -rf "$src"
}

main "$@"
exit

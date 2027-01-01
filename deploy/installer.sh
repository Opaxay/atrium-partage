#!/usr/bin/env bash
# Atrium — installation sur un serveur Linux (systemd). Sans sudo : les deux commandes qui en ont besoin sont affichées à la fin.
# Relançable sans risque : une config existante est gardée, les services sont réécrits puis redémarrés.
#   --sans-services : prépare les dossiers et la config seulement
set -euo pipefail
dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
conf="$HOME/.config/atrium" unites="$HOME/.config/systemd/user" port="${BB_PORT:-4317}"
dire() { printf '%s\n' "$*"; }
stop() { dire "✗ $*" >&2; exit 1; }

[ "$(uname -s)" = Linux ] || stop "Atrium s'installe sur un serveur Linux."
[ "$(id -u)" != 0 ] || stop "Lance ce script avec ton compte normal, pas en root."
node="$(command -v node || true)"
[ -n "$node" ] || stop "Node.js est absent. Installe la version 20 ou plus récente (https://nodejs.org)."
[ "$("$node" -p 'process.versions.node.split(".")[0]')" -ge 20 ] || stop "Node $("$node" -v) est trop ancien : il faut la version 20 ou plus."
case "$dir$node" in *[[:space:]%]*) stop "Le chemin d'Atrium ou de Node contient une espace ou un % : déplace le dossier." ;; esac

umask 077
mkdir -p "$HOME/Atrium/data" "$HOME/Atrium/Argent/import" "$HOME/Atrium/Agenda" "$HOME/Atrium/Fichiers/Documents/Notes" "$conf"

if [ ! -e "$conf/config.json" ]; then
  nom=""; banque=""
  if [ -t 0 ]; then
    read -r -p "Ton prénom (affiché sur l'accueil) : " nom || true
    read -r -p "Le nom de ta banque (facultatif) : " banque || true
  fi
  NOM="$nom" BANQUE="$banque" "$node" -e '
    const c = { nom: process.env.NOM.trim(), banque: process.env.BANQUE.trim(), masques: [], claude: { actif: false },
      disques: [{ nom: "Système", point: "/", min: 0.1 }], services: [] };
    require("fs").writeFileSync(process.argv[1], JSON.stringify(c, null, 2) + "\n", { mode: 0o600, flag: "wx" });' "$conf/config.json"
  dire "✓ config créée : $conf/config.json"
else dire "✓ config existante gardée : $conf/config.json"; fi

[ "${1:-}" = --sans-services ] && { dire "✓ dossiers prêts (services non installés)"; exit 0; }
command -v systemctl >/dev/null || stop "systemd est absent : lance « node server.js » et « node gardien/index.js » avec ton propre gestionnaire."

# Adresse et compte Tailscale : seul CE compte pourra ouvrir Atrium
hote="" login=""
if command -v tailscale >/dev/null; then
  etat="$(tailscale status --json 2>/dev/null || true)"
  if [ -n "$etat" ]; then
    lu="$(printf '%s' "$etat" | "$node" -e '
      let s = ""; process.stdin.on("data", d => s += d).on("end", () => { try { const j = JSON.parse(s);
        const h = (j.Self.DNSName || "").replace(/\.$/, ""), u = (j.User[j.Self.UserID] || {}).LoginName || "";
        console.log((/^[a-z0-9.-]+\.ts\.net$/i.test(h) ? h : "") + " " + (/^[^\s%"\x27\\]+@[^\s%"\x27\\]+$/.test(u) ? u : "")); } catch { console.log(" "); } });')"
    hote="${lu%% *}" login="${lu#* }"
  fi
fi
acces=""
if [ -n "$hote" ] && [ -n "$login" ]; then acces="Environment=BB_HOSTS=$hote
Environment=BB_TS_USERS=$login"
else dire "! Tailscale n'est pas connecté : Atrium ne sera pas joignable. Connecte-le (sudo tailscale up) puis relance ce script."; fi

fuseau="$(timedatectl show -p Timezone --value 2>/dev/null || true)"
mkdir -p "$unites"
unite() {   # nom, description, script
  cat > "$unites/$1.service" <<U
[Unit]
Description=$2
After=network-online.target

[Service]
WorkingDirectory=$dir
Environment=PATH=$(dirname "$node"):%h/.local/bin:/usr/local/bin:/usr/bin:/bin
Environment=TZ=${fuseau:-Europe/Paris}
Environment=BB_PORT=$port
$acces
ExecStart=$node $3
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
U
}
unite atrium "Atrium - panel personnel" server.js
unite atrium-gardien "Atrium - gardien des services" gardien/index.js
systemctl --user daemon-reload
systemctl --user enable --quiet atrium atrium-gardien
systemctl --user restart atrium atrium-gardien
sleep 3
systemctl --user is-active --quiet atrium || stop "Atrium ne démarre pas : journalctl --user -u atrium -n 50"
dire "✓ Atrium tourne sur 127.0.0.1:$port"

echo; dire "Il reste deux commandes à lancer toi-même :"
dire "  sudo loginctl enable-linger $(id -un)      # garde Atrium allumé quand tu n'es pas connecté"
dire "  sudo tailscale serve --bg $port            # le publie sur TON réseau Tailscale, pas sur Internet"
[ -n "$hote" ] && echo && dire "Puis ouvre : https://$hote"
exit 0

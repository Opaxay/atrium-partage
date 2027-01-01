#!/usr/bin/env bash
# Atrium — mise à jour automatique depuis GitHub (lancée toutes les 5 minutes par atrium-update.timer).
#   Seulement si : la branche courante est main, l'arbre de travail est propre, et origin/main a avancé en avance rapide.
#   Alors : git merge --ff-only, node --check des fichiers JS serveur, dépendances npm si package*.json a changé,
#   redémarrage d'atrium seulement si le code serveur a changé (server.js, lib/, package*.json), contrôle qu'il répond.
#   Interface seule (public/) : pas de redémarrage ; le serveur sert les nouveaux fichiers et la version de l'interface
#   (empreinte de public/, lib/maj.js) change toute seule : Mac, PC et iPhone se rechargent au premier moment calme.
#   Échec d'un contrôle : retour au commit précédent, redémarrage, et ce commit distant est mis de côté (pas de boucle).
#   Journal : journalctl --user -u atrium-update
# Copie installée : ~/.local/bin/atrium-update (rafraîchie ici après chaque mise à jour réussie).
# Tout le script est dans main() : bash le lit en entier avant de l'exécuter, même si git remplace ce fichier.
main() {
  set -u
  export PATH="$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin"
  local dir="${ATRIUM_DIR:-$HOME/Atrium/atrium-ui}" branche=main
  local etat="${XDG_STATE_HOME:-$HOME/.local/state}/atrium"
  local port="${BB_PORT:-4317}" svc="${ATRIUM_SERVICE:-atrium}"
  log() { echo "atrium-update: $*"; }
  # Dépendances npm (production seulement) d'après package-lock.json ; rien à faire s'il n'y en a pas.
  deps_npm() {
    [ -f package.json ] || return 0
    if ! node -e 'const p=require("./package.json");process.exit(Object.keys(p.dependencies||{}).length?0:1)'; then return 0; fi
    log "dépendances npm modifiées : installation"
    if [ -f package-lock.json ]; then npm ci --omit=dev --no-audit --no-fund --loglevel=error
    else npm install --omit=dev --no-audit --no-fund --loglevel=error; fi || { log "npm a échoué"; return 1; }
  }
  mkdir -p "$etat"

  exec 9>"$etat/update.lock"
  flock -n 9 || { log "déjà en cours"; return 0; }
  cd "$dir" || { log "dossier introuvable : $dir"; return 1; }

  local cur
  cur=$(git symbolic-ref --short -q HEAD || echo "(tête détachée)")
  if [ "$cur" != "$branche" ]; then log "branche courante « $cur » (pas $branche) : rien à faire"; return 0; fi

  timeout 90 git fetch --quiet origin "$branche" || { log "git fetch a échoué ou a dépassé 90 s (réseau ?)"; return 1; }
  local avant distant
  avant=$(git rev-parse HEAD); distant=$(git rev-parse "origin/$branche")
  [ "$avant" = "$distant" ] && return 0
  if ! git merge-base --is-ancestor "$avant" "$distant"; then
    git merge-base --is-ancestor "$distant" "$avant" || log "main local et origin/main ont divergé (${avant:0:7} / ${distant:0:7}) : rien fait"
    return 0
  fi
  if [ "$(cat "$etat/rejete" 2>/dev/null)" = "$distant" ]; then return 0; fi   # déjà essayé et refusé : on attend le commit suivant
  if [ -n "$(git status --porcelain)" ]; then
    log "modifications locales non commitées : mise à jour vers ${distant:0:7} suspendue, rien touché"
    git status --porcelain | head -20 | sed 's/^/atrium-update:   /'
    return 0
  fi

  log "mise à jour ${avant:0:7} → ${distant:0:7}"
  git log --oneline "$avant..$distant" | sed 's/^/atrium-update:   /'
  if ! git merge --ff-only --quiet "$distant"; then log "git merge --ff-only a échoué : rien changé"; return 1; fi

  local f ok=1 change serveur=0 deps=0
  change=$(git diff --name-only "$avant" "$distant")
  echo "$change" | grep -qE '^(server\.js|lib/|gardien/|package(-lock)?\.json)' && serveur=1
  echo "$change" | grep -qE '^package(-lock)?\.json$' && deps=1
  for f in server.js lib/*.js gardien/*.js gardien/blocs/*.js public/js/*.mjs; do
    [ -f "$f" ] || continue
    node --check "$f" || { log "node --check en échec : $f"; ok=0; break; }
  done
  if [ $ok = 1 ] && [ $deps = 1 ]; then deps_npm || ok=0; fi
  if [ $ok = 1 ] && [ $serveur = 0 ]; then log "OK : interface seule (${distant:0:7}), servie sans redémarrage"; fi
  if [ $ok = 1 ] && [ $serveur = 1 ]; then
    systemctl --user restart "$svc" || { log "redémarrage d'atrium en échec"; ok=0; }
    echo "$change" | grep -qE '^(gardien|lib)/' && systemctl --user try-restart atrium-gardien
  fi
  if [ $ok = 1 ] && [ $serveur = 1 ]; then
    local i code=000
    for i in 1 2 3 4 5 6 7 8 9 10; do
      sleep 2
      code=$(curl -s -o /dev/null -m 3 -w '%{http_code}' "http://127.0.0.1:$port/api/ping" || true)
      [ "$code" != 000 ] && systemctl --user is-active --quiet "$svc" && break
    done
    if [ "$code" = 000 ] || ! systemctl --user is-active --quiet "$svc"; then log "atrium ne répond pas après redémarrage"; ok=0; fi
  fi

  if [ $ok = 1 ]; then
    log "OK : atrium tourne sur ${distant:0:7}"
    rm -f "$etat/rejete"
    if [ -f deploy/auto-update.sh ] && ! cmp -s deploy/auto-update.sh "$HOME/.local/bin/atrium-update"; then
      install -m 755 deploy/auto-update.sh "$HOME/.local/bin/atrium-update" && log "script de mise à jour rafraîchi"
    fi
    return 0
  fi

  log "ÉCHEC : retour à ${avant:0:7}, ${distant:0:7} mis de côté jusqu'au prochain commit"
  echo "$distant" > "$etat/rejete"
  git reset --quiet --hard "$avant"   # l'arbre était propre avant la mise à jour : seul le code tiré est défait
  [ $deps = 1 ] && { deps_npm || log "dépendances npm : retour en arrière incomplet"; }
  systemctl --user restart "$svc" || log "redémarrage après retour en arrière en échec"
  return 1
}
main "$@"
exit $?

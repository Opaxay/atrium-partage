# Installer Atrium

## Ce qu'il te faut

- un serveur Linux avec systemd, allumé en permanence (un vieux PC ou un mini-PC suffit) ;
- Node.js 20 ou plus et git ;
- un compte [Tailscale](https://tailscale.com) à toi, avec l'appli installée sur le serveur et sur chaque appareil.

## 1. Récupérer le code

```bash
git clone <adresse-du-dépôt> ~/Atrium/atrium-ui
```

## 2. Connecter Tailscale

```bash
sudo tailscale up
```

Dans la console Tailscale, page DNS, active **MagicDNS** et **HTTPS Certificates**.

## 3. Lancer l'installateur

```bash
bash ~/Atrium/atrium-ui/deploy/installer.sh
```

Il demande ton prénom et ta banque, crée tes dossiers, puis démarre Atrium et son gardien. Il n'autorise que **ton** compte Tailscale à ouvrir le panel.

Il affiche à la fin deux commandes `sudo` à lancer toi-même, puis l'adresse à ouvrir.

> N'utilise jamais `tailscale funnel` avec Atrium : cette commande publie sur Internet. `tailscale serve` reste dans ton réseau.

## 4. Sur le téléphone

Ouvre l'adresse `https://….ts.net` avec Tailscale activé, puis « Ajouter à l'écran d'accueil ».

# Régler

**Réglages › Général** : prénom, banque, épargne, onglets affichés, onglet Claude.

Le reste se règle dans `~/.config/atrium/config.json`. [config.exemple.json](config.exemple.json) montre tous les champs. Après l'avoir modifié :

```bash
systemctl --user restart atrium atrium-gardien
```

| Champ | Effet |
| --- | --- |
| `disques` | disques surveillés ; `min` est la part libre minimale (0.1 = 10 %) |
| `services` | tes services à surveiller : `systemd`, `minuterie` ou `docker` |
| `fichiers` | dossier montré dans l'onglet Fichiers, et sous-dossiers modifiables |
| `jours` | étiquette d'un jour sur l'Accueil (`"1"` = lundi, `"0"` = dimanche) |

Le gardien redémarre tout seul un service déclaré qui tombe. Ne déclare que ceux pour lesquels ça te convient. Pour un service `systemd` ou une `minuterie`, il s'agit des unités de ton compte (`systemctl --user`).

# Options

## Calendrier

Dépose des fichiers `.ics` dans `~/Atrium/Agenda/`, un par calendrier. Google Agenda, Outlook et Apple savent les exporter. L'affichage est en lecture seule.

## Notifications sur le téléphone

Installe l'appli [ntfy](https://ntfy.sh) et abonne-toi à un sujet au nom long et impossible à deviner. Crée ensuite `~/.config/atrium/ntfy.json` :

```json
{ "serveur": "https://ntfy.sh", "sujet": "remplace-par-un-nom-long-et-secret" }
```

Sur `ntfy.sh`, toute personne qui connaît le nom du sujet lit les messages. Chaque type de notification se règle dans Réglages › Notifications.

## Banque

Atrium ne se connecte à aucune banque. Tu saisis tes opérations à la main, ou tu les importes avec ton propre script : voir [docs/BANQUE.md](docs/BANQUE.md).

## Réveil du PC

Active le Wake-on-LAN sur le PC, puis crée `~/.config/atrium/maison.json` avec son adresse MAC :

```json
{ "pc": { "mac": "AA:BB:CC:DD:EE:FF", "ip": "192.168.0.10" } }
```

## Onglet Claude

Installe et connecte [Claude Code](https://claude.com/claude-code) sur le serveur, puis coche l'onglet dans Réglages › Général. Toute personne qui ouvre ton Atrium peut alors lui faire lancer des commandes sur le serveur.

## Mise à jour automatique

Avec cette option, ton serveur exécute tout seul ce qui arrive sur la branche `main` du dépôt que tu as cloné. Ne l'active que sur **ta propre copie** du dépôt (un fork), sinon son propriétaire peut faire tourner du code chez toi.

```bash
install -Dm755 ~/Atrium/atrium-ui/deploy/auto-update.sh ~/.local/bin/atrium-update
```

```bash
cp ~/Atrium/atrium-ui/deploy/atrium-update.* ~/.config/systemd/user/ && systemctl --user daemon-reload && systemctl --user enable --now atrium-update.timer
```

Sans cette option : `git pull` dans le dossier, puis le redémarrage ci-dessus.

# Sauvegarder

Sauvegarde `~/Atrium/` et `~/.config/atrium/`. Le second contient la clé du Coffre : garde cette copie dans un endroit privé.

# En cas de problème

```bash
journalctl --user -u atrium -n 50
```

- **« Accès local fermé »** : normal sur `http://127.0.0.1:4317`. Passe par l'adresse Tailscale.
- **Accès refusé par l'adresse Tailscale** : connecte Tailscale, puis relance l'installateur pour qu'il enregistre ton adresse et ton compte.
- **Essayer sans Tailscale**, sur la machine elle-même, après avoir arrêté le service (`systemctl --user stop atrium`) :

```bash
cd ~/Atrium/atrium-ui && BB_OPEN_WEB=1 node server.js
```

# Atrium

Un panel personnel que tu héberges toi-même : argent, to-do, calendrier, wishlist, voiture, dettes, projets, atelier 3D, fichiers et état du serveur. L'interface est en français et s'ouvre sur ordinateur et téléphone.

- **Tes données restent chez toi.** Elles vivent dans `~/Atrium/` sur ton serveur, jamais dans ce dépôt.
- **Pas exposé sur Internet.** On y accède par Tailscale, un réseau privé entre tes appareils.
- **Aucune dépendance npm.** Il faut seulement Node.js 20 ou plus.

Pour l'installer, suis [INSTALLATION.md](INSTALLATION.md).

## Comment c'est fait

| Élément | Rôle |
| --- | --- |
| `server.js`, `lib/` | le serveur et l'API, sur `127.0.0.1:4317` |
| `public/` | l'interface, sans étape de compilation |
| `gardien/` | surveille les services et redémarre ceux qui tombent |
| `bb.js` | les mêmes actions en ligne de commande (`node bb.js`) |
| `~/.config/atrium/` | tes réglages et le Coffre (mots de passe chiffrés) |
| `~/Atrium/data/`, `~/Atrium/Argent/` | tes données |

`npm test` lance les tests.

## Ce qui sort de ta machine

Par défaut, rien. Chaque point suivant dépend de ce que tu actives :

- **Colis** : le numéro de suivi part chez La Poste ou DHL quand tu ajoutes un colis.
- **Notifications** : leur texte passe par le serveur ntfy que tu choisis.
- **Projets** : la liste de tes dépôts est lue sur GitHub si la commande `gh` est connectée sur le serveur.
- **Onglet Claude** (désactivé au départ) : tes messages, et ce que Claude lit sur le serveur, partent chez Anthropic.

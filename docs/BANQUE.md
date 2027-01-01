# Importer des opérations bancaires

Atrium ne contient aucun connecteur bancaire. Si tu as un script qui lit tes comptes, il peut lui donner deux choses. Garde tes identifiants hors de ces fichiers.

## Ajouter des opérations au registre

```bash
node ~/Atrium/atrium-ui/bb.js argent-banque operations.json
```

```json
[
  { "date": "2026-01-05", "type": "Dépense", "cat": "Bouffe", "lib": "Boulangerie", "montant": 4.2, "banque": "CB BOULANGERIE 05/01" }
]
```

`type` vaut `Dépense`, `Revenu` ou `Transfert`. `montant` est toujours positif. `banque` est le libellé d'origine. Les lignes sont écrites dans `Argent.csv` et restent « à compléter » dans l'onglet Argent. N'envoie chaque opération qu'une fois : c'est à ton script d'éviter les doublons.

## Afficher le solde et vérifier les prélèvements fixes

Dépose ces fichiers dans `~/Atrium/Argent/import/`.

`banque-soldes.json` :

```json
{
  "lu": "2026-01-05T13:00:00",
  "comptes": [ { "compte": "Compte courant", "type": "checking", "solde": 120.5 } ]
}
```

`banque-operations.json` :

```json
{
  "depuis": "2025-12-01",
  "operations": [
    { "date": "2026-01-03", "libelle": "PRLV LOYER", "montant": -450, "suivi": true, "statut": "registre" }
  ]
}
```

Ici, les dépenses sont négatives. `suivi` vaut `true` pour le compte courant. `statut` vaut `registre` si la ligne est déjà dans Atrium, sinon `nouvelle`.

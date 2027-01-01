/* Atrium — réglages de cette installation (lib/config.js), lus une fois au chargement de la page. */
const DEFAUT = { nom: '', banque: 'Ma banque', epargne: 'Épargne', jours: {}, masques: [], claude: false };
export const CONFIG = Object.assign({}, DEFAUT, await fetch('/api/config', { cache: 'no-store' }).then(r => r.ok ? r.json() : {}).catch(() => ({})));
/* nom, banque, onglets… apparaissent partout : on recharge la page plutôt que de redessiner morceau par morceau */
export const rechargerConfig = () => location.reload();

/* Atrium — accès à l'API du serveur. Chaque écriture est marquée pour ignorer son propre écho temps réel.
   Mode « direct » : page servie par le serveur lui-même (en local ou via Tailscale, marqueur injecté par server.js) :
   chaque appel va au serveur, rien n'est gardé sur l'appareil ; serveur injoignable → écran « hors ligne » (app.js).
   CLOUD : toujours faux (emplacement prévu pour une version sans serveur). */
export const localWrites = {};
export const DIRECT = document.querySelector('meta[name="atrium-mode"]')?.content === 'direct';
export const CLOUD = false;

/* Le serveur ne répond plus (réseau coupé, Tailscale déconnecté, service arrêté) ou refuse l'accès : app.js affiche l'écran « hors ligne ». */
export function signalerCoupure(raison) { dispatchEvent(new CustomEvent('atrium:coupure', { detail: raison })); }

async function call(method, path, body) {
  if (CLOUD) return (await import('./cloud.js')).call(method, path, body);
  let r;
  try {
    r = await fetch(path, {
      method,
      cache: 'no-store',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    signalerCoupure('reseau');
    throw new Error('Serveur injoignable');
  }
  let j = null;
  try { j = await r.json(); } catch {}
  if (!r.ok) {
    if (r.status === 502 || r.status === 503 || r.status === 504) signalerCoupure('reseau');   // proxy Tailscale sans serveur derrière
    else if ((r.status === 403 || r.status === 421) && !j) signalerCoupure('refus');          // accès refusé avant l'API (identité, hôte)
    const err = new Error((j && j.error) || `Erreur ${r.status}`);
    err.status = r.status; err.data = j;   // détails (ex. conflit d'enregistrement d'une note : data.conflit)
    throw err;
  }
  return j;
}

export const get = path => call('GET', path);

export function send(method, path, body, domaine) {
  if (domaine) localWrites[domaine] = Date.now();
  return call(method, path, body ?? {});
}

/* raccourcis documents JSON */
export const doc = name => get('/api/doc/' + name);
export const addItem = (name, list, item) => send('POST', `/api/doc/${name}/${list}`, item, name);
export const updItem = (name, list, id, fields) => send('PUT', `/api/doc/${name}/${list}/${id}`, fields, name);
export const delItem = (name, list, id) => send('DELETE', `/api/doc/${name}/${list}/${id}`, {}, name);
export const patchDoc = (name, fields) => send('PATCH', '/api/doc/' + name, fields, name);

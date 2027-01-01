/* Atrium — type d'un fichier d'après son extension (onglet Fichiers : icônes, aperçus).
   Le reste de l'ancienne vue graphe a été retiré. */
const EXT = {
  image: /^(jpe?g|png|gif|webp|avif|heic|heif|bmp|svg)$/, video: /^(mp4|m4v|mov|webm|mkv|avi)$/, pdf: /^pdf$/,
  d3: /^(stl|3mf|obj|step|stp|f3d|scad|blend)$/,
};
export const typeExt = e => Object.keys(EXT).find(k => EXT[k].test(e || '')) || 'autre';

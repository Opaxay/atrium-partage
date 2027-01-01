"""Atelier — exécute un script build123d et exporte le modèle (GLB pour la vue, STL et STEP pour l'impression).

Usage :
  python atelier_cad.py script <script.py> <dossier_sortie>
  python atelier_cad.py step <fichier.step> <sortie.glb>

Le script est exécuté avec `from build123d import *` déjà fait. Le modèle retenu :
  1) la variable `result` (ou `resultat`) si elle existe ;
  2) sinon les objets passés à show(...) ;
  3) sinon toutes les formes (Shape / Builder) définies au premier niveau.
Plusieurs pièces = un assemblage : chaque pièce garde son nom (label) et sa couleur pour la vue éclatée.
Le résumé (pièces, cotes, volume) est écrit en JSON sur la dernière ligne de la sortie, préfixé par @@ATELIER@@.
"""
import json, os, sys, time, traceback

MARK = '@@ATELIER@@'


def sortie(obj):
    sys.stdout.flush()
    print(MARK + json.dumps(obj, ensure_ascii=False), flush=True)


def formes(ns, shows):
    import build123d as b
    def vers_forme(o):
        if isinstance(o, b.Shape):
            return o
        for attr in ('part', 'sketch', 'line'):   # BuildPart / BuildSketch / BuildLine
            if isinstance(o, getattr(b, 'Build' + attr.capitalize(), ())) and getattr(o, attr, None) is not None:
                return getattr(o, attr)
        return None
    if 'result' in ns or 'resultat' in ns:
        brut = ns.get('result', ns.get('resultat'))
        brut = list(brut) if isinstance(brut, (list, tuple)) else [brut]
        return [(f'piece_{i + 1}', f) for i, f in enumerate(map(vers_forme, brut)) if f is not None]
    if shows:
        return [(n, f) for n, f in ((n, vers_forme(o)) for n, o in shows) if f is not None]
    out = []
    for nom, o in ns.items():
        if nom.startswith('_'):
            continue
        f = vers_forme(o)
        if f is not None and getattr(f, 'volume', 0) > 0:
            out.append((nom, f))
    return out


PALETTE = [(0.18, 0.85, 0.80), (0.82, 0.84, 0.86), (0.16, 0.17, 0.19), (0.55, 0.36, 0.23), (0.98, 0.62, 0.20), (0.55, 0.45, 0.95)]


def resume(pieces):
    infos, vol = [], 0.0
    for nom, f in pieces:
        bb = f.bounding_box()
        v = float(getattr(f, 'volume', 0) or 0)
        vol += v
        infos.append({'nom': nom, 'volume': round(v, 2),
                      'min': [round(bb.min.X, 3), round(bb.min.Y, 3), round(bb.min.Z, 3)],
                      'max': [round(bb.max.X, 3), round(bb.max.Y, 3), round(bb.max.Z, 3)]})
    return infos, round(vol, 2)


def assembler(pieces):
    import build123d as b
    enfants = []
    for i, (nom, f) in enumerate(pieces):
        f = f.copy() if hasattr(f, 'copy') else f
        f.label = nom
        if getattr(f, 'color', None) is None:
            f.color = b.Color(*PALETTE[i % len(PALETTE)])
        enfants.append(f)
    return b.Compound(label='assemblage', children=enfants)


def script(src, dossier):
    import build123d as b
    t0 = time.time()
    shows = []
    def show(*objs, names=None, **_):
        for i, o in enumerate(objs):
            nom = (names[i] if names and i < len(names) else None) or getattr(o, 'label', None) or f'piece_{len(shows) + 1}'
            shows.append((nom, o))
    ns = {'__name__': '__atelier__', 'show': show, 'show_object': show}
    exec('from build123d import *', ns)
    code = open(src, encoding='utf-8').read()
    os.chdir(dossier)
    exec(compile(code, 'modele.py', 'exec'), ns)
    pieces = formes(ns, shows)
    if not pieces:
        raise RuntimeError('Aucune pièce trouvée : mets ta forme dans une variable `result`, ou appelle show(ma_piece).')
    asm = assembler(pieces)
    b.export_gltf(asm, os.path.join(dossier, 'modele.glb'), binary=True, linear_deflection=0.02, angular_deflection=0.15)
    b.export_stl(asm, os.path.join(dossier, 'modele.stl'), tolerance=0.01, angular_tolerance=0.1)
    b.export_step(asm, os.path.join(dossier, 'modele.step'))
    infos, vol = resume(pieces)
    return {'ok': True, 'pieces': infos, 'volume': vol, 'duree': round(time.time() - t0, 2)}


def step(src, glb):
    import build123d as b
    t0 = time.time()
    c = b.import_step(src)
    solides = list(c.solids()) if hasattr(c, 'solids') else [c]
    pieces = [(getattr(s, 'label', None) or f'solide_{i + 1}', s) for i, s in enumerate(solides)] or [('modele', c)]
    b.export_gltf(assembler(pieces), glb, binary=True, linear_deflection=0.02, angular_deflection=0.15)
    infos, vol = resume(pieces)
    return {'ok': True, 'pieces': infos, 'volume': vol, 'duree': round(time.time() - t0, 2)}


if __name__ == '__main__':
    mode, a, b_ = sys.argv[1:4]
    try:
        sortie(script(a, b_) if mode == 'script' else step(a, b_))
    except SystemExit:
        raise
    except BaseException as e:   # erreur du script : on renvoie la trace, ligne comprise
        tb = traceback.extract_tb(e.__traceback__)
        ligne = next((f.lineno for f in reversed(tb) if f.filename == 'modele.py'), None)
        sortie({'ok': False, 'erreur': f'{type(e).__name__}: {e}', 'ligne': ligne, 'trace': traceback.format_exc()[-3000:]})
        sys.exit(1)

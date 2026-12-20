#!/usr/bin/env python3
"""Agora — crée les stories Instagram (1080 × 1920, JPEG) d'après le modèle de l'équipe.

    python3 _outils/story/creer.py <dossier de sortie> [--bio] [--fond motif] <slug> [<slug>…]
    python3 _outils/story/creer.py <dossier de sortie> --recents    # articles publiés depuis moins de 7 jours

Le dessin est fait par story.js dans un Chrome sans fenêtre, avec les polices et les photos du dépôt.
Seule la bibliothèque standard est utilisée ; Chrome est déjà présent sur les machines de GitHub.
"""
import argparse, html, json, os, re, shutil, subprocess, sys, tempfile, threading, unicodedata
from datetime import datetime, timedelta, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

RACINE = Path(__file__).resolve().parents[2]
RUBRIQUES = {"société": "Société", "économie": "Économie", "international": "International", "histoire": "Histoire", "institutions": "Institutions"}
PAGE = """<!DOCTYPE html><meta charset="utf-8"><style>
@font-face{font-family:Commissioner;font-weight:400 800;src:url(/assets/fonts/commissioner-latin.woff2);unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+2000-206F,U+20AC}
@font-face{font-family:Commissioner;font-weight:400 800;src:url(/assets/fonts/commissioner-latin-ext.woff2);unicode-range:U+0100-0130,U+0132-0151,U+0154-02BA}
@font-face{font-family:Fustat;font-weight:400 800;src:url(/assets/fonts/fustat-latin.woff2);unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+2000-206F,U+20AC}
@font-face{font-family:Fustat;font-weight:400 800;src:url(/assets/fonts/fustat-latin-ext.woff2);unicode-range:U+0100-0130,U+0132-0151,U+0154-02BA}
</style><script src="/_outils/story/story.js"></script><script>
(async () => {
  try {
    const liste = await (await fetch('/@liste')).json();
    const texte = liste.map(a => a.titre + a.rubrique + a.auteurs.join('') + a.credit).join('') + 'ÀÉÊÇ';
    await Promise.all(['800 40px Commissioner', '700 40px Fustat', '600 22px Fustat'].map(f => document.fonts.load(f, texte + texte.toLocaleUpperCase('fr'))));
    const lien = await StoryAgora.chargerPhoto(['/_outils/story/lien.png']);
    for (const a of liste) {
      const toile = document.createElement('canvas');
      StoryAgora.dessiner(toile, { ...a, lien, photo: await StoryAgora.chargerPhoto(['/' + a.image]) });
      const jpeg = await new Promise(r => toile.toBlob(r, 'image/jpeg', 0.93));
      await fetch('/@image/' + encodeURIComponent(a.slug), { method: 'POST', body: jpeg });
    }
    await fetch('/@fin', { method: 'POST', body: '' });
  } catch (e) { await fetch('/@fin', { method: 'POST', body: String(e && e.message || e) }); }
})();
</script>"""


def nfc(s):
    return unicodedata.normalize("NFC", s)


def fiche(slug, options):
    """Ce que la story affiche, à partir des données de l'article."""
    f = next((f for f in (RACINE / "_contenu/articles").glob("*.json") if nfc(f.stem) == nfc(slug)), None)
    if not f:
        sys.exit(f"Article introuvable : {slug}")
    a = json.loads(f.read_text(encoding="utf-8"))
    if a.get("publie") is False or not a.get("image"):
        sys.exit(f"Article non publié ou sans photo : {slug}")
    equipe = json.loads((RACINE / "_contenu/equipe.json").read_text(encoding="utf-8"))
    brut = lambda v: html.unescape(re.sub(r"<[^>]*>", "", v or "")).strip()
    legende = re.search(r"<figcaption>(.*?)</figcaption>", a["corps"], re.S) if a["image"] in a["corps"] else None
    credit = brut(a.get("image_legende")) or brut(legende[1] if legende else "")
    return {"slug": nfc(f.stem), "titre": brut(a["titre"]), "rubrique": RUBRIQUES.get(a.get("rubrique"), "Agora"), "image": a["image"],
            "auteurs": [equipe[s]["nom"] for s in a["auteurs"] if s in equipe], "credit": credit if len(credit.replace("©", "").strip()) > 1 else "",
            "fond": options.fond, "bio": options.bio, "cadrage": 50}


def recents():
    limite = datetime.now(timezone.utc) - timedelta(days=7)
    for f in sorted((RACINE / "_contenu/articles").glob("*.json")):
        a = json.loads(f.read_text(encoding="utf-8"))
        if a.get("publie") is not False and a.get("image") and datetime.fromisoformat(a["publication"].replace("Z", "+00:00")) > limite:
            yield nfc(f.stem)


def chrome():
    noms = [os.environ.get("CHROME"), "google-chrome", "google-chrome-stable", "chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
    return next((c for n in noms if n and (c := shutil.which(n))), None) or sys.exit("Chrome introuvable.")


def creer(fiches, sortie, delai=90):
    sortie.mkdir(parents=True, exist_ok=True)
    fini, erreur, faites = threading.Event(), [], []

    class Reponses(SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def envoyer(self, corps, type_):
            self.send_response(200); self.send_header("Content-Type", type_); self.send_header("Content-Length", str(len(corps))); self.end_headers(); self.wfile.write(corps)

        def do_GET(self):
            if self.path == "/@page":
                return self.envoyer(PAGE.encode(), "text/html; charset=utf-8")
            if self.path == "/@liste":
                return self.envoyer(json.dumps(fiches).encode(), "application/json")
            super().do_GET()

        def do_POST(self):
            corps = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            self.envoyer(b"", "text/plain")
            if self.path == "/@fin":
                if corps:
                    erreur.append(corps.decode())
                fini.set()
            elif (slug := unquote(self.path.removeprefix("/@image/"))) in {f["slug"] for f in fiches} and corps[:2] == b"\xff\xd8":
                (sortie / f"{slug}.jpg").write_bytes(corps); faites.append(slug)

    serveur = ThreadingHTTPServer(("127.0.0.1", 0), partial(Reponses, directory=str(RACINE)))
    threading.Thread(target=serveur.serve_forever, daemon=True).start()
    profil = tempfile.mkdtemp()
    p = subprocess.Popen([chrome(), "--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run", f"--user-data-dir={profil}",
                          f"http://127.0.0.1:{serveur.server_port}/@page"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        a_temps = fini.wait(delai)
    finally:
        p.terminate()
        p.wait()
        shutil.rmtree(profil, ignore_errors=True)
    serveur.shutdown()
    if erreur or not a_temps or len(faites) != len(fiches):
        sys.exit("Story non créée : " + (erreur[0] if erreur else "Chrome n'a pas répondu à temps."))
    return faites


if __name__ == "__main__":
    q = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    q.add_argument("sortie", type=Path); q.add_argument("slugs", nargs="*"); q.add_argument("--recents", action="store_true")
    q.add_argument("--bio", action="store_true"); q.add_argument("--fond", default="motif")
    o = q.parse_args()
    slugs = o.slugs + (list(recents()) if o.recents else [])
    if not slugs:
        sys.exit(0)   # aucun article récent : rien à faire
    for s in creer([fiche(s, o) for s in slugs], o.sortie):
        print(f"{s}.jpg")

#!/usr/bin/env python3
"""
Agora — derniers Reels Instagram, servis par le site.

    python3 _outils/reels.py

Récupère la liste des Reels d'agora.media_ auprès du serveur d'Agora (www.agora-media.fr/api),
qui seul détient l'accès Instagram, et range les vignettes dans assets/reels/. Le navigateur
des visiteurs n'a ainsi aucun contact avec Instagram avant leur accord (RGPD).
Lancé par GitHub à chaque publication et deux fois par jour.

En cas de panne, on garde la dernière liste connue : jamais d'erreur.
"""

import io
import json
import re
import urllib.parse
import urllib.request
from pathlib import Path

from PIL import Image

SERVEUR = "https://www.agora-media.fr/api/reels"
MAXIMUM = 15
RACINE = Path(__file__).resolve().parent.parent
DOSSIER = RACINE / "assets/reels"
IDENTIFIANT = re.compile(r"[A-Za-z0-9_-]{5,20}")


def demander_liste():
    q = urllib.request.Request(SERVEUR, b"{}", {"Origin": "https://agora-media.fr", "X-Agora": "1",
                                                "Content-Type": "application/json", "User-Agent": "agora-site"})
    with urllib.request.urlopen(q, timeout=60) as r:
        reels = json.loads(r.read(3_000_000))["reels"]
    return [x for x in reels if IDENTIFIANT.fullmatch(str(x.get("id", "")))]


def vignette_ok(reel):
    """Récupère la vignette si besoin ; vrai si elle est disponible."""
    dest = DOSSIER / f"{reel['id']}.jpg"
    if dest.exists():
        return True
    try:
        u = urllib.parse.urlsplit(reel["vignette"])
        if u.scheme != "https" or not re.search(r"(^|\.)(cdninstagram\.com|fbcdn\.net)$", u.hostname or ""):
            raise ValueError("adresse inattendue")
        with urllib.request.urlopen(reel["vignette"], timeout=30) as r:
            image = Image.open(io.BytesIO(r.read(8_000_000))).convert("RGB")
        # recadrée en 9:16, comme les cartes du carrousel
        l, h = image.size
        if l * 16 > h * 9:
            n = h * 9 // 16
            image = image.crop(((l - n) // 2, 0, (l + n) // 2, h))
        image.thumbnail((480, 854), Image.LANCZOS)
        image.save(dest, "JPEG", quality=82, optimize=True, progressive=True)
        return True
    except Exception as err:
        print(f"Vignette {reel['id']} ignorée : {err}")
        return False


def reels_des_articles():
    """Reels intégrés dans les articles (champ « video »)."""
    ids = set()
    for f in (RACINE / "_contenu/articles").glob("*.json"):
        v = json.loads(f.read_text(encoding="utf-8")).get("video") or {}
        if v.get("source") == "instagram" and IDENTIFIANT.fullmatch(str(v.get("id", ""))):
            ids.add(v["id"])
    return ids


def main():
    DOSSIER.mkdir(parents=True, exist_ok=True)
    tous = demander_liste()
    if not tous:
        raise RuntimeError("aucun Reel reçu")
    integres = reels_des_articles()
    liste = []
    for reel in tous:
        if len(liste) < MAXIMUM and vignette_ok(reel):
            liste.append({"id": reel["id"], "titre": reel["titre"]})
        elif reel["id"] in integres:
            vignette_ok(reel)
    if not liste:
        raise RuntimeError("aucune vignette disponible")
    (DOSSIER / "reels.json").write_text(json.dumps(liste, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    fichier = DOSSIER / "infos.json"   # dates de mise en ligne, demandées par Google
    infos = json.loads(fichier.read_text(encoding="utf-8")) if fichier.exists() else {}
    infos.update({x["id"]: x["date"] for x in tous if x.get("date")})
    fichier.write_text(json.dumps(infos, indent=1) + "\n", encoding="utf-8")
    gardes = {x["id"] for x in liste} | integres
    for f in DOSSIER.glob("*.jpg"):
        if f.stem not in gardes:
            f.unlink()
    print(f"{len(liste)} Reels à jour.")


if __name__ == "__main__":
    try:
        main()
    except Exception as err:
        print(f"Reels non mis à jour ({err}) : on garde la dernière liste.")

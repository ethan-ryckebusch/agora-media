#!/usr/bin/env python3
"""
Agora — dernières vidéos YouTube, servies par le site.

    python3 _outils/videos.py

Récupère la liste des vidéos de la chaîne et leurs vignettes, et les range dans
assets/videos/. Le navigateur des visiteurs n'a ainsi aucun contact avec YouTube
avant leur accord (RGPD). Lancé par GitHub à chaque publication et chaque jour.

En cas de panne de YouTube, on garde la dernière liste connue : jamais d'erreur.
"""

import io
import json
import re
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image, ImageOps

CHAINE = "UCtODjOr1u6c_5OelQr7mIYQ"
MAXIMUM = 15
HAUTEUR = 960   # vignettes de 540 × 960 : nettes aussi sur les écrans haute définition
DOSSIER = Path(__file__).resolve().parent.parent / "assets/videos"
NS = {"a": "http://www.w3.org/2005/Atom", "yt": "http://www.youtube.com/xml/schemas/2015"}


def telecharger(url):
    with urllib.request.urlopen(url, timeout=20) as r:
        return r.read(5_000_000)


def vignette_ok(ident):
    """Récupère la vignette si besoin ; vrai si elle est disponible.

    Elle s'affiche en vertical (9:16), jusqu'à 240 px de large : on prend la vignette verticale
    de YouTube, sinon la plus grande horizontale, recadrée au centre. La petite (480 × 360)
    devient floue une fois agrandie : elle ne sert qu'en dernier recours, et est remplacée dès que possible."""
    vignette = DOSSIER / f"{ident}.jpg"
    if vignette.exists():
        with Image.open(vignette) as actuelle:
            if actuelle.height >= 720:
                return True
    for nom in ("oardefault", "maxresdefault", "hqdefault"):
        if nom == "hqdefault" and vignette.exists():
            break
        try:
            image = Image.open(io.BytesIO(telecharger(f"https://i.ytimg.com/vi/{ident}/{nom}.jpg"))).convert("RGB")
            hauteur = min(image.height, HAUTEUR)
            image = ImageOps.fit(image, (round(hauteur * 9 / 16), hauteur), Image.LANCZOS)
            image.save(vignette, "JPEG", quality=82, optimize=True, progressive=True)
            return True
        except Exception as err:
            print(f"Vignette {ident} ({nom}) indisponible : {err}")
    return vignette.exists()


def videos_des_articles():
    """Vidéos intégrées dans les articles (champ « video »)."""
    ids = set()
    for f in (DOSSIER.parent.parent / "_contenu/articles").glob("*.json"):
        v = json.loads(f.read_text(encoding="utf-8")).get("video") or {}
        if re.fullmatch(r"[\w-]{11}", str(v.get("id", "")), re.ASCII):
            ids.add(v["id"])
    return ids


def dates_des_videos():
    """Date de mise en ligne des vidéos intégrées aux articles, demandée par Google."""
    fichier = DOSSIER / "infos.json"
    infos = json.loads(fichier.read_text(encoding="utf-8")) if fichier.exists() else {}
    for ident in videos_des_articles() - set(infos):
        try:
            q = urllib.request.Request(f"https://www.youtube.com/watch?v={ident}",
                                       headers={"User-Agent": "Mozilla/5.0", "Cookie": "SOCS=CAI"})
            page = urllib.request.urlopen(q, timeout=20).read(5_000_000).decode("utf-8", "replace")
            d = re.search(r'"(?:uploadDate|publishDate)":"(\d{4}-\d\d-\d\dT[0-9:+-]{8,14})"', page)
            if d:
                infos[ident] = d[1]
        except Exception as err:
            print(f"Date de la vidéo {ident} inconnue : {err}")
    fichier.write_text(json.dumps(infos, indent=1) + "\n", encoding="utf-8")


def main():
    DOSSIER.mkdir(parents=True, exist_ok=True)
    for ident in videos_des_articles():
        vignette_ok(ident)
    dates_des_videos()
    flux = ET.fromstring(telecharger(f"https://www.youtube.com/feeds/videos.xml?channel_id={CHAINE}"))
    videos = []
    fichier = DOSSIER / "infos.json"   # dates de mise en ligne, gardées pour les vidéos intégrées aux articles
    infos = json.loads(fichier.read_text(encoding="utf-8")) if fichier.exists() else {}
    for e in flux.findall("a:entry", NS):
        ident, date = e.findtext("yt:videoId", "", NS), e.findtext("a:published", "", NS)
        if ident and date:
            infos.setdefault(ident, date)
    fichier.write_text(json.dumps(infos, indent=1) + "\n", encoding="utf-8")
    for e in flux.findall("a:entry", NS)[:MAXIMUM]:
        ident = e.findtext("yt:videoId", "", NS)
        if not re.fullmatch(r"[\w-]{11}", ident, re.ASCII):
            continue
        if not vignette_ok(ident):
            continue
        videos.append({"id": ident, "titre": e.findtext("a:title", "", NS)})
    if not videos:
        raise RuntimeError("aucune vidéo dans le flux")
    (DOSSIER / "videos.json").write_text(json.dumps(videos, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    gardes = {v["id"] for v in videos} | videos_des_articles()
    for f in DOSSIER.glob("*.jpg"):
        if f.stem not in gardes:
            f.unlink()
    print(f"{len(videos)} vidéos à jour.")


if __name__ == "__main__":
    try:
        main()
    except Exception as err:
        print(f"Vidéos non mises à jour ({err}) : on garde la dernière liste.")

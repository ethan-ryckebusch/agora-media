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

from PIL import Image

CHAINE = "UCtODjOr1u6c_5OelQr7mIYQ"
MAXIMUM = 15
DOSSIER = Path(__file__).resolve().parent.parent / "assets/videos"
NS = {"a": "http://www.w3.org/2005/Atom", "yt": "http://www.youtube.com/xml/schemas/2015"}


def telecharger(url):
    with urllib.request.urlopen(url, timeout=20) as r:
        return r.read(5_000_000)


def main():
    flux = ET.fromstring(telecharger(f"https://www.youtube.com/feeds/videos.xml?channel_id={CHAINE}"))
    DOSSIER.mkdir(parents=True, exist_ok=True)
    videos = []
    for e in flux.findall("a:entry", NS)[:MAXIMUM]:
        ident = e.findtext("yt:videoId", "", NS)
        if not re.fullmatch(r"[\w-]{11}", ident, re.ASCII):
            continue
        vignette = DOSSIER / f"{ident}.jpg"
        if not vignette.exists():
            try:
                image = Image.open(io.BytesIO(telecharger(f"https://i.ytimg.com/vi/{ident}/hqdefault.jpg")))
                image.convert("RGB").save(vignette, "JPEG", quality=82, optimize=True)
            except Exception as err:
                print(f"Vignette {ident} ignorée : {err}")
                continue
        videos.append({"id": ident, "titre": e.findtext("a:title", "", NS)})
    if not videos:
        raise RuntimeError("aucune vidéo dans le flux")
    (DOSSIER / "videos.json").write_text(json.dumps(videos, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    gardes = {v["id"] for v in videos}
    for f in DOSSIER.glob("*.jpg"):
        if f.stem not in gardes:
            f.unlink()
    print(f"{len(videos)} vidéos à jour.")


if __name__ == "__main__":
    try:
        main()
    except Exception as err:
        print(f"Vidéos non mises à jour ({err}) : on garde la dernière liste.")

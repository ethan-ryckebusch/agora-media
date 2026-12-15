#!/usr/bin/env python3
"""
Agora — prévient Bing et les autres moteurs du réseau IndexNow.

    python3 _outils/indexnow.py          pages modifiées depuis deux jours
    python3 _outils/indexnow.py --tout   toutes les pages du sitemap

Lancé par GitHub après chaque mise en ligne. La clé est publique par principe :
elle est lisible à la racine du site et prouve seulement que l'envoi vient de lui.
"""

import json
import sys
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone

SITE = "agora-media.fr"
CLE = "3665719982709647e3a1f7d85de1df5c"
NS = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}


def pages(tout):
    adresse = f"https://{SITE}/sitemap.xml?t={int(datetime.now().timestamp())}"
    with urllib.request.urlopen(adresse, timeout=20) as r:
        plan = ET.fromstring(r.read())
    limite = datetime.now(timezone.utc) - timedelta(days=2)
    for u in plan.findall("s:url", NS):
        date = u.findtext("s:lastmod", None, NS)
        if tout or (date and datetime.fromisoformat(date) >= limite):
            yield u.findtext("s:loc", None, NS).strip()


def main():
    liste = list(pages("--tout" in sys.argv))
    if not liste:
        print("IndexNow : aucune page récente.")
        return
    corps = {"host": SITE, "key": CLE, "keyLocation": f"https://{SITE}/{CLE}.txt", "urlList": liste}
    demande = urllib.request.Request(
        "https://api.indexnow.org/indexnow", json.dumps(corps).encode(),
        {"Content-Type": "application/json; charset=utf-8"})
    with urllib.request.urlopen(demande, timeout=30) as r:
        print(f"IndexNow : {len(liste)} page(s) signalée(s), réponse {r.status}.")


if __name__ == "__main__":
    main()

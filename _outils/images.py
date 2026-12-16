#!/usr/bin/env python3
"""
Agora — allège les images du site au moment de la mise en ligne.

    python3 _outils/images.py _site

Travaille uniquement sur la copie publiée (_site), jamais sur les originaux du dépôt :
toute image ajoutée par un rédacteur est donc convertie d'office, sans rien faire.
  1. crée des versions WebP (assets/web/…) : pleine taille, 800 px et 480 px de large ;
  2. branche les pages dessus : le navigateur choisit la taille adaptée à l'écran.

Les images de partage (Facebook, LinkedIn, Google) et les vignettes YouTube, déjà plus
légères ainsi, restent en JPEG ; les originaux restent en ligne à leur adresse. Une version
plus lourde que l'original n'est jamais utilisée ; une image impossible à convertir reste simplement telle quelle.
"""

import html
import io
import re
import sys
import urllib.parse
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageCms, ImageOps

LARGEURS = (480, 800)
QUALITE = 85
IMG = re.compile(r"<img [^>]*>")
SRC = re.compile(r' src="((?:\.\./|/)?)(assets/img/[^"]+\.(?:png|jpe?g|webp|avif))"', re.I)

# largeur d'affichage des images selon l'écran (voir les mêmes seuils dans style.css)
TAILLES_CARTE = "(max-width: 640px) calc(100vw - 48px), (max-width: 1024px) 48vw, 368px"
TAILLES_UNE = "(max-width: 1024px) calc(100vw - 48px), 495px"
TAILLES_ARTICLE = "(max-width: 1024px) calc(100vw - 40px), 740px"

SITE = Path()


def ouvrir(fichier):
    im = ImageOps.exif_transpose(Image.open(fichier))
    transparente = "A" in im.getbands() or "transparency" in im.info
    profil = im.info.get("icc_profile")
    if transparente:
        im = im.convert("RGBA")
        if im.getchannel("A").getextrema()[0] == 255:
            im = im.convert("RGB")
    elif im.mode != "RGB" and not (profil and im.mode == "CMYK"):
        im = im.convert("RGB")
    if profil:   # couleurs ramenées au standard du web : mêmes teintes, fichier plus léger
        im = ImageCms.profileToProfile(im, ImageCms.ImageCmsProfile(io.BytesIO(profil)),
                                       ImageCms.createProfile("sRGB"),
                                       outputMode="RGBA" if im.mode == "RGBA" else "RGB")
        im.info.pop("icc_profile", None)
    return im


def encoder(im):
    def ecrire(**options):
        sortie = io.BytesIO()
        im.save(sortie, "WEBP", method=6, icc_profile=None, exif=b"", **options)
        return sortie.getvalue()
    versions = [ecrire(quality=QUALITE, alpha_quality=100)]
    if im.mode == "RGBA" or im.width <= 100:   # logos et dessins : parfois plus légers sans aucune perte
        versions.append(ecrire(lossless=True, quality=100))
    return min(versions, key=len)


@lru_cache(maxsize=None)
def alleger(chemin):
    """« assets/img/x.jpg » -> [(adresse, largeur)…] de la plus petite à la plus grande."""
    source = SITE / chemin
    try:
        im = ouvrir(source)
        poids = source.stat().st_size
        sorties = []
        dossier = Path("assets/web") / Path(chemin).parent.relative_to("assets")
        # deux images de même nom mais de formats différents ne doivent pas s'écraser
        jumelles = len(list(source.parent.glob(source.stem + ".*"))) > 1
        nom = source.name.replace(".", "-") if jumelles else source.stem
        for largeur in [l for l in LARGEURS if l < im.width * 0.85] + [im.width]:
            pleine = largeur == im.width
            if pleine and source.suffix.lower() in (".webp", ".avif"):
                sorties.append((chemin, largeur))   # déjà dans un format léger : intacte
                continue
            petite = im if pleine else im.resize((largeur, round(im.height * largeur / im.width)), Image.LANCZOS)
            donnees = encoder(petite)
            if len(donnees) >= poids:
                if pleine:
                    sorties.append((chemin, largeur))
                continue
            dest = dossier / (nom + ("" if pleine else f"-{largeur}") + ".webp")
            (SITE / dest).parent.mkdir(parents=True, exist_ok=True)
            (SITE / dest).write_bytes(donnees)
            sorties.append((dest.as_posix(), largeur))
        return sorties
    except Exception as e:   # l'image d'origine reste en place, le site est publié quand même
        print(f"::warning::{chemin} : image non convertie ({e})")
        return None


def brancher(src):
    """Remplace les images d'une page par leurs versions allégées."""
    sortie, fin = [], 0
    for m in IMG.finditer(src):
        sortie.append(src[fin:m.start()])
        sortie.append(remplacer(m.group(0), src[max(0, m.start() - 400):m.start()]))
        fin = m.end()
    return "".join(sortie) + src[fin:]


def remplacer(tag, avant):
    s = SRC.search(tag)
    versions = alleger(html.unescape(urllib.parse.unquote(s.group(2)))) if s and "srcset=" not in tag else None
    if not versions:
        return tag

    def adresse(chemin):
        return s.group(1) + html.escape(urllib.parse.quote(chemin))
    attributs = f' src="{adresse(versions[-1][0])}"'
    if len(versions) > 1:
        attributs += ' srcset="' + ", ".join(f"{adresse(c)} {l}w" for c, l in versions) + f'" sizes="{tailles(tag, avant)}"'
    return tag.replace(s.group(0), attributs, 1)


def tailles(tag, avant):
    if fixe := re.search(r' class="[^"]*" .*?width="(\d+)"', tag):
        return f"{fixe.group(1)}px"
    if avant.rstrip().endswith("<figure>"):
        return TAILLES_ARTICLE
    if "post-card--featured" in avant[avant.rfind("<article"):]:
        return TAILLES_UNE
    return TAILLES_CARTE


def main():
    global SITE
    if len(sys.argv) != 2 or (Path(sys.argv[1]) / "_outils").exists():
        return "Usage : images.py <copie du site à publier> (jamais le dossier de travail)"
    SITE = Path(sys.argv[1])
    pages = [p for d in (".", "article", "mot-cle") for p in (SITE / d).glob("*.html")]
    for p in pages:
        src = p.read_text(encoding="utf-8")
        if (neuf := brancher(src)) != src:
            p.write_text(neuf, encoding="utf-8")
    print(f"{len(pages)} pages, {alleger.cache_info().currsize} images vérifiées, "
          f"{len(list((SITE / 'assets/web').rglob('*.webp')))} versions WebP créées.")


if __name__ == "__main__":
    sys.exit(main())

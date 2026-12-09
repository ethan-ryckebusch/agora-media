#!/usr/bin/env python3
"""
Agora — génération des métadonnées SEO / Google Actualités.

À relancer après chaque ajout ou modification d'article :

    python3 _outils/seo.py

Le script est idempotent (on peut le relancer autant de fois qu'on veut) et ne
touche JAMAIS au texte visible des pages. Il :
  1. retire « .html » des liens internes (GitHub Pages sert /page pour page.html) ;
  2. écrit dans le <head> de chaque page un bloc balisé <!-- seo:debut --> … <!-- seo:fin -->
     (description, canonique, Open Graph, Twitter, données structurées JSON-LD) ;
  3. ajoute loading="lazy" aux images situées sous la ligne de flottaison ;
  4. régénère sitemap.xml, sitemap-news.xml, blog-feed.xml (flux RSS) ;
  5. régénère les pages de redirection des anciennes adresses Wix ;
  6. crée les images de partage JPEG (assets/img/partage/).

Le dossier _outils/ commence par « _ » : GitHub Pages (Jekyll) ne le publie pas.
"""

import html
import unicodedata
import json
import re
import sys
import urllib.parse
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
from pathlib import Path
from zoneinfo import ZoneInfo

RACINE = Path(__file__).resolve().parent.parent
OUTILS = RACINE / "_outils"
BASE = "https://agora-media.fr"
NOM = "Agora"
SLOGAN = "La politique expliquée simplement"
EMAIL = "contact.mediaagora@gmail.com"
GOOGLE_VERIFICATION = "RP5AmPCw5wuk47BAy5FT0ywZxmiY9xhnVK0wH49ZY08"  # repris de l'ancien site Wix
LOGO = BASE + "/assets/img/apple-touch-icon.png"
IMAGE_DEFAUT = "/assets/img/partage/agora.jpg"

RESEAUX = [
    "https://www.instagram.com/agora.media_/",
    "https://www.tiktok.com/@media.agora",
    "https://www.youtube.com/@media_agora",
    "https://www.facebook.com/profile.php?id=61576292908680",
    "https://www.linkedin.com/company/agora-média",
    "https://www.dailymotion.com/agora.media",
]

RUBRIQUES = {
    "société": "Société",
    "économie": "Économie",
    "international": "International",
    "histoire": "Histoire",
    "institutions": "Institutions",
}

AUTEURS = {
    "arnaud-del-socorro": {"nom": "Arnaud Del Socorro", "role": "Rédacteur en chef web",
                           "linkedin": "https://www.linkedin.com/in/arnaud-del-socorro-95ba3a347/"},
    "carla-davailleau": {"nom": "Carla Davailleau", "role": "Rédactrice",
                         "linkedin": "https://www.linkedin.com/in/carla-davailleau-0405b5262/"},
    "lukas-derrou": {"nom": "Lukas Derrou", "role": "Rédacteur en chef réseaux",
                     "linkedin": "https://www.linkedin.com/in/lukas-derrou-0681b3273/"},
    "arthur-birault": {"nom": "Arthur Birault", "role": "Rédacteur",
                       "linkedin": "https://www.linkedin.com/in/arthur-birault"},
    "etienne-domercq": {"nom": "Etienne Domercq", "role": "Rédacteur", "linkedin": None},
}

# Anciennes adresses Wix encore connues de Google -> nouvelle adresse.
REDIRECTIONS = {
    "articles/index": "/tous-les-articles",  # /articles est un dossier : GitHub Pages sert /articles/index.html
    "articles/categories/societe": "/société",
    "articles/categories/société": "/société",
    "articles/categories/économie": "/économie",
    "articles/categories/economie": "/économie",
    "articles/categories/international": "/international",
    "articles/categories/histoire": "/histoire",
    "articles/categories/institutions": "/institutions",
    "articles/categories/à-la-une": "/à-la-une",
    "articles/categories/a-la-une": "/à-la-une",
    **{f"articles/categories/{a}": f"/{a}" for a in AUTEURS},
}

# Pages à ne pas indexer (contenu juridique sans intérêt de recherche).
NOINDEX = {"mentions-légales", "conditions-utilisation", "politique-confidentialité", "404"}

PARIS = ZoneInfo("Europe/Paris")
DEBUT, FIN = "<!-- seo:debut -->", "<!-- seo:fin -->"


# ----------------------------------------------------------------- outils

def nfc(s):
    return unicodedata.normalize("NFC", s)


def url(chemin):
    """'/article/la-dette…' -> URL absolue encodée."""
    return BASE + urllib.parse.quote(chemin, safe="/")


def chemin_de(fichier):
    rel = nfc(fichier.relative_to(RACINE).as_posix())
    if rel == "index.html":
        return "/"
    return "/" + rel[:-5]


def texte(fragment):
    t = re.sub(r"<[^>]+>", " ", fragment)
    return re.sub(r"\s+", " ", html.unescape(t)).strip()


def couper(t, n):
    if len(t) <= n:
        return t
    t = t[: n - 1].rsplit(" ", 1)[0].rstrip(" ,;:.–-")
    return t + "…"


def attr(v):
    return html.escape(v, quote=True)


def jsonld(obj):
    s = json.dumps(obj, ensure_ascii=False, indent=1).replace("</", "<\\/")
    return f'<script type="application/ld+json">\n{s}\n</script>'


def iso(d):
    return d.astimezone(PARIS).isoformat(timespec="seconds")


def lire_date(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


# ------------------------------------------------------------- liens internes

LIEN = re.compile(r'href="([^"#:?]+?)\.html((?:#[^"]*)?)"')


def nettoyer_liens(src, dans_article):
    def remplace(m):
        cible, ancre = m.group(1), m.group(2)
        if cible.endswith("index"):
            cible = cible[: -len("index")] or ("../" if dans_article else "./")
        return f'href="{cible}{ancre}"'

    src = LIEN.sub(remplace, src)
    # Liens absolus vers l'ancien domaine www : on les rend relatifs.
    src = re.sub(
        r'href="https?://(?:www\.)?agora-media\.fr/article/([^"]+)" target="_blank" rel="noopener"',
        r'href="\1"', src)
    src = src.replace('href="http://www.agora-media.fr/"', 'href="https://agora-media.fr/"')
    return src


# ----------------------------------------------------------------- lazy load

def images_paresseuses(src):
    debut = src.find("<main")
    if debut < 0:
        return src
    tete, corps = src[:debut], src[debut:]
    premiere = [True]

    def remplace(m):
        tag = m.group(0)
        if premiere[0]:
            premiere[0] = False
            return tag
        if "loading=" in tag:
            return tag
        return tag.replace("<img ", '<img loading="lazy" decoding="async" ', 1)

    return tete + re.sub(r"<img [^>]*>", remplace, corps)


# ------------------------------------------------------------ images partage

def image_partage(source):
    """Copie JPEG (compatible Facebook/LinkedIn/Google) d'une image d'article."""
    from PIL import Image

    dest = RACINE / "assets/img/partage" / (Path(source).stem + ".jpg")
    src = RACINE / source.lstrip("/")
    if not dest.exists() or dest.stat().st_mtime < src.stat().st_mtime:
        dest.parent.mkdir(parents=True, exist_ok=True)
        im = Image.open(src)
        if im.mode in ("RGBA", "LA", "P"):
            im = im.convert("RGBA")
            fond = Image.new("RGB", im.size, (255, 248, 238))
            fond.paste(im, mask=im.split()[-1])
            im = fond
        else:
            im = im.convert("RGB")
        im.save(dest, "JPEG", quality=85, optimize=True, progressive=True)
    from PIL import Image as I2
    w, h = I2.open(dest).size
    return "/" + dest.relative_to(RACINE).as_posix(), w, h


def image_defaut():
    from PIL import Image

    dest = RACINE / IMAGE_DEFAUT.lstrip("/")
    if not dest.exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        fond = Image.new("RGB", (1200, 630), (255, 77, 37))
        # léger dégradé vers l'orange clair, comme l'en-tête du site
        px = fond.load()
        for y in range(630):
            for x in range(1200):
                t = (x / 1200 + y / 630) / 2
                px[x, y] = (255, int(77 + (120 - 77) * t), int(37 + (87 - 37) * t))
        ban = Image.open(RACINE / "assets/img/a-propos/banniere-a-propos.png").convert("RGBA")
        ban = ban.resize((1000, int(1000 * ban.height / ban.width)))
        fond.paste(ban, ((1200 - ban.width) // 2, (630 - ban.height) // 2), ban)
        fond.save(dest, "JPEG", quality=88, optimize=True)
    return IMAGE_DEFAUT, 1200, 630


# ------------------------------------------------------------- articles

def charger_dates():
    f = OUTILS / "articles.json"
    return json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}


def sauver_dates(dates):
    (OUTILS / "articles.json").write_text(
        json.dumps(dates, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")


def images_des_cartes():
    """slug d'article -> image de couverture, lue dans tous-les-articles.html."""
    src = (RACINE / "tous-les-articles.html").read_text(encoding="utf-8")
    res = {}
    for m in re.finditer(r'href="article/([^"]+?)(?:\.html)?">\s*<div class="post-card__media">\s*<img [^>]*src="([^"]+)"', src):
        res[nfc(m.group(1))] = "/" + m.group(2)
    return res


def analyser_article(fichier, dates, couvertures):
    src = fichier.read_text(encoding="utf-8")
    slug = nfc(fichier.stem)
    titre = texte(re.search(r'<h1 class="article__title">(.*?)</h1>', src, re.S).group(1))
    corps = re.search(r'<div class="article__body">(.*?)<div class="article__sources">', src, re.S)
    corps = corps.group(1) if corps else src
    paras = [texte(p) for p in re.findall(r"<p>(.*?)</p>", corps, re.S)]
    paras = [p for p in paras if len(p) > 40]
    intro = " ".join(paras[:2])
    cats = re.search(r'<p class="article__categories">(.*?)</p>', src, re.S).group(1)
    liens = [l.removeprefix("../").removesuffix(".html") for l in re.findall(r'href="([^"]+)"', cats)]
    rubriques = [RUBRIQUES[l] for l in liens if l in RUBRIQUES]
    rubrique_slug = next((l for l in liens if l in RUBRIQUES), None)
    auteurs = [l for l in liens if l in AUTEURS]
    tags = [texte(t) for t in re.findall(r'class="article__tag"[^>]*>(.*?)</a>', src, re.S)]
    if slug not in dates:
        maintenant = datetime.now(timezone.utc).isoformat(timespec="seconds")
        dates[slug] = {"publication": maintenant, "modification": maintenant}
        print(f"  nouvel article daté d'aujourd'hui : {slug}")
    return {
        "fichier": fichier, "slug": slug, "titre": titre, "intro": intro,
        "rubriques": rubriques, "rubrique_slug": rubrique_slug, "auteurs": auteurs,
        "tags": tags, "couverture": couvertures.get(slug),
        "publication": lire_date(dates[slug]["publication"]),
        "modification": lire_date(dates[slug]["modification"]),
    }


# --------------------------------------------------------- bloc <head>

def organisation():
    return {
        "@type": "NewsMediaOrganization",
        "@id": BASE + "/#organisation",
        "name": NOM,
        "url": BASE + "/",
        "logo": {"@type": "ImageObject", "url": LOGO, "width": 180, "height": 180},
        "email": EMAIL,
        "sameAs": RESEAUX,
        "publishingPrinciples": url("/à-propos"),
        "foundingDate": "2025",
        "inLanguage": "fr-FR",
    }


def personne(slug):
    a = AUTEURS[slug]
    p = {"@type": "Person", "@id": url("/" + slug) + "#personne", "name": a["nom"],
         "url": url("/" + slug), "jobTitle": a["role"],
         "worksFor": {"@id": BASE + "/#organisation"}}
    if a["linkedin"]:
        p["sameAs"] = [a["linkedin"]]
    return p


def fil(*etapes):
    return {"@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": i + 1, "name": n, "item": url(c)}
        for i, (n, c) in enumerate(etapes)]}


def bloc_head(chemin, titre_page, description, og_titre, og_type, image, extra_meta, donnees, robots):
    img, w, h = image
    lignes = [
        DEBUT,
        f'<meta name="description" content="{attr(description)}">',
        f'<meta name="robots" content="{robots}">',
        f'<link rel="canonical" href="{url(chemin)}">',
        f'<link rel="alternate" type="application/rss+xml" title="{NOM} — articles" href="{BASE}/blog-feed.xml">',
        f'<meta property="og:site_name" content="{NOM}">',
        '<meta property="og:locale" content="fr_FR">',
        f'<meta property="og:type" content="{og_type}">',
        f'<meta property="og:title" content="{attr(og_titre)}">',
        f'<meta property="og:description" content="{attr(description)}">',
        f'<meta property="og:url" content="{url(chemin)}">',
        f'<meta property="og:image" content="{url(img)}">',
        f'<meta property="og:image:width" content="{w}">',
        f'<meta property="og:image:height" content="{h}">',
        '<meta name="twitter:card" content="summary_large_image">',
        f'<meta name="twitter:title" content="{attr(og_titre)}">',
        f'<meta name="twitter:description" content="{attr(description)}">',
        f'<meta name="twitter:image" content="{url(img)}">',
        *extra_meta,
    ]
    if donnees:
        lignes.append(jsonld({"@context": "https://schema.org", "@graph": donnees}))
    lignes.append(FIN)
    return "\n".join(lignes)


def ecrire_head(src, bloc):
    # retire un ancien bloc, puis les balises que le bloc remplace
    src = re.sub(re.escape(DEBUT) + r".*?" + re.escape(FIN) + r"\n?", "", src, flags=re.S)
    src = re.sub(r'<meta (?:name="description"|property="og:[^"]+")[^>]*>\n', "", src)
    return re.sub(r"(<title>.*?</title>\n)", lambda m: m.group(1) + bloc + "\n", src, count=1, flags=re.S)


def description_existante(src):
    m = re.search(r'<meta name="description" content="([^"]*)"', src)
    return html.unescape(m.group(1)) if m else ""


# ----------------------------------------------------------------- pages

def traiter_page(fichier, articles, par_slug):
    src = fichier.read_text(encoding="utf-8")
    dans_article = fichier.parent.name == "article"
    chemin = chemin_de(fichier)
    nom = nfc(fichier.stem)
    titre_page = texte(re.search(r"<title>(.*?)</title>", src, re.S).group(1))
    robots = "noindex, follow" if nom in NOINDEX else \
        "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1"
    extra, donnees = [], []
    image = image_defaut()
    og_type = "website"
    og_titre = titre_page
    description = description_existante(src)

    if dans_article:
        a = par_slug[nom]
        description = couper(a["intro"], 158)
        og_titre = a["titre"]
        og_type = "article"
        if a["couverture"]:
            image = image_partage(a["couverture"])
        extra += [
            f'<meta property="article:published_time" content="{iso(a["publication"])}">',
            f'<meta property="article:modified_time" content="{iso(a["modification"])}">',
            *[f'<meta property="article:author" content="{url("/" + s)}">' for s in a["auteurs"]],
            *[f'<meta property="article:section" content="{attr(r)}">' for r in a["rubriques"][:1]],
            *[f'<meta property="article:tag" content="{attr(t)}">' for t in a["tags"]],
            f'<meta name="author" content="{attr(", ".join(AUTEURS[s]["nom"] for s in a["auteurs"]))}">',
        ]
        img_abs = url(image[0])
        donnees = [
            {
                "@type": "NewsArticle",
                "@id": url(chemin) + "#article",
                "mainEntityOfPage": {"@type": "WebPage", "@id": url(chemin)},
                "headline": a["titre"][:110],
                "description": couper(a["intro"], 300),
                "image": [{"@type": "ImageObject", "url": img_abs, "width": image[1], "height": image[2]}],
                "datePublished": iso(a["publication"]),
                "dateModified": iso(a["modification"]),
                "author": [personne(s) for s in a["auteurs"]],
                "publisher": {"@id": BASE + "/#organisation"},
                "articleSection": a["rubriques"],
                "keywords": a["tags"],
                "inLanguage": "fr-FR",
                "isAccessibleForFree": True,
            },
            organisation(),
            fil(("Accueil", "/"),
                *([(RUBRIQUES[a["rubrique_slug"]], "/" + a["rubrique_slug"])] if a["rubrique_slug"] else []),
                (a["titre"], chemin)),
        ]

    elif nom == "index":
        extra.append(f'<meta name="google-site-verification" content="{GOOGLE_VERIFICATION}">')
        donnees = [
            organisation(),
            {"@type": "WebSite", "@id": BASE + "/#site", "name": NOM, "alternateName": f"{NOM} — {SLOGAN}",
             "url": BASE + "/", "inLanguage": "fr-FR", "publisher": {"@id": BASE + "/#organisation"}},
        ]

    elif nom in AUTEURS:
        p = personne(nom)
        donnees = [
            {"@type": "ProfilePage", "@id": url(chemin), "url": url(chemin), "name": titre_page,
             "mainEntity": p, "inLanguage": "fr-FR"},
            organisation(),
            fil(("Accueil", "/"), (AUTEURS[nom]["nom"], chemin)),
        ]
        if not description:
            description = f"Les articles de {AUTEURS[nom]['nom']} pour {NOM}, média qui explique la politique simplement."

    elif nom in RUBRIQUES or nom in ("à-la-une", "tous-les-articles"):
        liste = [a for a in articles if nom == "tous-les-articles"
                 or (nom == "à-la-une" and f'href="../à-la-une' in nfc(a["fichier"].read_text(encoding="utf-8")))
                 or (nom in RUBRIQUES and RUBRIQUES[nom] in a["rubriques"])]
        libelle = RUBRIQUES.get(nom) or ("À la une" if nom == "à-la-une" else "Tous les articles")
        donnees = [
            {"@type": "CollectionPage", "@id": url(chemin), "url": url(chemin), "name": titre_page,
             "description": description, "inLanguage": "fr-FR", "isPartOf": {"@id": BASE + "/#site"},
             "mainEntity": {"@type": "ItemList", "itemListElement": [
                 {"@type": "ListItem", "position": i + 1, "url": url("/article/" + a["slug"])}
                 for i, a in enumerate(sorted(liste, key=lambda a: a["publication"], reverse=True))]}},
            fil(("Accueil", "/"), (libelle, chemin)),
        ]

    elif nom == "à-propos":
        donnees = [{"@type": "AboutPage", "@id": url(chemin), "url": url(chemin), "name": titre_page,
                    "about": {"@id": BASE + "/#organisation"}, "inLanguage": "fr-FR"}, organisation()]
    elif nom == "contact":
        donnees = [{"@type": "ContactPage", "@id": url(chemin), "url": url(chemin), "name": titre_page,
                    "about": {"@id": BASE + "/#organisation"}, "inLanguage": "fr-FR"}, organisation()]

    if not description:
        description = f"{NOM} — {SLOGAN}."
    bloc = bloc_head(chemin, titre_page, description, og_titre, og_type, image, extra, donnees, robots)
    src = ecrire_head(src, bloc)
    src = nettoyer_liens(src, dans_article)
    src = images_paresseuses(src)
    fichier.write_text(src, encoding="utf-8")
    return nom not in NOINDEX, chemin


# ------------------------------------------------------- fichiers générés

def sitemap(pages, articles):
    derniere = max(a["modification"] for a in articles)
    mod = {"/article/" + a["slug"]: a["modification"] for a in articles}
    lignes = ['<?xml version="1.0" encoding="UTF-8"?>',
              '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for c in sorted(pages, key=lambda c: (c != "/", c.startswith("/article/"), c)):
        d = mod.get(c) or (derniere if c in ("/",) or c.lstrip("/") in RUBRIQUES
                           or c.lstrip("/") in AUTEURS or c in ("/à-la-une", "/tous-les-articles") else None)
        lignes.append(f"  <url>\n    <loc>{url(c)}</loc>" +
                      (f"\n    <lastmod>{d.date().isoformat()}</lastmod>" if d else "") + "\n  </url>")
    lignes.append("</urlset>\n")
    (RACINE / "sitemap.xml").write_text("\n".join(lignes), encoding="utf-8")


def sitemap_news(articles):
    """Google Actualités : uniquement les articles des 2 derniers jours."""
    limite = datetime.now(timezone.utc) - timedelta(days=2)
    recents = [a for a in articles if a["publication"] >= limite]
    lignes = ['<?xml version="1.0" encoding="UTF-8"?>',
              '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
              '        xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">']
    for a in recents:
        lignes.append(
            f"  <url>\n    <loc>{url('/article/' + a['slug'])}</loc>\n    <news:news>\n"
            f"      <news:publication>\n        <news:name>{NOM}</news:name>\n"
            f"        <news:language>fr</news:language>\n      </news:publication>\n"
            f"      <news:publication_date>{iso(a['publication'])}</news:publication_date>\n"
            f"      <news:title>{html.escape(a['titre'], quote=False)}</news:title>\n"
            f"    </news:news>\n  </url>")
    lignes.append("</urlset>\n")
    (RACINE / "sitemap-news.xml").write_text("\n".join(lignes), encoding="utf-8")
    return len(recents)


def flux_rss(articles):
    e = lambda s: html.escape(s, quote=False)
    items = []
    for a in sorted(articles, key=lambda a: a["publication"], reverse=True):
        lien = url("/article/" + a["slug"])
        img = ""
        if a["couverture"]:
            p, w, h = image_partage(a["couverture"])
            img = f'\n      <media:content url="{url(p)}" medium="image" width="{w}" height="{h}"/>'
        items.append(
            f"    <item>\n      <title>{e(a['titre'])}</title>\n      <link>{lien}</link>\n"
            f'      <guid isPermaLink="true">{lien}</guid>\n'
            f"      <pubDate>{format_datetime(a['publication'])}</pubDate>\n"
            + "".join(f"      <dc:creator>{e(AUTEURS[s]['nom'])}</dc:creator>\n" for s in a["auteurs"])
            + "".join(f"      <category>{e(r)}</category>\n" for r in a["rubriques"])
            + f"      <description>{e(couper(a['intro'], 400))}</description>{img}\n    </item>")
    derniere = max(a["publication"] for a in articles)
    xml = f"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>{NOM} — {SLOGAN}</title>
    <link>{BASE}/</link>
    <atom:link href="{BASE}/blog-feed.xml" rel="self" type="application/rss+xml"/>
    <description>Agora analyse et décrypte l’actualité politique sans parti pris.</description>
    <language>fr-FR</language>
    <lastBuildDate>{format_datetime(derniere)}</lastBuildDate>
    <image><url>{LOGO}</url><title>{NOM} — {SLOGAN}</title><link>{BASE}/</link></image>
{chr(10).join(items)}
  </channel>
</rss>
"""
    (RACINE / "blog-feed.xml").write_text(xml, encoding="utf-8")


def redirections():
    """GitHub Pages ne sait pas faire de vraie 301 : on utilise la méthode que
    Google traite comme une redirection permanente (meta refresh à 0 s +
    canonique), doublée d'un JavaScript pour les visiteurs."""
    for ancien, nouveau in REDIRECTIONS.items():
        dest = RACINE / (ancien + ".html")
        dest.parent.mkdir(parents=True, exist_ok=True)
        cible = url(nouveau)
        dest.write_text(f"""<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>Page déplacée | {NOM}</title>
<link rel="canonical" href="{cible}">
<meta http-equiv="refresh" content="0; url={cible}">
<script>location.replace({json.dumps(cible)} + location.hash);</script>
</head>
<body>
<p>Cette page a déménagé : <a href="{cible}">{html.escape(cible)}</a></p>
</body>
</html>
""", encoding="utf-8")


# ------------------------------------------------------------------ main

def main():
    dates = charger_dates()
    couvertures = images_des_cartes()
    fichiers_articles = sorted((RACINE / "article").glob("*.html"))
    articles = [analyser_article(f, dates, couvertures) for f in fichiers_articles]
    sauver_dates(dates)
    par_slug = {a["slug"]: a for a in articles}

    exclus = {RACINE / (k + ".html") for k in REDIRECTIONS}
    pages = sorted(p for p in RACINE.glob("*.html") if p not in exclus and p.name != "404.html")
    a_indexer = []
    for f in pages + fichiers_articles:
        indexable, chemin = traiter_page(f, articles, par_slug)
        if indexable:
            a_indexer.append(chemin)

    sitemap(a_indexer, articles)
    n = sitemap_news(articles)
    flux_rss(articles)
    redirections()
    print(f"{len(pages) + len(fichiers_articles)} pages traitées, {len(a_indexer)} dans le sitemap, "
          f"{n} article(s) dans le sitemap Google Actualités, {len(REDIRECTIONS)} redirections.")


if __name__ == "__main__":
    sys.exit(main())

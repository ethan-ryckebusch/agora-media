#!/usr/bin/env python3
"""
Agora — génération des pages à partir des données.

    python3 _outils/generer.py        (puis python3 _outils/seo.py)

Sources :
  _contenu/articles/<slug>.json   un fichier par article (texte, auteurs, dates…)
  _contenu/accueil.json           les 4 articles de « Les derniers articles publiés »
  _contenu/equipe.json            les rédacteurs
  _contenu/rubriques.json         l'introduction et les 3 questions de chaque rubrique
  _gabarits/article.html          la mise en page d'un article (copie exacte du site)

Le script réécrit :
  article/<slug>.html             une page par article
  index.html                      uniquement la grille « Les derniers articles publiés »
  tous-les-articles.html, à-la-une.html, les 5 rubriques, les pages rédacteurs :
                                  uniquement la grille d'articles (et, pour les rubriques,
                                  l'introduction et les questions)

Rien d'autre n'est touché : le reste de chaque page (design, textes) est conservé tel quel.
Les articles dépubliés ("publie": false) disparaissent des grilles et leur page est retirée.
"""

import html
import json
import re
import sys
import unicodedata
from datetime import datetime
from pathlib import Path
from urllib.parse import quote
from zoneinfo import ZoneInfo

RACINE = Path(__file__).resolve().parent.parent
CONTENU = RACINE / "_contenu"
PARIS = ZoneInfo("Europe/Paris")

RUBRIQUES = {
    "société": "Société",
    "économie": "Économie",
    "international": "International",
    "histoire": "Histoire",
    "institutions": "Institutions",
}
TOUS = "tous-les-articles"   # cette page a aussi ses questions et ses numéros de page
A_PROPOS = "à-propos"       # FAQ sur le média, sans introduction ni articles
QUESTIONS_MAX = 3
QUESTIONS_MAX_A_PROPOS = 6
PAR_PAGE = 9        # articles par page dans une rubrique
MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin",
        "juil.", "août", "sept.", "oct.", "nov.", "déc."]

# Balises autorisées dans le corps et les sources d'un article (tout le reste est retiré).
BALISES = {"p", "h2", "h3", "strong", "em", "ul", "ol", "li", "a", "br", "figure", "img", "figcaption"}
ATTRIBUTS = {"a": {"href", "target", "rel"}, "img": {"src", "alt"}}


def nfc(s):
    return unicodedata.normalize("NFC", s)


def cle_tri(slug):
    """Tri alphabétique sans accents (n'est plus utilisé pour les grilles, triées par date)."""
    sans = unicodedata.normalize("NFD", slug)
    return "".join(c for c in sans if not unicodedata.combining(c)).lower()


def esc(s):
    return html.escape(s, quote=True)


# ---------------------------------------------------------- nettoyage HTML

def lien_sur(nom, valeur):
    """Adresse autorisée ? Jugée comme le ferait un navigateur, qui ignore espaces et
    caractères invisibles (« java<tab>script: » est compris comme « javascript: »)."""
    v = re.sub(r"[\x00-\x20\x7f-\xa0\u200b-\u200f\u2028-\u202f\ufeff]", "", html.unescape(valeur)).lower()
    if nom == "src":
        return bool(re.match(r"^(https://|\.\./assets/img/|/assets/img/)", v))
    if v.startswith(("https://", "http://", "mailto:")):
        return True
    return bool(v) and not re.search(r"[:\\]", v) and not v.startswith("//")


def nettoyer(fragment):
    """Filtre de sécurité : ne garde que les balises et attributs autorisés ; tout « < » qui
    n'ouvre pas une balise autorisée est neutralisé.
    Les articles existants passent ce filtre sans modification."""
    def balise(m):
        if m.group(2) is None:
            return "&lt;"
        fermante, nom, attrs = m.group(1), m.group(2).lower(), m.group(3) or ""
        if nom not in BALISES:
            return ""
        if fermante:
            return f"</{nom}>"
        gardes = []
        for a_nom, a_val in re.findall(r'([a-zA-Z-]+)="([^"]*)"', attrs):
            a_nom = a_nom.lower()
            if a_nom not in ATTRIBUTS.get(nom, set()):
                continue
            if a_nom in ("href", "src") and not lien_sur(a_nom, a_val):
                continue
            gardes.append(f'{a_nom}="{a_val.replace("<", "&lt;")}"')
        return f"<{nom}" + "".join(" " + g for g in gardes) + ">"

    fragment = re.sub(r"(?is)<(script|style|iframe|object|embed)[^>]*>.*?</\1\s*>", "", fragment)
    return re.sub(r"<(/?)([a-zA-Z0-9]+)((?:\s+[^>]*)?)\s*/?>|<", balise, fragment)


# --------------------------------------------------------------- données

def lire(chemin):
    return json.loads(chemin.read_text(encoding="utf-8"))


def charger():
    equipe = lire(CONTENU / "equipe.json")
    articles = {}
    for f in sorted((CONTENU / "articles").glob("*.json")):
        a = lire(f)
        a["slug"] = nfc(f.stem)
        completer(a, equipe)
        articles[a["slug"]] = a
    return articles, equipe


def date_fr(iso, avec_annee=True):
    d = datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(PARIS)
    return f"{d.day} {MOIS[d.month - 1]}" + (f" {d.year}" if avec_annee else "")


def heure_fr(iso):
    """« à 14 h 17 » : Google Actualités demande une heure visible sur l'article.
    Les anciens articles enregistrés à minuit pile n'ont pas d'heure connue : rien."""
    d = datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(PARIS)
    return f" à {d.hour} h {d.minute:02d}" if d.hour or d.minute else ""


def texte(v):
    """Champ de texte : aucune balise acceptée."""
    v = re.sub(r"<[^>]*>", "", str(v))
    return v.replace("<", "&lt;").replace(">", "&gt;")


def attribut(v):
    return texte(v).replace('"', "&quot;")


SLUG = re.compile(r"^[\w-]+$")
IMAGE = re.compile(r"^assets/img/articles/[\w.-]+\.(jpe?g|png|webp|avif)$", re.I)


IMAGE_TEXTE = re.compile(r'<figure>\s*<img src="\.\./(assets/img/articles/[^"]+)" alt="([^"]*)">\s*<figcaption>([^<]*)</figcaption>\s*</figure>')


VIDEO = re.compile(r"^[A-Za-z0-9_-]{11}$")


def attend_photo(a):
    """Guide du robot pas encore illustré : la proposition est acceptée, mais rien n'est publié."""
    return a.get("soumis_par") == "robot" and not a.get("image")


def valider(a, equipe):
    """Refuse toute donnée malformée : la vérification GitHub échoue et rien n'est publié."""
    def non(msg):
        sys.exit(f"Article « {a['slug']} » refusé : {msg}")
    if not SLUG.match(a["slug"]):
        non("nom de fichier invalide")
    if not a.get("titre") or not a.get("corps"):
        non("titre ou corps manquant")
    if a.get("rubrique") not in RUBRIQUES and a.get("rubrique") is not None:
        non("rubrique inconnue")
    if not a.get("auteurs") or any(s not in equipe for s in a["auteurs"]):
        non("rédacteur inconnu")
    v = a.get("video")
    if v is not None and not (isinstance(v, dict) and VIDEO.match(str(v.get("id", ""))) and v.get("titre")):
        non("vidéo invalide")
    # images dans le texte : hébergées par Agora, décrites et créditées, comme l'image principale
    dans = IMAGE_TEXTE.findall(a["corps"])
    if len(dans) != len(re.findall(r"<\s*img\b", a["corps"], re.I)):
        non("une image du texte est invalide, ou n'a pas de crédit")
    for src, alt, credit in dans:
        if not IMAGE.match(src) or not (RACINE / src).exists():
            non(f"image du texte introuvable ({src})")
        if not alt.strip() or len(html.unescape(credit).replace("©", "").strip()) < 2:
            non(f"description ou crédit manquant pour une image du texte ({src})")
    if attend_photo(a):
        return
    if not IMAGE.match(a.get("image", "")):
        non("chemin d'image invalide")
    if not (RACINE / a["image"]).exists():
        non(f"image introuvable ({a['image']})")
    for k, _ in a.get("categories") or []:
        if k not in RUBRIQUES and k not in equipe and k != "à-la-une":
            non(f"catégorie inconnue ({k})")
    sim = a.get("similaires")
    if sim is not None and not (isinstance(sim, list) and len(sim) <= 2 and all(isinstance(s, str) and SLUG.match(s) for s in sim)):
        non("articles similaires invalides (2 au maximum)")
    if a.get("accroche") is not None and not (isinstance(a["accroche"], str) and len(a["accroche"]) <= 120):
        non("question d'accroche invalide")
    for k in ("publication", "modification"):
        datetime.fromisoformat(a[k].replace("Z", "+00:00"))


def completer(a, equipe):
    """Calcule les champs dérivés pour les nouveaux articles (les anciens les ont déjà)."""
    valider(a, equipe)
    for k in ("titre", "titre_page", "chapo", "extrait_liste", "image_legende", "auteurs_affiches",
              "date_affichee", "maj_affichee", "temps_lecture", "accroche"):
        if a.get(k):
            a[k] = texte(a[k])
    a["image_alt"] = attribut(a.get("image_alt", ""))
    a["tags"] = [texte(t) for t in a.get("tags", [])][:12]
    if a.get("categories"):
        a["categories"] = [[k, texte(v)] for k, v in a["categories"]]
    a.setdefault("publie", True)
    if attend_photo(a):
        a["publie"] = False
    noms = [equipe[s]["nom"] for s in a["auteurs"]]
    a.setdefault("auteurs_affiches", " et ".join(noms))
    a.setdefault("titre_page", f"{a['titre']} | Agora")
    if not a.get("date_affichee"):
        a["date_affichee"] = date_fr(a["publication"])
    elif not re.search(r"\d{4}", a["date_affichee"]):
        # anciennes dates sans année (« 6 juin ») : l'année est ajoutée
        a["date_affichee"] += " " + str(datetime.fromisoformat(a["publication"].replace("Z", "+00:00")).astimezone(PARIS).year)
    if a.get("maj_affichee") and not re.search(r"\d{4}", a["maj_affichee"]):
        a["maj_affichee"] += " " + str(datetime.fromisoformat(a["modification"].replace("Z", "+00:00")).astimezone(PARIS).year)
    if "maj_affichee" not in a:
        a["maj_affichee"] = date_fr(a["modification"]) if a["modification"][:10] != a["publication"][:10] else None
    if not a.get("temps_lecture"):
        mots = len(re.sub(r"<[^>]+>", " ", a["corps"]).split())
        a["temps_lecture"] = f"{max(1, round(mots / 200))} min de lecture"
    if not a.get("categories"):
        cats = [[a["rubrique"], RUBRIQUES[a["rubrique"]]]] if a.get("rubrique") else []
        cats += [[s, equipe[s]["nom"]] for s in a["auteurs"]]
        if a.get("a_la_une"):
            cats.append(["à-la-une", "À la une"])
        a["categories"] = cats
    a.setdefault("extrait_liste", a.get("chapo") or "")
    a["carte_meta"] = f'{a["auteurs_affiches"]}<br>{a["date_affichee"]}<span class="post-card__dot"></span>{a["temps_lecture"]}'
    a["carte_titre"] = a["titre"]


def a_lire_ensuite(publies):
    """Les 3 articles proposés sous chaque article :
      1. ceux choisis par le rédacteur (« similaires », 2 au maximum) ;
      2. puis des articles de la même rubrique, en commençant par les moins proposés ;
      3. chaque article publié finit proposé au moins deux fois sur le site.
    Le résultat ne dépend que des articles : deux générations donnent les mêmes pages."""
    ordre = sorted(publies, key=lambda a: (a["publication"], a["slug"]), reverse=True)
    par_slug = {a["slug"]: a for a in ordre}
    rang = {a["slug"]: i for i, a in enumerate(ordre)}
    choix, fixes = {}, {}
    for a in ordre:
        voulus = dict.fromkeys(nfc(s) for s in a.get("similaires") or [])
        choix[a["slug"]] = [s for s in voulus if s in par_slug and s != a["slug"]][:2]
        fixes[a["slug"]] = len(choix[a["slug"]])
    vus = {s: 0 for s in par_slug}
    for liste in choix.values():
        for s in liste:
            vus[s] += 1

    def meme(x, y):
        return par_slug[x].get("rubrique") == par_slug[y].get("rubrique")

    for _ in range(3):
        for a in ordre:
            s = a["slug"]
            if len(choix[s]) >= 3:
                continue
            restants = [x for x in par_slug if x != s and x not in choix[s]]
            if restants:
                x = min(restants, key=lambda x: (not meme(s, x), vus[x], (rang[x] - rang[s]) % len(ordre)))
                choix[s].append(x)
                vus[x] += 1

    # équilibre : un article trop peu proposé prend une place automatique à un article qui en a assez
    for x in par_slug:
        while vus[x] < 2:
            places = [(not meme(s, x), -vus[y], rang[s], s, k) for s, liste in choix.items() if s != x and x not in liste
                      for k, y in enumerate(liste) if k >= fixes[s] and vus[y] > 2]
            if not places:
                break
            *_, s, k = min(places)
            vus[choix[s][k]] -= 1
            choix[s][k] = x
            vus[x] += 1
    return choix


# ------------------------------------------------------------ article

def figure(a):
    leg = f"\n        <figcaption>{texte(a['image_legende'])}</figcaption>" if a.get("image_legende") else ""
    return (f'      <figure>\n        <img src="../{a["image"]}" alt="{a["image_alt"]}">{leg}\n'
            f"      </figure>")


def figure_video(v):
    """Vignette servie par le site ; YouTube n'est contacté qu'au clic, après accord (site.js)."""
    if not (RACINE / f"assets/videos/{v['id']}.jpg").exists():
        return ""   # vignette pas encore récupérée : la vidéo apparaîtra à la prochaine génération
    titre = attribut(v["titre"])
    return (f'      <figure class="article-video">\n'
            f'        <button type="button" class="shorts__item article-video__lire" data-videoid="{v["id"]}" aria-label="Lire la vidéo : {titre}">'
            f'<img src="../assets/videos/{v["id"]}.jpg" alt=""><span class="shorts__play"></span></button>\n'
            f'        <figcaption>En vidéo : {texte(v["titre"])}</figcaption>\n      </figure>')


def corps_article(a):
    corps = nettoyer(a["corps"])
    if a.get("figure_auto"):
        # nouvel article : l'image de couverture se place après le premier paragraphe de texte
        blocs = corps.split("\n\n")
        k = next((i for i, x in enumerate(blocs) if x.lstrip().startswith("<p>")), len(blocs) - 1)
        blocs.insert(k + 1, figure(a))
        corps = "\n\n".join(blocs)
    if a.get("video"):
        # vidéo d'Agora : à la fin de la première partie (avant le deuxième intertitre)
        blocs = corps.split("\n\n")
        titres = [i for i, x in enumerate(blocs) if x.lstrip().startswith("<h2>")]
        blocs.insert(titres[1] if len(titres) > 1 else len(blocs), figure_video(a["video"]))
        corps = "\n\n".join(b for b in blocs if b)
    if a.get("sources"):
        # rangées dans un menu dépliant, fermé à l'arrivée ; le titre « Sources » devient le bouton
        liste = re.sub(r"^\s*<p>\s*<strong>\s*Sources\s*:?\s*</strong>\s*:?\s*</p>\n?", "", nettoyer(a["sources"]))
        corps += ('\n      <div class="article__sources">\n        <details>\n          <summary>Sources</summary>\n'
                  f'{liste}\n        </details>\n      </div>')
    return corps


def page_article(a, articles, gabarit, ensuite):
    lignes = [
        '    <p class="article__meta">',
        f'      <span>{a["auteurs_affiches"]}</span>',
        f'      <span><time datetime="{a["publication"]}">{a["date_affichee"]}{heure_fr(a["publication"])}</time></span>',
        f'      <span>{a["temps_lecture"]}</span>',
        "    </p>",
        "",
        f'    <h1 class="article__title">{a["titre"]}</h1>',
        "",
    ]
    if a.get("maj_affichee"):
        lignes += [f'    <p class="article__updated">Dernière mise à jour : <time datetime="{a["modification"]}">{a["maj_affichee"]}</time></p>', ""]
    lignes += [
        '    <div class="article__body">',
        corps_article(a),
        "    </div>",
        "",
        '    <ul class="article__tags">',
        *[f'      <li><a class="article__tag" href="../mot-cle/{slug_mot(t)}">{t}</a></li>' for t in a["tags"]],
        "    </ul>",
        "",
        '    <p class="article__categories">',
        *[f'      <a href="../{k}">{v}</a>' for k, v in a["categories"]],
        "    </p>",
    ]
    cartes = []
    for s in ensuite:
        b = articles[s]
        accroche = f'        <p class="related-card__hook">{b["accroche"]}</p>\n' if b.get("accroche") else ""
        cartes.append(
            '      <article class="related-card">\n'
            f'        <a class="related-card__media" href="{s}">\n'
            f'          <img src="../{b["image"]}" alt="{b["image_alt"]}">\n'
            "        </a>\n"
            f'        <a class="related-card__title" href="{s}">{b["titre"]}</a>\n'
            f"{accroche}"
            "      </article>")
    # visite sans JavaScript : comptée par une image invisible (absente de l'aperçu de l'espace rédaction)
    secours = f'<noscript><img src="https://www.agora-media.fr/api/vue?a={quote(a["slug"])}" alt="" width="1" height="1" style="position:absolute"></noscript>\n</body>'
    return (gabarit.replace("</body>", secours)
                   .replace("@@TITRE_PAGE@@", a["titre_page"])
                   .replace("@@ARTICLE@@", "\n".join(lignes))
                   .replace("@@LIES@@", "\n\n".join(cartes)))


# ------------------------------------------------------------- grilles

def carte_liste(a):
    return (f'        <a class="post-card post-card--list" href="article/{a["slug"]}">\n'
            '          <div class="post-card__media">\n'
            f'            <img src="{a["image"]}" alt="{a["image_alt"]}">\n'
            "          </div>\n"
            '          <div class="post-card__body">\n'
            f'            <p class="post-card__meta--inline">{a["carte_meta"]}</p>\n'
            f'            <h2 class="post-card__title">{a["carte_titre"]}</h2>\n'
            f'            <p class="post-card__excerpt">{a["extrait_liste"]}</p>\n'
            "          </div>\n"
            "        </a>\n")


def carte_accueil(a, vedette, extrait):
    return (f'        <a class="post-card{" post-card--featured" if vedette else ""}" href="article/{a["slug"]}">\n'
            '          <div class="post-card__media">\n'
            f'            <img src="{a["image"]}" alt="{a["image_alt"]}">\n'
            "          </div>\n"
            '          <div class="post-card__body">\n'
            '            <div class="post-card__meta">\n'
            f'              <span>{a["auteurs_affiches"]}</span>\n'
            f'              <span>{a["temps_lecture"]}</span>\n'
            "            </div>\n"
            f'            <h3 class="post-card__title">{a["titre"]}</h3>\n'
            f'            <p class="post-card__excerpt">{extrait}</p>\n'
            "          </div>\n"
            "        </a>\n")


def remplacer_zone(fichier, debut, fin, contenu):
    src = fichier.read_text(encoding="utf-8")
    m = re.search(re.escape(debut) + r"(.*?)" + re.escape(fin), src, re.S)
    if not m:
        sys.exit(f"Zone introuvable dans {fichier.name}")
    nouveau = src[: m.start(1)] + contenu + src[m.end(1):]
    if nouveau != src:
        fichier.write_text(nouveau, encoding="utf-8")


def grille(fichier, liste, fin="      </div>\n    </div>\n  </section>"):
    # du plus récent au plus ancien (date de publication), à la demande d'Ethan
    contenu = "\n" + "\n".join(carte_liste(a) for a in sorted(liste, key=lambda a: a["publication"], reverse=True)) + "\n"
    remplacer_zone(fichier, '<div class="post-list">\n', fin, contenu)


# ---------------------------------------------- questions des rubriques

def valider_rubriques(donnees):
    """Même principe que pour les articles : une donnée malformée bloque la publication."""
    def non(msg):
        sys.exit(f"Questions des rubriques refusées : {msg}")
    if not isinstance(donnees, dict) or set(donnees) != {*RUBRIQUES, TOUS, A_PROPOS}:
        non("il faut exactement les cinq rubriques « tous-les-articles » et « à-propos »")
    for r, d in donnees.items():
        if not isinstance(d, dict) or not isinstance(d.get("intro"), str) or not isinstance(d.get("questions"), list):
            non(f"{r} : format invalide")
        maximum = QUESTIONS_MAX_A_PROPOS if r == A_PROPOS else QUESTIONS_MAX
        if len(d["questions"]) > maximum:
            non(f"{r} : {maximum} questions au maximum")
        for q in d["questions"]:
            if not isinstance(q, dict) or not all(isinstance(q.get(k, ""), str) for k in ("question", "reponse", "article")):
                non(f"{r} : question invalide")
            if not q.get("question", "").strip() or not q.get("reponse", "").strip():
                non(f"{r} : question ou réponse vide")


def bloc_faq(d, articles):
    """Questions dépliables, sous la grille d'articles."""
    if not d["questions"]:
        return ""
    lignes = ["",
              '      <section class="faq" aria-labelledby="questions">',
              '        <h2 class="faq__title" id="questions">FAQ</h2>',
              "        <div>"]
    for i, q in enumerate(d["questions"]):
        lignes += [f'          <details class="faq__item"{" open" if i == 0 else ""}>',
                   f'            <summary class="faq__q"><h3>{texte(q["question"].strip())}</h3></summary>',
                   '            <div class="faq__a">',
                   f'              <p>{texte(q["reponse"].strip())}</p>']
        a = articles.get(nfc(q.get("article") or ""))
        if a and a["publie"]:   # article dépublié : la réponse reste, le lien disparaît
            lignes.append(f'              <a class="faq__more" href="article/{a["slug"]}"><span>Lire l’article</span> {a["titre"]}</a>')
        lignes += ["            </div>", "          </details>"]
    return "\n".join(lignes + ["        </div>", "      </section>", "      "])


FIN_GRILLE = "      </div>\n      <!-- suite:debut -->"


def page_rubrique(slug, d, liste, articles):
    """Introduction, articles, FAQ. Tous les articles sont dans la page : site.js n'en
    affiche que PAR_PAGE à la fois et crée les numéros « ‹ 1 2 3 › » chez le visiteur."""
    page = RACINE / f"{slug}.html"
    intro = texte(d["intro"].strip())
    remplacer_zone(page, "<!-- intro:debut -->", "<!-- intro:fin -->",
                   f'\n      <p class="category-intro">{intro}</p>\n      ' if intro else "")
    grille(page, liste, FIN_GRILLE)
    remplacer_zone(page, "<!-- suite:debut -->", "<!-- suite:fin -->",
                   f'\n      <nav class="pagination" aria-label="Pages d’articles" data-par-page="{PAR_PAGE}" hidden></nav>'
                   + bloc_faq(d, articles))


# ----------------------------------------------------------- mots-clés

def slug_mot(t):
    """« Assemblée nationale » -> « assemblee-nationale »."""
    s = unicodedata.normalize("NFD", html.unescape(t).lower())
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-") or "mot"


def en_sous_dossier(page):
    """Adresses relatives d'une page de la racine, réécrites pour un sous-dossier."""
    page = re.sub(r'((?:href|src)=")(?!https?:|mailto:|#|/|\.\./|data:)', r"\1../", page)
    return page.replace('href=".././"', 'href="../"')


def pages_mots_cles(publies, gabarit):
    """Une page par mot-clé, avec tous les articles qui le citent. Indexée par Google
    à partir de 3 articles ; en dessous, elle sert aux lecteurs sans diluer le site.
    Un mot-clé du même nom qu'une rubrique n'est pas indexé : la rubrique suffit."""
    dossier = RACINE / "mot-cle"
    if dossier.exists():
        for f in dossier.glob("*.html"):
            f.unlink()
    dossier.mkdir(exist_ok=True)
    rubriques = {slug_mot(r) for r in RUBRIQUES}
    groupes = {}
    for a in publies:
        for t in a["tags"]:
            groupes.setdefault(slug_mot(t), []).append((t, a))
    for s, liens in groupes.items():
        nom = max({t for t, _ in liens}, key=lambda t: sum(1 for x, _ in liens if x == t))
        liste = list({a["slug"]: a for _, a in liens}.values())
        brut = html.unescape(nom)
        page = gabarit.replace("@@NOM@@", nom).replace("@@DESCRIPTION@@", esc(
            f"Tous les articles d’Agora sur le thème « {brut} » : comprendre la politique simplement."))
        page = page.replace("<title>" + nom + " | Agora</title>", f"<title>{nom} : nos articles | Agora</title>", 1)
        indexee = len(liste) >= 3 and s not in rubriques
        tete = (f'<meta name="robots" content="{"index, follow" if indexee else "noindex, follow"}">\n'
                f'<link rel="canonical" href="https://agora-media.fr/mot-cle/{s}">\n')
        page = page.replace('<link rel="icon"', tete + '<link rel="icon"', 1)
        f = dossier / f"{s}.html"
        f.write_text(page, encoding="utf-8")
        grille(f, liste)
        f.write_text(en_sous_dossier(f.read_text(encoding="utf-8")), encoding="utf-8")
    return len(groupes)


# ------------------------------------------------------------------ main

def main():
    articles, equipe = charger()
    publies = [a for a in articles.values() if a["publie"]]
    gabarit = (RACINE / "_gabarits/article.html").read_text(encoding="utf-8")

    rubriques = lire(CONTENU / "rubriques.json")
    valider_rubriques(rubriques)
    ensuite = a_lire_ensuite(publies)

    # pages d'articles
    for a in articles.values():
        dest = RACINE / "article" / f"{a['slug']}.html"
        if not a["publie"]:
            if dest.exists():
                dest.unlink()
            continue
        contenu = page_article(a, articles, gabarit, ensuite[a["slug"]])
        # on garde le bloc SEO existant s'il y en a un : seo.py le régénère ensuite
        if dest.exists():
            ancien = dest.read_text(encoding="utf-8")
            bloc = re.search(r"<!-- seo:debut -->.*?<!-- seo:fin -->\n", ancien, re.S)
            if bloc:
                contenu = contenu.replace("</title>\n", "</title>\n" + bloc.group(0), 1)
        dest.write_text(contenu, encoding="utf-8")

    # pages d'articles supprimés définitivement (plus de fichier de données) : retirées du site
    for page in (RACINE / "article").glob("*.html"):
        if nfc(page.stem) not in articles:
            page.unlink()

    # grilles
    page_rubrique(TOUS, rubriques[TOUS], publies, articles)
    remplacer_zone(RACINE / f"{A_PROPOS}.html", "<!-- faq:debut -->", "<!-- faq:fin -->", bloc_faq(rubriques[A_PROPOS], articles))
    grille(RACINE / "à-la-une.html", [a for a in publies if a.get("a_la_une")])
    for slug in RUBRIQUES:
        page_rubrique(slug, rubriques[slug], [a for a in publies if any(k == slug for k, _ in a["categories"])], articles)
    gabarit_auteur = (RACINE / "_gabarits/auteur.html").read_text(encoding="utf-8")
    for slug, membre in equipe.items():
        page = RACINE / f"{slug}.html"
        if not page.exists():
            # nouveau rédacteur : sa page est créée à partir de celle des autres
            role = membre.get("role", "rédacteur").lower()
            page.write_text(gabarit_auteur.replace("@@NOM@@", esc(membre["nom"])).replace(
                "@@DESCRIPTION@@", esc("Les guides de la rédaction d’Agora pour comprendre la politique simplement." if membre.get("collectif")
                                   else f"Les articles écrits par {membre['nom']}, {role} d’Agora.")), encoding="utf-8")
        grille(page, [a for a in publies if slug in a["auteurs"]])

    n_mots = pages_mots_cles(publies, gabarit_auteur)

    # accueil : 1 article en vedette + 3
    # Les nouveaux articles (publiés depuis l'éditeur) passent en tête, du plus récent
    # au plus ancien, devant la sélection historique d'accueil.json.
    acc = lire(CONTENU / "accueil.json")
    nouveaux = sorted((a for a in publies if a.get("accueil") and a["slug"] not in acc["articles"]),
                      key=lambda a: a["publication"], reverse=True)
    choix = ([a["slug"] for a in nouveaux] +
             [s for s in acc["articles"] if s in articles and articles[s]["publie"]])[:4]
    cartes = []
    for i, s in enumerate(choix):
        a = articles[s]
        extrait = acc.get("cartes", {}).get(s, {}).get("extrait") or a.get("chapo") or a["extrait_liste"]
        cartes.append(carte_accueil(a, i == 0, extrait))
    remplacer_zone(RACINE / "index.html", '<div class="articles-grid">\n',
                   "      </div>\n\n      <div class=\"articles-section__actions\">", "\n".join(cartes))

    print(f"{len(publies)} articles publiés générés, {n_mots} pages de mots-clés.")


if __name__ == "__main__":
    main()

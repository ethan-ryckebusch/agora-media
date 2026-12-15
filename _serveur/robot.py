#!/usr/bin/env python3
"""Agora — envoi des guides du robot rédacteur dans « À relire ».

    python3 _serveur/robot.py cle                # une fois : range la clé dans le Trousseau du Mac
    python3 _serveur/robot.py verifier guide.json   # contrôle le guide sans l'envoyer
    python3 _serveur/robot.py deposer guide.json    # contrôle, puis l'envoie dans « À relire »
    python3 _serveur/robot.py videos                # liste les vidéos YouTube d'Agora
"""
import json, re, subprocess, sys, unicodedata
from urllib import error, request

SERVEUR = "https://www.agora-media.fr/api/robot"
TROUSSEAU = ["-a", "agora", "-s", "agora-robot-redacteur"]
BALISES = {"p", "h2", "h3", "strong", "em", "ul", "li", "a"}
CHAMPS = ("titre", "chapo", "rubrique", "tags", "corps", "sources", "image_alt", "fiche_relecture")


def cle():
    r = subprocess.run(["security", "find-generic-password", *TROUSSEAU, "-w"], capture_output=True, text=True)
    if r.returncode:
        sys.exit("CLE_ABSENTE : le robot n'est pas encore relié à l'espace rédaction.")
    return r.stdout.strip()


def appeler(corps, jeton):
    q = request.Request(SERVEUR, json.dumps(corps).encode(), {"Origin": "https://agora-media.fr", "X-Agora": "1",
        "X-Agora-Robot": jeton, "Content-Type": "application/json", "User-Agent": "agora-robot"})
    try:
        return json.load(request.urlopen(q, timeout=90))
    except error.HTTPError as e:
        try:
            sys.exit("Refusé : " + json.load(e).get("erreur", str(e.code)))
        except ValueError:
            sys.exit(f"Refusé ({e.code}).")


def videos():
    """Vidéos de la chaîne d'Agora : {identifiant: titre}."""
    q = request.Request("https://www.youtube.com/@media_agora/shorts", headers={"User-Agent": "Mozilla/5.0", "Accept-Language": "fr", "Cookie": "SOCS=CAI"})
    m = re.search(r"var ytInitialData = (\{.*?\});</script>", request.urlopen(q, timeout=30).read().decode("utf-8", "replace"), re.S)
    liste = {}

    def parcourir(o):
        if isinstance(o, dict):
            s = o.get("shortsLockupViewModel")
            if s:
                i = re.search(r'"videoId": "([\w-]{11})"', json.dumps(s))
                t = s.get("overlayMetadata", {}).get("primaryText", {}).get("content")
                if i and t:
                    liste[i[1]] = re.sub(r"\s*#\w+", "", t).strip()
            for v in o.values():
                parcourir(v)
        elif isinstance(o, list):
            for v in o:
                parcourir(v)
    if m:
        parcourir(json.loads(m[1]))
    if not liste:
        sys.exit("Impossible de lire la chaîne YouTube pour le moment.")
    return liste


def slugifier(t):
    t = re.sub(r"[’'`]", "-", unicodedata.normalize("NFC", t.lower()))
    t = "".join(c if c.isalnum() or c in " -" else " " for c in t)
    return re.sub(r"-+", "-", re.sub(r"\s+", "-", t.strip())).strip("-")[:90].rstrip("-")


def controler(chemin):
    g = json.load(open(chemin, encoding="utf-8"))
    pb = [f"champ « {k} » manquant" for k in CHAMPS if not g.get(k)]
    if pb:
        sys.exit("Guide à corriger :\n- " + "\n- ".join(pb))
    for k in ("corps", "sources"):
        autres = {b.lower() for b in re.findall(r"</?([a-zA-Z0-9]+)", g[k])} - BALISES
        if autres:
            pb.append(f"balises interdites dans « {k} » : {', '.join(sorted(autres))}")
    mots = len(re.sub(r"<[^>]+>", " ", g["corps"]).split())
    if not 450 <= mots <= 1200:
        pb.append(f"{mots} mots dans le corps (attendu : 600 à 900)")
    if len(g["titre"]) > 75:
        pb.append(f"titre trop long ({len(g['titre'])} caractères)")
    if len(set(re.findall(r"https?://[^\s<\"]+", g["sources"]))) < 4:
        pb.append("moins de quatre sources avec leur adresse")
    if not g["corps"].lstrip().startswith("<p>"):
        pb.append("le corps doit commencer par un paragraphe")
    if "[À VÉRIFIER" in g["corps"] and "VÉRIFIER" not in g["fiche_relecture"]:
        pb.append("des [À VÉRIFIER] ne sont pas repris dans la fiche de relecture")
    if len(re.findall(r'<a href="https?://', g["sources"])) < 4:
        pb.append("chaque source doit avoir un lien cliquable")
    v = g.get("video")
    if v and (not isinstance(v, dict) or not v.get("titre") or v.get("id") not in videos()):
        pb.append("la vidéo n'est pas sur la chaîne YouTube d'Agora")
    if pb:
        sys.exit("Guide à corriger :\n- " + "\n- ".join(pb))
    print(f"Guide valide : {mots} mots.")
    return {k: g[k] for k in CHAMPS} | {"slug": slugifier(g["titre"])} | ({"video": v} if v else {})


def main():
    action = sys.argv[1] if len(sys.argv) > 1 else ""
    if action == "cle":
        r = subprocess.run(["osascript", "-e", "activate", "-e", 'text returned of (display dialog "Colle la clé du robot (copiée depuis Équipe → Robot rédacteur)." default answer "" with hidden answer with title "Agora : robot rédacteur" buttons {"Annuler", "Enregistrer"} default button "Enregistrer" cancel button "Annuler" giving up after 900)'], capture_output=True, text=True)
        v = r.stdout.strip()
        if r.returncode or not re.fullmatch(r"agora-robot-[0-9a-f]{48}", v):
            sys.exit("Annulé, ou ce n'est pas la clé du robot.")
        appeler({"test": True}, v)
        subprocess.run(["security", "add-generic-password", "-U", *TROUSSEAU, "-w", v], check=True)
        print("Robot relié à l'espace rédaction.")
    elif action == "videos":
        for i, t in videos().items():
            print(i, "|", t)
    elif action in ("verifier", "deposer") and len(sys.argv) == 3:
        g = controler(sys.argv[2])
        if action == "deposer":
            appeler(g, cle())
            print("Guide envoyé dans « À relire ».")
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Agora — installe (ou met à jour les clés de) le serveur de connexion chez OVH.

Les secrets sont demandés dans des fenêtres du Mac, vérifiés, puis envoyés directement
chez OVH. Ils ne sont ni affichés, ni gardés sur le Mac, ni enregistrés dans le dépôt.
    python3 _serveur/installer.py
"""
import json, os, secrets, shutil, smtplib, ssl, subprocess, sys, tempfile, urllib.error, urllib.request
from email.message import EmailMessage
from pathlib import Path

ICI = Path(__file__).resolve().parent
DEPOT = "ethan-ryckebusch/agora-media"
BOITE = "contact@agora-media.fr"


def demander(message, cache=True):
    r = subprocess.run(["osascript", "-e", "on run argv", "-e", "activate", "-e",
        'set r to display dialog (item 1 of argv) default answer ""' + (" with hidden answer" if cache else "") +
        ' with title "Agora : installation du serveur" buttons {"Annuler", "Continuer"} default button "Continuer" cancel button "Annuler" giving up after 1800',
        "-e", "if gave up of r then error number -128", "-e", "return text returned of r", "-e", "end run", message],
        capture_output=True, text=True)
    if r.returncode:
        sys.exit("Annulé : rien n'a été envoyé.")
    return r.stdout.strip()


def jusqu_a(message, controle, cache=True):
    ajout = ""
    while True:
        v = demander(message + ajout, cache)
        try:
            controle(v)
            return v
        except Exception as e:
            ajout = f"\n\n⚠️ {e}"


def github(jeton, chemin):
    req = urllib.request.Request("https://api.github.com" + chemin,
        headers={"Authorization": "Bearer " + jeton, "User-Agent": "agora-redaction"})
    try:
        return json.load(urllib.request.urlopen(req, timeout=20))
    except urllib.error.HTTPError as e:
        raise ValueError(f"GitHub refuse cette clé (erreur {e.code}).")
    except UnicodeError:
        raise ValueError("Cette clé contient un caractère inattendu.")


def controle_jeton(jeton):
    if not github(jeton, f"/repos/{DEPOT}").get("permissions", {}).get("push"):
        raise ValueError("Cette clé ne permet pas d'écrire dans le dépôt agora-media.")
    return github(jeton, "/user")["login"]


def controle_robot(jeton):
    if controle_jeton(jeton) == DEPOT.split("/")[0]:
        raise ValueError("C'est une clé de TON compte : il faut celle du compte robot.")


def controle_validation(jeton):
    if controle_jeton(jeton) != DEPOT.split("/")[0]:
        raise ValueError("C'est la clé du robot : il faut celle de ton compte.")


def controle_adresse(v):
    if "@" not in v or " " in v or not v.isascii():
        raise ValueError("Adresse e-mail invalide.")


def controle_boite(adresse):
    def c(mdp):
        m = EmailMessage()
        m["From"], m["To"], m["Subject"] = f"Agora <{BOITE}>", adresse, "Agora : test d'envoi réussi"
        m.set_content("Bonjour,\n\nL'envoi des codes de connexion fonctionne.\n\nAgora\n")
        try:
            with smtplib.SMTP_SSL("ssl0.ovh.net", 465, timeout=20, context=ssl.create_default_context()) as s:
                s.login(BOITE, mdp)
                s.send_message(m)
        except smtplib.SMTPAuthenticationError:
            raise ValueError("Mot de passe refusé par OVH.")
    return c


def php(v):
    if isinstance(v, dict):
        return "[" + ", ".join(f"{php(k)} => {php(x)}" for k, x in v.items()) + "]"
    return "'" + v.replace("\\", "\\\\").replace("'", "\\'") + "'"


def main():
    adresse = jusqu_a("1/5. Ton adresse e-mail : celle avec laquelle TU te connecteras à l'espace rédaction (pas contact@).", controle_adresse, False).lower()
    boite = jusqu_a(f"2/5. Colle le mot de passe de la boîte {BOITE}.", controle_boite(adresse))
    robot = jusqu_a("3/5. Colle la NOUVELLE clé GitHub du compte ROBOT (ghp_…).", controle_robot)
    valid = jusqu_a("4/5. Colle la NOUVELLE clé GitHub de TON compte (github_pat_…).", controle_validation)
    config = {"origine": "https://agora-media.fr", "github_api": "https://api.github.com",
        "jeton_robot": robot, "jeton_validation": valid,
        "smtp": {"hote": "ssl://ssl0.ovh.net:465", "identifiant": BOITE, "mdp": boite},
        "cle": secrets.token_hex(32), "admin": {"nom": "Ethan Ryckebusch", "email": adresse}}
    tmp = Path(tempfile.mkdtemp(prefix="agora-"))   # dossier lisible par toi seul
    try:
        shutil.copytree(ICI / "agora-prive", tmp / "agora-prive", ignore=shutil.ignore_patterns("*.sqlite*", "config.php", ".DS_Store"))
        shutil.copytree(ICI / "www", tmp / "www", ignore=shutil.ignore_patterns(".DS_Store"))
        f = os.open(tmp / "agora-prive/config.php", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(f, "w", encoding="utf-8") as h:
            h.write("<?php\nreturn " + php(config) + ";\n")
        print("5/5. Envoi chez OVH…", flush=True)
        r = subprocess.run([str(ICI / "envoyer.sh"), ".", "-r", str(tmp / "agora-prive"), str(tmp / "www")])
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    sys.exit(r.returncode)


if __name__ == "__main__":
    main()

#!/bin/bash
# Agora — envoie des fichiers sur l'hébergement OVH.
#   _serveur/envoyer.sh <dossier distant> <fichier>...
# Le mot de passe FTP est demandé dans une fenêtre du Mac et transmis directement à OVH.
# Il n'est ni affiché, ni enregistré.
set -u
dest="$1"; shift
hote="agoramo@ftp.cluster129.hosting.ovh.net"
relais="$(mktemp -d)/relais"; trap 'rm -rf "$(dirname "$relais")"' EXIT
printf '#!/bin/sh\nprintf "%%s\\n" "$AGORA_FTP"\n' > "$relais"; chmod 700 "$relais"
message="Colle ton mot de passe FTP d'OVH (identifiant : agoramo)."
for essai in 1 2 3; do
  mdp="$(osascript -e 'on run argv' -e 'activate' -e 'set r to display dialog (item 1 of argv) default answer "" with hidden answer with title "Agora : envoi vers OVH" buttons {"Annuler", "Envoyer"} default button "Envoyer" cancel button "Annuler" giving up after 900' -e 'if gave up of r then error number -128' -e 'return text returned of r' -e 'end run' "$message" 2>/dev/null)" || { echo "Annulé."; exit 1; }
  if AGORA_FTP="$mdp" SSH_ASKPASS="$relais" SSH_ASKPASS_REQUIRE=force scp -q \
       -o NumberOfPasswordPrompts=1 -o PreferredAuthentications=password,keyboard-interactive \
       -o ConnectTimeout=20 "$@" "$hote:$dest/" < /dev/null; then
    mdp=""; echo "Envoyé."; osascript -e 'display notification "Fichier envoyé chez OVH." with title "Agora"' >/dev/null 2>&1; exit 0
  fi
  mdp=""; message="L'envoi a échoué : mot de passe refusé, ou pas encore activé par OVH. Réessaie."
done
echo "Échec après 3 essais."; exit 1

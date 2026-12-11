/* Agora — espace rédaction.
 *
 * Fonctionne sans serveur : la page parle directement à l'API GitHub.
 *  - Chaque membre a un « coffre » (dans _contenu/acces/comptes.json) chiffré par son mot de passe
 *    (PBKDF2 600 000 itérations + AES-GCM). Le coffre contient les clés d'équipe.
 *  - Les clés d'équipe déchiffrent les jetons GitHub (_contenu/acces/cles.json) :
 *      « redacteur » : jeton du compte robot (propose les articles en pull request) ;
 *      « chef »      : jeton du compte d'Ethan (valide et publie).
 *  - Rien n'est mis en ligne sans validation : la branche main est protégée sur GitHub.
 *  - Les jetons ne vivent qu'en mémoire : recharger la page = se reconnecter.
 */
(function () {
  'use strict';

  if (window.top !== window.self) { document.documentElement.textContent = ''; return; }

  var DEPOT = 'ethan-ryckebusch/agora-media';
  var API = 'https://api.github.com';
  var ITERATIONS = 600000;
  var CHEMIN_COMPTES = '_contenu/acces/comptes.json';
  var CHEMIN_CLES = '_contenu/acces/cles.json';
  var RUBRIQUES = { 'société': 'Société', 'économie': 'Économie', 'international': 'International', 'histoire': 'Histoire', 'institutions': 'Institutions' };
  var ROLES = { redacteur: 'Rédacteur·rice', chef: 'Rédacteur·rice en chef', admin: 'Administrateur·rice' };
  var MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  var INACTIVITE = 2 * 60 * 60 * 1000;

  var session = null;          // { compte, nom, role, auteur, jetons: {redacteur, chef}, cles: {redacteur, chef} }
  var cache = { equipe: null, articles: null, gabarit: null };
  var app = document.getElementById('app');

  /* ================================================================ outils DOM */

  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    });
    for (var i = 2; i < arguments.length; i++) ajouter(el, arguments[i]);
    return el;
  }
  function ajouter(el, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { ajouter(el, x); }); return; }
    el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  function vider(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
  function afficher() { vider(app); ajouter(app, Array.prototype.slice.call(arguments)); window.scrollTo(0, 0); }

  var toastMinuteur;
  function toast(msg, erreur) {
    var t = document.getElementById('toast');
    t.textContent = msg;
    t.className = 'r-toast' + (erreur ? ' r-toast--erreur' : '');
    t.hidden = false;
    clearTimeout(toastMinuteur);
    toastMinuteur = setTimeout(function () { t.hidden = true; }, erreur ? 8000 : 4000);
  }

  /* Boîte de dialogue aux couleurs d'Agora (remplace les fenêtres du navigateur).
     options : { titre, texte, champs: [{ cle, libelle, valeur, type, aide }], ok, annuler, danger, autre: { texte, valeur } }
     Renvoie une promesse : { ok: true, valeurs } ou { ok: false } (ou { ok: 'autre' }). */
  function dialogue(o) {
    return new Promise(function (fin) {
      var d = h('dialog', { class: 'r-dialogue', 'aria-labelledby': 'r-dialogue-titre' });
      var champs = {};
      var err = h('p', { class: 'r-erreur', role: 'alert' });
      var form = h('form', { method: 'dialog', novalidate: true, onsubmit: function (e) {
        e.preventDefault();
        var valeurs = {};
        Object.keys(champs).forEach(function (k) { valeurs[k] = champs[k].value.trim(); });
        var msg = o.valider ? o.valider(valeurs) : null;
        if (msg) { err.textContent = msg; return; }
        fermer({ ok: true, valeurs: valeurs });
      } },
        h('button', { type: 'button', class: 'r-dialogue__fermer', 'aria-label': 'Fermer', onclick: function () { fermer({ ok: false }); } }, '×'),
        h('h2', { class: 'r-dialogue__titre', id: 'r-dialogue-titre', text: o.titre }),
        o.texte ? h('p', { class: 'r-dialogue__texte', text: o.texte }) : null,
        (o.champs || []).map(function (c) {
          var el = h('input', { type: c.type || 'text', value: c.valeur || '', autocomplete: 'off', spellcheck: 'false', placeholder: c.placeholder || null });
          champs[c.cle] = el;
          return champ(c.libelle, el, c.aide);
        }),
        err,
        h('div', { class: 'r-actions r-actions--fin u-mt18' },
          o.autre ? h('button', { type: 'button', class: 'r-btn r-btn--rouge', onclick: function () { fermer({ ok: 'autre' }); } }, o.autre) : null,
          o.annuler === false ? null : h('button', { type: 'button', class: 'r-btn r-btn--clair', onclick: function () { fermer({ ok: false }); } }, o.annuler || 'Annuler'),
          h('button', { type: 'submit', class: 'r-btn' + (o.danger ? ' r-btn--danger' : '') }, o.ok || 'Valider')));
      d.appendChild(form);
      d.addEventListener('cancel', function (e) { e.preventDefault(); fermer({ ok: false }); });
      function fermer(r) { d.close(); d.remove(); fin(r); }
      document.body.appendChild(d);
      d.showModal();
      var premier = form.querySelector('input') || form.querySelector('button[type="submit"]');
      if (premier) premier.focus();
    });
  }
  function confirmer(titre, texte, ok, danger) {
    return dialogue({ titre: titre, texte: texte, ok: ok || 'Confirmer', danger: danger }).then(function (r) { return r.ok === true; });
  }

  function champ(libelle, controle, aide) {
    return h('label', { class: 'r-champ' }, h('span', { text: libelle }), controle, aide ? h('small', { text: aide }) : null);
  }

  function occupe(bouton, promesse) {
    var texte = bouton.textContent;
    bouton.disabled = true;
    bouton.textContent = 'Patiente…';
    return promesse.finally(function () { bouton.disabled = false; bouton.textContent = texte; });
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
  }
  /* texte d'un paragraphe : les guillemets restent tels quels (comme dans les articles existants) */
  function escTexte(s) {
    return String(s).replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; });
  }

  /* ================================================================ crypto */

  var enc = new TextEncoder(), dec = new TextDecoder();
  function b64(buf) {
    var s = '', b = new Uint8Array(buf);
    for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s);
  }
  function deb64(s) {
    var bin = atob(s), b = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return b;
  }
  function aleatoire(n) { return crypto.getRandomValues(new Uint8Array(n)); }

  function cleDepuisMotDePasse(mdp, sel) {
    return crypto.subtle.importKey('raw', enc.encode(mdp), 'PBKDF2', false, ['deriveKey']).then(function (base) {
      return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: sel, iterations: ITERATIONS, hash: 'SHA-256' },
        base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    });
  }
  function cleBrute(octets) {
    return crypto.subtle.importKey('raw', octets, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  }
  function chiffrer(cle, texte) {
    var iv = aleatoire(12);
    return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, cle, enc.encode(texte)).then(function (c) {
      return { iv: b64(iv), donnees: b64(c) };
    });
  }
  function dechiffrer(cle, boite) {
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: deb64(boite.iv) }, cle, deb64(boite.donnees)).then(function (c) {
      return dec.decode(c);
    });
  }

  /* Identifiant de compte = empreinte SHA-256 de l'adresse e-mail : le fichier des comptes est
     public sur GitHub, l'adresse elle-même n'y figure jamais. */
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  function normaliserEmail(v) { return String(v).trim().toLowerCase(); }
  function idCompte(email) {
    return crypto.subtle.digest('SHA-256', enc.encode('agora:' + normaliserEmail(email))).then(function (d) {
      return Array.prototype.map.call(new Uint8Array(d), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('').slice(0, 24);
    });
  }

  /* Mot de passe : 4 groupes de 5 caractères sans ambiguïté (≈ 100 bits). */
  function genererMotDePasse() {
    var alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    var b = aleatoire(20), s = '';
    for (var i = 0; i < 20; i++) {
      s += alphabet[b[i] % alphabet.length];
      if (i % 5 === 4 && i < 19) s += '-';
    }
    return s;
  }

  /* Coffre d'un membre : clés d'équipe chiffrées par son mot de passe. */
  function fabriquerCoffre(mdp, clesEquipe) {
    var sel = aleatoire(16);
    return cleDepuisMotDePasse(mdp, sel).then(function (k) {
      return chiffrer(k, JSON.stringify(clesEquipe));
    }).then(function (boite) {
      return { sel: b64(sel), iv: boite.iv, coffre: boite.donnees };
    });
  }
  function ouvrirCoffre(mdp, compte) {
    return cleDepuisMotDePasse(mdp, deb64(compte.sel)).then(function (k) {
      return dechiffrer(k, { iv: compte.iv, donnees: compte.coffre });
    }).then(JSON.parse);
  }

  /* ================================================================ GitHub */

  function gh(jeton, methode, chemin, corps, brut) {
    var opts = { method: methode, cache: 'no-store', headers: { 'Accept': brut ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } };
    if (jeton) opts.headers.Authorization = 'Bearer ' + jeton;
    if (corps !== undefined) { opts.body = JSON.stringify(corps); opts.headers['Content-Type'] = 'application/json'; }
    var url = chemin.indexOf('http') === 0 ? chemin : API + chemin;
    return fetch(url, opts).then(function (r) {
      if (r.status === 204) return null;
      return (brut && r.ok ? r.text() : r.json().catch(function () { return {}; })).then(function (d) {
        if (!r.ok) {
          var e = new Error(messageErreur(r.status, d));
          e.status = r.status; e.details = d;
          throw e;
        }
        return d;
      });
    }, function () { throw new Error('Impossible de joindre GitHub. Vérifie ta connexion internet.'); });
  }
  function messageErreur(status, d) {
    var m = (d && d.message) || '';
    if (status === 401) return 'Clé GitHub refusée (expirée ou supprimée). Préviens un administrateur.';
    if (status === 403 && /rate limit/i.test(m)) return 'Trop de requêtes vers GitHub : réessaie dans quelques minutes.';
    if (status === 403) return 'GitHub refuse cette action (droits insuffisants).';
    if (status === 404) return 'Élément introuvable sur GitHub.';
    if (status === 409) return 'Conflit : quelqu’un a modifié la même chose en même temps. Recharge et réessaie.';
    if (status === 422) return 'GitHub a refusé la demande : ' + m;
    return 'Erreur GitHub (' + status + ') ' + m;
  }
  function enc64(texte) { return b64(enc.encode(texte)); }
  function chemin(p) { return p.split('/').map(encodeURIComponent).join('/'); }

  /* Lecture publique sans quota d'API (utilisée avant la connexion). */
  function lirePublic(p) {
    return fetch('https://raw.githubusercontent.com/' + DEPOT + '/main/' + chemin(p) + '?t=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (r.status === 404) { var e = new Error('Élément introuvable sur GitHub.'); e.status = 404; throw e; }
      if (!r.ok) throw new Error('GitHub ne répond pas (' + r.status + '). Réessaie dans un instant.');
      return r.text();
    }, function () { throw new Error('Impossible de joindre GitHub. Vérifie ta connexion internet.'); });
  }

  function lireFichier(jeton, p, ref) {
    return gh(jeton, 'GET', '/repos/' + DEPOT + '/contents/' + chemin(p) + '?ref=' + encodeURIComponent(ref || 'main') + '&_=' + Date.now(), undefined, true);
  }
  function lireJSON(jeton, p, ref) { return lireFichier(jeton, p, ref).then(JSON.parse); }

  /* Écrit plusieurs fichiers en un seul commit sur une branche (créée si besoin). */
  function commit(jeton, branche, fichiers, message, depuis) {
    return commitUneFois(jeton, branche, fichiers, message, depuis).catch(function (e) {
      if (e.status === 422 && /fast forward|fast-forward/i.test((e.details && e.details.message) || '')) {
        return new Promise(function (ok) { setTimeout(ok, 1500); }).then(function () {
          return commitUneFois(jeton, branche, fichiers, message, depuis);
        });
      }
      throw e;
    });
  }

  function commitUneFois(jeton, branche, fichiers, message, depuis) {
    var ref = '/repos/' + DEPOT + '/git/refs/heads/' + chemin(branche);
    var base;
    return gh(jeton, 'GET', '/repos/' + DEPOT + '/git/ref/heads/' + chemin(branche)).then(function (r) {
      return { sha: r.object.sha, existe: true };
    }, function (e) {
      if (e.status !== 404) throw e;
      return gh(jeton, 'GET', '/repos/' + DEPOT + '/git/ref/heads/' + chemin(depuis || 'main')).then(function (r) {
        return { sha: r.object.sha, existe: false };
      });
    }).then(function (b) {
      base = b;
      return gh(jeton, 'GET', '/repos/' + DEPOT + '/git/commits/' + b.sha);
    }).then(function (c) {
      return Promise.all(fichiers.map(function (f) {
        if (f.supprimer) return Promise.resolve({ path: f.chemin, mode: '100644', type: 'blob', sha: null });
        return gh(jeton, 'POST', '/repos/' + DEPOT + '/git/blobs', { content: f.base64 || enc64(f.contenu), encoding: 'base64' })
          .then(function (blob) { return { path: f.chemin, mode: '100644', type: 'blob', sha: blob.sha }; });
      })).then(function (arbre) {
        return gh(jeton, 'POST', '/repos/' + DEPOT + '/git/trees', { base_tree: c.tree.sha, tree: arbre });
      });
    }).then(function (t) {
      return gh(jeton, 'POST', '/repos/' + DEPOT + '/git/commits', { message: message, tree: t.sha, parents: [base.sha] });
    }).then(function (nc) {
      if (base.existe) return gh(jeton, 'PATCH', ref, { sha: nc.sha, force: false }).then(function () { return nc.sha; });
      return gh(jeton, 'POST', '/repos/' + DEPOT + '/git/refs', { ref: 'refs/heads/' + branche, sha: nc.sha }).then(function () { return nc.sha; });
    });
  }

  /* ================================================================ données */

  function chargerEquipe(forcer) {
    if (cache.equipe && !forcer) return Promise.resolve(cache.equipe);
    return lireJSON(session.jetons.redacteur, '_contenu/equipe.json').then(function (e) { cache.equipe = e; return e; });
  }

  /* Tous les articles de main (lecture groupée via l'arbre Git, mise en cache par empreinte). */
  var blobs = {};
  function chargerArticles(forcer) {
    if (cache.articles && !forcer) return Promise.resolve(cache.articles);
    var j = session.jetons.redacteur;
    return gh(j, 'GET', '/repos/' + DEPOT + '/git/trees/main?recursive=1').then(function (t) {
      cache.chemins = {};
      t.tree.forEach(function (x) { cache.chemins[x.path] = true; });
      var fichiers = t.tree.filter(function (x) { return /^_contenu\/articles\/[^/]+\.json$/.test(x.path); });
      return Promise.all(fichiers.map(function (f) {
        if (blobs[f.sha]) return blobs[f.sha];
        return gh(j, 'GET', '/repos/' + DEPOT + '/git/blobs/' + f.sha).then(function (b) {
          var a = JSON.parse(dec.decode(deb64(b.content.replace(/\n/g, ''))));
          a.slug = f.path.slice('_contenu/articles/'.length, -5).normalize('NFC');
          blobs[f.sha] = a;
          return a;
        });
      }));
    }).then(function (liste) {
      liste.sort(function (a, b) { return a.publication < b.publication ? 1 : -1; });
      cache.articles = liste;
      return liste;
    });
  }

  /* Propositions en cours : branches redaction/* + pull requests ouvertes. */
  function chargerPropositions() {
    var j = session.jetons.redacteur;
    return Promise.all([
      gh(j, 'GET', '/repos/' + DEPOT + '/git/matching-refs/heads/redaction/'),
      gh(j, 'GET', '/repos/' + DEPOT + '/pulls?state=open&per_page=100')
    ]).then(function (r) {
      var refs = r[0], prs = r[1];
      return Promise.all(refs.map(function (ref) {
        var branche = ref.ref.replace('refs/heads/', '');
        var pr = prs.filter(function (p) { return p.head.ref === branche; })[0] || null;
        return gh(j, 'GET', '/repos/' + DEPOT + '/compare/main...' + chemin(branche)).then(function (cmp) {
          var f = (cmp.files || []).filter(function (x) { return /^_contenu\/articles\/[^/]+\.json$/.test(x.filename) || /^_contenu\/acces\//.test(x.filename) || x.filename === '_contenu/equipe.json'; });
          var fa = f.filter(function (x) { return x.filename.indexOf('_contenu/articles/') === 0; })[0];
          if (!fa) return { branche: branche, pr: pr, type: 'equipe' };
          return lireJSON(j, fa.filename, branche).then(function (a) {
            a.slug = fa.filename.slice('_contenu/articles/'.length, -5).normalize('NFC');
            var p = { branche: branche, pr: pr, article: a, type: 'article', avis: [] };
            if (!pr) return p;
            return gh(j, 'GET', '/repos/' + DEPOT + '/pulls/' + pr.number + '/reviews').then(function (avis) {
              p.avis = avis; return p;
            });
          });
        }).catch(function () { return null; });
      }));
    }).then(function (l) { return l.filter(Boolean); });
  }

  function statutProposition(p) {
    if (!p.pr) return { cle: 'brouillon', texte: 'Brouillon' };
    var dernier = p.avis.filter(function (a) { return a.state === 'CHANGES_REQUESTED' || a.state === 'APPROVED'; }).pop();
    /* la demande de corrections reste active tant que le rédacteur n'a rien renvoyé depuis */
    if (dernier && dernier.state === 'CHANGES_REQUESTED' && dernier.commit_id === p.pr.head.sha) {
      return { cle: 'corrections', texte: 'Corrections demandées', note: dernier.body };
    }
    return { cle: 'relecture', texte: 'En relecture' };
  }

  function chargerGabarit() {
    if (cache.gabarit) return Promise.resolve(cache.gabarit);
    return lireFichier(session.jetons.redacteur, '_gabarits/article.html').then(function (g) { cache.gabarit = g; return g; });
  }

  /* ================================================================ articles : calculs */

  function slugifier(titre) {
    return titre.toLowerCase().normalize('NFC')
      .replace(/[’'`]/g, '-')
      .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
      .trim().replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
      .slice(0, 90).replace(/-$/, '');
  }
  function ascii(s) { return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9-]/g, ''); }
  function dateFr(iso, annee) {
    var d = new Date(iso);
    return d.getDate() + ' ' + MOIS[d.getMonth()] + (annee === false ? '' : ' ' + d.getFullYear());
  }
  function maintenant() { return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'); }
  function nomsAuteurs(slugs) {
    return slugs.map(function (s) { return (cache.equipe[s] || { nom: s }).nom; }).join(' et ');
  }
  function tempsLecture(html) {
    var mots = html.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
    return Math.max(1, Math.round(mots / 200)) + ' min de lecture';
  }

  /* ================================================================ nettoyage du contenu */

  /* Convertit n'importe quel HTML (collé, saisi, chargé) vers le format strict des articles. */
  var BLOCS = { P: 'p', DIV: 'p', H1: 'h2', H2: 'h2', H3: 'h3', H4: 'h3', H5: 'h3', H6: 'h3', LI: 'li', BLOCKQUOTE: 'p' };
  function nettoyerVersBlocs(racine, permis) {
    permis = permis || { h2: true, h3: true, ul: true, figure: true };
    var blocs = [];
    var courant = null;

    function inline(noeud) {
      var out = '';
      noeud.childNodes.forEach(function (n) {
        if (n.nodeType === 3) { out += escTexte(n.nodeValue.replace(/[ \t\r\n]+/g, ' ')); return; }
        if (n.nodeType !== 1) return;
        var t = n.tagName;
        if (/^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|TEMPLATE|NOSCRIPT|SVG|MATH)$/.test(t)) return;
        if (t === 'BR') { out += '<br>'; return; }
        var interieur = inline(n);
        var style = (n.getAttribute('style') || '').toLowerCase();
        var gras = t === 'B' || t === 'STRONG' || /font-weight:\s*(bold|[6-9]00)/.test(style);
        var ital = t === 'I' || t === 'EM' || /font-style:\s*italic/.test(style);
        if (t === 'A') {
          var href = (n.getAttribute('href') || '').trim();
          if (/^https?:\/\//i.test(href)) interieur = '<a href="' + esc(href) + '" target="_blank" rel="noopener">' + interieur + '</a>';
          else if (/^[\p{L}\p{N}-]+$/u.test(href)) interieur = '<a href="' + esc(href) + '">' + interieur + '</a>';
        }
        if (ital) interieur = '<em>' + interieur + '</em>';
        if (gras) interieur = '<strong>' + interieur + '</strong>';
        out += interieur;
      });
      return out;
    }
    function pousser(tag, html) {
      html = html.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '').replace(/(<br>)+$/, '');
      if (!html.replace(/<[^>]+>/g, '').trim()) return;
      if (tag === 'li') {
        if (!permis.ul) { blocs.push({ tag: 'p', html: html }); return; }
        if (!courant) { courant = { tag: 'ul', items: [] }; blocs.push(courant); }
        courant.items.push(html);
        return;
      }
      courant = null;
      if ((tag === 'h2' || tag === 'h3') && !permis[tag]) tag = 'p';
      blocs.push({ tag: tag, html: html });
    }
    function parcourir(noeud) {
      var tampon = document.createElement('div');
      noeud.childNodes.forEach(function (n) {
        if (n.nodeType === 1 && /^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|TEMPLATE|NOSCRIPT)$/.test(n.tagName)) return;
        if (n.nodeType === 1 && n.tagName === 'FIGURE' && permis.figure && n.getAttribute('data-figure')) {
          if (tampon.childNodes.length) { pousser('p', inline(tampon)); tampon = document.createElement('div'); }
          courant = null;
          blocs.push({ tag: 'figure', brut: n.getAttribute('data-figure') });
          return;
        }
        var bloc = n.nodeType === 1 && (BLOCS[n.tagName] || n.tagName === 'UL' || n.tagName === 'OL');
        if (!bloc) { tampon.appendChild(n.cloneNode(true)); return; }
        if (tampon.childNodes.length) { pousser('p', inline(tampon)); tampon = document.createElement('div'); }
        if (n.tagName === 'UL' || n.tagName === 'OL') {
          n.querySelectorAll('li').forEach(function (li) { pousser('li', inline(li)); });
          courant = null;
        } else if (n.querySelector('p,div,h1,h2,h3,h4,h5,h6,ul,ol,figure')) {
          parcourir(n);
        } else {
          pousser(BLOCS[n.tagName], inline(n));
        }
      });
      if (tampon.childNodes.length) pousser('p', inline(tampon));
    }
    parcourir(racine);
    return blocs;
  }
  function blocsVersHtml(blocs, retrait) {
    var r = retrait === undefined ? '      ' : retrait;
    return blocs.map(function (b) {
      if (b.tag === 'figure') return b.brut;
      if (b.tag === 'ul') return r + '<ul>\n' + b.items.map(function (i) { return r + '  <li>' + i + '</li>'; }).join('\n') + '\n' + r + '</ul>';
      return r + '<' + b.tag + '>' + b.html + '</' + b.tag + '>';
    }).join('\n\n');
  }
  function htmlVersZone(html, zone) {
    /* Les figures des anciens articles sont conservées telles quelles (bloc non modifiable). */
    var doc = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
    var blocs = [];
    var morceaux = html.split(/(\n?\s*<figure>[\s\S]*?<\/figure>)/);
    morceaux.forEach(function (m) {
      if (/^\s*<figure>/.test(m)) { blocs.push({ tag: 'figure', brut: m.replace(/^\n/, '') }); return; }
      var d = new DOMParser().parseFromString('<body>' + m + '</body>', 'text/html');
      blocs = blocs.concat(nettoyerVersBlocs(d.body));
    });
    vider(zone);
    blocs.forEach(function (b) {
      if (b.tag === 'figure') {
        var f = new DOMParser().parseFromString(b.brut, 'text/html').querySelector('figure');
        var fig = h('figure', { contenteditable: 'false', 'data-figure': b.brut });
        var img = f && f.querySelector('img');
        if (img) fig.appendChild(h('img', { src: new URL(img.getAttribute('src'), new URL('../article/', location.href)).href, alt: img.getAttribute('alt') || '' }));
        var cap = f && f.querySelector('figcaption');
        fig.appendChild(h('figcaption', { text: (cap ? cap.textContent + ' — ' : '') + 'image d’origine (non modifiable ici)' }));
        zone.appendChild(fig);
        return;
      }
      var el;
      if (b.tag === 'ul') { el = document.createElement('ul'); b.items.forEach(function (i) { var li = document.createElement('li'); remplirInline(li, i); el.appendChild(li); }); }
      else { el = document.createElement(b.tag); remplirInline(el, b.html); }
      zone.appendChild(el);
    });
    void doc;
  }
  /* Insère du HTML inline déjà nettoyé (strong/em/a/br) sans jamais utiliser innerHTML sur du contenu brut. */
  function remplirInline(el, html) {
    var d = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
    (function copier(src, dst) {
      src.childNodes.forEach(function (n) {
        if (n.nodeType === 3) { dst.appendChild(document.createTextNode(n.nodeValue)); return; }
        if (n.nodeType !== 1) return;
        var t = n.tagName.toLowerCase();
        if (['strong', 'em', 'a', 'br', 'b', 'i'].indexOf(t) < 0) { copier(n, dst); return; }
        var e = document.createElement(t === 'b' ? 'strong' : t === 'i' ? 'em' : t);
        if (t === 'a') { var href = n.getAttribute('href') || ''; if (/^(https?:\/\/|[\p{L}\p{N}-]+$)/u.test(href)) e.setAttribute('href', href); }
        copier(n, e);
        dst.appendChild(e);
      });
    })(d.body, el);
  }

  /* ================================================================ éditeur de texte */

  /* Ajoute, modifie ou retire un lien sur le texte sélectionné. */
  function dialogueLien(zone, surModif) {
    var sel = window.getSelection();
    var plage = sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
    if (!plage || !zone.contains(plage.commonAncestorContainer)) { toast('Place d’abord le curseur dans le texte.', true); return; }
    var n = plage.commonAncestorContainer, lienExistant = null;
    while (n && n !== zone) { if (n.nodeType === 1 && n.tagName === 'A') { lienExistant = n; break; } n = n.parentNode; }
    var vide = plage.collapsed && !lienExistant;
    var champs = [{ cle: 'url', libelle: 'Adresse du lien', valeur: lienExistant ? lienExistant.getAttribute('href') : 'https://', type: 'url', placeholder: 'https://…' }];
    if (vide) champs.push({ cle: 'texte', libelle: 'Texte affiché', placeholder: 'ex. : selon Le Monde' });
    dialogue({
      titre: lienExistant ? 'Modifier le lien' : 'Ajouter un lien',
      texte: vide ? null : (lienExistant ? null : 'Sur le texte : « ' + plage.toString().slice(0, 80) + ' »'),
      champs: champs, ok: lienExistant ? 'Enregistrer' : 'Ajouter le lien', autre: lienExistant ? 'Retirer le lien' : null,
      valider: function (v) {
        if (!/^https?:\/\/[^\s.]+\.[^\s]+$/i.test(v.url)) return 'L’adresse doit commencer par https:// (ex. : https://www.vie-publique.fr/…).';
        if (vide && !v.texte) return 'Indique le texte sur lequel cliquer.';
        return null;
      }
    }).then(function (r) {
      zone.focus();
      sel.removeAllRanges();
      if (lienExistant) { var pl = document.createRange(); pl.selectNodeContents(lienExistant); sel.addRange(pl); }
      else sel.addRange(plage);
      if (r.ok === 'autre') document.execCommand('unlink');
      else if (r.ok === true) {
        if (vide) document.execCommand('insertHTML', false, '<a href="' + esc(r.valeurs.url) + '">' + escTexte(r.valeurs.texte) + '</a>');
        else document.execCommand('createLink', false, r.valeurs.url);
      }
      surModif();
    });
  }

  /* Sources : une petite zone d'édition par source, autant que nécessaire. */
  function listeSources(surModif) {
    var conteneur = h('div', { class: 'r-sources' });
    var items = [];
    var bAjouter = h('button', { type: 'button', class: 'r-btn r-btn--clair', onclick: function () { ajouterSource('', true); surModif(); } }, '+ Ajouter une source');
    conteneur.appendChild(bAjouter);
    function numeroter() {
      items.forEach(function (it, i) { it.num.textContent = 'Source ' + (i + 1); });
    }
    function ajouterSource(html, focus) {
      var ed = editeur({ sources: true, libelle: 'Source', placeholder: 'NOM, année. Titre [en ligne]. Disponible sur : https://… [consulté le …].', surModif: surModif });
      ed.charger(html);
      var it = { ed: ed, num: h('span', { class: 'r-source__num' }) };
      var suppr = h('button', { type: 'button', class: 'r-source__suppr', title: 'Supprimer cette source', 'aria-label': 'Supprimer cette source', onclick: function () {
        conteneur.removeChild(it.el);
        items.splice(items.indexOf(it), 1);
        if (!items.length) ajouterSource('', false);
        numeroter();
        surModif();
      } }, '✕');
      it.el = h('div', { class: 'r-source' }, h('div', { class: 'r-source__tete' }, it.num, suppr), ed.element);
      items.push(it);
      conteneur.insertBefore(it.el, bAjouter);
      numeroter();
      if (focus) ed.zone.focus();
    }
    return {
      element: conteneur,
      html: function () {
        return items.map(function (it) { return it.ed.html(); }).filter(Boolean).join('\n');
      },
      charger: function (html) {
        items.forEach(function (it) { conteneur.removeChild(it.el); });
        items = [];
        var d = new DOMParser().parseFromString('<body>' + (html || '') + '</body>', 'text/html');
        var paras = Array.prototype.filter.call(d.body.children, function (p) { return p.textContent.trim(); });
        paras.forEach(function (p) { ajouterSource(p.outerHTML, false); });
        if (!items.length) ajouterSource('', false);
      }
    };
  }

  function editeur(options) {
    var zone = h('div', { class: 'r-zone' + (options.sources ? ' r-zone--sources' : ''), contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': options.libelle, 'data-placeholder': options.placeholder || '' });
    var boutons = [];
    function outil(texte, titre, action, classe, etat) {
      var b = h('button', { type: 'button', class: 'r-outil' + (classe ? ' ' + classe : ''), title: titre, 'aria-pressed': 'false', onmousedown: function (e) { e.preventDefault(); }, onclick: function () { zone.focus(); action(); majEtat(); options.surModif(); } }, texte);
      b._etat = etat;
      boutons.push(b);
      return b;
    }
    function bloc(tag) { document.execCommand('formatBlock', false, '<' + tag + '>'); }
    function majEtat() {
      boutons.forEach(function (b) { if (b._etat) b.setAttribute('aria-pressed', b._etat() ? 'true' : 'false'); });
    }
    function blocCourant() {
      var s = window.getSelection();
      if (!s.rangeCount) return '';
      var n = s.anchorNode;
      while (n && n !== zone) { if (n.nodeType === 1 && /^(P|H2|H3|LI)$/.test(n.tagName)) return n.tagName; n = n.parentNode; }
      return '';
    }
    var barre = h('div', { class: 'r-barre', role: 'toolbar', 'aria-label': 'Mise en forme' });
    if (!options.sources) {
      ajouter(barre, [
        outil('Titre', 'Titre de section', function () { bloc('h2'); }, null, function () { return blocCourant() === 'H2'; }),
        outil('Partie', 'Sous-partie', function () { bloc('h3'); }, null, function () { return blocCourant() === 'H3'; }),
        outil('Corps', 'Texte courant', function () { bloc('p'); }, null, function () { return blocCourant() === 'P'; }),
        h('span', { class: 'r-sep' })
      ]);
    }
    ajouter(barre, [
      outil('G', 'Gras (⌘B)', function () { document.execCommand('bold'); }, 'r-outil--g', function () { return document.queryCommandState('bold'); }),
      outil('I', 'Italique (⌘I)', function () { document.execCommand('italic'); }, 'r-outil--i', function () { return document.queryCommandState('italic'); })
    ]);
    if (!options.sources) {
      ajouter(barre, outil('• Liste', 'Liste à puces', function () { document.execCommand('insertUnorderedList'); }, null, function () { return blocCourant() === 'LI'; }));
    }
    ajouter(barre, [
      h('span', { class: 'r-sep' }),
      outil('Lien', 'Ajouter ou modifier un lien', function () { dialogueLien(zone, options.surModif); })
    ]);
    if (!options.sources) ajouter(barre, [
      h('span', { class: 'r-sep' }),
      outil('↶', 'Annuler (⌘Z)', function () { document.execCommand('undo'); }),
      outil('↷', 'Rétablir (⇧⌘Z)', function () { document.execCommand('redo'); })
    ]);

    zone.addEventListener('paste', function (e) {
      e.preventDefault();
      var html = e.clipboardData.getData('text/html');
      var texte = e.clipboardData.getData('text/plain');
      var d = html ? new DOMParser().parseFromString(html, 'text/html').body : (function () {
        var b = document.createElement('div');
        texte.split(/\n{2,}/).forEach(function (para) { var p = document.createElement('p'); p.textContent = para.replace(/\n/g, ' '); b.appendChild(p); });
        return b;
      })();
      var blocs = nettoyerVersBlocs(d, options.sources ? { ul: false } : { h2: true, h3: true, ul: true });
      var propre = blocsVersHtml(blocs, '');
      if (blocs.length <= 1 && blocs[0] && blocs[0].tag === 'p') document.execCommand('insertHTML', false, blocs[0].html);
      else document.execCommand('insertHTML', false, propre.replace(/\n\n/g, ''));
      options.surModif();
    });
    zone.addEventListener('drop', function (e) { e.preventDefault(); });
    zone.addEventListener('input', options.surModif);
    zone.addEventListener('keyup', majEtat);
    zone.addEventListener('mouseup', majEtat);
    zone.addEventListener('focus', function () { document.execCommand('defaultParagraphSeparator', false, 'p'); });

    return {
      element: h('div', { class: 'r-editeur' }, barre, zone),
      zone: zone,
      html: function () {
        var html = blocsVersHtml(nettoyerVersBlocs(zone, options.sources ? { ul: false } : null), options.sources ? '        ' : '      ');
        return options.sources ? html.split('\n\n').join('\n') : html;
      },
      charger: function (html) { htmlVersZone(html || '', zone); }
    };
  }

  /* ================================================================ image */

  function traiterImage(fichier, cadrage) {
    return new Promise(function (ok, ko) {
      if (!/^image\/(jpeg|png|webp|avif|gif)$/.test(fichier.type)) return ko(new Error('Format d’image non accepté (JPEG, PNG, WebP ou AVIF).'));
      if (fichier.size > 10 * 1024 * 1024) return ko(new Error('Image trop lourde : 10 Mo maximum. Réduis-la ou choisis-en une autre.'));
      var url = URL.createObjectURL(fichier);
      var img = new Image();
      img.onload = function () {
        var ratio = 4 / 3, w = img.naturalWidth, hh = img.naturalHeight;
        var sw = w, sh = Math.round(w / ratio);
        if (sh > hh) { sh = hh; sw = Math.round(hh * ratio); }
        var sx = Math.round((w - sw) / 2);
        var sy = cadrage === 'haut' ? 0 : cadrage === 'bas' ? hh - sh : Math.round((hh - sh) / 2);
        var lw = Math.min(1600, sw), lh = Math.round(lw / ratio);
        var c = document.createElement('canvas');
        c.width = lw; c.height = lh;
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#fff8ee'; ctx.fillRect(0, 0, lw, lh);
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, lw, lh);
        URL.revokeObjectURL(url);
        c.toBlob(function (blob) {
          if (!blob) return ko(new Error('Impossible de traiter cette image.'));
          var lecteur = new FileReader();
          lecteur.onload = function () {
            ok({ base64: lecteur.result.split(',')[1], url: URL.createObjectURL(blob), largeur: lw, hauteur: lh, petite: sw < 1200 });
          };
          lecteur.readAsDataURL(blob);
        }, 'image/jpeg', 0.84);
      };
      img.onerror = function () { URL.revokeObjectURL(url); ko(new Error('Image illisible.')); };
      img.src = url;
    });
  }

  /* ================================================================ rendu (aperçu identique au site) */

  function rendreArticle(a, gabarit, imageLocale) {
    var corps = a.corps || '';
    if (a.figure_auto && a.image) {
      var fig = '      <figure>\n        <img src="../' + a.image + '" alt="' + esc(a.image_alt) + '">' +
        (a.image_legende ? '\n        <figcaption>' + esc(a.image_legende) + '</figcaption>' : '') + '\n      </figure>';
      /* même règle que le générateur : après le premier paragraphe de texte */
      var blocs = corps.split('\n\n');
      var k = blocs.findIndex(function (x) { return /^\s*<p>/.test(x); });
      blocs.splice(k < 0 ? blocs.length : k + 1, 0, fig);
      corps = blocs.join('\n\n');
    }
    if (a.sources) corps += '\n      <div class="article__sources">\n' + a.sources + '\n      </div>';
    var cats = [];
    if (a.rubrique) cats.push([a.rubrique, RUBRIQUES[a.rubrique]]);
    a.auteurs.forEach(function (s) { cats.push([s, (cache.equipe[s] || { nom: s }).nom]); });
    if (a.a_la_une) cats.push(['à-la-une', 'À la une']);
    var l = [
      '    <p class="article__meta">',
      '      <span>' + esc(a.auteurs_affiches || nomsAuteurs(a.auteurs)) + '</span>',
      '      <span>' + esc(a.date_affichee || dateFr(a.publication || maintenant())) + '</span>',
      '      <span>' + esc(a.temps_lecture || tempsLecture(corps)) + '</span>',
      '    </p>', '',
      '    <h1 class="article__title">' + a.titre + '</h1>', '',
      '    <div class="article__body">', corps, '    </div>', '',
      '    <ul class="article__tags">'
    ].concat((a.tags || []).map(function (t) { return '      <li><a class="article__tag" href="../tous-les-articles">' + esc(t) + '</a></li>'; }))
      .concat(['    </ul>', '', '    <p class="article__categories">'])
      .concat((a.categories || cats).map(function (c) { return '      <a href="../' + c[0] + '">' + esc(c[1]) + '</a>'; }))
      .concat(['    </p>']);
    var page = gabarit.replace('@@TITRE_PAGE@@', esc(a.titre_page || a.titre + ' | Agora'))
      .replace('@@ARTICLE@@', l.join('\n')).replace('@@LIES@@', '');
    /* adresses absolues (l'aperçu est isolé dans un cadre sans adresse propre) */
    var base = new URL('../article/', location.href).href;
    page = page.replace(/(href|src)="\.\.\/([^"]*)"/g, function (m, attr, p) {
      if (imageLocale && attr === 'src' && p === a.image) return 'src="' + imageLocale + '"';
      return attr + '="' + new URL('../' + p, base).href + '"';
    });
    return page.replace(/<script[\s\S]*?<\/script>/g, '');
  }

  /* ================================================================ connexion */

  function vueConnexion(message) {
    document.getElementById('nav').hidden = true;
    var id = h('input', { type: 'text', inputmode: 'email', name: 'username', autocomplete: 'username', required: true, autocapitalize: 'none', spellcheck: 'false' });
    var mdp = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
    var err = h('p', { class: 'r-erreur', role: 'alert' });
    var voir = h('label', { class: 'r-case r-case--petite' }, h('input', { type: 'checkbox', onchange: function (e) { mdp.type = e.target.checked ? 'text' : 'password'; } }), 'Afficher le mot de passe');
    var bouton = h('button', { type: 'submit', class: 'r-btn' }, 'Se connecter');
    var form = h('form', { onsubmit: function (e) {
      e.preventDefault();
      err.textContent = '';
      occupe(bouton, connexion(id.value, normaliserMotDePasse(mdp.value)).then(function () {
        mdp.value = '';
        route();
      }).catch(function (e) { err.textContent = e.message; }));
    } }, champ('Adresse e-mail', id), champ('Mot de passe', mdp), voir, err, bouton);
    afficher(h('div', { class: 'r-connexion' }, h('div', { class: 'r-carte' },
      h('h1', { text: 'Espace rédaction' }),
      h('p', { text: message || 'Connecte-toi avec ton adresse e-mail et le mot de passe fourni par l’équipe Agora.' }),
      form)));
    id.focus();
  }

  /* Les mots de passe générés ont la forme xxxxx-xxxxx-xxxxx-xxxxx : on ignore les espaces,
     majuscules ou mots collés par erreur autour (ex. « Copier »). */
  function normaliserMotDePasse(v) {
    var m = String(v).toLowerCase().replace(/\s+/g, '').match(/[a-z0-9]{5}-[a-z0-9]{5}-[a-z0-9]{5}-[a-z0-9]{5}/);
    return m ? m[0] : v;
  }

  function connexion(email, mdp) {
    var identifiant;
    return idCompte(email).then(function (h) { identifiant = h; return lirePublic(CHEMIN_COMPTES); }).then(JSON.parse, function (e) {
      if (e.status === 404) { location.hash = '#/installation'; throw new Error('L’espace rédaction n’est pas encore installé.'); }
      throw e;
    }).then(function (comptes) {
      var c = comptes.comptes[identifiant];
      var ancien = null;
      if (!c && String(email).indexOf('@') < 0) {
        /* comptes créés avant le passage à l'adresse e-mail (ex. « ethan ») */
        ancien = normaliserEmail(email);
        c = comptes.comptes[ancien];
        identifiant = ancien;
      }
      if (!c) throw new Error(String(email).indexOf('@') < 0
        ? 'Identifiant inconnu. Connecte-toi avec ton adresse e-mail.'
        : 'Aucun accès n’est enregistré pour cette adresse e-mail. Vérifie qu’elle est bien écrite, ou demande à un administrateur avec quelle adresse ton accès a été créé.');
      return ouvrirCoffre(mdp, c).catch(function () { throw new Error('Mot de passe incorrect pour cette adresse e-mail.'); }).then(function (coffre) {
        return lirePublic(CHEMIN_CLES).then(JSON.parse).then(function (cles) {
          /* le coffre contient les clés d'équipe : { redacteur: …, chef: … } */
          var roles = Object.keys(coffre);
          return Promise.all(roles.map(function (r) {
            return cleBrute(deb64(coffre[r])).then(function (k) { return dechiffrer(k, cles[r]); });
          })).then(function (jetons) {
            var s = { compte: identifiant, provisoire: !!c.provisoire, ancienIdentifiant: !!ancien, nom: c.nom, role: c.role, auteur: c.auteur || null, jetons: {}, clesEquipe: coffre };
            roles.forEach(function (r, i) { s.jetons[r] = jetons[i]; });
            return s;
          });
        });
      });
    }).then(function (s) {
      session = s;
      session.email = String(email).indexOf('@') > 0 ? normaliserEmail(email) : null;
      dernierGeste = Date.now();
      return chargerEquipe(true);
    });
  }

  function deconnexion(message) {
    session = null;
    cache = { equipe: null, articles: null, gabarit: null };
    blobs = {};
    location.hash = '#/';
    vueConnexion(message);
  }
  document.getElementById('deconnexion').addEventListener('click', function () { deconnexion('Tu es déconnecté·e.'); });

  var dernierGeste = Date.now();
  ['click', 'keydown'].forEach(function (ev) { document.addEventListener(ev, function () { dernierGeste = Date.now(); }, true); });
  setInterval(function () {
    if (session && Date.now() - dernierGeste > INACTIVITE) deconnexion('Déconnexion automatique après 2 h d’inactivité.');
  }, 60000);

  function estChef() { return session && (session.role === 'chef' || session.role === 'admin'); }
  function estAdmin() { return session && session.role === 'admin'; }

  /* ================================================================ tableau de bord */

  function ligne(img, titre, meta, statut, actions, note) {
    return h('div', { class: 'r-ligne' },
      img ? h('img', { class: 'r-ligne__img', src: img, alt: '' }) : h('div', { class: 'r-ligne__img' }),
      h('div', null,
        h('div', { class: 'r-ligne__titre', text: titre }),
        h('div', { class: 'r-ligne__meta' }, statut ? h('span', { class: 'r-statut r-statut--' + statut.cle, text: statut.texte }) : null, statut ? ' ' : null, meta),
        note ? h('div', { class: 'r-ligne__note' }, h('strong', { text: 'Remarque du rédacteur en chef : ' }), note) : null),
      h('div', { class: 'r-actions' }, actions));
  }
  function texteBrut(html) { var d = new DOMParser().parseFromString('<body>' + (html || '') + '</body>', 'text/html'); return d.body.textContent; }
  function urlImage(chemin) { return chemin ? new URL('../' + chemin, location.href).href : null; }

  function vueTableau() {
    afficher(h('p', { class: 'r-chargement', text: 'Chargement de tes articles…' }));
    Promise.all([chargerArticles(true), chargerPropositions()]).then(function (r) {
      var articles = r[0], props = r[1].filter(function (p) { return p.type === 'article'; });
      var moi = session.auteur;
      var miens = function (a) { return estChef() || (moi && a.auteurs.indexOf(moi) >= 0) || a.soumis_par === session.compte; };
      var enCours = props.filter(function (p) { return miens(p.article); });
      var publies = articles.filter(miens);

      afficher(
        session.ancienIdentifiant ? bandeauEmail() : null,
        h('div', { class: 'r-actions u-entre' },
          h('div', null, h('h1', { class: 'r-titre-page', text: 'Bonjour ' + session.nom.split(' ')[0] + ' !' }),
            h('p', { class: 'r-sous-titre', text: estChef() ? 'Tu vois tous les articles d’Agora.' : 'Voici tes articles.' })),
          h('a', { class: 'r-btn', href: '#/nouveau' }, '+ Nouvel article')),
        h('h2', { class: 'r-section-titre', text: 'En cours' }),
        enCours.length ? h('div', { class: 'r-liste' }, enCours.map(function (p) {
          var st = statutProposition(p);
          return ligne(urlImage(p.article.image), texteBrut(p.article.titre),
            nomsAuteurs(p.article.auteurs) + ' · ' + (RUBRIQUES[p.article.rubrique] || ''),
            st, [h('a', { class: 'r-btn r-btn--clair', href: '#/editer/' + encodeURIComponent(p.branche) }, 'Modifier'),
              estChef() && p.pr ? h('a', { class: 'r-btn', href: '#/relire/' + p.pr.number }, 'Relire') : null,
              boutonSupprimer(p)], st.note);
        })) : h('p', { class: 'r-vide', text: 'Aucun article en cours.' }),
        h('h2', { class: 'r-section-titre', text: 'Publiés' }),
        publies.length ? h('div', { class: 'r-liste' }, publies.map(function (a) {
          var dep = a.publie === false;
          return ligne(urlImage(a.image), texteBrut(a.titre),
            (a.auteurs_affiches || nomsAuteurs(a.auteurs)) + ' · ' + (a.date_affichee || dateFr(a.publication)),
            dep ? { cle: 'depublie', texte: 'Dépublié' } : { cle: 'publie', texte: 'En ligne' },
            [dep ? null : h('a', { class: 'r-btn r-btn--clair', href: new URL('../article/' + a.slug, location.href).href, target: '_blank', rel: 'noopener' }, 'Voir'),
              h('a', { class: 'r-btn r-btn--clair', href: '#/editer/article:' + encodeURIComponent(a.slug) }, 'Modifier'),
              estChef() ? boutonVisibilite(a) : null,
              estChef() && dep ? boutonSupprimerDefinitif(a) : null]);
        })) : h('p', { class: 'r-vide', text: 'Pas encore d’article publié.' })
      );
    }).catch(erreurVue);
  }

  /* Règles pour un mot de passe choisi : le fichier des coffres est public, un mot de passe
     faible pourrait être deviné hors ligne. Plus exigeant pour les comptes qui valident. */
  function defautMotDePasse(m) {
    var min = estChef() ? 14 : 12;
    if (m !== m.trim()) return 'Pas d’espace au début ou à la fin.';
    if (m.length < min) return 'Au moins ' + min + ' caractères.';
    var types = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter(function (r) { return r.test(m); }).length;
    if (m.length < 20 && types < 3) return 'Mélange au moins trois types : minuscules, majuscules, chiffres, symboles (ou fais 20 caractères minimum, par exemple une phrase).';
    if (/(agora|azerty|qwerty|123456|motdepasse|password|abcdef)/i.test(m)) return 'Trop prévisible : évite « agora », « azerty », « 123456 »…';
    if (/(.)\1{3,}/.test(m)) return 'Évite les caractères répétés.';
    var prenom = (session.nom || '').split(' ')[0].toLowerCase();
    if (prenom.length > 2 && m.toLowerCase().indexOf(prenom) >= 0) return 'N’utilise pas ton prénom.';
    return null;
  }

  function demandeMotDePasseEnCours() {
    return gh(session.jetons.redacteur, 'GET', '/repos/' + DEPOT + '/git/matching-refs/heads/redaction/mdp-' + session.compte).then(function (r) { return r.length > 0; }).catch(function () { return false; });
  }

  function vueMotDePasse(premiere) {
    afficher(h('p', { class: 'r-chargement', text: 'Chargement…' }));
    demandeMotDePasseEnCours().then(function (enCours) {
      var nouveau = h('input', { type: 'password', name: 'new-password', autocomplete: 'new-password' });
      var confirmation = h('input', { type: 'password', autocomplete: 'new-password' });
      var courriel = h('input', { type: 'text', name: 'username', autocomplete: 'username', hidden: true });
      var err = h('p', { class: 'r-erreur', role: 'alert' });
      var etat = h('p', { class: 'r-aide', 'aria-live': 'polite' });
      var b = h('button', { type: 'submit', class: 'r-btn' }, 'Enregistrer mon mot de passe');
      var plusTard = premiere ? h('a', { class: 'r-btn r-btn--clair', href: '#/', onclick: function () { session.reporte = true; } }, 'Plus tard') : h('a', { class: 'r-btn r-btn--clair', href: '#/' }, 'Annuler');
      var form = h('form', { onsubmit: function (e) {
        e.preventDefault();
        err.textContent = '';
        var m = nouveau.value;
        var defaut = defautMotDePasse(m);
        if (defaut) { err.textContent = defaut; return; }
        if (m !== confirmation.value) { err.textContent = 'Les deux mots de passe ne sont pas identiques.'; return; }
        var branche = 'redaction/mdp-' + session.compte + '-' + Date.now().toString(36);
        occupe(b, Promise.all([fabriquerCoffre(m, session.clesEquipe), lireJSON(session.jetons.redacteur, CHEMIN_COMPTES)]).then(function (r) {
          var cc = r[1];
          if (!cc.comptes[session.compte]) throw new Error('Ton compte est introuvable.');
          Object.assign(cc.comptes[session.compte], r[0]);
          delete cc.comptes[session.compte].provisoire;
          etat.textContent = 'Enregistrement…';
          return commit(session.jetons.redacteur, branche, [{ chemin: CHEMIN_COMPTES, contenu: JSON.stringify(cc, null, 1) + '\n' }], 'Nouveau mot de passe pour ' + session.nom);
        }).then(function () {
          return gh(session.jetons.redacteur, 'POST', '/repos/' + DEPOT + '/pulls', { title: 'Équipe : nouveau mot de passe pour ' + session.nom, head: branche, base: 'main', body: session.nom + ' a choisi un nouveau mot de passe depuis l’espace rédaction.' });
        }).then(function (pr) {
          /* un rédacteur en chef valide lui-même ; sinon la demande attend un rédacteur en chef */
          if (estChef()) return publier({ type: 'equipe', pr: pr, branche: branche }, function (x) { etat.textContent = x; }).then(function () { return true; });
          return false;
        }).then(function (actif) {
          session.provisoire = false;
          nouveau.value = ''; confirmation.value = '';
          vider(app).appendChild(h('div', { class: 'r-carte' },
            h('h2', { class: 'r-section-titre u-mt0', text: actif ? 'Mot de passe changé ✔' : 'Demande envoyée ✔' }),
            h('p', { text: actif ? 'Ton nouveau mot de passe est actif d’ici une minute. Pense à le mettre à jour dans ton gestionnaire de mots de passe.'
              : 'Par sécurité, un rédacteur en chef doit valider le changement. Dès qu’il l’aura fait, ton nouveau mot de passe remplacera l’ancien. D’ici là, continue d’utiliser ton mot de passe actuel. Pense à enregistrer le nouveau dans ton gestionnaire de mots de passe.' }),
            h('a', { class: 'r-btn u-mt18', href: '#/' }, 'Continuer')));
        }).catch(function (e) { etat.textContent = ''; err.textContent = e.message; }));
      } }, courriel,
        h('div', { class: 'r-grille' }, champ('Nouveau mot de passe', nouveau, (estChef() ? '14' : '12') + ' caractères minimum, avec minuscules, majuscules, chiffres ou symboles. Une phrase de 20 caractères ou plus fonctionne aussi.'), champ('Confirme-le', confirmation)),
        err, h('div', { class: 'r-actions u-mt18' }, b, plusTard, etat));
      var carteMdp = h('div', { class: 'r-carte' },
        premiere ? h('h1', { class: 'r-titre-page', text: 'Choisis ton mot de passe' }) : h('h2', { class: 'r-section-titre u-mt0', text: 'Changer mon mot de passe' }),
        h('p', { class: 'r-sous-titre', text: premiere ? 'Tu t’es connecté·e avec un mot de passe provisoire. Choisis maintenant le tien.' : 'Ton nouveau mot de passe remplacera l’actuel.' + (estChef() ? '' : ' Un rédacteur en chef devra valider le changement.') }),
        enCours ? h('div', { class: 'r-alerte u-mb16' }, 'Un changement est déjà en attente de validation. Tu peux en demander un autre : c’est le dernier validé qui comptera.') : null,
        form);
      if (premiere) { afficher(carteMdp); nouveau.focus(); return; }
      var membre = session.auteur && cache.equipe && cache.equipe[session.auteur];
      afficher(
        h('h1', { class: 'r-titre-page', text: 'Mon compte' }),
        h('p', { class: 'r-sous-titre', text: 'Tes informations de connexion.' }),
        h('div', { class: 'r-carte' },
          h('dl', { class: 'r-infos' },
            h('dt', { text: 'Nom' }), h('dd', { text: session.nom }),
            h('dt', { text: 'Rôle' }), h('dd', { text: ROLES[session.role] }),
            h('dt', { text: 'Adresse de connexion' }), h('dd', { text: session.email || 'Ancien identifiant : pense à enregistrer ton adresse e-mail ci-dessous.' }),
            h('dt', { text: 'Page rédacteur' }), h('dd', null, membre ? h('a', { href: new URL('../' + session.auteur, location.href).href, target: '_blank', rel: 'noopener' }, membre.nom + ' sur agora-media.fr') : 'Aucune (tu ne signes pas d’articles)'))),
        carteMdp,
        carteEmail());
      return;
    }).catch(erreurVue);
  }

  /* Déplace l'accès vers une nouvelle adresse e-mail. Rédac chef : immédiat ; rédacteur : à valider. */
  function changerEmail(email, surEtape) {
    var nouvelId, branche = 'redaction/mdp-' + session.compte + '-' + Date.now().toString(36);
    return idCompte(email).then(function (x) {
      nouvelId = x;
      if (nouvelId === session.compte) throw new Error('C’est déjà ton adresse de connexion.');
      return lireJSON(session.jetons.redacteur, CHEMIN_COMPTES);
    }).then(function (cc) {
      if (cc.comptes[nouvelId]) throw new Error('Un accès existe déjà pour cette adresse e-mail.');
      if (!cc.comptes[session.compte]) throw new Error('Ton compte est introuvable.');
      cc.comptes[nouvelId] = cc.comptes[session.compte];
      delete cc.comptes[session.compte];
      var message = 'adresse de connexion de ' + session.nom + ' modifiée';
      if (estChef()) return enregistrerEquipe([{ chemin: CHEMIN_COMPTES, contenu: JSON.stringify(cc, null, 1) + '\n' }], message, surEtape).then(function () { return true; });
      return commit(session.jetons.redacteur, branche, [{ chemin: CHEMIN_COMPTES, contenu: JSON.stringify(cc, null, 1) + '\n' }], 'Équipe : ' + message).then(function () {
        return gh(session.jetons.redacteur, 'POST', '/repos/' + DEPOT + '/pulls', { title: 'Équipe : ' + message, head: branche, base: 'main', body: session.nom + ' a demandé à changer son adresse de connexion.' });
      }).then(function () { return false; });
    }).then(function (actif) {
      if (actif) { session.compte = nouvelId; session.ancienIdentifiant = false; session.email = email; }
      return actif;
    });
  }

  function carteEmail() {
    var champEmail = h('input', { type: 'email', autocomplete: 'email', autocapitalize: 'none', spellcheck: 'false' });
    var b = h('button', { type: 'button', class: 'r-btn' }, 'Changer mon adresse');
    var carte = h('div', { class: 'r-carte' },
      h('h2', { class: 'r-section-titre u-mt0', text: 'Changer mon adresse e-mail' }),
      h('p', { class: 'r-aide u-mb12', text: 'L’adresse avec laquelle tu te connectes. Ton mot de passe ne change pas. L’adresse n’est jamais publiée.' + (estChef() ? '' : ' Un rédacteur en chef devra valider le changement.') }),
      h('div', { class: 'r-grille u-fin' }, champ('Nouvelle adresse e-mail', champEmail), h('div', null, b)));
    b.addEventListener('click', function () {
      var email = normaliserEmail(champEmail.value);
      if (!EMAIL.test(email)) { toast('Adresse e-mail invalide.', true); return; }
      occupe(b, changerEmail(email, function (m) { b.textContent = m; }).then(function (actif) {
        champEmail.value = '';
        toast(actif ? 'C’est enregistré ✔ Connecte-toi désormais avec ' + email + '.' : 'Demande envoyée ✔ Elle sera active après validation par un rédacteur en chef.');
        if (actif) route();
      }).catch(function (e) { toast(e.message, true); }));
    });
    return carte;
  }

  /* Compte créé avec un ancien identifiant : on le rattache à l'adresse e-mail. */
  function bandeauEmail() {
    var champEmail = h('input', { type: 'email', autocomplete: 'email', autocapitalize: 'none', spellcheck: 'false' });
    var b = h('button', { type: 'button', class: 'r-btn' }, 'Enregistrer mon adresse');
    var boite = h('div', { class: 'r-carte r-alerte-carte' },
      h('h2', { class: 'r-section-titre u-mt0', text: 'Ton identifiant devient ton adresse e-mail' }),
      h('p', { class: 'r-aide u-mb12', text: 'Indique l’adresse e-mail avec laquelle tu te connecteras désormais. Ton mot de passe ne change pas. L’adresse n’est jamais publiée.' }),
      h('div', { class: 'r-grille u-fin' }, champ('Adresse e-mail', champEmail), h('div', null, b)));
    b.addEventListener('click', function () {
      var email = normaliserEmail(champEmail.value);
      if (!EMAIL.test(email)) { toast('Adresse e-mail invalide.', true); return; }
      if (!estChef()) { toast('Demande à un administrateur de recréer ton accès avec ton adresse e-mail.', true); return; }
      var nouvelId;
      occupe(b, idCompte(email).then(function (x) {
        nouvelId = x;
        return lireJSON(session.jetons.redacteur, CHEMIN_COMPTES);
      }).then(function (cc) {
        if (cc.comptes[nouvelId]) throw new Error('Un accès existe déjà pour cette adresse e-mail.');
        if (!cc.comptes[session.compte]) throw new Error('Ton compte est introuvable.');
        cc.comptes[nouvelId] = cc.comptes[session.compte];
        delete cc.comptes[session.compte];
        return enregistrerEquipe([{ chemin: CHEMIN_COMPTES, contenu: JSON.stringify(cc, null, 1) + '\n' }], 'identifiant de ' + session.nom + ' remplacé par son adresse e-mail', function (m) { b.textContent = m; });
      }).then(function () {
        session.compte = nouvelId;
        session.ancienIdentifiant = false;
        boite.remove();
        toast('C’est enregistré ✔ Connecte-toi désormais avec ' + email + '.');
      }).catch(function (e) { toast(e.message, true); }));
    });
    return boite;
  }

  /* Supprimer un article en cours (brouillon, en relecture, à corriger) : rien n'était en ligne. */
  function boutonSupprimer(p) {
    var bouton = h('button', { type: 'button', class: 'r-btn r-btn--rouge' }, 'Supprimer');
    bouton.addEventListener('click', function () {
      var titre = texteBrut(p.article.titre) || 'Sans titre';
      var dejaEnLigne = (cache.articles || []).some(function (x) { return x.slug === p.article.slug; });
      confirmer(dejaEnLigne ? 'Abandonner ces modifications ?' : 'Supprimer ce brouillon ?',
        dejaEnLigne ? 'Les modifications en cours de « ' + titre + ' » seront supprimées. L’article déjà en ligne ne change pas.'
          : '« ' + titre + ' » sera supprimé définitivement. Il n’a jamais été publié.',
        'Supprimer', true).then(function (oui) {
        if (!oui) return;
        var j = session.jetons.redacteur;
        occupe(bouton, (p.pr ? gh(j, 'PATCH', '/repos/' + DEPOT + '/pulls/' + p.pr.number, { state: 'closed' }) : Promise.resolve()).then(function () {
          return gh(j, 'DELETE', '/repos/' + DEPOT + '/git/refs/heads/' + chemin(p.branche));
        }).then(function () {
          try { localStorage.removeItem(BROUILLON_LOCAL + session.compte + ':' + p.branche); } catch (e) { /* ignore */ }
          toast(dejaEnLigne ? 'Modifications abandonnées ✔' : 'Brouillon supprimé ✔');
          route();
        }).catch(function (e) { toast(e.message, true); }));
      });
    });
    return bouton;
  }

  /* Supprimer définitivement un article dépublié : texte, image et image de partage. */
  function boutonSupprimerDefinitif(a) {
    var bouton = h('button', { type: 'button', class: 'r-btn r-btn--danger' }, 'Supprimer');
    bouton.addEventListener('click', function () {
      var titre = texteBrut(a.titre);
      confirmer('Supprimer définitivement cet article ?', '« ' + titre + ' » et son image seront effacés du site. Cette action ne peut pas être annulée depuis l’espace rédaction (l’historique GitHub en garde une trace).', 'Supprimer définitivement', true).then(function (oui) {
        if (!oui) return;
        var autres = (cache.articles || []).filter(function (x) { return x.slug !== a.slug; });
        var fichiers = [{ chemin: '_contenu/articles/' + a.slug + '.json', supprimer: true }];
        var imageUtiliseeAilleurs = autres.some(function (x) { return x.image === a.image; });
        if (a.image && !imageUtiliseeAilleurs && cache.chemins && cache.chemins[a.image]) fichiers.push({ chemin: a.image, supprimer: true });
        var partage = a.image ? 'assets/img/partage/' + a.image.split('/').pop().replace(/\.[^.]+$/, '') + '.jpg' : null;
        if (partage && !imageUtiliseeAilleurs && cache.chemins && cache.chemins[partage]) fichiers.push({ chemin: partage, supprimer: true });
        var page = 'article/' + a.slug + '.html';
        if (cache.chemins && cache.chemins[page]) fichiers.push({ chemin: page, supprimer: true });
        var branche = 'redaction/supprimer-' + ascii(a.slug).slice(0, 60) + '-' + Date.now().toString(36);
        var message = 'Suppression : ' + titre;
        occupe(bouton, commit(session.jetons.redacteur, branche, fichiers, message + '\n\nDemandé par ' + session.nom + '.').then(function () {
          return gh(session.jetons.redacteur, 'POST', '/repos/' + DEPOT + '/pulls', { title: message, head: branche, base: 'main', body: 'Suppression définitive demandée par **' + session.nom + '** via l’espace rédaction.' });
        }).then(function (pr) {
          return publier({ type: 'visibilite', pr: pr, branche: branche }, function (m) { bouton.textContent = m; });
        }).then(function () {
          toast('Article supprimé définitivement ✔');
          cache.articles = null;
          route();
        }).catch(function (e) { toast(e.message, true); }));
      });
    });
    return bouton;
  }

  /* Dépublier / republier (rédac chef) : passe par une proposition validée aussitôt. */
  function boutonVisibilite(a) {
    var dep = a.publie === false;
    var bouton = h('button', { type: 'button', class: dep ? 'r-btn r-btn--clair' : 'r-btn r-btn--rouge' }, dep ? 'Republier' : 'Dépublier');
    bouton.addEventListener('click', function () {
      var titre = texteBrut(a.titre);
      confirmer(dep ? 'Remettre cet article en ligne ?' : 'Retirer cet article du site ?',
        dep ? '« ' + titre + ' » réapparaîtra sur le site d’ici 1 à 2 minutes.' : '« ' + titre + ' » disparaîtra des grilles et sa page ne sera plus accessible. Tu pourras le republier plus tard.',
        dep ? 'Republier' : 'Dépublier', !dep).then(function (oui) { if (oui) lancer(); });
    });
    function lancer() {
      var titre = texteBrut(a.titre);
      var d = JSON.parse(JSON.stringify(a));
      var slug = d.slug; delete d.slug;
      d.publie = dep;
      var branche = 'redaction/' + (dep ? 'republier-' : 'depublier-') + ascii(slug).slice(0, 60) + '-' + Date.now().toString(36);
      var message = (dep ? 'Republication : ' : 'Dépublication : ') + titre;
      occupe(bouton, commit(session.jetons.redacteur, branche, [{ chemin: '_contenu/articles/' + slug + '.json', contenu: JSON.stringify(d, null, 1) + '\n' }], message + '\n\nDemandé par ' + session.nom + '.').then(function () {
        return gh(session.jetons.redacteur, 'POST', '/repos/' + DEPOT + '/pulls', { title: message, head: branche, base: 'main', body: 'Demandé par **' + session.nom + '** via l’espace rédaction.' });
      }).then(function (pr) {
        return publier({ type: 'visibilite', pr: pr, branche: branche }, function (m) { bouton.textContent = m; });
      }).then(function () {
        toast(dep ? 'Article remis en ligne ✔ (1 à 2 minutes)' : 'Article retiré du site ✔ (1 à 2 minutes)');
        cache.articles = null;
        route();
      }).catch(function (e) { toast(e.message, true); }));
    }
    return bouton;
  }

  function erreurVue(e) {
    afficher(h('div', { class: 'r-carte' }, h('p', { class: 'r-erreur', text: e.message }), h('p', { class: 'r-aide u-mt10' }, h('a', { href: '#/' }, 'Revenir à l’accueil'))));
  }

  /* ================================================================ formulaire d'article */

  var BROUILLON_LOCAL = 'agora-redaction-brouillon:';

  function vueEditer(cle) {
    afficher(h('p', { class: 'r-chargement', text: 'Ouverture de l’éditeur…' }));
    Promise.all([chargerArticles(), chargerEquipe()]).then(function (r) {
      var articles = r[0];
      if (!cle) return { article: null, branche: null, articles: articles };
      if (cle.indexOf('article:') === 0) {
        var slug = decodeURIComponent(cle.slice(8));
        var a = articles.filter(function (x) { return x.slug === slug; })[0];
        if (!a) throw new Error('Article introuvable.');
        return { article: JSON.parse(JSON.stringify(a)), branche: null, articles: articles, existant: true };
      }
      var branche = decodeURIComponent(cle);
      return chargerPropositions().then(function (props) {
        var p = props.filter(function (x) { return x.branche === branche; })[0];
        if (!p) throw new Error('Proposition introuvable (déjà publiée ?).');
        var surMain = articles.some(function (x) { return x.slug === p.article.slug; });
        return { article: p.article, branche: branche, articles: articles, existant: surMain, pr: p.pr };
      });
    }).then(formulaire).catch(erreurVue);
  }

  function formulaire(ctx) {
    var a = ctx.article || { titre: '', chapo: '', rubrique: '', auteurs: session.auteur ? [session.auteur] : [], tags: [], a_la_une: false, corps: '', sources: '', image: '', image_alt: '', image_legende: '© ', figure_auto: true };
    var origine = JSON.stringify(a);
    var imageNouvelle = null;
    var cleLocale = BROUILLON_LOCAL + session.compte + ':' + (ctx.branche || (ctx.article ? 'article:' + a.slug : 'nouveau'));
    var equipe = cache.equipe;
    var modifie = false;

    var titre = h('input', { type: 'text', maxlength: '160', required: true, value: texteBrut(a.titre) });
    var chapo = h('textarea', { maxlength: '600', rows: '3' });
    chapo.value = a.chapo || (a.extrait_liste ? texteBrut(a.extrait_liste) : '');
    var rubrique = h('select', { required: true }, h('option', { value: '' }, 'Choisir…'),
      Object.keys(RUBRIQUES).map(function (k) { return h('option', { value: k, selected: a.rubrique === k }, RUBRIQUES[k]); }));
    function choixAuteur(valeur, vide) {
      return h('select', { disabled: !estChef() && vide === false && !!session.auteur },
        vide ? h('option', { value: '' }, 'Aucun') : h('option', { value: '' }, 'Choisir…'),
        Object.keys(equipe).map(function (s) { return h('option', { value: s, selected: valeur === s }, equipe[s].nom); }));
    }
    var auteur1 = choixAuteur(a.auteurs[0], false);
    var auteur2 = choixAuteur(a.auteurs[1], true);
    var tags = h('input', { type: 'text', value: (a.tags || []).map(texteBrut).join(', ') });
    var alt = h('input', { type: 'text', maxlength: '200', value: texteBrut(a.image_alt) });
    var legende = h('input', { type: 'text', maxlength: '160', value: texteBrut(a.image_legende || '') });
    var cadrage = h('select', null, ['haut', 'centre', 'bas'].map(function (c) { return h('option', { value: c, selected: c === 'centre' }, c === 'centre' ? 'Centre' : c === 'haut' ? 'Haut' : 'Bas'); }));
    var apercuImg = h('div', { class: 'r-image__apercu' }, a.image ? h('img', { src: urlImage(a.image), alt: '' }) : 'Aucune image');
    var fichier = h('input', { type: 'file', id: 'r-fichier', class: 'r-fichier__input', accept: 'image/jpeg,image/png,image/webp,image/avif' });
    var nomFichier = h('span', { class: 'r-fichier__nom', text: a.image ? 'Image actuelle' : 'Aucune image choisie' });
    var boutonChoisir = h('label', { class: 'r-btn r-btn--clair', for: 'r-fichier' }, a.image ? 'Changer l’image' : 'Choisir une image');
    var bRetirer = h('button', { type: 'button', class: 'r-btn r-btn--rouge', hidden: true }, 'Retirer');
    var infoImg = h('p', { class: 'r-aide' });
    var dernierFichier = null;
    function retirerImage() {
      imageNouvelle = null; dernierFichier = null; fichier.value = '';
      vider(apercuImg).appendChild(a.image ? h('img', { src: urlImage(a.image), alt: '' }) : document.createTextNode('Aucune image'));
      nomFichier.textContent = a.image ? 'Image actuelle' : 'Aucune image choisie';
      infoImg.textContent = '';
      bRetirer.hidden = true;
      surModif();
    }
    bRetirer.addEventListener('click', retirerImage);
    function chargerImage() {
      if (!dernierFichier) return;
      traiterImage(dernierFichier, cadrage.value).then(function (r) {
        imageNouvelle = r;
        vider(apercuImg).appendChild(h('img', { src: r.url, alt: '' }));
        nomFichier.textContent = dernierFichier.name;
        bRetirer.hidden = false;
        infoImg.textContent = 'Recadrée en 4:3 et compressée (' + r.largeur + '×' + r.hauteur + ').' + (r.petite ? ' ⚠️ Image un peu petite : Google préfère 1 200 px de large minimum.' : '');
        surModif();
      }).catch(function (e) { toast(e.message, true); fichier.value = ''; dernierFichier = null; });
    }
    fichier.addEventListener('change', function () { if (fichier.files[0]) { dernierFichier = fichier.files[0]; chargerImage(); } });
    cadrage.addEventListener('change', chargerImage);

    var anciens = !a.figure_auto && ctx.existant;
    var corps = editeur({ libelle: 'Corps de l’article', placeholder: 'Écris ton article ici…', surModif: surModif });
    corps.charger(a.corps);
    var sourcesHtml = (a.sources || '').replace(/^\s*<p><strong>Sources :<\/strong><\/p>\n?/, '');
    var sources = listeSources(surModif);
    sources.charger(sourcesHtml);

    var etat = h('p', { class: 'r-aide', 'aria-live': 'polite' });
    var err = h('div', { role: 'alert' });

    /* sauvegarde automatique locale */
    try {
      var local = JSON.parse(localStorage.getItem(cleLocale) || 'null');
      if (local && local.base === origine && local.donnees) {
        setTimeout(function () {
          confirmer('Reprendre là où tu t’étais arrêté·e ?', 'Une version non envoyée de cet article a été retrouvée sur cet appareil (' + new Date(local.date).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' }) + ').', 'Restaurer').then(function (oui) {
            if (!oui) return;
            var d = local.donnees;
            titre.value = d.titre; chapo.value = d.chapo; rubrique.value = d.rubrique; tags.value = d.tags;
            alt.value = d.alt; legende.value = d.legende; auteur1.value = d.auteur1; auteur2.value = d.auteur2;
            corps.charger(d.corps); sources.charger(d.sources);
          });
        }, 50);
      }
    } catch (e) { /* stockage indisponible */ }
    var minuteur;
    function surModif() {
      modifie = true;
      window.onbeforeunload = function () { return 'Modifications non envoyées'; };
      clearTimeout(minuteur);
      minuteur = setTimeout(function () {
        try {
          localStorage.setItem(cleLocale, JSON.stringify({ base: origine, date: Date.now(), donnees: {
            titre: titre.value, chapo: chapo.value, rubrique: rubrique.value, tags: tags.value,
            alt: alt.value, legende: legende.value, auteur1: auteur1.value, auteur2: auteur2.value, corps: corps.html(), sources: sources.html() } }));
          etat.textContent = 'Sauvegardé sur cet appareil à ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) + '.';
        } catch (e) { /* ignore */ }
      }, 1500);
    }
    [titre, chapo, rubrique, tags, alt, legende, auteur1, auteur2].forEach(function (c) { c.addEventListener('input', surModif); c.addEventListener('change', surModif); });
    window.onbeforeunload = null;   /* activé seulement dès la première modification */

    function construire(verifier) {
      var erreurs = [];
      var t = titre.value.trim();
      if (!t) erreurs.push('Le titre est obligatoire.');
      if (!chapo.value.trim()) erreurs.push('Le chapô est obligatoire (il apparaît dans les cartes et sur Google).');
      if (!rubrique.value) erreurs.push('Choisis une rubrique.');
      if (!auteur1.value) erreurs.push('Choisis le rédacteur.');
      if (auteur2.value && auteur2.value === auteur1.value) erreurs.push('Le co-rédacteur doit être différent du rédacteur.');
      var c = corps.html();
      if (texteBrut(c).trim().length < 200) erreurs.push('Le corps de l’article est trop court.');
      if (!a.image && !imageNouvelle) erreurs.push('Ajoute une image.');
      if (!alt.value.trim()) erreurs.push('Décris l’image (texte alternatif) : c’est obligatoire pour l’accessibilité et Google.');
      if (a.figure_auto && legende.value.replace(/©/g, '').trim().length < 2) erreurs.push('Indique le crédit de l’image (ex. « © AFP »).');
      if (verifier && erreurs.length) throw erreurs;

      var slug = a.slug || slugifier(t);
      var n = JSON.parse(origine);
      delete n.slug;
      n.titre = texteBrut(a.titre).trim() === t ? a.titre : escTexte(t);
      n.rubrique = rubrique.value;
      n.auteurs = [auteur1.value].concat(auteur2.value ? [auteur2.value] : []);
      n.tags = tags.value.split(',').map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 8).map(esc);
      n.a_la_une = !!a.a_la_une;
      n.corps = c;
      var s = sources.html();
      n.sources = s ? '        <p><strong>Sources :</strong></p>\n' + s : null;
      n.image_alt = esc(alt.value.trim());
      if (a.figure_auto) n.image_legende = esc(legende.value.trim());
      if (imageNouvelle) n.image = 'assets/img/articles/' + ascii(slug).slice(0, 60) + '-' + Date.now().toString(36) + '.jpg';
      var ch = escTexte(chapo.value.trim());
      if (chapo.value.trim() !== texteBrut(a.chapo || a.extrait_liste || '').trim()) { n.chapo = ch; n.extrait_liste = ch; }
      /* champs recalculés par le générateur quand le contenu change */
      if (n.titre !== a.titre) { delete n.titre_page; delete n.carte_titre; }
      if (JSON.stringify(n.auteurs) !== JSON.stringify(a.auteurs)) { delete n.auteurs_affiches; delete n.carte_meta; }
      if (n.corps !== a.corps) delete n.temps_lecture;
      if (n.rubrique !== a.rubrique || n.a_la_une !== a.a_la_une || JSON.stringify(n.auteurs) !== JSON.stringify(a.auteurs)) delete n.categories;
      if (!ctx.existant) {
        n.publication = n.publication || maintenant();
        n.modification = n.modification || n.publication;
        n.figure_auto = true; n.accueil = true; n.publie = true;
        n.soumis_par = n.soumis_par || session.compte;
        ['date_affichee', 'maj_affichee', 'carte_meta', 'carte_titre', 'temps_lecture', 'categories', 'auteurs_affiches', 'titre_page'].forEach(function (k) { delete n[k]; });
      }
      return { slug: slug, donnees: n };
    }

    function envoyer(versRelecture, bouton) {
      vider(err);
      var r;
      try { r = construire(versRelecture); } catch (liste) {
        ajouter(err, h('div', { class: 'r-alerte' }, h('strong', { text: 'Avant d’envoyer :' }), h('ul', null, liste.map(function (x) { return h('li', { text: x }); }))));
        err.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (!r.slug) {
        ajouter(err, h('p', { class: 'r-erreur', text: 'Donne un titre à ton article avant de l’enregistrer.' }));
        err.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      if (!ctx.existant && !ctx.branche && ctx.articles.some(function (x) { return x.slug === r.slug; })) {
        ajouter(err, h('p', { class: 'r-erreur', text: 'Un article porte déjà ce titre. Modifie légèrement le titre.' }));
        return;
      }
      var j = session.jetons.redacteur;
      var branche = ctx.branche || ('redaction/' + ascii(r.slug).slice(0, 70) + '-' + Date.now().toString(36));
      var fichiers = [{ chemin: '_contenu/articles/' + r.slug + '.json', contenu: JSON.stringify(r.donnees, null, 1) + '\n' }];
      if (imageNouvelle) fichiers.push({ chemin: r.donnees.image, base64: imageNouvelle.base64 });
      var titreTxt = texteBrut(r.donnees.titre);
      occupe(bouton, commit(j, branche, fichiers, (ctx.existant ? 'Modification : ' : 'Article : ') + titreTxt + '\n\nProposé par ' + session.nom + ' via l’espace rédaction.').then(function () {
        if (!versRelecture || ctx.pr) return null;
        return gh(j, 'POST', '/repos/' + DEPOT + '/pulls', {
          title: (ctx.existant ? 'Modification : ' : 'Article : ') + titreTxt,
          head: branche, base: 'main',
          body: 'Proposé par **' + session.nom + '** via l’espace rédaction.\n\nRubrique : ' + RUBRIQUES[r.donnees.rubrique] + '\nRédaction : ' + nomsAuteurs(r.donnees.auteurs)
        });
      }).then(function () {
        modifie = false;
        clearTimeout(minuteur);
        try { localStorage.removeItem(cleLocale); } catch (e) { /* ignore */ }
        window.onbeforeunload = null;
        toast(versRelecture ? 'Article envoyé en relecture ✔' : 'Brouillon enregistré ✔');
        location.hash = versRelecture ? '#/' : '#/editer/' + encodeURIComponent(branche);
        if (!versRelecture) route();
      }).catch(function (e) { toast(e.message, true); }));
    }

    function apercu() {
      var r;
      try { r = construire(false); } catch (x) { return; }
      chargerGabarit().then(function (g) {
        var d = r.donnees;
        d.slug = r.slug;
        if (imageNouvelle) d.image = d.image || 'apercu.jpg';
        var page = rendreArticle(d, g, imageNouvelle ? imageNouvelle.url : null);
        var cadre = h('iframe', { class: 'r-apercu', sandbox: 'allow-same-origin', title: 'Aperçu de l’article' });
        cadre.srcdoc = page;
        var fermer = h('button', { type: 'button', class: 'r-btn r-btn--clair', onclick: function () { boite.remove(); formulaireEl.hidden = false; } }, '← Revenir à l’édition');
        var boite = h('div', null, h('div', { class: 'r-actions u-mb16' }, fermer, h('span', { class: 'r-aide', text: 'Aperçu : l’article tel qu’il apparaîtra sur le site.' })), cadre);
        formulaireEl.hidden = true;
        app.appendChild(boite);
        window.scrollTo(0, 0);
      }).catch(function (e) { toast(e.message, true); });
    }

    var bBrouillon = h('button', { type: 'button', class: 'r-btn r-btn--clair', onclick: function () { envoyer(false, bBrouillon); } }, 'Enregistrer le brouillon');
    var bApercu = h('button', { type: 'button', class: 'r-btn r-btn--clair', onclick: apercu }, 'Aperçu');
    var bEnvoyer = h('button', { type: 'button', class: 'r-btn', onclick: function () { envoyer(true, bEnvoyer); } }, ctx.pr ? 'Mettre à jour la proposition' : 'Envoyer en relecture');

    var formulaireEl = h('div', null,
      h('a', { href: '#/', class: 'r-aide' }, '← Mes articles'),
      h('h1', { class: 'r-titre-page u-mt10', text: ctx.existant ? 'Modifier un article' : (ctx.branche ? 'Brouillon' : 'Nouvel article') }),
      ctx.existant ? h('p', { class: 'r-sous-titre', text: 'Tes modifications seront relues avant d’être mises en ligne.' }) : h('p', { class: 'r-sous-titre', text: 'Ton article sera relu par un rédacteur en chef avant publication.' }),
      h('div', { class: 'r-carte' },
        h('div', { class: 'r-champ r-champ--titre' }, h('span', { text: 'Titre de l’article' }), titre),
        h('div', { class: 'u-mt18' }, champ('Chapô', chapo, 'Le résumé accrocheur affiché dans les cartes d’articles et dans Google (2 à 4 phrases).')),
        h('div', { class: 'r-grille r-grille--3 u-mt18' },
          champ('Rubrique', rubrique), champ('Rédacteur', auteur1), champ('Co-rédacteur (facultatif)', auteur2)),
        h('div', { class: 'u-mt18' },
          champ('Mots-clés', tags, 'Séparés par des virgules, 8 maximum (ex. : Élections, Assemblée nationale).'))),
      h('div', { class: 'r-carte' },
        h('h2', { class: 'r-section-titre u-mt0', text: 'Image' }),
        anciens ? h('p', { class: 'r-aide', text: 'Pour cet article déjà publié, l’image dans le texte reste celle d’origine ; tu peux changer l’image des cartes ci-dessous.' }) : null,
        h('div', { class: 'r-image' }, apercuImg,
          h('div', { class: 'u-pile' },
            h('div', { class: 'r-champ' }, h('span', { text: 'Fichier' }),
              h('div', { class: 'r-fichier' }, fichier, boutonChoisir, nomFichier, bRetirer),
              h('small', { text: 'JPEG, PNG, WebP ou AVIF, 10 Mo maximum. Elle sera recadrée en 4:3 et compressée automatiquement.' })),
            champ('Cadrage', cadrage),
            infoImg,
            champ('Description de l’image (obligatoire)', alt, 'Ce que montre l’image, pour les personnes malvoyantes et pour Google.'),
            a.figure_auto ? champ('Crédit (obligatoire)', legende, 'Ex. : © AFP, © Wikimedia Commons, © IMAGE GÉNÉRÉE PAR IA.') : null))),
      h('div', { class: 'r-carte' },
        h('h2', { class: 'r-section-titre u-mt0', text: 'Article' }),
        h('p', { class: 'r-aide u-mb12', text: '« Titre » pour une grande partie, « Partie » pour une sous-partie, « Corps » pour le texte. L’image se place automatiquement après le premier paragraphe.' }),
        corps.element,
        h('h2', { class: 'r-section-titre', text: 'Sources' }),
        h('p', { class: 'r-aide u-mb12', text: 'Une source par case, au format : NOM, année. Titre [en ligne]. Disponible sur : adresse [consulté le …]. Ajoute autant de cases que nécessaire.' }),
        sources.element),
      err,
      h('div', { class: 'r-carte r-actions r-actions--fin u-collant' }, etat, bBrouillon, bApercu, bEnvoyer));
    afficher(formulaireEl);
  }

  /* ================================================================ relecture (rédac chef) */

  function vueRelecture() {
    if (!estChef()) { location.hash = '#/'; return; }
    afficher(h('p', { class: 'r-chargement', text: 'Chargement des propositions…' }));
    Promise.all([chargerPropositions(), chargerEquipe()]).then(function (r) {
      var prs = r[0].filter(function (p) { return p.pr; });
      afficher(
        h('h1', { class: 'r-titre-page', text: 'À relire' }),
        h('p', { class: 'r-sous-titre', text: 'Les articles envoyés par l’équipe. Rien n’est en ligne tant que tu n’as pas cliqué sur « Publier ».' }),
        prs.length ? h('div', { class: 'r-liste' }, prs.map(function (p) {
          var a = p.article || {};
          var st = p.type === 'equipe' ? { cle: 'relecture', texte: 'Équipe' } : statutProposition(p);
          return ligne(urlImage(a.image), p.type === 'equipe' ? p.pr.title : texteBrut(a.titre),
            (p.type === 'equipe' ? '' : nomsAuteurs(a.auteurs) + ' · ') + 'envoyé le ' + dateFr(p.pr.created_at),
            st, h('a', { class: 'r-btn', href: '#/relire/' + p.pr.number }, 'Relire'));
        })) : h('p', { class: 'r-vide', text: 'Rien à relire pour le moment. 🎉' }));
    }).catch(erreurVue);
  }

  function attendreVerification(sha, surEtape) {
    var j = session.jetons.redacteur, debut = Date.now();
    return new Promise(function (ok, ko) {
      (function tour() {
        gh(j, 'GET', '/repos/' + DEPOT + '/commits/' + sha + '/check-runs').then(function (r) {
          var c = (r.check_runs || []).filter(function (x) { return x.name === 'Vérifier et générer'; })[0];
          if (c && c.status === 'completed') {
            if (c.conclusion === 'success') return ok();
            return ko(new Error('La vérification automatique a échoué : l’article contient une erreur. Détails sur GitHub (onglet Actions).'));
          }
          if (Date.now() - debut > 6 * 60 * 1000) return ko(new Error('La vérification prend trop de temps. Réessaie dans quelques minutes.'));
          surEtape(c ? 'Vérification automatique en cours…' : 'Démarrage de la vérification…');
          setTimeout(tour, 5000);
        }).catch(ko);
      })();
    });
  }

  /* Valide et publie une pull request : horodatage (articles), vérification, approbation, fusion.
     On s'appuie toujours sur la position exacte de la branche (l'API des pull requests peut avoir
     quelques secondes de retard), et on retente la fusion si GitHub n'est pas encore prêt. */
  function attendre(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }

  function publier(p, surEtape) {
    var jr = session.jetons.redacteur, jc = session.jetons.chef;
    var etape;
    if (p.type === 'article') {
      var a = JSON.parse(JSON.stringify(p.article));
      var slug = a.slug; delete a.slug;
      var dejaEnLigne = (cache.articles || []).some(function (x) { return x.slug === slug; });
      var t = maintenant();
      if (!dejaEnLigne) { a.publication = t; a.modification = t; }
      else {
        a.modification = t;
        if ('maj_affichee' in a && a.maj_affichee !== undefined) a.maj_affichee = dateFr(t);
        else delete a.maj_affichee;
      }
      surEtape('Horodatage de la publication…');
      etape = commit(jr, p.branche, [{ chemin: '_contenu/articles/' + slug + '.json', contenu: JSON.stringify(a, null, 1) + '\n' }],
        'Publication validée par ' + session.nom);
    } else {
      etape = gh(jr, 'GET', '/repos/' + DEPOT + '/git/ref/heads/' + chemin(p.branche)).then(function (r) { return r.object.sha; });
    }
    var sha;
    return etape.then(function (s) {
      sha = s;
      return attendreVerification(sha, surEtape);
    }).then(function () {
      surEtape('Validation…');
      return gh(jc, 'POST', '/repos/' + DEPOT + '/pulls/' + p.pr.number + '/reviews', { event: 'APPROVE', commit_id: sha, body: 'Validé par ' + session.nom + ' via l’espace rédaction.' });
    }).then(function () {
      surEtape('Mise en ligne…');
      var essai = 0;
      return (function fusionner() {
        essai++;
        return gh(jc, 'PUT', '/repos/' + DEPOT + '/pulls/' + p.pr.number + '/merge', { merge_method: 'squash', sha: sha, commit_title: p.pr.title + ' (#' + p.pr.number + ')' }).catch(function (e) {
          /* 405 : GitHub n'a pas encore pris en compte la validation ou la vérification ; 409 : fiche pas encore à jour */
          if ((e.status === 405 || e.status === 409) && essai < 8) {
            surEtape('Mise en ligne… (GitHub finalise, essai ' + (essai + 1) + ')');
            return attendre(4000).then(fusionner);
          }
          throw e;
        });
      })();
    }).then(function () {
      return gh(jr, 'DELETE', '/repos/' + DEPOT + '/git/refs/heads/' + chemin(p.branche)).catch(function () { return null; });
    });
  }

  function vueRelire(numero) {
    if (!estChef()) { location.hash = '#/'; return; }
    afficher(h('p', { class: 'r-chargement', text: 'Chargement…' }));
    Promise.all([chargerPropositions(), chargerArticles(true), chargerGabarit(), chargerEquipe()]).then(function (r) {
      var p = r[0].filter(function (x) { return x.pr && String(x.pr.number) === String(numero); })[0];
      if (!p) throw new Error('Cette proposition n’existe plus (déjà publiée ou refusée).');
      var etat = h('p', { class: 'r-aide', 'aria-live': 'polite' });
      var bPublier = h('button', { type: 'button', class: 'r-btn r-btn--vert', onclick: function () {
        confirmer(p.type === 'equipe' ? 'Valider ce changement ?' : 'Publier cet article ?', p.type === 'equipe' ? 'Le changement prendra effet d’ici une minute.' : 'Il sera en ligne sur agora-media.fr d’ici 1 à 2 minutes.', p.type === 'equipe' ? 'Valider' : 'Publier').then(function (oui) { if (oui) go(); });
        function go() {
        occupe(bPublier, publier(p, function (m) { etat.textContent = m; }).then(function () {
          etat.textContent = '';
          toast('Publié ✔ Le site sera à jour dans 1 à 2 minutes.');
          cache.articles = null;
          location.hash = '#/relecture';
        }).catch(function (e) { etat.textContent = ''; toast(e.message, true); }));
        }
      } }, p.type === 'equipe' ? 'Valider' : 'Publier');
      var remarque = h('textarea', { rows: '3', placeholder: 'Ce qui doit être corrigé…' });
      var bCorriger = h('button', { type: 'button', class: 'r-btn r-btn--clair', onclick: function () {
        if (!remarque.value.trim()) { toast('Écris la remarque pour le rédacteur.', true); remarque.focus(); return; }
        occupe(bCorriger, gh(session.jetons.chef, 'POST', '/repos/' + DEPOT + '/pulls/' + p.pr.number + '/reviews', { event: 'REQUEST_CHANGES', body: remarque.value.trim() }).then(function () {
          toast('Remarque envoyée au rédacteur ✔');
          location.hash = '#/relecture';
        }).catch(function (e) { toast(e.message, true); }));
      } }, 'Demander des corrections');
      var bRefuser = h('button', { type: 'button', class: 'r-btn r-btn--rouge', onclick: function () {
        confirmer('Refuser cette proposition ?', 'Elle sera supprimée définitivement.', 'Refuser', true).then(function (oui) { if (oui) go(); });
        function go() {
        occupe(bRefuser, gh(session.jetons.redacteur, 'PATCH', '/repos/' + DEPOT + '/pulls/' + p.pr.number, { state: 'closed' }).then(function () {
          return gh(session.jetons.redacteur, 'DELETE', '/repos/' + DEPOT + '/git/refs/heads/' + chemin(p.branche));
        }).then(function () { toast('Proposition refusée.'); location.hash = '#/relecture'; }).catch(function (e) { toast(e.message, true); }));
        }
      } }, 'Refuser');

      var contenu;
      if (p.type === 'article') {
        var cadre = h('iframe', { class: 'r-apercu', sandbox: 'allow-same-origin', title: 'Aperçu de l’article' });
        var a = JSON.parse(JSON.stringify(p.article));
        /* l'image d'une proposition n'est pas encore sur le site : on la lit sur la branche */
        var img = Promise.resolve(null);
        if (a.image && !r[1].some(function (x) { return x.image === a.image; })) {
          img = gh(session.jetons.redacteur, 'GET', '/repos/' + DEPOT + '/contents/' + chemin(a.image) + '?ref=' + encodeURIComponent(p.branche)).then(function (f) {
            return 'data:image/jpeg;base64,' + f.content.replace(/\n/g, '');
          }).catch(function () { return null; });
        }
        img.then(function (u) { cadre.srcdoc = rendreArticle(a, r[2], u); });
        contenu = cadre;
      } else {
        contenu = h('div', { class: 'r-carte' }, h('p', { class: 'r-chargement', text: 'Analyse des changements…' }));
        Promise.all([lireJSON(session.jetons.redacteur, CHEMIN_COMPTES), lireJSON(session.jetons.redacteur, CHEMIN_COMPTES, p.branche).catch(function () { return null; })]).then(function (v) {
          var avant = v[0].comptes, apres = v[1] ? v[1].comptes : avant, lignes = [];
          Object.keys(apres).forEach(function (k) {
            var a = avant[k], b = apres[k];
            if (!a) lignes.push('Nouvel accès : ' + b.nom + ' (' + ROLES[b.role] + ')');
            else {
              if (a.coffre !== b.coffre) lignes.push('Nouveau mot de passe : ' + b.nom);
              if (a.role !== b.role) lignes.push('Rôle modifié : ' + b.nom + ' → ' + ROLES[b.role]);
            }
          });
          Object.keys(avant).forEach(function (k) {
            if (!apres[k]) {
              var deplace = Object.keys(apres).some(function (x) { return !avant[x] && apres[x].coffre === avant[k].coffre; });
              lignes.push(deplace ? 'Identifiant remplacé par une adresse e-mail : ' + avant[k].nom : 'Accès supprimé : ' + avant[k].nom);
            }
          });
          vider(contenu).appendChild(h('div', null, h('p', { class: 'u-mb12' }, h('strong', { text: 'Ce que cette demande change :' })),
            h('ul', null, (lignes.length ? lignes : ['Aucun changement d’accès (fichiers d’équipe uniquement).']).map(function (l) { return h('li', { text: l }); }))));
        });
      }
      afficher(
        h('a', { href: '#/relecture', class: 'r-aide' }, '← À relire'),
        h('h1', { class: 'r-titre-page u-mt10', text: p.type === 'article' ? texteBrut(p.article.titre) : p.pr.title }),
        h('p', { class: 'r-sous-titre' }, p.type === 'article' ? (nomsAuteurs(p.article.auteurs) + ' · ' + RUBRIQUES[p.article.rubrique] +  ' · ') : '',
          h('a', { href: p.pr.html_url, target: '_blank', rel: 'noopener' }, 'voir sur GitHub')),
        contenu,
        h('div', { class: 'r-carte u-mt24' },
          champ('Remarque pour le rédacteur (si corrections)', remarque),
          h('div', { class: 'r-actions u-mt16' }, bPublier, bCorriger, bRefuser,
            p.type === 'article' ? h('a', { class: 'r-btn r-btn--clair', href: '#/editer/' + encodeURIComponent(p.branche) }, 'Corriger moi-même') : null, etat)));
    }).catch(erreurVue);
  }

  /* ================================================================ équipe (admin) */

  function slugPersonne(nom) { return slugifier(nom).normalize('NFD').replace(/[̀-ͯ]/g, ''); }

  /* Les comptes sont modifiés via une pull request validée aussitôt par l'admin. */
  function enregistrerEquipe(fichiers, message, surEtape) {
    var branche = 'redaction/equipe-' + Date.now().toString(36);
    surEtape('Enregistrement…');
    return commit(session.jetons.redacteur, branche, fichiers, message).then(function () {
      return gh(session.jetons.redacteur, 'POST', '/repos/' + DEPOT + '/pulls', { title: 'Équipe : ' + message, head: branche, base: 'main', body: 'Modification faite par ' + session.nom + ' via l’espace rédaction.' });
    }).then(function (pr) {
      return publier({ type: 'equipe', pr: pr, branche: branche }, surEtape);
    });
  }

  function vueEquipe() {
    if (!estAdmin()) { location.hash = '#/'; return; }
    afficher(h('p', { class: 'r-chargement', text: 'Chargement de l’équipe…' }));
    Promise.all([lireJSON(session.jetons.redacteur, CHEMIN_COMPTES), chargerEquipe(true)]).then(function (r) {
      var comptes = r[0], equipe = r[1];
      var etat = h('p', { class: 'r-aide', 'aria-live': 'polite' });
      var zoneSecret = h('div');

      function montrerSecret(nom, email, mdp) {
        vider(zoneSecret).appendChild(h('div', { class: 'r-carte' },
          h('h2', { class: 'r-section-titre u-mt0', text: 'Accès de ' + nom }),
          h('div', { class: 'r-alerte' }, 'Voici son mot de passe provisoire : il ne sera plus jamais affiché. Transmets-le à ' + nom + ' par un message privé (pas dans un groupe). À sa première connexion, il lui sera proposé de choisir son propre mot de passe.'),
          h('p', { class: 'u-mt14' }, 'Adresse : ', h('strong', { text: new URL('./', location.href).href })),
          h('p', null, 'Adresse e-mail : ', h('strong', { text: email })),
          h('div', { class: 'r-secret' }, h('code', { class: 'r-secret__mdp', text: mdp }), h('button', { type: 'button', class: 'r-btn r-btn--ghost', onclick: function () { navigator.clipboard.writeText(mdp).then(function () { toast('Mot de passe copié.'); }); } }, 'Copier'))));
        zoneSecret.scrollIntoView({ behavior: 'smooth' });
      }

      function clesPourRole(role) {
        var c = { redacteur: session.clesEquipe.redacteur };
        if (role !== 'redacteur') c.chef = session.clesEquipe.chef;
        return c;
      }

      /* -- ajout d'un membre */
      var nom = h('input', { type: 'text', maxlength: '80' });
      var ident = h('input', { type: 'email', maxlength: '120', autocapitalize: 'none', spellcheck: 'false', autocomplete: 'off' });
      var role = h('select', null, Object.keys(ROLES).map(function (k) { return h('option', { value: k }, ROLES[k]); }));
      var signe = h('input', { type: 'checkbox', checked: true });
      var poste = h('input', { type: 'text', maxlength: '60', value: 'Rédacteur' });
      var linkedin = h('input', { type: 'url', placeholder: 'https://www.linkedin.com/in/…' });
      var auteurExistant = h('select', null, h('option', { value: '' }, 'Nouveau rédacteur (crée sa page)'),
        Object.keys(equipe).map(function (s) { return h('option', { value: s }, equipe[s].nom); }));
      var bAjouter = h('button', { type: 'button', class: 'r-btn' }, 'Créer le compte');
      bAjouter.addEventListener('click', function () {
        var n = nom.value.trim(), email = normaliserEmail(ident.value), id;
        if (!n || !EMAIL.test(email)) { toast('Indique un nom et une adresse e-mail valide.', true); return; }
        var li = linkedin.value.trim();
        if (li && !/^https:\/\/([a-z]+\.)?linkedin\.com\//.test(li)) { toast('Le lien LinkedIn doit commencer par https://www.linkedin.com/', true); return; }
        var mdp = genererMotDePasse();
        var fichiers = [];
        var auteur = null;
        var eq = JSON.parse(JSON.stringify(equipe));
        if (signe.checked) {
          auteur = auteurExistant.value || slugPersonne(n);
          if (!auteurExistant.value) {
            if (eq[auteur]) { toast('Un rédacteur porte déjà ce nom : choisis-le dans la liste.', true); return; }
            eq[auteur] = { nom: n, role: poste.value.trim() || 'Rédacteur', linkedin: li || null };
            fichiers.push({ chemin: '_contenu/equipe.json', contenu: JSON.stringify(eq, null, 1) + '\n' });
          }
        }
        var entree;
        occupe(bAjouter, Promise.all([fabriquerCoffre(mdp, clesPourRole(role.value)), lireJSON(session.jetons.redacteur, CHEMIN_COMPTES), chargerEquipe(true), idCompte(email)]).then(function (r) {
          var c = r[1];
          id = r[3];
          if (c.comptes[id]) throw new Error('Un accès existe déjà pour cette adresse e-mail.');
          entree = Object.assign({ nom: n, role: role.value, auteur: auteur, cree: maintenant(), provisoire: true }, r[0]);
          c.comptes[id] = entree;
          fichiers = fichiers.filter(function (f) { return f.chemin !== '_contenu/equipe.json'; });
          if (auteur && !auteurExistant.value) {
            var eqFrais = r[2];
            eqFrais[auteur] = eq[auteur];
            fichiers.push({ chemin: '_contenu/equipe.json', contenu: JSON.stringify(eqFrais, null, 1) + '\n' });
          }
          fichiers.push({ chemin: CHEMIN_COMPTES, contenu: JSON.stringify(c, null, 1) + '\n' });
          return enregistrerEquipe(fichiers, 'ajout de ' + n, function (m) { etat.textContent = m; });
        }).then(function () {
          etat.textContent = '';
          comptes.comptes[id] = entree;
          if (eq[auteur] && !equipe[auteur]) {
            equipe[auteur] = eq[auteur];
            auteurExistant.appendChild(h('option', { value: auteur }, eq[auteur].nom));
          }
          nom.value = ''; ident.value = ''; linkedin.value = ''; auteurExistant.value = ''; role.value = 'redacteur'; signe.checked = true;
          montrerSecret(n, email, mdp);
          toast('Compte créé ✔');
        }).catch(function (e) { etat.textContent = ''; toast(e.message, true); }));
      });

      /* -- liste des comptes */
      function actionCompte(id, quoi, bouton) {
        var c = comptes.comptes[id];
        if (quoi === 'supprimer') {
          if (id === session.compte) { toast('Tu ne peux pas supprimer ton propre compte.', true); return; }
          confirmer('Supprimer l’accès de ' + c.nom + ' ?', 'Ses articles restent en ligne.', 'Supprimer', true).then(function (oui) { if (!oui) return;
          occupe(bouton, lireJSON(session.jetons.redacteur, CHEMIN_COMPTES).then(function (cc) {
            delete cc.comptes[id];
            return enregistrerEquipe([{ chemin: CHEMIN_COMPTES, contenu: JSON.stringify(cc, null, 1) + '\n' }], 'retrait de ' + c.nom, function (m) { etat.textContent = m; });
          }).then(function () { toast('Accès supprimé ✔'); route(); }).catch(function (e) { toast(e.message, true); }));
          });
        } else {
          confirmer('Nouveau mot de passe pour ' + c.nom + ' ?', 'L’ancien ne fonctionnera plus.', 'Générer').then(function (oui) { if (!oui) return;
          var mdp = genererMotDePasse();
          occupe(bouton, Promise.all([fabriquerCoffre(mdp, clesPourRole(c.role)), lireJSON(session.jetons.redacteur, CHEMIN_COMPTES)]).then(function (r) {
            var cc = r[1];
            if (!cc.comptes[id]) throw new Error('Ce compte n’existe plus.');
            Object.assign(cc.comptes[id], r[0], { provisoire: true });
            comptes.comptes[id] = cc.comptes[id];
            return enregistrerEquipe([{ chemin: CHEMIN_COMPTES, contenu: JSON.stringify(cc, null, 1) + '\n' }], 'nouveau mot de passe pour ' + c.nom, function (m) { etat.textContent = m; });
          }).then(function () { montrerSecret(c.nom, 'celle avec laquelle ' + c.nom + ' se connecte déjà', mdp); toast('Nouveau mot de passe créé ✔'); }).catch(function (e) { toast(e.message, true); }));
          });
        }
      }

      /* -- remplacement des clés GitHub (expiration ou fuite) */
      var nouveauRobot = champCle('ghp_… (laisser vide pour ne pas changer)');
      var nouveauChef = champCle('github_pat_… (laisser vide pour ne pas changer)');
      var bCles = h('button', { type: 'button', class: 'r-btn r-btn--clair' }, 'Remplacer les clés');
      bCles.addEventListener('click', function () {
        var jr = nouveauRobot.value.trim(), jc = nouveauChef.value.trim();
        if (!jr && !jc) { toast('Colle au moins une nouvelle clé.', true); return; }
        occupe(bCles, verifierJetons(jr || session.jetons.redacteur, jc || session.jetons.chef).then(function () {
          return Promise.all(['redacteur', 'chef'].map(function (r) {
            return cleBrute(deb64(session.clesEquipe[r])).then(function (k) { return chiffrer(k, r === 'redacteur' ? (jr || session.jetons.redacteur) : (jc || session.jetons.chef)); });
          }));
        }).then(function (boites) {
          var cles = { redacteur: boites[0], chef: boites[1] };
          return enregistrerEquipe([{ chemin: CHEMIN_CLES, contenu: JSON.stringify(cles, null, 1) + '\n' }], 'remplacement des clés GitHub', function (m) { etat.textContent = m; });
        }).then(function () {
          nouveauRobot.value = ''; nouveauChef.value = '';
          toast('Clés remplacées ✔ Reconnecte-toi.');
          setTimeout(function () { deconnexion('Clés remplacées : reconnecte-toi.'); }, 1500);
        }).catch(function (e) { toast(e.message, true); }));
      });

      afficher(
        h('h1', { class: 'r-titre-page', text: 'Équipe' }),
        h('p', { class: 'r-sous-titre', text: 'Crée les accès des rédacteurs. Chaque changement est enregistré dans l’historique GitHub.' }),
        zoneSecret,
        h('h2', { class: 'r-section-titre', text: 'Accès existants' }),
        h('div', { class: 'r-liste' }, Object.keys(comptes.comptes).sort().map(function (id) {
          var c = comptes.comptes[id];
          var b1 = h('button', { type: 'button', class: 'r-btn r-btn--clair' }, 'Nouveau mot de passe');
          var b2 = h('button', { type: 'button', class: 'r-btn r-btn--rouge' }, 'Supprimer');
          b1.addEventListener('click', function () { actionCompte(id, 'mdp', b1); });
          b2.addEventListener('click', function () { actionCompte(id, 'supprimer', b2); });
          return ligne(null, c.nom, ROLES[c.role] + (c.auteur ? ' · signe ses articles' : ''), null, id === session.compte ? [b1] : [b1, b2]);
        })),
        h('div', { class: 'r-carte u-mt32' },
          h('h2', { class: 'r-section-titre u-mt0', text: 'Ajouter un membre' }),
          h('div', { class: 'r-grille' }, champ('Nom complet', nom), champ('Adresse e-mail (sert d’identifiant, jamais publiée)', ident), champ('Rôle', role),
            h('label', { class: 'r-case u-bas' }, signe, 'Signe des articles')),
          h('div', { class: 'r-grille r-grille--3 u-mt18' }, champ('Rédacteur', auteurExistant, 'Choisis son nom s’il a déjà des articles sur le site.'), champ('Poste affiché', poste), champ('LinkedIn (facultatif)', linkedin)),
          h('div', { class: 'r-actions u-mt18' }, bAjouter, etat)),
        h('div', { class: 'r-carte' },
          h('h2', { class: 'r-section-titre u-mt0', text: 'Clés GitHub' }),
          h('p', { class: 'r-aide u-mb12', text: 'À faire quand une clé expire ou en cas de doute. Les mots de passe de l’équipe restent valables.' }),
          h('div', { class: 'r-grille' }, champ('Nouvelle clé du compte robot', nouveauRobot), champ('Nouvelle clé de ton compte', nouveauChef)),
          h('div', { class: 'r-actions u-mt18' }, bCles)));
    }).catch(erreurVue);
  }

  /* ================================================================ installation (une seule fois) */

  /* Champ pour coller une clé GitHub : masqué à l'écran mais PAS de type « mot de passe »,
     pour que le navigateur ne propose jamais de l'enregistrer comme mot de passe. */
  function champCle(exemple) {
    return h('input', { type: 'text', class: 'r-masque', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false',
      'data-1p-ignore': 'true', 'data-lpignore': 'true', 'data-bwignore': 'true', 'data-form-type': 'other', placeholder: exemple });
  }

  function verifierJetons(jr, jc) {
    return Promise.all([gh(jr, 'GET', '/user'), gh(jc, 'GET', '/user'), gh(jr, 'GET', '/repos/' + DEPOT), gh(jc, 'GET', '/repos/' + DEPOT)]).then(function (r) {
      if (r[0].login === r[1].login) throw new Error('Les deux clés viennent du même compte GitHub (' + r[0].login + ') : il faut la clé du robot ET celle de ton compte.');
      if (!r[2].permissions || !r[2].permissions.push) throw new Error('Le compte robot (' + r[0].login + ') n’a pas accès en écriture au dépôt : vérifie qu’il a accepté l’invitation.');
      if (!r[3].permissions || !r[3].permissions.push) throw new Error('La clé de ton compte n’a pas l’accès en écriture au dépôt.');
      return { robot: r[0].login, chef: r[1].login };
    });
  }

  function vueInstallation() {
    document.getElementById('nav').hidden = true;
    afficher(h('p', { class: 'r-chargement', text: 'Vérification…' }));
    lirePublic(CHEMIN_COMPTES).then(function () {
      location.hash = '#/'; vueConnexion('L’espace rédaction est déjà installé.');
    }, function (e) {
      if (e.status !== 404) return erreurVue(e);
      var jr = champCle('ghp_…');
      var jc = champCle('github_pat_…');
      var nom = h('input', { type: 'text', value: 'Ethan Ryckebusch', autocomplete: 'off' });
      var ident = h('input', { type: 'email', autocapitalize: 'none', autocomplete: 'off' });
      var err = h('p', { class: 'r-erreur', role: 'alert' });
      var etat = h('p', { class: 'r-aide' });
      var zone = h('div');
      var b = h('button', { type: 'button', class: 'r-btn' }, 'Continuer');
      var robot, chef, email, mdp;

      /* 1. vérification des clés, puis affichage du mot de passe à enregistrer */
      b.addEventListener('click', function () {
        err.textContent = '';
        robot = jr.value.trim(); chef = jc.value.trim(); email = normaliserEmail(ident.value);
        if (!robot || !chef || !nom.value.trim() || !EMAIL.test(email)) { err.textContent = 'Remplis tous les champs (avec une adresse e-mail valide).'; return; }
        occupe(b, verifierJetons(robot, chef).then(function (logins) {
          mdp = genererMotDePasse();
          form.hidden = true;
          etape2(logins);
        }).catch(function (e) { err.textContent = e.message; }));
      });

      /* 2. l'utilisateur recolle son mot de passe depuis son gestionnaire : on n'installe que s'il est juste */
      function etape2(logins) {
        var confirmation = h('input', { type: 'password', name: 'password', autocomplete: 'new-password' });
        var courriel = h('input', { type: 'email', name: 'username', autocomplete: 'username', value: email, readonly: true });
        var err2 = h('p', { class: 'r-erreur', role: 'alert' });
        var etat2 = h('p', { class: 'r-aide', 'aria-live': 'polite' });
        var b2 = h('button', { type: 'submit', class: 'r-btn' }, 'Confirmer et installer');
        var form2 = h('form', { onsubmit: function (e) {
          e.preventDefault();
          err2.textContent = '';
          if (normaliserMotDePasse(confirmation.value) !== mdp) {
            err2.textContent = 'Ce n’est pas le bon mot de passe. Vérifie ce que ton gestionnaire a enregistré, puis recolle-le ici.';
            return;
          }
          var kr = aleatoire(32), kc = aleatoire(32), id;
          occupe(b2, idCompte(email).then(function (x) {
            id = x;
            etat2.textContent = 'Chiffrement…';
            return Promise.all([
              cleBrute(kr).then(function (k) { return chiffrer(k, robot); }),
              cleBrute(kc).then(function (k) { return chiffrer(k, chef); }),
              fabriquerCoffre(mdp, { redacteur: b64(kr), chef: b64(kc) })
            ]);
          }).then(function (r) {
            var comptes = { version: 1, comptes: {} };
            comptes.comptes[id] = Object.assign({ nom: nom.value.trim(), role: 'admin', auteur: null, cree: maintenant() }, r[2]);
            etat2.textContent = 'Enregistrement sur GitHub…';
            return commit(chef, 'main', [
              { chemin: CHEMIN_COMPTES, contenu: JSON.stringify(comptes, null, 1) + '\n' },
              { chemin: CHEMIN_CLES, contenu: JSON.stringify({ redacteur: r[0], chef: r[1] }, null, 1) + '\n' }
            ], 'Installation de l’espace rédaction');
          }).then(function () {
            robot = chef = mdp = null; jr.value = ''; jc.value = '';
            vider(zone).appendChild(h('div', { class: 'r-carte' },
              h('h2', { class: 'r-section-titre u-mt0', text: 'C’est installé ✔' }),
              h('p', null, 'Tu peux te connecter avec ', h('strong', { text: email }), ' et le mot de passe que tu viens d’enregistrer. Patiente une minute avant ta première connexion, le temps que GitHub prenne en compte l’installation.'),
              h('a', { class: 'r-btn u-mt18', href: '#/' }, 'Aller à la connexion')));
          }).catch(function (e) { etat2.textContent = ''; err2.textContent = e.message; }));
        } },
          courriel,
          h('div', { class: 'r-secret' }, h('code', { class: 'r-secret__mdp', text: mdp }), h('button', { type: 'button', class: 'r-btn r-btn--ghost', onclick: function () { navigator.clipboard.writeText(mdp).then(function () { toast('Mot de passe copié.'); }); } }, 'Copier')),
          h('ol', { class: 'r-etapes' },
            h('li', null, 'Clique sur « Copier » et enregistre ce mot de passe dans ton gestionnaire de mots de passe, avec ton adresse ', h('strong', { text: email }), '.'),
            h('li', null, 'Ensuite, colle-le ci-dessous depuis ton gestionnaire (pas depuis cette page) pour vérifier qu’il est bien enregistré.')),
          champ('Ton mot de passe', confirmation), err2, h('div', { class: 'r-actions u-mt18' }, b2, etat2));
        courriel.hidden = true;
        vider(zone).appendChild(h('div', { class: 'r-carte' },
          h('h2', { class: 'r-section-titre u-mt0', text: 'Ton mot de passe' }),
          h('p', { class: 'r-aide u-mb12', text: 'Clés vérifiées (robot : ' + logins.robot + ', validation : ' + logins.chef + '). Ce mot de passe ne sera plus jamais affiché.' }),
          form2));
      }

      var form = h('div', { class: 'r-carte' },
        h('h1', { class: 'r-titre-page', text: 'Installation' }),
        h('p', { class: 'r-sous-titre', text: 'À faire une seule fois. Les clés sont vérifiées puis chiffrées dans ton navigateur : elles ne transitent par aucun autre service que GitHub.' }),
        h('div', { class: 'r-grille' },
          champ('Clé du compte robot', jr, 'Clé « classic » avec la permission public_repo.'),
          champ('Clé de ton compte GitHub', jc, 'Clé « fine-grained » limitée au dépôt agora-media.'),
          champ('Ton nom', nom), champ('Ton adresse e-mail (ton identifiant)', ident)),
        err, h('div', { class: 'r-actions u-mt18' }, b, etat));
      afficher(form, zone);
    });
  }

  /* ================================================================ routes */

  function route() {
    /* une boîte de dialogue restée ouverte ne doit pas survivre à un changement d'écran */
    document.querySelectorAll('dialog.r-dialogue[open]').forEach(function (d) { d.dispatchEvent(new Event('cancel')); });
    var hash = location.hash.replace(/^#\/?/, '');
    if (hash === 'installation') return vueInstallation();
    if (!session) return vueConnexion();
    var nav = document.getElementById('nav');
    nav.hidden = false;
    nav.querySelectorAll('[data-role]').forEach(function (a) {
      a.hidden = a.getAttribute('data-role') === 'admin' ? !estAdmin() : !estChef();
    });
    document.getElementById('qui').textContent = session.nom + ' · ' + ROLES[session.role];
    nav.querySelectorAll('a').forEach(function (a) { a.removeAttribute('aria-current'); if (a.getAttribute('href') === '#/' + hash.split('/')[0] || (hash === '' && a.getAttribute('href') === '#/')) a.setAttribute('aria-current', 'page'); });
    window.onbeforeunload = null;
    var p = hash.split('/');
    if (p[0] === 'compte' || p[0] === 'mot-de-passe') return vueMotDePasse(false);
    if (session.provisoire && !session.reporte) return vueMotDePasse(true);
    if (p[0] === 'nouveau') return vueEditer(null);
    if (p[0] === 'editer') return vueEditer(p.slice(1).join('/'));
    if (p[0] === 'relecture') return vueRelecture();
    if (p[0] === 'relire') return vueRelire(p[1]);
    if (p[0] === 'equipe') return vueEquipe();
    return vueTableau();
  }
  var hashPrecedent = location.hash, retourEnCours = false;
  window.addEventListener('hashchange', function () {
    if (retourEnCours) { retourEnCours = false; return; }
    if (window.onbeforeunload) {
      var voulu = location.hash;
      retourEnCours = true;
      location.hash = hashPrecedent;
      confirmer('Quitter l’éditeur ?', 'Tes modifications non envoyées restent sauvegardées sur cet appareil.', 'Quitter').then(function (oui) {
        if (!oui) return;
        window.onbeforeunload = null;
        location.hash = voulu;
      });
      return;
    }
    hashPrecedent = location.hash;
    route();
  });
  route();
})();

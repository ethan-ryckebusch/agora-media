/* Agora — espace rédaction.
 *
 *  - Connexion par e-mail et mot de passe, puis code à 6 chiffres reçu par e-mail.
 *  - Toutes les actions passent par le serveur Agora (www.agora-media.fr/api, code dans _serveur/) :
 *    il vérifie les droits et détient seul les clés GitHub. Aucun secret n'arrive dans cette page.
 */
(function () {
  'use strict';

  if (window.top !== window.self) { document.documentElement.textContent = ''; return; }

  var SERVEUR = 'https://www.agora-media.fr/api/';   /* serveur de connexion (code dans _serveur/) */
  var BRUT = 'https://raw.githubusercontent.com/ethan-ryckebusch/agora-media/';   // images des brouillons (dépôt public)
  var RUBRIQUES = { 'société': 'Société', 'économie': 'Économie', 'international': 'International', 'histoire': 'Histoire', 'institutions': 'Institutions' };
  var ROLES = { redacteur: 'Rédacteur·rice', chef: 'Rédacteur·rice en chef', admin: 'Administrateur·rice' };
  var MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  var INACTIVITE = 2 * 60 * 60 * 1000;

  var session = null;          // { compte, nom, role, auteur, email } : aucune clé n'arrive jamais jusqu'ici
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
        o.contenu || null,
        (o.champs || []).map(function (c) {
          var el = h('input', { type: c.type || 'text', value: c.valeur || '', autocomplete: 'off', spellcheck: c.correcteur ? 'true' : 'false', placeholder: c.placeholder || null, maxlength: c.max || null });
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

  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  function normaliserEmail(v) { return String(v).trim().toLowerCase(); }
  /* ================================================================ GitHub */

  /* Toutes les actions passent par le serveur Agora, qui vérifie les droits et parle à GitHub. */
  function api(action, corps) {
    return fetch(SERVEUR + action, {
      method: 'POST', credentials: 'include', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-Agora': '1' },
      body: JSON.stringify(corps || {})
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (r.ok) return d;
        var e = new Error(d.erreur || 'Le serveur ne répond pas correctement. Réessaie dans un instant.');
        e.status = r.status;
        if (r.status === 401 && session) deconnexion('Ta session a expiré. Reconnecte-toi : ton travail en cours est gardé sur cet appareil.', true);
        throw e;
      });
    }, function () { throw new Error('Impossible de joindre le serveur. Vérifie ta connexion internet.'); });
  }
  function lire(p, brut) { return api('lire', { chemin: p, brut: !!brut }).then(function (r) { return r.donnees; }); }
  function chemin(p) { return p.split('/').map(encodeURIComponent).join('/'); }

  function lireFichier(p, ref) { return lire('/contents/' + chemin(p) + '?ref=' + encodeURIComponent(ref || 'main'), true); }
  function lireJSON(p, ref) { return lireFichier(p, ref).then(JSON.parse); }

  /* Écrit plusieurs fichiers en un seul enregistrement sur une branche (créée si besoin). */
  function commit(branche, fichiers, message) {
    return api('enregistrer', { branche: branche, fichiers: fichiers, message: message }).then(function (r) { return r.sha; });
  }
  function proposer(branche, titre) {
    return api('proposer', { branche: branche, titre: titre }).then(function (r) { return r.proposition; });
  }

  /* ================================================================ données */

  function chargerEquipe(forcer) {
    if (cache.equipe && !forcer) return Promise.resolve(cache.equipe);
    return lireJSON('_contenu/equipe.json').then(function (e) { cache.equipe = e; return e; });
  }

  function chargerArticles(forcer) {
    if (cache.articles && !forcer) return Promise.resolve(cache.articles);
    return api('articles').then(function (r) {
      cache.chemins = {};
      r.chemins.forEach(function (x) { cache.chemins[x] = true; });
      r.articles.sort(function (a, b) { return a.publication < b.publication ? 1 : -1; });
      cache.articles = r.articles;
      return cache.articles;
    });
  }

  /* Propositions en cours : branches redaction/* + pull requests ouvertes. */
  function chargerPropositions(numerosConnus) {
    return (numerosConnus ? Promise.resolve(numerosConnus) : chargerPublications()).then(function (numeros) {
      cache.publications = numeros;
      return Promise.all([
        lire('/git/matching-refs/heads/redaction/'),
        lire('/pulls?state=open&per_page=100')
      ]);
    }).then(function (r) {
      var refs = r[0], prs = r[1];
      return Promise.all(refs.map(function (ref) {
        var branche = ref.ref.replace('refs/heads/', '');
        var pr = prs.filter(function (p) { return p.head.ref === branche; })[0] || null;
        return lire('/compare/main...' + chemin(branche)).then(function (cmp) {
          var f = (cmp.files || []).filter(function (x) { return /^_contenu\/articles\/[^/]+\.json$/.test(x.filename) || /^_contenu\/acces\//.test(x.filename) || x.filename === '_contenu/equipe.json' || x.filename === '_contenu/rubriques.json'; });
          var fa = f.filter(function (x) { return x.filename.indexOf('_contenu/articles/') === 0; })[0];
          if (!fa) return { branche: branche, pr: pr, type: 'equipe' };
          return lireJSON(fa.filename, branche).then(function (a) {
            a.slug = fa.filename.slice('_contenu/articles/'.length, -5).normalize('NFC');
            var p = { branche: branche, pr: pr, article: a, type: 'article', avis: [] };
            if (!pr) return p;
            return lire('/pulls/' + pr.number + '/reviews').then(function (avis) {
              p.avis = avis; return p;
            });
          });
        }).catch(function () { return null; });
      }));
    }).then(function (l) {
      /* les guides du robot sont réservés aux administrateurs (le serveur l'impose aussi) */
      return l.filter(function (p) { return p && (estAdmin() || !/^redaction\/robot-[0-9a-f]{12}$/.test(p.branche)); });
    });
  }

  /* Publications que le serveur est en train de terminer : numéros des propositions. */
  function chargerPublications() { return api('publications').then(function (r) { return r.numeros; }).catch(function () { return []; }); }
  function enPublication(p) { return !!(p.pr && cache.publications && cache.publications.indexOf(p.pr.number) >= 0); }

  function statutProposition(p) {
    if (enPublication(p)) return { cle: 'attente', texte: 'Publication en cours' };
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
    return lireFichier('_gabarits/article.html').then(function (g) { cache.gabarit = g; return g; });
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
  /* Image placée dans le texte. brut : le HTML exact enregistré dans l'article.
     images : { url(chemin), connue(chemin) } pour les images modifiables ; null pour l'image d'origine d'un ancien article. */
  function lireFigure(brut) {
    var f = new DOMParser().parseFromString(brut, 'text/html').querySelector('figure');
    var img = f && f.querySelector('img'), cap = f && f.querySelector('figcaption');
    return { chemin: img ? (img.getAttribute('src') || '').replace(/^\.\.\//, '') : '', alt: img ? img.getAttribute('alt') || '' : '', credit: cap ? cap.textContent.trim() : '' };
  }
  function ecrireFigure(x) {
    return '      <figure>\n        <img src="../' + x.chemin + '" alt="' + esc(x.alt) + '">\n        <figcaption>' + escTexte(x.credit) + '</figcaption>\n      </figure>';
  }
  function creerFigure(brut, images) {
    var x = lireFigure(brut), fig = h('figure', { contenteditable: 'false', 'data-figure': brut });
    if (!images) {
      if (x.chemin) fig.appendChild(h('img', { src: new URL('../' + x.chemin, location.href).href, alt: x.alt }));
      fig.appendChild(h('figcaption', { text: (x.credit ? x.credit + ' — ' : '') + 'image d’origine (non modifiable ici)' }));
      return fig;
    }
    fig.className = 'r-figure';
    var la = images.connue(x.chemin);
    fig.appendChild(la ? h('img', { src: images.url(x.chemin), alt: x.alt }) : h('p', { class: 'r-figure__absente', text: 'Cette image n’a pas été enregistrée : clique sur « Modifier » pour la choisir à nouveau.' }));
    fig.appendChild(h('figcaption', { text: x.credit }));
    function b(action, texte, titre) { return h('button', { type: 'button', class: 'r-outil', 'data-action': action, title: titre, 'aria-label': titre }, texte); }
    fig.appendChild(h('div', { class: 'r-figure__outils' }, b('modifier', 'Modifier', 'Modifier l’image, sa description ou son crédit'),
      b('monter', '↑', 'Monter l’image'), b('descendre', '↓', 'Descendre l’image'), b('retirer', 'Retirer', 'Retirer l’image du texte')));
    return fig;
  }
  function htmlVersZone(html, zone, images, premiereFigee) {
    /* L'image d'origine des anciens articles est conservée telle quelle (bloc non modifiable). */
    var blocs = [], figures = 0;
    var morceaux = html.split(/(\n?\s*<figure>[\s\S]*?<\/figure>)/);
    morceaux.forEach(function (m) {
      if (/^\s*<figure>/.test(m)) { blocs.push({ tag: 'figure', brut: m.replace(/^\s*\n/, '') }); return; }
      var d = new DOMParser().parseFromString('<body>' + m + '</body>', 'text/html');
      blocs = blocs.concat(nettoyerVersBlocs(d.body));
    });
    vider(zone);
    blocs.forEach(function (b) {
      if (b.tag === 'figure') {
        zone.appendChild(creerFigure(b.brut, images && !(premiereFigee && !figures) ? images : null));
        figures++;
        return;
      }
      var el;
      if (b.tag === 'ul') { el = document.createElement('ul'); b.items.forEach(function (i) { var li = document.createElement('li'); remplirInline(li, i); el.appendChild(li); }); }
      else { el = document.createElement(b.tag); remplirInline(el, b.html); }
      zone.appendChild(el);
    });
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

  /* Le texte d'un bloc est vu comme une suite de morceaux { t, g, i, l } : texte, gras, italique, lien.
     Toute mise en forme passe par là : le résultat est le même dans tous les navigateurs. */
  var FEUILLES = 'p,h2,h3,li';
  function lireMorceaux(el) {
    var out = [];
    (function lire(n, g, i, l) {
      n.childNodes.forEach(function (c) {
        if (c.nodeType === 3) { if (c.nodeValue) out.push({ t: c.nodeValue.replace(/[\t\r\n]/g, ' '), g: g, i: i, l: l }); return; }
        if (c.nodeType !== 1) return;
        var t = c.tagName;
        if (t === 'BR') { out.push({ br: true, t: '\n', g: g, i: i, l: l }); return; }
        lire(c, g || t === 'B' || t === 'STRONG', i || t === 'I' || t === 'EM', t === 'A' ? c.getAttribute('href') || l : l);
      });
    })(el, false, false, null);
    return out;
  }
  function ecrireMorceaux(el, morceaux) {
    var liste = [];
    morceaux.forEach(function (m) {
      var d = liste[liste.length - 1];
      if (d && !m.br && !d.br && d.g === m.g && d.i === m.i && d.l === m.l) d.t += m.t;
      else if (m.t) liste.push({ t: m.t, g: !!m.g, i: !!m.i, l: m.l || null, br: !!m.br });
    });
    vider(el);
    var pile = [];   // balises ouvertes, de l'extérieur vers l'intérieur : lien, gras, italique
    liste.forEach(function (m) {
      var voulu = [];
      if (m.l) voulu.push('a ' + m.l);
      if (m.g) voulu.push('strong');
      if (m.i) voulu.push('em');
      var k = 0;
      while (k < pile.length && k < voulu.length && pile[k].cle === voulu[k]) k++;
      pile.length = k;
      for (; k < voulu.length; k++) {
        var e = document.createElement(voulu[k].split(' ')[0]);
        if (m.l && voulu[k] === 'a ' + m.l) e.setAttribute('href', m.l);
        (k ? pile[k - 1].el : el).appendChild(e);
        pile.push({ cle: voulu[k], el: e });
      }
      (pile.length ? pile[pile.length - 1].el : el).appendChild(m.br ? document.createElement('br') : document.createTextNode(m.t));
    });
    if (!el.firstChild || (el.lastChild.nodeName === 'BR' && !liste.some(function (m) { return !m.br; }) && el.childNodes.length > 1)) { vider(el); el.appendChild(document.createElement('br')); }
  }
  function longueur(morceaux) { return morceaux.reduce(function (n, m) { return n + m.t.length; }, 0); }
  function texteDe(morceaux) { return morceaux.map(function (m) { return m.t; }).join(''); }
  function couper(morceaux, de, a) {
    var out = [], p = 0;
    morceaux.forEach(function (m) {
      var x = Math.max(de - p, 0), y = Math.min(a - p, m.t.length);
      if (y > x) out.push({ t: m.t.slice(x, y), g: m.g, i: m.i, l: m.l, br: m.br });
      p += m.t.length;
    });
    return out;
  }
  /* Les titres sont déjà en gras (et les sous-parties en italique) sur le site : inutile de l'ajouter. */
  function pourBloc(morceaux, tag) {
    return morceaux.map(function (m) {
      return { t: m.t, br: m.br, l: m.l, g: /^h[23]$/i.test(tag) ? false : m.g, i: /^h3$/i.test(tag) ? false : m.i };
    });
  }

  /* ---------------------------------------------------------------- collage */

  /* Texte venu d'ailleurs (Word, Google Docs, Pages, site web, e-mail…) : on ne garde que la structure
     (titres, paragraphes, listes) et le gras, l'italique et les liens. Polices, tailles, couleurs,
     alignements et interlignes d'origine sont abandonnés. */
  var BLOC_COLLE = /^(P|DIV|H[1-6]|LI|UL|OL|DL|DT|DD|BLOCKQUOTE|PRE|TABLE|TBODY|THEAD|TFOOT|TR|TD|TH|CAPTION|SECTION|ARTICLE|HEADER|FOOTER|MAIN|ASIDE|NAV|FIGURE|FIGCAPTION|ADDRESS|HR|FORM|FIELDSET|CENTER|DETAILS|SUMMARY)$/;
  var IGNORE_COLLE = /^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|TEMPLATE|NOSCRIPT|SVG|MATH|TITLE|META|LINK|IMG|PICTURE|VIDEO|AUDIO|CANVAS|BUTTON|INPUT|SELECT|TEXTAREA|HEAD)$/i;
  function lienColle(href) {
    href = (href || '').trim();
    var g = href.match(/^https?:\/\/(?:www\.)?google\.[a-z.]+\/url\?(?:[^#]*&)?(?:q|url)=([^&]+)/i);   // liens enrobés par Google
    if (g) { try { href = decodeURIComponent(g[1]); } catch (e) {} }
    return /^https?:\/\/[^\s]+$/i.test(href) ? href : (/^[\p{L}\p{N}-]+$/u.test(href) ? href : null);
  }
  function texteColle(s) {
    return s.replace(/[​-‍⁠﻿­]/g, '').replace(/[ \t\r\n\f]+/g, ' ')
      .replace(/(^|[^«\d])[  ](?![:;!?»%€\d])/g, '$1 ');   // espaces insécables gardés seulement là où le français les veut
  }
  function blocsColles(racine) {
    var blocs = [], tampon = null;
    function fermer() {
      if (!tampon) return;
      var b = tampon; tampon = null;
      // deux retours à la ligne de suite : nouveau paragraphe
      var parts = [[]];
      b.morceaux.forEach(function (m, k) {
        if (m.br && b.morceaux[k + 1] && b.morceaux[k + 1].br) { parts.push([]); return; }
        var p = parts[parts.length - 1];
        if (m.br && !p.length) return;
        p.push(m);
      });
      parts.forEach(function (p) {
        // espaces superflus : en début et fin de bloc, doublés, ou autour d'un retour à la ligne
        var avant = ' ';
        p.forEach(function (m) {
          if (m.br) { avant = ' '; return; }
          m.t = m.t.replace(/ +/g, ' ');
          if (avant === ' ') m.t = m.t.replace(/^ /, '');
          if (m.t) avant = m.t.slice(-1);
        });
        p = p.filter(function (m) { return m.t; });
        while (p.length && (p[p.length - 1].br || !(p[p.length - 1].t = p[p.length - 1].t.replace(/ +$/, '')))) p.pop();
        if (!texteDe(p).trim()) return;
        blocs.push({ tag: b.tag, morceaux: pourBloc(p, b.tag) });
      });
    }
    function ouvrir(tag) { fermer(); tampon = { tag: tag, morceaux: [] }; }
    function parcourir(n, e) {
      n.childNodes.forEach(function (c) {
        if (c.nodeType === 3) {
          var s = texteColle(c.nodeValue);
          if (!s) return;
          if (!tampon) { if (!s.trim()) return; tampon = { tag: e.tag, morceaux: [] }; }
          tampon.morceaux.push({ t: s, g: e.g, i: e.i, l: e.l });
          return;
        }
        if (c.nodeType !== 1 || IGNORE_COLLE.test(c.tagName)) return;
        var t = c.tagName.toUpperCase();
        var style = (c.getAttribute('style') || '').toLowerCase(), classe = c.getAttribute('class') || '';
        if (/mso-list:\s*ignore|display:\s*none/.test(style)) return;                 // puce dessinée par Word, texte caché
        if (t === 'BR') { if (tampon) tampon.morceaux.push({ t: '\n', br: true }); return; }
        var f = { tag: e.tag, g: e.g, i: e.i, l: e.l };
        var bloc = BLOC_COLLE.test(t);
        if (bloc) {
          if (/^H[12]$/.test(t) || /\bMso(Title|Heading[12])\b/i.test(classe)) f.tag = 'h2';
          else if (/^H[3-6]$/.test(t) || /\bMso(Subtitle|Heading[3-6])\b/i.test(classe)) f.tag = 'h3';
          else if (t === 'LI' || /mso-list:\s*l\d/.test(style) || /\bMsoListParagraph/i.test(classe)) f.tag = 'li';
          else if (t === 'TABLE' || t === 'UL' || t === 'OL') f.tag = 'p';
        }
        // le gras d'un bloc entier enrobant tout le document (Google Docs) est annulé par son style
        if (t === 'B' || t === 'STRONG') f.g = true;
        if (t === 'I' || t === 'EM' || t === 'CITE') f.i = true;
        var p = style.match(/(?:^|[;\s])font-weight:\s*([a-z0-9]+)/);
        if (p) f.g = /^(bold|bolder|[6-9]\d\d)$/.test(p[1]);
        var q = style.match(/(?:^|[;\s])font-style:\s*([a-z]+)/);
        if (q) f.i = /^(italic|oblique)$/.test(q[1]);
        if (t === 'A') f.l = lienColle(c.getAttribute('href'));
        if (!bloc) { parcourir(c, f); return; }
        ouvrir(f.tag);
        parcourir(c, f);
        fermer();
      });
    }
    parcourir(racine, { tag: 'p', g: false, i: false, l: null });
    fermer();
    return blocs;
  }
  function blocsTexte(texte) {
    var blocs = [], puce = /^\s*(?:[-–—*•·▪◦‣]|\d{1,2}[.)])\s+/;
    texte.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/).forEach(function (para) {
      var lignes = para.split('\n').filter(function (l) { return l.trim(); });
      var liste = lignes.length > 1 && lignes.every(function (l) { return puce.test(l); });
      (liste ? lignes.map(function (l) { return l.replace(puce, ''); }) : [lignes.join(' ')]).forEach(function (l) {
        l = texteColle(l).trim();
        if (l) blocs.push({ tag: liste ? 'li' : 'p', morceaux: [{ t: l, g: false, i: false, l: null }] });
      });
    });
    return blocs;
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

  /* ⌘Z hors d'un champ : Safari rouvrirait un onglet ou une page. On annule plutôt dans le dernier texte modifié. */
  var dernierEditeur = null;
  document.addEventListener('keydown', function (e) {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== 'z' || e.defaultPrevented) return;
    if (!dernierEditeur || !dernierEditeur.zone.isConnected || dernierEditeur.zone.closest('[hidden]')) return;
    if (e.target.closest && e.target.closest('input,textarea,select,dialog,[contenteditable]')) return;
    e.preventDefault();
    dernierEditeur.annuler(e.shiftKey ? 1 : -1);
  });

  function editeur(options) {
    var zone = h('div', { class: 'r-zone' + (options.sources ? ' r-zone--sources' : ''), contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': options.libelle, 'data-placeholder': options.placeholder || '' });
    var boutons = [], derniere = null, compose = false;

    /* ------------------------------------------------ structure et sélection */
    function feuilles() { return Array.prototype.slice.call(zone.querySelectorAll(FEUILLES)); }
    function feuilleDe(n) {
      while (n && n !== zone) { if (n.nodeType === 1 && /^(P|H2|H3|LI)$/.test(n.tagName)) return n; n = n.parentNode; }
      return null;
    }
    function marquerVide() {
      zone.classList.toggle('est-vide', !zone.textContent.trim() && !zone.querySelector('figure,li,h2,h3') && zone.children.length < 2);
    }
    /* Le texte est toujours dans un bloc (paragraphe, titre ou puce), sans style ajouté par le navigateur. */
    function ranger() {
      var s = window.getSelection(), n = s.rangeCount ? [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset] : null, touche = false;
      var p = null;
      Array.prototype.slice.call(zone.childNodes).forEach(function (c) {
        if (c.nodeType === 1 && /^(P|H2|H3|UL|FIGURE)$/.test(c.tagName)) { p = null; return; }
        if (c.nodeType === 3 && !c.nodeValue.trim() && !p) { if (zone.childNodes.length > 1) zone.removeChild(c); return; }
        touche = true;
        if (c.nodeType === 1 && /^(DIV|H1|H4|H5|H6|BLOCKQUOTE|PRE)$/.test(c.tagName)) {
          var q = document.createElement('p');
          while (c.firstChild) q.appendChild(c.firstChild);
          if (n) { if (n[0] === c) n[0] = q; if (n[2] === c) n[2] = q; }
          zone.replaceChild(q, c); p = null; return;
        }
        if (!p) { p = document.createElement('p'); zone.insertBefore(p, c); }
        p.appendChild(c);
      });
      if (!feuilles().length) {
        if (!zone.querySelector('figure')) vider(zone);   // sinon : un paragraphe où écrire, après l'image
        var v = document.createElement('p'); v.appendChild(document.createElement('br')); zone.appendChild(v);
        if (n && zone.contains(document.activeElement)) n = [v, 0, v, 0];
        touche = true;
      }
      if (touche && n && n[0] && zone.contains(n[0]) && zone.contains(n[2])) {
        try { s.setBaseAndExtent(n[0], Math.min(n[1], taille(n[0])), n[2], Math.min(n[3], taille(n[2]))); } catch (e) {}
      }
      // blocs sans aucun contenu laissés par Safari : impossibles à cliquer, ils ne feraient qu'ajouter du vide
      var ici = feuilleDe(s.focusNode);
      feuilles().forEach(function (f, k, tous) {
        if (f.firstChild) return;
        if (f !== ici && tous.length > 1) f.remove(); else f.appendChild(document.createElement('br'));
      });
      zone.querySelectorAll('ul').forEach(function (u) { if (!u.querySelector('li')) u.remove(); });
      var sales = feuilles().filter(function (f) { return f.hasAttribute('style') || f.querySelector('span,font,u,b,i,[style]'); });
      if (sales.length) {
        var pos = lirePosition();
        sales.forEach(function (f) { f.removeAttribute('style'); ecrireMorceaux(f, lireMorceaux(f)); });
        if (pos) poser(pos);
      }
      marquerVide();
    }
    function taille(n) { return n.nodeType === 3 ? n.nodeValue.length : n.childNodes.length; }
    /* Position dans le texte : numéro du bloc, puis nombre de caractères depuis son début. */
    function reperer(n, o, liste) {
      var f = feuilleDe(n);
      if (f) {
        var r = document.createRange();
        r.setStart(f, 0); r.setEnd(n, o);
        return { b: liste.indexOf(f), c: longueur(lireMorceaux(r.cloneContents())) };
      }
      var suivante = -1;
      for (var k = 0; k < liste.length && suivante < 0; k++) {
        var d = document.createRange(); d.setStart(n, o); d.collapse(true);
        if (d.comparePoint(liste[k], 0) >= 0) suivante = k;
      }
      return suivante >= 0 ? { b: suivante, c: 0 } : { b: liste.length - 1, c: longueur(lireMorceaux(liste[liste.length - 1])) };
    }
    function dansZone() {
      var s = window.getSelection();
      return s.rangeCount && zone.contains(s.getRangeAt(0).commonAncestorContainer) ? s.getRangeAt(0) : null;
    }
    function lirePosition() {
      var r = dansZone(), liste = feuilles();
      if (!r || !liste.length) return null;
      var de = reperer(r.startContainer, r.startOffset, liste), a = r.collapsed ? de : reperer(r.endContainer, r.endOffset, liste);
      // un triple clic déborde sur le début du bloc suivant : on l'ignore
      if (a.b > de.b && a.c === 0) a = { b: a.b - 1, c: longueur(lireMorceaux(liste[a.b - 1])) };
      return { de: de, a: a };
    }
    function point(f, c, fin) {
      var res = null, reste = c;
      (function chercher(n) {
        for (var k = 0; k < n.childNodes.length && !res; k++) {
          var e = n.childNodes[k];
          if (e.nodeType === 3) {
            var l = e.nodeValue.length;
            if (reste < l || (reste === l && fin)) { res = [e, reste]; return; }
            reste -= l;
          } else if (e.nodeName === 'BR') {
            if (reste === 0) { res = [n, k]; return; }
            reste--;
          } else chercher(e);
        }
      })(f);
      if (res) return res;
      var d = f;
      while (d.lastChild && d.lastChild.nodeName !== 'BR') d = d.lastChild;
      return [d, taille(d)];
    }
    function poser(pos) {
      var liste = feuilles(), x = liste[Math.min(pos.de.b, liste.length - 1)], y = liste[Math.min(pos.a.b, liste.length - 1)];
      if (!x || !y) return;
      var seul = pos.de.b === pos.a.b && pos.de.c === pos.a.c;
      var p = point(x, pos.de.c, seul), q = seul ? p : point(y, pos.a.c, true);
      window.getSelection().setBaseAndExtent(p[0], p[1], q[0], q[1]);
    }
    /* Morceaux de blocs couverts par la sélection. */
    function segments(pos) {
      var liste = feuilles();
      return liste.slice(pos.de.b, pos.a.b + 1).map(function (f, k) {
        var m = lireMorceaux(f);
        return { el: f, m: m, de: k === 0 ? pos.de.c : 0, a: pos.de.b + k === pos.a.b ? pos.a.c : longueur(m) };
      });
    }
    function vide(pos) { return pos.de.b === pos.a.b && pos.de.c === pos.a.c; }

    /* ------------------------------------------------ annuler / rétablir */
    var passe = [], rang = -1, frappe = 0;
    function noter(estFrappe) {
      var html = zone.innerHTML, d = passe[rang];
      if (d && d.html === html) { d.pos = lirePosition() || d.pos; return; }
      var etat = { html: html, noeuds: Array.prototype.map.call(zone.childNodes, function (n) { return n.cloneNode(true); }), pos: lirePosition(), n: zone.textContent.length };
      passe.length = rang + 1;
      var t = Date.now();
      // ce qui est tapé d'un trait forme une étape, mais de quelques mots au plus : annuler n'efface jamais tout un paragraphe
      var ecart = rang > 0 ? Math.abs(etat.n - passe[rang - 1].n) : 0;
      var groupe = estFrappe && frappe && t - frappe < 800 && rang > 0 && ecart <= 40 && !(ecart > 12 && /[\s\u00a0]$/.test(avantCurseur()));
      if (groupe) passe[rang] = etat;
      else { passe.push(etat); if (passe.length > 150) passe.shift(); }
      rang = passe.length - 1;
      frappe = estFrappe ? t : 0;
    }
    function avantCurseur() {
      var s = window.getSelection(), n = s.focusNode;
      return n && n.nodeType === 3 ? n.nodeValue.slice(0, s.focusOffset) : '';
    }
    function voyager(sens) {
      if (!passe[rang + sens]) return;
      rang += sens; frappe = 0;
      var e = passe[rang], autre = passe[rang - sens];
      vider(zone);
      e.noeuds.forEach(function (n) { zone.appendChild(n.cloneNode(true)); });
      marquerVide();
      var pos = e.pos || (autre && autre.pos);
      if (pos) poser(pos);
      options.surModif();
    }

    /* ------------------------------------------------ mise en forme */
    function permis(el, quoi) { return quoi === 'l' || !(el.tagName === 'H3' || (quoi === 'g' && el.tagName === 'H2')); }
    function porte(segs, test) {   // vrai si tout le texte sélectionné porte la mise en forme
      var trouve = false;
      return segs.every(function (s) {
        return couper(s.m, s.de, s.a).every(function (m) { if (!m.t.trim()) return true; trouve = true; return test(m); });
      }) && trouve;
    }
    function appliquer(segs, pos, modifier) {
      segs.forEach(function (s) {
        if (s.a <= s.de) return;
        var milieu = couper(s.m, s.de, s.a);
        milieu.forEach(modifier);
        ecrireMorceaux(s.el, couper(s.m, 0, s.de).concat(milieu, couper(s.m, s.a, longueur(s.m))));
      });
      poser(pos);
    }
    function basculer(quoi) {
      var pos = lirePosition();
      if (!pos) return;
      var segs = segments(pos).filter(function (s) { return permis(s.el, quoi); });
      if (!segs.length) return;
      if (vide(pos)) {   // curseur seul : s'applique à ce qui va être tapé
        document.execCommand('styleWithCSS', false, false);
        document.execCommand(quoi === 'g' ? 'bold' : 'italic');
        return;
      }
      var oui = !porte(segs, function (m) { return m[quoi]; });
      appliquer(segs, pos, function (m) { m[quoi] = oui; });
      noter();
    }
    function changerTag(el, tag) {
      var n = document.createElement(tag);
      ecrireMorceaux(n, pourBloc(lireMorceaux(el), tag));
      if (el.tagName !== 'LI') { el.parentNode.replaceChild(n, el); return n; }
      var ul = el.parentNode, suite = document.createElement('ul');
      while (el.nextSibling) suite.appendChild(el.nextSibling);
      ul.parentNode.insertBefore(n, ul.nextSibling);
      if (suite.querySelector('li')) n.parentNode.insertBefore(suite, n.nextSibling);
      el.remove();
      if (!ul.querySelector('li')) ul.remove();
      return n;
    }
    function enListe(el) {
      if (el.tagName === 'LI') return;
      var li = document.createElement('li'), ul = document.createElement('ul');
      ecrireMorceaux(li, lireMorceaux(el));
      ul.appendChild(li);
      el.parentNode.replaceChild(ul, el);
    }
    function souderListes() {
      Array.prototype.slice.call(zone.children).forEach(function (u) {
        var avant = u.previousElementSibling;
        if (u.tagName !== 'UL' || !avant || avant.tagName !== 'UL') return;
        while (u.firstChild) avant.appendChild(u.firstChild);
        u.remove();
      });
    }
    function bloc(tag) {
      var pos = lirePosition();
      if (!pos) return;
      var segs = segments(pos), deja = segs.every(function (s) { return s.el.tagName.toLowerCase() === tag; });
      if (deja && tag === 'p') return;
      var cible = deja ? 'p' : tag;   // recliquer sur un bouton allumé revient au texte courant
      segs.forEach(function (s) { if (cible === 'li') enListe(s.el); else if (s.el.tagName.toLowerCase() !== cible) changerTag(s.el, cible); });
      souderListes();
      poser(pos);
      marquerVide();
      noter();
    }

    /* ------------------------------------------------ liens */
    function lienSous(pos) {
      if (!pos) return null;
      var segs = segments(pos);
      if (!vide(pos)) return porte(segs, function (m) { return m.l; }) ? couper(segs[0].m, segs[0].de, segs[0].a).filter(function (m) { return m.l; })[0].l : null;
      var p = 0, l = null;
      segs[0].m.forEach(function (m) { if (m.l && pos.de.c >= p && pos.de.c <= p + m.t.length) l = l || m.l; p += m.t.length; });
      return l;
    }
    /* Curseur posé dans un lien : on travaille sur le lien entier. */
    function etendreAuLien(pos, lien) {
      if (!vide(pos)) return pos;
      var m = segments(pos)[0].m, p = 0, blocs = [];
      m.forEach(function (x) { if (x.l === lien) { var d = blocs[blocs.length - 1]; if (d && d[1] === p) d[1] += x.t.length; else blocs.push([p, p + x.t.length]); } p += x.t.length; });
      var z = blocs.filter(function (b) { return pos.de.c >= b[0] && pos.de.c <= b[1]; })[0];
      return z ? { de: { b: pos.de.b, c: z[0] }, a: { b: pos.de.b, c: z[1] } } : pos;
    }
    function lier() {
      var pos = lirePosition();
      if (!pos) { toast('Place d’abord le curseur dans le texte.', true); return; }
      var lien = lienSous(pos);
      if (lien) pos = etendreAuLien(pos, lien);
      var nouveau = vide(pos);
      var choisi = segments(pos).map(function (s) { return texteDe(couper(s.m, s.de, s.a)); }).join(' ');
      var champs = [{ cle: 'url', libelle: 'Adresse du lien', valeur: lien || 'https://', type: 'url', placeholder: 'https://…' }];
      if (nouveau) champs.push({ cle: 'texte', libelle: 'Texte affiché', placeholder: 'ex. : selon Le Monde' });
      dialogue({
        titre: lien ? 'Modifier le lien' : 'Ajouter un lien',
        texte: nouveau ? null : 'Sur le texte : « ' + choisi.slice(0, 80) + (choisi.length > 80 ? '…' : '') + ' »',
        champs: champs, ok: lien ? 'Enregistrer' : 'Ajouter le lien', autre: lien ? 'Retirer le lien' : null,
        valider: function (v) {
          if (v.url !== lien && !/^https?:\/\/[^\s.]+\.[^\s]+$/i.test(v.url)) return 'L’adresse doit commencer par https:// (ex. : https://www.vie-publique.fr/…).';
          if (nouveau && !v.texte) return 'Indique le texte sur lequel cliquer.';
          return null;
        }
      }).then(function (r) {
        zone.focus();
        poser(pos);
        if (r.ok !== 'autre' && r.ok !== true) return;
        if (nouveau) inserer([{ tag: 'p', morceaux: [{ t: r.valeurs.texte, g: false, i: false, l: r.valeurs.url }] }]);
        else { appliquer(segments(pos), pos, function (m) { m.l = r.ok === 'autre' ? null : r.valeurs.url; }); noter(); }
        majEtat();
        options.surModif();
      });
    }

    /* ------------------------------------------------ images dans le texte */
    function figuresAjoutees() { return zone.querySelectorAll('figure.r-figure'); }
    function placerImage(fichier) {
      if (figuresAjoutees().length >= IMAGES_MAX) { toast(IMAGES_MAX + ' images au maximum dans le texte.', true); return; }
      var pos = lirePosition() || derniere;
      dialogueImage(null, fichier).then(function (x) {
        zone.focus();
        if (pos) poser(pos);
        if (!x) return;
        if (x.nouvelle) options.images.ajouter(x.chemin, x.nouvelle);
        ranger();
        var liste = feuilles(), f = liste[pos ? Math.min(pos.de.b, liste.length - 1) : liste.length - 1];
        var repere = f.tagName === 'LI' ? f.parentNode : f, fig = creerFigure(ecrireFigure(x), options.images);
        // après le paragraphe du curseur ; un paragraphe vide est remplacé
        zone.insertBefore(fig, repere.nextSibling);
        if (f.tagName === 'P' && !f.textContent.trim()) f.remove();
        var suite = fig.nextElementSibling;
        if (!suite || suite.tagName === 'FIGURE') { suite = document.createElement('p'); suite.appendChild(document.createElement('br')); zone.insertBefore(suite, fig.nextSibling); }
        var apres = feuilleDe(suite) || suite.querySelector('li'), b = feuilles().indexOf(apres);
        poser({ de: { b: b, c: 0 }, a: { b: b, c: 0 } });
        marquerVide(); noter(); majEtat(); options.surModif();
        fig.scrollIntoView({ block: 'center' });
        if (options.images.premierOccupe && Array.prototype.filter.call(zone.children, function (e) { return e.textContent.trim(); })[1] === fig)
          toast('L’image principale s’affiche déjà après le premier paragraphe : descends celle-ci avec ↓.', true);
      });
    }
    zone.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.r-figure__outils button');
      if (!b) return;
      e.preventDefault();
      var fig = b.closest('figure'), action = b.getAttribute('data-action');
      if (action === 'modifier') {
        dialogueImage(lireFigure(fig.getAttribute('data-figure')), null, options.images).then(function (x) {
          if (!x || !fig.isConnected) return;
          if (x.nouvelle) options.images.ajouter(x.chemin, x.nouvelle);
          zone.replaceChild(creerFigure(ecrireFigure(x), options.images), fig);
          noter(); options.surModif();
        });
        return;
      }
      if (action === 'retirer') { fig.remove(); ranger(); toast('Image retirée. ⌘Z pour annuler.'); }
      else {
        var voisin = action === 'monter' ? fig.previousElementSibling : fig.nextElementSibling;
        if (!voisin) return;
        zone.insertBefore(fig, action === 'monter' ? voisin : voisin.nextSibling);
        fig.scrollIntoView({ block: 'center' });
        b.focus({ preventScroll: true });
      }
      dernierEditeur = moi;
      noter(); majEtat(); options.surModif();
    });

    /* ------------------------------------------------ insertion et copie */
    function inserer(blocs) {
      if (!blocs.length) return;
      var r = dansZone();
      if (r && !r.collapsed) { document.execCommand('delete'); }
      ranger();
      var pos = lirePosition(), liste = feuilles();
      if (!pos) { var d = liste.length - 1; pos = { de: { b: d, c: longueur(lireMorceaux(liste[d])) } }; }
      var el = liste[pos.de.b], tag = el.tagName.toLowerCase(), m = lireMorceaux(el), total = longueur(m);
      var avant = couper(m, 0, pos.de.c), apres = couper(m, pos.de.c, total);
      if (!texteDe(avant).trim()) avant = [];
      if (!texteDe(apres).trim()) apres = [];
      if (options.sources) blocs.forEach(function (b) { b.tag = 'p'; });
      else if (tag === 'li') blocs.forEach(function (b) { b.tag = 'li'; });
      // une seule ligne : elle s'insère dans le texte, sans changer de bloc
      if (blocs.length === 1 && (blocs[0].tag === 'p' || blocs[0].tag === tag)) {
        ecrireMorceaux(el, avant.concat(pourBloc(blocs[0].morceaux, tag), apres));
        var c = longueur(avant) + longueur(blocs[0].morceaux);
        poser({ de: { b: pos.de.b, c: c }, a: { b: pos.de.b, c: c } });
      } else {
        var premier = blocs[0], dernier = blocs[blocs.length - 1], fin;
        if (avant.length && premier.tag === 'p' && tag !== 'li') { premier.morceaux = avant.concat(premier.morceaux); premier.tag = tag; avant = []; }
        fin = longueur(dernier.morceaux);
        if (apres.length && dernier.tag === 'p' && tag === 'p') { dernier.morceaux = dernier.morceaux.concat(apres); apres = []; }
        var suite = [];
        if (avant.length) suite.push({ tag: tag, morceaux: avant });
        var cible = pos.de.b + suite.length + blocs.length - 1;
        suite = suite.concat(blocs);
        if (apres.length) suite.push({ tag: tag, morceaux: apres });
        var repere = el;
        suite.forEach(function (b) {
          var n = document.createElement(b.tag);
          ecrireMorceaux(n, pourBloc(b.morceaux, b.tag));
          if (b.tag === 'li' && tag !== 'li') { var u = document.createElement('ul'); u.appendChild(n); n = u; }
          repere.parentNode.insertBefore(n, repere.nextSibling);
          repere = n;
        });
        el.remove();
        souderListes();
        poser({ de: { b: cible, c: fin }, a: { b: cible, c: fin } });
      }
      marquerVide();
      noter();
      var s = window.getSelection();
      var vu = s.rangeCount && feuilleDe(s.focusNode);
      if (vu && vu.getBoundingClientRect().bottom > window.innerHeight - 120) vu.scrollIntoView({ block: 'center' });
    }
    function copier(e, coupe) {
      var pos = lirePosition();
      if (!pos || vide(pos)) return;
      var boite = document.createElement('div'), textes = [], ul = null;
      segments(pos).forEach(function (s, k, tous) {
        var tag = tous.length === 1 ? 'span' : s.el.tagName.toLowerCase(), n = document.createElement(tag), m = couper(s.m, s.de, s.a);
        ecrireMorceaux(n, m);
        textes.push(texteDe(m));
        if (tag === 'li') { if (!ul) { ul = document.createElement('ul'); boite.appendChild(ul); } ul.appendChild(n); } else { ul = null; boite.appendChild(n); }
      });
      e.preventDefault();
      e.clipboardData.setData('text/html', boite.innerHTML);
      e.clipboardData.setData('text/plain', textes.join('\n\n'));
      if (coupe) { document.execCommand('delete'); ranger(); noter(); options.surModif(); }
    }

    /* ------------------------------------------------ barre d'outils */
    function outil(texte, titre, action, classe, etat, possible) {
      var b = h('button', { type: 'button', class: 'r-outil' + (classe ? ' ' + classe : ''), title: titre, 'aria-pressed': 'false', onmousedown: function (e) { e.preventDefault(); }, onclick: function () {
        if (b.getAttribute('aria-disabled') === 'true') return;
        if (!dansZone()) { zone.focus(); if (derniere) poser(derniere); }
        action(); majEtat(); options.surModif();
      } }, texte);
      if (!etat) b.removeAttribute('aria-pressed');
      b._etat = etat; b._possible = possible;
      boutons.push(b);
      return b;
    }
    function majEtat() {
      var pos = lirePosition();
      if (pos) { derniere = pos; dernierEditeur = moi; }
      var segs = pos ? segments(pos) : [];
      boutons.forEach(function (b) {
        if (b._etat) b.setAttribute('aria-pressed', pos && b._etat(segs, pos) ? 'true' : 'false');
        if (b._possible) b.setAttribute('aria-disabled', b._possible(segs, pos) ? 'false' : 'true');
      });
    }
    function estBloc(tag) { return function (segs) { return segs.every(function (s) { return s.el.tagName === tag; }); }; }
    function estStyle(quoi, commande) {
      return function (segs, pos) {
        var s = segs.filter(function (x) { return permis(x.el, quoi); });
        if (!s.length) return false;
        return vide(pos) ? document.queryCommandState(commande) : porte(s, function (m) { return m[quoi]; });
      };
    }
    function stylePossible(quoi) { return function (segs) { return !segs.length || segs.some(function (s) { return permis(s.el, quoi); }); }; }
    var barre = h('div', { class: 'r-barre', role: 'toolbar', 'aria-label': 'Mise en forme' });
    if (!options.sources) {
      ajouter(barre, [
        outil('Titre', 'Titre de section', function () { bloc('h2'); }, null, estBloc('H2')),
        outil('Partie', 'Sous-partie', function () { bloc('h3'); }, null, estBloc('H3')),
        outil('Corps', 'Texte courant', function () { bloc('p'); }, null, estBloc('P')),
        h('span', { class: 'r-sep' })
      ]);
    }
    ajouter(barre, [
      outil('G', 'Gras (⌘B)', function () { basculer('g'); }, 'r-outil--g', estStyle('g', 'bold'), stylePossible('g')),
      outil('I', 'Italique (⌘I)', function () { basculer('i'); }, 'r-outil--i', estStyle('i', 'italic'), stylePossible('i'))
    ]);
    if (!options.sources) {
      ajouter(barre, outil('• Liste', 'Liste à puces', function () { bloc('li'); }, null, estBloc('LI')));
    }
    ajouter(barre, [
      h('span', { class: 'r-sep' }),
      outil('Lien', 'Ajouter ou modifier un lien', lier, null, function (segs, pos) { return !!lienSous(pos); }),
      options.images ? outil('Image', 'Ajouter une image dans le texte', function () { placerImage(); }) : null
    ]);
    if (!options.sources) ajouter(barre, [
      h('span', { class: 'r-sep' }),
      outil('↶', 'Annuler (⌘Z)', function () { voyager(-1); }, null, null, function () { return rang > 0; }),
      outil('↷', 'Rétablir (⇧⌘Z)', function () { voyager(1); }, null, null, function () { return rang < passe.length - 1; })
    ]);

    /* ------------------------------------------------ évènements */
    zone.addEventListener('paste', function (e) {
      e.preventDefault();
      var html = e.clipboardData.getData('text/html'), blocs = [];
      var colle = options.images && !e.clipboardData.getData('text/plain') && Array.prototype.filter.call(e.clipboardData.files || [], function (f) { return /^image\//.test(f.type); })[0];
      if (colle) { placerImage(colle); return; }
      if (html) blocs = blocsColles(new DOMParser().parseFromString(html, 'text/html').body);
      if (!blocs.length) blocs = blocsTexte(e.clipboardData.getData('text/plain'));
      inserer(blocs);
      majEtat();
      options.surModif();
    });
    zone.addEventListener('copy', function (e) { copier(e, false); });
    zone.addEventListener('cut', function (e) { copier(e, true); });
    zone.addEventListener('drop', function (e) { e.preventDefault(); });
    function raccourci(action) { action(); majEtat(); options.surModif(); }
    zone.addEventListener('keydown', function (e) {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      var k = e.key.toLowerCase();
      if (k === 'b') raccourci(function () { basculer('g'); });
      else if (k === 'i') raccourci(function () { basculer('i'); });
      else if (k === 'z') raccourci(function () { voyager(e.shiftKey ? 1 : -1); });
      else if (k === 'y') raccourci(function () { voyager(1); });
      else if (k !== 'u') return;   // pas de souligné dans les articles
      e.preventDefault();
    });
    /* Effacer juste après ou juste avant une image : seule l'image part, le texte voisin ne bouge pas. */
    zone.addEventListener('beforeinput', function (e) {
      var sens = /^delete.*Backward$/.test(e.inputType) ? -1 : /^delete.*Forward$/.test(e.inputType) ? 1 : 0;
      var pos = sens && lirePosition();
      if (!pos || !vide(pos)) return;
      var f = feuilles()[pos.de.b];
      if (sens < 0 ? pos.de.c > 0 : pos.de.c < longueur(lireMorceaux(f)) && f.textContent) return;
      if (f.tagName === 'LI' && (sens < 0 ? f.previousElementSibling : f.nextElementSibling)) return;
      var haut = f.tagName === 'LI' ? f.parentNode : f, voisin = sens < 0 ? haut.previousElementSibling : haut.nextElementSibling;
      if (!voisin || voisin.tagName !== 'FIGURE') return;
      e.preventDefault();
      if (!voisin.classList.contains('r-figure')) return;   // image d'origine d'un ancien article : jamais effacée
      voisin.remove();
      poser(pos); noter(); majEtat(); options.surModif();
      toast('Image retirée. ⌘Z pour annuler.');
    });
    zone.addEventListener('beforeinput', function (e) {   // menus « Édition » et « Format » du navigateur, clavier du téléphone
      var a = { historyUndo: function () { voyager(-1); }, historyRedo: function () { voyager(1); }, formatUnderline: function () {} }[e.inputType];
      if (!a) return;
      e.preventDefault();
      raccourci(a);
    });
    zone.addEventListener('compositionstart', function () { compose = true; });
    zone.addEventListener('compositionend', function () { compose = false; ranger(); noter(true); majEtat(); options.surModif(); });
    zone.addEventListener('input', function (e) {
      if (!compose && !e.isComposing) {
        ranger();
        // après un titre, la touche Entrée revient au texte courant
        var pos = lirePosition(), f = pos && feuilles()[pos.de.b];
        if (e.inputType === 'insertParagraph' && f && /^H[23]$/.test(f.tagName) && !f.textContent.trim()) { changerTag(f, 'p'); poser(pos); }
        // tout a été effacé : on repart sur du texte courant
        var restes = feuilles();
        if (/^delete/.test(e.inputType || '') && restes.length === 1 && restes[0].tagName !== 'P' && !zone.textContent.trim() && !zone.querySelector('figure')) { changerTag(restes[0], 'p'); poser({ de: { b: 0, c: 0 }, a: { b: 0, c: 0 } }); }
        noter(/^insertText|^deleteContent/.test(e.inputType || ''));
        majEtat();
      }
      options.surModif();
    });
    var moi = { annuler: function (sens) { raccourci(function () { voyager(sens); }); }, zone: zone };
    zone.addEventListener('focus', function () { document.execCommand('defaultParagraphSeparator', false, 'p'); });
    /* souris, clavier, doigt : les boutons suivent toujours la sélection */
    var pose = false;
    document.addEventListener('selectionchange', function suivre() {
      if (zone.isConnected) pose = true;
      else if (pose) { document.removeEventListener('selectionchange', suivre); return; }
      if (zone.isConnected && !compose) majEtat();
    });

    /* la barre se détache quand on descend dans le texte */
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (l) {
        var x = l[l.length - 1];
        barre.classList.toggle('est-detachee', x.intersectionRatio < 1 && x.boundingClientRect.top < 40);
      }, { rootMargin: '-11px 0px 0px 0px', threshold: [0, 0.5, 1] }).observe(barre);
    }

    return {
      element: h('div', { class: 'r-editeur' }, barre, zone),
      zone: zone,
      html: function () {
        var html = blocsVersHtml(nettoyerVersBlocs(zone, options.sources ? { ul: false } : null), options.sources ? '        ' : '      ');
        return options.sources ? html.split('\n\n').join('\n') : html;
      },
      charger: function (html) {
        htmlVersZone(html || '', zone, options.images, options.images && options.images.premiereFigee);
        ranger();
        passe = []; rang = -1; derniere = null;
        noter();
      }
    };
  }

  /* ================================================================ image */

  var IMAGES_MAX = 4;   // images ajoutées dans le texte d'un article

  /* Image du texte : mêmes obligations que l'image principale (description et crédit).
     actuelle : { chemin, alt, credit } pour une modification. Renvoie { chemin, alt, credit, nouvelle } ou null. */
  function dialogueImage(actuelle, fichierInitial, images) {
    var nouvelle = null, choisi = null, encours = null, la = actuelle && images.connue(actuelle.chemin);
    var apercu = h('div', { class: 'r-image__apercu r-image__apercu--texte' }, la ? h('img', { src: images.url(actuelle.chemin), alt: '' }) : 'Aucune image');
    var entree = h('input', { type: 'file', id: 'r-fichier-texte', class: 'r-fichier__input', accept: 'image/jpeg,image/png,image/webp,image/avif' });
    var nom = h('span', { class: 'r-fichier__nom', text: la ? 'Image actuelle' : 'Aucune image choisie' });
    var info = h('p', { class: 'r-aide', 'aria-live': 'polite' });
    var cadrage = h('select', null, [['entiere', 'Image entière'], ['haut', 'Recadrée en 4:3, haut'], ['centre', 'Recadrée en 4:3, centre'], ['bas', 'Recadrée en 4:3, bas']].map(function (c) { return h('option', { value: c[0] }, c[1]); }));
    var blocCadrage = champ('Cadrage', cadrage);
    blocCadrage.hidden = true;
    function charger() {
      if (!choisi) return;
      var moi = encours = traiterImage(choisi, cadrage.value, { largeur: 1480, hauteur: 2000, qualite: 0.88 }).then(function (r) {
        if (moi !== encours) return;
        nouvelle = r; encours = null;
        vider(apercu).appendChild(h('img', { src: r.url, alt: '' }));
        nom.textContent = choisi.name;
        blocCadrage.hidden = false;
        info.textContent = r.largeur + '×' + r.hauteur + ' pixels.' + (r.largeur < 740 ? ' ⚠️ Image petite : elle risque d’être floue dans l’article.' : '');
      }).catch(function (e) { if (moi !== encours) return; encours = null; info.textContent = e.message; entree.value = ''; choisi = null; });
    }
    entree.addEventListener('change', function () { if (entree.files[0]) { choisi = entree.files[0]; charger(); } });
    cadrage.addEventListener('change', charger);
    if (fichierInitial) { choisi = fichierInitial; charger(); }
    return dialogue({
      titre: actuelle ? 'Modifier l’image' : 'Ajouter une image dans le texte',
      texte: actuelle ? null : 'Elle se place après le paragraphe où se trouve le curseur.',
      contenu: h('div', { class: 'u-pile' }, apercu,
        h('div', { class: 'r-fichier' }, entree, h('label', { class: 'r-btn r-btn--clair', for: 'r-fichier-texte' }, la ? 'Changer l’image' : 'Choisir une image'), nom),
        h('small', { class: 'r-aide', text: 'JPEG, PNG, WebP ou AVIF, 10 Mo maximum.' }), info, blocCadrage),
      champs: [
        { cle: 'alt', libelle: 'Description de l’image (obligatoire)', valeur: actuelle ? actuelle.alt : '', max: 200, correcteur: true, aide: 'Ce que montre l’image, pour les personnes malvoyantes et pour Google.' },
        { cle: 'credit', libelle: 'Crédit (obligatoire)', valeur: actuelle ? actuelle.credit : '© ', max: 160, aide: 'Ex. : © AFP, © Wikimedia Commons, © IMAGE GÉNÉRÉE PAR IA.' }
      ],
      ok: actuelle ? 'Enregistrer' : 'Ajouter l’image',
      valider: function (v) {
        if (encours) return 'L’image est en cours de préparation. Réessaie dans un instant.';
        if (!nouvelle && !la) return 'Choisis une image.';
        if (!v.alt) return 'Décris l’image (texte alternatif) : c’est obligatoire pour l’accessibilité et Google.';
        if (v.credit.replace(/©/g, '').trim().length < 2) return 'Indique le crédit de l’image (ex. « © AFP »).';
        return null;
      }
    }).then(function (r) {
      if (r.ok !== true) return null;
      var base = ascii(slugifier(r.valeurs.alt)).slice(0, 50).replace(/^-+|-+$/g, '') || 'image';
      return { alt: r.valeurs.alt, credit: r.valeurs.credit, nouvelle: nouvelle,
        chemin: nouvelle ? 'assets/img/articles/' + base + '-' + Date.now().toString(36) + '.jpg' : actuelle.chemin };
    });
  }
  /* Images du texte citées dans un article. */
  function imagesDuTexte(html) {
    return ((html || '').match(/<img src="\.\.\/assets\/img\/articles\/[^"]+"/g) || []).map(function (x) { return x.slice(13, -1); });
  }
  /* Adresse d'affichage : sur le site si l'image y est déjà, sinon sur le brouillon (dépôt public). */
  function urlImageDe(chemin, branche) {
    return branche && cache.chemins && !cache.chemins[chemin] ? BRUT + branche + '/' + chemin : urlImage(chemin);
  }

  /* options : { largeur, hauteur, qualite } ; cadrage « entiere » : proportions d'origine gardées */
  function traiterImage(fichier, cadrage, options) {
    var o = options || { largeur: 1600, hauteur: 1600, qualite: 0.92 };
    return new Promise(function (ok, ko) {
      if (!/^image\/(jpeg|png|webp|avif|gif)$/.test(fichier.type)) return ko(new Error('Format d’image non accepté (JPEG, PNG, WebP ou AVIF).'));
      if (fichier.size > 10 * 1024 * 1024) return ko(new Error('Image trop lourde : 10 Mo maximum. Réduis-la ou choisis-en une autre.'));
      var url = URL.createObjectURL(fichier);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, hh = img.naturalHeight, ratio = cadrage === 'entiere' ? w / hh : 4 / 3;
        var sw = w, sh = Math.round(w / ratio);
        if (sh > hh) { sh = hh; sw = Math.round(hh * ratio); }
        var sx = Math.round((w - sw) / 2);
        var sy = cadrage === 'haut' ? 0 : cadrage === 'bas' ? hh - sh : Math.round((hh - sh) / 2);
        var lw = Math.round(Math.min(o.largeur, sw, o.hauteur * ratio)), lh = Math.max(1, Math.round(lw / ratio));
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
        }, 'image/jpeg', o.qualite);   // original soigné : la version légère (WebP) est créée à la mise en ligne
      };
      img.onerror = function () { URL.revokeObjectURL(url); ko(new Error('Image illisible.')); };
      img.src = url;
    });
  }

  /* ================================================================ rendu (aperçu identique au site) */

  /* L'aperçu ne peut exécuter aucun script ; seuls ses liens peuvent ouvrir un nouvel onglet. */
  var BAC = 'allow-same-origin allow-popups allow-popups-to-escape-sandbox';

  /* urlDe(chemin) : adresse d'une image pas encore en ligne, ou rien */
  function rendreArticle(a, gabarit, urlDe) {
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
    if (a.video) {
      var parts = corps.split('\n\n'), titres = [];
      parts.forEach(function (x, i) { if (/^\s*<h2>/.test(x)) titres.push(i); });
      parts.splice(titres.length > 1 ? titres[1] : parts.length, 0, '<figure class="article-video"><a class="shorts__item article-video__lire" href="https://www.youtube.com/shorts/' + esc(a.video.id) + '"><span class="shorts__play"></span></a><figcaption>En vidéo : ' + escTexte(texteBrut(a.video.titre)) + '</figcaption></figure>');
      corps = parts.join('\n\n');
    }
    if (a.sources) corps += '\n      <div class="article__sources"><details><summary>Sources</summary>\n' + a.sources.replace(/^\s*<p>\s*<strong>\s*Sources\s*:?\s*<\/strong>\s*:?\s*<\/p>\n?/, '') + '\n      </details></div>';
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
      var u = attr === 'src' && urlDe && urlDe(p);
      if (u) return 'src="' + esc(u) + '"';
      return attr + '="' + new URL('../' + p, base).href + '"';
    });
    /* liens de l'aperçu : adresse complète, ouverts dans un nouvel onglet */
    page = page.replace(/<a ([^>]*?)href="([^"]*)"([^>]*)>/g, function (m, avant, adresse, apres) {
      if (/^#/.test(adresse)) return m;
      var complete;
      try { complete = new URL(adresse.replace(/&amp;/g, '&'), base).href; } catch (e) { return m; }
      if (!/^(https?|mailto):/.test(complete)) return m;
      return '<a ' + (avant + apres).replace(/\s*(target|rel)="[^"]*"/g, '') + ' href="' + esc(complete) + '" target="_blank" rel="noopener noreferrer">';
    });
    return page.replace(/<script[\s\S]*?<\/script>/g, '');
  }

  /* ================================================================ connexion */

  function ecranConnexion(titre, texte, contenu) {
    document.getElementById('nav').hidden = true;
    afficher(h('div', { class: 'r-connexion' }, h('div', { class: 'r-carte' }, h('h1', { text: titre }), h('p', { text: texte }), contenu)));
  }
  function caseAfficher() {
    var champs = Array.prototype.slice.call(arguments);
    return h('label', { class: 'r-case r-case--petite' }, h('input', { type: 'checkbox', onchange: function (e) { champs.forEach(function (c) { c.type = e.target.checked ? 'text' : 'password'; }); } }), 'Afficher le mot de passe');
  }
  function champCode() {
    return h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '9', required: true, spellcheck: 'false' });
  }
  function formulaireSimple(bouton, envoi) {
    var err = h('p', { class: 'r-erreur', role: 'alert' });
    var enfants = Array.prototype.slice.call(arguments, 2);
    return h('form', { onsubmit: function (e) {
      e.preventDefault();
      err.textContent = '';
      occupe(bouton, envoi().catch(function (x) { err.textContent = x.message; }));
    } }, enfants, err, bouton);
  }
  function entrer(r) {
    var c = r.compte;
    session = { compte: c.id, nom: c.nom, role: c.role, auteur: c.auteur, email: c.email };
    dernierGeste = Date.now();
    return chargerEquipe(true).then(function () { route(); });
  }

  function vueConnexion(message) {
    var id = h('input', { type: 'email', name: 'username', autocomplete: 'username', required: true, autocapitalize: 'none', spellcheck: 'false' });
    var mdp = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
    ecranConnexion('Espace rédaction', message || 'Connecte-toi avec ton adresse e-mail et ton mot de passe.', [
      formulaireSimple(h('button', { type: 'submit', class: 'r-btn' }, 'Se connecter'), function () {
        return api('connexion', { email: normaliserEmail(id.value), mdp: mdp.value }).then(function (r) {
          if (r.compte) return entrer(r);
          vueCode(r.defi, r.vers);
        });
      }, champ('Adresse e-mail', id), champ('Mot de passe', mdp), caseAfficher(mdp))]);
    id.focus();
  }

  function vueCode(defi, vers) {
    var code = champCode();
    var retenir = h('input', { type: 'checkbox' });
    ecranConnexion('Vérifie tes e-mails', 'Un code à 6 chiffres vient d’être envoyé à ' + vers + '. Il est valable 10 minutes.', [
      formulaireSimple(h('button', { type: 'submit', class: 'r-btn' }, 'Valider'), function () {
        return api('code', { defi: defi, code: code.value, retenir: retenir.checked }).then(entrer);
      }, champ('Code reçu par e-mail', code, 'Rien reçu ? Regarde dans les courriers indésirables.'),
        h('label', { class: 'r-case r-case--petite' }, retenir, 'Ne plus demander de code sur cet appareil pendant 30 jours')),
      h('p', { class: 'r-aide u-mt16' }, h('button', { type: 'button', class: 'r-btn r-btn--clair', onclick: function () { vueConnexion(); } }, 'Recommencer'))]);
    code.focus();
  }

  /* Accessible seulement avec le lien personnel envoyé par un administrateur. */
  function vueMotDePasse(jeton) {
    var retour = h('p', { class: 'r-aide u-mt16' }, h('a', { href: '#/' }, session ? '← Revenir à l’espace rédaction' : '← Revenir à la connexion'));
    /* un lien déjà utilisé ou périmé est annoncé dès l'ouverture */
    document.getElementById('nav').hidden = true;
    afficher(h('p', { class: 'r-chargement', text: 'Vérification du lien…' }));
    api('lien', { jeton: jeton }).then(function () { if (encoreLa()) etape1(); }, function (e) {
      if (encoreLa()) ecranConnexion(e.status === 403 ? 'Lien désactivé' : 'Un instant…', e.status === 403 ? 'Ce lien a déjà servi ou a expiré : il ne permet plus rien. Si tu as oublié ton mot de passe, demande un nouveau lien à un administrateur d’Agora.' : e.message, retour);
    });
    function encoreLa() { return location.hash.indexOf(jeton) >= 0; }

    function etape1() { ecranConnexion('Choisir mon mot de passe', 'Tu vas recevoir un code par e-mail pour confirmer que c’est bien toi.', [
      formulaireSimple(h('button', { type: 'submit', class: 'r-btn' }, 'Recevoir un code'), function () {
        return api('oubli', { jeton: jeton }).then(function (r) { etape2(r.defi, r.email, r.vers); });
      }), retour]); }

    function etape2(defi, email, vers) {
      var code = champCode();
      var courriel = h('input', { type: 'text', name: 'username', autocomplete: 'username', value: email, hidden: true });
      var m1 = h('input', { type: 'password', name: 'new-password', autocomplete: 'new-password', required: true });
      var m2 = h('input', { type: 'password', autocomplete: 'new-password', required: true });
      var retenir = h('input', { type: 'checkbox' });
      ecranConnexion('Choisir mon mot de passe', 'Un code vient d’être envoyé à ' + vers + '. Il est valable 10 minutes.', [
        formulaireSimple(h('button', { type: 'submit', class: 'r-btn' }, 'Enregistrer et me connecter'), function () {
          if (m1.value !== m2.value) return Promise.reject(new Error('Les deux mots de passe ne sont pas identiques.'));
          return api('nouveau-mdp', { jeton: jeton, defi: defi, code: code.value, mdp: m1.value, retenir: retenir.checked }).then(function (r) {
            history.replaceState(null, '', '#/');
            hashPrecedent = location.hash;
            return entrer(r);
          });
        }, courriel, champ('Code reçu par e-mail', code, 'Rien reçu ? Regarde dans les courriers indésirables.'), champ('Nouveau mot de passe', m1, AIDE_MDP), champ('Confirme-le', m2), caseAfficher(m1, m2),
          h('label', { class: 'r-case r-case--petite' }, retenir, 'Ne plus demander de code sur cet appareil pendant 30 jours')), retour]);
      code.focus();
    }
  }
  var AIDE_MDP = '12 caractères minimum, avec minuscules, majuscules, chiffres ou symboles. Une phrase de 20 caractères ou plus fonctionne aussi.';

  function deconnexion(message, dejaFait) {
    if (!dejaFait) api('deconnexion').catch(function () { /* hors ligne */ });
    session = null;
    cache = { equipe: null, articles: null, gabarit: null };
    window.onbeforeunload = null;
    if (location.hash !== '#/') { history.replaceState(null, '', '#/'); hashPrecedent = location.hash; }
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
  /* Nombre de lectures d'un article publié, avec une icône d'œil vectorielle. */
  function compteurVues(v) {
    var ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('class', 'r-vues__icone');
    [['path', 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z'], ['circle', null]].forEach(function (f) {
      var e = document.createElementNS(ns, f[0]);
      if (f[1]) e.setAttribute('d', f[1]); else { e.setAttribute('cx', '12'); e.setAttribute('cy', '12'); e.setAttribute('r', '3'); }
      svg.appendChild(e);
    });
    var total = (v && v.total) || 0;
    var titre = !v ? 'Aucune lecture comptée pour l’instant'
      : 'Lectures depuis le ' + dateFr(v.depuis) + (v.ancien ? ', dont ' + v.ancien.toLocaleString('fr-FR') + ' sur l’ancien site' : '');
    var el = h('span', { class: 'r-vues', title: titre, 'aria-label': total + ' lectures' }, total.toLocaleString('fr-FR'));
    el.insertBefore(svg, el.firstChild);
    return el;
  }
  function texteBrut(html) { var d = new DOMParser().parseFromString('<body>' + (html || '') + '</body>', 'text/html'); return d.body.textContent; }
  function urlImage(chemin) { return chemin ? new URL('../' + chemin, location.href).href : null; }

  /* Articles réellement en ligne, d'après le plan du site, mis en ligne en même temps que les pages.
     null si on ne peut pas le savoir : on garde alors l'affichage habituel. */
  function chargerEnLigne() {
    var lecture = fetch(new URL('../sitemap.xml?t=' + Date.now(), location.href).href, { cache: 'no-store' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (x) {
      var liste = {}, n = 0;
      (x.match(/\/article\/[^<]+(?=<\/loc>)/g) || []).forEach(function (u) { liste[decodeURIComponent(u.slice(9)).normalize('NFC')] = true; n++; });
      return n ? liste : null;
    }).catch(function () { return null; });
    return Promise.race([lecture, new Promise(function (fini) { setTimeout(fini, 5000, null); })]);
  }

  /* Tant qu'une publication est en cours et que cet écran est affiché, il se met à jour tout seul. */
  function suivrePublications(repere, recharger) {
    var avant = (cache.publications || []).join();
    if (!avant) return;
    setTimeout(function tour() {
      if (!repere.isConnected) return;
      chargerPublications().then(function (n) {
        if (!repere.isConnected) return;
        if (n.join() === avant) { setTimeout(tour, 8000); return; }
        recharger();
      });
    }, 8000);
  }

  /* repere : élément de l'écran actuel, lors d'une mise à jour automatique (sans écran de chargement) */
  function vueTableau(repere) {
    var hauteur = window.scrollY;
    if (!repere) afficher(h('p', { class: 'r-chargement', text: 'Chargement de tes articles…' }));
    /* d'abord les publications : un article qui vient de passer en ligne est alors bien dans la liste des publiés */
    chargerPublications().then(function (numeros) {
      return Promise.all([chargerArticles(true), chargerPropositions(numeros), api('vues').catch(function () { return { vues: {} }; }), chargerEnLigne()]);
    }).then(function (r) {
      if (repere && !repere.isConnected) return;
      var vues = r[2].vues || {};
      var articles = r[0], props = r[1].filter(function (p) { return p.type === 'article'; });
      var moi = session.auteur;
      var miens = function (a) { return estChef() || (moi && a.auteurs.indexOf(moi) >= 0) || a.soumis_par === session.compte; };
      /* les guides du robot sont dans « À relire » */
      var enCours = props.filter(function (p) { return miens(p.article) && !(p.pr && p.article.soumis_par === 'robot' && !enPublication(p)); });
      var publies = articles.filter(miens);
      var enLigne = r[3], attente = {};
      function lignePubliee(a) {
        var dep = a.publie === false, attend = !dep && enLigne && !enLigne[a.slug.normalize('NFC')];
        var el = ligne(attend ? null : urlImage(a.image), texteBrut(a.titre),
          (a.auteurs_affiches || nomsAuteurs(a.auteurs)) + ' · ' + (/\d{4}/.test(a.date_affichee || '') ? a.date_affichee : dateFr(a.publication)),
          dep ? { cle: 'depublie', texte: 'Dépublié' } : attend ? { cle: 'attente', texte: 'Mise en ligne en cours' } : { cle: 'publie', texte: 'En ligne' },
          [compteurVues(vues[a.slug]), dep || attend ? null : h('a', { class: 'r-btn r-btn--clair', href: new URL('../article/' + a.slug, location.href).href, target: '_blank', rel: 'noopener' }, 'Voir'),
            h('a', { class: 'r-btn r-btn--clair', href: '#/editer/article:' + encodeURIComponent(a.slug) }, 'Modifier'),
            estChef() ? boutonVisibilite(a) : null,
            estChef() && dep ? boutonSupprimerDefinitif(a) : null]);
        if (attend) attente[a.slug] = { a: a, el: el };
        return el;
      }
      /* toutes les 10 secondes, pendant 15 minutes au plus, tant que cette liste est affichée */
      function surveiller(reste) {
        if (!reste || !Object.keys(attente).length) return;
        setTimeout(function () {
          var affiche = function () { return Object.keys(attente).some(function (s) { return attente[s].el.isConnected; }); };
          if (!affiche()) return;
          chargerEnLigne().then(function (liste) {
            if (!affiche()) return;
            if (liste) {
              enLigne = liste;
              Object.keys(attente).forEach(function (s) {
                if (!liste[s.normalize('NFC')]) return;
                var x = attente[s];
                delete attente[s];
                x.el.replaceWith(lignePubliee(x.a));
                toast('« ' + texteBrut(x.a.titre) + ' » est en ligne ✔');
              });
            }
            surveiller(reste - 1);
          });
        }, 10000);
      }

      afficher(
        h('div', { class: 'r-actions u-entre' },
          h('div', null, h('h1', { class: 'r-titre-page', text: 'Bonjour ' + session.nom.split(' ')[0] + ' !' }),
            h('p', { class: 'r-sous-titre', text: estChef() ? 'Tu vois tous les articles d’Agora.' : 'Voici tes articles.' })),
          h('a', { class: 'r-btn', href: '#/nouveau' }, '+ Nouvel article')),
        h('h2', { class: 'r-section-titre', text: 'En cours' }),
        enCours.length ? h('div', { class: 'r-liste' }, enCours.map(function (p) {
          var st = statutProposition(p);
          return ligne(urlImage(p.article.image), texteBrut(p.article.titre),
            (p.article.fiche_relecture ? 'Proposé par le robot' : nomsAuteurs(p.article.auteurs)) + ' · ' + (RUBRIQUES[p.article.rubrique] || ''),
            st, enPublication(p) ? null : [h('a', { class: 'r-btn r-btn--clair', href: '#/editer/' + encodeURIComponent(p.branche) }, 'Modifier'),
              estChef() && p.pr ? h('a', { class: 'r-btn', href: '#/relire/' + p.pr.number }, 'Relire') : null,
              boutonSupprimer(p)], st.note);
        })) : h('p', { class: 'r-vide', text: 'Aucun article en cours.' }),
        h('h2', { class: 'r-section-titre', text: 'Publiés' }),
        publies.length ? h('div', { class: 'r-liste' }, publies.map(lignePubliee)) : h('p', { class: 'r-vide', text: 'Pas encore d’article publié.' })
      );
      surveiller(90);
      var titrePage = document.querySelector('.r-titre-page');
      suivrePublications(titrePage, function () { vueTableau(titrePage); });
      if (repere) window.scrollTo(0, hauteur);
    }).catch(function (e) { if (!repere) erreurVue(e); });
  }

  function vueCompte() {
    var membre = session.auteur && cache.equipe && cache.equipe[session.auteur];
    var courriel = h('input', { type: 'text', name: 'username', autocomplete: 'username', value: session.email, hidden: true });
    var actuel = h('input', { type: 'password', autocomplete: 'current-password', required: true });
    var m1 = h('input', { type: 'password', name: 'new-password', autocomplete: 'new-password', required: true });
    var m2 = h('input', { type: 'password', autocomplete: 'new-password', required: true });
    var formMdp = formulaireSimple(h('button', { type: 'submit', class: 'r-btn u-mt18' }, 'Enregistrer mon mot de passe'), function () {
      if (m1.value !== m2.value) return Promise.reject(new Error('Les deux mots de passe ne sont pas identiques.'));
      return api('changer-mdp', { actuel: actuel.value, mdp: m1.value }).then(function () {
        toast('Mot de passe changé ✔ Pense à le mettre à jour dans ton gestionnaire.');
        route();
      });
    }, courriel, champ('Mot de passe actuel', actuel), h('div', { class: 'r-grille u-mt18' }, champ('Nouveau mot de passe', m1, AIDE_MDP), champ('Confirme-le', m2)));

    var nouvelle = h('input', { type: 'email', autocomplete: 'email', autocapitalize: 'none', spellcheck: 'false', required: true });
    var mdpEmail = h('input', { type: 'password', autocomplete: 'current-password', required: true });
    var carteEmail = h('div', { class: 'r-carte' },
      h('h2', { class: 'r-section-titre u-mt0', text: 'Changer mon adresse e-mail' }),
      h('p', { class: 'r-aide u-mb12', text: 'L’adresse avec laquelle tu te connectes et reçois tes codes. Elle n’est jamais publiée.' }));
    var formEmail = formulaireSimple(h('button', { type: 'submit', class: 'r-btn u-mt18' }, 'Changer mon adresse'), function () {
      return api('changer-email', { email: normaliserEmail(nouvelle.value), actuel: mdpEmail.value }).then(function (r) {
        var code = champCode();
        carteEmail.replaceChild(formulaireSimple(h('button', { type: 'submit', class: 'r-btn u-mt18' }, 'Valider'), function () {
          return api('confirmer-email', { defi: r.defi, code: code.value }).then(function (x) {
            session.email = x.compte.email;
            toast('C’est enregistré ✔ Connecte-toi désormais avec ' + session.email + '.');
            route();
          });
        }, champ('Code reçu à la nouvelle adresse', code)), formEmail);
        code.focus();
      });
    }, h('div', { class: 'r-grille' }, champ('Nouvelle adresse e-mail', nouvelle), champ('Mot de passe actuel', mdpEmail)));
    carteEmail.appendChild(formEmail);

    var bPartout = h('button', { type: 'button', class: 'r-btn r-btn--rouge', onclick: function () {
      confirmer('Déconnecter tous tes appareils ?', 'Il faudra te reconnecter partout, avec un code par e-mail.', 'Déconnecter', true).then(function (oui) {
        if (oui) occupe(bPartout, api('deconnexion-partout').then(function () { deconnexion('Tous tes appareils sont déconnectés.', true); }).catch(function (e) { toast(e.message, true); }));
      });
    } }, 'Déconnecter tous mes appareils');

    afficher(
      h('h1', { class: 'r-titre-page', text: 'Mon compte' }),
      h('p', { class: 'r-sous-titre', text: 'Tes informations de connexion.' }),
      h('div', { class: 'r-carte' },
        h('dl', { class: 'r-infos' },
          h('dt', { text: 'Nom' }), h('dd', { text: session.nom }),
          h('dt', { text: 'Rôle' }), h('dd', { text: ROLES[session.role] }),
          h('dt', { text: 'Adresse de connexion' }), h('dd', { text: session.email }),
          h('dt', { text: 'Page rédacteur' }), h('dd', null, membre ? h('a', { href: new URL('../' + session.auteur, location.href).href, target: '_blank', rel: 'noopener' }, membre.nom + ' sur agora-media.fr') : 'Aucune (tu ne signes pas d’articles)')),
        h('div', { class: 'r-actions u-mt18' }, bPartout)),
      h('div', { class: 'r-carte' }, h('h2', { class: 'r-section-titre u-mt0', text: 'Changer mon mot de passe' }), formMdp),
      carteEmail);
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
        occupe(bouton, api('abandonner', { branche: p.branche }).then(function () {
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
        imagesDuTexte(a.corps).forEach(function (x) {
          if (x !== a.image && cache.chemins && cache.chemins[x] && !autres.some(function (y) { return y.image === x || (y.corps || '').indexOf(x) >= 0; })
            && !fichiers.some(function (f) { return f.chemin === x; })) fichiers.push({ chemin: x, supprimer: true });
        });
        var page = 'article/' + a.slug + '.html';
        if (cache.chemins && cache.chemins[page]) fichiers.push({ chemin: page, supprimer: true });
        var branche = 'redaction/supprimer-' + ascii(a.slug).slice(0, 60) + '-' + Date.now().toString(36);
        var message = 'Suppression : ' + titre;
        occupe(bouton, commit(branche, fichiers, message + '\n\nDemandé par ' + session.nom + '.').then(function () {
          return proposer(branche, message);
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
      occupe(bouton, commit(branche, [{ chemin: '_contenu/articles/' + slug + '.json', contenu: JSON.stringify(d, null, 1) + '\n' }], message + '\n\nDemandé par ' + session.nom + '.').then(function () {
        return proposer(branche, message);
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

  /* Identifiant d'une vidéo YouTube à partir de son adresse (shorts, watch, youtu.be). */
  function idVideo(v) {
    var m = String(v).trim().match(/^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:shorts\/|watch\?(?:[^#]*&)?v=|embed\/)|youtu\.be\/)([\w-]{11})(?:[?&#\/].*)?$/);
    return m ? m[1] : null;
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
    var apercuImg = h('div', { class: 'r-image__apercu' }, a.image ? h('img', { src: urlImageDe(a.image, ctx.branche), alt: '' }) : 'Aucune image');
    var fichier = h('input', { type: 'file', id: 'r-fichier', class: 'r-fichier__input', accept: 'image/jpeg,image/png,image/webp,image/avif' });
    var nomFichier = h('span', { class: 'r-fichier__nom', text: a.image ? 'Image actuelle' : 'Aucune image choisie' });
    var boutonChoisir = h('label', { class: 'r-btn r-btn--clair', for: 'r-fichier' }, a.image ? 'Changer l’image' : 'Choisir une image');
    var bRetirer = h('button', { type: 'button', class: 'r-btn r-btn--rouge', hidden: true }, 'Retirer');
    var infoImg = h('p', { class: 'r-aide' });
    var dernierFichier = null;
    function retirerImage() {
      imageNouvelle = null; dernierFichier = null; fichier.value = '';
      vider(apercuImg).appendChild(a.image ? h('img', { src: urlImageDe(a.image, ctx.branche), alt: '' }) : document.createTextNode('Aucune image'));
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
    var videoUrl = h('input', { type: 'url', placeholder: 'https://www.youtube.com/shorts/…', value: a.video ? 'https://www.youtube.com/shorts/' + a.video.id : '' });
    var videoTitre = h('input', { type: 'text', maxlength: '120', value: a.video ? texteBrut(a.video.titre) : '' });
    [videoUrl, videoTitre].forEach(function (c) { c.addEventListener('input', function () { surModif(); }); });
    var accroche = h('input', { type: 'text', maxlength: '90', placeholder: 'Ex. : Faut-il vraiment avoir peur de la dette ?', value: texteBrut(a.accroche || '') });
    /* articles similaires : parmi les articles en ligne, rangés par rubrique */
    function choixSimilaire(valeur) {
      var dispo = ctx.articles.filter(function (x) { return x.publie !== false && x.slug !== a.slug; });
      return h('select', null, h('option', { value: '' }, 'Choix automatique'), Object.keys(RUBRIQUES).map(function (k) {
        var l = dispo.filter(function (x) { return x.rubrique === k; });
        return l.length ? h('optgroup', { label: RUBRIQUES[k] }, l.map(function (x) { return h('option', { value: x.slug, selected: x.slug === valeur }, texteBrut(x.titre)); })) : null;
      }));
    }
    var simInitiaux = (a.similaires || []).filter(function (s) { return ctx.articles.some(function (x) { return x.slug === s && x.publie !== false; }); });
    var similaire1 = choixSimilaire(simInitiaux[0]);
    var similaire2 = choixSimilaire(simInitiaux[1]);
    var imagesTexte = {}, dejaLa = imagesDuTexte(a.corps);   // images ajoutées au texte depuis l'ouverture : chemin -> { base64, url }
    var corps = editeur({ libelle: 'Corps de l’article', placeholder: 'Écris ton article ici…', surModif: surModif, images: {
      url: function (c) { return imagesTexte[c] ? imagesTexte[c].url : urlImageDe(c, ctx.branche); },
      connue: function (c) { return !!imagesTexte[c] || dejaLa.indexOf(c) >= 0 || !!(cache.chemins && cache.chemins[c]); },
      ajouter: function (c, image) { imagesTexte[c] = image; },
      premiereFigee: !a.figure_auto,     // anciens articles : l'image principale est dans le texte
      premierOccupe: !!a.figure_auto
    } });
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
            if (d.accroche !== undefined) { accroche.value = d.accroche; similaire1.value = d.similaire1; similaire2.value = d.similaire2; }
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
            alt: alt.value, legende: legende.value, auteur1: auteur1.value, auteur2: auteur2.value,
            accroche: accroche.value, similaire1: similaire1.value, similaire2: similaire2.value, corps: corps.html(), sources: sources.html() } }));
          etat.textContent = 'Sauvegardé sur cet appareil à ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) + '.';
        } catch (e) { /* ignore */ }
      }, 1500);
    }
    [titre, chapo, rubrique, tags, alt, legende, auteur1, auteur2, accroche, similaire1, similaire2].forEach(function (c) { c.addEventListener('input', surModif); c.addEventListener('change', surModif); });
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
      if (similaire1.value && similaire1.value === similaire2.value) erreurs.push('Choisis deux articles similaires différents.');
      if (!a.image && !imageNouvelle) erreurs.push('Ajoute une image.');
      if (!alt.value.trim()) erreurs.push('Décris l’image (texte alternatif) : c’est obligatoire pour l’accessibilité et Google.');
      if (a.figure_auto && legende.value.replace(/©/g, '').trim().length < 2) erreurs.push('Indique le crédit de l’image (ex. « © AFP »).');
      if (verifier && erreurs.length) throw erreurs;

      var slug = a.slug || slugifier(t);
      var n = JSON.parse(origine);
      delete n.slug;
      var vid = idVideo(videoUrl.value);
      if (videoUrl.value.trim() && !vid) erreurs.push('Le lien de la vidéo YouTube n’est pas reconnu.');
      if (vid && !videoTitre.value.trim()) erreurs.push('Indique le titre de la vidéo.');
      if (verifier && erreurs.length) throw erreurs;
      if (vid) n.video = { id: vid, titre: escTexte(videoTitre.value.trim()) }; else delete n.video;
      n.titre = texteBrut(a.titre).trim() === t ? a.titre : escTexte(t);
      n.rubrique = rubrique.value;
      n.auteurs = [auteur1.value].concat(auteur2.value ? [auteur2.value] : []);
      n.tags = tags.value.split(',').map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 8).map(esc);
      n.a_la_une = !!a.a_la_une;
      if (accroche.value.trim()) n.accroche = escTexte(accroche.value.trim()); else delete n.accroche;
      var sim = [similaire1.value, similaire2.value].filter(function (x, i, l) { return x && l.indexOf(x) === i; });
      if (sim.length) n.similaires = sim; else delete n.similaires;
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
      var citees = imagesDuTexte(r.donnees.corps);
      if (citees.some(function (c) { return !imagesTexte[c] && dejaLa.indexOf(c) < 0 && !(cache.chemins && cache.chemins[c]); })) {
        ajouter(err, h('p', { class: 'r-erreur', text: 'Une image du texte n’a pas été enregistrée : clique sur « Modifier » sous cette image pour la choisir à nouveau, ou retire-la.' }));
        err.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      var branche = ctx.branche || ('redaction/' + ascii(r.slug).slice(0, 70) + '-' + Date.now().toString(36));
      var fichiers = [{ chemin: '_contenu/articles/' + r.slug + '.json', contenu: JSON.stringify(r.donnees, null, 1) + '\n' }];
      if (imageNouvelle) fichiers.push({ chemin: r.donnees.image, base64: imageNouvelle.base64 });
      citees.forEach(function (c) { if (imagesTexte[c]) fichiers.push({ chemin: c, base64: imagesTexte[c].base64 }); });
      var titreTxt = texteBrut(r.donnees.titre);
      occupe(bouton, commit(branche, fichiers, (ctx.existant ? 'Modification : ' : 'Article : ') + titreTxt + '\n\nProposé par ' + session.nom + ' via l’espace rédaction.').then(function () {
        if (!versRelecture) return null;
        /* après des corrections : les relecteurs sont prévenus (le serveur vérifie qu'il y en avait) */
        if (ctx.pr) return api('renvoyer', { branche: branche, numero: ctx.pr.number }).catch(function () { return null; });
        return proposer(branche, (ctx.existant ? 'Modification : ' : 'Article : ') + titreTxt);
      }).then(function () {
        modifie = false;
        clearTimeout(minuteur);
        try { localStorage.removeItem(cleLocale); } catch (e) { /* ignore */ }
        window.onbeforeunload = null;
        toast(versRelecture ? 'Article envoyé en relecture ✔' : 'Brouillon enregistré ✔');
        location.hash = versRelecture ? (ctx.pr && estChef() ? '#/relire/' + ctx.pr.number : '#/') : '#/editer/' + encodeURIComponent(branche);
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
        var page = rendreArticle(d, g, function (c) {
          if (imageNouvelle && c === d.image) return imageNouvelle.url;
          return imagesTexte[c] ? imagesTexte[c].url : /^assets\/img\/articles\//.test(c) ? urlImageDe(c, ctx.branche) : null;
        });
        var cadre = h('iframe', { class: 'r-apercu', sandbox: BAC, title: 'Aperçu de l’article' });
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
      a.fiche_relecture ? h('details', { class: 'r-carte r-fiche', open: true },
        h('summary', { class: 'r-section-titre u-mt0', text: 'Fiche de relecture du robot' }),
        h('p', { class: 'r-aide u-mb12', text: 'Vérifie ces points et ajoute une image. Cette fiche ne sera jamais publiée.' }),
        h('div', { class: 'r-fiche__texte', text: a.fiche_relecture })) : null,
      h('div', { class: 'r-carte' },
        h('div', { class: 'r-champ r-champ--titre' }, h('span', { text: 'Titre de l’article' }), titre),
        h('div', { class: 'u-mt18' }, champ('Chapô', chapo, 'Le résumé accrocheur affiché dans les cartes d’articles et dans Google (2 à 4 phrases).')),
        h('div', { class: 'r-grille r-grille--3 u-mt18' },
          champ('Rubrique', rubrique), champ('Rédacteur', auteur1), champ('Co-rédacteur (facultatif)', auteur2)),
        h('div', { class: 'u-mt18' },
          champ('Mots-clés', tags, 'Séparés par des virgules, 8 maximum (ex. : Élections, Assemblée nationale).')),
        h('div', { class: 'u-mt18' },
          champ('Question d’accroche', accroche, 'Une question courte qui donne envie de lire ton article, 90 caractères maximum. Elle s’affiche sous son titre quand il est proposé dans « À lire ensuite », sous un autre article.')),
        h('div', { class: 'r-grille u-mt18' },
          champ('Article similaire 1 (facultatif)', similaire1, 'Proposé dans « À lire ensuite », sous ton article.'),
          champ('Article similaire 2 (facultatif)', similaire2, 'Les places restantes sont remplies automatiquement, dans la même rubrique.'))),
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
        h('h2', { class: 'r-section-titre u-mt0', text: 'Vidéo d’Agora (facultatif)' }),
        h('p', { class: 'r-aide u-mb12', text: 'Une vidéo de la chaîne YouTube d’Agora sur le même sujet. Elle s’affiche dans l’article, après la première partie.' }),
        h('div', { class: 'r-grille' }, champ('Lien YouTube', videoUrl), champ('Titre de la vidéo', videoTitre))),
      h('div', { class: 'r-carte' },
        h('h2', { class: 'r-section-titre u-mt0', text: 'Article' }),
        h('p', { class: 'r-aide u-mb12', text: '« Titre » pour une grande partie, « Partie » pour une sous-partie, « Corps » pour le texte. L’image principale se place automatiquement après le premier paragraphe. Pour en ajouter d’autres, clique sur « Image ».' }),
        corps.element,
        h('h2', { class: 'r-section-titre', text: 'Sources' }),
        h('p', { class: 'r-aide u-mb12', text: 'Une source par case, au format : NOM, année. Titre [en ligne]. Disponible sur : adresse [consulté le …]. Ajoute autant de cases que nécessaire.' }),
        sources.element),
      err,
      h('div', { class: 'r-carte r-actions r-actions--fin u-collant' }, etat, bBrouillon, bApercu, bEnvoyer));
    afficher(formulaireEl);
  }

  /* ================================================================ relecture (rédac chef) */

  function vueRelecture(repere) {
    if (!estChef()) { location.hash = '#/'; return; }
    if (!repere) afficher(h('p', { class: 'r-chargement', text: 'Chargement des propositions…' }));
    Promise.all([chargerPropositions(), chargerEquipe()]).then(function (r) {
      if (repere && !repere.isConnected) return;
      var prs = r[0].filter(function (p) { return p.pr; });
      afficher(
        h('h1', { class: 'r-titre-page', text: 'À relire' }),
        h('p', { class: 'r-sous-titre', text: 'Les articles envoyés par l’équipe. Rien n’est en ligne tant que tu n’as pas cliqué sur « Publier ».' }),
        prs.length ? h('div', { class: 'r-liste' }, prs.map(function (p) {
          var a = p.article || {};
          var st = p.type === 'equipe' ? { cle: 'relecture', texte: /^redaction\/questions-/.test(p.branche) ? 'FAQ' : 'Équipe' } : statutProposition(p);
          return ligne(urlImage(a.image), p.type === 'equipe' ? p.pr.title : texteBrut(a.titre),
            (p.type === 'equipe' ? '' : (a.fiche_relecture ? 'Proposé par le robot' : nomsAuteurs(a.auteurs)) + ' · ') + 'envoyé le ' + dateFr(p.pr.created_at) + (p.type === 'article' && !a.image ? ' · photo à ajouter' : ''),
            st, enPublication(p) ? null : h('a', { class: 'r-btn', href: '#/relire/' + p.pr.number }, 'Relire'));
        })) : h('p', { class: 'r-vide', text: 'Rien à relire pour le moment. 🎉' }));
      var titrePage = document.querySelector('.r-titre-page');
      suivrePublications(titrePage, function () { vueRelecture(titrePage); });
    }).catch(function (e) { if (!repere) erreurVue(e); });
  }

  /* Publie une proposition : horodatage (articles), puis le serveur vérifie les fichiers modifiés,
     attend le contrôle automatique de GitHub, valide et met en ligne. */
  /* suite : rend la main dès que la demande est enregistrée, le serveur termine seul. */
  function publier(p, surEtape, suite) {
    var etape;
    if (p.type === 'article') {
      var a = JSON.parse(JSON.stringify(p.article));
      var slug = a.slug; delete a.slug; delete a.fiche_relecture;   /* notes du robot : jamais publiées */
      var dejaEnLigne = (cache.articles || []).some(function (x) { return x.slug === slug; });
      var t = maintenant();
      if (!dejaEnLigne) { a.publication = t; a.modification = t; }
      else {
        a.modification = t;
        if ('maj_affichee' in a && a.maj_affichee !== undefined) a.maj_affichee = dateFr(t);
        else delete a.maj_affichee;
      }
      surEtape('Horodatage de la publication…');
      etape = commit(p.branche, [{ chemin: '_contenu/articles/' + slug + '.json', contenu: JSON.stringify(a, null, 1) + '\n' }],
        'Publication validée par ' + session.nom);
    } else {
      etape = lire('/git/ref/heads/' + chemin(p.branche)).then(function (r) { return r.object.sha; });
    }
    var debut = Date.now();
    return etape.then(function (sha) {
      return (function tour() {
        return api('publier', { numero: p.pr.number, sha: sha, suite: !!suite }).then(function (r) {
          if (r.etat === 'publie' || r.etat === 'programme') return r.etat;
          if (Date.now() - debut > 6 * 60 * 1000) throw new Error('La vérification prend trop de temps. Réessaie dans quelques minutes.');
          surEtape(r.etat === 'finalisation' ? 'Mise en ligne…' : 'Vérification automatique en cours…');
          return new Promise(function (ok) { setTimeout(ok, 5000); }).then(tour);
        });
      })();
    });
  }

  function vueRelire(numero) {
    if (!estChef()) { location.hash = '#/'; return; }
    afficher(h('p', { class: 'r-chargement', text: 'Chargement…' }));
    Promise.all([chargerPropositions(), chargerArticles(true), chargerGabarit(), chargerEquipe()]).then(function (r) {
      var p = r[0].filter(function (x) { return x.pr && String(x.pr.number) === String(numero); })[0];
      if (!p) throw new Error('Cette proposition n’existe plus (déjà publiée ou refusée).');
      if (enPublication(p)) throw new Error('Cet article est en cours de publication. Tu n’as rien à faire : il sera en ligne dans 2 à 3 minutes.');
      var etat = h('p', { class: 'r-aide', 'aria-live': 'polite' });
      var bPublier = h('button', { type: 'button', class: 'r-btn r-btn--vert', onclick: function () {
        confirmer(p.type === 'equipe' ? 'Valider ce changement ?' : 'Publier cet article ?', p.type === 'equipe' ? 'Le changement prendra effet d’ici une minute.' : 'Il sera en ligne sur agora-media.fr d’ici 2 à 3 minutes. Tu pourras quitter la page.', p.type === 'equipe' ? 'Valider' : 'Publier').then(function (oui) { if (oui) go(); });
        function go() {
        occupe(bPublier, publier(p, function (m) { etat.textContent = m; }, p.type === 'article').then(function (fin) {
          etat.textContent = '';
          toast(fin === 'programme' ? 'C’est parti ✔ Tu peux quitter cette page ou fermer l’onglet.' : 'Publié ✔ Le site sera à jour dans 1 à 2 minutes.');
          cache.articles = null;
          location.hash = fin === 'programme' ? '#/' : '#/relecture';
        }).catch(function (e) { etat.textContent = ''; toast(e.message, true); }));
        }
      } }, p.type === 'equipe' ? 'Valider' : 'Publier');
      var remarque = h('textarea', { rows: '3', placeholder: 'Ce qui doit être corrigé…' });
      var bCorriger = h('button', { type: 'button', class: 'r-btn r-btn--clair', onclick: function () {
        if (!remarque.value.trim()) { toast('Écris la remarque pour le rédacteur.', true); remarque.focus(); return; }
        occupe(bCorriger, api('corrections', { numero: p.pr.number, remarque: remarque.value.trim() }).then(function () {
          toast('Remarque envoyée au rédacteur ✔');
          location.hash = '#/relecture';
        }).catch(function (e) { toast(e.message, true); }));
      } }, 'Demander des corrections');
      var bRefuser = h('button', { type: 'button', class: 'r-btn r-btn--rouge', onclick: function () {
        confirmer('Refuser cette proposition ?', 'Elle sera supprimée définitivement.', 'Refuser', true).then(function (oui) { if (oui) go(); });
        function go() {
        occupe(bRefuser, api('abandonner', { branche: p.branche }).then(function () { toast('Proposition refusée.'); location.hash = '#/relecture'; }).catch(function (e) { toast(e.message, true); }));
        }
      } }, 'Refuser');

      var contenu;
      if (p.type === 'article') {
        var cadre = h('iframe', { class: 'r-apercu', sandbox: BAC, title: 'Aperçu de l’article' });
        var a = JSON.parse(JSON.stringify(p.article));
        /* l'image d'une proposition n'est pas encore sur le site : on la lit sur la branche */
        var img = Promise.resolve(null);
        if (a.image && !r[1].some(function (x) { return x.image === a.image; })) {
          img = lire('/contents/' + chemin(a.image) + '?ref=' + encodeURIComponent(p.branche)).then(function (f) {
            return 'data:image/jpeg;base64,' + f.content.replace(/\n/g, '');
          }).catch(function () { return null; });
        }
        img.then(function (u) { cadre.srcdoc = rendreArticle(a, r[2], function (c) {
          return u && c === a.image ? u : /^assets\/img\/articles\//.test(c) ? urlImageDe(c, p.branche) : null;
        }); });
        contenu = h('div', null,
          a.fiche_relecture ? h('details', { class: 'r-carte r-fiche', open: true }, h('summary', { class: 'r-section-titre u-mt0', text: 'Fiche de relecture du robot' }), h('div', { class: 'r-fiche__texte u-mt10', text: a.fiche_relecture })) : null,
          cadre);
      } else {
        contenu = h('div', { class: 'r-carte' }, h('p', { text: 'Cette demande ne concerne pas un article.' }));
      }
      afficher(
        h('a', { href: '#/relecture', class: 'r-aide' }, '← À relire'),
        h('h1', { class: 'r-titre-page u-mt10', text: p.type === 'article' ? texteBrut(p.article.titre) : p.pr.title }),
        h('p', { class: 'r-sous-titre' }, p.type === 'article' ? (nomsAuteurs(p.article.auteurs) + ' · ' + RUBRIQUES[p.article.rubrique] +  ' · ') : '',
          h('a', { href: p.pr.html_url, target: '_blank', rel: 'noopener' }, 'voir sur GitHub')),
        contenu,
        h('div', { class: 'r-carte u-mt24' },
          champ('Remarque pour le rédacteur (si corrections)', remarque),
          p.type === 'article' && !p.article.image ? h('div', { class: 'r-alerte u-mt16' }, 'Il manque une photo : ajoute-la pour pouvoir publier.') : null,
          h('div', { class: 'r-actions u-mt16' }, p.type === 'article' && !p.article.image ? h('a', { class: 'r-btn r-btn--vert', href: '#/editer/' + encodeURIComponent(p.branche) }, 'Ajouter la photo') : bPublier, bCorriger, bRefuser,
            p.type === 'article' ? h('a', { class: 'r-btn r-btn--clair', href: '#/editer/' + encodeURIComponent(p.branche) }, 'Corriger moi-même') : null, etat)));
    }).catch(erreurVue);
  }

  /* ================================================================ questions des rubriques (rédac chef) */

  var FICHIER_QUESTIONS = '_contenu/rubriques.json';
  var QUESTIONS_MAX = 3;

  var PAGES_QUESTIONS = Object.assign({}, RUBRIQUES, { 'tous-les-articles': 'Tous les articles', 'à-propos': 'À propos' });

  function vueQuestions(cle) {
    if (!estChef()) { location.hash = '#/'; return; }
    var rubrique = PAGES_QUESTIONS[cle] ? cle : Object.keys(PAGES_QUESTIONS)[0];
    afficher(h('p', { class: 'r-chargement', text: 'Chargement de la FAQ…' }));
    Promise.all([lireJSON(FICHIER_QUESTIONS), chargerArticles()]).then(function (r) {
      var initial = r[0][rubrique], articles = r[1].filter(function (a) { return a.publie !== false; });
      var depart = JSON.stringify(initial);
      function surModif() { window.onbeforeunload = function () { return 'Modifications non enregistrées'; }; }
      function suivre(el) { el.addEventListener('input', surModif); el.addEventListener('change', surModif); return el; }

      var intro = suivre(h('textarea', { rows: '3', maxlength: '400' }));
      intro.value = initial.intro;
      var blocs = [];
      var aPropos = rubrique === 'à-propos';   /* FAQ sur le média : 6 questions, sans introduction */
      for (var i = 0; i < (aPropos ? 6 : QUESTIONS_MAX); i++) blocs.push(blocQuestion(i, initial.questions[i] || {}));

      function blocQuestion(i, q) {
        var b = {
          question: suivre(h('input', { type: 'text', maxlength: '120', value: q.question || '', placeholder: 'C’est quoi… ?' })),
          reponse: suivre(h('textarea', { rows: '4', maxlength: '500' })),
          article: suivre(h('select', null, h('option', { value: '' }, 'Aucun article'), Object.keys(RUBRIQUES).map(function (k) {
            var l = articles.filter(function (a) { return a.rubrique === k; });
            return l.length ? h('optgroup', { label: RUBRIQUES[k] }, l.map(function (a) { return h('option', { value: a.slug, selected: a.slug === q.article }, texteBrut(a.titre)); })) : null;
          })))
        };
        b.reponse.value = q.reponse || '';
        b.element = h('div', { class: 'r-carte' },
          h('h2', { class: 'r-section-titre u-mt0', text: 'Question ' + (i + 1) }),
          champ('Question', b.question, 'Comme les gens la tapent dans Google. Laisse vide pour ne pas afficher cette question.'),
          h('div', { class: 'u-mt18' }, champ('Réponse', b.reponse, 'Deux ou trois phrases simples et neutres, 500 caractères maximum.')),
          h('div', { class: 'u-mt18' }, champ('Article pour aller plus loin (facultatif)', b.article)));
        return b;
      }

      var err = h('div', { role: 'alert' });
      var etat = h('p', { class: 'r-aide', 'aria-live': 'polite' });
      var bouton = h('button', { type: 'button', class: 'r-btn r-btn--vert', onclick: enregistrer }, 'Publier les changements');

      function enregistrer() {
        vider(err);
        var erreurs = [], questions = [];
        blocs.forEach(function (b, i) {
          var q = { question: b.question.value.trim(), reponse: b.reponse.value.trim(), article: b.article.value };
          if (!q.question && !q.reponse) return;
          if (!q.question) erreurs.push('Question ' + (i + 1) + ' : écris la question.');
          if (!q.reponse) erreurs.push('Question ' + (i + 1) + ' : écris la réponse.');
          if (/[<>]/.test(q.question + q.reponse)) erreurs.push('Question ' + (i + 1) + ' : les signes < et > ne sont pas acceptés.');
          /* la source notée pour une réponse est gardée tant que celle-ci ne change pas */
          var avant = initial.questions.filter(function (x) { return x.question === q.question && x.reponse === q.reponse; })[0] || {};
          q.source = avant.source || ''; q.relire = avant.relire || '';
          questions.push(q);
        });
        if (/[<>]/.test(intro.value)) erreurs.push('Introduction : les signes < et > ne sont pas acceptés.');
        if (erreurs.length) {
          ajouter(err, h('div', { class: 'r-alerte' }, h('strong', { text: 'Avant de publier :' }), h('ul', null, erreurs.map(function (x) { return h('li', { text: x }); }))));
          err.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
        var nouveau = { intro: intro.value.trim(), questions: questions };
        if (JSON.stringify(nouveau) === depart) { toast('Rien n’a changé.'); return; }
        confirmer('Publier ces changements ?', 'La page « ' + PAGES_QUESTIONS[rubrique] + ' » sera à jour sur agora-media.fr d’ici 1 à 2 minutes.', 'Publier').then(function (oui) {
          if (!oui) return;
          var branche = 'redaction/questions-' + ascii(rubrique.normalize('NFD').replace(/[\u0300-\u036f]/g, '')) + '-' + Date.now().toString(36);
          etat.textContent = 'Enregistrement…';
          /* relecture du fichier juste avant d'écrire : on ne remplace que cette rubrique,
             et jamais le travail qu'un collègue vient de publier */
          var envoyee = false;
          occupe(bouton, lireJSON(FICHIER_QUESTIONS).then(function (actuel) {
            if (JSON.stringify(actuel[rubrique]) !== depart) throw new Error('Quelqu’un vient de modifier cette rubrique. Copie tes textes, recharge la page, puis recommence.');
            actuel[rubrique] = nouveau;
            return commit(branche, [{ chemin: FICHIER_QUESTIONS, contenu: JSON.stringify(actuel, null, 1) + '\n' }], 'FAQ : ' + PAGES_QUESTIONS[rubrique] + '\n\nModifié par ' + session.nom + '.');
          }).then(function () {
            envoyee = true;
            return proposer(branche, 'FAQ : ' + PAGES_QUESTIONS[rubrique]);
          }).then(function (pr) {
            return publier({ type: 'questions', pr: pr, branche: branche }, function (m) { etat.textContent = m; });
          }).then(function () {
            window.onbeforeunload = null;
            toast('FAQ publiée ✔ (1 à 2 minutes)');
            if (location.hash === '#/faq/' + encodeURIComponent(rubrique) || location.hash === '#/faq') vueQuestions(rubrique);
          }).catch(function (e) {
            etat.textContent = '';
            toast(e.message, true);
            /* pas de proposition orpheline : les textes restent à l'écran pour un nouvel essai */
            if (envoyee) return api('abandonner', { branche: branche }).catch(function () { /* déjà supprimée */ });
          }));
        });
      }

      afficher(
        h('h1', { class: 'r-titre-page', text: 'FAQ' }),
        h('p', { class: 'r-sous-titre', text: aPropos ? 'Les questions sur le média, affichées dans la page « À propos » : six au maximum.' : 'L’introduction, affichée sous le titre, et trois questions, sous les articles.' }),
        h('nav', { class: 'r-onglets', 'aria-label': 'Page' }, Object.keys(PAGES_QUESTIONS).map(function (k) {
          return h('a', { class: 'r-btn ' + (k === rubrique ? '' : 'r-btn--clair'), href: '#/faq/' + encodeURIComponent(k), 'aria-current': k === rubrique ? 'page' : null }, PAGES_QUESTIONS[k]);
        })),
        aPropos ? null : h('div', { class: 'r-carte' }, champ('Introduction', intro, 'Une ou deux phrases sous le titre de la page. Laisse vide pour ne rien afficher.')),
        blocs.map(function (b) { return b.element; }),
        err,
        h('div', { class: 'r-carte r-actions r-actions--fin u-collant' }, etat,
          h('a', { class: 'r-btn r-btn--clair', href: new URL('../' + rubrique, location.href).href, target: '_blank', rel: 'noopener' }, 'Voir la page'), bouton));
    }).catch(erreurVue);
  }

  /* ================================================================ équipe (admin) */

  function slugPersonne(nom) { return slugifier(nom).normalize('NFD').replace(/[̀-ͯ]/g, ''); }

  /* Les comptes sont modifiés via une pull request validée aussitôt par l'admin. */
  function enregistrerEquipe(fichiers, message, surEtape) {
    var branche = 'redaction/equipe-' + Date.now().toString(36);
    surEtape('Enregistrement…');
    return commit(branche, fichiers, message).then(function () {
      return proposer(branche, 'Équipe : ' + message);
    }).then(function (pr) {
      return publier({ type: 'equipe', pr: pr, branche: branche }, surEtape);
    });
  }

  /* Le robot rédacteur dépose des brouillons de guides. Sa clé ne lui permet rien d'autre. */
  function carteRobot(actif) {
    var zone = h('div', { class: 'u-mt16' });
    var bCle = h('button', { type: 'button', class: 'r-btn' + (actif ? ' r-btn--clair' : '') }, actif ? 'Remplacer la clé' : 'Créer la clé');
    bCle.addEventListener('click', function () {
      confirmer(actif ? 'Remplacer la clé du robot ?' : 'Activer le robot ?', actif ? 'L’ancienne clé ne fonctionnera plus.' : 'Il pourra déposer des brouillons, mais jamais publier.', actif ? 'Remplacer' : 'Activer').then(function (oui) {
        if (!oui) return;
        occupe(bCle, api('robot-cle').then(function (x) {
          vider(zone).appendChild(h('div', { class: 'r-secret' }, h('span', { class: 'r-aide', text: 'Clé créée. Elle ne sera plus affichée.' }), h('button', { type: 'button', class: 'r-btn', onclick: function () {
            navigator.clipboard.writeText(x.cle).then(function () { toast('Clé copiée.'); }, function () { toast('Copie impossible : autorise le presse-papiers.', true); });
          } }, 'Copier la clé')));
        }).catch(function (e) { toast(e.message, true); }));
      });
    });
    var bCouper = h('button', { type: 'button', class: 'r-btn r-btn--rouge' }, 'Couper');
    bCouper.addEventListener('click', function () {
      confirmer('Couper l’accès du robot ?', 'Il ne pourra plus déposer de guides.', 'Couper', true).then(function (oui) {
        if (oui) occupe(bCouper, api('robot-couper').then(function () { toast('Robot coupé ✔'); route(); }).catch(function (e) { toast(e.message, true); }));
      });
    });
    return h('div', { class: 'r-carte u-mt32' },
      h('h2', { class: 'r-section-titre u-mt0', text: 'Robot rédacteur' }),
      h('p', { class: 'r-aide u-mb12', text: (actif ? 'Actif. ' : 'Inactif. ') + 'Il propose des guides dans « À relire ». Seuls les administrateurs les voient, les complètent et décident de les publier.' }),
      h('div', { class: 'r-actions' }, bCle, actif ? bCouper : null), zone);
  }

  function vueEquipe() {
    if (!estAdmin()) { location.hash = '#/'; return; }
    afficher(h('p', { class: 'r-chargement', text: 'Chargement de l’équipe…' }));
    Promise.all([api('equipe'), chargerEquipe(true), api('robot-etat').catch(function () { return null; })]).then(function (r) {
      var comptes = r[0].comptes, journal = r[0].journal, equipe = r[1];
      var etat = h('p', { class: 'r-aide', 'aria-live': 'polite' });
      var nom = h('input', { type: 'text', maxlength: '80' });
      var ident = h('input', { type: 'email', maxlength: '120', autocapitalize: 'none', spellcheck: 'false', autocomplete: 'off' });
      var role = h('select', null, Object.keys(ROLES).map(function (k) { return h('option', { value: k }, ROLES[k]); }));
      var signe = h('input', { type: 'checkbox', checked: true });
      var poste = h('input', { type: 'text', maxlength: '60', value: 'Rédacteur' });
      var linkedin = h('input', { type: 'url', placeholder: 'https://www.linkedin.com/in/…' });
      var auteurExistant = h('select', null, h('option', { value: '' }, 'Nouveau rédacteur (crée sa page)'),
        Object.keys(equipe).map(function (s) { return h('option', { value: s }, equipe[s].nom); }));
      var bAjouter = h('button', { type: 'button', class: 'r-btn' }, 'Créer l’accès');
      bAjouter.addEventListener('click', function () {
        var n = nom.value.trim(), email = normaliserEmail(ident.value);
        if (!n || !EMAIL.test(email)) { toast('Indique un nom et une adresse e-mail valide.', true); return; }
        if (comptes.some(function (c) { return c.email === email; })) { toast('Un accès existe déjà pour cette adresse e-mail.', true); return; }
        var li = linkedin.value.trim();
        if (li && !/^https:\/\/([a-z]+\.)?linkedin\.com\//.test(li)) { toast('Le lien LinkedIn doit commencer par https://www.linkedin.com/', true); return; }
        var auteur = signe.checked && role.value !== 'admin' ? (auteurExistant.value || slugPersonne(n)) : '';
        var nouveau = auteur && !auteurExistant.value;
        if (nouveau && equipe[auteur]) { toast('Un rédacteur porte déjà ce nom : choisis-le dans la liste.', true); return; }
        occupe(bAjouter, (nouveau ? chargerEquipe(true).then(function (eq) {
          eq[auteur] = { nom: n, role: poste.value.trim() || 'Rédacteur', linkedin: li || null };
          return enregistrerEquipe([{ chemin: '_contenu/equipe.json', contenu: JSON.stringify(eq, null, 1) + '\n' }], 'ajout de ' + n, function (m) { etat.textContent = m; });
        }) : Promise.resolve()).then(function () {
          return api('equipe-ajouter', { nom: n, email: email, role: role.value, auteur: auteur });
        }).then(function () {
          toast((role.value === 'admin' ? 'Administrateur créé' : 'Accès créé') + ' ✔ Un e-mail d’invitation vient d’être envoyé à ' + n + '.');
          route();
        }).catch(function (e) { etat.textContent = ''; cache.equipe = null; toast(e.message, true); }));
      });

      /* un administrateur gère l'espace sans signer d'articles : pas de page rédacteur */
      var caseSigne = h('label', { class: 'r-case u-bas' }, signe, 'Signe des articles');
      var infoAdmin = h('p', { class: 'r-aide u-mt18', text: 'Un administrateur gère l’équipe et publie les articles. Il n’a pas de page de rédacteur sur le site.' });
      var zoneAuteur;
      function adapterFormulaire() {
        var admin = role.value === 'admin';
        caseSigne.hidden = admin;
        infoAdmin.hidden = !admin;
        zoneAuteur.hidden = admin || !signe.checked;
      }
      role.addEventListener('change', adapterFormulaire);
      signe.addEventListener('change', adapterFormulaire);

      function boutonsCompte(c) {
        if (c.id === session.compte) return null;
        var choix = h('select', { 'aria-label': 'Rôle de ' + c.nom }, Object.keys(ROLES).map(function (k) { return h('option', { value: k, selected: k === c.role }, ROLES[k]); }));
        choix.addEventListener('change', function () {
          confirmer('Changer le rôle de ' + c.nom + ' ?', 'Nouveau rôle : ' + ROLES[choix.value] + '.', 'Changer').then(function (oui) {
            if (!oui) { choix.value = c.role; return; }
            api('equipe-role', { id: c.id, role: choix.value }).then(function () { toast('Rôle changé ✔'); route(); }).catch(function (e) { choix.value = c.role; toast(e.message, true); });
          });
        });
        var b = h('button', { type: 'button', class: 'r-btn r-btn--rouge' }, 'Supprimer');
        b.addEventListener('click', function () {
          confirmer('Supprimer l’accès de ' + c.nom + ' ?', 'L’accès est coupé immédiatement. Ses articles restent en ligne.', 'Supprimer', true).then(function (oui) {
            if (oui) occupe(b, api('equipe-supprimer', { id: c.id }).then(function () { toast('Accès supprimé ✔'); route(); }).catch(function (e) { toast(e.message, true); }));
          });
        });
        var bLien = h('button', { type: 'button', class: 'r-btn r-btn--clair' }, c.actif ? 'Nouveau mot de passe' : 'Renvoyer l’invitation');
        bLien.addEventListener('click', function () {
          confirmer(c.actif ? 'Envoyer un lien à ' + c.nom + ' ?' : 'Renvoyer l’invitation à ' + c.nom + ' ?', 'Un lien personnel pour choisir son mot de passe sera envoyé à ' + c.email + '. Il est valable 7 jours.' + (c.actif ? ' Son mot de passe actuel fonctionne jusque-là.' : ''), 'Envoyer').then(function (oui) {
            if (oui) occupe(bLien, api('equipe-lien', { id: c.id }).then(function () { toast('Lien envoyé ✔'); }).catch(function (e) { toast(e.message, true); }));
          });
        });
        return [h('div', { class: 'r-champ' }, choix), bLien, b];
      }

      afficher(
        h('h1', { class: 'r-titre-page', text: 'Équipe' }),
        h('p', { class: 'r-sous-titre', text: 'Crée les accès des rédacteurs. Chacun choisit lui-même son mot de passe.' }),
        h('h2', { class: 'r-section-titre', text: 'Accès existants' }),
        h('div', { class: 'r-liste' }, comptes.map(function (c) {
          return ligne(null, c.nom, ROLES[c.role] + ' · ' + c.email + ' · ' + (c.vu ? 'vu le ' + dateFr(new Date(c.vu * 1000).toISOString()) : 'jamais connecté·e'), null, boutonsCompte(c));
        })),
        h('div', { class: 'r-carte u-mt32' },
          h('h2', { class: 'r-section-titre u-mt0', text: 'Ajouter un membre' }),
          h('p', { class: 'r-aide u-mb12', text: 'La personne reçoit un e-mail qui lui explique comment choisir son mot de passe.' }),
          h('div', { class: 'r-grille' }, champ('Nom complet', nom), champ('Adresse e-mail (sert d’identifiant, jamais publiée)', ident), champ('Rôle', role),
            caseSigne),
          infoAdmin,
          zoneAuteur = h('div', { class: 'r-grille r-grille--3 u-mt18' }, champ('Rédacteur', auteurExistant, 'Choisis son nom s’il a déjà des articles sur le site.'), champ('Poste affiché', poste), champ('LinkedIn (facultatif)', linkedin)),
          h('div', { class: 'r-actions u-mt18' }, bAjouter, etat)),
        r[2] ? carteRobot(r[2].actif) : null,
        h('h2', { class: 'r-section-titre', text: 'Dernières actions' }),
        h('div', { class: 'r-carte' }, h('ul', null, journal.map(function (j) {
          return h('li', { class: 'r-aide', text: new Date(j.quand * 1000).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) + ' · ' + (j.nom || '') + ' · ' + j.action + (j.detail ? ' · ' + j.detail : '') });
        }))));
      adapterFormulaire();
    }).catch(erreurVue);
  }

  /* ================================================================ routes */

  function route() {
    /* une boîte de dialogue restée ouverte ne doit pas survivre à un changement d'écran */
    document.querySelectorAll('dialog.r-dialogue[open]').forEach(function (d) { d.dispatchEvent(new Event('cancel')); });
    var hash = location.hash.replace(/^#\/?/, '');
    var lien = hash.match(/^mot-de-passe\/([0-9a-f]{48})$/);
    if (lien) return vueMotDePasse(lien[1]);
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
    if (p[0] === 'compte') return vueCompte();
    if (p[0] === 'nouveau') return vueEditer(null);
    if (p[0] === 'editer') return vueEditer(p.slice(1).join('/'));
    if (p[0] === 'relecture') return vueRelecture();
    if (p[0] === 'relire') return vueRelire(p[1]);
    if (p[0] === 'faq' || p[0] === 'questions') return vueQuestions(decodeURIComponent(p[1] || '').normalize('NFC'));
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
  /* déjà connecté sur cet appareil ? */
  api('moi').then(function (r) { return r.compte ? entrer(r) : route(); }).catch(function () { route(); });
})();

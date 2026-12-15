/* Agora — comportements partagés : menu mobile et carrousel des dernières vidéos. */

/* -------------------------------------- Adresses sans « .html » dans la barre
   Le site est servi sans extension (agora-media.fr/contact). Si un visiteur
   arrive par une ancienne adresse en .html, on la nettoie sans recharger.    */
(function () {
  var p = location.pathname;
  if (location.protocol === 'file:' || !/\.html$/.test(p) || !window.history || !history.replaceState) return;
  var propre = p.replace(/(^|\/)index\.html$/, '$1').replace(/\.html$/, '');
  history.replaceState(null, '', propre + location.search + location.hash);
})();

/* ------------------------------------------------ Menu de navigation mobile */
(function () {
  var toggle = document.querySelector('.nav-toggle');
  var nav = document.getElementById('site-nav');
  if (!toggle || !nav) return;

  toggle.addEventListener('click', function () {
    var open = nav.classList.toggle('is-open');
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
})();

/* ------------------------------------------------------ Pages d'une rubrique
   Tous les articles sont dans la page (Google les voit tous, à une seule adresse) ;
   on en affiche 9 à la fois, ou 8 quand la grille en montre 2 par ligne.
   Le numéro est gardé après le # : le bouton Retour ramène à la bonne page.   */
(function () {
  var nav = document.querySelector('.pagination[data-par-page]'), grille = document.querySelector('.post-list');
  if (!nav || !grille) return;
  var cartes = Array.prototype.slice.call(grille.querySelectorAll('.post-card'));
  var maximum = +nav.getAttribute('data-par-page'), taille = parPage(), page = 1;

  function parPage() { return getComputedStyle(grille).gridTemplateColumns.split(' ').length === 2 ? maximum - 1 : maximum; }
  function pageDemandee() { var m = location.hash.match(/^#page-(\d+)$/); return m ? +m[1] : 1; }
  function lien(n, sens) {
    var ici = n === page, a = document.createElement(ici ? 'span' : 'a');
    a.className = 'pagination__lien' + (sens ? ' pagination__lien--' + sens : '');
    if (!sens) a.textContent = n;
    if (ici) { a.setAttribute('aria-current', 'page'); return a; }
    a.href = '#page-' + n;
    a.setAttribute('aria-label', sens === 'avant' ? 'Page précédente' : sens === 'apres' ? 'Page suivante' : 'Page ' + n);
    return a;
  }
  function afficher(n) {
    var pages = Math.max(1, Math.ceil(cartes.length / taille));
    page = Math.min(Math.max(n, 1), pages);
    cartes.forEach(function (c, i) { c.hidden = Math.floor(i / taille) + 1 !== page; });
    while (nav.firstChild) nav.removeChild(nav.firstChild);
    nav.hidden = pages < 2;
    if (page > 1) nav.appendChild(lien(page - 1, 'avant'));
    for (var i = 1; i <= pages; i++) nav.appendChild(lien(i));
    if (page < pages) nav.appendChild(lien(page + 1, 'apres'));
  }

  window.addEventListener('hashchange', function () {
    if (location.hash && !/^#page-\d+$/.test(location.hash)) return;
    afficher(pageDemandee());
    var calme = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.querySelector('.category-header').scrollIntoView({ behavior: calme ? 'auto' : 'smooth' });
    cartes[(page - 1) * taille].focus({ preventScroll: true });
  });
  /* téléphone tourné, fenêtre redimensionnée : on reste sur les mêmes articles */
  window.addEventListener('resize', function () {
    var t = parPage();
    if (t === taille) return;
    var premier = (page - 1) * taille;
    taille = t;
    afficher(Math.floor(premier / taille) + 1);
    if (location.hash) history.replaceState(null, '', page > 1 ? '#page-' + page : location.pathname);
  });
  afficher(pageDemandee());
})();

/* -------------------------------------------- Nombre de lectures d'un article
   Une page chargée = une vue, sans cookie ni donnée personnelle (chiffres affichés
   seulement dans l'espace rédaction). L'envoi est confirmé par le serveur ; sinon il est
   retenté avec le même numéro, pour ne jamais compter deux fois le même chargement. */
(function () {
  var m = location.pathname.match(/^\/article\/([^\/]+?)(?:\.html)?\/?$/);
  if (!m || location.hostname !== 'agora-media.fr') return;
  var ADRESSE = 'https://www.agora-media.fr/api/vue', ATTENTES = [2000, 8000, 30000];
  var article, numero = '', confirme = false, essai = 0;
  try { article = decodeURIComponent(m[1]).normalize('NFC'); } catch (e) { return; }
  while (numero.length < 24) numero += Math.random().toString(36).slice(2);
  numero = numero.slice(0, 24);

  function secours() {
    new Image().src = ADRESSE + '?a=' + encodeURIComponent(article) + '&i=' + numero;
  }
  function rate() {
    if (confirme) return;
    if (essai < ATTENTES.length) setTimeout(envoyer, ATTENTES[essai++]);
    else secours();
  }
  function envoyer() {
    if (confirme) return;
    if (!window.fetch) { secours(); return; }
    fetch(ADRESSE, { method: 'POST', body: article + '|' + numero, headers: { 'Content-Type': 'text/plain' }, credentials: 'omit', keepalive: true })
      .then(function (r) { if (r.ok) confirme = true; else rate(); }, rate);
  }
  /* page quittée avant la confirmation : dernier envoi, que le navigateur termine seul */
  window.addEventListener('pagehide', function () {
    if (confirme || !navigator.sendBeacon) return;
    try { navigator.sendBeacon(ADRESSE, new Blob([article + '|' + numero], { type: 'text/plain' })); } catch (e) {}
  });
  /* page préparée d'avance par le navigateur : comptée seulement si elle est vraiment ouverte */
  if (document.prerendering) document.addEventListener('prerenderingchange', envoyer, { once: true });
  else envoyer();
})();

/* ------------------------------------------- Accord du visiteur pour YouTube */
var agoraYoutube = (function () {
  /* Accord du visiteur pour YouTube : donné avec les cookies (analytics.js). S'il ne les a
     pas acceptés, on le redemande pour les vidéos seulement ; ce choix est retenu 6 mois
     et retiré par « Gestion des cookies » > Refuser. */
  var CLE_YOUTUBE = 'agora-youtube';
  function youtubeAccepte() {
    if (window.agoraConsentement && window.agoraConsentement() === 'oui') return true;
    try { return Date.now() - Number(localStorage.getItem(CLE_YOUTUBE)) < 1000 * 60 * 60 * 24 * 182; } catch (e) { return false; }
  }
  function demanderYoutube(lire, annuler) {
    var ancienne = document.querySelector('.cookies--video');
    if (ancienne) ancienne.remove();
    var focus = document.activeElement;
    var boite = document.createElement('div');
    boite.className = 'cookies cookies--video';
    boite.setAttribute('role', 'dialog');
    boite.setAttribute('aria-labelledby', 'video-titre');
    boite.innerHTML =
      '<div class="cookies__inner">' +
        '<button type="button" class="cookies__fermer" data-video="non" aria-label="Fermer sans lire la vidéo">×</button>' +
        '<p class="cookies__titre" id="video-titre">Lire cette vidéo sur YouTube ?</p>' +
        '<p class="cookies__texte">La vidéo est hébergée par YouTube (Google). En la lisant, vous acceptez que Google ' +
        'reçoive votre adresse IP et puisse déposer des cookies. Votre choix est retenu 6 mois ; vous pouvez le retirer ' +
        'via « Gestion des cookies » en bas de page.</p>' +
        '<div class="cookies__actions">' +
          '<button type="button" class="cookies__btn" data-video="non">Refuser</button>' +
          '<button type="button" class="cookies__btn" data-video="oui">Accepter et lire</button>' +
        '</div>' +
      '</div>';
    function fermer(oui) {
      boite.remove();
      if (focus && focus.focus) focus.focus();
      if (!oui) { annuler(); return; }
      try { localStorage.setItem(CLE_YOUTUBE, String(Date.now())); } catch (e) {}
      lire();
    }
    boite.addEventListener('click', function (e) {
      var b = e.target.closest('[data-video]');
      if (b) fermer(b.getAttribute('data-video') === 'oui');
    });
    boite.addEventListener('keydown', function (e) { if (e.key === 'Escape') fermer(false); });
    document.body.appendChild(boite);
    boite.querySelector('.cookies__btn').focus();
  }

  return { accepte: youtubeAccepte, demander: demanderYoutube };
})();

/* ---------------------------------------------- Vidéo intégrée à un article */
(function () {
  document.querySelectorAll('.article-video__lire').forEach(function (bouton) {
    function lire() {
      var cadre = document.createElement('iframe');
      cadre.referrerPolicy = 'strict-origin-when-cross-origin';   /* sans l'adresse du site, YouTube refuse (erreur 153) */
      cadre.src = 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(bouton.getAttribute('data-videoid')) + '?autoplay=1&rel=0';
      cadre.title = bouton.getAttribute('aria-label');
      cadre.allow = 'autoplay; encrypted-media';
      cadre.allowFullscreen = true;
      var boite = document.createElement('div');
      boite.className = 'shorts__item article-video__lire';
      boite.appendChild(cadre);
      bouton.replaceWith(boite);
    }
    bouton.addEventListener('click', function () {
      if (agoraYoutube.accepte()) lire(); else agoraYoutube.demander(lire, function () {});
    });
  });
})();

/* ------------------------- Carrousel des dernières vidéos de la chaîne YouTube
   La liste et les vignettes sont servies par le site lui-même (récupérées par
   _outils/videos.py à la publication) : le navigateur du visiteur ne contacte
   YouTube qu'après son accord, au moment de lire une vidéo (RGPD).
   Défilement automatique en boucle, qui s'efface devant le visiteur : il s'arrête
   au survol, au toucher ou au clavier, reprend après un court délai, et ne tourne
   pas quand le carrousel est hors de l'écran ou que l'appareil demande moins
   d'animations. La vidéo se lit en grand, dans une fenêtre qui se ferme.      */
(function () {
  var track = document.getElementById('shorts-track');
  var viewport = document.getElementById('shorts-viewport');
  if (!track || !viewport) return;

  var VITESSE = 80;          // pixels par seconde (comme l’ancien carrousel)
  var REPRISE = 2500;        // délai avant de reprendre, en millisecondes
  var calme = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var visible = true, pauseJusqua = 0, survol = false, lecteurOuvert = false, position = 0;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  fetch('assets/videos/videos.json')
    .then(function (res) {
      if (!res.ok) throw new Error('liste de vidéos indisponible');
      return res.json();
    })
    .then(function (data) {
      var videos = (data || []).slice(0, 15);
      if (!videos.length) throw new Error('flux vide');
      // Trois copies pour que la boucle paraisse sans fin ; seules les vignettes de la
      // première copie sont lues par les lecteurs d'écran et accessibles au clavier.
      var html = '';
      for (var copie = 0; copie < 3; copie++) {
        html += videos.map(function (v) {
          var id = esc(v.id), titre = esc(v.titre);
          return '<button type="button" class="shorts__item" data-videoid="' + id + '" data-titre="' + titre + '"' +
            (copie ? ' tabindex="-1" aria-hidden="true"' : ' aria-label="Lire la vidéo : ' + titre + '"') + '>' +
            '<img src="assets/videos/' + id + '.jpg" alt="" loading="lazy" decoding="async" width="140" height="250">' +
            '<span class="shorts__play"></span></button>';
        }).join('');
      }
      track.innerHTML = html;
      track.setAttribute('role', 'list');
      viewport.setAttribute('aria-label', 'Dernières vidéos d’Agora');
      installer();
    })
    .catch(function (err) {
      console.error(err);
      track.innerHTML = '<p class="shorts__status">Impossible de charger les vidéos.</p>';
    });

  function pause() { pauseJusqua = Date.now() + REPRISE; }

  function installer() {
    var tiers = function () { return track.scrollWidth / 3; };
    viewport.scrollLeft = position = tiers();   // départ sur la copie du milieu : on peut aussi remonter

    // Le visiteur prend la main : survol, toucher, molette, clavier
    viewport.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse') survol = true; });
    viewport.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') { survol = false; pause(); } });
    ['touchstart', 'touchmove', 'wheel', 'focusin', 'keydown'].forEach(function (ev) {
      viewport.addEventListener(ev, pause, { passive: true });
    });

    // Glisser à la souris (au doigt, le défilement natif du navigateur suffit)
    var glisse = null, aGlisse = false;
    viewport.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      glisse = { x: e.clientX, depart: viewport.scrollLeft }; aGlisse = false;
    });
    window.addEventListener('pointermove', function (e) {
      if (!glisse) return;
      var d = e.clientX - glisse.x;
      if (Math.abs(d) > 5) { aGlisse = true; viewport.classList.add('is-glisse'); }
      if (aGlisse) { viewport.scrollLeft = glisse.depart - d; pause(); }
    });
    window.addEventListener('pointerup', function () { glisse = null; viewport.classList.remove('is-glisse'); });

    // Boucle sans fin, que le défilement soit automatique ou fait par le visiteur
    viewport.addEventListener('scroll', function () {
      var t = tiers();
      if (viewport.scrollLeft < t * 0.5) viewport.scrollLeft += t;
      else if (viewport.scrollLeft > t * 1.5) viewport.scrollLeft -= t;
    }, { passive: true });

    // Lecture d'une vidéo (un clic qui terminait un glissement n'ouvre rien)
    track.addEventListener('click', function (e) {
      var b = e.target.closest('.shorts__item');
      if (!b || aGlisse) { aGlisse = false; return; }
      var ouvrir = function () { ouvrirLecteur(b.getAttribute('data-videoid'), b.getAttribute('data-titre'), b); };
      if (agoraYoutube.accepte()) ouvrir(); else { lecteurOuvert = true; agoraYoutube.demander(function () { lecteurOuvert = false; ouvrir(); }, function () { lecteurOuvert = false; pause(); }); }
    });

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (e) { visible = e[0].isIntersecting; }).observe(viewport);
    }

    var avant = null;
    (function etape(maintenant) {
      if (avant !== null && !calme && visible && !survol && !glisse && !lecteurOuvert
          && !document.hidden && Date.now() > pauseJusqua) {
        // position suivie à part : certains navigateurs arrondissent scrollLeft au pixel
        if (Math.abs(viewport.scrollLeft - position) > 2) position = viewport.scrollLeft;
        position += VITESSE * Math.min(maintenant - avant, 100) / 1000;
        viewport.scrollLeft = position;
        if (Math.abs(viewport.scrollLeft - position) > 2) position = viewport.scrollLeft;
      } else {
        position = viewport.scrollLeft;
      }
      avant = maintenant;
      requestAnimationFrame(etape);
    })(performance.now());
  }

  /* Lecteur en grand, au format vertical des Shorts */
  function ouvrirLecteur(id, titre, origine) {
    lecteurOuvert = true;
    var fond = document.createElement('div');
    fond.className = 'shorts-lecteur';
    fond.setAttribute('role', 'dialog');
    fond.setAttribute('aria-modal', 'true');
    fond.setAttribute('aria-label', titre);
    fond.innerHTML = '<div class="shorts-lecteur__cadre">' +
      '<button type="button" class="shorts-lecteur__fermer" aria-label="Fermer la vidéo">×</button>' +
      '<iframe src="https://www.youtube-nocookie.com/embed/' + encodeURIComponent(id) + '?autoplay=1&rel=0&playsinline=1" ' +
      'title="' + esc(titre) + '" referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe></div>';
    function fermer() {
      fond.remove();
      document.removeEventListener('keydown', touche);
      document.documentElement.classList.remove('shorts-lecteur-ouvert');
      lecteurOuvert = false; pause();
      if (origine && origine.focus) origine.focus({ preventScroll: true });
    }
    function touche(e) { if (e.key === 'Escape') fermer(); }
    fond.addEventListener('click', function (e) { if (e.target === fond || e.target.closest('.shorts-lecteur__fermer')) fermer(); });
    document.addEventListener('keydown', touche);
    document.body.appendChild(fond);
    document.documentElement.classList.add('shorts-lecteur-ouvert');
    fond.querySelector('.shorts-lecteur__fermer').focus();
  }
})();

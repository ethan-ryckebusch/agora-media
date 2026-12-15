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
   Compteur sans cookie ni donnée personnelle, affiché seulement dans l'espace rédaction. */
(function () {
  var m = location.pathname.match(/^\/article\/([^\/]+?)(?:\.html)?\/?$/);
  if (!m || !navigator.sendBeacon || location.hostname !== 'agora-media.fr') return;
  try { navigator.sendBeacon('https://www.agora-media.fr/api/vue', new Blob([decodeURIComponent(m[1]).normalize('NFC')], { type: 'text/plain' })); } catch (e) {}
})();

/* ------------------------------------- Reels Instagram : accord et lecteur */
var agoraReels = (function () {
  /* Accord du visiteur pour Instagram : donné avec les cookies (analytics.js). S'il ne les a
     pas acceptés, on le redemande pour les vidéos seulement ; ce choix est retenu 6 mois
     et retiré par « Gestion des cookies » > Refuser. */
  var CLE = 'agora-instagram';
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function adresse(id) { return 'https://www.instagram.com/reel/' + encodeURIComponent(id) + '/'; }
  function accepte() {
    if (window.agoraConsentement && window.agoraConsentement() === 'oui') return true;
    try { return Date.now() - Number(localStorage.getItem(CLE)) < 1000 * 60 * 60 * 24 * 182; } catch (e) { return false; }
  }
  function demander(id, lire, annuler) {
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
        '<p class="cookies__titre" id="video-titre">Lire cette vidéo Instagram ici ?</p>' +
        '<p class="cookies__texte">La vidéo est hébergée par Instagram (Meta). En la lisant, vous acceptez que Meta ' +
        'reçoive votre adresse IP et puisse déposer des cookies. Votre choix est retenu 6 mois ; vous pouvez le retirer ' +
        'via « Gestion des cookies » en bas de page. Vous pouvez aussi ' +
        '<a href="' + adresse(id) + '" target="_blank" rel="noopener">la regarder sur Instagram</a>.</p>' +
        '<div class="cookies__actions">' +
          '<button type="button" class="cookies__btn" data-video="non">Refuser</button>' +
          '<button type="button" class="cookies__btn" data-video="oui">Accepter et lire</button>' +
        '</div>' +
      '</div>';
    function fermer(oui) {
      boite.remove();
      if (focus && focus.focus) focus.focus();
      if (!oui) { annuler(); return; }
      try { localStorage.setItem(CLE, String(Date.now())); } catch (e) {}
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

  /* Lecteur officiel d'Instagram, en grand */
  function lecteur(id, titre, origine, fini) {
    var fond = document.createElement('div');
    fond.className = 'shorts-lecteur';
    fond.setAttribute('role', 'dialog');
    fond.setAttribute('aria-modal', 'true');
    fond.setAttribute('aria-label', titre);
    fond.innerHTML = '<div class="shorts-lecteur__cadre">' +
      '<button type="button" class="shorts-lecteur__fermer" aria-label="Fermer la vidéo">×</button>' +
      '<iframe src="' + adresse(id) + 'embed/" title="' + esc(titre) + '" referrerpolicy="strict-origin-when-cross-origin" ' +
      'allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen></iframe></div>';
    // La vignette (servie par le site) reste visible le temps qu'Instagram se charge
    var cadre = fond.querySelector('.shorts-lecteur__cadre'), vignette = origine && origine.querySelector('img');
    if (vignette) cadre.style.backgroundImage = 'url("' + vignette.src + '")';
    fond.querySelector('iframe').addEventListener('load', function () { cadre.style.backgroundImage = ''; this.style.background = '#fff'; });
    function fermer() {
      fond.remove();
      document.removeEventListener('keydown', touche);
      document.documentElement.classList.remove('shorts-lecteur-ouvert');
      if (origine && origine.focus) origine.focus({ preventScroll: true });
      fini();
    }
    function touche(e) { if (e.key === 'Escape') fermer(); }
    fond.addEventListener('click', function (e) { if (e.target === fond || e.target.closest('.shorts-lecteur__fermer')) fermer(); });
    document.addEventListener('keydown', touche);
    document.body.appendChild(fond);
    document.documentElement.classList.add('shorts-lecteur-ouvert');
    fond.querySelector('.shorts-lecteur__fermer').focus();
  }

  /* Ouvre un Reel, après accord. « fini » est appelé à la fermeture ou au refus. */
  function ouvrir(bouton, fini) {
    var id = bouton.getAttribute('data-videoid'), titre = bouton.getAttribute('data-titre') || 'Vidéo d’Agora';
    var lire = function () { lecteur(id, titre, bouton, fini); };
    if (accepte()) lire(); else demander(id, lire, fini);
  }
  return { ouvrir: ouvrir, esc: esc };
})();

/* ---------------------------------------------- Reel intégré à un article */
document.querySelectorAll('.article-video__lire').forEach(function (bouton) {
  bouton.addEventListener('click', function () { agoraReels.ouvrir(bouton, function () {}); });
});

/* ---------------------------------- Carrousel des derniers Reels Instagram
   La liste et les vignettes sont servies par le site lui-même (récupérées par
   _outils/reels.py à la publication) : le navigateur du visiteur ne contacte
   Instagram qu'après son accord, au moment de lire une vidéo (RGPD).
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

  var esc = agoraReels.esc;

  fetch('assets/reels/reels.json')
    .then(function (res) {
      if (!res.ok) throw new Error('liste de vidéos indisponible');
      return res.json();
    })
    .then(function (data) {
      var videos = (data || []).slice(0, 15);
      if (!videos.length) throw new Error('flux vide');
      // Trois copies pour que la boucle paraisse sans fin ; seules les vignettes de la
      // première copie sont lues par les lecteurs d'écran et accessibles au clavier.
      // Une copie doit être plus large que l'écran : une liste courte est répétée.
      var uniques = videos.length, base = videos;
      while (videos.length * 152 < 2600) videos = videos.concat(base);
      var html = '';
      for (var copie = 0; copie < 3; copie++) {
        html += videos.map(function (v, rang) {
          var id = esc(v.id), titre = esc(v.titre);
          return '<button type="button" class="shorts__item" data-videoid="' + id + '" data-titre="' + titre + '"' +
            (copie || rang >= uniques ? ' tabindex="-1" aria-hidden="true"' : ' aria-label="Lire la vidéo : ' + titre + '"') + '>' +
            '<img src="assets/reels/' + id + '.jpg" alt="" loading="lazy" decoding="async" width="140" height="250">' +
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
      lecteurOuvert = true;
      agoraReels.ouvrir(b, function () { lecteurOuvert = false; pause(); });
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
})();

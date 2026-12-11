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

/* -------------------------------------------- Nombre de lectures d'un article
   Compteur sans cookie ni donnée personnelle, affiché seulement dans l'espace rédaction. */
(function () {
  var m = location.pathname.match(/^\/article\/([^\/]+?)(?:\.html)?\/?$/);
  if (!m || !navigator.sendBeacon || location.hostname !== 'agora-media.fr') return;
  try { navigator.sendBeacon('https://www.agora-media.fr/api/vue', new Blob([decodeURIComponent(m[1]).normalize('NFC')], { type: 'text/plain' })); } catch (e) {}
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
   YouTube qu'après son accord, au moment de lire une vidéo (RGPD).          */
(function () {
  var track = document.getElementById('shorts-track');
  var viewport = document.getElementById('shorts-viewport');
  if (!track || !viewport) return;

  var videos = [];
  var autoScrollSpeed = 1.5;
  var isAutoScrolling = true;
  var isDragging = false;
  var dragStartX = 0;
  var scrollStartX = 0;

  fetch('assets/videos/videos.json')
    .then(function (res) {
      if (!res.ok) throw new Error('liste de vidéos indisponible');
      return res.json();
    })
    .then(function (data) {
      videos = (data || []).slice(0, 15);
      if (!videos.length) throw new Error('flux vide');
      // Trois copies pour que le défilement paraisse infini.
      track.innerHTML = thumbnails() + thumbnails() + thumbnails();
      setupInteractions();
      startAutoScroll();
    })
    .catch(function (err) {
      console.error(err);
      track.innerHTML = '<p class="shorts__status">Impossible de charger les vidéos.</p>';
    });

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function thumbnails() {
    return videos.map(function (item) {
      var id = esc(item.id);
      return '<div class="shorts__item" data-videoid="' + id + '" title="' + esc(item.titre) + '">' +
        '<img src="assets/videos/' + id + '.jpg" alt="' + esc(item.titre) + '" />' +
        '<div class="shorts__play"></div></div>';
    }).join('');
  }

  var enAttente = false;   // question affichée : on fige le défilement

  function setupInteractions() {
    track.querySelectorAll('.shorts__item').forEach(function (thumb) {
      var player = null;

      thumb.addEventListener('mouseenter', function () { isAutoScrolling = false; });
      thumb.addEventListener('mouseleave', function () { if (!player) isAutoScrolling = true; });

      thumb.addEventListener('click', function (e) {
        e.stopPropagation();
        if (player) return;
        if (agoraYoutube.accepte()) { lire(); return; }
        enAttente = true;
        agoraYoutube.demander(function () { enAttente = false; lire(); }, function () { enAttente = false; isAutoScrolling = true; });
      });

      function lire() {
        document.querySelectorAll('.shorts__player').forEach(function (p) { p.remove(); });

        player = document.createElement('div');
        player.className = 'shorts__player';
        player.innerHTML = '<iframe src="https://www.youtube-nocookie.com/embed/' +
          thumb.getAttribute('data-videoid') +
          '?autoplay=1&controls=1&modestbranding=1&rel=0" ' +
          'referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media" allowfullscreen></iframe>';
        thumb.appendChild(player);
        isAutoScrolling = false;

        thumb.addEventListener('mouseleave', function () {
          if (player) { player.remove(); player = null; isAutoScrolling = true; }
        }, { once: true });
      }
    });

    viewport.addEventListener('mousedown', function (e) {
      isDragging = true;
      dragStartX = e.pageX;
      scrollStartX = viewport.scrollLeft;
    });
    window.addEventListener('mouseup', function () { isDragging = false; });
    window.addEventListener('mousemove', function (e) {
      if (!isDragging) return;
      e.preventDefault();
      viewport.scrollLeft = scrollStartX - (e.pageX - dragStartX);
    });
  }

  function startAutoScroll() {
    (function step() {
      if (isAutoScrolling && !isDragging && !enAttente) {
        viewport.scrollLeft += autoScrollSpeed;
        // Retour au premier tiers pour boucler sans saut visible.
        if (viewport.scrollLeft >= track.scrollWidth / 3 * 2) {
          viewport.scrollLeft -= track.scrollWidth / 3;
        }
      }
      requestAnimationFrame(step);
    })();
  }
})();

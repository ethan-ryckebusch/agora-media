/* Agora — consentement aux cookies et mesure d'audience (Google Analytics 4).

   Conforme aux recommandations de la CNIL :
   - aucun cookie de mesure n'est déposé avant un clic sur « Accepter » ;
   - « Refuser » est aussi visible et aussi simple que « Accepter » ;
   - le choix est redemandé au bout de 6 mois ;
   - les cookies Google Analytics expirent au bout de 13 mois maximum ;
   - le choix peut être modifié à tout moment via « Gestion des cookies »
     (lien ajouté dans le pied de page).                                      */
(function () {
  var ID_MESURE = 'G-3ZYEELQH3P';
  var CLE = 'agora-consentement';
  var DUREE_CHOIX = 1000 * 60 * 60 * 24 * 182;   // 6 mois
  var DUREE_COOKIES = 60 * 60 * 24 * 390;         // 13 mois, en secondes
  var EN_LOCAL = location.protocol === 'file:' ||
    /^(localhost|127\.|192\.168\.|\[::1\])/.test(location.hostname);

  /* Le choix est gardé en double (stockage du navigateur et cookie) : si l'un des deux est
     effacé, l'autre le restaure et la bannière n'est pas réaffichée. Ce cookie ne contient
     que la réponse et sa date ; il est dispensé de consentement. */
  function valide(c) {
    return !!c && (c.choix === 'oui' || c.choix === 'non') && Date.now() - c.date < DUREE_CHOIX;
  }

  function lireTout() {
    var local = null, cookie = null;
    try { local = JSON.parse(localStorage.getItem(CLE)); } catch (e) {}
    var m = document.cookie.match(/(?:^|; )agora-consentement=(oui|non)\.(\d+)\.(\d+)/);
    if (m) cookie = { choix: m[1], date: Number(m[2]), version: Number(m[3]) };
    if (!valide(local)) local = null;
    if (!valide(cookie)) cookie = null;
    return local && cookie ? (cookie.date > local.date ? cookie : local) : local || cookie;
  }

  function lireChoix() {
    var c = lireTout();
    return c ? c.choix : null;
  }

  function ecrire(c) {
    try { localStorage.setItem(CLE, JSON.stringify(c)); } catch (e) {}
    document.cookie = CLE + '=' + c.choix + '.' + c.date + '.' + (c.version || 1) +
      '; Max-Age=' + Math.floor((c.date + DUREE_CHOIX - Date.now()) / 1000) + '; Path=/; SameSite=Lax' +
      (location.protocol === 'https:' ? '; Secure' : '');
  }

  function enregistrer(choix) {
    ecrire({ choix: choix, date: Date.now(), version: 3 });
  }

  /* Utilisé par le carrousel vidéo (site.js) : accepter les cookies vaut accord pour Instagram.
     Un « oui » donné avant qu'Instagram soit annoncé (version 3) ne vaut que pour la mesure
     d'audience : la bannière n'est pas réaffichée, la question est posée au clic sur une vidéo. */
  window.agoraConsentement = function () {
    var c = lireTout();
    return c && (c.choix === 'non' || c.version === 3) ? c.choix : null;
  };

  var gaCharge = false;
  function chargerAnalytics() {
    if (gaCharge || EN_LOCAL) return;
    gaCharge = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    gtag('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
    gtag('js', new Date());
    gtag('config', ID_MESURE, { anonymize_ip: true, cookie_expires: DUREE_COOKIES });
    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://www.googletagmanager.com/gtag/js?id=' + ID_MESURE;
    document.head.appendChild(s);
  }

  function effacerCookiesGA() {
    var domaines = ['', location.hostname, '.' + location.hostname.replace(/^www\./, '')];
    document.cookie.split(';').forEach(function (c) {
      var nom = c.split('=')[0].trim();
      if (/^_ga/.test(nom) || nom === '_gid') {
        domaines.forEach(function (d) {
          document.cookie = nom + '=; Max-Age=0; path=/' + (d ? '; domain=' + d : '');
        });
      }
    });
  }

  /* ------------------------------------------------------------ bannière */
  var banniere = null;

  function fermer() {
    if (banniere) { banniere.remove(); banniere = null; }
  }

  function decider(choix) {
    var avant = lireChoix();
    enregistrer(choix);
    fermer();
    if (choix === 'oui') {
      chargerAnalytics();
    } else {
      effacerCookiesGA();
      try { localStorage.removeItem('agora-instagram'); localStorage.removeItem('agora-youtube'); } catch (e) {}   // accord Instagram retiré aussi
      if ((avant === 'oui' && gaCharge) || document.querySelector('.shorts-lecteur')) location.reload();   // décharge GA et Instagram
    }
  }

  function afficher() {
    if (banniere) return;
    banniere = document.createElement('div');
    banniere.className = 'cookies';
    banniere.setAttribute('role', 'dialog');
    banniere.setAttribute('aria-live', 'polite');
    banniere.setAttribute('aria-labelledby', 'cookies-titre');
    banniere.innerHTML =
      '<div class="cookies__inner">' +
        '<button type="button" class="cookies__fermer" aria-label="' + (lireChoix() ? 'Fermer' : 'Fermer et refuser') + '">×</button>' +
        '<p class="cookies__titre" id="cookies-titre">Des cookies pour mieux vous connaître ?</p>' +
        '<p class="cookies__texte">Avec votre accord, nous utilisons Google Analytics pour mesurer ' +
        'l’audience du site, et Instagram (Meta) pour lire nos vidéos directement ici. ' +
        (lireChoix() ? '' : 'Fermer cette fenêtre revient à refuser. ') +
        'Vous pouvez changer d’avis à tout moment via « Gestion des cookies » en bas de page. ' +
        '<a href="/politique-confidentialité">Politique de confidentialité</a></p>' +
        '<div class="cookies__actions">' +
          '<button type="button" class="cookies__btn" data-choix="non">Refuser</button>' +
          '<button type="button" class="cookies__btn" data-choix="oui">Accepter</button>' +
        '</div>' +
      '</div>';
    banniere.addEventListener('click', function (e) {
      var b = e.target.closest('[data-choix]');
      if (b) decider(b.getAttribute('data-choix'));
      else if (e.target.closest('.cookies__fermer')) {
        if (lireChoix()) fermer();        // rouverte via « Gestion des cookies » : rien ne change
        else decider('non');
      }
    });
    document.body.appendChild(banniere);
  }

  /* Lien « Gestion des cookies » dans la colonne « Cadre légal » du pied de page. */
  function ajouterLienPied() {
    var liste = document.querySelector('.site-footer .footer-col__list');
    if (!liste || liste.querySelector('.js-cookies')) return;
    var li = document.createElement('li');
    li.innerHTML = '<a href="#" class="js-cookies">Gestion des cookies</a>';
    li.firstChild.addEventListener('click', function (e) { e.preventDefault(); afficher(); });
    liste.appendChild(li);
  }

  function demarrer() {
    ajouterLienPied();
    var memoire = lireTout();
    if (memoire) ecrire(memoire);   // remet à niveau les deux copies
    var choix = lireChoix();
    if (choix === 'oui') chargerAnalytics();
    else if (choix === null) afficher();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', demarrer);
  else demarrer();
})();

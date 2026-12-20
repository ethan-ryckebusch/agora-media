/* Agora — dessine la story Instagram d'un article (1080 × 1920), d'après le modèle de l'équipe.
   Utilisé par _outils/story/creer.py, dans un Chrome sans fenêtre. */
(function () {
  'use strict';
  var L = 1080, H = 1920, PHOTO = 960, ORANGE = '#ff4e25';
  /* pictogramme du logo (assets/img/logo-agora.svg), centré en 331,2 ; 362,4 */
  var PICTO = ['M597.475 133.612 396.21 17.412c-40.212-23.216-89.754-23.216-129.965 0l-201.264 116.2C24.772 156.828 0 199.732 0 246.164v232.4c0 46.432 24.771 89.337 64.982 112.552l201.264 116.2a130 130 0 0 0 8.16 4.324l131.52 77.062c10.535 6.172 23.79-1.435 23.774-13.645l-.112-87.012 167.887-96.929c40.21-23.215 64.982-66.12 64.982-112.552v-232.4c0-46.432-24.771-89.336-64.982-112.552m-25.74 292.574c0 46.432-24.77 89.337-64.982 112.552L396.211 602.56c-40.212 23.216-89.754 23.216-129.965 0l-86.422-49.896-24.12-13.926c-40.212-23.215-64.983-66.12-64.983-112.552V298.542c0-46.432 24.771-89.336 64.983-112.552l110.542-63.822c40.211-23.216 89.753-23.216 129.965 0l110.542 63.822c40.211 23.216 64.982 66.12 64.982 112.552z',
    'M295.531 272.153h-50.916l-29.61 100.726v79.696h96.853V362.64h-32.376z', 'M431.124 272.153h-50.916l-29.61 100.726v79.696h96.853V362.64h-32.376z'];

  function rectangle(c, x, y, l, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.arcTo(x + l, y, x + l, y + h, r); c.arcTo(x + l, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + l, y, r);
    c.closePath(); c.fill();
  }
  /* La police du site s'arrête à 800 ; un léger contour donne la graisse du modèle. */
  function ecrire(c, t, x, y, gras, max) {
    c.fillText(t, x, y, max);
    c.save(); c.shadowColor = 'transparent'; c.strokeStyle = c.fillStyle; c.lineWidth = gras; c.lineJoin = 'round'; c.strokeText(t, x, y, max); c.restore();
  }
  function ombre(c, couleur, flou, y) { c.shadowColor = couleur; c.shadowBlur = flou; c.shadowOffsetY = y || 0; }

  /* Fonds de la charte « Stories ». Les dégradés sont une grille de 9 × 16 couleurs relevées sur la charte, puis lissées. */
  var FONDS = {
    motif: { nom: 'Motif Agora' },
    orange: { nom: 'Orange uni', uni: '#ff4e23' },
    corail: { nom: 'Corail uni', uni: '#ff6f4c' },
    peche: { nom: 'Dégradé corail et jaune', grain: 2.7, grille: ['f9664ef86750f96954f96d59f9715ff97565f9796cf97e74f98378', 'f9654df96750f96a55f96e5bf97261f97768f97b70f98076f98678', 'f9654cf96751f96b57f96f5df97464f8796bf97d73f98378f98977', 'f9654df96953f96d59f97160f97667f97b6ff98076f98678f98d77', 'f9664ff96a55f96e5cf97363f9786bf97d73f98378f88a77f99076', 'f96751f96c58f9715ff97667f97b6ff98076f98778f98d76f99476', 'f96954f96e5bf97363f8786af97d73f98377f98a77f99177f99775', 'f96b57f9705ff97667f97b6ff98076f98777f98e77f99476f99b75', 'f86e5bf87362f9786bf97d73f98477f98b77f99277f99875f99f75', 'f9705ff87667f87b70f98177f98877f88e76f99576f99c75f9a374', 'f87363f8796cf97e74f98478f88b77f89276f89975f9a075f9a774', 'f97768f97c71f98277f98877f99077f99676f99d75f9a474f9ac73', 'f8796df97f75f98578f98c77f99476f99b75f8a274f9a974f9af73', 'f97d72f98378f98a77f99176f99776f99f75f9a674f8ad73f8b372', 'f88076f98677f98e76f99576f99c75f9a374f9aa73f9b173f9b772', 'f98477f98b77f99276f99975f9a075f9a774f9ae73f9b573f9bc72'] },
    creme: { nom: 'Dégradé crème, orange en bas', grille: ['fedbbafedbb9fedbbafeddbcfedebefee0c0fee1c3fee4c6fee6ca', 'fed6b3fed5b2fed5b2fed7b4fed9b7fedcbbfedfbffee2c3fee4c7', 'fecea9fecda7fecda6fecfa9fed2aefed6b4fedab9fedfbffee2c4', 'fec49bfec298fec297fec59bfec9a1fecea9fed4b1fedab8fedfc0', 'ffb88bfeb688feb588ffb98cffbe93ffc59dfecca6fed3b0fedab8', 'ffac7cfea979fea979ffad7dffb284ffba8efec299fecba5fed3b0', 'fe9f6dfe9d6afe9d6bfea06effa775ffaf80ffb88cfec299fecca6', 'fe9460fe925efe925efe9561ff9b67ffa472ffae7efeb88cfec39a', 'fe8953fe8751ff8750ff8a54ff8f59fe9763ffa270feae7efeb98e', 'ff7f47fe7d45ff7d44ff7f47ff844dfe8c56ff9762fea371feb081', 'ff763cfe743aff743aff763cff7b41ff824aff8c56fe9965fea675', 'ff6d31fe6c30ff6c30ff6e33ff7237ff793fff824bfe8f59fe9c69', 'ff6529ff6428ff6528ff672bff6c30ff7237ff7b41ff864ffe925e', 'ff5f22ff5f21ff5f22ff6225ff672aff6d31ff753bff7f47fe8b55', 'fe5b1efe5a1eff5c1fff5f21ff6427ff6a2dff7236ff7b42ff8650', 'ff581cfe581cfe591dff5d1ffe6224ff682bff6e33ff783eff824b'] },
    diagonale: { nom: 'Dégradé crème en diagonale', texte: '#1a1a1a',   /* fond clair : le blanc y serait illisible */
      grille: ['fee7cbfee5c9ffe4c7fee2c4fedfc1feddbffedcbdfed9b9fed6b6', 'fee6cafee4c7fee2c5fee0c2feddbefedbbbfed8b7fed4b4fed1af', 'fee5c8fee2c4fedfc2fedcbdfed9b8fed6b5fed2b1fecfacfecba7', 'fee2c5fedfc1fedbbcfed7b7fed3b2fecfacfecca8fec8a3fec39d', 'fedfc1fedbbbfed6b5fed1affecda9fec8a3fec49efebf98feba92', 'fedbbcfed6b5fed0aefecba7fec6a0fec099febb92ffb68cfeb085', 'fed7b6fed1aefecaa6fec59efebe96ffb88efeb286feac80fea679', 'fed2affecba6fec49dfebd94feb68bfeaf82fea97bfea374fe9d6c', 'fecca8fec59efebd94feb58afead80fea677fea06ffe9968fe9361', 'fec7a0febf96feb68bffae80fea676fe9e6dfe9764fe915dfe8b56', 'fec199feb88efeaf82fea677fe9d6cfe9662fe8f59fe8851fe834b', 'febb91ffb285fea87afe9f6efe9662fe8e57fe864efe8047ff7a41', 'feb58afeac7efea372fe9966fe905afe874fff7f46ff793ffe743a', 'feb084fea778fe9e6cfe945ffe8a52fe8148fe7a3ffe7438fe6e34', 'feaa7dfea171fe9865fe8f59fe854cfe7b42fe7439ff6e34ff692f', 'fea576fe9c6bfe935ffe8952fe7f46fe773dfe7035ff6930fe652c'] },
    cote: { nom: 'Dégradé orange à gauche', grille: ['ff7e3dfe8747fe9459fea46efeb484fec297fecea8fed8b6fedfc0', 'ff7c3bfe8545fe9357fea46dfeb483fec297fecea8fed8b5fedfc0', 'ff7a39ff8243ff9053fea16afeb281fec195fecda6fed6b3feddbe', 'ff7835ff7f3efe8b4efe9c63feae7bfebd90fecaa2fed4b0fedbba', 'fe7431ff7a39ff8647fe965bfea772feb788fec59bfed0aafed7b5', 'ff702dff7633ff7f3ffe8e51fea068feb07efebf92fecaa3fed3af', 'ff6c29ff712eff7a38ff8748fe985dfea974feb888fec49afecda7', 'ff6924ff6c29ff7431ff7f3fff8f52fea069feb07efebd90fec79e', 'ff6520ff6824ff6e2bff7937ff8848fe985dfea873feb686fec195', 'fe621cfe6520ff6a26fe7431ff8040fe9053ffa169feaf7dfebb8c', 'ff601bff621dff6823ff702cff7b3afe8a4bff995ffea873feb483', 'ff5f1aff611bff6621ff6e29ff7835fe8444fe9356fea26afeae7a', 'fe5e19ff601bff6520ff6c28ff7633ff8241ff8f51fe9d63fea973', 'ff5e19fe601bff6521ff6d29ff7633fe8040fe8c4ffe9a5ffea56e', 'ff5f1afe611bff6621ff6e2afe7733ff8040ff8c4dff985cfea26b', 'ff601bfe621dff6722fe6e2aff7734ff8040fe8a4dfe965bfea068'] }
  };

  /* Le fond couvre toute la story ; la photo en cache ensuite la moitié haute. */
  function peindreFond(c, cle) {
    var f = FONDS[cle] || FONDS.motif;
    if (f.uni) { c.fillStyle = f.uni; c.fillRect(0, 0, L, H); return; }
    if (!f.grille) { motif(c); return; }
    var petit = document.createElement('canvas'), d;
    petit.width = 9; petit.height = 16; d = petit.getContext('2d');
    f.grille.forEach(function (ligne, y) { for (var x = 0; x < 9; x++) { d.fillStyle = '#' + ligne.substr(x * 6, 6); d.fillRect(x, y, 1, 1); } });
    /* agrandi par étapes : aucune trace de la grille */
    for (var t = 1; t < 5; t++) {
      var g = document.createElement('canvas'); g.width = petit.width * 2; g.height = petit.height * 2;
      var e = g.getContext('2d'); e.imageSmoothingQuality = 'high'; e.drawImage(petit, 0, 0, g.width, g.height); petit = g;
    }
    c.imageSmoothingQuality = 'high'; c.drawImage(petit, 0, 0, L, H);
    if (f.grain) {
      var z = c.getImageData(0, PHOTO, L, H - PHOTO), p = z.data, s = 1;
      for (var i = 0; i < p.length; i += 4) { s = (s * 16807) % 2147483647; var b = (s / 2147483647 - 0.5) * f.grain * 6; p[i] += b; p[i + 1] += b; p[i + 2] += b; }
      c.putImageData(z, 0, PHOTO);
    }
  }
  function motif(c) {
    c.save();
    c.beginPath(); c.rect(0, PHOTO, L, H - PHOTO); c.clip();
    c.fillStyle = ORANGE; c.fillRect(0, PHOTO, L, H - PHOTO);
    c.fillStyle = '#ff562e';
    var traces = PICTO.map(function (d) { return new Path2D(d); });
    for (var i = -4; i < 7; i++) for (var j = -5; j < 7; j++) for (var r = 0; r < 2; r++) {
      var x = 170 + 453.83 * i - 134.32 * j + 227.07 * r, y = PHOTO + 483 + 77.49 * i + 190.86 * j + 55.1 * r;
      if (x < -150 || x > L + 150 || y < PHOTO - 170 || y > H + 170) continue;
      c.save();
      c.translate(x, y); if (r) c.rotate(Math.PI);
      c.scale(0.3085, 0.3085); c.translate(-331.2, -362.4);
      traces.forEach(function (t) { c.fill(t, 'evenodd'); });
      c.restore();
    }
    c.restore();
  }

  /* Lignes équilibrées : le moins de lignes possible, puis des longueurs proches.
     Pas de coupure avant « : ? ! » ni après «. */
  function couper(c, texte, max) {
    var mots = texte.replace(/\s+([:;?!»])/g, '\u00a0$1').replace(/«\s+/g, '«\u00a0').split(/[ \n]+/).filter(Boolean);
    var n = mots.length, w = function (i, j) { return c.measureText(mots.slice(i, j).join(' ')).width; };
    for (var k = 1; k <= 6; k++) {
      var total = w(0, n) / k, meilleur = null;
      (function essayer(i, reste, cout, coupes) {
        if (meilleur && cout >= meilleur.cout) return;
        if (reste === 1) {
          var f = w(i, n);
          if (f <= max && (!meilleur || cout + Math.pow(f - total, 2) < meilleur.cout)) meilleur = { cout: cout + Math.pow(f - total, 2), coupes: coupes.concat(n) };
          return;
        }
        for (var j = i + 1; j <= n - reste + 1; j++) {
          var x = w(i, j);
          if (x > max) break;
          // finir une ligne sur « : » est plus lisible ; finir sur un petit mot l'est moins
          var fin = mots[j - 1], bonus = /[:,;]$/.test(fin) ? -20000 : fin.length <= 2 ? 12000 : 0;
          essayer(j, reste - 1, cout + Math.pow(x - total, 2) + bonus, coupes.concat(j));
        }
      })(0, k, 0, []);
      if (meilleur) return meilleur.coupes.map(function (f, i, t) { return mots.slice(i ? t[i - 1] : 0, f).join(' '); });
    }
    return null;
  }

  function chargerPhoto(adresses) {
    return new Promise(function (ok, ko) {
      (function suivante(k) {
        if (k >= adresses.length) return ko(new Error('La photo de l’article n’a pas pu être chargée. Réessaie dans une minute.'));
        var i = new Image();
        i.crossOrigin = 'anonymous';
        i.onload = function () { ok(i); };
        i.onerror = function () { suivante(k + 1); };
        i.src = adresses[k];
      })(0);
    });
  }

  /* o : { rubrique, titre, auteurs: [noms], credit, photo (image chargée), lien (image du bouton), bio: « Lien en bio » à la place du bouton, cadrage: 0 à 100, fond: clé de FONDS } */
  function dessiner(toile, o) {
    toile.width = L; toile.height = H;
    var c = toile.getContext('2d');
    c.textAlign = 'center'; c.textBaseline = 'alphabetic';

    peindreFond(c, o.fond);
    var p = o.photo, e = Math.max(L / p.naturalWidth, PHOTO / p.naturalHeight), l = p.naturalWidth * e, h = p.naturalHeight * e, k = (o.cadrage === undefined ? 50 : o.cadrage) / 100;
    c.imageSmoothingQuality = 'high';
    c.save(); c.beginPath(); c.rect(0, 0, L, PHOTO); c.clip();
    c.drawImage(p, (L - l) * k, (PHOTO - h) * k, l, h);
    c.restore();
    if (o.credit) {
      c.save();
      c.font = '600 22px Fustat'; c.textAlign = 'left'; c.fillStyle = '#fff'; ombre(c, 'rgba(0,0,0,.85)', 8);
      c.fillText(o.credit, 28, 872, L - 56); c.fillText(o.credit, 28, 872, L - 56);
      c.restore();
    }
    // rubrique
    c.font = '800 73px Commissioner';
    var r = o.rubrique.toLocaleUpperCase('fr'), lr = Math.min(c.measureText(r).width, 900);
    c.save(); ombre(c, 'rgba(0,0,0,.22)', 18, 4); c.fillStyle = '#fff'; rectangle(c, L / 2 - lr / 2 - 43, 897, lr + 86, 141, 50); c.restore();
    c.fillStyle = ORANGE; ecrire(c, r, L / 2, 994, 3, 900);

    // titre : le plus grand possible, sur 4 lignes au plus (5 pour les très longs)
    var titre = o.titre.trim().replace(/\.$/, '').toLocaleUpperCase('fr'), taille, lignes;
    for (taille = 90; taille >= 46; taille -= 2) {
      c.font = '800 ' + taille + 'px Commissioner';
      lignes = couper(c, titre, 930);
      if (lignes && lignes.length * taille * 1.13 <= 375) break;
    }
    var pas = taille * 1.13, y = 1275 - (lignes.length - 1) * pas / 2 + taille * 0.355;
    var encre = (FONDS[o.fond] || FONDS.motif).texte;
    c.save(); if (!encre) ombre(c, 'rgba(120,25,0,.38)', 34, 6); c.fillStyle = encre || '#fff';
    lignes.forEach(function (t, i) { c.fillText(t, L / 2, y + i * pas); });
    c.shadowColor = 'transparent';
    lignes.forEach(function (t, i) { ecrire(c, t, L / 2, y + i * pas, taille / 26); });
    c.restore();

    // signature
    c.font = '700 50px Fustat'; c.fillStyle = encre || '#fff';
    o.auteurs.slice(0, 2).forEach(function (n, i) { c.fillText((i ? 'et ' : 'par ') + n.replace(/^La (?=rédaction)/, 'la '), L / 2, 1534 + i * 57, 1000); });

    // emplacement du lien : le sticker d'Instagram se pose dessus
    c.save(); c.fillStyle = '#fff'; rectangle(c, 290, 1662, 500, 125, 38); c.restore();
    if (o.bio) { c.font = '700 46px Fustat'; c.fillStyle = '#1a1a1a'; c.fillText('Lien en bio', L / 2, 1741); }   // publication automatique : pas de lien cliquable
    else c.drawImage(o.lien, 316, 1680);
    return lignes;
  }
  window.StoryAgora = { FONDS: FONDS, dessiner: dessiner, chargerPhoto: chargerPhoto };
})();

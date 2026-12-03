/**
 * TRINITY — mise à jour automatique de la passerelle.
 *
 * Toutes les 15 minutes, la passerelle lit passerelle/version.json sur GitHub (dépôt pilotage, branche main).
 * Si la version publiée est plus récente que celle installée, elle télécharge chaque fichier, vérifie son
 * empreinte, remplace le code du projet Apps Script, crée une nouvelle version et met à jour le déploiement
 * de l'application Web (la même URL est gardée). Au passage suivant, setup() est relancé pour créer
 * les nouvelles colonnes ou les nouveaux onglets éventuels.
 *
 * Garde-fous :
 * - si une mise à jour demande une nouvelle permission Google, elle n'est pas installée : TRINITY l'affiche
 *   et il faut la valider à la main (relancer installerMiseAJour() dans l'éditeur) ;
 * - un fichier dont l'empreinte ne correspond pas n'est pas installé (nouvel essai 15 minutes plus tard) ;
 * - les fichiers du projet qui ne viennent pas du dépôt sont gardés tels quels.
 *
 * Installation (une seule fois) :
 * 1. Activer l'API Google Apps Script : https://script.google.com/home/usersettings
 * 2. Paramètres du projet : cocher « Afficher le fichier manifeste appsscript.json dans l'éditeur »,
 *    puis remplacer le contenu de appsscript.json par celui du dépôt.
 * 3. Ajouter ce fichier (bouton + > Script, nom : MiseAJour), enregistrer.
 * 4. Exécuter installerMiseAJour() et autoriser l'accès. Le journal d'exécution indique le résultat.
 */

var MAJ_DEPOT = 'clementdhalluin4-hub/pilotage';
var MAJ_BRANCHE = 'main';
var MAJ_DOSSIER = 'passerelle';
var MAJ_API = 'https://script.googleapis.com/v1/projects/';

function installerMiseAJour() {
  var props = PropertiesService.getScriptProperties();
  var id = ScriptApp.getScriptId();

  // 1. L'API Apps Script répond-elle ?
  var test = majApi_('get', id + '/content');
  if (test.code !== 200) {
    Logger.log('ÉCHEC : l\'API Apps Script refuse l\'accès (' + test.code + ').\n' + majExpliquer_(test));
    return;
  }

  // 2. Le déploiement de l'application Web à tenir à jour
  var dep = majTrouverDeploiement_();
  if (!dep) {
    Logger.log('ÉCHEC : aucun déploiement « Application Web » trouvé. Crée-en un (Déployer > Nouveau déploiement), puis relance installerMiseAJour().');
    return;
  }
  props.setProperty('MAJ_DEPLOIEMENT', dep.id);
  Logger.log('Déploiement suivi : ' + dep.url + '\nVérifie que c\'est bien l\'URL saisie dans les réglages de TRINITY.');

  // 3. Déclencheur toutes les 15 minutes
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'miseAJour') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('miseAJour').timeBased().everyMinutes(15).create();

  // 4. Première mise à jour tout de suite (forcée : la version installée à la main n'est pas connue)
  props.deleteProperty('MAJ_VERSION');
  props.deleteProperty('MAJ_BLOQUEE');
  var r = miseAJour();
  Logger.log('Mise à jour automatique installée. Résultat de la première mise à jour : ' + r);
}

/* Appelée par le déclencheur. Renvoie un court compte rendu (aussi écrit dans l'onglet Parametres). */
function miseAJour() {
  var props = PropertiesService.getScriptProperties();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return 'occupé';
  try {
    // Après une mise à jour, le nouveau code tourne pour la première fois ici : on crée les colonnes manquantes.
    if (props.getProperty('MAJ_INITIALISER')) {
      props.deleteProperty('MAJ_INITIALISER');
      try { setup(); } catch (e) { majNoter_('Mise à jour installée, mais setup() a échoué : ' + e.message); }
      try { if (typeof apresMiseAJour === 'function') apresMiseAJour(); } catch (e2) { majNoter_('apresMiseAJour() a échoué : ' + e2.message); }
    }

    var brut = majTelecharger_(MAJ_DOSSIER + '/version.json');
    if (brut === null) return 'version.json introuvable';
    var pub = JSON.parse(brut);
    var installee = +(props.getProperty('MAJ_VERSION') || 0);
    if (+pub.version <= installee) return 'à jour (version ' + installee + ')';
    if (props.getProperty('MAJ_BLOQUEE') === String(pub.version)) return 'version ' + pub.version + ' en attente de validation';

    // Téléchargement et vérification de chaque fichier
    var nouveaux = [];
    for (var i = 0; i < pub.fichiers.length; i++) {
      var f = pub.fichiers[i];
      var texte = majTelecharger_(MAJ_DOSSIER + '/' + f.fichier);
      if (texte === null) return 'fichier manquant : ' + f.fichier;
      if (majEmpreinte_(texte) !== f.sha256) return 'empreinte différente pour ' + f.fichier + ' (cache GitHub), nouvel essai plus tard';
      var nom = f.fichier.replace(/\.(gs|json|html)$/, '');
      var type = /\.json$/.test(f.fichier) ? 'JSON' : (/\.html$/.test(f.fichier) ? 'HTML' : 'SERVER_JS');
      nouveaux.push({ name: nom, type: type, source: texte });
    }

    // Contenu actuel du projet : on garde les fichiers qui ne viennent pas du dépôt
    var id = ScriptApp.getScriptId();
    var actuel = majApi_('get', id + '/content');
    if (actuel.code !== 200) return majNoter_('API Apps Script : ' + majExpliquer_(actuel));
    var fichiers = JSON.parse(actuel.texte).files || [];
    var noms = nouveaux.map(function (f) { return f.name; });

    // Nouvelle permission demandée ? On s'arrête et on prévient.
    var manifActuel = fichiers.filter(function (f) { return f.name === 'appsscript'; })[0];
    var manifNouveau = nouveaux.filter(function (f) { return f.name === 'appsscript'; })[0];
    if (manifNouveau) {
      var avant = (JSON.parse(manifActuel ? manifActuel.source : '{}').oauthScopes) || [];
      var apres = JSON.parse(manifNouveau.source).oauthScopes || [];
      var ajout = apres.filter(function (s) { return avant.indexOf(s) === -1; });
      if (ajout.length && installee) {
        props.setProperty('MAJ_BLOQUEE', String(pub.version));
        return majNoter_('Version ' + pub.version + ' en attente : nouvelle permission Google à valider (' + ajout.join(', ') +
          '). Ouvre Apps Script, colle le nouveau appsscript.json et lance installerMiseAJour().');
      }
    }

    var garder = fichiers.filter(function (f) { return noms.indexOf(f.name) === -1; })
      .map(function (f) { return { name: f.name, type: f.type, source: f.source }; });
    var maj = majApi_('put', id + '/content', { files: garder.concat(nouveaux) });
    if (maj.code !== 200) return majNoter_('Remplacement du code refusé : ' + majExpliquer_(maj));

    // Nouvelle version, puis déploiement mis à jour (même URL)
    var v = majApi_('post', id + '/versions', { description: 'TRINITY passerelle v' + pub.version + (pub.note ? ' : ' + pub.note : '') });
    if (v.code !== 200) return majNoter_('Création de version refusée : ' + majExpliquer_(v));
    var numero = JSON.parse(v.texte).versionNumber;
    var depId = props.getProperty('MAJ_DEPLOIEMENT');
    if (!depId) { var dep = majTrouverDeploiement_(); if (dep) { depId = dep.id; props.setProperty('MAJ_DEPLOIEMENT', depId); } }
    if (!depId) return majNoter_('Code mis à jour, mais aucun déploiement Application Web trouvé.');
    var d = majApi_('put', id + '/deployments/' + depId, { deploymentConfig: {
      scriptId: id, versionNumber: numero, manifestFileName: 'appsscript', description: 'TRINITY passerelle v' + pub.version } });
    if (d.code !== 200) return majNoter_('Déploiement refusé : ' + majExpliquer_(d));

    props.setProperty('MAJ_VERSION', String(pub.version));
    props.deleteProperty('MAJ_BLOQUEE');
    props.setProperty('MAJ_INITIALISER', '1');
    var msg = 'Passerelle v' + pub.version + ' installée le ' + Utilities.formatDate(new Date(), 'Europe/Paris', 'dd/MM/yyyy HH:mm') +
      ' (version Apps Script ' + numero + ')' + (numero > 180 ? '. Attention : Google limite un projet à 200 versions.' : '');
    return majNoter_(msg);
  } catch (err) {
    return majNoter_('Erreur de mise à jour : ' + err.message);
  } finally {
    lock.releaseLock();
  }
}

/* Outils */

function majTelecharger_(chemin) {
  // Le paramètre change à chaque appel pour limiter le cache de GitHub ; l'empreinte garantit le contenu.
  var url = 'https://raw.githubusercontent.com/' + MAJ_DEPOT + '/' + MAJ_BRANCHE + '/' + chemin + '?t=' + Date.now();
  var r = UrlFetchApp.fetch(url, { muteHttpExceptions: true, headers: { 'Cache-Control': 'no-cache' } });
  return r.getResponseCode() === 200 ? r.getContentText('UTF-8') : null;
}

function majEmpreinte_(texte) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, texte, Utilities.Charset.UTF_8).map(function (b) {
    var h = (b & 0xff).toString(16); return h.length === 1 ? '0' + h : h;
  }).join('');
}

function majApi_(methode, chemin, corps) {
  var o = { method: methode, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } };
  if (corps) { o.contentType = 'application/json'; o.payload = JSON.stringify(corps); }
  var r = UrlFetchApp.fetch(MAJ_API + chemin, o);
  return { code: r.getResponseCode(), texte: r.getContentText() };
}

function majTrouverDeploiement_() {
  var r = majApi_('get', ScriptApp.getScriptId() + '/deployments?pageSize=50');
  if (r.code !== 200) return null;
  var liste = (JSON.parse(r.texte).deployments || []).filter(function (d) {
    return d.deploymentConfig && d.deploymentConfig.versionNumber &&
      (d.entryPoints || []).some(function (e) { return e.entryPointType === 'WEB_APP'; });
  });
  liste.sort(function (a, b) { return String(b.updateTime).localeCompare(String(a.updateTime)); });
  if (!liste.length) return null;
  var web = liste[0].entryPoints.filter(function (e) { return e.entryPointType === 'WEB_APP'; })[0];
  return { id: liste[0].deploymentId, url: web.webApp ? web.webApp.url : '' };
}

function majExpliquer_(r) {
  var t = r.texte || '';
  if (/User has not enabled the Apps Script API/i.test(t))
    return 'l\'API Apps Script n\'est pas activée sur ton compte : https://script.google.com/home/usersettings (mettre sur « Activé »), puis attendre quelques minutes.';
  if (/has not been used in project|is disabled|SERVICE_DISABLED/i.test(t))
    return 'l\'API Apps Script n\'est pas activée dans le projet Google Cloud du script. Il faut relier le script à un projet Google Cloud standard (Paramètres du projet > Projet Google Cloud) et y activer « Apps Script API ».';
  if (r.code === 401 || r.code === 403) return 'permission manquante : vérifie que appsscript.json contient bien les autorisations script.projects et script.deployments, puis relance installerMiseAJour(). Détail : ' + t.slice(0, 300);
  return t.slice(0, 300);
}

function majNoter_(msg) {
  try { upsert_('Parametres', 'cle', { cle: 'passerelle_maj', valeur: msg, note: 'Dernière mise à jour automatique de la passerelle' }); } catch (e) {}
  Logger.log(msg);
  return msg;
}

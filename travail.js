/* TRINITY : temps de travail réel et adaptation.
   Amplitude réelle des journées (début et fin), temps non capté, compteur des heures réelles de la semaine,
   bilan du soir en une seule fenêtre, règle des deux longues journées, créneaux tampons,
   tâches qui glissent (2e raté ou 3e décalage : découper, déléguer, supprimer ou garder).
   Se branche sur app.js par window.TRI, après vie.js (les crochets de vie.js sont enchaînés). */
(function () {
  'use strict';
  var C = window.Core;
  var T = window.TRI = window.TRI || {};
  T.hooks = T.hooks || {};

  function S() { return T.S(); }
  function P() { return T.P ? T.P() : {}; }
  function esc(x) { return T.esc(x); }
  function today() { return T.today(); }
  function num(v) { return C.num(v); }
  function list(k) { return (S()[k] || []); }
  function vie(id) { return list('vie').filter(function (x) { return x.id === id; })[0] || null; }
  function setVie(o) { o.lieu = o.lieu || ''; o.prix = o.prix || ''; o.note = o.note || ''; o.horodatage = T.nowIso(); T.push('vie', o); }
  function r5(m) { return Math.floor(m / 5) * 5; }

  /* ===================== Amplitude réelle ===================== */
  function amp(day) {
    var v = vie('amplitude-' + day), p = v ? String(v.valeur || '').split('|') : [];
    return { debut: p[0] || '', fin: p[1] || '' };
  }
  function setAmp(day, debut, fin) {
    var a = amp(day);
    setVie({ id: 'amplitude-' + day, jour: day, type: 'amplitude', valeur: (debut != null ? debut : a.debut) + '|' + (fin != null ? fin : a.fin) });
  }
  function ampMin(day) {
    var a = amp(day), x = C.toMin(a.debut), y = C.toMin(a.fin);
    if (x === null || y === null) return null;
    return (y - x + 1440) % 1440 || null;
  }
  T.amplitudeMin = function (day) {
    var m = ampMin(day); if (m) return m;
    var a = amp(day), x = C.toMin(a.debut);
    return x !== null && day === today() ? Math.max(0, T.nowMin() - x) || null : null; // journée en cours
  };
  function ov(a0, a1, b0, b1) { return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0)); }
  /* Temps à retirer de l'amplitude : repas et temps perso, sport, social qui tombent dedans */
  function horsTravail(day, a0, a1) {
    var p = P(), m = 0, w = C.weekday(day);
    if (w <= 5 && p.midi_debut && p.midi_fin) m += ov(a0, a1, C.toMin(p.midi_debut), C.toMin(p.midi_fin));
    m += ov(a0, a1, C.toMin(p.soir_debut || '19:30'), C.toMin(p.soir_fin || '21:00'));
    list('taches').forEach(function (t) {
      if (t.jour !== day || !t.debut || t.statut === 'Supprimée') return;
      if (!(C.isPerso(t) || t.entite === 'Sport' || t.entite === 'Social' || (C.isInterstice(t) && /^(café|pause)$/i.test(t.titre)))) return;
      var x = C.toMin(t.debut), d = num(t.duree_reelle_min) || num(t.duree_min) || 30;
      m += ov(a0, a1, x, x + d);
    });
    (T.events ? T.events(day) : []).forEach(function (e) {
      if (e.source !== 'trinity' || e.journee || ['sport', 'social', 'perso', 'repos'].indexOf(e.cat) === -1) return;
      var s = new Date(e.debut), f = new Date(e.fin);
      m += ov(a0, a1, s.getHours() * 60 + s.getMinutes(), f.getHours() * 60 + f.getMinutes());
    });
    return m;
  }
  /* Minutes de cours de l'emploi du temps (passées seulement, pour aujourd'hui) */
  function coursMin(day) {
    var n = day === today() ? T.nowMin() : 1440;
    return (S().evenements || []).filter(function (e) { return e.source === 'ecole' && !e.journee && e.debut && C.ymd(new Date(e.debut)) === day; })
      .reduce(function (s, e) { var a = new Date(e.debut), b = new Date(e.fin); return s + ov(0, n, a.getHours() * 60 + a.getMinutes(), b.getHours() * 60 + b.getMinutes()); }, 0);
  }
  /* Travail enregistré (séances, tâches notées faites après coup, cours) : la référence quand l'amplitude manque */
  function capteMin(day) {
    var seance = {}, m = 0;
    list('journal').forEach(function (e) { if (e.action === 'seance') seance[e.tache_id] = true; });
    list('journal').forEach(function (e) {
      if (e.action === 'seance' && e.jour === day && e.type !== C.PERSO && e.type !== C.INTERSTICE && ['Sport', 'Social'].indexOf(e.entite) === -1) m += num(e.duree_reelle) || 0;
      else if (e.action === 'fait' && !seance[e.tache_id] && String(e.horodatage).slice(0, 10) === day && e.type !== C.PERSO && e.type !== C.INTERSTICE && ['Sport', 'Social'].indexOf(e.entite) === -1) m += Math.min(720, num(e.duree_reelle) || 0);
    });
    return m + coursMin(day);
  }
  /* Heures réelles d'une journée : l'amplitude saisie moins les repas et le temps perso, sinon le travail capté */
  function reelMin(day) {
    var a = amp(day), x = C.toMin(a.debut), y = C.toMin(a.fin);
    if (x !== null && y === null && day === today()) y = T.nowMin();
    if (x !== null && y !== null) {
      if (y < x) y += 1440;
      return { min: Math.max(0, y - x - horsTravail(day, x, y)), source: a.fin ? 'amplitude' : 'en cours' };
    }
    return { min: capteMin(day), source: 'capté' };
  }
  T.reelMin = function (day) { return reelMin(day).min; };
  /* Temps non capté : journée réelle saisie (début et fin) moins tout ce que TRINITY a enregistré */
  T.nonCapte = function (day, B) {
    var a = amp(day); if (!a.debut || !a.fin) return null;
    var r = reelMin(day).min, capte = capteMin(day) + (num(B && B.interstices) || 0);
    var nc = Math.max(0, r - capte);
    return nc >= 15 ? { min: nc, amplitude: ampMin(day) } : null;
  };

  /* Règle à tester : deux journées réelles de plus de 12 h d'affilée → soir sans travail ni révision, coucher plus tôt */
  T.deuxLongues = function (day) {
    return reelMin(C.addDays(day, -1)).min >= 720 && reelMin(C.addDays(day, -2)).min >= 720;
  };

  /* Phase de test des règles d'adaptation : semaines 1 et 2 de collecte, puis propositions */
  T.phaseAdaptation = function () { return today() >= C.addDays(P().adaptation_debut || '2026-11-24', 14); };

  /* ===================== Cartes de la page Aujourd'hui ===================== */
  function ampHtml(d) {
    var a = amp(d), hier = C.addDays(d, -1), ah = amp(hier), n = T.nowMin();
    var askHier = ah.debut && !ah.fin;
    if (a.debut && !askHier) return '';
    if (n < 5 * 60) return '';
    var prem = list('journal').filter(function (e) { return e.action === 'seance' && e.jour === d && e.debut; }).map(function (e) { return C.toMin(e.debut); });
    var defDeb = prem.length ? C.fromMin(r5(Math.min.apply(null, prem))) : C.fromMin(Math.min(r5(n), 9 * 60));
    var h = '<section class="block amp-card"><form data-form="v-amp"><div class="block-head"><h2>Ma journée réelle</h2></div>' +
      '<p class="muted small">Ton heure réelle de début et de fin de journée : TRINITY la compare au temps qu\'elle a capté.</p><div class="field-row">';
    if (askHier) h += '<div class="field"><span>Hier, fini à</span>' + T.timeSelect('fin_hier', '', true) + '</div>';
    if (!a.debut) h += '<div class="field"><span>Aujourd\'hui, commencé à</span>' + T.timeSelect('debut', defDeb, true) + '</div>';
    return h + '</div><div class="row-actions"><button class="btn primary sm" type="submit">Enregistrer</button></div></form></section>';
  }

  /* Compteur de la semaine : heures réelles par jour, à côté de l'obligatoire, en schéma */
  function semaineHtml(d) {
    var m = C.mondayOf(d), jours = [], totR = 0, totO = 0, maxH = 12 * 60;
    for (var i = 0; i < 7; i++) {
      var j = C.addDays(m, i), B = T.budget(j), o = B.obligatoire || 0, r = j <= d ? reelMin(j) : { min: 0, source: '' };
      totO += o; if (j <= d) totR += r.min;
      maxH = Math.max(maxH, r.min, o);
      jours.push({ j: j, o: o, r: r });
    }
    var h = '<section class="block semaine"><div class="block-head"><h2>Ma semaine</h2><span class="sem-tot"><b>' + C.fmtDur(totR) + '</b> réelles <em>/ ' + C.fmtDur(totO) + ' obligatoires</em></span></div><div class="wk-bars" role="img" aria-label="Heures réelles de la semaine : ' + C.fmtDur(totR) + ' sur ' + C.fmtDur(totO) + ' obligatoires">';
    jours.forEach(function (x) {
      var hr = Math.round(x.r.min / maxH * 100), ho = Math.round(x.o / maxH * 100), lab = C.JOURS[C.weekday(x.j)].slice(0, 1).toUpperCase();
      var cls = x.j === d ? ' is-today' : (x.j > d ? ' is-future' : '');
      h += '<div class="wk-col' + cls + (x.r.min >= 720 ? ' is-long' : '') + '" title="' + esc(C.longDate(x.j) + ' : ' + C.fmtDur(x.r.min) + ' réelles (' + x.r.source + '), ' + C.fmtDur(x.o) + ' obligatoires') + '">' +
        '<div class="wk-track"><i class="wk-bar' + (x.r.source === 'capté' ? ' is-capte' : '') + '" style="height:' + hr + '%"></i>' + (x.o ? '<i class="wk-obl" style="bottom:' + ho + '%"></i>' : '') + '</div>' +
        '<span class="wk-v">' + (x.j <= d && x.r.min ? (Math.round(x.r.min / 6) / 10).toString().replace('.', ',') : '') + '</span><span class="wk-l">' + lab + '</span></div>';
    });
    var a = amp(d);
    h += '</div><p class="muted small wk-leg"><i class="k-bar"></i>réel <i class="k-capte"></i>capté seulement <i class="k-obl"></i>obligatoire' +
      (a.debut ? ' · journée commencée à ' + esc(a.debut) + (a.fin ? ', finie à ' + esc(a.fin) : '') + ' <button class="link sm" data-act="v-t-amp">modifier</button>' : '') + '</p></section>';
    return h;
  }

  /* ===================== Bilan du soir ===================== */
  function bilanFait(d) { return !!vie('bilan-' + d); }
  function aBilanner(d) {
    var n = T.nowMin();
    return T.dayTasks(d).filter(function (t) {
      return C.isWork(t) && t.statut !== 'Fait' && t.statut !== 'En attente' && (!t.debut || C.toMin(t.debut) <= n);
    });
  }
  function bilanBouton(d) {
    if (T.nowMin() < 17 * 60) return '';
    if (bilanFait(d)) return '<section class="block bilan-soir is-done"><p class="muted small">Bilan du soir fait. <button class="link sm" data-act="v-t-bilan">Le refaire</button></p></section>';
    var n = aBilanner(d).length;
    return '<section class="block bilan-soir"><div class="block-head"><h2>Bilan du soir</h2></div><p class="muted small">' + (n ? n + ' tâche' + (n > 1 ? 's' : '') + ' du jour pas encore cochée' + (n > 1 ? 's' : '') + '. ' : '') +
      'Une seule fenêtre pour finir la journée : ce qui est fait, ce qui continue, tes révisions et ton heure de fin.</p><button class="btn primary sm" data-act="v-t-bilan">Faire le bilan</button></section>';
  }
  function openBilan() {
    var d = today(), list0 = aBilanner(d), a = amp(d), n = T.nowMin();
    var h = '<form data-form="v-bilan"><h2>Bilan du soir</h2>';
    if (list0.length) {
      h += '<p class="muted">Pour chaque tâche : faite, faite avec une suite, ou pas faite. Le temps est prérempli avec la durée prévue.</p>';
      list0.forEach(function (t, i) {
        var dur = num(t.duree_min) || 30, sp = T.spentOn(t.id), reste = Math.max(5, dur - sp);
        h += '<div class="why-item bilan-item"><p class="why-title">« ' + esc(t.titre) + ' »' + (t.debut ? ' <em>prévue à ' + esc(t.debut) + '</em>' : '') + '</p>' +
          '<div class="chips"><label class="chip chip-done"><input type="radio" name="r' + i + '" value="fait" checked>Faite</label><label class="chip chip-done"><input type="radio" name="r' + i + '" value="suite">Faite, avec une suite</label><label class="chip"><input type="radio" name="r' + i + '" value="pas">Pas faite</label></div>' +
          '<div class="field-row"><label class="field"><span>Temps passé (min)' + (sp ? ', ' + C.fmtDur(sp) + ' déjà comptées' : '') + '</span><input name="m' + i + '" type="number" inputmode="numeric" min="0" value="' + reste + '"></label>' +
          '<label class="field"><span>Si pas faite, pourquoi ?</span><select name="w' + i + '"><option value="">—</option>' + T.RAISONS.map(function (r) { return '<option>' + esc(r) + '</option>'; }).join('') + '</select></label></div>' +
          '<input type="hidden" name="id' + i + '" value="' + esc(t.id) + '"></div>';
      });
    } else h += '<p class="muted">Toutes les tâches du jour sont cochées.</p>';
    var defFin = a.fin || C.fromMin(r5(n));
    h += '<input type="hidden" name="n" value="' + list0.length + '"><div class="field-row">' +
      '<label class="field"><span>Révisions ce soir (min)</span><input name="revisions" type="number" inputmode="numeric" min="0" step="5" placeholder="0"></label>' +
      (a.debut ? '' : '<div class="field"><span>Journée commencée à</span>' + T.timeSelect('debut', '', true) + '</div>') +
      '<div class="field"><span>Fin de journée</span>' + T.timeSelect('fin', defFin, true) + '</div></div>' +
      '<div class="row-actions"><button class="btn primary" type="submit">Enregistrer le bilan</button><button class="btn" type="button" data-act="close">Plus tard</button></div></form>';
    T.openSheet(h, { noFocus: true });
  }
  function saveBilan(f) {
    var d = today(), fd = new FormData(f), n = +fd.get('n'), suites = [], faites = 0, pas = 0, temps = 0;
    for (var i = 0; i < n; i++) {
      var t = T.getTask(String(fd.get('id' + i))); if (!t) continue;
      var r = String(fd.get('r' + i) || 'fait'), m = Math.max(0, num(fd.get('m' + i)) || 0), w = String(fd.get('w' + i) || '');
      if (r === 'pas') {
        // La question « Pourquoi ? » est posée et répondue ici : elle ne reviendra pas demain matin
        T.log(t, 'question', { detail: ['pasfaite', t.jour || '', t.debut || ''].join('|') });
        T.log(t, 'raison', { detail: [w || 'Pas faite', 'bilan du soir', 'pasfaite'].join(' | ') });
        pas++; continue;
      }
      if (r === 'suite') {
        T.ui.suiteJour = T.ui.suiteJour || {}; T.ui.suiteJour[t.id] = { jour: d, debut: t.debut || '' };
        suites.push({ id: t.id, m: m }); continue;
      }
      var st = T.stopTimerFor(t.id) || (t.debut ? C.parseYmd(d).getTime() + C.toMin(t.debut) * 60000 : null), prior = T.spentOn(t.id);
      if (m >= 1) T.logSeance(t, m, st);
      var tot = Math.max(1, Math.round(m + prior));
      T.saveTask(t, { statut: 'Fait', fait_le: T.nowIso(), duree_reelle_min: tot, jour: t.jour || d }, { silent: true });
      T.log(t, 'fait', { duree_reelle: tot, detail: 'bilan du soir' });
      faites++; temps += m;
    }
    var rev = Math.round(num(fd.get('revisions')) || 0);
    if (rev > 0) {
      var debR = C.fromMin(Math.max(0, r5(T.nowMin() - rev)));
      var tr = T.createTask({ titre: 'Révisions du soir', entite: 'Master', type: 'Fond', prio: 2, duree_min: rev, jour: d, debut: debR, statut: 'Fait', fait_le: T.nowIso(), duree_reelle_min: rev, origine: 'Bilan du soir' });
      T.logSeance(tr, rev, Date.now() - rev * 60000); T.log(tr, 'fait', { duree_reelle: rev, detail: 'bilan du soir' });
    }
    var deb = T.readTime(f, 'debut'), fin = T.readTime(f, 'fin');
    if (deb || fin) setAmp(d, deb || null, fin || null);
    setVie({ id: 'bilan-' + d, jour: d, type: 'bilan', valeur: 'fait', note: faites + ' faites, ' + suites.length + ' avec suite, ' + pas + ' pas faites, révisions ' + rev + ' min' });
    T.closeSheet();
    if (suites.length) {
      T.ui.suiteQ = suites.slice(1).map(function (x) { return x.id; });
      T.openSuite(T.getTask(suites[0].id), suites[0].m || null);
    } else T.toast('Bilan enregistré' + (fin ? ', journée finie à ' + fin : '') + '. Bonne soirée !');
    T.render();
  }
  function bilanAuto(d) {
    if (T.ui.view !== 'aujourdhui' || bilanFait(d) || T.nowMin() < 18 * 60 + 30 || T.nowMin() > 23 * 60 + 30) return;
    if (!T.frais || !T.frais() || T.LS.get('pp.bilanAuto', '') === d) return;
    var sh = T.$('#sheet'); if (sh && sh.open) return;
    T.LS.set('pp.bilanAuto', d);
    setTimeout(function () { var s2 = T.$('#sheet'); if (!s2 || !s2.open) openBilan(); }, 900);
  }

  /* ===================== Créneaux tampons ===================== */
  var TRANCHES = { matin: [9 * 60, 12 * 60, 'ce matin'], apresmidi: [14 * 60, 18 * 60, 'cet après-midi'], soir: [18 * 60, 22 * 60, 'ce soir'] };
  var NOMS = { matin: 'matins', apresmidi: 'après-midis', soir: 'soirs' };
  function tranche(min) { return min < 12 * 60 ? 'matin' : (min < 18 * 60 ? 'apresmidi' : 'soir'); }
  function imprevusMin(day, tr) {
    var r = TRANCHES[tr];
    return list('taches').filter(function (t) {
      return t.jour === day && t.debut && t.statut !== 'Supprimée' && (C.isInterstice(t) || t.origine === 'Non prévu');
    }).reduce(function (s, t) { var x = C.toMin(t.debut), dd = num(t.duree_reelle_min) || num(t.duree_min) || 0; return s + ov(r[0], r[1], x, x + dd); }, 0);
  }
  function tampons(d) {
    if (!T.phaseAdaptation() || C.weekday(d) > 5 || (T.on && !T.on('creneaux'))) return [];
    var out = [], n = T.nowMin();
    Object.keys(TRANCHES).forEach(function (tr) {
      var R = TRANCHES[tr];
      if (vie('tampon-' + d + '-' + tr)) return; // déjà accepté ou refusé
      var semaines = [1, 2, 3, 4].map(function (k) { return C.addDays(d, -7 * k); });
      var der = semaines.filter(function (j) { return list('vie').some(function (v) { return v.type === 'derive' && v.jour === j && v.valeur === tr; }); }).length;
      var moyImp = semaines.reduce(function (s, j) { return s + imprevusMin(j, tr); }, 0) / 4;
      var taille = der >= 4 ? 60 : (der >= 3 ? 30 : 0), raison = der >= 3 ? der + ' ' + NOMS[tr] + ' du ' + C.JOURS[C.weekday(d)].toLowerCase() + ' déréglés sur les 4 derniers' : '';
      if (moyImp > 30) { var t2 = Math.round(moyImp / 15) * 15; if (t2 > taille) { taille = t2; raison = 'en moyenne ' + C.fmtDur(Math.round(moyImp)) + ' d\'imprévus et d\'interstices ' + R[2].replace('ce ', 'le ').replace('cet ', 'l\'') + ' du ' + C.JOURS[C.weekday(d)].toLowerCase(); } }
      if (!taille) return;
      // Déjà un tampon sur cette tranche ?
      if ((T.events(d) || []).some(function (e) { return e.cat === 'tampon' && !e.journee && tranche(new Date(e.debut).getHours() * 60 + new Date(e.debut).getMinutes()) === tr; })) return;
      var pr = Object.assign({}, P(), { journee_debut: C.fromMin(R[0]), journee_fin: C.fromMin(R[1]) });
      var libres = C.freeSlots(d, T.events(d), list('taches'), pr, d === today() ? Math.ceil(n / 5) * 5 : null), place = null;
      var milieu = Math.round((R[0] + R[1] - taille) / 2 / 15) * 15;
      libres.forEach(function (f) {
        var a = Math.max(f[0], R[0]), b = Math.min(f[1], R[1]); if (b - a < taille) return;
        var s0 = Math.min(Math.max(a, milieu), b - taille); s0 = Math.ceil(s0 / 5) * 5; if (s0 + taille > b) s0 = a;
        if (!place || Math.abs(s0 - milieu) < Math.abs(place - milieu)) place = s0;
      });
      if (place === null) return;
      out.push({ tr: tr, debut: C.fromMin(place), fin: C.fromMin(place + taille), taille: taille, raison: raison });
    });
    return out;
  }
  function tamponsHtml(d) {
    var props = tampons(d), h = '';
    if (props.length) {
      h += '<section class="block tampons"><div class="block-head"><h2>Créneau tampon proposé</h2></div>';
      props.forEach(function (p) {
        h += '<div class="insight"><p>Garder ' + C.fmtDur(p.taille) + ' vides ' + TRANCHES[p.tr][2] + ', de ' + p.debut + ' à ' + p.fin + ', pour absorber les imprévus.</p><p class="proof">' + esc(p.raison) + '</p>' +
          '<div class="row-actions"><button class="btn primary sm" data-act="v-t-tampon" data-ok="1" data-tr="' + p.tr + '" data-debut="' + p.debut + '" data-fin="' + p.fin + '" data-raison="' + esc(p.raison) + '">Accepter</button>' +
          '<button class="btn sm" data-act="v-t-tampon" data-ok="0" data-tr="' + p.tr + '" data-raison="' + esc(p.raison) + '">Refuser</button></div></div>';
      });
      h += '</section>';
    }
    // Tampon accepté resté vide : proposer une tâche courte de basse priorité
    var n = T.nowMin();
    (T.events(d) || []).forEach(function (e) {
      if (e.cat !== 'tampon' || e.journee) return;
      var a = new Date(e.debut), b = new Date(e.fin), x = a.getHours() * 60 + a.getMinutes(), y = b.getHours() * 60 + b.getMinutes();
      if (n < x + 10 || n > y - 10) return;
      var occupe = list('taches').some(function (t) { return t.jour === d && t.debut && (C.isInterstice(t) || t.origine === 'Non prévu') && ov(x, y, C.toMin(t.debut), C.toMin(t.debut) + (num(t.duree_min) || 5)) > 0; }) ||
        list('journal').some(function (j) { return j.action === 'seance' && j.jour === d && j.debut && ov(x, y, C.toMin(j.debut), C.toMin(j.debut) + (num(j.duree_reelle) || 0)) > 0; });
      if (occupe || T.timerId()) return;
      var reste = y - n, cand = list('taches').filter(function (t) {
        return C.isWork(t) && (t.statut === 'À faire') && !t.debut && (+t.prio >= 3) && (num(t.duree_min) || 30) <= reste;
      }).sort(function (p, q) { return (num(p.duree_min) || 30) - (num(q.duree_min) || 30); })[0];
      if (!cand) return;
      h += '<section class="block"><div class="insight"><p>Ton créneau tampon est libre jusqu\'à ' + C.fromMin(y) + '. Une tâche courte : « ' + esc(cand.titre) + ' » (' + C.fmtDur(num(cand.duree_min) || 30) + ') ?</p>' +
        '<div class="row-actions"><button class="btn primary sm" data-act="v-t-tampon-tache" data-id="' + esc(cand.id) + '">La faire maintenant</button></div></div></section>';
    });
    return h;
  }

  /* ===================== Tâches qui glissent ===================== */
  function glisse(t) {
    var rates = 0, dec = 0, decision = null;
    list('journal').forEach(function (e) {
      if (e.tache_id !== t.id) return;
      if (e.action === 'reporte') { if (/^prévue le /.test(String(e.detail || ''))) rates++; else dec++; }
      if (e.action === 'decision_glisse') { var p = String(e.detail || '').split('|'); decision = { choix: p[0], rates: +p[1] || 0, dec: +p[2] || 0 }; }
    });
    return { rates: rates, dec: dec, decision: decision };
  }
  function aDecider() {
    return list('taches').filter(function (t) {
      if (!C.isWork(t) || (t.statut !== 'À faire' && t.statut !== 'En cours')) return false;
      var g = glisse(t);
      if (g.rates < 2 && g.dec < 3) return false;
      if (g.decision && g.rates < g.decision.rates + 2 && g.dec < g.decision.dec + 3) return false; // gardée : on redemande après 2 ratés ou 3 décalages de plus
      t._g = g; return true;
    }).slice(0, 4);
  }
  function glisseHtml() {
    var l = aDecider(); if (!l.length) return '';
    return '<section class="block glisse"><div class="block-head"><h2>Tâches qui glissent</h2></div>' + l.map(function (t) {
      var g = t._g, quoi = [g.rates >= 2 ? 'ratée ' + g.rates + ' fois' : '', g.dec >= 3 ? 'décalée ' + g.dec + ' fois' : ''].filter(Boolean).join(', ');
      return '<div class="insight"><p>« ' + esc(t.titre) + ' » : ' + quoi + '. Qu\'est-ce qu\'on en fait ?</p><div class="row-actions">' +
        [['decouper', 'Découper'], ['deleguer', 'Déléguer'], ['supprimer', 'Supprimer'], ['garder', 'Garder']].map(function (c, i) {
          return '<button class="btn sm' + (i === 0 ? ' primary' : '') + '" data-act="v-t-glisse" data-id="' + esc(t.id) + '" data-v="' + c[0] + '">' + c[1] + '</button>';
        }).join('') + '</div></div>';
    }).join('') + '</section>';
  }
  function decider(t, choix) {
    var g = glisse(t);
    T.log(t, 'decision_glisse', { detail: [choix, g.rates, g.dec].join('|') });
    if (choix === 'decouper') {
      var dur = num(t.duree_min) || 30, p1 = Math.max(5, Math.ceil(dur / 2 / 5) * 5), base = String(t.titre).replace(/\s*\(\d\/\d\)$/, '');
      T.saveTask(t, { titre: base + ' (1/2)', duree_min: p1 }, { action: 'modifie', detail: 'découpée' });
      T.createTask({ titre: base + ' (2/2)', entite: t.entite, type: t.type, prio: t.prio, duree_min: Math.max(5, dur - p1), echeance: t.echeance || '', contexte: t.contexte || '', suite_de: C.rootId(t), etape: 'découpe' });
      T.toast('Découpée en deux tâches de ' + C.fmtDur(p1) + ' et ' + C.fmtDur(Math.max(5, dur - p1)));
    } else if (choix === 'deleguer') {
      T.saveTask(t, { statut: 'En attente', jour: '', debut: '', contexte: ('Déléguée. ' + (t.contexte || '')).trim() }, { action: 'modifie', detail: 'déléguée', noWhy: true });
      T.toast('Passée en attente : déléguée');
    } else if (choix === 'supprimer') {
      T.saveTask(t, { statut: 'Supprimée' }, { action: 'supprime', detail: 'après glissements', noWhy: true });
      T.toast('Tâche supprimée');
    } else T.toast('Gardée. Je te redemanderai si elle glisse encore.');
    T.render();
  }

  /* ===================== Branchements ===================== */
  var prevHaut = T.hooks.aujourdhuiHaut;
  T.hooks.aujourdhuiHaut = function (d) {
    var h = ampHtml(d) + bilanBouton(d) + (prevHaut ? prevHaut(d) : '') + tamponsHtml(d) + glisseHtml() + semaineHtml(d);
    return h;
  };
  var prevAfter = T.hooks.afterRender;
  T.hooks.afterRender = function (v) { if (prevAfter) prevAfter(v); if (v === 'aujourdhui') bilanAuto(today()); };
  var prevSubmit = T.hooks.submit;
  T.hooks.submit = function (f) {
    var k = f.dataset.form, d = today();
    if (k === 'v-bilan') { saveBilan(f); return; }
    if (k === 'v-amp') {
      var fh = T.readTime(f, 'fin_hier'), db = T.readTime(f, 'debut'), fi = f.fin ? T.readTime(f, 'fin') : null;
      if (fh) setAmp(C.addDays(d, -1), null, fh);
      if (db || fi) setAmp(d, db || null, fi || null);
      T.closeSheet(); T.toast('Enregistré'); T.render(); return;
    }
    if (prevSubmit) prevSubmit(f);
  };
  var prevClick = T.hooks.click;
  T.hooks.click = function (act, a, e) {
    var d = today();
    switch (act) {
      case 'v-t-bilan': openBilan(); return;
      case 'v-t-amp':
        var x = amp(d);
        T.openSheet('<form data-form="v-amp"><h2>Ma journée réelle</h2><div class="field-row"><div class="field"><span>Commencée à</span>' + T.timeSelect('debut', x.debut, true) + '</div>' +
          '<div class="field"><span>Finie à</span>' + T.timeSelect('fin', x.fin, true) + '</div></div><div class="row-actions"><button class="btn primary" type="submit">Enregistrer</button><button class="btn" type="button" data-act="close">Annuler</button></div></form>', { noFocus: true });
        return;
      case 'v-t-tampon':
        var tr = a.dataset.tr;
        if (a.dataset.ok === '1') {
          T.push('creneau', { id: T.uid('c'), titre: 'Tampon', categorie: 'tampon', jour_debut: d, jour_fin: d, debut: a.dataset.debut, fin: a.dataset.fin, note: a.dataset.raison || '', commentaire: 'proposé par TRINITY', statut: 'actif', cree_le: T.nowIso(), maj_le: T.nowIso() });
          setVie({ id: 'tampon-' + d + '-' + tr, jour: d, type: 'tampon', valeur: 'accepte', note: a.dataset.raison || '' });
          T.toast('Créneau tampon gardé de ' + a.dataset.debut + ' à ' + a.dataset.fin);
        } else {
          setVie({ id: 'tampon-' + d + '-' + tr, jour: d, type: 'tampon', valeur: 'refuse', note: a.dataset.raison || '' });
          T.toast('Refusé, c\'est noté');
        }
        T.render(); return;
      case 'v-t-tampon-tache':
        var tt = T.getTask(a.dataset.id); if (!tt) return;
        T.saveTask(tt, { jour: d, debut: C.fromMin(r5(T.nowMin())) }, { detail: 'créneau tampon libre' });
        T.toast('« ' + tt.titre + ' » placée maintenant'); T.render(); return;
      case 'v-t-glisse': var tg = T.getTask(a.dataset.id); if (tg) decider(tg, a.dataset.v); return;
    }
    if (prevClick) prevClick(act, a, e);
  };
})();

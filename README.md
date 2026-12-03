# Poste de pilotage

Mini-site personnel d'organisation : synthèse du jour, organisation heure par heure, listes de tâches bicolores (priorité à gauche, entité à droite), apprentissage des habitudes.

Le code ne contient aucune donnée. Les tâches vivent dans un Google Sheets privé, lu par une passerelle Apps Script protégée par une clé, que l'on saisit dans les réglages du site.

## Passerelle

Le dossier `passerelle` contient le code Apps Script (Code.gs, Notifications.gs, Sauvegarde.gs et MiseAJour.gs), à coller dans le Google Sheets « Poste de pilotage — base » : Extensions > Apps Script. Aucune clé ni donnée n'y figure : elles restent dans les propriétés du script.

## Sauvegarde

Sauvegarde.gs copie la base chaque dimanche vers 3 h dans le dossier « TRINITY sauvegardes » de Google Drive et garde les 8 dernières copies. Installation : exécuter installerSauvegarde() une fois et autoriser l'accès à Drive.

## Mise à jour automatique de la passerelle

MiseAJour.gs relit `passerelle/version.json` toutes les 15 minutes. Quand le numéro de version augmente, la passerelle télécharge les fichiers listés, vérifie leur empreinte SHA-256, remplace son code, crée une version et met à jour le déploiement de l'application Web (même URL). Une mise à jour qui demande une nouvelle permission Google n'est pas installée seule. Pour publier une modification de la passerelle : changer le code, puis incrémenter `version.json` (empreintes recalculées).

## Modules du site

core.js (moteur de planification), vie.js (vie personnelle), travail.js (journée réelle, bilan du soir, compteur de la semaine, créneaux tampons, tâches qui glissent), app.js (interface).

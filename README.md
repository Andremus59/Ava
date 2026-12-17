🌐 **Français** | **English** *(below)*

---

## 🇫🇷 Ava v1.3.3 — Nouvelles postures expressives, prénom mémorisé, audio/diction FR & fiabilisation du chat

Cette mise à jour enrichit l'expressivité d'Ava avec 5 nouvelles postures 3D, améliore le naturel des interactions grâce à l'emploi cadencé du prénom, renforce nettement la qualité audio et la diction française, et fiabilise l'envoi de messages écrits en toutes circonstances.

### ✨ Nouveautés & expressions 3D
- **5 nouvelles variations de postures expressives & déclencheurs :**
  - **Clin d'œil complice (`complicit_wink`) :** Déclenché au lancement d'une vidéo (`trigger-video` / `video_watching`).
  - **Yeux écarquillés avec enthousiasme (`action_wide_eyes`) :** Déclenché lors de scènes d'action détectées à l'écran ou dans le titre de la vidéo en cours.
  - **Léger penchant tendre du visage (`tender_tilt`) :** Déclenché pendant l'écoute de musique (`trigger-music` / `music_listening`).
  - **Moue boudeuse (`sulky_pout`) :** Déclenchée si un rappel de pause ou proactif reste sans réponse après ~22 secondes.
  - **Baiser envoyé :** Moue prononcée des lèvres, léger clin d'œil, regard face caméra et petite inclinaison vers l'avant avant le sourire final, déclenché (avec anti-répétition de 10 s) sur « bonjour », « bonsoir », « au revoir », « adore », « merci » et « super », à l'oral comme à l'écrit (côté utilisateur ou modèle).
  - Toutes ces postures sont sélectionnables et testables en direct dans les réglages de déclencheurs.
- **Emploi naturel du prénom de l'utilisateur :** Dès que le prénom est enregistré dans la mémoire persistante, Ava l'emploie naturellement dans sa toute première phrase à l'ouverture de session (vocal Live, chat texte ou remarque autonome), puis attend **15 minutes** avant de le réutiliser. Un minuteur rafraîchit automatiquement les consignes de la session vocale Live à l'échéance.

### 🛠️ Corrections audio, diction & messagerie
- **Initialisation au démarrage & élocution du prénom :** Préchargement et préchauffage du module audio 3D dès le montage avec un léger tampon de démarrage. La détection et la synchronisation du prénom (client, serveur et Electron) filtrent désormais les salutations ou morceaux de phrase tronqués et renvoient l'instruction dès que la session vocale est prête.
- **Qualité audio & diction française renforcée :** Élargissement du tampon de lecture et reprise raccourcie après micro-coupure pour éviter les trous en milieu de mot. Le rééchantillonnage vers 44,1/48 kHz utilise désormais une **interpolation cubique** avec vidage propre de fin de phrase pour ne plus rogner les consonnes. Les consignes de diction en français (serveur & Electron autonome) interdisent explicitement l'élision des voyelles initiales, des voyelles nasales et des prénoms.
- **Fiabilisation de l'envoi écrit (Live & hors appel) :**
  - Envoi explicite du signal de fin de tour texte en session Live avec délai de sécurité et bascule automatique de secours.
  - Repli automatique vers le chat texte standard en cas d'échec ou de réponse vide hors appel (y compris lors de dépassements de quota sur l'extraction mémoire).
  - Déduplication des messages utilisateur dans l'historique.
  - Maintien fiable du focus et des clics sur la barre de saisie en mode fenêtre transparente Windows.
 
© 2026 — Code publié à des fins de démonstration et d'apprentissage uniquement. Tous droits réservés.
Les bibliothèques tierces, modèles 3D et API utilisés restent la propriété de leurs auteurs respectifs et sont soumis à leurs propres licences.

---

## 🇬🇧 Ava v1.3.3 — New Expressive Postures, Remembered Name Usage, FR Audio/Diction & Messaging Reliability

This update expands Ava's expressiveness with 5 new 3D postures, makes conversations more natural with paced name usage, significantly improves audio resampling and French diction, and hardens text messaging across all modes.

### ✨ New Features & 3D Expressions
- **5 New Expressive Posture Variations & Triggers:**
  - **Complicit wink (`complicit_wink`):** Triggered when starting a video (`trigger-video` / `video_watching`).
  - **Wide-eyed excitement (`action_wide_eyes`):** Triggered when action scenes are detected on screen or in the current video title.
  - **Tender head tilt (`tender_tilt`):** Triggered while listening to music (`trigger-music` / `music_listening`).
  - **Sulky pout (`sulky_pout`):** Triggered if a break or proactive reminder goes unanswered after ~22 seconds.
  - **Blown kiss:** Pronounced pout, slight wink, direct eye contact, and subtle lean forward before a final smile — triggered (with a 10s cooldown) on "bonjour", "bonsoir", "au revoir", "adore", "merci", and "super", in both voice and text (user or model side).
  - All postures can be selected and live-tested in the trigger settings.
- **Natural First-Name Usage:** Once the user's first name is saved in persistent memory, Ava uses it naturally in her very first sentence when opening a session (Live voice, text chat, or autonomous remark), then avoids repeating it for **15 minutes**. A timer refreshes the Live voice session instructions once the 15-minute cooldown expires.

### 🛠️ Audio, Diction & Messaging Fixes
- **Startup Initialization & First-Name Pronunciation:** The 3D audio module is now preloaded on mount and warmed up before the first voice packets arrive with a small startup buffer. Name detection and sync (client, server, and Electron) filter out greetings or truncated fragments and re-send the instruction as soon as the voice session is ready.
- **Audio Quality & French Diction:** Expanded playback buffer and faster recovery after micro-dropouts prevent mid-word gaps. Resampling to 44.1/48 kHz now uses **cubic interpolation** with a clean end-of-phrase flush so final consonants are no longer clipped. French diction instructions (server and standalone Electron) explicitly forbid eliding initial vowels, nasal vowels, and first names.
- **Text Messaging Reliability (Live & Offline Calls):**
  - Explicit end-of-turn signal for text sent during Live sessions, with a safety timeout and automatic fallback.
  - Automatic fallback to standard text chat on failure or empty response outside calls (including during memory-extraction quota limits).
  - Deduplication of user messages in conversation history.
  - Fixed focus and click-through issues on the text input bar in transparent Windows mode.
 
  © 2026 — Code published for demonstration and educational purposes only. All rights reserved.
Third-party libraries, 3D models, and APIs remain the property of their respective owners and are governed by their own licenses.

---

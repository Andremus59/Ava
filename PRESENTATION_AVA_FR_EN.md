# Ava — Présentation & Mode d'emploi complet (FR / EN)

> **Langue / Language :** [Français](#-partie-1--français--présentation--mode-demploi) · [English](#-part-2--english--overview--complete-user-guide)

---

# 🇫🇷 Partie 1 — Français : Présentation & Mode d'emploi

## 1. Qu'est-ce qu'Ava ?

**Ava** est un compagnon numérique intelligent et expressif incarné par un **avatar 3D temps réel**. Conçu comme une présence discrète et naturelle — dans votre navigateur ou en **widget bureau transparent toujours au premier plan sous Windows (Electron)** — Ava converse avec vous à la voix ou par écrit, voit votre écran à la demande, réagit spontanément à votre activité logicielle et mémorise vos échanges d'une session à l'autre.

---

## 2. Principales fonctionnalités

### 🎙️ Conversation vocale et écrite en temps réel
- **Appel vocal fluide à faible latence** : parlez naturellement sans coupure mécanique ; vous pouvez interrompre Ava à tout moment pendant qu'elle parle.
- **Saisie texte hybride** : écrivez à Ava à tout moment, y compris pendant un appel vocal, ou hors appel en choisissant entre **réponses vocales neurales** et **réponses texte silencieuses**.
- **Bilingue Français / Anglais** : bascule instantanée entre le français et l'anglais avec adaptation automatique de la voix et des consignes comportementales.
- **8 voix neurales expressives** :
  - **Français (FR)** : *Camille* (vive et lumineuse), *Léa* (chaleureuse et complice), *Élodie* (douce et apaisante), *Chloé* (dynamique et articulée).
  - **Anglais (UK / AU / US / CA)** : *Charlotte* (britannique), *Sienna* (australienne), *Cleo* (américaine), *Hannah* (canadienne).
- **Variété lexicale anti-répétition** : rotation dynamique des tournures et filtrage automatique des débuts de phrases ou tics de langage trop fréquents.

### 🎭 Avatar 3D expressif et personnalisable
- **Moteur 3D WebGL (Three.js / TalkingHead)** avec synchronisation labiale (*lip-sync*) FR/EN en temps réel, clignements naturels, suivi du regard et micro-mouvements de tête (avec portrait 2D de secours si WebGL est indisponible).
- **10 expressions faciales dynamiques** pilotées automatiquement par le contexte ou testables manuellement :
  *Neutre, Écoute, Réflexion, Sourire, Joie, Curieux, Détendu, Enthousiaste, Surpris, Taquin*.
- **Modèles 3D interchangeables** :
  - Modèle par défaut intégré (*Clara*),
  - Préréglage réaliste *Avaturn*,
  - Chargement par **URL `.glb`**,
  - Import de fichiers locaux **`.glb` / `.gltf`** stockés hors ligne dans le navigateur (IndexedDB), compatibles *Ready Player Me*, *Avaturn* et *Mixamo* (blendshapes ARKit + visèmes Oculus).
- **Cadrage & diagnostic des shape keys** : bascule *Portrait (Tête)* / *Buste (Épaules)*, zoom et décalage vertical (`Y`) précis, plus un outil d'inspection et de test en direct de chaque morph target du modèle.

### 🖥️ Vision d'écran à la demande
- Partagez votre écran (ou l'écran principal automatiquement sous Windows Electron) pour qu'Ava observe ce sur quoi vous travaillez — code, document, interface, page web — et vous réponde avec un contexte visuel réel.
- Un badge en haut de la fenêtre indique clairement quand Ava regarde votre écran, accompagné d'un bouton **Arrêter**.

### ⚡ Mode autonome & déclencheurs logiciels scriptés
Lorsque le **Mode autonome** est activé (bouton éclair sur la barre principale ou dans les réglages), Ava n'attend plus systématiquement que vous lui parliez :
- **Observation proactive** : elle peut commenter brièvement l'ouverture d'un nouveau logiciel, vous encourager lors d'une publication sur le web (vidéo, article, post) et vous suggérer une pause santé après **90 minutes** puis toutes les **120 minutes** de session active.
- **Déclencheurs logiciels scriptés** : associent des mots-clés de fenêtres/logiciels détectés à des **expressions faciales**, des **gestes 3D** (*Balancement joyeux, Tête penchée curieuse, Respiration apaisée, Hochement + pouce levé, etc.*), un mode **visuel silencieux** ou **oral**, et un délai anti-répétition configurable :
  - *Écoute de musique* (`Spotify, Deezer, Apple Music, YouTube Music…`) → **Joie** + balancement joyeux (silencieux par défaut).
  - *Ouverture de la messagerie* (`Outlook, Gmail, Discord, WhatsApp, Teams, Slack…`) → **Curieux** + tête penchée curieuse (silencieux par défaut).
  - *Visionnage d'une vidéo* (`YouTube, Netflix, Twitch, VLC…`) → **Détendu** + respiration apaisée (silencieux par défaut).
  - *Post sur les réseaux sociaux* (`YouTube Studio, Instagram, TikTok, LinkedIn, X…`) → **Enthousiaste** + hochement / pouce levé avec encouragement vocal.
  - Vous pouvez activer/désactiver, modifier, tester en direct ou créer vos propres déclencheurs personnalisés.

### 🌐 Recherche Web sélective
- Activez la **Recherche Web** uniquement lorsque vous souhaitez qu'Ava consulte des informations externes en temps réel (actualités, météo, documentation récente, faits datés).
- Les conversations classiques et l'aide sur votre écran restent rapides et sans recherches inutiles ; lorsqu'une recherche est utilisée, un bandeau **Sources (N)** cliquable apparaît sous les sous-titres avec un bouton **Effacer**.

### 🧠 Personnalité sur mesure & mémoire persistante
- **Identité modulable** : personnalisez le prénom du compagnon (*Clara* par défaut, ou tout prénom de votre choix), trois curseurs de tempérament (**Humour**, **Douceur**, **Franchise**) et vos **instructions comportementales libres**.
- **Mémoire durable** : Ava extrait automatiquement les **faits importants** et un **résumé de session** au fil des échanges et à la fermeture de l'application, avec sauvegarde atomique locale (`ava-persistence.json` et copie de secours `.bak` sous Windows Electron) et synchronisation locale.
- Vous gardez un contrôle total : ajout manuel, modification, suppression, export JSON ou réinitialisation complète.

### 🪟 Ergonomie bureau Windows (Electron)
- Fenêtre **sans bordure, transparente et toujours au premier plan** : les zones vides autour du personnage laissent passer les clics vers vos autres logiciels.
- **Mémorisation automatique** de la position et des dimensions de la fenêtre.
- **4 fonds disponibles** : *Transparent*, *Obsidienne*, *Noir pur* et *Chroma* (vert pur pour incrustation vidéo/streaming).

---

## 3. Mode d'emploi complet

### A. Démarrage rapide
1. **Lancez Ava** (application bureau Windows ou navigateur web).
2. **Survolez l'avatar avec la souris** pour faire apparaître la barre de contrôle en bas de l'écran.
3. Cliquez sur **Parler** pour démarrer une discussion vocale en direct (autorisez l'accès au microphone si demandé), ou sur l'icône **bulle de texte** pour écrire un message.
4. *(Optionnel)* Cliquez sur l'icône **écran** pour partager votre écran, sur l'**éclair** pour activer le mode autonome, ou sur la **roue crantée** pour ouvrir tous les réglages.

---

### B. La barre de contrôle principale (en bas de la fenêtre)

De gauche à droite :

| Bouton | Rôle |
| --- | --- |
| **FR / EN** | Bascule immédiatement la langue de l'interface et de la conversation entre français et anglais. |
| **Parler** (micro) | Démarre l'appel vocal en direct. Pendant l'appel, ce bouton sert à **couper / réactiver le micro** ; un bouton rouge **Raccrocher** apparaît à côté pour terminer l'appel. |
| **Saisie texte** (bulle) | Ouvre ou ferme le champ de saisie écrite sous le personnage (utilisable aussi bien hors appel que pendant un appel vocal). |
| **Partager l'écran** (moniteur) | Active ou arrête la vision d'écran pour qu'Ava voie votre espace de travail. |
| **Mode autonome** (éclair) | Active ou désactive les interactions proactives et les déclencheurs logiciels scriptés (sous Windows/Electron, active automatiquement l'observation discrète de l'écran). |
| **Recherche Web** (globe) | Autorise ou désactive l'accès aux recherches web en direct. |
| **Sous-titres** (icône texte) | Affiche ou masque les sous-titres discrets en bas de l'écran. |
| **Réglages** (roue crantée) | Ouvre le panneau latéral **Personnalisation & Mémoire**. |

**Astuce en mode texte :** lorsque le champ texte est ouvert hors appel vocal, une petite icône **haut-parleur** à côté du champ vous permet de choisir si Ava répond à voix haute ou uniquement par écrit.

---

### C. Panneau « Personnalisation & Mémoire » (les 4 onglets)

#### 1. Onglet **Identité**
- **Langue de conversation** : choisissez *Français* ou *English*.
- **Prénom du compagnon** : saisissez le prénom utilisé par votre compagnon (par défaut *Clara*).
- **Traits de caractère** : ajustez de `0 %` à `100 %` les trois curseurs :
  - **Humour** (*Sobre* ↔ *Espiègle*),
  - **Douceur** (*Neutre* ↔ *Empathique*),
  - **Franchise** (*Nuancée* ↔ *Directe*).
- **Instructions comportementales libres** : rédigez vos consignes personnelles (ton, tutoiement/vouvoiement, domaine d'expertise, style de réponses).
- **Voir les System Instructions dynamiques** : cliquez pour inspecter en temps réel le prompt complet transmis au modèle (incluant personnalité et mémoire active).

#### 2. Onglet **Avatar 3D**
- **Sélecteur d'avatar 3D** :
  - Sélectionnez le modèle par défaut, le modèle réaliste *Avaturn*, ou l'un de vos modèles importés.
  - **Choisir un fichier `.glb` sur l'ordinateur** : importez votre propre avatar `.glb` / `.gltf` (conservé localement dans IndexedDB).
  - **URL personnalisée** : collez un lien `https://.../avatar.glb` puis cliquez sur **Appliquer**.
- **Cadrage du personnage** :
  - Choisissez entre **Portrait (Tête)** et **Buste (Épaules)**.
  - Dépliez **Réglages caméra avancés** pour ajuster le **Zoom caméra** (`-1.80` à `+1.80`) et le **Décalage vertical (Y)** (`-0.80` à `+0.80`).
- **Tester les expressions faciales** :
  - Cliquez sur l'une des **10 expressions** (*Neutre, Écoute, Réflexion, Sourire, Joie, Curieux, Détendu, Enthousiaste, Surpris, Taquin*) pour la verrouiller et l'observer en direct.
  - Cliquez à nouveau dessus ou sur **Mode automatique** pour rendre le contrôle à Ava.
- **Diagnostic & test des shape keys** :
  - Affiche toutes les *morph targets* détectées dans le fichier `.glb` actif, filtrables par catégorie (*Bouche, Yeux, Sourcils, Visèmes, Joues, Autres*) ou par recherche, avec curseurs de test individuel et bouton **Réinitialiser**.

#### 3. Onglet **Voix & Écran**
- **Voix neurales expressives** :
  - Sélectionnez l'une des 8 voix FR / EN (en appel actif, le changement s'applique automatiquement).
  - Cliquez sur **Tester** sur n'importe quelle carte de voix pour entendre un extrait.
- **Format & Fond de fenêtre** :
  - **Taille de la scène 3D** : *Compact*, *Standard* ou *Grand*.
  - **Arrière-plan de la fenêtre** : *Transparent*, *Obsidienne*, *Noir pur* ou *Chroma*.
- **Recherche Web (Google Search)** : interrupteur identique au bouton globe du dock.
- **Interactions autonomes** : interrupteur identique au bouton éclair du dock.
- **Déclencheurs logiciels scriptés** : dépliez la section pour gérer vos règles automatiques :
  - Cochez/décochez une règle pour l'activer ou la désactiver.
  - Cliquez sur **Test** pour prévisualiser immédiatement l'expression et le geste 3D sur l'avatar.
  - Cliquez sur le nom d'une règle pour éditer : **Nom du déclencheur**, **Mots-clés logiciels / fenêtres** (séparés par des virgules), **Expression**, **Geste 3D**, **Type de réaction** (*Visuelle silencieuse* ou *Visuelle + Parole*), **Délai min (sec)** et **Consigne de réaction orale**.
  - Utilisez **Ajouter un déclencheur** pour créer une règle sur mesure (ex. IDE, jeu, logiciel créatif) ou **Par défaut** pour restaurer les 4 règles d'origine.
- **Options d'affichage bureau** :
  - *Afficher les sous-titres discrets*,
  - *Épingler la barre de contrôles* (sinon elle apparaît uniquement au survol),
  - *Aperçu fenêtre bureau sans bordure* (simule le cadre compact dans un navigateur).

#### 4. Onglet **Mémoire**
- **Mémoriser la session actuelle → Extraire** : analyse immédiatement les échanges en cours pour en extraire de nouveaux faits durables et un résumé de session. *(Ce processus s'exécute aussi automatiquement en arrière-plan et à la fermeture de l'app.)*
- **Faits importants sur vous** :
  - Ajoutez un fait manuellement via le champ prévu + bouton `+`,
  - Cliquez sur un fait existant pour le modifier, ou sur l'icône corbeille pour le supprimer.
- **Souvenirs des sessions** : consultez, modifiez en un clic ou supprimez les résumés datés de vos conversations précédentes.
- **Outils de sauvegarde et remise à zéro** :
  - **Exporter JSON** : télécharge une copie complète de vos réglages et souvenirs.
  - **Vider la mémoire** : supprime uniquement les faits et résumés de sessions.
  - **Tout réinitialiser** : remet à zéro la mémoire, les modèles 3D importés et tous les réglages.

---

### D. Utiliser Ava sur le bureau Windows (Electron)
- **Déplacer la fenêtre** : cliquez-glissez sur le petit texte de statut affiché juste sous l'avatar (ex. *Prête*, *En veille*, *Écoute…*).
- **Redimensionner la fenêtre** : placez le curseur sur les bords ou les coins de la fenêtre puis faites glisser.
- **Clics transparents intelligents** : en mode *Transparent*, vos clics en dehors de l'avatar, de la barre de contrôle ou des panneaux passent directement aux applications situées derrière Ava.
- **Sauvegarde automatique fiable** : vos préférences, faits, souvenirs et transcriptions récentes sont enregistrés sur disque dans `ava-persistence.json` (avec sauvegarde miroir `ava-persistence.json.bak` en cas de coupure brutale).

---

### E. Bonnes pratiques & dépannage rapide
- **Ava ne réagit pas à mes logiciels ou ne suggère pas de pauses** : vérifiez que le bouton **Mode autonome** (éclair) est bien allumé et que le partage/observation d'écran est actif (badge en haut).
- **Trop de recherches web ou réponses lentes** : désactivez le bouton **Recherche Web** (globe) lorsque vous discutez librement ou travaillez sur votre écran.
- **Modèle `.glb` non reconnu** : assurez-vous que votre avatar dispose d'une armature humanoïde standard (Mixamo / Ready Player Me / Avaturn) et de blendshapes faciaux ARKit / Oculus, ou utilisez le bouton **Revenir au modèle par défaut**.
- **Échap (`Esc`)** : ferme instantanément le panneau de réglages ou la barre de saisie texte.

---
---

# 🇬🇧 Part 2 — English : Overview & Complete User Guide

## 1. What is Ava?

**Ava** is an intelligent, expressive digital companion embodied by a **real-time 3D avatar**. Designed as a discreet, natural presence — inside your browser or as a **frameless, transparent always-on-top desktop widget on Windows (Electron)** — Ava talks with you by voice or text, sees your screen on demand, reacts spontaneously to your software activity, and remembers key context across sessions.

---

## 2. Core Features

### 🎙️ Real-Time Voice & Text Conversation
- **Low-latency live voice chat**: Speak naturally and interrupt Ava mid-sentence at any time (*barge-in*).
- **Hybrid text input**: Type messages anytime — even during an active voice call — or toggle between **spoken neural replies** and **silent text replies** when not on a call.
- **Instant Bilingual Switch (French / English)**: Automatically adapts UI copy, matching voice selection, and default behavior guidelines.
- **8 Expressive Neural Voices**:
  - **English (UK / AU / US / CA)**: *Charlotte* (British), *Sienna* (Australian), *Cleo* (American East Coast), *Hannah* (Canadian).
  - **French (FR)**: *Camille*, *Léa*, *Élodie*, *Chloé*.
- **Expanded Lexical Variety**: Automatically rotates conversational phrasing angles and filters out overused sentence starters and repetitive wording.

### 🎭 Expressive & Customizable 3D Avatar
- **Real-time WebGL / Three.js (`TalkingHead`) engine** with bilingual lip-sync, natural blinking, eye contact, and subtle head motion (plus a 2D studio portrait fallback if WebGL is unavailable).
- **10 Dynamic Facial Expressions**:
  *Neutral, Listening, Thinking, Smile, Joyful, Curious, Relaxed, Enthusiastic, Surprised, Teasing* — driven automatically by the conversation or pinned manually for preview.
- **Flexible 3D Model Support**:
  - Built-in default avatar (*Clara*),
  - Realistic *Avaturn* preset,
  - Custom `.glb` URL loader,
  - Offline local **`.glb` / `.gltf`** file import stored in browser IndexedDB (compatible with Ready Player Me, Avaturn, and Mixamo rigs with ARKit blendshapes and Oculus visemes).
- **Framing & Live Shape Key Inspector**: Switch between *Portrait (Head)* and *Upper body*, fine-tune camera zoom and vertical offset (`Y`), and inspect or override every detected morph target live.

### 🖥️ On-Demand Screen Vision
- Share your screen (or capture the primary screen directly in Windows Electron) so Ava can read code, documents, dashboards, or web pages alongside you.
- A top indicator clearly shows when Ava is watching your screen and provides a one-click **Stop** button.

### ⚡ Autonomous Mode & Scripted Software Triggers
When **Autonomous mode** is enabled (the lightning icon on the dock or in Settings), Ava can initiate brief, natural interactions without waiting for a prompt:
- **Proactive observations**: Notices newly opened apps, encourages you when publishing a video or post on the web, and suggests a healthy break after **90 minutes** (then every **120 minutes**) of continuous work.
- **Scripted Software Reactions**: Customizable keyword rules mapping window titles / on-screen software to **3D expressions**, **body/head gestures** (*Happy groove, Curious tilt, Calm ease, Cheer + thumbs up, etc.*), **Visual only (silent)** or **Visual + Speak** modes, and per-rule cooldowns:
  - *Listening to music* (`Spotify, Deezer, Apple Music, YouTube Music…`) → **Joyful** + happy groove (silent by default).
  - *Opening messaging* (`Outlook, Gmail, Discord, WhatsApp, Teams, Slack…`) → **Curious** + curious tilt (silent by default).
  - *Watching a video* (`YouTube, Netflix, Twitch, VLC…`) → **Relaxed** + calm ease (silent by default).
  - *Posting on social media* (`YouTube Studio, Instagram, TikTok, LinkedIn, X…`) → **Enthusiastic** + cheer / thumbs up + brief spoken encouragement.
  - Fully editable: toggle rules, test reactions live, edit keywords/moods/gestures, or add your own custom rules.

### 🌐 Selective Live Web Search
- Enable **Web Search** when you want up-to-date external facts (news, weather, live schedules, recent documentation).
- Regular chats and screen help stay fast without unnecessary lookups; whenever web search is used, a collapsible **Sources (N)** strip appears beneath subtitles with a **Clear** button.

### 🧠 Custom Personality & Persistent Memory
- **Tailored Identity**: Customize the companion's name (*Clara* by default), adjust three personality sliders (**Humor**, **Warmth**, **Directness**), and write free-form behavioral instructions.
- **Persistent Memory**: Automatically extracts key user facts and session summaries in the background and on exit, storing everything atomically in local persistence (`ava-persistence.json` + `.bak` backup in Windows Electron).
- Full user control: add, edit, or delete facts and session memories, export JSON backups, or reset anytime.

### 🪟 Windows Desktop Overlay Ergonomics (Electron)
- **Frameless, transparent, always-on-top window** with smart click-through on empty areas around the avatar.
- Automatically remembers window position and size across launches.
- **4 Backdrop Modes**: *Transparent*, *Obsidian*, *Pitch black*, and *Chroma* (pure green for streaming/compositing).

---

## 3. Complete User Guide

### A. Quick Start
1. **Launch Ava** (Windows desktop app or web browser).
2. **Hover over the avatar** to reveal the bottom control dock.
3. Click **Talk** (microphone icon) to start a live voice conversation (grant microphone permission if prompted), or click the **chat bubble** icon to type a message.
4. *(Optional)* Click the **monitor** icon to share your screen, the **lightning** icon to turn on Autonomous mode, or the **gear** icon to open Customization & Memory.

---

### B. Main Control Dock (Bottom Bar)

From left to right:

| Control | Function |
| --- | --- |
| **FR / EN** | Instantly switches interface language and conversation language between French and English. |
| **Talk** (Mic) | Starts a live Gemini voice session. During a call, toggles **Mute / Unmute**; a red **End call** button appears beside it. |
| **Text input** (Chat bubble) | Toggles the inline text composer (works both idle and mid-call). |
| **Share screen** (Monitor) | Starts or stops screen sharing so Ava can see your active screen. |
| **Autonomous mode** (Lightning) | Turns proactive interactions and scripted software triggers on or off (in Windows Electron, automatically starts screen observation). |
| **Web Search** (Globe) | Enables or disables live web search grounding. |
| **Subtitles** (Captions) | Shows or hides discreet subtitles at the bottom of the screen. |
| **Settings** (Gear) | Opens the **Customization & Memory** drawer. |

**Text mode tip:** When typing outside a voice call, use the **speaker** button next to the input box to switch between spoken neural voice replies and silent text-only replies.

---

### C. "Customization & Memory" Drawer (4 Tabs)

#### 1. **Identity** Tab
- **Language**: Switch between *Français* and *English*.
- **Companion name**: Edit your companion's name (*Clara* by default).
- **Personality traits**: Adjust from `0%` to `100%`:
  - **Humor** (*Reserved* ↔ *Playful*),
  - **Warmth** (*Neutral* ↔ *Empathetic*),
  - **Directness** (*Nuanced* ↔ *Direct*).
- **Custom behavioral instructions**: Write custom rules for tone, expertise, or conversational style.
- **View dynamic System Instructions**: Inspect the live generated prompt combining identity, personality, and active memory.

#### 2. **3D Avatar** Tab
- **3D Avatar Selector**:
  - Pick the default model, the realistic *Avaturn* preset, or any imported model.
  - **Choose a `.glb` file from computer**: Import local `.glb` / `.gltf` files saved offline in IndexedDB.
  - **Custom URL**: Paste an `https://.../avatar.glb` URL and click **Apply**.
- **Camera framing**:
  - Toggle **Portrait (Head)** or **Upper body**.
  - Expand **Advanced camera fine-tuning** to adjust **Camera zoom** (`-1.80` to `+1.80`) and **Vertical offset (Y)** (`-0.80` to `+0.80`).
- **Test facial expressions**:
  - Click any of the **10 expressions** (*Neutral, Listening, Thinking, Smile, Joyful, Curious, Relaxed, Enthusiastic, Surprised, Teasing*) to lock and preview it.
  - Click the pinned mood again or click **Auto mode** to return expression control to Ava.
- **Shape keys diagnostic & live test**:
  - Browse every detected morph target in the active `.glb`, filter by category (*Mouth, Eyes, Brows, Visemes, Cheeks, Other*) or search text, test sliders individually, and click **Reset test** when done.

#### 3. **Voice & UI** Tab
- **Expressive neural voices**:
  - Choose among 8 FR/EN voices (applies immediately during a live call).
  - Click **Preview** on any voice card to hear a sample.
- **Size & Window backdrop**:
  - **3D stage size**: *Compact*, *Medium*, or *Large*.
  - **Window background**: *Transparent*, *Obsidian*, *Pitch black*, or *Chroma*.
- **Web Search (Google Grounding)**: Toggle live web lookup (mirrors the dock globe button).
- **Autonomous mode**: Toggle proactive reactions (mirrors the dock lightning button).
- **Scripted software reactions**: Expand to customize automated reactions:
  - Toggle individual rules with the checkbox, or click **Test** to preview the 3D expression and gesture immediately.
  - Click any rule title to edit its **Trigger name**, **App / window keywords** (comma-separated), **Expression**, **3D Gesture**, **Reaction mode** (*Visual only (silent)* or *Visual + Speak*), **Cooldown (sec)**, and **Spoken cue / instruction**.
  - Click **Add trigger** to create new rules or **Defaults** to restore the 4 built-in rules.
- **Desktop display options**:
  - *Show discreet subtitles*,
  - *Pin control bar* (otherwise visible on hover only),
  - *Borderless desktop window preview* (simulates the compact floating frame in a browser).

#### 4. **Memory** Tab
- **Remember current session → Extract**: Analyzes current transcripts immediately to save new durable facts and a session summary *(also runs automatically in the background and when closing the app)*.
- **Important facts about you**: Add facts manually with `+`, click any fact to edit it inline, or delete individual items.
- **Session memories**: View, edit, or delete dated summaries of past conversations.
- **Export & Reset**:
  - **Export JSON**: Download a full backup of your settings, facts, and session summaries.
  - **Clear memory**: Erase stored facts and session summaries while keeping settings.
  - **Reset all**: Restore default settings, clear memory, and remove imported local 3D models.

---

### D. Using Ava on Windows Desktop (Electron)
- **Move the window**: Click and drag the small status caption directly beneath the avatar (e.g., *Ready*, *Idle*, *Listening…*).
- **Resize the window**: Drag any edge or corner of the floating window.
- **Smart click-through**: In *Transparent* mode, clicks outside the avatar, controls, or open drawers pass seamlessly to desktop windows underneath.
- **Crash-safe persistence**: Settings, facts, summaries, and recent transcripts are atomically saved on disk to `ava-persistence.json` (with a `.bak` backup copy).

---

### E. Tips & Quick Troubleshooting
- **Autonomous mode or break reminders not triggering**: Make sure the **Autonomous mode** lightning icon is enabled and screen observation is active (top indicator visible).
- **Unnecessary web searches**: Turn off the **Web Search** globe icon during casual conversation or local screen assistance.
- **Custom `.glb` fails to load**: Verify the file uses a Mixamo/Avaturn/Ready Player Me humanoid armature and ARKit/Oculus facial blendshapes, or click **Restore default model**.
- **Shortcut (`Esc`)**: Quickly closes the settings drawer or collapses the text input bar.

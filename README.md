🌐 **Français** | [English](./README.en.md)
### Qu'est-ce qu'Ava ?
**Ava** (nom du compagnon personnalisable, *Clara* par défaut) est un **compagnon IA de bureau incarné en 3D**. Conçue pour fonctionner aussi bien dans un navigateur moderne qu'en **fenêtre overlay transparente sur le bureau** (Electron sous Windows), l'application associe un avatar 3D expressif synchronisé en temps réel avec l'intelligence multimodale de Gemini.

---

### Principales fonctionnalités

#### 1. Conversation vocale et textuelle en temps réel
- **Mode vocal interactif (« Parler ») :** discussion vocale bidirectionnelle à faible latence propulsée par Gemini Live, avec gestion du micro (couper/réactiver) et possibilité d'interrompre l'avatar pendant qu'il parle.
- **Mode texte hybride :** saisie de messages écrits (même pendant un appel vocal) avec lecture vocale neurale activable ou mode texte silencieux.
- **Mode proactif autonome avec bouton dédié, badge de statut et option synchronisée dans les réglages.
- **Bilingue Français / Anglais & 8 voix neurales :** bascule rapide `FR / EN` depuis la barre de contrôle et choix parmi 8 voix (4 françaises : *Camille, Léa, Élodie, Chloé* ; 4 anglaises : *Charlotte UK, Sienna AU, Cleo US, Hannah CA*) avec bouton d'écoute/aperçu.

#### 2. Avatar 3D expressif et personnalisable
- **Synchronisation labiale et gestuelle temps réel :** animation faciale WebGL / Three.js (`TalkingHead`) avec synchronisation labiale adaptée au français et à l'anglais, clignements naturels, mouvements de tête et suivi du regard.
- **Expressions faciales dynamiques :** 6 humeurs (*Neutre, Écoute, Réflexion, Sourire, Surpris, Taquin*) pilotées automatiquement par le ton de la conversation ou testables manuellement dans les réglages.
- **Catalogue et import de modèles `.glb` :** modèle par défaut prêt à l'emploi, modèle réaliste *Avaturn*, chargement via URL personnalisée ou **import de fichiers locaux `.glb` / `.gltf`** sauvegardés dans le navigateur (IndexedDB).
- **Mapping avancé des blendshapes :** détection automatique des shape keys (ARKit / Oculus) et curseurs de réglage manuel si besoin, avec portrait 2D de secours si WebGL est indisponible.

#### 3. Vision d'écran contextuelle
- **Partage d'écran à la demande :** permet à l'avatar de voir périodiquement votre écran pour commenter votre travail, vous aider à coder, lire un document ou résoudre un problème affiché, avec indicateur visuel permanent tant que le partage est actif.

#### 4. Recherche Web en direct et sources vérifiables
- **Mode en ligne activable en un clic :** permet au compagnon de consulter des informations récentes (météo, actualités, faits d'actualité) aussi bien à l'écrit qu'à l'oral.
- **Sources cliquables et bandeau nettoyable :** les liens consultés s'affichent sous les sous-titres dans un menu déroulant `Sources (N)` que vous pouvez ouvrir ou effacer d'un clic.
- **Repli web résilient :** en cas de limite de quota sur la recherche Google intégrée ou en mode Electron autonome (`file://`), l'application bascule automatiquement sur des sources web de secours (Open-Meteo, Wikipédia, Wikinews, DuckDuckGo, Google News RSS côté serveur).

#### 5. Personnalité et mémoire persistante
- **Identité sur mesure :** prénom du compagnon, 3 curseurs de tempérament (*Humour, Douceur, Franchise*) et instructions personnalisées.
- **Mémoire à long terme locale :** enregistrement de faits durables sur l'utilisateur et de résumés de sessions (stockés localement), avec **extraction automatique par IA** à partir des échanges récents ou ajout/édition manuelle.

#### 6. Interface compacte et mode overlay bureau (Windows / Web)
- **Fonds adaptatifs :** *Transparent* (idéal pour incrustation sur le bureau), *Noir pur*, *Obsidienne* ou *Fond vert (Chroma Key)* pour le streaming.
- **Cadrage précis :** réglage de la taille d'affichage, cadrage (*Visage* ou *Buste*), zoom et décalage vertical, plus verrouillage optionnel de la barre de contrôle.
- **Ergonomie desktop :** sous-titres temps réel masquables, gestion intelligente du click-through sur zones transparentes (Electron) et déplacement de la fenêtre par simple glisser-déposer sur le libellé sous l'avatar.
---
© 2026 — Tous droits réservés. Code publié à des fins de démonstration uniquement.

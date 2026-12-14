import type { CompanionLanguage, CompanionMood, CompanionState } from "../types/companion";

export const MOOD_LABELS: Record<
  CompanionLanguage,
  Record<CompanionMood, { label: string; description: string }>
> = {
  fr: {
    neutral: { label: "Neutre", description: "Calme et naturelle" },
    listening: { label: "Écoute", description: "Regard attentif" },
    thinking: { label: "Réflexion", description: "Songeuse" },
    smile: { label: "Sourire", description: "Chaleureuse" },
    surprised: { label: "Surpris", description: "Étonnement vif" },
    teasing: { label: "Taquin", description: "Sourire complice" },
    joyful: { label: "Joie", description: "Radieuse et entraînante" },
    curious: { label: "Curieux", description: "Intéressée et attentive" },
    relaxed: { label: "Détendu", description: "Posée et apaisée" },
    enthusiastic: { label: "Enthousiaste", description: "Vive et rayonnante" },
  },
  en: {
    neutral: { label: "Neutral", description: "Calm and natural" },
    listening: { label: "Listening", description: "Attentive gaze" },
    thinking: { label: "Thinking", description: "Thoughtful" },
    smile: { label: "Smile", description: "Warm expression" },
    surprised: { label: "Surprised", description: "Wide-eyed surprise" },
    teasing: { label: "Teasing", description: "Playful smirk" },
    joyful: { label: "Joyful", description: "Bright and upbeat" },
    curious: { label: "Curious", description: "Inquisitive tilt" },
    relaxed: { label: "Relaxed", description: "Calm and at ease" },
    enthusiastic: { label: "Enthusiastic", description: "Radiant excitement" },
  },
};

export const STATE_LABELS: Record<CompanionLanguage, Record<CompanionState, string>> = {
  fr: {
    idle: "En veille",
    listening: "Écoute…",
    thinking: "Réfléchit…",
    speaking: "Parle…",
  },
  en: {
    idle: "Idle",
    listening: "Listening…",
    thinking: "Thinking…",
    speaking: "Speaking…",
  },
};

export const UI_COPY: Record<
  CompanionLanguage,
  {
    you: string;
    ready: string;
    connecting: string;
    loading3d: string;
    webglLost: string;
    webglUnavailable: string;
    webglInitError: string;
    glbLoadError: string;
    glbNoBlendshapes: string;
    glbNoArmature: string;
    resetDefaultModel: string;
    watchingScreen: string;
    stop: string;
    closeAlert: string;
    speak: string;
    muteMic: string;
    unmuteMic: string;
    endCall: string;
    startCallTitle: string;
    toggleTextTitle: string;
    stopScreenTitle: string;
    startScreenTitle: string;
    hideSubtitlesTitle: string;
    showSubtitlesTitle: string;
    settingsTitle: string;
    sendTextPlaceholderCall: string;
    sendTextPlaceholderIdle: string;
    enableTtsTitle: string;
    disableTtsTitle: string;
    sendMessageLabel: string;
    switchLangTitle: string;
    webSearchOnTitle: string;
    webSearchOffTitle: string;
    webSearchBadge: string;
    proactiveOnTitle: string;
    proactiveOffTitle: string;
    proactiveBadge: string;
    webSourcesLabel: string;
    clearSourcesTitle: string;
    searchSuggestionsLabel: string;
    dragWindowTitle: string;
  }
> = {
  fr: {
    you: "Vous",
    ready: "Prête",
    connecting: "Connexion…",
    loading3d: "Chargement de l'avatar 3D…",
    webglLost: "Contexte graphique WebGL interrompu. Restauration en cours…",
    webglUnavailable:
      "WebGL n'est pas disponible sur ce navigateur. Affichage du portrait de secours.",
    webglInitError:
      "Impossible d'initialiser le moteur 3D WebGL. Affichage du portrait de secours.",
    glbLoadError:
      "Impossible de charger ce modèle 3D (.glb). Vérifiez le fichier ou utilisez le modèle par défaut.",
    glbNoBlendshapes:
      "Ce modèle .glb ne contient pas les blendshapes faciaux ARKit / Oculus requis.",
    glbNoArmature:
      "Ce modèle .glb n'utilise pas une armature humanoïde Mixamo compatible.",
    resetDefaultModel: "Revenir au modèle par défaut",
    watchingScreen: "regarde votre écran",
    stop: "Arrêter",
    closeAlert: "Fermer l'alerte",
    speak: "Parler",
    muteMic: "Couper le micro",
    unmuteMic: "Réactiver le micro",
    endCall: "Terminer l'appel vocal",
    startCallTitle: "Démarrer la conversation vocale Gemini Live",
    toggleTextTitle: "Basculer vers la saisie texte",
    stopScreenTitle: "Arrêter le partage d'écran",
    startScreenTitle: "Partager l'écran",
    hideSubtitlesTitle: "Masquer les sous-titres",
    showSubtitlesTitle: "Afficher les sous-titres",
    settingsTitle: "Personnalisation et mémoire",
    sendTextPlaceholderCall: "Envoyer un message pendant l'appel…",
    sendTextPlaceholderIdle: "Écrire un message texte…",
    enableTtsTitle: "Activer la lecture vocale des réponses",
    disableTtsTitle: "Désactiver la lecture vocale des réponses",
    sendMessageLabel: "Envoyer le message",
    switchLangTitle: "Changer de langue (Français / Anglais)",
    webSearchOnTitle: "Recherche Web : Activée (cliquer pour désactiver)",
    webSearchOffTitle: "Recherche Web : Désactivée (cliquer pour activer)",
    webSearchBadge: "Recherche Web : Activée",
    proactiveOnTitle: "Interactions autonomes : Activées (cliquer pour désactiver)",
    proactiveOffTitle: "Interactions autonomes : Désactivées (cliquer pour activer)",
    proactiveBadge: "Mode autonome : Activé",
    webSourcesLabel: "Sources",
    clearSourcesTitle: "Effacer les sources web",
    searchSuggestionsLabel: "Suggestions Google",
    dragWindowTitle: "Déplacer la fenêtre",
  },
  en: {
    you: "You",
    ready: "Ready",
    connecting: "Connecting…",
    loading3d: "Loading 3D avatar…",
    webglLost: "WebGL graphics context interrupted. Restoring…",
    webglUnavailable:
      "WebGL is unavailable in this browser. Showing fallback portrait.",
    webglInitError:
      "Unable to initialize the 3D WebGL engine. Showing fallback portrait.",
    glbLoadError:
      "Unable to load this 3D model (.glb). Check the file or switch back to the default model.",
    glbNoBlendshapes:
      "This .glb model is missing required ARKit / Oculus facial blendshapes.",
    glbNoArmature:
      "This .glb model does not have a compatible Mixamo humanoid armature.",
    resetDefaultModel: "Restore default model",
    watchingScreen: "is watching your screen",
    stop: "Stop",
    closeAlert: "Dismiss alert",
    speak: "Talk",
    muteMic: "Mute microphone",
    unmuteMic: "Unmute microphone",
    endCall: "End voice call",
    startCallTitle: "Start Gemini Live voice conversation",
    toggleTextTitle: "Toggle text input",
    stopScreenTitle: "Stop screen sharing",
    startScreenTitle: "Share screen",
    hideSubtitlesTitle: "Hide subtitles",
    showSubtitlesTitle: "Show subtitles",
    settingsTitle: "Customization & memory",
    sendTextPlaceholderCall: "Send a message during the call…",
    sendTextPlaceholderIdle: "Write a text message…",
    enableTtsTitle: "Enable spoken replies",
    disableTtsTitle: "Mute spoken replies",
    sendMessageLabel: "Send message",
    switchLangTitle: "Switch language (French / English)",
    webSearchOnTitle: "Web Search: Enabled (click to disable)",
    webSearchOffTitle: "Web Search: Disabled (click to enable)",
    webSearchBadge: "Web Search: On",
    proactiveOnTitle: "Autonomous mode: Enabled (click to disable)",
    proactiveOffTitle: "Autonomous mode: Disabled (click to enable)",
    proactiveBadge: "Autonomous: On",
    webSourcesLabel: "Sources",
    clearSourcesTitle: "Clear web sources",
    searchSuggestionsLabel: "Google suggestions",
    dragWindowTitle: "Move window",
  },
};

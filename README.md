🌐 **Français** | **English** *(below)*

---

## 🇫🇷 Ava v1.3.4 — Anti-écho vocal Windows, horloge multi-fuseaux en direct & rendu studio PBR

<p align="center"><img width="390" height="586" alt="Ava v1.3.4" src="https://github.com/user-attachments/assets/dcf7c503-4071-41dd-b658-dbe00ca128b0" /></p>


Cette mise à jour corrige définitivement les boucles de répétition vocale sous Windows, garantit des réponses horaires exactes en temps réel et franchit un cap visuel avec un éclairage studio trois points et des matériaux PBR affinés pour l'avatar 3D.

### 🛠️ Corrections audio & précision horaire
- **Élimination des répétitions vocales (Windows) :** Les répétitions provenaient d'une boucle d'écho micro/haut-parleur renvoyant la voix du modèle dans la session Live, aggravée par des mises à jour répétées de contexte et la proactivité native du modèle.
  - Ajout d'un **blocage micro pendant la prise de parole** d'Ava (avec marge anti-écho).
  - Suppression des renvois de contexte redondants dans la session Live.
  - Nettoyage automatique des phrases dupliquées.
- **Horloge en direct & fuseaux horaires :** Injection automatique de l'heure courante (**UTC**, fuseau de l'appareil et fuseau du pays ou de la ville mémorisé) ainsi qu'un **outil de vérification horaire en temps réel** à chaque échange vocal et écrit.

### ✨ Rendu 3D & éclairage studio
- **Environnement studio dédié :** Ajout d'une boîte à lumière chaude (*softbox*), d'un contre-jour bleuté pour détacher les cheveux et d'un **double éclat dans les yeux** (*catchlights*).
- **Éclairage trois points calibré :** Contraste affiné avec ombres douces sur le visage pour plus de relief naturel.
- **Matériaux PBR différenciés par surface :** Réglages dédiés pour obtenir une peau veloutée, une cornée humide, des dents naturelles, des cheveux détaillés et des vêtements mats.

© 2026 — Code publié à des fins de démonstration et d'apprentissage uniquement. Tous droits réservés.
Les bibliothèques tierces, modèles 3D et API utilisés restent la propriété de leurs auteurs respectifs et sont soumis à leurs propres licences.

---

## 🇬🇧 Ava v1.3.4 — Windows Echo Cancellation, Live Multi-Timezone Clock & Refined PBR Studio Lighting

This release eliminates vocal repetition loops on Windows, delivers accurate real-time clock awareness across time zones, and elevates the 3D avatar's visual fidelity with calibrated three-point studio lighting and surface-specific PBR materials.

### 🛠️ Audio & Time Accuracy Fixes
- **Eliminated Vocal Repetition Loops (Windows):** Repetitions were caused by a mic/speaker echo loop feeding the model's voice back into the Live session, compounded by repeated context updates and native model proactivity.
  - Added **microphone gating during Ava's speech** (with an anti-echo safety margin).
  - Removed redundant context re-injections in the Live session.
  - Added automatic deduplication/cleanup for repeated sentences.
- **Live Clock & Time Zone Awareness:** Automatically injects the current time (**UTC**, device timezone, and the timezone of the remembered country/city) along with a **real-time clock verification tool** on every voice and text turn.

### ✨ 3D Rendering & Studio Lighting
- **Dedicated Studio Environment:** Added a warm softbox, cool blue rim light for hair separation, and **dual eye catchlights**.
- **Calibrated Three-Point Lighting:** Refined contrast with soft facial shadows for more natural depth.
- **Surface-Specific PBR Materials:** Tuned material response separately for velvety skin, wet cornea, teeth, hair, and matte clothing.

© 2026 — Code published for demonstration and educational purposes only. All rights reserved.
Third-party libraries, 3D models, and APIs remain the property of their respective owners and are governed by their own licenses.

---

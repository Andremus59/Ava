## 🇫🇷 Nouvelle mise à jour Ava v1.3.2 : Optimisation majeure — Allègement du bundle, démarrage rapide & réduction de la charge GPU
- **Chargement à la demande :** `SettingsDrawer` (~73 Ko) et le SDK `@google/genai` (~442 Ko) sont désormais chargés dynamiquement uniquement lorsqu'ils sont utilisés.
- **Suppression des décodeurs Draco inutilisés :** Économie de ~1,31 Mo d'actifs statiques dans `dist/assets/`.
- **Découpage du bundle & déduplication Three.js :** Réduction du script principal de 2,16 Mo à ~203 Ko et retrait du paquet inutilisé `motion`.
- **Optimisation GPU :** Plafonnement du rendu 3D à `1.5x` sur écrans haute densité (HiDPI / 4K).

© 2026 — Code publié à des fins de démonstration et d'apprentissage uniquement. Tous droits réservés.
Les bibliothèques tierces, modèles 3D et API utilisés restent la propriété de leurs auteurs respectifs et sont soumis à leurs propres licences.

---

## 🇬🇧 New update Ava v1.3.2 : Major Optimization — Lighter Bundle, Faster Startup & Lower GPU Load
- **On-Demand Loading:** `SettingsDrawer` (~73 KB) and the `@google/genai` SDK (~442 KB) are now dynamically imported only when needed.
- **Unused Draco Decoders Removed:** Saved ~1.31 MB of redundant static assets in `dist/assets/`.
- **Bundle Splitting & Three.js Deduplication:** Reduced the main entry bundle from 2.16 MB down to ~203 KB and removed the unused `motion` dependency.
- **GPU Optimization:** Capped 3D `pixelRatio` at `1.5x` to cut GPU workload on HiDPI / 4K displays.

© 2026 — Code published for demonstration and educational purposes only. All rights reserved.
Third-party libraries, 3D models, and APIs remain the property of their respective owners and are governed by their own licenses.

---


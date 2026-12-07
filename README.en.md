### What is Ava?
**Ava** (with a customizable companion name, *Clara* by default) is an **embodied 3D desktop AI companion**. Designed to run smoothly both in modern web browsers and as a **transparent desktop overlay window** (Windows Electron), it combines a real-time expressive 3D avatar with Gemini's multimodal voice, vision, and search capabilities.

---

### Core Features

#### 1. Real-Time Voice & Text Conversation
- **Live Voice Mode ("Talk"):** low-latency bidirectional voice conversation powered by Gemini Live, with microphone mute/unmute controls and natural barge-in interruption.
- **Hybrid Text Input:** send text messages anytime (even mid-call), choosing between expressive spoken audio replies or silent streaming text responses.
- **Bilingual French / English & 8 Neural Voices:** instant `FR / EN` switcher in the dock and 8 selectable voices (4 French: *Camille, Léa, Élodie, Chloé*; 4 English: *Charlotte UK, Sienna AU, Cleo US, Hannah CA*) with instant voice preview.

#### 2. Expressive & Customizable 3D Avatar
- **Real-Time Lip-Sync & Idle Life:** WebGL / Three.js (`TalkingHead`) rendering with French and English lip-sync, natural eye blinking, subtle head motion, and gaze animations.
- **Dynamic Facial Expressions:** 6 moods (*Neutral, Listening, Thinking, Smile, Surprised, Teasing*) automatically triggered by conversational context or testable manually.
- **Model Catalog & Local `.glb` Support:** includes the default avatar, an *Avaturn* realistic preset, custom `.glb` URL loading, and **local `.glb` / `.gltf` file import** persisted offline via IndexedDB.
- **Automatic Blendshape Mapping:** inspects ARKit / Oculus facial shape keys automatically with optional fine-grained manual sliders, plus a 2D fallback portrait when WebGL is unavailable.

#### 3. Screen Awareness (Multimodal Vision)
- **On-Demand Screen Sharing:** lets your companion periodically see your active screen to assist with code, documents, or on-screen tasks, accompanied by a clear live watching indicator.

#### 4. Live Web Search & Clickable Sources
- **One-Click Online Mode:** enables real-time lookup of current events, live weather, and verifiable facts across both voice calls and text chat.
- **Expandable Sources Bar:** displays consulted web links under the subtitles in a `Sources (N)` popover with one-click dismissal.
- **Resilient Search Fallback:** if native Google Search grounding hits quota limits or runs in standalone Electron (`file://`) mode, the app automatically falls back to live public web sources (Open-Meteo, Wikipedia, Wikinews, DuckDuckGo, and server-side Google News RSS).

#### 5. Custom Personality & Persistent Memory
- **Tailored Persona:** editable companion name, personality sliders (*Humor, Warmth, Directness*), and custom behavioral instructions.
- **Persistent Local Memory:** saves durable user facts and session summaries locally, supporting both **one-click AI memory extraction** from recent transcripts and manual editing/resetting.

#### 6. Compact Overlay & Desktop Ergonomics (Windows / Web)
- **Selectable Backdrops:** *Transparent* (for desktop overlay), *Pitch Black*, *Obsidian*, or *Chroma Key Green* for streaming/recording.
- **Framing Controls:** switch between *Head* and *Upper Body*, fine-tune zoom and vertical offset, choose compact/medium/large viewport sizes, and pin or auto-hide controls.
- **Desktop Integration:** toggleable live subtitles, smart hover click-through handling for transparent Electron overlays, and window dragging directly from the status caption below the avatar.
---
© 2026 — All rights reserved. Code published for demonstration purposes only.

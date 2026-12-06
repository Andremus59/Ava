import * as THREE from "three";
import type { TalkingHead, TalkingHeadMorphTarget } from "@met4citizen/talkinghead";

export type ShapeKeyCategory =
  | "mouth"
  | "eyes"
  | "brows"
  | "cheeks"
  | "visemes"
  | "other";

export interface DetectedShapeKey {
  name: string;
  meshes: string[];
  category: ShapeKeyCategory;
  mappedTargets: string[];
  isNativeMatch: boolean;
}

export interface ShapeKeyInspectionResult {
  meshCount: number;
  meshNames: string[];
  shapeKeys: DetectedShapeKey[];
  canonicalBindings: Record<string, string[]>;
  nativeMatchCount: number;
  smartMappedCount: number;
}

type SideConstraint = "left" | "right" | "neutral";

interface MappingRule {
  canonical: string;
  category: ShapeKeyCategory;
  side?: SideConstraint;
  exactAliases: string[];
  keywordGroups: string[][];
  excludeTokens?: string[];
  allowBilateralFallback?: boolean;
}

const CANONICAL_RULES: MappingRule[] = [
  // --- MOUTH & JAW (SPEECH + EXPRESSIONS) ---
  {
    canonical: "jawOpen",
    category: "mouth",
    exactAliases: ["jawopen", "jaw_open", "jawdrop", "mouthopenjaw"],
    keywordGroups: [
      ["jaw", "open"],
      ["jaw", "drop"],
      ["mouth", "jaw"],
    ],
  },
  {
    canonical: "mouthOpen",
    category: "mouth",
    exactAliases: ["mouthopen", "mouth_open", "openmouth", "vrc.v_aa", "fcl_mth_a"],
    keywordGroups: [
      ["mouth", "open"],
      ["mth", "a"],
      ["open"],
    ],
    excludeTokens: ["eye", "jaw", "brow"],
  },
  {
    canonical: "mouthSmile",
    category: "mouth",
    side: "neutral",
    exactAliases: ["mouthsmile", "smile", "happy", "fcl_mth_joy", "fcl_mth_fun"],
    keywordGroups: [["smile"], ["happy"], ["joy"], ["grin"]],
    excludeTokens: ["left", "right", "eye", "cheek"],
  },
  {
    canonical: "mouthSmileLeft",
    category: "mouth",
    side: "left",
    exactAliases: ["mouthsmileleft", "smile_l", "smileleft", "mouthsmile_l"],
    keywordGroups: [["smile"], ["happy"], ["joy"], ["grin"]],
    excludeTokens: ["eye", "cheek"],
    allowBilateralFallback: true,
  },
  {
    canonical: "mouthSmileRight",
    category: "mouth",
    side: "right",
    exactAliases: ["mouthsmileright", "smile_r", "smileright", "mouthsmile_r"],
    keywordGroups: [["smile"], ["happy"], ["joy"], ["grin"]],
    excludeTokens: ["eye", "cheek"],
    allowBilateralFallback: true,
  },
  {
    canonical: "mouthFunnel",
    category: "mouth",
    exactAliases: ["mouthfunnel", "funnel", "fcl_mth_o", "vrc.v_oh"],
    keywordGroups: [["funnel"], ["mouth", "o"], ["mth", "o"], ["round"]],
  },
  {
    canonical: "mouthPucker",
    category: "mouth",
    exactAliases: ["mouthpucker", "pucker", "kiss", "fcl_mth_u", "vrc.v_ou"],
    keywordGroups: [["pucker"], ["kiss"], ["mouth", "u"], ["mth", "u"]],
  },
  {
    canonical: "mouthFrownLeft",
    category: "mouth",
    side: "left",
    exactAliases: ["mouthfrownleft", "frown_l", "sad_l", "fcl_mth_sorrow"],
    keywordGroups: [["frown"], ["sorrow"], ["sad"]],
    excludeTokens: ["brow", "eye"],
    allowBilateralFallback: true,
  },
  {
    canonical: "mouthFrownRight",
    category: "mouth",
    side: "right",
    exactAliases: ["mouthfrownright", "frown_r", "sad_r", "fcl_mth_sorrow"],
    keywordGroups: [["frown"], ["sorrow"], ["sad"]],
    excludeTokens: ["brow", "eye"],
    allowBilateralFallback: true,
  },
  {
    canonical: "mouthStretchLeft",
    category: "mouth",
    side: "left",
    exactAliases: ["mouthstretchleft", "stretch_l", "mouthwide_l"],
    keywordGroups: [["mouth", "stretch"], ["mouth", "wide"]],
    allowBilateralFallback: true,
  },
  {
    canonical: "mouthStretchRight",
    category: "mouth",
    side: "right",
    exactAliases: ["mouthstretchright", "stretch_r", "mouthwide_r"],
    keywordGroups: [["mouth", "stretch"], ["mouth", "wide"]],
    allowBilateralFallback: true,
  },
  {
    canonical: "mouthPressLeft",
    category: "mouth",
    side: "left",
    exactAliases: ["mouthpressleft", "press_l"],
    keywordGroups: [["mouth", "press"], ["lip", "press"]],
    allowBilateralFallback: true,
  },
  {
    canonical: "mouthPressRight",
    category: "mouth",
    side: "right",
    exactAliases: ["mouthpressright", "press_r"],
    keywordGroups: [["mouth", "press"], ["lip", "press"]],
    allowBilateralFallback: true,
  },
  {
    canonical: "mouthUpperUpLeft",
    category: "mouth",
    side: "left",
    exactAliases: ["mouthupperupleft", "upperup_l"],
    keywordGroups: [["upper", "up"], ["sneer"]],
    allowBilateralFallback: true,
  },
  {
    canonical: "mouthUpperUpRight",
    category: "mouth",
    side: "right",
    exactAliases: ["mouthupperupright", "upperup_r"],
    keywordGroups: [["upper", "up"], ["sneer"]],
    allowBilateralFallback: true,
  },

  // --- VISEMES ---
  {
    canonical: "viseme_aa",
    category: "visemes",
    exactAliases: ["viseme_aa", "vrc.v_aa", "fcl_mth_a", "aa", "ah"],
    keywordGroups: [["viseme", "aa"], ["v_aa"], ["mth", "a"]],
  },
  {
    canonical: "viseme_E",
    category: "visemes",
    exactAliases: ["viseme_e", "vrc.v_e", "fcl_mth_e", "ee", "eh"],
    keywordGroups: [["viseme", "e"], ["v_e"], ["mth", "e"]],
  },
  {
    canonical: "viseme_I",
    category: "visemes",
    exactAliases: ["viseme_i", "vrc.v_ih", "fcl_mth_i", "ih"],
    keywordGroups: [["viseme", "i"], ["v_ih"], ["mth", "i"]],
  },
  {
    canonical: "viseme_O",
    category: "visemes",
    exactAliases: ["viseme_o", "vrc.v_oh", "fcl_mth_o", "oh"],
    keywordGroups: [["viseme", "o"], ["v_oh"], ["mth", "o"]],
  },
  {
    canonical: "viseme_U",
    category: "visemes",
    exactAliases: ["viseme_u", "vrc.v_ou", "fcl_mth_u", "ou", "oo"],
    keywordGroups: [["viseme", "u"], ["v_ou"], ["mth", "u"]],
  },

  // --- EYES & AUTO-BLINK ---
  {
    canonical: "eyeBlinkLeft",
    category: "eyes",
    side: "left",
    exactAliases: ["eyeblinkleft", "blink_l", "blinkleft", "eyeclose_l", "fcl_eye_close_l"],
    keywordGroups: [["blink"], ["eye", "close"], ["wink"]],
    allowBilateralFallback: true,
  },
  {
    canonical: "eyeBlinkRight",
    category: "eyes",
    side: "right",
    exactAliases: ["eyeblinkright", "blink_r", "blinkright", "eyeclose_r", "fcl_eye_close_r"],
    keywordGroups: [["blink"], ["eye", "close"], ["wink"]],
    allowBilateralFallback: true,
  },
  {
    canonical: "eyesClosed",
    category: "eyes",
    side: "neutral",
    exactAliases: ["eyesclosed", "eyeclose", "fcl_eye_close", "blink"],
    keywordGroups: [["eyes", "close"], ["eye", "close"], ["blink"]],
    excludeTokens: ["left", "right"],
  },
  {
    canonical: "eyeWideLeft",
    category: "eyes",
    side: "left",
    exactAliases: ["eyewideleft", "eyewide_l", "fcl_eye_surprised"],
    keywordGroups: [["eye", "wide"], ["eye", "surpris"]],
    allowBilateralFallback: true,
  },
  {
    canonical: "eyeWideRight",
    category: "eyes",
    side: "right",
    exactAliases: ["eyewideright", "eyewide_r", "fcl_eye_surprised"],
    keywordGroups: [["eye", "wide"], ["eye", "surpris"]],
    allowBilateralFallback: true,
  },
  {
    canonical: "eyeSquintLeft",
    category: "eyes",
    side: "left",
    exactAliases: ["eyesquintleft", "squint_l", "fcl_eye_joy_l"],
    keywordGroups: [["eye", "squint"], ["eye", "joy"]],
    allowBilateralFallback: true,
  },
  {
    canonical: "eyeSquintRight",
    category: "eyes",
    side: "right",
    exactAliases: ["eyesquintright", "squint_r", "fcl_eye_joy_r"],
    keywordGroups: [["eye", "squint"], ["eye", "joy"]],
    allowBilateralFallback: true,
  },

  // --- BROWS & CHEEKS ---
  {
    canonical: "browInnerUp",
    category: "brows",
    exactAliases: ["browinnerup", "browup", "fcl_brw_surprised", "surprise"],
    keywordGroups: [
      ["brow", "inner", "up"],
      ["brow", "up"],
      ["brow", "raise"],
      ["surpris"],
    ],
    excludeTokens: ["eye", "mouth"],
  },
  {
    canonical: "browDownLeft",
    category: "brows",
    side: "left",
    exactAliases: ["browdownleft", "browdown_l", "fcl_brw_angry", "fcl_brw_fun"],
    keywordGroups: [["brow", "down"], ["brow", "angry"], ["brow", "frown"]],
    allowBilateralFallback: true,
  },
  {
    canonical: "browDownRight",
    category: "brows",
    side: "right",
    exactAliases: ["browdownright", "browdown_r", "fcl_brw_angry", "fcl_brw_fun"],
    keywordGroups: [["brow", "down"], ["brow", "angry"], ["brow", "frown"]],
    allowBilateralFallback: true,
  },
  {
    canonical: "browOuterUpLeft",
    category: "brows",
    side: "left",
    exactAliases: ["browouterupleft", "browouterup_l"],
    keywordGroups: [["brow", "outer", "up"], ["brow", "up"]],
    allowBilateralFallback: true,
  },
  {
    canonical: "browOuterUpRight",
    category: "brows",
    side: "right",
    exactAliases: ["browouterupright", "browouterup_r"],
    keywordGroups: [["brow", "outer", "up"], ["brow", "up"]],
    allowBilateralFallback: true,
  },
  {
    canonical: "cheekSquintLeft",
    category: "cheeks",
    side: "left",
    exactAliases: ["cheeksquintleft", "cheeksquint_l"],
    keywordGroups: [["cheek", "squint"], ["cheek", "raise"]],
    allowBilateralFallback: true,
  },
  {
    canonical: "cheekSquintRight",
    category: "cheeks",
    side: "right",
    exactAliases: ["cheeksquintright", "cheeksquint_r"],
    keywordGroups: [["cheek", "squint"], ["cheek", "raise"]],
    allowBilateralFallback: true,
  },
];

function normalizeKey(raw: string): string {
  return raw
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .trim();
}

function stripSeparators(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function detectSide(raw: string): SideConstraint {
  const norm = normalizeKey(raw);
  if (/(^|[_\s.-])(left|gauche|l)($|[_\s.-])/.test(norm) || norm.endsWith("left")) {
    return "left";
  }
  if (/(^|[_\s.-])(right|droite|r)($|[_\s.-])/.test(norm) || norm.endsWith("right")) {
    return "right";
  }
  return "neutral";
}

function classifyShapeKey(raw: string): ShapeKeyCategory {
  const norm = normalizeKey(raw);
  const compact = stripSeparators(raw);

  if (
    norm.includes("viseme") ||
    norm.startsWith("vrc.v_") ||
    /^(aa|ee|ih|oh|ou|pp|ss|th|dd|ff|kk|nn|rr|ch|sil)$/.test(compact)
  ) {
    return "visemes";
  }
  if (norm.includes("brow") || norm.includes("brw")) {
    return "brows";
  }
  if (
    norm.includes("eye") ||
    norm.includes("blink") ||
    norm.includes("wink") ||
    norm.includes("squint")
  ) {
    if (norm.includes("cheek")) return "cheeks";
    return "eyes";
  }
  if (norm.includes("cheek") || norm.includes("nose") || norm.includes("sneer")) {
    return "cheeks";
  }
  if (
    norm.includes("jaw") ||
    norm.includes("mouth") ||
    norm.includes("mth") ||
    norm.includes("lip") ||
    norm.includes("tongue") ||
    norm.includes("smile") ||
    norm.includes("frown") ||
    norm.includes("pucker") ||
    norm.includes("funnel") ||
    norm.includes("open")
  ) {
    return "mouth";
  }
  return "other";
}

function matchesRule(rawKey: string, rule: MappingRule): number {
  const compactRaw = stripSeparators(rawKey);
  const normRaw = normalizeKey(rawKey);
  const keySide = detectSide(rawKey);

  // Exact match (case-sensitive or exact canonical) gets highest priority
  if (rawKey === rule.canonical) return 100;
  if (compactRaw === stripSeparators(rule.canonical)) return 95;

  for (const alias of rule.exactAliases) {
    if (normRaw === alias || compactRaw === stripSeparators(alias)) {
      return 90;
    }
  }

  // Enforce left/right side compatibility when rule specifies a side
  if (rule.side === "left" && keySide === "right") return 0;
  if (rule.side === "right" && keySide === "left") return 0;
  if (rule.side === "left" && keySide === "neutral" && !rule.allowBilateralFallback) {
    return 0;
  }
  if (rule.side === "right" && keySide === "neutral" && !rule.allowBilateralFallback) {
    return 0;
  }

  if (rule.excludeTokens?.some((t) => normRaw.includes(t))) {
    return 0;
  }

  for (const group of rule.keywordGroups) {
    if (group.every((kw) => normRaw.includes(kw) || compactRaw.includes(kw))) {
      let score = 60 + group.length * 8;
      if (rule.side && rule.side !== "neutral" && keySide === rule.side) {
        score += 15;
      }
      return score;
    }
  }

  return 0;
}

/**
 * Traverses a loaded GLTF scene, inspects every mesh with morphTargetDictionary,
 * and computes smart compatibility mappings from raw shape keys to canonical
 * TalkingHead / ARKit / Oculus controls.
 */
export function inspectAndMapGltfShapeKeys(
  root: THREE.Object3D
): ShapeKeyInspectionResult {
  const rawMap = new Map<string, Set<string>>();
  const meshNames: string[] = [];

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (
      mesh.morphTargetDictionary &&
      mesh.morphTargetInfluences &&
      mesh.morphTargetInfluences.length > 0
    ) {
      const mName = mesh.name || `Mesh_${meshNames.length + 1}`;
      meshNames.push(mName);
      for (const key of Object.keys(mesh.morphTargetDictionary)) {
        let set = rawMap.get(key);
        if (!set) {
          set = new Set();
          rawMap.set(key, set);
        }
        set.add(mName);
      }
    }
  });

  const rawKeys = Array.from(rawMap.keys());
  const canonicalBindings: Record<string, string[]> = {};
  const reverseMappings = new Map<string, Set<string>>();
  const nativeExactSet = new Set<string>();

  for (const rule of CANONICAL_RULES) {
    let bestScore = 0;
    const matched: string[] = [];

    for (const raw of rawKeys) {
      const score = matchesRule(raw, rule);
      if (score <= 0) continue;
      if (score > bestScore) {
        bestScore = score;
        matched.length = 0;
        matched.push(raw);
      } else if (score === bestScore) {
        matched.push(raw);
      }
    }

    if (matched.length > 0) {
      canonicalBindings[rule.canonical] = matched;
      for (const raw of matched) {
        if (raw === rule.canonical) {
          nativeExactSet.add(raw);
        }
        let targets = reverseMappings.get(raw);
        if (!targets) {
          targets = new Set();
          reverseMappings.set(raw, targets);
        }
        targets.add(rule.canonical);
      }
    }
  }

  const shapeKeys: DetectedShapeKey[] = rawKeys
    .map((name) => ({
      name,
      meshes: Array.from(rawMap.get(name) ?? []),
      category: classifyShapeKey(name),
      mappedTargets: Array.from(reverseMappings.get(name) ?? []),
      isNativeMatch: nativeExactSet.has(name),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const smartMappedCount = shapeKeys.filter(
    (k) => k.mappedTargets.length > 0
  ).length;

  return {
    meshCount: meshNames.length,
    meshNames,
    shapeKeys,
    canonicalBindings,
    nativeMatchCount: nativeExactSet.size,
    smartMappedCount,
  };
}

const REQUIRED_TALKINGHEAD_BONES = [
  "Hips",
  "Spine",
  "Spine1",
  "Spine2",
  "Neck",
  "Head",
  "LeftEye",
  "RightEye",
  "LeftShoulder",
  "LeftArm",
  "LeftForeArm",
  "LeftHand",
  "RightShoulder",
  "RightArm",
  "RightForeArm",
  "RightHand",
  "LeftUpLeg",
  "LeftLeg",
  "LeftFoot",
  "LeftToeBase",
  "RightUpLeg",
  "RightLeg",
  "RightFoot",
  "RightToeBase",
];

/**
 * Ensures half-body / bust-only or custom GLB avatars do not throw bone-lookup
 * errors inside TalkingHead.showAvatar while leaving existing skinned bones untouched.
 */
export function ensureTalkingHeadBoneCompatibility(root: THREE.Object3D): void {
  const armature = root.getObjectByName("Armature") || root;
  const box = new THREE.Box3().setFromObject(root);
  const hasBounds = !box.isEmpty();
  const estimatedEyeY = hasBounds
    ? Math.max(0.2, box.max.y - (box.max.y - box.min.y) * 0.1)
    : 1.55;

  for (const boneName of REQUIRED_TALKINGHEAD_BONES) {
    if (!root.getObjectByName(boneName)) {
      const dummy = new THREE.Object3D();
      dummy.name = boneName;
      if (boneName === "LeftEye" || boneName === "RightEye") {
        dummy.position.set(boneName === "LeftEye" ? 0.03 : -0.03, estimatedEyeY, 0.08);
      } else if (boneName === "Head") {
        dummy.position.set(0, estimatedEyeY - 0.05, 0);
      }
      armature.add(dummy);
    }
  }
}

const SAFETY_TALKINGHEAD_KEYS = [
  "eyesLookDown",
  "eyesLookUp",
  "browDownLeft",
  "browDownRight",
  "eyesClosed",
  "eyeBlinkLeft",
  "eyeBlinkRight",
  "eyeLookInLeft",
  "eyeLookOutLeft",
  "eyeLookInRight",
  "eyeLookOutRight",
  "bodyRotateX",
  "bodyRotateY",
  "bodyRotateZ",
  "headRotateX",
  "headRotateY",
  "headRotateZ",
  "mouthDimpleLeft",
  "mouthDimpleRight",
  "mouthLeft",
  "mouthPressLeft",
  "mouthPressRight",
  "mouthStretchLeft",
  "mouthStretchRight",
  "mouthShrugLower",
  "mouthShrugUpper",
  "noseSneerLeft",
  "noseSneerRight",
  "mouthRollLower",
  "mouthRollUpper",
  "browOuterUpLeft",
  "browOuterUpRight",
  "cheekPuff",
  "cheekSquintLeft",
  "cheekSquintRight",
];

function createMorphTargetRecord(
  ms: number[][],
  is: number[]
): TalkingHeadMorphTarget {
  return {
    fixed: null,
    realtime: null,
    system: null,
    systemd: null,
    newvalue: null,
    ref: null,
    min: 0,
    max: 1,
    base: null,
    v: 0,
    needsUpdate: true,
    baseline: 0,
    value: 0,
    applied: 0,
    ms,
    is,
  } as unknown as TalkingHeadMorphTarget;
}

/**
 * Registers smart compatibility aliases inside head.mtAvatar after showAvatar()
 * completes, so non-ARKit custom GLB models respond seamlessly to TalkingHead
 * moods, automatic blinking, and WebAudio lip-sync.
 */
export function applyCompatibilityAliasesToTalkingHead(
  head: TalkingHead,
  inspection: ShapeKeyInspectionResult
): void {
  const rawTargets = new Map<
    string,
    Array<{ influences: number[]; index: number }>
  >();

  head.armature?.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
      for (const [key, idx] of Object.entries(mesh.morphTargetDictionary)) {
        let arr = rawTargets.get(key);
        if (!arr) {
          arr = [];
          rawTargets.set(key, arr);
        }
        arr.push({ influences: mesh.morphTargetInfluences, index: idx });
      }
    }
  });

  for (const [canonical, rawNames] of Object.entries(
    inspection.canonicalBindings
  )) {
    const existing = head.mtAvatar[canonical] as
      | (TalkingHeadMorphTarget & { ms?: number[][]; is?: number[] })
      | undefined;

    if (existing && Array.isArray(existing.ms) && existing.ms.length > 0) {
      continue;
    }

    const ms: number[][] = [];
    const is: number[] = [];

    for (const rawName of rawNames) {
      const refs = rawTargets.get(rawName);
      if (!refs) continue;
      for (const ref of refs) {
        ms.push(ref.influences);
        is.push(ref.index);
      }
    }

    if (ms.length > 0) {
      head.mtAvatar[canonical] = createMorphTargetRecord(ms, is);
    }
  }

  // Ensure TalkingHead's internal blink / gaze / randomized expression formulas never reference undefined keys
  const randomizedKeys = (head as unknown as { mtRandomized?: string[] }).mtRandomized ?? [];
  const allSafetyKeys = new Set([...SAFETY_TALKINGHEAD_KEYS, ...randomizedKeys]);
  for (const key of allSafetyKeys) {
    if (!head.mtAvatar[key]) {
      head.mtAvatar[key] = createMorphTargetRecord([], []);
    }
  }
}

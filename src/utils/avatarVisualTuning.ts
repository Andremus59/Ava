import * as THREE from "three";
import type { TalkingHead } from "@met4citizen/talkinghead";

export interface StudioEnvironmentHandle {
  envMap: THREE.Texture;
  dispose: () => void;
}

export interface PortraitLightingRigState {
  fillLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  keyTarget: THREE.Object3D;
  fillTarget: THREE.Object3D;
}

interface OriginalPbrSnapshot {
  roughness: number;
  metalness: number;
  envMapIntensity: number;
  aoMapIntensity: number;
  normalScaleX: number;
  normalScaleY: number;
}

type MaterialCategory =
  | "eyelash_or_overlay"
  | "cornea_or_eye"
  | "teeth_or_mouth"
  | "glasses_lens"
  | "metal_or_accent"
  | "hair_or_brow"
  | "clothing"
  | "merged_avatar"
  | "skin";

/**
 * Generates a high-contrast portrait studio PMREM environment map with
 * directional softboxes, a cool shadow bounce card, overhead hair kicker,
 * and dual eye catchlights instead of TalkingHead's flat white RoomEnvironment.
 */
export function createPortraitStudioEnvironment(
  renderer: THREE.WebGLRenderer
): StudioEnvironmentHandle {
  const studioScene = new THREE.Scene();
  studioScene.background = new THREE.Color(0x07090e);

  const disposableGeometries: THREE.BufferGeometry[] = [];
  const disposableMaterials: THREE.Material[] = [];

  const addPanel = (
    width: number,
    height: number,
    pos: [number, number, number],
    lookAt: [number, number, number],
    colorHex: number,
    emissiveHex: number,
    emissiveIntensity: number
  ) => {
    const geom = new THREE.PlaneGeometry(width, height);
    const mat = new THREE.MeshStandardMaterial({
      color: colorHex,
      emissive: emissiveHex,
      emissiveIntensity,
      roughness: 0.9,
      metalness: 0,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(lookAt[0], lookAt[1], lookAt[2]);
    studioScene.add(mesh);
    disposableGeometries.push(geom);
    disposableMaterials.push(mat);
  };

  // Warm key softbox (upper camera-right): warm skin sheen & primary eye catchlight
  addPanel(2.9, 3.6, [3.6, 2.5, 3.4], [0, 0, 0], 0xfff0df, 0xffe4c8, 4.8);

  // Crisp secondary catchlight strip (upper camera-left): dual specular eye sparkle
  addPanel(1.3, 1.8, [-2.8, 2.2, 3.8], [0, 0, 0], 0xe2eeff, 0xd8e8ff, 3.8);

  // Soft cool fill card (mid-left): keeps shadow side luminous with cool depth
  addPanel(4.2, 4.0, [-4.8, 0.2, 1.8], [0, 0, 0], 0x7da2d8, 0x6f96cf, 0.72);

  // Overhead / back rim kicker strip: crisp hair & shoulder silhouette separation
  addPanel(5.2, 1.6, [-1.0, 4.2, -3.6], [0, 0, 0], 0xe4efff, 0xdceaff, 5.4);

  // Subtle warm studio floor bounce: prevents dead-black under-chin shadows
  addPanel(7.5, 7.5, [0, -4.2, 0.5], [0, 0, 0], 0x261913, 0x2e1e16, 0.34);

  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileEquirectangularShader();
  const renderTarget = pmremGenerator.fromScene(studioScene, 0.025);

  // Release temporary studio geometry/materials and generator immediately
  for (const geom of disposableGeometries) geom.dispose();
  for (const mat of disposableMaterials) mat.dispose();
  pmremGenerator.dispose();

  return {
    envMap: renderTarget.texture,
    dispose: () => {
      renderTarget.texture.dispose();
      renderTarget.dispose();
    },
  };
}

interface TalkingHeadInternals {
  scene?: THREE.Scene;
  renderer?: THREE.WebGLRenderer;
  armature?: THREE.Object3D;
  objectHead?: THREE.Object3D;
  avatarHeight?: number;
  lightAmbient?: THREE.AmbientLight;
  lightDirect?: THREE.DirectionalLight;
  lightSpot?: THREE.SpotLight;
}

function estimateAvatarFocusY(head: TalkingHeadInternals): number {
  const headObj =
    head.objectHead ||
    head.armature?.getObjectByName("Head") ||
    head.armature?.getObjectByName("mixamorigHead");
  if (headObj) {
    headObj.updateWorldMatrix(true, false);
    const pos = new THREE.Vector3();
    headObj.getWorldPosition(pos);
    if (Number.isFinite(pos.y) && pos.y > 0.3 && pos.y < 3.0) {
      return pos.y - 0.03;
    }
  }
  if (
    typeof head.avatarHeight === "number" &&
    Number.isFinite(head.avatarHeight) &&
    head.avatarHeight > 0.5
  ) {
    return head.avatarHeight - 0.23;
  }
  return 1.5;
}

/**
 * Configures a high-contrast 3-point + hemisphere portrait lighting rig,
 * ACES Filmic exposure, and optional soft self-shadows aimed at the face.
 */
export function applyPortraitStudioRig(
  talkingHead: TalkingHead,
  rigRef: { current: PortraitLightingRigState | null },
  allowShadows: boolean
): void {
  const head = talkingHead as unknown as TalkingHeadInternals;
  const scene = head.scene;
  const renderer = head.renderer;
  if (!scene || !renderer) return;

  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  renderer.shadowMap.enabled = allowShadows;
  if (allowShadows) {
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  }
  scene.environmentIntensity = 0.88;

  const focusY = estimateAvatarFocusY(head);

  // Reduce flat ambient wash so facial planes & shadows retain sculpted depth
  if (head.lightAmbient) {
    head.lightAmbient.color.setHex(0xfff4ea);
    head.lightAmbient.intensity = 0.22;
    head.lightAmbient.visible = true;
  }

  // Sculpted warm Key Light (35 deg camera-right, 26 deg above face center)
  let keyTarget = rigRef.current?.keyTarget;
  if (head.lightDirect) {
    head.lightDirect.color.setHex(0xffe7d1);
    head.lightDirect.intensity = 2.65;
    head.lightDirect.visible = true;
    head.lightDirect.position.set(1.48, focusY + 0.92, 1.92);

    if (!keyTarget || keyTarget.parent !== scene) {
      keyTarget = new THREE.Object3D();
      scene.add(keyTarget);
    }
    keyTarget.position.set(0, focusY, 0);
    head.lightDirect.target = keyTarget;

    head.lightDirect.castShadow = allowShadows;
    if (allowShadows) {
      head.lightDirect.shadow.mapSize.set(1024, 1024);
      head.lightDirect.shadow.camera.near = 0.45;
      head.lightDirect.shadow.camera.far = 5.8;
      head.lightDirect.shadow.camera.left = -0.82;
      head.lightDirect.shadow.camera.right = 0.82;
      head.lightDirect.shadow.camera.top = 0.82;
      head.lightDirect.shadow.camera.bottom = -0.82;
      head.lightDirect.shadow.bias = -0.00035;
      head.lightDirect.shadow.normalBias = 0.018;
      head.lightDirect.shadow.radius = 3.2;
      head.lightDirect.shadow.camera.updateProjectionMatrix();
    }
  } else if (!keyTarget) {
    keyTarget = new THREE.Object3D();
  }

  // Crisp cool-blue Rim / Hair Contour SpotLight behind opposite shoulder
  if (head.lightSpot) {
    head.lightSpot.color.setHex(0xcbe0ff);
    head.lightSpot.intensity = 13.5;
    head.lightSpot.distance = 0;
    head.lightSpot.decay = 2;
    head.lightSpot.angle = 0.72;
    head.lightSpot.penumbra = 0.78;
    head.lightSpot.position.set(-1.18, focusY + 0.82, -1.55);
    head.lightSpot.visible = true;
    const headBone = head.armature?.getObjectByName("Head");
    if (headBone) {
      head.lightSpot.target = headBone;
    }
  }

  // Soft Hemisphere Light (cool sky overhead, warm skin bounce below)
  let hemiLight = rigRef.current?.hemiLight;
  if (!hemiLight || hemiLight.parent !== scene) {
    hemiLight = new THREE.HemisphereLight(0xdce8ff, 0x3b261d, 0.52);
    scene.add(hemiLight);
  } else {
    hemiLight.color.setHex(0xdce8ff);
    hemiLight.groundColor.setHex(0x3b261d);
    hemiLight.intensity = 0.52;
  }

  // Cool-neutral Fill Light opposite Key Light (~3.4:1 contrast ratio)
  let fillLight = rigRef.current?.fillLight;
  let fillTarget = rigRef.current?.fillTarget;
  if (!fillLight || fillLight.parent !== scene) {
    fillLight = new THREE.DirectionalLight(0xb8d2f7, 0.76);
    fillTarget = new THREE.Object3D();
    scene.add(fillLight);
    scene.add(fillTarget);
  } else if (!fillTarget || fillTarget.parent !== scene) {
    fillTarget = new THREE.Object3D();
    scene.add(fillTarget);
  }
  fillLight.color.setHex(0xb8d2f7);
  fillLight.intensity = 0.76;
  fillLight.position.set(-1.92, focusY + 0.14, 1.68);
  fillTarget.position.set(0, focusY - 0.04, 0);
  fillLight.target = fillTarget;

  rigRef.current = {
    fillLight,
    hemiLight,
    keyTarget,
    fillTarget,
  };
}

function classifyMaterial(
  meshName: string,
  materialName: string,
  mat: THREE.MeshStandardMaterial,
  hasMorphTargets: boolean
): MaterialCategory {
  const tag = `${meshName} ${materialName}`.toLowerCase();

  if (
    /(eyelash|lash|eyeao|eye_ao|eyeocclusion|tearline|lacrimal|eyeshadow)/.test(
      tag
    )
  ) {
    return "eyelash_or_overlay";
  }
  if (/(lens|sunglass|eyeglass|glasses_glass)/.test(tag) && mat.transparent) {
    return "glasses_lens";
  }
  if (/(eye|cornea|iris|sclera|eyeball)/.test(tag)) {
    return "cornea_or_eye";
  }
  if (/(teeth|tooth|tongue|gum|gums|mouth_interior)/.test(tag)) {
    return "teeth_or_mouth";
  }
  if (
    /(metal|jewelry|earring|piercing|necklace|ring|watch|zipper|buckle|button|frame|glasses)/.test(
      tag
    )
  ) {
    return "metal_or_accent";
  }
  if (/(hair|brow|eyebrow|beard|mustache|ponytail|bangs|braid|wig)/.test(tag)) {
    return "hair_or_brow";
  }
  if (
    /(outfit|cloth|shirt|top|bottom|footwear|jacket|coat|hoodie|sweater|pants|jeans|skirt|dress|shoe|boot|collar|sleeve|fabric)/.test(
      tag
    )
  ) {
    return "clothing";
  }
  if (/(wolf3d_avatar)/.test(tag) && mat.roughnessMap) {
    return "merged_avatar";
  }
  if (
    /(head|face|skin|body|neck|ear|hand|arm|nose|lip|avaturn_head|avaturn_body)/.test(
      tag
    ) ||
    hasMorphTargets
  ) {
    return "skin";
  }
  return "clothing";
}

function applyTextureAnisotropy(
  mat: THREE.MeshStandardMaterial,
  anisotropy: number
): void {
  const textures = [
    mat.map,
    mat.normalMap,
    mat.roughnessMap,
    mat.metalnessMap,
    mat.aoMap,
  ];
  for (const tex of textures) {
    if (tex && tex.anisotropy < anisotropy) {
      tex.anisotropy = anisotropy;
      tex.needsUpdate = true;
    }
  }
}

function snapshotOriginalPbr(
  mat: THREE.MeshStandardMaterial
): OriginalPbrSnapshot {
  const existing = mat.userData?.__auraOriginalPbr as
    | OriginalPbrSnapshot
    | undefined;
  if (existing) return existing;

  const snap: OriginalPbrSnapshot = {
    roughness: mat.roughness,
    metalness: mat.metalness,
    envMapIntensity:
      typeof mat.envMapIntensity === "number" ? mat.envMapIntensity : 1,
    aoMapIntensity:
      typeof mat.aoMapIntensity === "number" ? mat.aoMapIntensity : 1,
    normalScaleX: mat.normalScale ? mat.normalScale.x : 1,
    normalScaleY: mat.normalScale ? mat.normalScale.y : 1,
  };
  mat.userData = { ...(mat.userData || {}), __auraOriginalPbr: snap };
  return snap;
}

/**
 * Refines per-mesh PBR roughness, environment reflections, AO/normal relief,
 * texture anisotropy, and shadow flags across RPM, Avaturn, and custom GLBs.
 */
export function calibrateAvatarMaterials(
  armature: THREE.Object3D | null | undefined,
  renderer: THREE.WebGLRenderer | null | undefined,
  allowShadows: boolean
): void {
  if (!armature || !renderer) return;

  const maxAnisotropy = Math.min(
    8,
    renderer.capabilities?.getMaxAnisotropy?.() || 4
  );

  armature.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;

    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material];
    const hasMorphTargets = Boolean(
      mesh.morphTargetInfluences && mesh.morphTargetInfluences.length > 0
    );

    let meshHasOpaqueSurface = false;
    let meshAllowsShadows = true;

    for (const rawMat of materials) {
      if (!(rawMat instanceof THREE.MeshStandardMaterial)) continue;

      const orig = snapshotOriginalPbr(rawMat);
      const category = classifyMaterial(
        mesh.name || "",
        rawMat.name || "",
        rawMat,
        hasMorphTargets
      );
      const isTransparentOverlay =
        Boolean(rawMat.transparent) || rawMat.opacity < 0.95;

      applyTextureAnisotropy(rawMat, maxAnisotropy);

      switch (category) {
        case "eyelash_or_overlay": {
          meshAllowsShadows = false;
          rawMat.envMapIntensity = 0.25;
          rawMat.roughness = Math.max(0.75, orig.roughness);
          break;
        }
        case "glasses_lens": {
          meshAllowsShadows = false;
          rawMat.roughness = 0.05;
          rawMat.envMapIntensity = 2.0;
          break;
        }
        case "cornea_or_eye": {
          if (isTransparentOverlay) {
            meshAllowsShadows = false;
          } else {
            meshHasOpaqueSurface = true;
          }
          rawMat.metalness = 0;
          rawMat.roughness = rawMat.roughnessMap
            ? Math.min(orig.roughness, 0.26)
            : 0.06;
          rawMat.envMapIntensity = 1.92;
          if (rawMat instanceof THREE.MeshPhysicalMaterial) {
            rawMat.clearcoat = 1.0;
            rawMat.clearcoatRoughness = 0.04;
            rawMat.ior = 1.44;
          }
          break;
        }
        case "teeth_or_mouth": {
          meshHasOpaqueSurface = !isTransparentOverlay;
          rawMat.metalness = 0;
          rawMat.roughness = rawMat.roughnessMap
            ? Math.min(orig.roughness, 0.42)
            : 0.24;
          rawMat.envMapIntensity = 1.12;
          break;
        }
        case "metal_or_accent": {
          meshHasOpaqueSurface = !isTransparentOverlay;
          rawMat.roughness = rawMat.roughnessMap
            ? Math.min(orig.roughness, 0.55)
            : Math.min(orig.roughness, 0.24);
          rawMat.envMapIntensity = 1.65;
          break;
        }
        case "hair_or_brow": {
          if (!isTransparentOverlay) {
            meshHasOpaqueSurface = true;
          } else {
            meshAllowsShadows = false;
          }
          rawMat.roughness = rawMat.roughnessMap
            ? Math.max(0.68, Math.min(0.92, orig.roughness * 0.88))
            : 0.42;
          rawMat.envMapIntensity = 1.28;
          rawMat.aoMapIntensity = Math.max(orig.aoMapIntensity, 1.22);
          if (rawMat.normalMap && rawMat.normalScale) {
            rawMat.normalScale.set(
              Math.min(1.4, orig.normalScaleX * 1.18),
              Math.min(1.4, orig.normalScaleY * 1.18)
            );
          }
          break;
        }
        case "clothing": {
          meshHasOpaqueSurface = !isTransparentOverlay;
          rawMat.roughness = rawMat.roughnessMap
            ? Math.max(0.92, orig.roughness)
            : Math.max(0.76, orig.roughness);
          rawMat.envMapIntensity = 0.36;
          rawMat.aoMapIntensity = Math.max(orig.aoMapIntensity, 1.18);
          break;
        }
        case "merged_avatar": {
          meshHasOpaqueSurface = !isTransparentOverlay;
          rawMat.roughness = Math.max(0.88, Math.min(1.0, orig.roughness));
          rawMat.envMapIntensity = 0.62;
          rawMat.aoMapIntensity = Math.max(orig.aoMapIntensity, 1.18);
          if (rawMat.normalMap && rawMat.normalScale) {
            rawMat.normalScale.set(
              Math.min(1.32, orig.normalScaleX * 1.15),
              Math.min(1.32, orig.normalScaleY * 1.15)
            );
          }
          break;
        }
        case "skin": {
          meshHasOpaqueSurface = !isTransparentOverlay;
          rawMat.metalness = 0;
          rawMat.roughness = rawMat.roughnessMap
            ? Math.max(0.78, Math.min(0.96, orig.roughness * 0.9))
            : 0.54;
          rawMat.envMapIntensity = 0.58;
          rawMat.aoMapIntensity = Math.max(orig.aoMapIntensity, 1.18);
          if (rawMat.normalMap && rawMat.normalScale) {
            rawMat.normalScale.set(
              Math.min(1.35, orig.normalScaleX * 1.16),
              Math.min(1.35, orig.normalScaleY * 1.16)
            );
          }
          if (rawMat instanceof THREE.MeshPhysicalMaterial) {
            rawMat.sheen = Math.max(rawMat.sheen || 0, 0.14);
            rawMat.sheenRoughness = 0.65;
            rawMat.sheenColor?.setHex(0xffd6c2);
          }
          break;
        }
      }

      rawMat.needsUpdate = true;
    }

    mesh.castShadow = allowShadows && meshHasOpaqueSurface && meshAllowsShadows;
    mesh.receiveShadow = allowShadows && meshHasOpaqueSurface;
  });
}

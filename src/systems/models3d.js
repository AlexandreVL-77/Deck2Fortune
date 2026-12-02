import * as THREE from 'three';

/**
 * Modèles 3D du jeu (bateau, îles) : GLB optimisés par tools/optimize_glb.py.
 * Pas de squelette : l'animation est une déformation de sommets (shader) pilotée par un masque `_ANIM` baked dans le GLB :
 *   x = souplesse (voiles, feuillage, fumée, drapeau)  y = phase  z = lueur (lave)  w = scintillement (eau, cascade).
 * Géométrie et matériau sont partagés entre toutes les instances d'un même modèle.
 */
export const ANIM_TIME = { value: 0 };
/** Traînée du vent relative au bateau (repère du modèle) : pavillon et voiles se couchent à l'opposé du mouvement. */
export const BOAT_TRAIL = { value: new THREE.Vector3() };
const cache = new Map();
const AMPLITUDE = { boat: .05, palm: .035, oasis: .03, volcano: .07, cove: .03 };

const toonRamp = new THREE.DataTexture(new Uint8Array([105, 155, 205, 255]), 4, 1, THREE.RedFormat);
toonRamp.minFilter = toonRamp.magFilter = THREE.NearestFilter;
toonRamp.generateMipmaps = false;
toonRamp.needsUpdate = true;

function animatedMaterial(map, kind) {
  const mat = new THREE.MeshToonMaterial({ map, gradientMap: toonRamp });
  const amp = AMPLITUDE[kind] ?? .03, boat = kind === 'boat';
  mat.onBeforeCompile = shader => {
    shader.uniforms.uTime = ANIM_TIME; shader.uniforms.uAmp = { value: amp }; shader.uniforms.uTrail = BOAT_TRAIL;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aAnim;\nuniform float uTime;\nuniform float uAmp;\nuniform vec3 uTrail;\nvarying vec2 vGS;\nvarying float vWY;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float ph = aAnim.y * 6.2831;
        float sway = aAnim.x;
        ${boat ? `
        vGS = vec2(0.0);
        float flagW = aAnim.z;
        // Voiles : se gonflent le long de la normale et se couchent dans le sens du vent relatif.
        // Direction indépendante de la normale : les sommets des deux faces d'un tissu bougent ensemble (aucune déchirure).
        vec3 push = vec3(sin(uTime * 1.7 + ph + position.y * 5.0), 0.0, cos(uTime * 1.3 + ph * 1.3 + position.y * 4.0)) * .55 + uTrail * .5;
        transformed += push * sway * uAmp;
        // Pavillon : une onde parcourt le tissu (phase = distance au mât), la pointe suit la traînée du vent.
        float wave = sin(uTime * 7.0 - flagW * 11.0) * flagW;
        transformed += vec3(wave * .45, cos(uTime * 6.0 - flagW * 9.0) * flagW * .3, wave) * .06 + uTrail * flagW * flagW * .75;
        ` : `
        vGS = aAnim.zw;
        vec3 push = vec3(sin(uTime * 1.6 + ph + position.x * 3.0), sin(uTime * 2.3 + ph) * .35, cos(uTime * 1.3 + ph + position.z * 3.0));
        transformed += push * sway * uAmp;`}
        vWY = (modelMatrix * vec4(transformed, 1.0)).y;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec2 vGS;\nvarying float vWY;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb *= 1.0 + vGS.y * (0.16 * sin(uTime * 3.0 + gl_FragCoord.x * .05 + gl_FragCoord.y * .04));
        // Immersion : sous la ligne d'eau, le modèle plonge dans le lagon (teinte turquoise + assombrissement progressif).
        float under = smoothstep(-.16, -.62, vWY);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.12, .62, .66) * dot(diffuseColor.rgb, vec3(.5)) * 1.4, under * .85);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        ${boat ? '' : 'totalEmissiveRadiance += vec3(1.0, .42, .08) * vGS.x * (.55 + .45 * sin(uTime * 2.2 + gl_FragCoord.x * .02)) * .9;'}`);
  };
  return mat;
}

async function parse(url) {
  const buf = await (await fetch(url)).arrayBuffer(), dv = new DataView(buf);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
  const bin = 20 + jsonLen + 8, acc = json.accessors, view = i => json.bufferViews[i];
  const slice = (i, Type) => { const v = view(i); return new Type(buf, bin + (v.byteOffset || 0), v.byteLength / Type.BYTES_PER_ELEMENT); };
  const prim = json.meshes[0].primitives[0];
  const inter = (i, Type, size) => new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(slice(i, Type), 4), size, 0, true);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', inter(acc[prim.attributes.POSITION].bufferView, Int16Array, 3));
  geo.setAttribute('normal', inter(acc[prim.attributes.NORMAL].bufferView, Int8Array, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(slice(acc[prim.attributes.TEXCOORD_0].bufferView, Uint16Array), 2, true));
  if (prim.attributes._ANIM !== undefined) geo.setAttribute('aAnim', new THREE.BufferAttribute(slice(acc[prim.attributes._ANIM].bufferView, Uint8Array), 4, true));
  const idx = acc[prim.indices];
  geo.setIndex(new THREE.BufferAttribute(slice(idx.bufferView, idx.componentType === 5125 ? Uint32Array : Uint16Array), 1));
  const node = json.nodes[0];
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.8); // positions normalisées : [-1, 1]
  const img = json.images[0], v = view(img.bufferView);
  const bmp = await createImageBitmap(new Blob([new Uint8Array(buf, bin + (v.byteOffset || 0), v.byteLength)], { type: img.mimeType }), { imageOrientation: 'none' });
  const map = new THREE.Texture(bmp); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4; map.flipY = false; map.needsUpdate = true;
  const kind = node.extras?.kind;
  return { geo, material: animatedMaterial(map, kind), node, kind };
}

/** Crée une instance du modèle (mesh dont la géométrie/matériau sont partagés). `scale` = unités monde par unité du modèle. */
export async function createModel(name, { scale = 1, yaw = 0, groundY = 0, center = false } = {}) {
  if (!cache.has(name)) cache.set(name, parse(`./assets/models/${name}.glb?v=3`));
  const base = await cache.get(name);
  const mesh = new THREE.Mesh(base.geo, base.material);
  mesh.userData.sharedModel = true;
  const s = base.node.scale[0];
  mesh.scale.setScalar(s);
  // Sommets relatifs au centre de la boîte : on abaisse le modèle pour que son sol (plateau) soit à y = 0.
  mesh.position.set(0, center ? 0 : base.node.translation[1] - (base.node.extras?.ground ?? 0), 0);
  const holder = new THREE.Group(); holder.rotation.y = yaw; holder.scale.setScalar(scale); holder.position.y = groundY;
  const inner = new THREE.Group(); inner.add(mesh); holder.add(inner);
  mesh.castShadow = true;
  return holder;
}

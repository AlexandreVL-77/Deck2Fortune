import * as THREE from 'three';

/**
 * Chargeur minimal du modèle de bateau (GLB optimisé : un seul mesh, positions/normales/UV quantifiées,
 * texture JPEG). Évite d'importer GLTFLoader. Pour un autre modèle, régénérer le GLB avec le même format
 * ou brancher GLTFLoader de three/examples.
 */
export async function loadBoat(url) {
  const buf = await (await fetch(url)).arrayBuffer();
  const dv = new DataView(buf);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
  const binStart = 20 + jsonLen + 8;
  const view = i => json.bufferViews[i];
  const slice = (i, Type) => { const v = view(i); return new Type(buf, binStart + (v.byteOffset || 0), v.byteLength / Type.BYTES_PER_ELEMENT); };
  const prim = json.meshes[0].primitives[0], acc = json.accessors;
  const geo = new THREE.BufferGeometry();
  // Positions/normales stockées avec 1 composante de padding : lecture entrelacée (stride 4, 3 composantes).
  const inter = (i, Type) => new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(slice(i, Type), 4), 3, 0, true);
  geo.setAttribute('position', inter(acc[prim.attributes.POSITION].bufferView, Int16Array));
  geo.setAttribute('normal', inter(acc[prim.attributes.NORMAL].bufferView, Int8Array));
  geo.setAttribute('uv', new THREE.BufferAttribute(slice(acc[prim.attributes.TEXCOORD_0].bufferView, Uint16Array), 2, true));
  const idx = acc[prim.indices];
  geo.setIndex(new THREE.BufferAttribute(slice(idx.bufferView, idx.componentType === 5125 ? Uint32Array : Uint16Array), 1));
  const img = json.images[0], v = view(img.bufferView);
  const bmp = await createImageBitmap(new Blob([new Uint8Array(buf, binStart + (v.byteOffset || 0), v.byteLength)], { type: img.mimeType }), { imageOrientation: 'none' });
  const tex = new THREE.Texture(bmp); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; tex.flipY = false; tex.needsUpdate = true;
  const node = json.nodes[0];
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: tex }));
  mesh.position.fromArray(node.translation); mesh.scale.fromArray(node.scale);
  mesh.castShadow = true;
  return mesh;
}

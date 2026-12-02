# Usage : python3 tools/optimize_glb.py entree.glb sortie.glb --cell 0.02 --kind boat|palm|oasis|volcano|cove [--tex 1024]
# Réduit un GLB Meshy (13-24 Mo) à ~1 Mo : soudure des sommets (sans fissures), quantification (KHR_mesh_quantization),
# texture couleur en JPEG, et calcule un attribut d'animation par sommet (voiles, feuillage, lave, eau, fumée, drapeau)
# lu par src/systems/models3d.js. Pas de squelette : les "rigs" sont des déformations de sommets pilotées par ce masque.
import struct, json, sys, io, argparse, numpy as np
from PIL import Image
ap = argparse.ArgumentParser(); ap.add_argument('src'); ap.add_argument('out'); ap.add_argument('--cell', type=float, default=.02)
ap.add_argument('--kind', default='palm'); ap.add_argument('--tex', type=int, default=1024); a = ap.parse_args()
d = open(a.src, 'rb').read(); l = struct.unpack('<I', d[12:16])[0]; j = json.loads(d[20:20+l]); bin_ = d[28+l:]
bv = j['bufferViews']
def acc(i, dt, n):
    A = j['accessors'][i]; b = bv[A['bufferView']]; o = b.get('byteOffset', 0) + A.get('byteOffset', 0)
    x = np.frombuffer(bin_, dtype=dt, count=A['count']*n, offset=o); return x.reshape(A['count'], n) if n > 1 else x
pr = j['meshes'][0]['primitives'][0]
P = acc(pr['attributes']['POSITION'], '<f4', 3).astype(np.float64); UV = acc(pr['attributes']['TEXCOORD_0'], '<f4', 2).astype(np.float64); N = acc(pr['attributes']['NORMAL'], '<f4', 3).astype(np.float64)
ia = j['accessors'][pr['indices']]; I = acc(pr['indices'], '<u4' if ia['componentType'] == 5125 else '<u2', 1).astype(np.int64)
mat = j['materials'][0]; ti = j['textures'][mat['pbrMetallicRoughness']['baseColorTexture']['index']]['source']; b = bv[j['images'][ti]['bufferView']]
img = Image.open(io.BytesIO(bin_[b['byteOffset']:b['byteOffset']+b['byteLength']])).convert('RGB')
tex = np.asarray(img)
# 1. soudure par position seule (les copies de couture partagent la même position -> aucune fissure)
_, pid, pc = np.unique(np.floor(P/a.cell).astype(np.int64), axis=0, return_inverse=True, return_counts=True); pid = pid.ravel()
Pc = np.zeros((len(pc), 3)); np.add.at(Pc, pid, P); Pc /= pc[:, None]
# 2. un sommet par (position soudée, case UV)
key = np.concatenate([pid[:, None], np.floor(UV/.012).astype(np.int64)], 1)
_, vid, vc = np.unique(key, axis=0, return_inverse=True, return_counts=True); vid = vid.ravel()
def avg(X):
    o = np.zeros((len(vc), X.shape[1])); np.add.at(o, vid, X); return o/vc[:, None]
UV2 = avg(UV); N2 = avg(N); N2 /= np.linalg.norm(N2, axis=1, keepdims=True)+1e-9
first = np.zeros(len(vc), dtype=np.int64); first[vid[::-1]] = np.arange(len(vid))[::-1]
P2 = Pc[pid[first]]
T = vid[I].reshape(-1, 3); ok = (T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 0] != T[:, 2])
# triangles dont les positions soudées sont dégénérées
pp = pid[first][T]; ok &= (pp[:, 0] != pp[:, 1]) & (pp[:, 1] != pp[:, 2]) & (pp[:, 0] != pp[:, 2]); T = T[ok]
used = np.unique(T); remap = -np.ones(len(P2), dtype=np.int64); remap[used] = np.arange(len(used)); T = remap[T]
P2, UV2, N2 = P2[used], UV2[used], N2[used]; print('sommets', len(P2), 'triangles', len(T))
# 3. masque d'animation
H, W = tex.shape[:2]; col = tex[np.clip((UV2[:, 1]*H).astype(int), 0, H-1), np.clip((UV2[:, 0]*W).astype(int), 0, W-1)].astype(float)
r, g, bl = col[:, 0], col[:, 1], col[:, 2]; luma = col @ [.3, .59, .11]
y = P2[:, 1]; y0, y1 = y.min(), y.max(); hh = (y-y0)/(y1-y0+1e-9)
up = N2[:, 1] > .9; hist, edges = np.histogram(y[up], bins=60); ground = float((edges[hist.argmax()]+edges[hist.argmax()+1])/2)
sway = np.zeros(len(P2)); glow = np.zeros(len(P2)); shim = np.zeros(len(P2))
green = (g > r*1.08) & (g > bl*1.25) & (luma > 40); orange = (r > 170) & (g > 50) & (g < 190) & (bl < 100) & (r > g*1.25); blue = (bl > r+35) & (bl > g*.8) & (luma > 90)
rise = np.clip((y-ground-.10)/max(.25, (y1-ground)*.5), 0, 1)
if a.kind == 'boat':
    sail = (luma < 95) & (bl > r*.85) & (hh > .30); flag = sail & (hh > .82)
    sway = np.where(sail & ~flag, 1.0, 0.0)
    # Pavillon : poids 0 (accroché au mât) -> 1 (pointe) selon la distance au mât, stocké dans le canal « lueur ».
    fx = P2[flag, 0]; x0, x1 = fx.min(), fx.max(); tip = (x1-P2[:, 0])/(x1-x0+1e-9)   # le mât est du côté x max
    glow = np.where(flag, np.clip(tip, .02, 1), 0.0)
elif a.kind in ('palm', 'oasis', 'cove'):
    sway = np.where(green, rise, 0.0); shim = np.where(blue, 1.0, 0.0)
    if a.kind == 'cove': sway = np.maximum(sway, np.where((r > 140) & (g < 80) & (bl < 80) & (hh > .8), 1.0, 0.0))
elif a.kind == 'volcano':
    sway = np.where(green, rise, 0.0); glow = np.where(orange, 1.0, 0.0)
    smoke = (luma < 95) & (hh > .78); sway = np.maximum(sway, np.where(smoke, 1.0, 0.0))
print('sway', int((sway > .1).sum()), 'glow', int((glow > .1).sum()), 'shim', int((shim > .1).sum()), 'ground', ground)
ph = (P2[:, 0]*.9 + P2[:, 2]*1.3) % 1.0   # phase continue dans l'espace (pas de déchirure entre sommets voisins)
anim = np.stack([sway, ph, glow, shim], 1); anim = np.round(np.clip(anim, 0, 1)*255).astype('u1')
# 4. texture + quantification
img.thumbnail((a.tex, a.tex)); jb = io.BytesIO(); img.save(jb, 'JPEG', quality=84); jb = jb.getvalue()
mn, mx = P2.min(0), P2.max(0); c = (mn+mx)/2; sc = float(((mx-mn)/2).max())
Pq = np.round((P2-c)/sc*32767).astype('<i2'); Pq = np.concatenate([Pq, np.zeros((len(Pq), 1), '<i2')], 1)
Nq = np.round(N2*127).astype('<i1'); Nq = np.concatenate([Nq, np.zeros((len(Nq), 1), '<i1')], 1)
Uq = np.round(np.clip(UV2, 0, 1)*65535).astype('<u2'); Iq = T.astype('<u2' if len(P2) < 65536 else '<u4').ravel()
blobs = []; views = []
def add(arr, target=None, stride=None):
    raw = arr.tobytes(); off = sum(len(x) for x in blobs); blobs.append(raw+b'\0'*((-len(raw)) % 4))
    v = {'buffer': 0, 'byteOffset': off, 'byteLength': len(raw)}
    if target: v['target'] = target
    if stride: v['byteStride'] = stride
    views.append(v); return len(views)-1
vp = add(Pq, 34962, 8); vn = add(Nq, 34962, 4); vu = add(Uq, 34962, 4); va = add(anim, 34962, 4); vi = add(Iq, 34963); vj = add(np.frombuffer(jb, 'u1')); n = len(P2)
out = {'asset': {'version': '2.0'}, 'extensionsUsed': ['KHR_mesh_quantization'], 'extensionsRequired': ['KHR_mesh_quantization'], 'scene': 0, 'scenes': [{'nodes': [0]}],
 'nodes': [{'mesh': 0, 'translation': [float(x) for x in c], 'scale': [sc]*3, 'extras': {'ground': ground, 'kind': a.kind, 'extent': [float(x) for x in (mx-mn)]}}],
 'meshes': [{'primitives': [{'attributes': {'POSITION': 0, 'NORMAL': 1, 'TEXCOORD_0': 2, '_ANIM': 3}, 'indices': 4, 'material': 0}]}],
 'materials': [{'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicFactor': 0, 'roughnessFactor': .8}}],
 'textures': [{'source': 0, 'sampler': 0}], 'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 33071, 'wrapT': 33071}], 'images': [{'bufferView': vj, 'mimeType': 'image/jpeg'}],
 'accessors': [{'bufferView': vp, 'componentType': 5122, 'normalized': True, 'count': n, 'type': 'VEC3', 'min': [-32767]*3, 'max': [32767]*3},
  {'bufferView': vn, 'componentType': 5120, 'normalized': True, 'count': n, 'type': 'VEC3'}, {'bufferView': vu, 'componentType': 5123, 'normalized': True, 'count': n, 'type': 'VEC2'},
  {'bufferView': va, 'componentType': 5121, 'normalized': True, 'count': n, 'type': 'VEC4'},
  {'bufferView': vi, 'componentType': 5125 if n >= 65536 else 5123, 'count': len(Iq), 'type': 'SCALAR'}],
 'bufferViews': views, 'buffers': [{'byteLength': sum(len(x) for x in blobs)}]}
js = json.dumps(out).encode(); js += b' '*((-len(js)) % 4); body = b''.join(blobs)
open(a.out, 'wb').write(b'glTF'+struct.pack('<II', 2, 28+len(js)+len(body))+struct.pack('<I', len(js))+b'JSON'+js+struct.pack('<I', len(body))+b'BIN\0'+body)
print('taille', 28+len(js)+len(body))

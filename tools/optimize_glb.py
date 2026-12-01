# Usage : python3 tools/optimize_glb.py modele_meshy.glb 0.015 assets/models/boat.glb  (réduit ~13 Mo -> ~1 Mo : mesh simplifié, quantifié, texture 1024 jpeg)
import struct,json,sys,io,numpy as np
from PIL import Image
F=sys.argv[1];CELL=float(sys.argv[2]);OUT=sys.argv[3]
d=open(F,'rb').read();l=struct.unpack('<I',d[12:16])[0];j=json.loads(d[20:20+l]);bin_=d[28+l:]
bv=j['bufferViews'];
def acc(i,dt,n):
    a=j['accessors'][i];b=bv[a['bufferView']];o=b.get('byteOffset',0)+a.get('byteOffset',0)
    return np.frombuffer(bin_,dtype=dt,count=a['count']*n,offset=o).reshape(a['count'],n) if n>1 else np.frombuffer(bin_,dtype=dt,count=a['count'],offset=o)
pr=j['meshes'][0]['primitives'][0]
P=acc(pr['attributes']['POSITION'],'<f4',3);UV=acc(pr['attributes']['TEXCOORD_0'],'<f4',2);N=acc(pr['attributes']['NORMAL'],'<f4',3)
ia=j['accessors'][pr['indices']];I=acc(pr['indices'],'<u4' if ia['componentType']==5125 else '<u2',1).astype(np.int64)
print('in',len(P),len(I)//3,j['materials'][0])
key=np.concatenate([np.floor(P/CELL),np.floor(UV/ (CELL*0.8))],1).astype(np.int64)
_,inv,cnt=np.unique(key,axis=0,return_inverse=True,return_counts=True);inv=inv.ravel()
def avg(X):
    o=np.zeros((len(cnt),X.shape[1]));np.add.at(o,inv,X);return o/cnt[:,None]
P2=avg(P);UV2=avg(UV);N2=avg(N);N2/=np.linalg.norm(N2,axis=1,keepdims=True)+1e-9
T=inv[I].reshape(-1,3);ok=(T[:,0]!=T[:,1])&(T[:,1]!=T[:,2])&(T[:,0]!=T[:,2]);T=T[ok]
used=np.unique(T);remap=-np.ones(len(P2),dtype=np.int64);remap[used]=np.arange(len(used));T=remap[T]
P2,UV2,N2=P2[used],UV2[used],N2[used];print('out',len(P2),len(T))
# texture : base color en jpeg 512
mat=j['materials'][0];bc=mat['pbrMetallicRoughness']['baseColorTexture']['index'];im=j['textures'][bc]['source'];b=bv[j['images'][im]['bufferView']]
img=Image.open(io.BytesIO(bin_[b['byteOffset']:b['byteOffset']+b['byteLength']])).convert('RGB');print(img.size)
img.thumbnail((1024,1024));jb=io.BytesIO();img.save(jb,'JPEG',quality=82);jb=jb.getvalue()
mn,mx=P2.min(0),P2.max(0)
# KHR_mesh_quantization : positions int16 normalisées (échelle/translation dans le noeud), normales int8, uv uint16
c=(mn+mx)/2;h=(mx-mn)/2;sc=h.max()
Pq=np.round((P2-c)/sc*32767).astype('<i2');Pq=np.concatenate([Pq,np.zeros((len(Pq),1),'<i2')],1)
Nq=np.round(N2*127).astype('<i1');Nq=np.concatenate([Nq,np.zeros((len(Nq),1),'<i1')],1)
uvmn=UV2.min(0);print('uv',UV2.min(0),UV2.max(0))
Uq=np.round(np.clip(UV2,0,1)*65535).astype('<u2')
Iq=T.astype('<u2' if len(P2)<65536 else '<u4').ravel()
blobs=[];views=[]
def add(arr,target=None,stride=None):
    raw=arr.tobytes();pad=(-len(raw))%4;off=sum(len(x) for x in blobs);blobs.append(raw+b'\0'*pad)
    v={'buffer':0,'byteOffset':off,'byteLength':len(raw)}
    if target:v['target']=target
    if stride:v['byteStride']=stride
    views.append(v);return len(views)-1
vp=add(Pq,34962,8);vn=add(Nq,34962,4);vu=add(Uq,34962,4);vi=add(Iq,34963);vj=add(np.frombuffer(jb,'u1'))
n=len(P2)
out={'asset':{'version':'2.0'},'extensionsUsed':['KHR_mesh_quantization'],'extensionsRequired':['KHR_mesh_quantization'],
'scene':0,'scenes':[{'nodes':[0]}],'nodes':[{'mesh':0,'translation':[float(x) for x in c],'scale':[float(sc)]*3}],
'meshes':[{'primitives':[{'attributes':{'POSITION':0,'NORMAL':1,'TEXCOORD_0':2},'indices':3,'material':0}]}],
'materials':[{'pbrMetallicRoughness':{'baseColorTexture':{'index':0},'metallicFactor':0,'roughnessFactor':.8}}],
'textures':[{'source':0,'sampler':0}],'samplers':[{'magFilter':9729,'minFilter':9987,'wrapS':33071,'wrapT':33071}],'images':[{'bufferView':vj,'mimeType':'image/jpeg'}],
'accessors':[{'bufferView':vp,'componentType':5122,'normalized':True,'count':n,'type':'VEC3','min':[-32767]*3,'max':[32767]*3},
{'bufferView':vn,'componentType':5120,'normalized':True,'count':n,'type':'VEC3'},
{'bufferView':vu,'componentType':5123,'normalized':True,'count':n,'type':'VEC2'},
{'bufferView':vi,'componentType':5125 if n>=65536 else 5123,'count':len(Iq),'type':'SCALAR'}],
'bufferViews':views,'buffers':[{'byteLength':sum(len(x) for x in blobs)}]}
# accessor min/max pour la position doivent être dans la plage normalisée
js=json.dumps(out).encode();js+=b' '*((-len(js))%4);body=b''.join(blobs)
glb=b'glTF'+struct.pack('<II',2,12+8+len(js)+8+len(body))+struct.pack('<I',len(js))+b'JSON'+js+struct.pack('<I',len(body))+b'BIN\0'+body
open(OUT,'wb').write(glb);print('size',len(glb),'extent',(mx-mn))

// Infinite deterministic axial hex world. A seed defines the same world on every visit.
export const DIRECTIONS=[[1,0],[1,-1],[0,-1],[-1,0],[-1,1],[0,1]];
export function hexDistance(a,b){return(Math.abs(a.q-b.q)+Math.abs(a.q+a.r-b.q-b.r)+Math.abs(a.r-b.r))/2;}
export function axialToPixel(q,r,size){return{x:size*Math.sqrt(3)*(q+r/2),y:size*1.5*r};}
function hash(seed,q,r){let h=(seed^Math.imul(q|0,0x45d9f3b)^Math.imul(r|0,0x119de1f3))|0;h=Math.imul(h^(h>>>16),0x45d9f3b);h=Math.imul(h^(h>>>16),0x45d9f3b);return((h^(h>>>16))>>>0)/4294967296;}

const ISLAND_SHAPES=[
  // Formes compactes et connectées : entre 5 et 7 cases maximum.
  [[0,0],[1,0],[0,1],[-1,1],[-1,0]],
  [[0,0],[1,0],[0,1],[-1,1],[-1,0],[0,-1]],
  [[0,0],[1,0],[0,1],[-1,1],[-1,0],[0,-1],[1,-1]],
  [[0,0],[1,0],[0,1],[-1,1],[-1,0],[0,-1],[2,-1]]
];
// Formes fixes des îles 3D : l'archipel (7 cases) pour les grandes îles, la crique (3 cases) pour les comptoirs.
const OASIS_SHAPE=[[0,0],[1,0],[0,1],[-1,1],[-1,0],[0,-1],[1,-1]];
// Comptoirs et grandes îles occupent tous deux un archipel compact de 7 hexagones : 1 centre + 6 voisins.
const COVE_SHAPE=[[0,0],[1,0],[0,1],[-1,1],[-1,0],[0,-1],[1,-1]];
function rotateAxial([q,r],turns){for(let i=0;i<turns;i++)[q,r]=[-r,q+r];return[q,r];}
/** Un centre d'archipel n'existe que s'il est le plus "fort" dans un rayon de 5 : les îles ne se chevauchent jamais. */
function isArchipelagoOrigin(seed,oq,or){
  if(hexDistance({q:oq,r:or},{q:0,r:0})<=3)return false;
  const roll=hash(seed,oq,or);
  if(roll<.992)return false;
  for(let dq=-5;dq<=5;dq++)for(let dr=-5;dr<=5;dr++){
    if((!dq&&!dr)||hexDistance({q:0,r:0},{q:dq,r:dr})>5)continue;
    const other=hash(seed,oq+dq,or+dr);
    if(other>=.992&&(other>roll||(other===roll&&(dq<0||(dq===0&&dr<0)))))return false;
  }
  return true;
}
function findArchipelagoOrigin(seed,q,r,near){
  if(near<=3)return null;
  for(let oq=q-2;oq<=q+2;oq++)for(let or=r-2;or<=r+2;or++){
    if(hexDistance({q:oq,r:or},{q,r})>2||!isArchipelagoOrigin(seed,oq,or))continue;
    const shapeIndex=Math.floor(hash(seed^0x51ed270b,oq,or)*ISLAND_SHAPES.length);
    const turns=Math.floor(hash(seed^0x2c1b3c6d,oq,or)*6);
    const comptoir=hash(seed^0x7f4a7c15,oq,or)>.5;
    const shape=comptoir?COVE_SHAPE:OASIS_SHAPE;void shapeIndex;void turns;void ISLAND_SHAPES;void rotateAxial;
    if(shape.some(([dq,dr])=>oq+dq===q&&or+dr===r))return {q:oq,r:or,shape,comptoir,model:comptoir?'island-cove':'island-oasis'};
  }
  return null;
}

/**
 * Zone d'exclusion : une île simple/volcan n'apparaît jamais collée à un archipel (rayon 3 autour de son centre)
 * ni à une autre île simple (le plus "fort" tirage dans un rayon de 2 gagne).
 */
function isFreeSpot(seed,q,r){
  for(let oq=q-3;oq<=q+3;oq++)for(let or=r-3;or<=r+3;or++)
    if(hexDistance({q:oq,r:or},{q,r})<=3&&isArchipelagoOrigin(seed,oq,or))return false;
  const mv=hash(seed^0x6d2b79f5,q,r),mine=mv>.995?1+mv:hash(seed^0x1b873593,q,r);
  for(let dq=-2;dq<=2;dq++)for(let dr=-2;dr<=2;dr++){
    if((!dq&&!dr)||hexDistance({q:0,r:0},{q:dq,r:dr})>2)continue;
    const a=hash(seed^0x1b873593,q+dq,r+dr),v=hash(seed^0x6d2b79f5,q+dq,r+dr);
    const other=v>.995?1+v:(a>.97?a:0);
    if(other>mine||(other===mine&&other>0&&(dq<0||(dq===0&&dr<0))))return false;
  }
  return true;
}
export function makeTile(seed,q,r,revealCloud=false){
  if(q===0&&r===0)return{q,r,kind:'sea'};
  const n=hash(seed,q,r),near=hexDistance({q,r},{q:0,r:0});
  const islandRoll=hash(seed^0x1b873593,q,r),volcanoRoll=hash(seed^0x6d2b79f5,q,r);let kind='sea';
  // Rare cloud banks remain independent from island generation.
  const cloudShape=[[0,0],[1,0],[-1,0],[0,1],[0,-1]];
  const coveredByCloud=cloudShape.some(([dq,dr])=>{
    const aq=q-dq,ar=r-dr;
    return hexDistance({q:aq,r:ar},{q:0,r:0})>2&&hash(seed,aq,ar)>.997;
  });
  const archipelagoOrigin=findArchipelagoOrigin(seed,q,r,near);
  if(archipelagoOrigin)kind='archipelago';
  else if(coveredByCloud&&!revealCloud)kind='storm';
  else if(volcanoRoll>.995&&near>5&&isFreeSpot(seed,q,r))kind='volcano';
  else if(islandRoll>.97&&near>3&&isFreeSpot(seed,q,r))kind='island';
  return{q,r,kind,archipelagoOrigin};
}
export function makeIslandMap(radius=7,seed=1){const tiles=[];for(let q=-radius;q<=radius;q++)for(let r=-radius;r<=radius;r++)if(hexDistance({q,r},{q:0,r:0})<=radius)tiles.push(makeTile(seed,q,r));return tiles;}

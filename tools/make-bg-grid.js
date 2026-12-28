// 不規則格網：把規則格子用「週期 = 格子寬」的位移場扭曲，所以上下左右一定接得起來
const fs=require("fs");
function rng(s){return()=>{s=(s*1664525+1013904223)>>>0;return s/4294967296}}
function make(seed,{T=360,n=9,waves=5,wa=4,bumps=7,ba=[8,16],br=[30,60],sw=1.7}={}){
  const r=rng(seed),TAU=Math.PI*2;
  const W=[];for(let i=0;i<waves;i++){const kx=Math.floor(r()*5)-2,ky=Math.floor(r()*5)-2;W.push({kx:kx||1,ky,ax:(r()-.5)*2*wa,ay:(r()-.5)*2*wa,p:r()*TAU,q:r()*TAU})}
  const Bm=[],gs=Math.round(Math.sqrt(bumps));for(let i=0;i<bumps;i++){const a=ba[0]+r()*(ba[1]-ba[0]),ang=r()*TAU,cx=i%gs,cy=Math.floor(i/gs)%gs;Bm.push({x:(cx+.15+r()*.7)*T/gs,y:(cy+.15+r()*.7)*T/gs,R:br[0]+r()*(br[1]-br[0]),ax:a*Math.cos(ang),ay:a*Math.sin(ang),sw:(r()-.5)*1.2})}
  const wrap=d=>d-T*Math.round(d/T);
  const D=(x,y)=>{let dx=0,dy=0;
    for(const w of W){const ph=TAU*(w.kx*x+w.ky*y)/T;dx+=w.ax*Math.sin(ph+w.p);dy+=w.ay*Math.sin(ph+w.q)}
    for(const b of Bm){const ux=wrap(x-b.x),uy=wrap(y-b.y),g=Math.exp(-(ux*ux+uy*uy)/(b.R*b.R));
      dx+=g*(b.ax-b.sw*uy);dy+=g*(b.ay+b.sw*ux)}  // 推一下＋轉一下，做出局部的扭曲
    return [x+dx,y+dy]};
  // 檢查不會摺疊（格線不會交叉打結）
  let minJ=9;for(let x=0;x<T;x+=4)for(let y=0;y<T;y+=4){const a=D(x,y),b=D(x+1,y),c=D(x,y+1);minJ=Math.min(minJ,(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]))}
  const c=T/n,N=36,seg=pts=>{let s=`M${pts[0].map(v=>v.toFixed(0)).join(" ")}`;for(let i=1;i<pts.length;i++)s+=`L${pts[i].map(v=>v.toFixed(0)).join(" ")}`;return s};
  let d="";
  for(let j=0;j<n;j++){const v=(j+.5)*c;const h=[],vv=[];for(let i=0;i<=N;i++){const s=i/N*T;h.push(D(s,v));vv.push(D(v,s))}d+=seg(h)+seg(vv)}
  const uses=[];for(const ox of[-T,0,T])for(const oy of[-T,0,T])if(ox||oy)uses.push(`<use href="#g" xlink:href="#g" x="${ox}" y="${oy}"/>`);
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${T}" height="${T}" viewBox="0 0 ${T} ${T}"><defs><g id="g"><path d="${d}" fill="none" stroke="#b9a99a" stroke-opacity=".28" stroke-width="${sw+1.2}" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="#fff" stroke-width="${sw}" stroke-linejoin="round"/></g></defs><use href="#g" xlink:href="#g"/>${uses.join("")}</svg>`;
  return {svg,minJ};
}
module.exports=make;
if(require.main===module){const o=JSON.parse(process.argv[3]||"{}");const {svg,minJ}=make(+process.argv[2],o);fs.writeFileSync(process.argv[4]||"grid.svg",svg);console.log("minJ",minJ.toFixed(2),"bytes",svg.length)}

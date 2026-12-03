// Shared by cluster renderer and canvas preview. Milliseconds relative to offer.
'use strict';
module.exports=function score(short,hat){
 const t=n=>short?Math.round(450+(n-450)*3550/7550):n;
 function track(property,name,interp,keys){return {property,name,interp,keys:keys.map(k=>[k[0]?t(k[0]):0].concat(k.slice(1)))};}
 const uni=(n,k)=>track('uniform',n,'linear',k);
 const logo={id:'logo',x:976,y:304,w:288,h:288,tracks:[uni('u_alpha',[[0,0],[450,0],[1270,1],[7320,1],[8000,0]]),track('scale',null,'ease_out',[[0,.72,.72,1],[450,.72,.72,1],[1350,1,1,1]]),uni('u_sweep',[[0,-.35],[6180,-.35],[7450,1.35]])]};
 const cap={id:'hat',x:1134,y:228,w:198,h:171,tracks:[uni('u_alpha',[[0,0],[1860,0],[1940,1],[5590,1],[6210,0]]),track('translate',null,'ease_out',[[0,0,-420,0],[1860,0,-420,0],[2260,0,6,0],[2420,0,-4,0],[2580,0,0,0]]),track('rotate',null,'ease_out',[[0,-10],[1860,-10],[2260,3],[2440,-1.5],[2610,0]])]};return {duration:short?4000:8000,layers:hat?[logo,cap]:[logo]};};

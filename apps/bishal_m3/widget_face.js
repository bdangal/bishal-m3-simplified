'use strict';
exports.fs=`precision highp float;
varying vec2 v_uv;
uniform sampler2D u_plate,u_logo;
uniform float u_time,u_rpm;
uniform vec4 u_bars;
void main(){
 vec2 p=v_uv*vec2(800.,480.), d=p-vec2(400.,237.);
 float r=length(d), a=mod(atan(d.y,d.x)+3.9269908,6.2831853)/4.712389;
 vec3 red=vec3(.894,.149,.184), white=vec3(.96,.98,1.);
 vec3 c=vec3(.017,.020,.024)+.008*step(4.,mod(p.x+p.y,8.));
 vec2 uv=d/186.+.5;
 if(max(abs(uv.x-.5),abs(uv.y-.5))<.5)c+=.13*texture2D(u_logo,uv).r;
 if(a<=1.){
  vec3 band=a>.9?red:mix(vec3(.55,.60,.65),white,a);
  float arc=clamp(min(r-174.,188.-r),0.,1.);
  c=mix(c,band*(a<=u_rpm?1.:.18),arc);
  float dist=abs(fract(a*32.+.5)-.5), major=abs(fract(a*8.+.5)-.5);
  if(r>161.&&r<174.&&(major<.015||(r>168.&&dist<.031)))c=band;
  if(abs(a-u_rpm)<.004&&r>159.&&r<191.)c=white;
 }
 if(abs(p.y-24.)<5.&&abs(p.x-400.)<116.){
  float i=floor((p.x-284.)/19.3333);
  if(mod(p.x-284.,19.3333)<16.){
   vec3 light=i<4.?vec3(.012,.643,.863):(i<8.?vec3(.227,.192,.537):red);
   c=light*(u_rpm*8000.>5300.+125.*i?1.:.15);
   if(u_rpm>=.85)c=red*(.20+.80*step(.5,fract(u_time*5.)));
  }
 }
 bool boost=p.x<170.,oil=p.y<215.;float x=p.x-(boost?20.:641.),y=p.y-(boost?246.:(oil?181.:321.));
 if(x>=0.&&x<138.&&abs(y)<3.){
  float v=boost?u_bars.x:(oil?u_bars.y:u_bars.z);
  c=x<138.*v?((!boost&&v>(oil?.8125:.775))?red:white):vec3(.16,.18,.2);
  if(boost&&u_bars.w>=0.&&abs(x-clamp(138.*u_bars.w,1.,137.))<1.5)c=vec3(.91,.77,.28);
 }
 c=mix(c,vec3(.68,.73,.78),texture2D(u_plate,v_uv).r);
 gl_FragColor=vec4(c,1.);
}`;
// x,y,width,height in the 800x480 inset, service text size defaults to height.
exports.boxes=[[315,144,170,126],[300,272,200,44],[15,71,150,34],[615,386,175,24],[18,190,142,48],[640,125,140,48],[640,265,140,48]];
const num=Number.isFinite,clamp=(v,l,h)=>Math.max(l,Math.min(h,v));
exports.frame=function(d,hold,now){const b=d.boost,o=d.oil,w=d.coolant,valid=num(b),bn=v=>clamp((v+5)/35,0,1),rnd=v=>num(v)?String(Math.round(v)):'--';
 if(!valid){hold.peak=null;}else if(hold.peak==null||b>hold.peak||now>=hold.until){hold.peak=b;hold.until=now+4000;}
 const e=num(d.ethanol)&&d.ethanol>=0&&d.ethanol<=100?('0'+Math.round(d.ethanol)).slice(d.ethanol>=99.5?-3:-2):'--';
 return {rpm:clamp(num(d.rpm)?d.rpm:0,0,8000)/8000,bars:[valid?bn(b):-1,num(o)?clamp(o/160,0,1):-1,num(w)?clamp((w+40)/200,0,1):-1,valid&&hold.peak>b?bn(hold.peak):-1],texts:[/^[PRND0-9]$/.test(String(d.gear))?String(d.gear):'-',rnd(num(d.speed)?Math.max(0,d.speed)/1.609344:null)+' MPH','E'+e,/^(COMFORT|SPORT\+?)$/.test(String(d.mode).toUpperCase())?String(d.mode).toUpperCase():'',valid?b.toFixed(1):'--',rnd(num(o)?o*1.8+32:null),rnd(num(w)?w*1.8+32:null)]};};

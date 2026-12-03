// SPDX-License-Identifier: MIT
'use strict';
exports.start=function(ctx,opts){
 let state='off',enabled=false,done=false,c=null,retry,watch,tick,unsub,refs=[],failedAt=0,warned=false;
 const log=s=>{try{ctx.log.info(s);}catch(_){}};
 function release(){clearTimeout(retry);clearTimeout(watch);clearInterval(tick);let old=c;c=null;if(old){try{while(refs.length)old.drop(refs.pop());}catch(_){}try{old.close();}catch(_){}}refs=[];}
 function failure(){release();if(done||!enabled)return;state='no cluster-render';if(!warned){warned=true;log(state);}failedAt=Date.now();retry=setTimeout(connect,30000);retry.unref();}
 function scene(w,h){const face=require('./widget_face'),A=require('./widget_assets'),target='widget';
 const keep=r=>{if(!r)throw Error('invalid resource');refs.push(r);return r;};
 function texture(w,h,p){let a=keep(c.asset({target,format:'r8',w,h}));if(!c.pixels(a,null,p))throw Error('asset');return a;}
 function font(f){return keep(c.font({target,w:f.w,h:f.h,line:f.line,glyphs:f.glyphs,pixels:Buffer.from(f.bytes,'base64')}));}
 let s=Math.min(w/2240,h/896),cx=w*(1110/2240),cy=h*(442.5/896);const rect=b=>({target,x:Math.round(cx+(b[0]-400)*s),y:Math.round(cy+(b[1]-240)*s),w:Math.max(1,Math.round(b[2]*s)),h:Math.max(1,Math.round(b[3]*s))});
 const small=font(A.small),big=font(A.gear),plate=texture(800,480,require('zlib').inflateSync(Buffer.from(A.plate,'base64'))),logo=texture(128,127,require('./logo'));
 const fx=keep(c.effect(Object.assign(rect([0,0,800,480]),{fs:face.fs,time:true,z:0})));c.bind(fx,'u_plate',plate);c.bind(fx,'u_logo',logo);
 const labels=face.boxes.map((b,i)=>keep(c.text(Object.assign(rect(b),{z:1,font:i===0?big:small,max:12,align:'center',color:i===2?[232/255,197/255,71/255,1]:[1,1,1,1]}))));
 let prev={},anim=0,hold={},warnings=[false,false];
 function update(){let d={};try{d=opts.data()||{};}catch(_){}let next=face.frame(d,hold,Date.now());if(prev.rpm!==next.rpm){if(prev.rpm==null)c.uniform(fx,'u_rpm',[next.rpm]);else anim=c.animate(fx,{anim,property:'uniform',name:'u_rpm',keys:[[0,prev.rpm],[95,next.rpm]]});}
 if(!prev.bars||String(prev.bars)!==String(next.bars))c.uniform(fx,'u_bars',next.bars);
 next.texts.forEach((t,i)=>{if(!prev.texts||t!==prev.texts[i])c.setText(labels[i],t);});[d.oil>130,d.coolant>115].forEach((hot,i)=>{if(hot!==warnings[i])c.textStyle(labels[5+i],{color:hot?[.894,.149,.184,1]:[1,1,1,1]});warnings[i]=hot;});prev=next;}
 update();tick=setInterval(()=>{try{update();}catch(_){failure();}},101);tick.unref();}
 function connect(){if(!enabled||done)return;try{const path=(opts||{}).socketPath||'/dev/shm/cluster-render/render.sock';if(process.platform!=='win32'&&!require('fs').existsSync(path))return failure();const current=c=new (require('./cluster_render_client').ClusterRender)('perception_widget',path);state='connecting';c.once('ready',()=>{if(c!==current)return;try{clearTimeout(watch);const m=/(?:^|,)widget:(\d+)x(\d+)(?:,|$)/.exec(c.targets);if(c.backend!=='id8'||!c.texts||!m||!(+m[1]&&+m[2])){release();state='unsupported widget';return;}scene(+m[1],+m[2]);failedAt=0;state='connected';log('widget: connected ('+c.backend+', '+c.targets+')');}catch(e){log('widget: '+e.message);failure();}});
 c.once('refused',(op,ref,why)=>{if(c===current){log('widget refused '+op+': '+why);failure();}});c.connect();c.sock.once('close',()=>{if(c===current)failure();});watch=setTimeout(failure,10000);watch.unref();}catch(_){failure();}}
 function toggle(k,v){if(done||k!=='clusterGauge'||enabled===(v===true))return;enabled=v===true;release();if(!enabled){state='off';return;}const wait=30000-(Date.now()-failedAt);if(wait>0){state='no cluster-render';retry=setTimeout(connect,wait);retry.unref();}else connect();}
 try{unsub=ctx.settings.onChange(toggle);toggle('clusterGauge',ctx.settings.get('clusterGauge'));}catch(e){log('widget settings: '+e.message);}
 return {status:()=>state,stop:()=>{done=true;release();try{if(typeof unsub==='function')unsub();}catch(_){}state='stopped';}};
};

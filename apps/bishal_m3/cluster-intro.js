// SPDX-License-Identifier: MIT
'use strict';
const fs=require('fs'),path=require('path'),score=require('./intro-score');
const prefix='precision mediump float; varying vec2 v_uv; uniform sampler2D u_img; uniform float u_alpha; ';
const shaders={hat:prefix+'void main(){vec4 c=texture2D(u_img,v_uv);gl_FragColor=vec4(c.rgb,c.a*u_alpha);}',logo:prefix+'uniform float u_sweep; void main(){float d=v_uv.x+(v_uv.y-.5)*.45-u_sweep;vec3 c=vec3(1.);if(d>=0. && d<.24){c=(d<.08?vec3(3.,164.,220.):(d<.16?vec3(58.,49.,137.):vec3(228.,38.,47.)))/255.;}gl_FragColor=vec4(c,texture2D(u_img,v_uv).r*u_alpha);}'};
let active,played=false;
exports.replay=function(){if(active)active.replay();};
exports.start=function(ctx,opts){if(active)active.stop();opts=opts||{};let c,refs=[],timer,state='idle',warned=false,stopped=false,last=0,boot='',marker='';
 function setting(k,d){try{const v=ctx.settings.get(k);return v==null?d:v;}catch(_){return d;}}
 function log(s){try{ctx.log.info(s);}catch(_){}}
 try{boot=fs.readFileSync(opts.bootIdPath||'/proc/sys/kernel/random/boot_id','utf8').trim();if(ctx.dataDir&&boot)marker=path.join(ctx.dataDir,'cluster-intro.boot');}catch(_){}
 function seen(){if(marker)try{return fs.readFileSync(marker,'utf8')===boot||played===boot;}catch(_){}return played===(boot||true);}
 function cleanup(){clearTimeout(timer);const old=c;c=null;if(old){while(refs.length)try{old.drop(refs.pop());}catch(_){}try{old.close();}catch(_){}}refs=[];}
 function absent(force){cleanup();state='no cluster-render';if(!warned){warned=true;log(state);}timer=setTimeout(()=>begin(force),30000);timer.unref();}
 function begin(force){try{if(stopped||c)return;if(!setting('clusterIntro',true)){state='disabled';return;}if(!force&&seen()){state='already played';return;}clearTimeout(timer);const wait=last+30000-Date.now();if(wait>0){timer=setTimeout(()=>begin(force),wait);timer.unref();return;}last=Date.now();state='connecting';const Client=opts.Client||require('./cluster_render_client').ClusterRender;
 const cr=c=new Client('perception_intro',opts.socketPath||'/dev/shm/cluster-render/render.sock');cr.once('ready',()=>{if(c!==cr)return;try{clearTimeout(timer);if(cr.backend!=='id8'||!/(^|,)popup:2240x896(,|$)/.test(cr.targets)){cleanup();state='unsupported popup';return;}
 const now=new Date(),mode=setting('clusterIntroHat','auto'),hat=mode==='on'||(mode==='auto'&&(now.getMonth()===11||(now.getMonth()===0&&now.getDate()<=6)));const s=score(setting('clusterIntroLength','full')==='short',hat);
 s.layers.forEach((l,i)=>{const a=l.id==='hat'?require('./intro-hat'):require('./intro-logo');const tex=cr.asset({target:'popup',format:a.format,w:a.w,h:a.h});if(!tex)throw Error('asset');refs.push(tex);if(!cr.pixels(tex,null,a.pixels))throw Error('pixels');const r=cr.effect({target:'popup',x:l.x,y:l.y,w:l.w,h:l.h,z:i+1,fs:shaders[l.id]});if(!r)throw Error('effect');refs.push(r);cr.bind(r,'u_img',tex);l.tracks.forEach(k=>{if(k.name)cr.uniform(r,k.name,k.keys[0].slice(1));if(!cr.animate(r,Object.assign({},k,{interp:cr.curves?k.interp:'linear'})))throw Error('animate');});});state='playing';played=boot||true;if(marker)try{fs.writeFileSync(marker,boot);}catch(_){log('intro: boot marker unavailable');}timer=setTimeout(()=>{cleanup();state='complete';last=0;},s.duration+60);
 }catch(e){log('intro: '+e.message);absent(force);}});cr.once('refused',(op,r,why)=>{if(c===cr){log('intro refused: '+why);absent(force);}});cr.connect();cr.sock.once('close',()=>{if(c===cr)absent(force);});timer=setTimeout(()=>absent(force),10000);
 }catch(_){absent(force);}}
 const api={status:()=>state,replay:()=>begin(true),stop:()=>{stopped=true;cleanup();state='stopped';if(active===api)active=null;}};active=api;begin(false);return api;};

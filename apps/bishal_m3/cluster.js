// SPDX-License-Identifier: MIT
// Original bishal_m3 probe. References: Robert Nisipeanu's cluster-render
// PROTOCOL.md and cauliflowermossgrape/idrive7-apps Redline hud.js (hello layout/log).
'use strict';
const fs = require('fs');
const SOCKET = '/dev/shm/cluster-render/render.sock';
let played = false; // app process lifetime, not connection lifetime
// Original 3x5 glyphs; each octal digit is one row of coverage.
const chars = '0123456789PERCTINOMGD- ';
const rows = '75557 26227 71747 71717 55711 74717 74757 71111 75757 75717 75744 74647 75765 74447 72222 72227 57555 75557 57755 74557 65556 00700 00000'.split(' ');
function font(c,target) {
    const w=chars.length*4, pixels=Buffer.alloc(w*7), table=[];
    for(let i=0;i<chars.length;i++) {
        for(let y=0;y<5;y++) for(let x=0;x<3;x++)
            if(Number(rows[i][y]) & (4>>x)) pixels[(1+y)*w+4*i+x]=255;
        table.push(chars.charCodeAt(i)+':'+(4*i)+',1,3,5,0,0,4');
    }
    return c.font({target,w,h:7,pixels,line:6,glyphs:table.join(' ')});
}
exports.start = function(ctx,opts) {
    opts=opts||{};
    let state='no cluster-render', done=false, warned=false, c, retry, watchdog, tick, end;
    let popup=[], widget=[];
    function log(s){try{ctx.log.info(s);}catch(_){} }
    function setting(k,d){const v=ctx.settings && ctx.settings.get(k);return v==null?d:v===true;}
    function drop(refs){while(refs.length)c.drop(refs.pop());}
    function clear(){clearTimeout(end);clearTimeout(watchdog);clearInterval(tick);}
    function lost(){
        clear(); if(c)c.close(); c=null; popup=[]; widget=[];
        if(done)return;
        state='no cluster-render'; if(!warned){warned=true;log(state);}
        clearTimeout(retry); retry=setTimeout(connect,30000); retry.unref();
    }
    function safe(fn){return function(){try{fn();}catch(e){log('cluster probe: '+e.message);lost();}};}
    function scene(t,w,h,refs){
        const keep=r=>{if(!r)throw Error('invalid '+t+' resource');refs.push(r);return r;};
        const f=keep(font(c,t));
        function label(y,height,text){return keep(c.text({target:t,font:f,x:Math.round(w*.33),w:Math.round(w*.34),y:Math.round(h*y),h:Math.round(h*height),align:'center',text}));}
        if(t==='popup'){
            const a=keep(c.asset({target:t,format:'r8',w:128,h:127}));
            if(!c.pixels(a,null,require('./logo')))throw Error('invalid logo');
            const side=Math.round(Math.min(h*.27,w*.25));
            const r=keep(c.effect({target:t,x:Math.round((w-side)/2),y:Math.round(h*.32),w:side,h:side,fs:'precision mediump float; varying vec2 v_uv; uniform sampler2D u_logo; uniform float u_alpha; void main(){gl_FragColor=vec4(1.,1.,1.,texture2D(u_logo,v_uv).r*u_alpha);}'}));
            c.bind(r,'u_logo',a);c.uniform(r,'u_alpha',[0]);
            const l=label(.61,.06,'PERCEPTION');
            [r,l].forEach(ref=>c.animate(ref,{property:'scale',keys:'0:0.95,0.95,1 700:1,1,1'}));
            c.animate(r,{property:'uniform',name:'u_alpha',keys:'0:0 700:1 3700:1 4200:0'});
            c.animate(l,{property:'uniform',name:'u_color',keys:'0:1,1,1,0 700:1,1,1,1 3700:1,1,1,1 4200:1,1,1,0'});
            played=true;end=setTimeout(safe(()=>drop(popup)),4300);
        }else{
            const rpm=label(.36,.085,''), details=label(.52,.07,'');
            function update(){let d;try{d=opts.data()||{};}catch(_){d={};}
                const n=(v,max)=>Number.isFinite(v)&&v>=0&&v<=max?String(Math.round(v)):'--';
                const g=String(d.gear);const e=n(d.ethanol,100);
                c.setText(rpm,n(d.rpm,15000)+' RPM');c.setText(details,(/^[PRND0-9]$/.test(g)?g:'--')+'  E'+(e.length===1?'0':'')+e);
            }
            update();tick=setInterval(safe(update),201);
        }
    }
    function connect(){try{
        const path=opts.socketPath||SOCKET;
        if(process.platform!=='win32' && !fs.existsSync(path))return lost();
        c=new (require('./cluster_render_client').ClusterRender)('bishal_m3',path);
        c.once('ready',safe(()=>{
            clearTimeout(watchdog);state='connected';log('hud: connected to cluster-render ('+c.backend+', targets '+c.targets+')');
            if(c.backend!=='id8'||!c.texts)return;
            String(c.targets).split(',').forEach(entry=>{const m=/^(popup|widget):(\d+)x(\d+)$/.exec(entry);if(!m||!Number(m[2])||!Number(m[3]))return;
                if(m[1]==='popup'&&!played&&setting('clusterIntro',true))scene('popup',+m[2],+m[3],popup);
                if(m[1]==='widget'&&setting('clusterGauge',false))scene('widget',+m[2],+m[3],widget);
            });
        }));
        c.once('refused',(op,ref,why)=>{log('cluster-render refused '+op+': '+why);lost();});
        c.connect(); const current=c;
        // close() cancels even a pre-hello retry scheduled by the stock client.
        current.sock.once('close',()=>{if(c===current&&!done)lost();});
        watchdog=setTimeout(lost,10000);
    }catch(_){lost();}}
    connect();return {status:()=>state,stop:()=>{done=true;clearTimeout(retry);clear();try{if(c){drop(popup);drop(widget);}}finally{if(c)c.close();c=null;state='stopped';}}};
};

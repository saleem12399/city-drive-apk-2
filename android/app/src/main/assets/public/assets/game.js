"use strict";
/* ============================================================
   CITY DRIVE: MISSION X V29 — graphics stability & rendering repair
   (V28 source preserved as the backup; nothing removed — missions,
   cars, motorcycles, traffic, pedestrians, map, controls, UI intact.)
   Modules: SaveManager · AudioManager · CityWorld/RoadNetwork ·
   PlayerCar/VehiclePhysics · CameraController · TrafficManager ·
   MissionManager/Definitions · Garage/Economy · GameHUD · Loop

   V29 INSPECTION REPORT (verified in code, not guessed):
   1. TEXTURE RACE (main fault): boot() forced startWorld() after
      2800 ms even with textures pending; texMat()/facadeMats() baked
      flat fallback colours into materials and late textures were
      never applied -> roads/buildings/grass could stay flat-coloured
      for a whole session. FIXED: per-texture state tracking, world
      starts when all textures settle, and onTexReady() patches any
      already-built material (roads, facades, grass, sky dome, sea)
      in place when its texture arrives late.
   2. ANISOTROPY: textures load before the renderer exists, so they
      were stuck at a guessed 4. FIXED: real device cap applied in
      buildCity() before materials clone the textures.
   3. CONTEXT RESTORE: handler resized only. FIXED: all textures and
      materials flagged for re-upload/recompile on restore.
   4. SHADOW ACNE: normalBias 0.02 too small for the ±120 m shadow
      camera. FIXED: 0.05, bias -0.0004.
   5. FOG FIGHT: applyGfxLive() set fog.near=280 while stepWeather()
      overwrote it from a hard-coded 360 every frame. FIXED: one
      per-tier fogNearBase owned by stepWeather.
   6. VERIFIED HEALTHY (no change): all 11 JPGs exist, power-of-two;
      mountain terrain uses ONE height function for mesh + physics
      with a single -467 world offset (no double transform); road /
      sidewalk / dash / snow heights are staggered (no coplanar
      z-fighting); instanced meshes cull correctly on three r160.
   REMAINING LIMITATIONS: texture resolution stays 512px (source
   photos); exact landscape-phone raster and sustained FPS can only
   be proven on the real device.

   V30 AUDIT FIXES (game.js only; landscape HUD, missions, cars,
   motorcycles, traffic, pedestrians, controls untouched):
   F2a. Texture waiters now resolve on FAILURE too (flushTexWaiters
        with null; late registrations after a failure resolve at
        once), so no material can stay stuck waiting — its baked
        fallback colour simply stays.
   F2b. stepWeather() no longer tints map-less materials from pure
        white ROAD_BASE: it uses each material's baked texMat
        fallback colour (asphalt/sidewalk/grass/sand) until the photo
        map is actually present. A texture-less world is dark and
        coloured, never white.
   F3.  Slow-motion driving fixed: animate() simulates the frame's
        real elapsed time (cap 0.25 s) in <=0.05 s substeps, so speed
        builds at wall-clock rate at any FPS while physics keeps its
        tuned step size. boot()'s Low-graphics auto-degrade for
        small/low-memory phones reviewed and kept — it was never the
        cause; the dt clamp was.
   F5.  Cockpit headrest bar: the driver headrest sat ~6 cm dead
        ahead of the cockpit eye and filled the windshield centre.
        It is now hidden in cockpit view only (shellParts), like the
        roof/headliner; chase views keep it.
   ============================================================ */
const $=id=>document.getElementById(id);
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const fmt$=n=>"$"+Math.round(n).toLocaleString("en-US");

/* ---------------- SaveManager (versioned, validated) ---------------- */
const SAVE_KEY="citydrive_missionx_save_v1";
const CARS=[
 {id:"sedan", name:"City Sedan", price:0,     color:0x315efb, top:34, accel:13, grip:1.00, desc:"Reliable starter sedan. Balanced and easy to drive."},
 {id:"sport", name:"Falcon Sport", price:6000, color:0xd92632, top:44, accel:18, grip:1.08, desc:"Fast coupe with sharp handling. Great for races."},
 {id:"suv",   name:"Titan SUV", price:12000,  color:0x1f9d63, top:40, accel:15, grip:1.15, style:"suv", desc:"Big and tough. Shrugs off bumps, strong grip."},
 {id:"fortuner", name:"Fortuner SUV", price:0, color:0xe3e7ee, top:39, accel:14.5, grip:1.18, style:"suv", desc:"FREE choice car — big Fortuner-style SUV. Tall, tough, made for the mountain roads."},
 {id:"jeep", name:"Trail Jeep", price:0, color:0x5a6e3c, top:36, accel:15, grip:1.24, style:"jeep", desc:"FREE choice car — open-top off-road jeep. Best grip for steep mountain climbs."},
 {id:"hyper", name:"Vortex GT", price:30000,  color:0xf5b942, top:56, accel:24, grip:1.12, desc:"Top-tier supercar. Blistering speed and acceleration."}
];
const UPG_DEFS=[
 {id:"engine", name:"Engine", base:800, desc:"+8% top speed & power per level"},
 {id:"tires",  name:"Tires",  base:600, desc:"+7% grip per level"},
 {id:"brakes", name:"Brakes", base:500, desc:"+12% braking per level"}
];
function defaultSave(){return {v:1, cash:2500, totalEarned:0, level:1, missionsDone:{}, owned:["sedan","fortuner","jeep"], currentCar:"sedan",
  upgrades:{sedan:{engine:0,tires:0,brakes:0},sport:{engine:0,tires:0,brakes:0},suv:{engine:0,tires:0,brakes:0},hyper:{engine:0,tires:0,brakes:0},fortuner:{engine:0,tires:0,brakes:0},jeep:{engine:0,tires:0,brakes:0}},
  settings:{gfx:"med", volMusic:30, volEngine:60, volEnv:40, volFx:80, perfMode:"balanced", renderScale:100, camDist:100, camHeight:100, camSmooth:100, camShake:0, steerSens:100, btnSize:100, season:"normal", steerMode:"wheel"},
  rewards:{lastDaily:"", spinAt:0, videoAt:0, coinAt:0, rating:0}};}
let SAVE=defaultSave();
function loadSave(){ try{ const raw=localStorage.getItem(SAVE_KEY); if(!raw) return;
  const d=JSON.parse(raw); if(!d||d.v!==1) return; const base=defaultSave();
  if(typeof d.cash==="number"&&d.cash>=0) base.cash=d.cash;
  if(typeof d.totalEarned==="number") base.totalEarned=d.totalEarned;
  if(typeof d.level==="number") base.level=d.level;
  if(d.missionsDone&&typeof d.missionsDone==="object") base.missionsDone=d.missionsDone;
  if(Array.isArray(d.owned)&&d.owned.length) base.owned=d.owned.filter(id=>CARS.some(c=>c.id===id));
  if(!base.owned.length) base.owned=["sedan"];
  if(base.owned.includes(d.currentCar)) base.currentCar=d.currentCar;
  for(const fid of ["fortuner","jeep"]) if(!base.owned.includes(fid)) base.owned.push(fid); // free choice cars — always owned, even for older saves
  if(d.upgrades) for(const c of CARS){ const u=d.upgrades[c.id]; if(u) for(const k of ["engine","tires","brakes"]) if(typeof u[k]==="number") base.upgrades[c.id][k]=clamp(Math.floor(u[k]),0,3); }
  if(d.settings){ if(["low","med","high","ultra"].includes(d.settings.gfx)) base.settings.gfx=d.settings.gfx;
    for(const k of ["volMusic","volEngine","volEnv","volFx"]) if(typeof d.settings[k]==="number") base.settings[k]=clamp(d.settings[k],0,100);
    if(["performance","balanced","quality"].includes(d.settings.perfMode)) base.settings.perfMode=d.settings.perfMode;
    if(typeof d.settings.renderScale==="number") base.settings.renderScale=clamp(d.settings.renderScale,50,100);
    if(typeof d.settings.camDist==="number") base.settings.camDist=clamp(d.settings.camDist,80,130);
    if(typeof d.settings.camHeight==="number") base.settings.camHeight=clamp(d.settings.camHeight,70,140);
    if(typeof d.settings.camSmooth==="number") base.settings.camSmooth=clamp(d.settings.camSmooth,40,160);
    if(typeof d.settings.camShake==="number") base.settings.camShake=d.settings.camShake?1:0;
    if(typeof d.settings.steerSens==="number") base.settings.steerSens=clamp(d.settings.steerSens,50,150);
    if(typeof d.settings.btnSize==="number") base.settings.btnSize=clamp(d.settings.btnSize,80,120);
    if(d.settings.season==="winter"||d.settings.season==="normal") base.settings.season=d.settings.season;
    if(d.settings.steerMode==="wheel"||d.settings.steerMode==="arrows") base.settings.steerMode=d.settings.steerMode; }
  if(d.rewards){ if(typeof d.rewards.lastDaily==="string") base.rewards.lastDaily=d.rewards.lastDaily;
    for(const k of ["spinAt","videoAt","coinAt"]) if(typeof d.rewards[k]==="number"&&d.rewards[k]>=0) base.rewards[k]=d.rewards[k];
    if(typeof d.rewards.rating==="number") base.rewards.rating=clamp(Math.floor(d.rewards.rating),0,5); }
  SAVE=base; }catch(e){} }
function persist(){ try{ localStorage.setItem(SAVE_KEY, JSON.stringify(SAVE)); }catch(e){} }
function carDef(id){ return CARS.find(c=>c.id===id)||CARS[0]; }
function carStats(id){ const d=carDef(id), u=SAVE.upgrades[id]||{engine:0,tires:0,brakes:0};
  return { top:d.top*(1+0.08*u.engine), accel:d.accel*(1+0.08*u.engine), grip:d.grip*(1+0.07*u.tires), brake:26*(1+0.12*u.brakes) }; }
function totalMissionsDone(){ return Object.keys(SAVE.missionsDone).length; }
function addCash(n){ SAVE.cash+=n; if(n>0){ SAVE.totalEarned+=n; } SAVE.level=1+Math.floor(SAVE.totalEarned/1500); persist(); refreshMoneyUI(); }

/* ---------------- AudioManager (WebAudio, generated) ---------------- */
const AudioMan={ ctx:null, engOsc:null, engGain:null, engFilter:null, started:false,
 init(){ if(this.started) return; try{ const AC=window.AudioContext||window.webkitAudioContext; if(!AC) return;
   this.ctx=new AC(); this.started=true;
   const o=this.ctx.createOscillator(), o2=this.ctx.createOscillator(), g=this.ctx.createGain(), f=this.ctx.createBiquadFilter();
   o.type="sawtooth"; o2.type="square"; f.type="lowpass"; f.frequency.value=500; g.gain.value=0;
   o.connect(f); o2.connect(f); f.connect(g); g.connect(this.ctx.destination); o.start(); o2.start();
   this.engOsc=o; this.engOsc2=o2; this.engGain=g; this.engFilter=f; this.startMusic(); }catch(e){} },
  /* Real background music: a slow synth pad generated live (no audio file
     needed). Its gain follows the Music volume setting, so the Settings
     slider genuinely controls it. */
  startMusic(){ if(!this.ctx||this.musicGain) return; try{
    const mg=this.ctx.createGain(); mg.gain.value=(SAVE.settings.volMusic/100)*0.05;
    const mf=this.ctx.createBiquadFilter(); mf.type="lowpass"; mf.frequency.value=640;
    mf.connect(mg); mg.connect(this.ctx.destination);
    for(const f of [110,164.81,220]){ const o=this.ctx.createOscillator(); o.type="triangle"; o.frequency.value=f; o.connect(mf); o.start(); }
    const lfo=this.ctx.createOscillator(), lg=this.ctx.createGain(); lfo.frequency.value=0.07; lg.gain.value=180;
    lfo.connect(lg); lg.connect(mf.frequency); lfo.start();
    this.musicGain=mg; }catch(e){} },
  setMusicVol(){ if(this.musicGain&&this.ctx) this.musicGain.gain.setTargetAtTime((SAVE.settings.volMusic/100)*0.05, this.ctx.currentTime, 0.15); },
 resume(){ if(this.ctx&&this.ctx.state==="suspended") this.ctx.resume(); },
 setEngine(rpm01, load01){ if(!this.ctx) return; const t=this.ctx.currentTime;
   const vol=(SAVE.settings.volEngine/100)*0.10*(0.35+0.65*load01);
   this.engOsc.frequency.setTargetAtTime(55+rpm01*165, t, 0.06);
   this.engOsc2.frequency.setTargetAtTime(28+rpm01*84, t, 0.06);
   this.engFilter.frequency.setTargetAtTime(320+rpm01*900, t, 0.08);
   this.engGain.gain.setTargetAtTime(vol, t, 0.09); },
 engineOff(){ if(this.ctx) this.engGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1); if(this.ambGain) this.ambGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.15); },
 setAmbient(spd01){ if(!this.ctx) return; if(!this.ambGain){ try{ const len=2*this.ctx.sampleRate; const buf=this.ctx.createBuffer(1,len,this.ctx.sampleRate); const dd=buf.getChannelData(0); let last=0; for(let i=0;i<len;i++){ const w=Math.random()*2-1; last=(last+0.02*w)/1.02; dd[i]=last*3.2; } const src=this.ctx.createBufferSource(); src.buffer=buf; src.loop=true; const f=this.ctx.createBiquadFilter(); f.type="bandpass"; f.frequency.value=480; f.Q.value=0.6; const g=this.ctx.createGain(); g.gain.value=0; src.connect(f); f.connect(g); g.connect(this.ctx.destination); src.start(); this.ambGain=g; this.ambFilter=f; }catch(e){ return; } }
   const v=(SAVE.settings.volEnv/100)*0.05*(0.4+spd01); this.ambGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.25); if(this.ambFilter) this.ambFilter.frequency.setTargetAtTime(380+spd01*620, this.ctx.currentTime, 0.3); },
 beep(freq,dur,type,vol,when){ if(!this.ctx) return; const t=this.ctx.currentTime+(when||0);
   const o=this.ctx.createOscillator(), g=this.ctx.createGain(); o.type=type||"sine"; o.frequency.value=freq;
   g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(vol,t+0.02); g.gain.exponentialRampToValueAtTime(0.001,t+dur);
   o.connect(g); g.connect(this.ctx.destination); o.start(t); o.stop(t+dur+0.05); },
 horn(){ const v=(SAVE.settings.volFx/100)*0.16; this.beep(370,0.35,"square",v); this.beep(466,0.35,"square",v); },
 chime(ok){ const v=(SAVE.settings.volFx/100)*0.14; if(ok){ this.beep(660,0.16,"sine",v); this.beep(880,0.22,"sine",v,0.13); this.beep(1320,0.3,"sine",v,0.27); }
   else { this.beep(220,0.3,"sawtooth",v*0.7); this.beep(160,0.4,"sawtooth",v*0.7,0.22); } },
 click(){ this.beep(520,0.06,"sine",(SAVE.settings.volFx/100)*0.06); },
 bump(){ this.beep(90,0.18,"triangle",(SAVE.settings.volFx/100)*0.22); }
};

/* ---------------- City layout / RoadNetwork ---------------- */
const WORLD=300;               // playable half-extent (walls at ±300)
const ROADS_X=[-240,-160,-80,0,80,160,240];
const ROADS_Z=[-240,-160,-80,0,80,160,240];
const ROAD_W=14, LANE=3.5;
const colliders=[];            // {minX,maxX,minZ,maxZ}
function addCollider(cx,cz,hw,hd){ const c={minX:cx-hw,maxX:cx+hw,minZ:cz-hd,maxZ:cz+hd}; colliders.push(c); return c; }
let POLES=[];   // streetlight poles {x,z,i,col,st,t,ax,az}: st 0 standing · 1 falling · 2 down — breakable, see stepPoles
function circleHitsBuildings(x,z,r){ for(const c of colliders){ const nx=clamp(x,c.minX,c.maxX), nz=clamp(z,c.minZ,c.maxZ);
  const dx=x-nx, dz=z-nz; if(dx*dx+dz*dz<r*r) return {c,nx,nz}; } return null; }

/* Mission definitions */
const MISSIONS=[
 {id:"delivery", icon:"📦", name:"Package Delivery", reward:600, time:100,
  desc:"Pick up the package at the depot, then deliver it across town before time runs out.",
  steps:[{x:-80,z:80,label:"Pick up the package"},{x:160,z:-160,label:"Deliver the package"}]},
 {id:"taxi", icon:"🚕", name:"Taxi Pickup", reward:700, time:110,
  desc:"Pick up the passenger waiting downtown and drop them at their home in the suburbs.",
  steps:[{x:8,z:-72,label:"Pick up the passenger"},{x:-160,z:-160,label:"Drop off the passenger"}]},
 {id:"race", icon:"🏁", name:"Street Race", reward:1200, time:150,
  desc:"Hit every checkpoint around the city loop and cross the finish before the clock runs out.",
  steps:[{x:80,z:0,label:"Checkpoint 1"},{x:160,z:80,label:"Checkpoint 2"},{x:80,z:160,label:"Checkpoint 3"},{x:-80,z:160,label:"Checkpoint 4"},{x:-160,z:80,label:"Checkpoint 5"},{x:-80,z:0,label:"Checkpoint 6"},{x:0,z:-80,label:"Checkpoint 7"},{x:0,z:0,label:"FINISH"}]},
 {id:"escape", icon:"🚓", name:"Police Escape", reward:1000, time:90, police:true,
  desc:"A police car is chasing you! Shake it off and reach the safe zone by the beach garage.",
  steps:[{x:-160,z:160,label:"Reach the SAFE ZONE"}]},
 {id:"stunt", icon:"🛹", name:"Stunt Jump", reward:800, time:75, stunt:true,
  desc:"Hit the stunt ramp at over 60 km/h and land the jump to complete the challenge.",
  steps:[{x:0,z:160,label:"Hit the RAMP 60+ km/h"}]}
];
const RAMP={x:0,z:160,hw:5,hd:9,dir:-1}; // ramp faces -Z (drive north onto it)

/* ---------------- Game state ---------------- */
const G={ mode:"boot", paused:false, cam:"chase", time:0, orientDismissed:false, settingsFromPause:false, mapOpen:false, mapWasPaused:false,
  keys:{}, touch:{left:false,right:false,gas:false,brake:false,hand:false,wheel:0},
  selectedMission:null, mission:null, result:null };
let scene, camera, renderer, clock;
let player=null, traffic=[], police=null, marker=null, markerRing=null, passengerMesh=null;
let camPos=new THREE.Vector3(0,6,12), mmCtx=null, bigCtx=null;
const tmpV=new THREE.Vector3();

/* ---------------- Materials helpers ---------------- */
function mat(color,rough,metal){ return new THREE.MeshStandardMaterial({color:color, roughness:rough==null?0.85:rough, metalness:metal||0}); }
function box(w,h,d,color,x,y,z,rough,metal){ const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d), mat(color,rough,metal)); m.position.set(x,y,z); return m; }

/* ---------------- Photo textures (bundled in assets/, loaded locally — no network) ----------------
   V29 LOADING REPAIR: every texture's state is tracked (TEX_STATE), the
   world starts when ALL textures have settled (loaded OR failed), and —
   critically — materials created before their texture arrived register a
   waiter via onTexReady() and are PATCHED IN PLACE when the texture lands.
   The old code baked the flat fallback colour into the material at build
   time, so any texture that lost the race against the boot timeout left
   roads / buildings / grass as flat placeholder colours for the whole
   session. That can no longer happen. */
const TEX={};
const TEX_STATE={};                 // key -> "loading" | "ready" | "failed"
const TEX_WAITERS={};               // key -> [fn(texture)] late-material patchers
let texPending=0, texSettled=0, texTotal=0, cityBuilt=false;
/* V30 (F2a): waiters now resolve on FAILURE too. flushTexWaiters(key, tex)
   runs every registered waiter exactly once — with the texture on success,
   or with null on failure, so the waiter keeps its baked fallback colour
   (already set at creation) instead of staying stuck waiting forever.
   A waiter registered AFTER the failure resolves immediately with null. */
function flushTexWaiters(key, t){ const w=TEX_WAITERS[key]; if(w){ delete TEX_WAITERS[key]; for(const fn of w){ try{ fn(t); }catch(e){ console.warn("[V29] Late texture patch failed:",key,e); } } } }
function onTexReady(key, fn){ if(TEX[key]){ fn(TEX[key]); }
  else if(TEX_STATE[key]==="failed"){ try{ fn(null); }catch(e){} }
  else { (TEX_WAITERS[key]=TEX_WAITERS[key]||[]).push(fn); } }
function loadTex(key,url){ texPending++; texTotal++; TEX_STATE[key]="loading";
  const img=new Image();
  const done=()=>{ texPending--; texSettled++;
    const lf=$("loadFill"); if(lf&&!worldReady) lf.style.width=Math.round(20+45*(texSettled/Math.max(1,texTotal)))+"%";
    if(texPending<=0&&!cityBuilt){ cityBuilt=true; startWorld(); } };
  img.onload=()=>{ try{ const t=new THREE.Texture(img); t.needsUpdate=true;
    t.wrapS=t.wrapT=THREE.RepeatWrapping;
    t.anisotropy=(typeof G!=="undefined"&&G.maxAniso)?G.maxAniso:Math.min(8, renderer&&renderer.capabilities?renderer.capabilities.getMaxAnisotropy():4);
    if(THREE.SRGBColorSpace) t.colorSpace=THREE.SRGBColorSpace; TEX[key]=t; TEX_STATE[key]="ready";
    flushTexWaiters(key, t);
  }catch(e){ TEX_STATE[key]="failed"; console.warn("[V29] Texture decode failed:",url,e); flushTexWaiters(key, null); } done(); };
  img.onerror=()=>{ TEX_STATE[key]="failed"; console.warn("[V29] Texture failed to load:",url); flushTexWaiters(key, null); done(); };
  img.src=url; }
function loadAllTextures(){
  loadTex("facadeA","assets/facade-a.jpg"); loadTex("facadeB","assets/facade-b.jpg");
  loadTex("brick","assets/facade-brick.jpg"); loadTex("glass","assets/facade-glass.jpg");
  loadTex("office","assets/facade-office.jpg");
  loadTex("asphalt","assets/asphalt.jpg"); loadTex("sidewalk","assets/sidewalk.jpg");
  loadTex("grass","assets/grass.jpg"); loadTex("sand","assets/sand.jpg");
  loadTex("water","assets/water.jpg"); loadTex("sky","assets/sky.jpg");
}
function texMat(key,fallback,rough,metal,rx,ry){
  const m=new THREE.MeshStandardMaterial({roughness:rough==null?0.9:rough, metalness:metal||0});
  m.userData.fbColor=new THREE.Color(fallback); // V30 (F2b): baked fallback kept on the material — stepWeather tints from THIS, never pure white, while the photo map is missing
  const apply=t=>{ const c=t.clone(); c.needsUpdate=true; c.repeat.set(rx||1,ry||1); m.map=c; m.color.setHex(0xffffff); m.needsUpdate=true; };
  if(TEX[key]) apply(TEX[key]);
  else { m.color.setHex(fallback); onTexReady(key, t=>{ if(t) apply(t); }); }  // V29: patch the photo in when it arrives; V30: on failure (t=null) the fallback colour above simply stays
  return m;
}
/* real-world size (metres) one facade photo tile covers, per texture */
const FACADE_SCALE={ facadeA:{tw:7,th:9.5}, facadeB:{tw:8,th:10}, brick:{tw:9,th:12}, glass:{tw:21,th:48}, office:{tw:18,th:39} };
const facadeMatsCache={};
function facadeMats(key,fx,fy,tint){
  const ck=key+"|"+fx+"|"+fy+"|"+tint;
  if(facadeMatsCache[ck]) return facadeMatsCache[ck];
  let side;
  if(TEX[key]){ const t=TEX[key].clone(); t.needsUpdate=true; t.repeat.set(fx,fy);
    side=new THREE.MeshStandardMaterial({map:t, color:tint, roughness:0.92, metalness:0.03}); }
  else { side=mat(tint,0.9,0.03);
    onTexReady(key, t=>{ if(!t) return; const c=t.clone(); c.needsUpdate=true; c.repeat.set(fx,fy); side.map=c; side.needsUpdate=true; }); }  // V29 late patch (tint kept); V30: failure leaves the tint fallback
  const roof=mat(0x3f444c,0.97);
  const arr=[side,side,roof,roof,side,side];
  facadeMatsCache[ck]=arr; return arr;
}

/* ---------------- CityWorld ---------------- */
function buildCity(){
  scene=new THREE.Scene();
  scene.background=new THREE.Color(0x9fc8ec);
  // Fog pushed FAR out: the old 150–560 range washed the whole mountain zone
  // (z −300…−600) and distant blocks into flat white/grey — the "broken,
  // missing-texture" look in gameplay screenshots. Near haze only, so roads,
  // buildings and the summit stay textured and readable at distance.
  scene.fog=new THREE.Fog(0xc6daee, 360, 1180);
  if(TEX.sky){ G.skyMat=new THREE.MeshBasicMaterial({map:TEX.sky, side:THREE.BackSide, fog:false});
    const skyDome=new THREE.Mesh(new THREE.SphereGeometry(760,24,14), G.skyMat);
    scene.add(skyDome); }
  else onTexReady("sky", ()=>{ if(!scene||G.skyMat||!TEX.sky) return;   // V29: sky photo arrived after the build — add the dome now; V30: on failure keep the plain sky-blue background, never a white dome
    G.skyMat=new THREE.MeshBasicMaterial({map:TEX.sky, side:THREE.BackSide, fog:false});
    scene.add(new THREE.Mesh(new THREE.SphereGeometry(760,24,14), G.skyMat)); });
  // Near plane 0.05 — v25 K1 ROOT CAUSE, proven by probe bisection: the old
  // 0.42 near plane CLIPPED the cockpit's own floor pan. The pan's top face
  // passes within ~0.36 m of the driver eye (it runs under and behind the
  // seat), so at 0.42 the pan's near region was cut away and the coloured
  // body top showed through the hole as a solid band across the bottom of
  // the cockpit — the "blue flood" that flickered with the FOV lerp
  // (v24 audit act-009 dark -> act-010 solid blue). At 0.05 the pan renders
  // whole and the band is gone (verified in consecutive probe frames).
  camera=new THREE.PerspectiveCamera(66, Math.max(2,innerWidth)/Math.max(2,innerHeight), 0.05, 1200);

  const gfx=SAVE.settings.gfx;
  try{
    renderer=new THREE.WebGLRenderer({antialias: gfx!=="low", powerPreference:"high-performance"});
  }catch(e1){
    // Some Android WebViews refuse a context with antialias / high-performance
    // hints — retry once with the safest possible options instead of dying.
    renderer=new THREE.WebGLRenderer({antialias:false, powerPreference:"default", failIfMajorPerformanceCaveat:false});
    G.gfxFallback=true;
  }
  // V29: textures load BEFORE the renderer exists, so they were created
  // with a guessed anisotropy of 4. Now that the real cap is known, raise
  // every already-loaded texture BEFORE buildRoads/buildBlocks clone them
  // into materials (clones copy the value at clone time).
  G.maxAniso=Math.min(8, renderer.capabilities.getMaxAnisotropy());
  for(const k in TEX) TEX[k].anisotropy=G.maxAniso;
  renderer.setPixelRatio(G.gfxFallback? 1 : Math.min(devicePixelRatio||1, gfx==="high"?2:(gfx==="med"?1.5:1)));
  if(THREE.SRGBColorSpace) renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.toneMapping=THREE.ACESFilmicToneMapping; renderer.toneMappingExposure=1.06;
  renderer.setSize(Math.max(2,innerWidth), Math.max(2,innerHeight));
  if(gfx!=="low"&&!G.gfxFallback){ renderer.shadowMap.enabled=true; renderer.shadowMap.type=THREE.PCFSoftShadowMap; }
  $("game").appendChild(renderer.domElement);
  // Fullscreen flips on Android can drop the WebGL context; without preventDefault
  // the canvas stays black forever. Allow the browser to restore it and re-size.
  let ctxLostTimer=null;
  renderer.domElement.addEventListener("webglcontextlost",e=>{ e.preventDefault();
    // Brief losses restore themselves; only a loss that stays lost becomes
    // a visible, recoverable failure instead of a silent black screen.
    if(ctxLostTimer) clearTimeout(ctxLostTimer);
    ctxLostTimer=setTimeout(()=>{ gfxFail(); }, 1500); });
  renderer.domElement.addEventListener("webglcontextrestored",()=>{ if(ctxLostTimer){ clearTimeout(ctxLostTimer); ctxLostTimer=null; }
    if(gfxFailed){ gfxFailed=false; $("splash").classList.add("hidden"); }
    // V29: after a restore, force every texture and material to re-upload /
    // recompile — without this, some Android drivers come back with black
    // or missing textures even though the context itself recovered.
    try{ for(const k in TEX) TEX[k].needsUpdate=true;
      if(scene) scene.traverse(o=>{ if(o.material) o.material.needsUpdate=true; }); }catch(e){}
    try{ if(innerWidth>1&&innerHeight>1) renderer.setSize(innerWidth,innerHeight); }catch(e){} });

  const hemi=new THREE.HemisphereLight(0xcfe6ff, 0x54604a, 0.95); scene.add(hemi); G.hemi=hemi;
  const sun=new THREE.DirectionalLight(0xfff2d8, 1.6); sun.position.set(90,140,60);
  if(gfx!=="low"){ sun.castShadow=true; const sm=(gfx==="high"||gfx==="ultra")?2048:1024; sun.shadow.mapSize.set(sm,sm);
    sun.shadow.camera.left=-120; sun.shadow.camera.right=120; sun.shadow.camera.top=120; sun.shadow.camera.bottom=-120; sun.shadow.camera.far=460; sun.shadow.bias=-0.0004; sun.shadow.normalBias=0.05; } // V29: normalBias 0.02 was too small for a ±120 m shadow camera — road/building shadow acne (striped flicker) at glancing sun angles; 0.05 kills the acne without visible peter-panning at this scale
  scene.add(sun); scene.add(sun.target); G.sun=sun;

  // Ground (grass base)
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(680,680), texMat("grass",0x5d8a4c,1,0,48,48)); ground.rotation.x=-Math.PI/2; ground.receiveShadow=true; scene.add(ground);
  G.grassMat=ground.material;
  // Winter snow blanket over the ground (opacity driven by the season — stepWeather)
  G.snowGroundMat=new THREE.MeshStandardMaterial({color:0xe9eff5, roughness:1, transparent:true, opacity:0, depthWrite:false});
  const snowGround=new THREE.Mesh(new THREE.PlaneGeometry(680,680), G.snowGroundMat); snowGround.rotation.x=-Math.PI/2; snowGround.position.y=0.025; scene.add(snowGround);
  // Beach sand (south strip)
  const sand=new THREE.Mesh(new THREE.PlaneGeometry(680,64), texMat("sand",0xe6cf9a,1,0,48,5)); sand.rotation.x=-Math.PI/2; sand.position.set(0,0.045,268); sand.receiveShadow=true; scene.add(sand);
  G.sandMat=sand.material;
  // Sea (photo water, slowly scrolling in the main loop)
  const seaMat=new THREE.MeshStandardMaterial({color:0x2e7fc2, roughness:0.18, metalness:0.25});
  if(TEX.water){ const wt=TEX.water.clone(); wt.needsUpdate=true; wt.repeat.set(30,3); seaMat.map=wt; seaMat.color.setHex(0xffffff); G.waterTex=wt; }
  else onTexReady("water", t=>{ if(!t||!G.sea) return; const wt=t.clone(); wt.needsUpdate=true; wt.repeat.set(30,3);   // V29 late patch; V30: failure keeps the flat sea-blue material
    G.sea.material.map=wt; G.sea.material.color.setHex(0xffffff); G.sea.material.needsUpdate=true; G.waterTex=wt; });
  const sea=new THREE.Mesh(new THREE.PlaneGeometry(680,60), seaMat);
  sea.rotation.x=-Math.PI/2; sea.position.set(0,-0.15,326); scene.add(sea); G.sea=sea;
  // Foam line where the water meets the sand
  const foam=new THREE.Mesh(new THREE.PlaneGeometry(680,3), new THREE.MeshBasicMaterial({color:0xffffff, transparent:true, opacity:0.5, depthWrite:false}));
  foam.rotation.x=-Math.PI/2; foam.position.set(0,0.08,297); scene.add(foam); G.foam=foam;

  buildRoads(); buildBlocks(); buildLandmarks(); buildTreesAndLights(); buildMountain(); buildPeds();
}

/* ---------------- Menu garage (reference main-menu backdrop) ----------------
   A small enclosed garage built far below the city (never seen in play).
   During the menus the player's own car — the selected sedan / Fortuner /
   jeep in its real colour — is parked inside it on a slow turntable:
   shutter door behind-left, shelves with tyres and boxes on the right,
   strip lights overhead, like the reference photo. Entering play re-syncs
   the mesh to its physics position on the very next frame. */
const GARAGE_Y=-80;
let garageBuilt=false;
function buildGarage(){
  if(garageBuilt||!scene) return; garageBuilt=true;
  const G0=new THREE.Group(); G0.position.set(0,GARAGE_Y,0); scene.add(G0);
  const wallM=mat(0x232a33,0.95,0.05), darkM=mat(0x14171c,0.95,0.02);
  const floor=new THREE.Mesh(new THREE.BoxGeometry(26,0.2,18), mat(0x1b1f26,0.9,0.05)); floor.position.y=-0.1; G0.add(floor);
  const ceil=new THREE.Mesh(new THREE.BoxGeometry(26,0.2,18), darkM); ceil.position.y=4.4; G0.add(ceil);
  const back=new THREE.Mesh(new THREE.BoxGeometry(26,4.4,0.2), wallM); back.position.set(0,2.2,-9); G0.add(back);
  const front=new THREE.Mesh(new THREE.BoxGeometry(26,4.4,0.2), wallM); front.position.set(0,2.2,9); G0.add(front);
  const left=new THREE.Mesh(new THREE.BoxGeometry(0.2,4.4,18), wallM); left.position.set(-13,2.2,0); G0.add(left);
  const right=new THREE.Mesh(new THREE.BoxGeometry(0.2,4.4,18), wallM); right.position.set(13,2.2,0); G0.add(right);
  // shutter door on the back wall (ribbed)
  const shut=new THREE.Mesh(new THREE.BoxGeometry(7,3.6,0.12), mat(0x39424e,0.6,0.5)); shut.position.set(-6.5,1.8,-8.85); G0.add(shut);
  for(let i=0;i<8;i++){ const rib=new THREE.Mesh(new THREE.BoxGeometry(7,0.05,0.03), mat(0x22282f,0.6,0.4)); rib.position.set(-6.5,0.35+i*0.42,-8.77); G0.add(rib); }
  // ceiling strip lights + practical lights
  for(const lx of [-6,0,6]){ const strip=new THREE.Mesh(new THREE.BoxGeometry(3.6,0.06,0.3), new THREE.MeshBasicMaterial({color:0xcfe8ff})); strip.position.set(lx,4.28,-1); G0.add(strip); }
  const pl=new THREE.PointLight(0xbfd9ff, 60, 32, 1.6); pl.position.set(0,3.9,1.5); G0.add(pl);
  const pl2=new THREE.PointLight(0xffd9a0, 25, 18, 1.8); pl2.position.set(7,2.6,-5); G0.add(pl2);
  // shelves on the right: uprights, boards, tyres, crates
  const shelfM=mat(0x2c3646,0.7,0.4);
  for(const sx of [8.6,11.6]) for(const sz of [-5.5,-1.5]){ const up=new THREE.Mesh(new THREE.BoxGeometry(0.12,3.4,0.12), shelfM); up.position.set(sx,1.7,sz); G0.add(up); }
  for(const sy of [0.7,1.7,2.7]){ const bd=new THREE.Mesh(new THREE.BoxGeometry(3.4,0.08,4.4), shelfM); bd.position.set(10.1,sy,-3.5); G0.add(bd); }
  const tyreM=mat(0x0c0d10,0.95,0);
  for(const tp of [[9.3,0.95,-4.6],[10.1,0.95,-4.6],[9.7,0.95,-2.6],[10.6,1.95,-4.4],[9.4,2.95,-3.2]]){
    const ty=new THREE.Mesh(new THREE.TorusGeometry(0.26,0.11,8,18), tyreM); ty.position.set(tp[0],tp[1],tp[2]); G0.add(ty); }
  const crateM=mat(0x4a3b28,0.9,0), crate2M=mat(0x37424e,0.85,0.1);
  for(const cp of [[11,0.4,-2.2,crateM],[9,1.1,-5.2,crate2M],[10.8,2.1,-5,crateM],[-10.5,0.4,3.5,crate2M],[-10.5,1.2,3.5,crateM],[5.5,0.4,6.8,crateM]]){
    const cr=new THREE.Mesh(new THREE.BoxGeometry(0.8,0.8,0.8), cp[3]); cr.position.set(cp[0],cp[1],cp[2]); G0.add(cr); }
  // tool cabinet + workbench on the left
  const cab=new THREE.Mesh(new THREE.BoxGeometry(1.1,1.9,0.5), mat(0x8c2323,0.5,0.4)); cab.position.set(-11.5,0.95,-3); G0.add(cab);
  const bench=new THREE.Mesh(new THREE.BoxGeometry(3,0.1,0.9), mat(0x54432c,0.85,0)); bench.position.set(-11.3,0.95,1.5); G0.add(bench);
  for(const bx of [-12.6,-10]){ const leg=new THREE.Mesh(new THREE.BoxGeometry(0.1,0.9,0.8), darkM); leg.position.set(bx,0.45,1.5); G0.add(leg); }
  // parking bay lines under the car
  const lineM=new THREE.MeshBasicMaterial({color:0x8a94a6});
  for(const lx of [-2.2,2.2]){ const ln=new THREE.Mesh(new THREE.BoxGeometry(0.09,0.012,5.6), lineM); ln.position.set(lx,0.006,0); G0.add(ln); }
}
function buildRoads(){
  const roadMat=texMat("asphalt",0x2e3238,0.96,0,64,1), roadMatV=texMat("asphalt",0x2e3238,0.96,0,1,64),
        sideMat=texMat("sidewalk",0x9aa0a6,0.92,0,80,1), sideMatV=texMat("sidewalk",0x9aa0a6,0.92,0,1,80),
        lineMat=new THREE.MeshBasicMaterial({color:0xf5d76e}), whiteMat=new THREE.MeshBasicMaterial({color:0xe8ecf2});
  G.roadMats=[roadMat,roadMatV]; G.sideMats=[sideMat,sideMatV];
  G.roadSnowMat=new THREE.MeshStandardMaterial({color:0xe9eff5, roughness:1, transparent:true, opacity:0, depthWrite:false});
  const dashGeoH=new THREE.BoxGeometry(3,0.02,0.35), dashGeoV=new THREE.BoxGeometry(0.35,0.02,3);
  const dashesH=new THREE.InstancedMesh(dashGeoH, lineMat, 400), dashesV=new THREE.InstancedMesh(dashGeoV, lineMat, 400);
  let ih=0, iv=0; const m4=new THREE.Matrix4();
  for(const z of ROADS_Z){
    const r=new THREE.Mesh(new THREE.PlaneGeometry(640,ROAD_W), roadMat); r.rotation.x=-Math.PI/2; r.position.set(0,0.04,z); r.receiveShadow=true; scene.add(r);
    for(const s of [-1,1]){ const sw=new THREE.Mesh(new THREE.PlaneGeometry(640,2.2), sideMat); sw.rotation.x=-Math.PI/2; sw.position.set(0,0.085,z+s*(ROAD_W/2+1.1)); scene.add(sw); }
    for(let x=-312;x<=312;x+=9){ if(ROADS_X.some(rx=>Math.abs(x-rx)<11)) continue; if(ih<400){ m4.makeTranslation(x,0.115,z); dashesH.setMatrixAt(ih++,m4); } }
  }
  for(const x of ROADS_X){
    const r=new THREE.Mesh(new THREE.PlaneGeometry(ROAD_W,640), roadMatV); r.rotation.x=-Math.PI/2; r.position.set(x,0.06,0); r.receiveShadow=true; scene.add(r);
    for(const s of [-1,1]){ const sw=new THREE.Mesh(new THREE.PlaneGeometry(2.2,640), sideMatV); sw.rotation.x=-Math.PI/2; sw.position.set(x+s*(ROAD_W/2+1.1),0.085,0); scene.add(sw); }
    for(let z=-312;z<=312;z+=9){ if(ROADS_Z.some(rz=>Math.abs(z-rz)<11)) continue; if(iv<400){ m4.makeTranslation(x,0.115,z); dashesV.setMatrixAt(iv++,m4); } }
  }
  dashesH.count=ih; dashesV.count=iv; scene.add(dashesH); scene.add(dashesV);
  // winter snow lying on the roads (one shared material; opacity driven by stepWeather)
  for(const z of ROADS_Z){ const sp=new THREE.Mesh(new THREE.PlaneGeometry(640,ROAD_W), G.roadSnowMat); sp.rotation.x=-Math.PI/2; sp.position.set(0,0.075,z); scene.add(sp); }
  for(const x of ROADS_X){ const sp=new THREE.Mesh(new THREE.PlaneGeometry(ROAD_W,640), G.roadSnowMat); sp.rotation.x=-Math.PI/2; sp.position.set(x,0.095,0); scene.add(sp); }
  // crosswalks at intersections
  for(const x of ROADS_X) for(const z of ROADS_Z){ for(let i=-2;i<=2;i++){ if(i===0) continue;
    const s1=new THREE.Mesh(new THREE.BoxGeometry(0.8,0.02,4.4), whiteMat); s1.position.set(x+i*1.7,0.10,z-8.6); scene.add(s1);
    const s2=new THREE.Mesh(new THREE.BoxGeometry(0.8,0.02,4.4), whiteMat); s2.position.set(x+i*1.7,0.10,z+8.6); scene.add(s2);
    const s3=new THREE.Mesh(new THREE.BoxGeometry(4.4,0.02,0.8), whiteMat); s3.position.set(x-8.6,0.10,z+i*1.7); scene.add(s3);
    const s4=new THREE.Mesh(new THREE.BoxGeometry(4.4,0.02,0.8), whiteMat); s4.position.set(x+8.6,0.10,z+i*1.7); scene.add(s4); } }
  // perimeter walls (visible, not invisible)
  const wallMat=texMat("sidewalk",0x707880,0.95,0,110,1);
  // north wall is split in two: the gap at x -9..9 is the MOUNTAIN GATE —
  // the middle road (x=0) drives straight out of the city to the mountains
  for(const [w,d,x,z] of [[311,3,-164.5,-302],[311,3,164.5,-302],[640,3,0,302],[3,640,-302,0],[3,640,302,0]]){
    const wall=new THREE.Mesh(new THREE.BoxGeometry(w,5,d), wallMat); wall.position.set(x,2.5,z); wall.castShadow=false; scene.add(wall); }
  addCollider(-164.5,-302,155.5,2); addCollider(164.5,-302,155.5,2); addCollider(0,302,320,2); addCollider(-302,0,2,320); addCollider(302,0,2,320);
}

function buildBlocks(){
  let seed=7; const rnd=()=>{ seed=(seed*16807)%2147483647; return seed/2147483647; };
  const pick=a=>a[Math.floor(rnd()*a.length)];
  const resKeys=["facadeA","facadeB","brick"], dtKeys=["glass","office","office"];
  const tints=[0xffffff,0xffffff,0xf7ecd9,0xe3ecf7,0xf3e2d3];
  const balc=[], rails=[], acs=[], tanks=[], ants=[], roofboxes=[];
  for(let bi=0;bi<6;bi++) for(let bj=0;bj<6;bj++){
    const cx=-200+bi*80, cz=-200+bj*80;
    const downtown=(bi>=2&&bi<=3&&bj>=2&&bj<=3);
    for(let sx=-1;sx<=1;sx++) for(let sz=-1;sz<=1;sz++){
      if(rnd()<0.14) continue; // empty lot / parking
      const px=cx+sx*22+(rnd()*4-2), pz=cz+sz*22+(rnd()*4-2);
      const w=13+rnd()*5, d=13+rnd()*5;
      const h=downtown? 26+rnd()*38 : 7+rnd()*11;
      const key=pick(downtown?dtKeys:resKeys), fs=FACADE_SCALE[key];
      const fx=Math.max(1,Math.round(w/fs.tw)), fy=Math.max(1,Math.round(h/fs.th));
      const b=new THREE.Mesh(new THREE.BoxGeometry(w,h,d), facadeMats(key,fx,fy,pick(tints)));
      b.position.set(px,h/2,pz); b.castShadow=true; b.receiveShadow=true; scene.add(b);
      const lip=box(w+0.35,0.35,d+0.35,0x555b63,px,h+0.15,pz,0.95); scene.add(lip); // parapet lip
      // rooftop details: water tank, antenna, plant/AC boxes
      if(rnd()<0.8) tanks.push([px+(rnd()-0.5)*w*0.5, h+1.05, pz+(rnd()-0.5)*d*0.5, 0.8+rnd()*0.5]);
      if(rnd()<0.55) ants.push([px+(rnd()-0.5)*w*0.6, h+1.45, pz+(rnd()-0.5)*d*0.6]);
      if(rnd()<0.7) roofboxes.push([px+(rnd()-0.5)*w*0.55, h+0.45, pz+(rnd()-0.5)*d*0.55, 1+rnd()*1.6]);
      if(!downtown){
        // real balconies (slab + railing) and wall AC units on both street faces
        const floors=Math.max(1,Math.floor((h-3.2)/3));
        for(let f=0;f<floors;f++){ const y=2.4+f*3;
          for(const s of [-1,1]){ if(rnd()<0.45) continue;
            const bx=px+(rnd()-0.5)*Math.max(0,w-5.5);
            balc.push([bx,y,pz+s*(d/2+0.5)]); rails.push([bx,y+0.52,pz+s*(d/2+0.98)]);
            if(rnd()<0.5) acs.push([bx+1.7, y-0.75, pz+s*(d/2+0.18)]);
          }
          if(rnd()<0.4) acs.push([px+(rnd()-0.5)*w*0.6, 1.7+f*3, pz+(rnd()<0.5?-1:1)*(d/2+0.18)]);
        }
      } else {
        for(let i=0;i<3;i++) if(rnd()<0.6) acs.push([px+(rnd()-0.5)*w*0.7, 3+rnd()*Math.max(2,h-5), pz+(rnd()<0.5?-1:1)*(d/2+0.18)]);
      }
      addCollider(px,pz,w/2+0.3,d/2+0.3);
    }
  }
  // one InstancedMesh per detail type — hundreds of details, a handful of draw calls
  const dummy=new THREE.Object3D();
  function inst(geo,material,list,useScale){
    if(!list.length) return;
    const im=new THREE.InstancedMesh(geo,material,list.length);
    list.forEach((p,i)=>{ dummy.position.set(p[0],p[1],p[2]); dummy.rotation.set(0,0,0);
      const s=useScale?(p[3]||1):1; dummy.scale.set(s,s,s); dummy.updateMatrix(); im.setMatrixAt(i,dummy.matrix); });
    im.castShadow=true; scene.add(im);
  }
  inst(new THREE.BoxGeometry(2.6,0.18,1.05), mat(0xb9bec6,0.9), balc,false);            // balcony slabs
  inst(new THREE.BoxGeometry(2.6,0.95,0.07), mat(0x3d454e,0.6,0.5), rails,false);        // balcony railings
  inst(new THREE.BoxGeometry(0.85,0.62,0.4), mat(0xd6dbe2,0.7,0.3), acs,false);          // AC units
  inst(new THREE.CylinderGeometry(0.95,0.95,1.6,10), mat(0x274b63,0.8,0.1), tanks,true);// roof water tanks
  inst(new THREE.CylinderGeometry(0.05,0.05,2.6,5), mat(0x22262c,0.6,0.6), ants,false); // antennas
  inst(new THREE.BoxGeometry(1.6,0.9,1.2), mat(0x8b939e,0.85,0.2), roofboxes,true);      // rooftop plant boxes
}

function buildLandmarks(){
  function sign(text,x,y,z,color){ const c=document.createElement("canvas"); c.width=512; c.height=128; const g=c.getContext("2d");
    g.fillStyle="#101a30"; g.fillRect(0,0,512,128); g.strokeStyle=color||"#5b83ff"; g.lineWidth=8; g.strokeRect(6,6,500,116);
    g.fillStyle="#ffffff"; g.font="900 52px Arial"; g.textAlign="center"; g.textBaseline="middle"; g.fillText(text,256,66);
    const t=new THREE.CanvasTexture(c); const m=new THREE.Mesh(new THREE.PlaneGeometry(11,2.75), new THREE.MeshBasicMaterial({map:t}));
    m.position.set(x,y,z); return m; }
  // GARAGE (SW block, by the beach)
  const gar=new THREE.Mesh(new THREE.BoxGeometry(26,7,18), facadeMats("office",2,1,0xa9c4f5)); gar.position.set(-120,3.5,120); gar.castShadow=true; scene.add(gar);
  scene.add(box(27,0.6,19,0x22305a,-120,7.3,120));
  const gs=sign("GARAGE",-120,5.6,110.8); scene.add(gs);
  addCollider(-120,120,13.5,9.5);
  const pad=new THREE.Mesh(new THREE.PlaneGeometry(34,20), texMat("asphalt",0x3a3f46,0.96,0,4,2)); pad.rotation.x=-Math.PI/2; pad.position.set(-120,0.05,104); pad.receiveShadow=true; scene.add(pad);
  // GAS STATION (NE)
  const canopy=box(18,0.7,12,0xe8ecf2,120,5.4,-120,0.6,0.2); canopy.castShadow=true; scene.add(canopy);
  for(const [px,pz] of [[113,-125],[127,-125],[113,-115],[127,-115]]){ scene.add(box(0.7,5.4,0.7,0xb03030,px,2.7,pz)); addCollider(px,pz,0.7,0.7); }
  for(const [px,pz] of [[117,-120],[123,-120]]){ const pump=box(1.2,1.7,0.8,0xd92632,px,0.85,pz,0.5,0.3); pump.castShadow=true; scene.add(pump); addCollider(px,pz,0.9,0.7); }
  const shop=new THREE.Mesh(new THREE.BoxGeometry(14,4.5,8), facadeMats("facadeB",2,1,0xffffff)); shop.position.set(120,2.25,-133); shop.castShadow=true; scene.add(shop); addCollider(120,-133,7.5,4.5);
  const fs=sign("GAS • 24H",120,3.4,-128.8); scene.add(fs);
  // DEPOT (package pickup)
  const dep=new THREE.Mesh(new THREE.BoxGeometry(20,6,14), facadeMats("brick",2,1,0xf2c184)); dep.position.set(-80,3,96); dep.castShadow=true; scene.add(dep);
  const ds=sign("DEPOT",-80,4.2,88.8); scene.add(ds); addCollider(-80,96,10.5,7.5);
  // STUNT RAMP at (0,160), wedge sloping up toward -Z. The wedge MUST sit
  // centred on x=0 (spans x -5..5, z 151..169, top edge 4.2 high at z=151):
  // the driving physics in stepPlayer uses exactly these numbers. An earlier
  // build placed the mesh at x=5..15 while physics expected x=-5..5, so the
  // car drove straight THROUGH the visible ramp and never jumped.
  const rampShape=new THREE.Shape(); rampShape.moveTo(0,0); rampShape.lineTo(18,0); rampShape.lineTo(18,4.2); rampShape.lineTo(0,0);
  const rampGeo=new THREE.ExtrudeGeometry(rampShape,{depth:10,bevelEnabled:false});
  const ramp=new THREE.Mesh(rampGeo, mat(0xe07820,0.7,0.1)); ramp.rotation.y=Math.PI/2; ramp.position.set(-5,0,169); ramp.castShadow=true; scene.add(ramp);
  // bright guide rails along both slope edges + chevron arrows painted on the
  // approach road, so the jump is easy to spot and line up from far away
  for(const sx of [-5.25,5.25]){ const rail=box(0.35,0.35,18.6,0xffd23c,sx,2.3,160,0.5,0.2); rail.rotation.x=0.2293; scene.add(rail); }
  const arrowMat=new THREE.MeshBasicMaterial({color:0xffd23c});
  const aShape=new THREE.Shape(); aShape.moveTo(-1.7,0); aShape.lineTo(1.7,0); aShape.lineTo(0,2.8); aShape.lineTo(-1.7,0);
  for(const az of [184,196,208]){ const ar=new THREE.Mesh(new THREE.ShapeGeometry(aShape), arrowMat); ar.rotation.x=-Math.PI/2; ar.position.set(0,0.09,az); scene.add(ar); }
  const rs=sign("STUNT RAMP",0,6.5,178); rs.rotation.y=Math.PI; scene.add(rs);
  // PARKING LOT (SE)
  const lot=new THREE.Mesh(new THREE.PlaneGeometry(46,34), texMat("asphalt",0x33373d,0.96,0,5,4)); lot.rotation.x=-Math.PI/2; lot.position.set(120,0.045,120); lot.receiveShadow=true; scene.add(lot);
  const lineM=new THREE.MeshBasicMaterial({color:0xd8dee8});
  for(let i=0;i<6;i++){ const l=new THREE.Mesh(new THREE.BoxGeometry(0.25,0.02,9), lineM); l.position.set(102+i*7.4,0.07,112); scene.add(l); }
  const ps=sign("PARKING",120,4.5,102.5); scene.add(ps);
  // BRIDGE over the south road gap feel — decorative arch on highway (east edge)
  const arch=box(3,1.6,34,0x8a939e,238,9,-0,0.7,0.2); scene.add(arch);
  for(const zz of [-15,15]){ scene.add(box(3,9,1.6,0x8a939e,238,4.5,zz,0.7,0.2)); addCollider(238,zz,1.8,1.2); }
  const bs=sign("CITY DRIVE BRIDGE",238,11.5,0); bs.rotation.y=-Math.PI/2; scene.add(bs);
}

function buildTreesAndLights(){
  const trunkG=new THREE.CylinderGeometry(0.22,0.3,1.6,6), folG=new THREE.ConeGeometry(1.7,3.6,7);
  const trunkM=mat(0x6b4a2f,1), folM=mat(0x3e7d3a,1), folM2=mat(0x4c8a3f,1);
  const spots=[];
  for(let bi=0;bi<4;bi++) for(let bj=0;bj<4;bj++){ const cx=-120+bi*80, cz=-120+bj*80;
    spots.push([cx-26,cz-26],[cx+26,cz-26],[cx-26,cz+26],[cx+26,cz+26]); }
  spots.push([-40,236],[40,236],[-120,236],[120,236],[0,236],[-200,236],[200,236]);
  let seed=31; const rnd=()=>{ seed=(seed*16807)%2147483647; return seed/2147483647; };
  const trunks=new THREE.InstancedMesh(trunkG,trunkM,spots.length);
  const folsA=[], folsB=[];
  spots.forEach((s,i)=>{ (i%2? folsB:folsA).push([s[0],s[1],0.85+rnd()*0.45]); });
  const fols=new THREE.InstancedMesh(folG,folM,folsA.length), fols2=new THREE.InstancedMesh(folG,folM2,folsB.length);
  const m4=new THREE.Matrix4();
  spots.forEach((s,i)=>{ m4.identity(); m4.setPosition(s[0],0.8,s[1]); trunks.setMatrixAt(i,m4); addCollider(s[0],s[1],0.55,0.55); });
  const fillFol=(im,list)=>{ list.forEach((s,i)=>{ m4.makeScale(s[2],s[2],s[2]); m4.setPosition(s[0],1.6+1.8*s[2],s[1]); im.setMatrixAt(i,m4); }); im.castShadow=true; scene.add(im); };
  fillFol(fols,folsA); fillFol(fols2,folsB);
  scene.add(trunks);
  // palm trees along the beach
  const palmTrunkG=new THREE.CylinderGeometry(0.14,0.24,5.4,7), palmFolG=new THREE.SphereGeometry(2.1,8,6);
  const palmTrunkM=mat(0x8a6a48,1), palmFolM=mat(0x3f8a3d,1);
  const palmSpots=[];
  for(let x=-264;x<=264;x+=44) palmSpots.push([x+(rnd()*10-5), 243+(rnd()*6-3)]);
  palmSpots.push([-88,254],[96,255],[8,253]);
  const pt=new THREE.InstancedMesh(palmTrunkG,palmTrunkM,palmSpots.length), pf=new THREE.InstancedMesh(palmFolG,palmFolM,palmSpots.length);
  const dummy=new THREE.Object3D();
  palmSpots.forEach((s,i)=>{ const tilt=(rnd()-0.5)*0.22;
    dummy.position.set(s[0],2.7,s[1]); dummy.rotation.set(tilt,0,(rnd()-0.5)*0.22); dummy.scale.set(1,1,1); dummy.updateMatrix(); pt.setMatrixAt(i,dummy.matrix);
    dummy.position.set(s[0]+tilt*4,5.6,s[1]); dummy.rotation.set(0,0,0); dummy.scale.set(1.25,0.42,1.25); dummy.updateMatrix(); pf.setMatrixAt(i,dummy.matrix);
    addCollider(s[0],s[1],0.5,0.5); });
  pf.castShadow=true; scene.add(pt); scene.add(pf);
  // beach umbrellas
  const umbCols=[0xe74c3c,0xf5b942,0x38bdf8,0x34d399,0xf2f4f6,0xd94f70];
  [[-150,258],[-60,264],[30,258],[140,264],[210,256],[-220,262]].forEach((s,i)=>{
    const pole=new THREE.Mesh(new THREE.CylinderGeometry(0.05,0.05,2.4,6), mat(0xd8dee8,0.5,0.6)); pole.position.set(s[0],1.2,s[1]); scene.add(pole);
    const top=new THREE.Mesh(new THREE.ConeGeometry(1.8,0.65,10), mat(umbCols[i%umbCols.length],0.8)); top.position.set(s[0],2.5,s[1]); top.castShadow=true; scene.add(top); });
  // streetlights at intersections
  const poleG=new THREE.CylinderGeometry(0.12,0.12,6,6), poleM=mat(0x3c4249,0.6,0.5);
  const lampG=new THREE.SphereGeometry(0.32,8,8), lampM=new THREE.MeshBasicMaterial({color:0xfff3b0});
  const poles=[], lamps=[];
  for(const x of ROADS_X) for(const z of ROADS_Z){ poles.push([x+9,z+9]); lamps.push([x+9,z+9]); poles.push([x-9,z-9]); lamps.push([x-9,z-9]); }
  // Keep the stunt-ramp corridor completely clear: no streetlight pole (and
  // no pole collider) in the approach, on the ramp, or in the landing zone —
  // a pole at the ramp mouth blocked the jump and the car hit / entered it.
  const clearOfRamp=s=>!(Math.abs(s[0])<13 && s[1]>138 && s[1]<185);
  const polesKept=poles.filter(clearOfRamp), lampsKept=lamps.filter(clearOfRamp);
  poles.length=0; poles.push(...polesKept); lamps.length=0; lamps.push(...lampsKept);
  const pi=new THREE.InstancedMesh(poleG,poleM,poles.length), li=new THREE.InstancedMesh(lampG,lampM,lamps.length);
  POLES=[];
  poles.forEach((s,i)=>{ m4.makeTranslation(s[0],3,s[1]); pi.setMatrixAt(i,m4);
    const pl={x:s[0], z:s[1], i:i, st:0, t:0, ax:0, az:0, col:null};
    pl.col=addCollider(s[0],s[1],0.4,0.4); pl.col.pole=pl; POLES.push(pl); });
  lamps.forEach((s,i)=>{ m4.makeTranslation(s[0],6.1,s[1]); li.setMatrixAt(i,m4); });
  scene.add(pi); scene.add(li);
  G.poleMesh=pi; G.lampMesh=li; G.lampMat=lampM;
}

/* ---------------- Mountain zone (north, out of the city gate) ----------------
   Detailing rule for the mountains: the road is CARVED into the terrain.
   One height function (groundHeightAt) drives BOTH the terrain mesh and
   the car's ride height, and near the road path the terrain blends onto
   the road's own height — so the road bench is cut into the hillside and
   the mesh can never poke through the road, float above it, or leave a
   gap under it. No broken / clipped graphics on the mountain. */
const sstep=t=>{ t=clamp(t,0,1); return t*t*(3-2*t); };
let MTN_SAMPLES=[];   // {x,z,h,tx,tz} along the mountain road, ~1.4 m apart
let MTN_CURVE=null;
function buildMountainPath(){
  const pts=[[0,0,-296],[0,0.5,-330],[-8,2,-368],[-58,7,-398],[-104,13,-424],[-52,19,-452],[38,25,-472],[104,31,-492],[48,37,-520],[-30,43,-544],[0,48,-566]]
    .map(p=>new THREE.Vector3(p[0],p[1],p[2]));
  MTN_CURVE=new THREE.CatmullRomCurve3(pts,false,"centripetal");
  const raw=MTN_CURVE.getSpacedPoints(280);
  MTN_SAMPLES=raw.map((p,i)=>{
    const q=raw[Math.min(raw.length-1,i+1)], r=raw[Math.max(0,i-1)];
    let tx=q.x-r.x, tz=q.z-r.z; const l=Math.hypot(tx,tz)||1; tx/=l; tz/=l;
    return {x:p.x, z:p.z, h:p.y, tx:tx, tz:tz};
  });
}
function roadPointAt(x,z){
  let best=null, bd=1e12;
  for(let i=0;i<MTN_SAMPLES.length;i++){ const s=MTN_SAMPLES[i]; const dx=x-s.x, dz=z-s.z; const d2=dx*dx+dz*dz; if(d2<bd){ bd=d2; best=s; } }
  return { d:Math.sqrt(bd), h:best?best.h:0, s:best };
}
function gauss(x,z,cx,cz,r,amp){ const dx=x-cx, dz=z-cz; return amp*Math.exp(-(dx*dx+dz*dz)/(r*r)); }
function terrainHeight(x,z){
  const nz=-z;
  const fade=sstep((nz-302)/46);
  const rise=clamp((nz-330)/230,0,1);
  let h=Math.pow(rise,1.6)*46 + Math.pow(Math.min(1,Math.abs(x)/240),2)*10*rise;
  h+=gauss(x,z,-160,-450,80,20)+gauss(x,z,165,-480,85,22)+gauss(x,z,-130,-575,90,26)+gauss(x,z,150,-590,95,28)
    +gauss(x,z,0,-705,120,42)+gauss(x,z,-225,-510,75,18)+gauss(x,z,225,-430,75,16)
    +gauss(x,z,-70,-400,48,7)+gauss(x,z,85,-405,48,8);
  h+=(Math.sin(x*0.045+z*0.03)+Math.sin(x*0.021-z*0.05)*1.6+Math.sin((x+z)*0.012)*2.2)*(0.5+rise*0.9);
  const sd=Math.hypot(x,z+566); if(sd<34) h=lerp(48,h,sstep((sd-13)/21)); // flat summit plateau at the road end
  return Math.max(0,h)*fade;
}
function groundHeightAt(x,z){
  if(z>-296||!MTN_SAMPLES.length) return 0;
  const rp=roadPointAt(x,z), th=terrainHeight(x,z);
  if(rp.d<7) return rp.h;                                   // road bench: exactly road height
  if(rp.d<24) return lerp(rp.h, th, sstep((rp.d-7)/17));    // carved shoulder blend
  return th;
}
function rampSurfY(x,z){
  // Height of the stunt wedge's sloped top surface at (x,z), from the SAME
  // numbers as the visible mesh in buildLandmarks (extruded triangle: base
  // z=169 at ground level, top edge z=151 at height 4.2, width x -5..5).
  // Returns 0 everywhere outside the wedge footprint.
  const rB=RAMP.z+RAMP.hd, rT=RAMP.z-RAMP.hd;
  if(Math.abs(x-RAMP.x)>RAMP.hw||z<rT||z>rB) return 0;
  return 4.2*(rB-z)/(rB-rT);
}
function supportHeightAt(x,z){
  // The solid surface a car rests on at (x,z): the terrain/road height, or
  // the ramp wedge where the wedge stands taller. Physics and the visible
  // wedge both come from this one function, so they cannot disagree.
  const g=groundHeightAt(x,z), r=rampSurfY(x,z);
  return r>g?r:g;
}
function mtnSign(text,x,y,z){
  const c=document.createElement("canvas"); c.width=512; c.height=128; const g=c.getContext("2d");
  g.fillStyle="#101a30"; g.fillRect(0,0,512,128); g.strokeStyle="#f5b942"; g.lineWidth=8; g.strokeRect(6,6,500,116);
  g.fillStyle="#ffffff"; g.font="900 44px Arial"; g.textAlign="center"; g.textBaseline="middle"; g.fillText(text,256,66);
  const t=new THREE.CanvasTexture(c);
  const m=new THREE.Mesh(new THREE.PlaneGeometry(11,2.75), new THREE.MeshBasicMaterial({map:t}));
  m.position.set(x,y,z); return m;
}
function buildMountain(){
  buildMountainPath();
  const dummy=new THREE.Object3D();
  let seed=97; const rnd=()=>{ seed=(seed*16807)%2147483647; return seed/2147483647; };
  // base apron deep under the whole mountain zone (edge gaps can never show sky)
  const apron=new THREE.Mesh(new THREE.PlaneGeometry(1500,420), mat(0x55663f,1));
  apron.rotation.x=-Math.PI/2; apron.position.set(0,-0.4,-480); scene.add(apron);
  // --- terrain: displaced grid, vertex colours grass -> meadow -> rock -> snow
  const tg=new THREE.PlaneGeometry(560,330,210,130); tg.rotateX(-Math.PI/2); // fine grid (~2.9 m) so the carved bench hugs the road even on hairpins
  const pos=tg.attributes.position; const colors=new Float32Array(pos.count*3);
  const cGrass=new THREE.Color(0x547b3e), cMeadow=new THREE.Color(0x718b4e),
        cRock=new THREE.Color(0x827b70), cRock2=new THREE.Color(0x514d48), cSnow=new THREE.Color(0xe9eff4);
  const tmpC=new THREE.Color();
  for(let i=0;i<pos.count;i++){
    const wx=pos.getX(i), wz=pos.getZ(i)-467;
    const h=groundHeightAt(wx,wz);
    pos.setY(i,h);
    const n=Math.sin(wx*0.11+wz*0.13)*0.38+Math.sin(wx*0.031-wz*0.043)*0.42+Math.sin(wx*0.19-wz*0.07)*0.20;
    if(h<7) tmpC.copy(cGrass).lerp(cMeadow, 0.5+0.5*n);
    else if(h<20) tmpC.copy(cMeadow).lerp(cRock, sstep((h-7)/13));
    else if(h<37) tmpC.copy(cRock).lerp(cRock2, 0.5+0.5*n);
    else { tmpC.copy(cRock).lerp(cSnow, sstep((h-37)/7)); if(n>0.3) tmpC.lerp(cSnow,0.35); }
    colors[i*3]=tmpC.r; colors[i*3+1]=tmpC.g; colors[i*3+2]=tmpC.b;
  }
  tg.setAttribute("color", new THREE.BufferAttribute(colors,3));
  tg.computeVertexNormals();
  const terrain=new THREE.Mesh(tg, new THREE.MeshStandardMaterial({vertexColors:true, roughness:0.96, metalness:0, flatShading:false}));
  terrain.position.set(0,0,-467); terrain.receiveShadow=true; scene.add(terrain);
  // --- road ribbon + edge lines, following the exact same path samples
  function strip(off,width,yOff,material){
    const n=MTN_SAMPLES.length; const P=new Float32Array(n*2*3); const UV=new Float32Array(n*2*2); const idx=[];
    let dist=0;
    for(let i=0;i<n;i++){ const s=MTN_SAMPLES[i];
      if(i>0){ const pv=MTN_SAMPLES[i-1]; dist+=Math.hypot(s.x-pv.x,s.z-pv.z); }
      const rx=s.tz, rz=-s.tx;
      const cx=s.x+rx*off, cz=s.z+rz*off;
      P.set([cx-rx*width/2, s.h+yOff, cz-rz*width/2, cx+rx*width/2, s.h+yOff, cz+rz*width/2], i*6);
      UV.set([0,dist/9, 1,dist/9], i*4);
      if(i<n-1){ const a=i*2; idx.push(a,a+1,a+2, a+1,a+3,a+2); }
    }
    const g2=new THREE.BufferGeometry();
    g2.setAttribute("position", new THREE.BufferAttribute(P,3));
    g2.setAttribute("uv", new THREE.BufferAttribute(UV,2));
    g2.setIndex(idx); g2.computeVertexNormals();
    const m2=new THREE.Mesh(g2, material); m2.receiveShadow=true; scene.add(m2); return m2;
  }
  strip(0,10,0.07, texMat("asphalt",0x2e3238,0.96,0,1,1));
  const edgeM=new THREE.MeshBasicMaterial({color:0xe8ecf2});
  strip(-4.55,0.32,0.09, edgeM); strip(4.55,0.32,0.09, edgeM);
  // centre dashes
  const dashIdx=[]; for(let i=4;i<MTN_SAMPLES.length-4;i+=5) dashIdx.push(i);
  const dashes=new THREE.InstancedMesh(new THREE.BoxGeometry(0.35,0.03,3), new THREE.MeshBasicMaterial({color:0xf5d76e}), dashIdx.length);
  dashIdx.forEach((si,k)=>{ const s=MTN_SAMPLES[si]; dummy.position.set(s.x,s.h+0.09,s.z); dummy.rotation.set(0,Math.atan2(s.tx,s.tz),0); dummy.scale.set(1,1,1); dummy.updateMatrix(); dashes.setMatrixAt(k,dummy.matrix); });
  scene.add(dashes);
  // guard posts on both edges
  const postSpots=[];
  for(let i=2;i<MTN_SAMPLES.length-2;i+=4){ const s=MTN_SAMPLES[i]; const rx=s.tz, rz=-s.tx;
    postSpots.push([s.x+rx*5.8, s.h, s.z+rz*5.8]); postSpots.push([s.x-rx*5.8, s.h, s.z-rz*5.8]); }
  const posts=new THREE.InstancedMesh(new THREE.CylinderGeometry(0.09,0.09,0.85,6), mat(0xd8dee8,0.5,0.6), postSpots.length);
  postSpots.forEach((p,k)=>{ dummy.position.set(p[0],p[1]+0.42,p[2]); dummy.rotation.set(0,0,0); dummy.scale.set(1,1,1); dummy.updateMatrix(); posts.setMatrixAt(k,dummy.matrix); });
  scene.add(posts);
  // --- CITY GATE: stone pillars + beam across the wall gap
  for(const sx of [-8,8]){ const pil=box(2.2,7.6,2.2,0x8a8378,sx,3.8,-302,0.95); pil.castShadow=true; scene.add(pil);
    scene.add(box(2.7,0.7,2.7,0x6e675c,sx,7.9,-302,0.95)); addCollider(sx,-302,1.4,1.4); }
  scene.add(box(19,1.5,2.4,0x7d7668,0,7.1,-302,0.95));
  scene.add(mtnSign("⛰ MOUNTAIN GATE",0,5.6,-300.6));
  // --- rock gallery: a short tunnel section around the mid-mountain straight
  let gi=0, gd=1e12; MTN_SAMPLES.forEach((s,i)=>{ const d=(s.x-71)*(s.x-71)+(s.z+482)*(s.z+482); if(d<gd){ gd=d; gi=i; } });
  const gs=MTN_SAMPLES[gi];
  const gal=new THREE.Group(); gal.position.set(gs.x,gs.h,gs.z); gal.rotation.y=Math.atan2(gs.tx,gs.tz);
  const rockM=mat(0x6f6a60,1), rockM2=mat(0x7d7668,1);
  for(const sx of [-6.6,6.6]){ const w=new THREE.Mesh(new THREE.BoxGeometry(1.5,6.6,18), rockM); w.position.set(sx,2.3,0); w.castShadow=true; gal.add(w); }
  const groof=new THREE.Mesh(new THREE.BoxGeometry(14.8,1.2,18.6), rockM2); groof.position.y=6.1; gal.add(groof);
  const gcap=new THREE.Mesh(new THREE.BoxGeometry(16,1.8,19.6), rockM); gcap.position.y=7.6; gal.add(gcap);
  const glining=new THREE.Mesh(new THREE.BoxGeometry(12.4,0.35,18.2), mat(0x2e2c28,1)); glining.position.y=5.45; gal.add(glining);
  scene.add(gal);
  const grx=gs.tz, grz=-gs.tx;
  for(const sd of [-1,1]) for(const tt of [-4.5,4.5]) addCollider(gs.x+grx*sd*6.6+gs.tx*tt, gs.z+grz*sd*6.6+gs.tz*tt, 1.25,1.25);
  // --- scattered pines + rocks on the slopes (never on the road)
  const pineSpots=[], rockSpots=[];
  for(let i=0;i<380 && (pineSpots.length<110||rockSpots.length<80);i++){
    const x=(rnd()*2-1)*262, z=-308-rnd()*306;
    if(roadPointAt(x,z).d<10.5) continue;
    const h=groundHeightAt(x,z);
    if(h<40 && pineSpots.length<110 && rnd()<0.75) pineSpots.push([x,h,z,0.8+rnd()*0.9]);
    else if(rockSpots.length<80) rockSpots.push([x,h,z,0.5+rnd()*1.7]);
  }
  // boulder rows seal the east/west edges of the mountain zone (visible, not invisible walls)
  for(let z=-318; z>=-612; z-=14){ for(const sx of [-273,273]){ const jx=sx+(rnd()*6-3); rockSpots.push([jx, groundHeightAt(jx,z), z, 2.4+rnd()*1.6]); } }
  addCollider(-273,-465,3.5,155); addCollider(273,-465,3.5,155); addCollider(0,-604,280,3.5);
  const trunkIM=new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16,0.24,1.6,6), mat(0x6b4a2f,1), pineSpots.length);
  const folIM=new THREE.InstancedMesh(new THREE.ConeGeometry(1.9,4.6,7), mat(0x2f6b33,1), pineSpots.length);
  pineSpots.forEach((p,k)=>{ dummy.position.set(p[0],p[1]+0.8*p[3],p[2]); dummy.rotation.set(0,rnd()*3,0); dummy.scale.set(p[3],p[3],p[3]); dummy.updateMatrix(); trunkIM.setMatrixAt(k,dummy.matrix);
    dummy.position.y=p[1]+3.9*p[3]; dummy.updateMatrix(); folIM.setMatrixAt(k,dummy.matrix); });
  scene.add(trunkIM); scene.add(folIM);
  const rockIM=new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1,0), mat(0x767066,1), rockSpots.length);
  rockSpots.forEach((p,k)=>{ dummy.position.set(p[0],p[1]+p[3]*0.3,p[2]); dummy.rotation.set(rnd()*3,rnd()*3,rnd()*3); dummy.scale.set(p[3],p[3]*0.75,p[3]); dummy.updateMatrix(); rockIM.setMatrixAt(k,dummy.matrix); });
  dummy.scale.set(1,1,1); dummy.rotation.set(0,0,0); scene.add(rockIM);
  // --- summit viewpoint pad + signs
  const pad=new THREE.Mesh(new THREE.CircleGeometry(12.5,24), texMat("asphalt",0x33373d,0.96,0,4,4));
  pad.rotation.x=-Math.PI/2; pad.position.set(0,48.07,-566); pad.receiveShadow=true; scene.add(pad);
  scene.add(box(0.18,3.4,0.18,0x3c4249,8.5,49.6,-572,0.6,0.5));
  scene.add(mtnSign("🏔 SUMMIT POINT",8.5,51.3,-572));
  const passH=groundHeightAt(10.5,-352);
  scene.add(box(0.18,3.2,0.18,0x3c4249,10.5,passH+1.5,-352,0.6,0.5));
  scene.add(mtnSign("MOUNTAIN PASS",10.5,passH+3.6,-352));
}

/* ---------------- Pedestrians (walk both sides of the roads) ----------------
   People stroll along every sidewalk and along the mountain road. The
   player's car CAN hit them (the car is never blocked): the person falls
   flat, and once the car has moved away they get back up and keep walking. */
let peds=[];
const PED_SHIRTS=[0xd94f70,0x38bdf8,0xf5b942,0x34d399,0xe07820,0x9b7ede,0xe8ecf2,0xc23b3b];
const PED_SKIN=[0xe8b48c,0xc98d5f,0x8a5a34,0xf0c8a0];
function buildPeds(){
  peds=[];
  // Real-person build (the old box body + 8-segment ball head read as
  // puppets next to the cars): tapered torso, a SHAPED head (smooth,
  // slightly oval) with hair and light face features (eyes + nose), a
  // neck, tapered arms that simply END at the wrist — no hands at all,
  // so nothing can look strange — and legs with shoes.
  const torsoG=new THREE.CylinderGeometry(0.235,0.255,0.78,14); torsoG.scale(1.42,1,0.88);
  const headG=new THREE.SphereGeometry(0.205,18,14); headG.scale(0.94,1.1,0.98);
  const hairG=new THREE.SphereGeometry(0.215,12,8,0,Math.PI*2,0,Math.PI*0.52); hairG.scale(0.96,1.08,1.0);
  const neckG=new THREE.CylinderGeometry(0.055,0.065,0.12,8);
  const eyeG=new THREE.SphereGeometry(0.02,6,5);
  const noseG=new THREE.BoxGeometry(0.032,0.05,0.03);
  const legG=new THREE.CylinderGeometry(0.092,0.072,0.58,10); legG.translate(0,-0.29,0);
  const shoeG=new THREE.BoxGeometry(0.095,0.055,0.24); shoeG.translate(0,-0.555,0.045);
  const armG=new THREE.CylinderGeometry(0.071,0.052,0.54,10); armG.translate(0,-0.25,0);
  const pantsM=mat(0x2c3242,0.95), pantsM2=mat(0x4a3626,0.95);
  const shoeM=mat(0x1c1e24,0.9), eyeM=mat(0x14100c,0.6);
  const hairMs=[0x17120e,0x2e2019,0x4a3220,0x6e5638,0x0d0d0d,0x8a8a8a].map(c=>mat(c,1));
  let seed=53; const rnd=()=>{ seed=(seed*16807)%2147483647; return seed/2147483647; };
  function makePed(){
    const grp=new THREE.Group(); const tilt=new THREE.Group(); grp.add(tilt);
    const skinM=mat(PED_SKIN[Math.floor(rnd()*PED_SKIN.length)],0.65);
    const torso=new THREE.Mesh(torsoG, mat(PED_SHIRTS[Math.floor(rnd()*PED_SHIRTS.length)],0.9)); torso.position.y=0.97; tilt.add(torso);
    const neck=new THREE.Mesh(neckG,skinM); neck.position.y=1.40; tilt.add(neck);
    const head=new THREE.Mesh(headG, skinM); head.position.y=1.60; tilt.add(head);
    if(rnd()>0.16){ const hair=new THREE.Mesh(hairG, hairMs[Math.floor(rnd()*hairMs.length)]); hair.position.set(0,1.615,-0.012); hair.rotation.x=-0.12; tilt.add(hair); }
    for(const ex of [-0.068,0.068]){ const eye=new THREE.Mesh(eyeG,eyeM); eye.position.set(ex,1.63,0.185); tilt.add(eye); }
    const nose=new THREE.Mesh(noseG,skinM); nose.position.set(0,1.575,0.20); tilt.add(nose);
    const pm=rnd()<0.5?pantsM:pantsM2;
    const legL=new THREE.Mesh(legG,pm); legL.position.set(-0.13,0.58,0); tilt.add(legL);
    const legR=new THREE.Mesh(legG,pm); legR.position.set(0.13,0.58,0); tilt.add(legR);
    legL.add(new THREE.Mesh(shoeG,shoeM)); legR.add(new THREE.Mesh(shoeG,shoeM)); // shoes ride the leg swing
    const handG=new THREE.SphereGeometry(0.075,10,8);
    const armL=new THREE.Mesh(armG,torso.material); armL.position.set(-0.30,1.33,0); armL.rotation.z=0.07; tilt.add(armL);
    const armR=new THREE.Mesh(armG,torso.material); armR.position.set(0.30,1.33,0); armR.rotation.z=-0.07; tilt.add(armR);
    const handL=new THREE.Mesh(handG,skinM), handR=new THREE.Mesh(handG,skinM); handL.position.set(-0.30,1.04,0); handR.position.set(0.30,1.04,0); tilt.add(handL,handR);
    torso.castShadow=true; head.castShadow=true;
    const hs=0.94+rnd()*0.13; grp.scale.set(hs,0.96+rnd()*0.1,hs); // people come in different heights
    scene.add(grp);
    return {grp:grp, tilt:tilt, legL:legL, legR:legR, armL:armL, armR:armR, mode:"walk", t:0, downT:0, phase:rnd()*6.28, speed:1.15+rnd()*0.6, fallDx:0, fallDz:0};
  }
  for(const z of ROADS_Z) for(const side of [-1,1]){
    const p=makePed(); p.kind="city"; p.axis="x"; p.fixed=z+side*(ROAD_W/2+1.1); p.pos=-260+rnd()*480; p.dir=side<0?1:-1;
    p.grp.position.set(p.pos,0,p.fixed); peds.push(p);
  }
  for(const x of ROADS_X) for(const side of [-1,1]){
    const p=makePed(); p.kind="city"; p.axis="z"; p.fixed=x+side*(ROAD_W/2+1.1); p.pos=-260+rnd()*480; p.dir=side<0?-1:1;
    p.grp.position.set(p.fixed,0,p.pos); peds.push(p);
  }
  for(let i=0;i<4;i++){
    const p=makePed(); p.kind="mtn"; p.side=i%2?6.3:-6.3; p.sIdx=20+i*55; p.dir=i%2?1:-1;
    const pose=mtnPedPose(p); p.grp.position.set(pose.x,pose.h,pose.z); p.grp.rotation.y=Math.atan2(pose.tx,pose.tz);
    peds.push(p);
  }
}
function mtnPedPose(p){
  const n=MTN_SAMPLES.length; const i0=clamp(Math.floor(p.sIdx),0,n-2); const f=clamp(p.sIdx-i0,0,1);
  const a=MTN_SAMPLES[i0], b=MTN_SAMPLES[i0+1];
  const rx=b.tz, rz=-b.tx;
  return { x:lerp(a.x,b.x,f)+rx*p.side, z:lerp(a.z,b.z,f)+rz*p.side, h:lerp(a.h,b.h,f), tx:b.tx*p.dir, tz:b.tz*p.dir };
}
function stepPeds(dt){
  if(!peds.length) return;
  for(const p of peds){
    if(p.mode==="walk"){
      p.phase+=dt*p.speed*3.6;
      const sw=Math.sin(p.phase)*0.55;
      p.legL.rotation.x=sw; p.legR.rotation.x=-sw;
      if(p.armL){ p.armL.rotation.x=-sw*0.8; p.armR.rotation.x=sw*0.8; }
      const bob=Math.abs(Math.sin(p.phase))*0.045;
      p.tilt.rotation.z=Math.sin(p.phase)*0.04; p.tilt.rotation.x=0.045; // natural sway + slight forward lean
      if(p.kind==="city"){
        p.pos+=p.dir*p.speed*dt;
        if(p.pos>288){ p.pos=288; p.dir=-1; } if(p.pos<-288){ p.pos=-288; p.dir=1; }
        if(p.axis==="x"){ p.grp.position.set(p.pos, bob, p.fixed); p.grp.rotation.y=p.dir>0?Math.PI/2:-Math.PI/2; }
        else { p.grp.position.set(p.fixed, bob, p.pos); p.grp.rotation.y=p.dir>0?0:Math.PI; }
      } else {
        p.sIdx+=p.dir*p.speed*dt/1.45;
        if(p.sIdx>MTN_SAMPLES.length-8){ p.sIdx=MTN_SAMPLES.length-8; p.dir=-1; }
        if(p.sIdx<6){ p.sIdx=6; p.dir=1; }
        const pose=mtnPedPose(p);
        p.grp.position.set(pose.x, pose.h+bob, pose.z);
        p.grp.rotation.y=Math.atan2(pose.tx,pose.tz);
      }
      // hit by the player's car — fall flat; the car drives on, never blocked
      if(player && G.mode==="play"){
        const dx=p.grp.position.x-player.pos.x, dz=p.grp.position.z-player.pos.z;
        if(dx*dx+dz*dz<3.1 && Math.abs(player.speed)>1.6){
          p.mode="falling"; p.t=0;
          const away=Math.atan2(dx,dz); p.grp.rotation.y=away;
          p.fallDx=Math.sin(away); p.fallDz=Math.cos(away);
          AudioMan.bump();
        }
      }
    } else if(p.mode==="falling"){
      p.t+=dt;
      p.tilt.rotation.x=1.52*sstep(p.t/0.3);
      const slide=Math.max(0,1-p.t/0.3)*2.0*dt;
      p.grp.position.x+=p.fallDx*slide; p.grp.position.z+=p.fallDz*slide;
      if(p.t>=0.32){ p.mode="down"; p.downT=0; p.legL.rotation.x=0.15; p.legR.rotation.x=-0.1; }
    } else if(p.mode==="down"){
      p.downT+=dt;
      if(player && p.downT>1.0){
        const dx=p.grp.position.x-player.pos.x, dz=p.grp.position.z-player.pos.z;
        if(dx*dx+dz*dz>42){ p.mode="rising"; p.t=0; }  // car has moved away — get up
      }
    } else if(p.mode==="rising"){
      p.t+=dt;
      p.tilt.rotation.x=1.52*(1-sstep(p.t/0.55));
      if(p.t>=0.55){ p.tilt.rotation.x=0; p.mode="walk";
        if(p.kind==="city"){ if(p.axis==="x") p.pos=p.grp.position.x; else p.pos=p.grp.position.z; }
      }
    }
  }
}

/* ---------------- Car factory ---------------- */
let _carbonTex=null;
function carbonTex(){ if(_carbonTex) return _carbonTex;
  const c=document.createElement("canvas"); c.width=c.height=256; const x=c.getContext("2d");
  x.fillStyle="#14161a"; x.fillRect(0,0,256,256);
  // VERY fine, near-mono weave: 4px cells with tones only a few steps apart,
  // so at cockpit distance it reads as dark textured trim — never as a
  // chessboard / checkerboard (the complaint about the old coarse weave).
  for(let i=0;i<64;i++) for(let j=0;j<64;j++){ const odd=(i+j)%2===0;
    x.fillStyle=odd?"#1a1e26":"#101216"; x.fillRect(i*4,j*4,4,4);
    x.fillStyle=odd?"#232936":"#0a0b0d"; x.fillRect(i*4,j*4,4,1); }
  const t=new THREE.CanvasTexture(c); t.wrapS=t.wrapT=THREE.RepeatWrapping; t.repeat.set(10,3);
  _carbonTex=t; return t; }
function carbonMat(){ return new THREE.MeshStandardMaterial({map:carbonTex(), roughness:0.5, metalness:0.3}); }
function makeCarMesh(color, opts){
  opts=opts||{};
  const grp=new THREE.Group();
  const glassM=new THREE.MeshStandardMaterial({color:0x46586a, roughness:0.06, metalness:0.85, transparent:true, opacity:0.78});
  const style=opts.style||"sedan";
  let cabin, roofPanel, plateZ=2.09, plateY=0.38;
  const extraShell=[]; // extra shell parts hidden in cockpit view alongside cabin + roof
  if(style==="suv"){ // Fortuner-style tall SUV: high body, big cabin, roof rails, side steps, chrome grille
    const lower=box(1.92,0.78,4.45,color,0,0.74,0,0.3,0.55); lower.castShadow=true; grp.add(lower);
    grp.add(box(1.96,0.16,4.49,0x14181f,0,0.38,0,0.6,0.2));
    cabin=box(1.78,0.6,2.5,0x2b3a4a,0,1.44,-0.25); cabin.material=glassM; cabin.castShadow=true; grp.add(cabin);
    roofPanel=box(1.8,0.07,2.52,color,0,1.78,-0.25,0.3,0.55); grp.add(roofPanel);
    for(const s of [-1,1]){ const rail=box(0.07,0.06,2.2,0x22262c,s*0.62,1.86,-0.25,0.5,0.5); grp.add(rail); extraShell.push(rail); // roof rails — hidden in cockpit view (v27): from the raised driver eye the near rail cuts across the windshield's top corner as a black beam
      grp.add(box(0.2,0.07,2.6,0x22262c,s*1.0,0.33,0,0.5,0.4)); } // side steps
    const hood=box(1.8,0.18,1.05,color,0,1.04,1.8,0.35,0.5); hood.rotation.x=0.05; grp.add(hood);
    grp.add(box(1.5,0.36,0.09,0x2a2f36,0,0.8,2.24,0.4,0.7)); // grille
    grp.add(box(1.52,0.08,0.1,0xd7dde6,0,0.95,2.24,0.3,0.8)); // chrome strip
    grp.add(box(1.96,0.32,0.28,0x14181f,0,0.48,2.22,0.5,0.3));
    grp.add(box(1.96,0.32,0.28,0x14181f,0,0.48,-2.22,0.5,0.3));
    plateZ=2.27; plateY=0.48;
  } else if(style==="jeep"){ // open-top off-road jeep: flat hood, upright windshield, roll bar, spare wheel
    const lower=box(1.86,0.62,4.2,color,0,0.82,0,0.35,0.5); lower.castShadow=true; grp.add(lower);
    grp.add(box(1.9,0.2,4.24,0x1c1f16,0,0.56,0,0.6,0.3));
    const hood=box(1.7,0.14,1.5,color,0,1.17,1.28,0.35,0.5); grp.add(hood); // flat jeep hood
    cabin=box(1.7,0.62,0.09,0x2b3a4a,0,1.66,0.44); cabin.material=glassM; cabin.castShadow=true; grp.add(cabin); // upright windshield
    roofPanel=box(1.8,0.06,1.95,0x3a3f35,0,2.02,-0.55,0.6,0.2); grp.add(roofPanel); // canvas top
    grp.add(box(1.8,0.44,1.7,color,0,1.3,-1.28,0.4,0.4)); // rear cargo tub
    for(const s of [-1,1]) grp.add(box(0.08,0.72,0.08,0x22251f,s*0.82,1.66,-1.42,0.5,0.5)); // roll-bar posts
    grp.add(box(1.72,0.08,0.08,0x22251f,0,2.0,-1.42,0.5,0.5)); // roll-bar top
    const spare=new THREE.Mesh(new THREE.CylinderGeometry(0.44,0.44,0.26,14), mat(0x0b0c0e,0.95));
    spare.rotation.x=Math.PI/2; spare.position.set(0,1.1,-2.24); grp.add(spare); // spare wheel on the back
    grp.add(box(1.42,0.42,0.07,0x22251f,0,0.98,2.11,0.5,0.4)); // grille
    grp.add(box(1.9,0.3,0.3,0x22251f,0,0.6,2.16,0.5,0.3));
    grp.add(box(1.9,0.3,0.3,0x22251f,0,0.6,-2.16,0.5,0.3));
    plateZ=2.2; plateY=0.42;
  } else { // sedan (original body)
    const lower=box(1.8,0.55,4.1,color,0,0.55,0,0.3,0.55); lower.castShadow=true; grp.add(lower);
    grp.add(box(1.84,0.14,4.14,0x14181f,0,0.3,0,0.6,0.2)); // dark lower trim / side skirts
    cabin=box(1.6,0.5,2.0,0x2b3a4a,0,1.05,-0.15); cabin.material=glassM; cabin.castShadow=true; grp.add(cabin);
    roofPanel=box(1.62,0.07,2.02,color,0,1.33,-0.15,0.3,0.55); grp.add(roofPanel); // roof panel in body colour
    const hood=box(1.7,0.16,0.9,color,0,0.82,1.75,0.35,0.5); hood.rotation.x=0.10; grp.add(hood); // hood, nose sloped down so more road shows over it from the driver seat
    grp.add(box(1.84,0.3,0.25,0x14181f,0,0.42,2.05,0.5,0.3)); // front bumper
    grp.add(box(1.84,0.3,0.25,0x14181f,0,0.42,-2.05,0.5,0.3)); // rear bumper
  }
  grp.userData.shellParts=[cabin,roofPanel,...extraShell]; // hidden in cockpit view
  const chromeM=mat(0xd7dde6,0.25,0.85);
  // Window pillars + chrome waistline over the glass cabin (sedan/SUV): the
  // single glass box now reads as separate front / side / rear windows framed
  // by body-colour pillars, instead of one dark slab floating on the body.
  if(style!=="jeep"){
    const cabY=style==="suv"?1.44:1.05, cabH=style==="suv"?0.62:0.52, cabW=style==="suv"?1.80:1.62, cabD=style==="suv"?2.52:2.02, cabZ=style==="suv"?-0.25:-0.15;
    for(const s of [-1,1]){
      grp.add(box(0.045,cabH,0.09,color,s*(cabW/2-0.01),cabY,cabZ+0.28,0.35,0.5));  // B-pillar
      grp.add(box(0.045,cabH,0.09,color,s*(cabW/2-0.01),cabY,cabZ-cabD/2+0.06,0.35,0.5)); // C-pillar
      const ap=box(0.045,cabH,0.09,color,s*(cabW/2-0.01),cabY,cabZ+cabD/2-0.05,0.35,0.5); ap.rotation.x=0.30; grp.add(ap); // A-pillar, raked with the windshield
      grp.add(box(0.03,0.035,cabD-0.1,0xd7dde6,s*(cabW/2+0.005),cabY-cabH/2+0.03,cabZ,0.25,0.85)); // chrome waistline trim
    }
    grp.userData.shellParts.push(...grp.children.slice(-8));
  }
  // door shut-lines + handles on both sides, so the body reads as real panels
  for(const s of [-1,1]){ const bx=style==="sedan"?0.91:(style==="suv"?0.97:0.94), by=style==="suv"?0.78:0.62;
    grp.add(box(0.02,0.5,0.03,0x101318,s*bx,by,0.55,0.6,0.2)); grp.add(box(0.02,0.5,0.03,0x101318,s*bx,by,-0.75,0.6,0.2));
    grp.add(box(0.03,0.045,0.3,0x22262c,s*bx,by+0.18,0.28,0.4,0.6)); grp.add(box(0.03,0.045,0.3,0x22262c,s*bx,by+0.18,-1.02,0.4,0.6)); }
  for(const s of [-1,1]) grp.add(box(0.1,0.09,0.3,0x14181f,s*0.95,0.98,0.55,0.5,0.3)); // side mirrors
  const plateM=new THREE.MeshBasicMaterial({color:0xf2f4f6});
  const plate=new THREE.Mesh(new THREE.BoxGeometry(0.52,0.13,0.03), plateM); plate.position.set(0,plateY,plateZ); grp.add(plate);
  const plate2=plate.clone(); plate2.position.z=-plateZ; grp.add(plate2);
  const hl=new THREE.MeshBasicMaterial({color:0xfff6c9});
  const lightY=style==="suv"?0.88:(style==="jeep"?1.0:0.62), lightZ=style==="suv"?2.26:(style==="jeep"?2.13:2.06), lightX=style==="sedan"?0.55:0.63;
  const brakeMats=[], indMats={};
  for(const s of [-1,1]){ const h=new THREE.Mesh(new THREE.BoxGeometry(0.42,0.16,0.08), hl); h.position.set(s*lightX,lightY,lightZ); grp.add(h);
    const drl=new THREE.Mesh(new THREE.BoxGeometry(0.42,0.045,0.02), new THREE.MeshBasicMaterial({color:0xdff2ff})); drl.position.set(s*lightX,lightY-0.13,lightZ+0.03); grp.add(drl);
    const tm=new THREE.MeshBasicMaterial({color:0x8f1d1d}); const t=new THREE.Mesh(new THREE.BoxGeometry(0.42,0.14,0.08), tm); t.position.set(s*lightX,lightY,-lightZ); grp.add(t); brakeMats.push(tm);
    const im=new THREE.MeshBasicMaterial({color:0x59390a}); const ind=new THREE.Mesh(new THREE.BoxGeometry(0.1,0.1,0.3), im); ind.position.set(s*(style==="sedan"?0.92:0.99),lightY,style==="suv"?1.6:1.35); grp.add(ind); indMats[s<0?"L":"R"]=im; }
  const revM=new THREE.MeshBasicMaterial({color:0x3a3f45}); const rev=new THREE.Mesh(new THREE.BoxGeometry(0.3,0.07,0.03), revM); rev.position.set(0,lightY+0.14,-lightZ-0.02); grp.add(rev);
  grp.userData.brakeMats=brakeMats; grp.userData.revMat=revM; grp.userData.indMats=indMats;
  const exh=new THREE.Mesh(new THREE.CylinderGeometry(0.045,0.05,0.16,8), chromeM); exh.rotation.x=Math.PI/2; exh.position.set(0.55,0.24,-(plateZ+0.05)); grp.add(exh);
  if(opts.police){ grp.add(box(1.5,0.22,0.5,0xffffff,0,0.78,0,0.4,0.3));
    const lb=box(1.1,0.18,0.34,0x2244ff,0,1.42,-0.15,0.3,0.2); lb.material=new THREE.MeshBasicMaterial({color:0x3355ff}); grp.add(lb); grp.userData.lightbar=lb;
    const lb2=box(0.5,0.18,0.34,0xff2222,-0.35,1.42,-0.15); lb2.material=new THREE.MeshBasicMaterial({color:0xff3333}); lb2.position.x=0.35; grp.add(lb2); grp.userData.lightbar2=lb2; }
  if(opts.taxi){ const s=box(0.9,0.28,0.5,0xf5b942,0,1.42,-0.15,0.4,0.2); grp.add(s); }
  if(opts.interior){
    // v27: the whole cabin rides in ONE subgroup so it can sit at the right
    // height for the tall bodies. It was built at sedan height (dash top
    // 1.09, wheel centre 0.90), but the SUV / jeep body top is 1.13 — so in
    // those cars the dash, wheel and cluster were BURIED inside the body
    // box and the driver saw only the pale body-top slab and hood, no road
    // (Saleem's phone screenshot, Fortuner 0xe3e7ee). +0.30 lifts the cabin
    // clear: dash top 1.39 over the 1.13 body top, floor pan 1.165 still
    // proud of it, wheel + cluster readable again.
    const ig=new THREE.Group(); ig.position.y=(style==="suv"||style==="jeep")?0.30:0; grp.add(ig);
    // cockpit: low dashboard with a recessed gauge notch, A/C vents, centre
    // screen, steering wheel, pillars, mirror — laid out so the driver eye
    // (set in stepCamera) reads the cluster over the wheel rim and gets a
    // wide, open windshield view of the road above the low dash top line
    const dashFace=box(1.66,0.30,0.34,0x2b333f,0,0.90,0.60,0.85,0.05); dashFace.material=carbonMat(); ig.add(dashFace); // dash face (cluster pod + screen mount on it); fine carbon trim like the reference cockpit
    const dashPad=box(1.66,0.05,0.26,0x1a2029,0,1.065,0.66,0.9,0.02); dashPad.material=carbonMat(); ig.add(dashPad); // dash top pad, kept back at the windshield base so it never covers the cluster
    ig.add(box(1.78,0.07,2.52,0x0d0f12,0,0.83,-0.04,0.95,0.0));        // dark cabin FLOOR PAN over the body top — near-black matte. v25 (audit K1, root cause found in the probe frames): the seat cushions (top 0.69) sit BELOW the body top face (0.825), so the blue body top was directly visible inside the cabin in every gap the old cowl did not cover — the scuttle strip ahead of it AND the full-width strip behind it, between its back edge (z −0.50) and the seat backs (z −0.86). Which strip a given frame's lowest rays landed on decided whether that frame showed a solid blue band across the cockpit's bottom (act-009 dark → act-010 solid blue). This pan covers the WHOLE cabin floor: z −1.30…1.22 (front edge tucked under the hood, back edge behind the driver eye), x ±0.89 (nearly the full body width), top at 0.865 — a full 40 mm PROUD of the body top, no near-coplanar pair anywhere. From the driver eye every downward ray now lands on dark pan, dash or seat — never on blue bodywork.
    ig.add(box(1.80,0.06,2.90,0x0b0d10,0,0.80,-0.10,0.95,0.0));        // cabin TUB under the pan — a second dark layer 5 mm above the body top (0.825), so any ray that slips the pan lands on dark tub, never on coloured bodywork or through the floor
    ig.add(box(1.78,0.42,0.05,0x11151b,0,0.68,-0.28,0.9,0.02));        // knee / lower-dash bulkhead panel behind the console — walls off the steepest downward rays (the last leak path: sky showing through the floor gap at the bottom of the cockpit)
    ig.add(box(1.6,0.025,0.012,0x46536a,0,0.90,0.415,0.35,0.7));    // dash trim strip — on the dash face, above the cowl line (it used to sit at 0.755, buried inside the cowl and invisible)
    ig.add(box(1.6,0.012,0.012,0x9aa7ba,0,1.082,0.514,0.5,0.4));      // stitched seam line along the dash pad (reference dash has stitched leather) — 10 mm clear of the pad face, no shimmer
    // A/C vents on the dash face — BIG, proud housings with bright slats so
    // they read clearly in the cockpit view (passenger far side + centre,
    // in the free slots — the old right-hand vent sliced through the
    // cluster pod). Housing / trim / slats step toward the driver with
    // real air gaps, so no two faces touch or shimmer while driving.
    for(const vx of [-0.72,-0.50]){
      ig.add(box(0.175,0.10,0.05,0x0b0e13,vx,1.00,0.425,0.85,0.15));
      ig.add(box(0.19,0.115,0.016,0x39424e,vx,1.00,0.388,0.5,0.6));
      for(const sy of [-0.028,0,0.028]) ig.add(box(0.15,0.012,0.01,0x9fb0c6,vx,1.00+sy,0.372,0.55,0.5));
    }
    // centre infotainment screen: LIVE mini-map + A/C / radio strip
    // (redrawn from the real world state while driving — see stepCamera).
    // Sits LEFT of the cluster pod (x=-0.10) with clear air between them,
    // and the glass floats in front of the bezel face: the old centred
    // layout had the screen slicing through the pod AND its own bezel,
    // which tore / flickered whenever the car moved.
    const sc=document.createElement("canvas"); sc.width=256; sc.height=152;
    const sg=sc.getContext("2d"); drawNavScreen(sg);
    const stex=new THREE.CanvasTexture(sc);
    ig.add(box(0.36,0.25,0.035,0x0a0c10,-0.10,0.96,0.45,0.35,0.4)); // screen bezel, gloss black — pulled inboard (was x=-0.30) so the WHOLE screen fits a 390 px portrait frame (audit M2: only a "22.5°" sliver showed at the right edge)
    const screen=new THREE.Mesh(new THREE.PlaneGeometry(0.30,0.19), new THREE.MeshBasicMaterial({map:stex}));
    screen.position.set(-0.10,0.96,0.415); screen.rotation.set(-0.06,Math.PI,0); ig.add(screen);
    grp.userData.nav={ctx:sg, tex:stex, t:0};
    // piano-key toggle row under the centre screen (reference cockpit detail)
    for(let ti=0;ti<5;ti++) ig.add(box(0.034,0.02,0.03,0xb9c2cf,-0.22+ti*0.06,0.885,0.40,0.3,0.85)); // keys sit ON the cowl ledge under the screen, 10 mm clear of the cowl top face (0.865) — no intersection, no shimmer
    // live gauge cluster (speed + RPM dials, indicator lights, gear), mounted
    // high on the dash face so it reads clearly OVER the steering wheel rim.
    // Canvas renders at 1.5x (384x144 backing store, drawn in 256x96 space)
    // so the dials and numbers stay crisp instead of grey and blurry.
    const gc=document.createElement("canvas"); gc.width=512; gc.height=192;
    const gtx=gc.getContext("2d"); gtx.setTransform(2,0,0,2,0,0); drawGauges(gtx,0);
    const gtex=new THREE.CanvasTexture(gc);
    ig.add(box(0.62,0.28,0.06,0x0a0c10,0.41,1.03,0.46,0.35,0.4)); // cluster pod / bezel, gloss black — a raised binnacle directly behind the wheel, like the reference cockpit
    const cluster=new THREE.Mesh(new THREE.PlaneGeometry(0.56,0.21), new THREE.MeshBasicMaterial({map:gtex}));
    cluster.position.set(0.41,1.03,0.406); cluster.rotation.set(-0.06,Math.PI,0); ig.add(cluster);
    const brow=box(0.68,0.05,0.30,0x14171c,0.41,1.195,0.52,0.85,0.05); brow.material=carbonMat(); brow.rotation.x=0.16; ig.add(brow); // cluster hood / brow, carbon like the reference
    grp.userData.gauge={ctx:gtx, tex:gtex, t:0};
    // steering wheel: BIG, raised and close to the driver, centred on the
    // cluster axis — the full rim + hub + spokes sit inside the frame above
    // the touch controls (framing verified against the portrait camera below)
    const swp=new THREE.Group(); swp.position.set(0.41,0.90,0.16); swp.rotation.x=-0.42; ig.add(swp);
    const sw=new THREE.Mesh(new THREE.TorusGeometry(0.175,0.03,12,32), mat(0x2b3038,0.42,0.35)); swp.add(sw);
    const trim=new THREE.Mesh(new THREE.TorusGeometry(0.175,0.009,8,32), mat(0x93a3b8,0.32,0.75)); trim.position.z=-0.024; swp.add(trim); // metallic trim ring on the driver face of the rim — the full wheel circle reads against the dark cabin
    const stripe=box(0.024,0.046,0.014,0xd7dde6,0,0.172,-0.012,0.3,0.8); swp.add(stripe); // silver marker stripe at the top of the rim (reference wheel)
    const spk1=box(0.31,0.052,0.032,0x59667a,0,0,0,0.38,0.65); swp.add(spk1); // horizontal spoke — brushed metal, bright enough to READ against the dark dash (audit M4: the spokes existed but in near-black carbon they were effectively invisible)
    const spk2=box(0.052,0.21,0.032,0x59667a,0,-0.05,0,0.38,0.65); swp.add(spk2); // bottom spoke — full 3-spoke wheel: left, right, bottom
    for(const s of [-1,1]){ swp.add(box(0.075,0.055,0.038,0x1c232e,s*0.115,0.012,-0.006,0.6,0.3)); // spoke button pods
      swp.add(box(0.05,0.11,0.014,0x39424e,s*0.148,0.06,0.034,0.4,0.7)); } // paddle shifters behind the rim
    const hub=new THREE.Mesh(new THREE.CylinderGeometry(0.075,0.075,0.05,16), mat(0x2a323e,0.6,0.3)); hub.rotation.x=Math.PI/2; swp.add(hub);
    // CITY DRIVE badge on the wheel hub (our own badge, not the photo's logo)
    const bc=document.createElement("canvas"); bc.width=bc.height=128; const bx=bc.getContext("2d");
    bx.fillStyle="#101319"; bx.beginPath(); bx.arc(64,64,62,0,7); bx.fill();
    bx.lineWidth=6; bx.strokeStyle="#f5b942"; bx.beginPath(); bx.arc(64,64,55,0,7); bx.stroke();
    bx.fillStyle="#f5b942"; bx.font="900 42px Arial"; bx.textAlign="center"; bx.fillText("CD",64,74);
    bx.fillStyle="#8fa3c0"; bx.font="700 13px Arial"; bx.fillText("CITY DRIVE",64,99);
    const badge=new THREE.Mesh(new THREE.CircleGeometry(0.062,20), new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(bc)}));
    badge.position.set(0,0,-0.033); badge.rotation.y=Math.PI; swp.add(badge);
    grp.userData.steerWheel=swp;
    const column=box(0.08,0.08,0.34,0x14171c,0.41,0.95,0.32,0.7); column.rotation.x=-0.18; ig.add(column); // steering column, dash to wheel hub
    // centre console + gear lever, sitting on the cowl cover (carbon trim)
    const consoleBox=box(0.40,0.12,0.55,0x15181e,0.02,0.87,-0.35,0.9,0.02); ig.add(consoleBox); // centre console — low and set back between the seats, so it reads as a console, not a tabletop in front of the driver
    const lever=box(0.045,0.17,0.045,0x2c3646,0.12,0.96,-0.18,0.5,0.6); lever.rotation.x=-0.25; ig.add(lever);
    ig.add(box(0.085,0.05,0.085,0x14171c,0.12,1.03,-0.205,0.6,0.3)); // gear knob
    // P R N D selector plate on the console face — the lit letter is the live gear
    const pc=document.createElement("canvas"); pc.width=128; pc.height=36;
    const pctx=pc.getContext("2d"); drawGearPlate(pctx,"P");
    const ptex=new THREE.CanvasTexture(pc);
    const gplate=new THREE.Mesh(new THREE.PlaneGeometry(0.17,0.048), new THREE.MeshBasicMaterial({map:ptex}));
    gplate.position.set(0.02,0.952,-0.30); gplate.rotation.set(-0.55,Math.PI,0); ig.add(gplate); // angled plate resting ON the console top (it used to float behind the console)
    grp.userData.gearPlate={ctx:pctx, tex:ptex, last:"P"};
    for(const s of [-1,1]){ const pil=box(0.05,0.66,0.05,color,s*0.74,1.14,0.76,0.4,0.4); pil.rotation.x=0.32; ig.add(pil); } // A-pillars — slim + wide-set so they frame the windshield instead of walling it
    ig.add(box(0.46,0.11,0.035,0x14171c,-0.10,1.35,0.78,0.5,0.3)); // rear-view mirror housing — top-right of the driver's view, like the reference photo
    const mir=new THREE.Mesh(new THREE.PlaneGeometry(0.42,0.085), new THREE.MeshBasicMaterial({color:0xbcd2e8}));
    mir.position.set(-0.10,1.35,0.749); mir.rotation.y=Math.PI; ig.add(mir);
    // glovebox seam / handle on the passenger side (cockpit detail, audit N3).
    // (No sun visors: this cabin's roofline sits almost at the driver's eye
    // height, so a visor panel hangs as a black slab across the windshield —
    // tried in the first v25 pass, removed on the probe frames.)
    ig.add(box(0.56,0.012,0.012,0x39424e,-0.45,0.93,0.420,0.5,0.4)); // glovebox seam
    ig.add(box(0.20,0.018,0.02,0x9aa7ba,-0.45,0.895,0.412,0.35,0.7)); // glovebox handle
    // front seats + headrests, interior door cards with pulls, dome light
    for(const sx of [-0.42,0.42]){ ig.add(box(0.52,0.14,0.55,0x232830,sx,0.62,-0.62,0.95,0)); ig.add(box(0.52,0.62,0.13,0x232830,sx,0.95,-0.92,0.95,0));
      const hr=box(0.3,0.2,0.1,0x1b2027,sx,1.36,-0.95,0.95,0); ig.add(hr);
      if(sx>0) grp.userData.shellParts.push(hr); } // V30 (F5): the DRIVER headrest (x 0.27..0.57, top y 1.46, front face z -0.90) sits ~6 cm dead ahead of the cockpit eye (0.26,1.48,-0.96) and filled the windshield centre as a solid bar. Hidden with the shell parts in cockpit view only; chase/close views keep it.
    for(const sx of [-1,1]){ ig.add(box(0.04,0.5,1.5,0x1e242d,sx*0.83,0.82,-0.1,0.9,0.02)); ig.add(box(0.02,0.04,0.34,0x39424e,sx*0.8,0.95,0.15,0.5,0.6)); }
    const dome=new THREE.Mesh(new THREE.BoxGeometry(0.22,0.02,0.12), new THREE.MeshBasicMaterial({color:0xfff3c4})); dome.position.set(0,1.28,-0.3); ig.add(dome);
    const liner=box(1.5,0.02,1.25,0x23272e,0,1.29,-0.47,0.5,0.2); ig.add(liner); // headliner (hidden in cockpit view)
    grp.userData.shellParts.push(liner);
  }
  const wR=style==="jeep"?0.47:(style==="suv"?0.43:0.36), wW=style==="sedan"?0.3:0.37, wX=style==="sedan"?0.85:0.88, wZ=style==="suv"?1.48:(style==="jeep"?1.42:1.35);
  const wheelG=new THREE.CylinderGeometry(wR,wR,wW,16); wheelG.rotateZ(Math.PI/2);
  const wheelM=mat(0x0b0c0e,0.95), hubM=mat(0xc9d2dd,0.28,0.85), spokeM=mat(0x39424e,0.4,0.7);
  const wheels=[];
  for(const [wx,wz] of [[-wX,wZ],[wX,wZ],[-wX,-wZ],[wX,-wZ]]){
    const pivot=new THREE.Group(); pivot.position.set(wx,wR,wz);
    const spin=new THREE.Group(); pivot.add(spin);
    const w=new THREE.Mesh(wheelG, wheelM); w.castShadow=true; spin.add(w);
    const hub=new THREE.Mesh(new THREE.CylinderGeometry(wR*0.5,wR*0.5,wW+0.02,12), hubM); hub.rotation.z=Math.PI/2; spin.add(hub);
    for(let sp=0;sp<3;sp++){ const spoke=new THREE.Mesh(new THREE.BoxGeometry(wW+0.04,wR*0.82,0.09), spokeM); spoke.rotation.x=sp*Math.PI/3; spin.add(spoke); }
    pivot.userData.spin=spin;
    grp.add(pivot); wheels.push(pivot); }
  grp.userData.wheels=wheels;
  return grp;
}

/* ---------------- PlayerCar + VehiclePhysics ---------------- */
function spawnPlayer(){
  if(player){ scene.remove(player.mesh); }
  const def=carDef(SAVE.currentCar), st=carStats(SAVE.currentCar);
  const mesh=makeCarMesh(def.color, {interior:true, style:def.style});
  mesh.position.set(0,0,40); scene.add(mesh);
  player={ mesh:mesh, pos:new THREE.Vector3(0,0,40), heading:Math.PI, speed:0, steerVis:0, wheelSpin:0, airborne:0, vy:0, y:0, stats:st, def:def, bumpCd:0, prevSupY:0, onRamp:false, rampPitchVis:0 };
  // Headlights for the night shift: a real spotlight plus a soft pool of
  // light on the road ahead (the pool guarantees the lit road reads clearly
  // even on Low graphics). Intensity is driven by stepDayNight — off by day.
  const hl=new THREE.SpotLight(0xffe9b8, 0, 55, 0.55, 0.8, 1.3); hl.position.set(0,0.72,1.85); mesh.add(hl); // v27: narrower cone + softer edge — the old wide cone flooded the hood / body top and the near road with flat white light at night (washout in Saleem's cockpit screenshot)
  hl.target.position.set(0,0,17); mesh.add(hl.target); player.headlight=hl;
  const hpc=document.createElement("canvas"); hpc.width=hpc.height=128; const hpx=hpc.getContext("2d");
  const grd=hpx.createRadialGradient(64,64,6,64,64,62); grd.addColorStop(0,"rgba(255,236,190,0.85)"); grd.addColorStop(1,"rgba(255,236,190,0)");
  hpx.fillStyle=grd; hpx.fillRect(0,0,128,128);
  const pool=new THREE.Mesh(new THREE.PlaneGeometry(7.5,12), new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(hpc), transparent:true, opacity:0, blending:THREE.AdditiveBlending, depthWrite:false}));
  pool.rotation.x=-Math.PI/2; pool.position.set(0,0.12,7.6); mesh.add(pool); player.hlPool=pool;
  // Soft cabin fill light (like a dome light): lifts the dash, wheel, vents
  // and screens out of blackness at dusk / night so the cockpit geometry
  // stays readable in every shift of the day/night cycle.
  const cabinFill=new THREE.PointLight(0xffe9c4, 1.35, 3.0, 1.8); cabinFill.position.set(0.15,1.36+((def.style==="suv"||def.style==="jeep")?0.30:0),-0.38); mesh.add(cabinFill); // rides up with the raised cabin in the tall bodies
  camPos.set(0,2.9,46.8); // start exactly at the locked chase framing (dist 6.8, height 2.9 — no opening zoom-out)
}
function resetPlayerToStart(){ if(!player) return; player.pos.set(0,0,40); player.heading=Math.PI; player.speed=0; player.y=0; player.vy=0; player.airborne=0; player.prevSupY=0; player.onRamp=false; player.rampPitchVis=0; }

function stepPlayer(dt){
  const p=player, st=p.stats;
  const k=G.keys, t=G.touch;
  const gas=(k["KeyW"]||k["ArrowUp"]||t.gas)?1:0;
  const brk=(k["KeyS"]||k["ArrowDown"]||t.brake)?1:0;
  const left=(k["KeyA"]||k["ArrowLeft"]||t.left)?1:0;
  const right=(k["KeyD"]||k["ArrowRight"]||t.right)?1:0;
  const hand=(k["Space"]||t.hand)?1:0;
  p.input={gas:gas,brk:brk,left:left,right:right,hand:hand};
  p.fuel=clamp((p.fuel==null?82:p.fuel)-Math.abs(p.speed)*dt*0.006,4,100);
  const maxF=st.top, maxR=10;
  if(p.airborne>0){ /* no control mid-air except drift of heading */ }
  else{
    if(gas) p.speed+=st.accel*dt*(1-Math.max(0,p.speed)/ (maxF*1.15));
    else if(brk){ if(p.speed>0.6) p.speed-=st.brake*dt; else p.speed=Math.max(-maxR, p.speed-8*dt); }
    else { p.speed-=p.speed*0.55*dt; if(Math.abs(p.speed)<0.05) p.speed=0; }
    if(hand) p.speed-=p.speed*2.4*dt;
    p.speed=clamp(p.speed,-maxR,maxF);
    // mountain slope: gravity holds the car back on climbs, pushes it on descents
    const gFx=Math.sin(p.heading), gFz=Math.cos(p.heading);
    const gF=groundHeightAt(p.pos.x+gFx*2.4, p.pos.z+gFz*2.4), gB=groundHeightAt(p.pos.x-gFx*2.4, p.pos.z-gFz*2.4);
    p.grade=(gF-gB)/4.8; p.speed-=p.grade*13*dt; p.speed=clamp(p.speed,-maxR,maxF);
    const steerIn=clamp(((left?1:0)-(right?1:0))+(t.wheel||0),-1,1); // arrow buttons + analog on-screen wheel
    const sens=(SAVE.settings.steerSens||100)/100;
    const targetSteer=steerIn*0.55*sens;
    p.steerVis=lerp(p.steerVis, targetSteer, clamp(dt*9*Math.max(0.6,sens),0,1));
    const spdF=clamp(Math.abs(p.speed)/9,0,1);
    if(Math.abs(p.speed)>0.15) p.heading+=p.steerVis*1.55*dt*spdF*Math.sign(p.speed)*(hand?1.35:1)*st.grip;
  }
  // Ground / ramp support is applied AFTER the position update below, on
  // the car's NEW position (see supportHeightAt). The old code set y here,
  // on the pre-move position, and only lifted the car on the ramp while it
  // was fast AND pointing north — a slow, angled, sideways or backward
  // approach dropped y to 0, the middle of the visible wedge, so the car
  // drove straight INTO the jump stand instead of up it.
  const fx=Math.sin(p.heading), fz=Math.cos(p.heading);
  let nx=p.pos.x+fx*p.speed*dt, nz=p.pos.z+fz*p.speed*dt;
  nx=clamp(nx,-298,298); nz=clamp(nz,-600,298); // south = beach wall, north = through the gate to the summit
  const hit=circleHitsBuildings(nx,nz,1.35);
  if(hit && hit.c.pole && hit.c.pole.st===0 && Math.abs(p.speed)>3){
    // BREAKABLE STREET LIGHT: a real hit at speed knocks the pole down (it
    // falls away from the car and stays down for the session); the car loses
    // speed from the impact but is not walled by a falling pole. At crawl
    // speed the pole stays solid — the normal bump below handles it.
    const pl=hit.c.pole; pl.st=1; pl.t=0; pl.ax=fz; pl.az=-fx;
    const ci=colliders.indexOf(hit.c); if(ci>=0) colliders.splice(ci,1);
    p.speed*=0.55; AudioMan.bump(); p.bumpCd=0.4;
  }
  else if(hit){ if(p.bumpCd<=0 && Math.abs(p.speed)>6){ AudioMan.bump(); p.bumpCd=0.4; }
    // slide: try axis-separated move
    if(!circleHitsBuildings(nx,p.pos.z,1.35)) nz=p.pos.z; else if(!circleHitsBuildings(p.pos.x,nz,1.35)) nx=p.pos.x;
    else { nx=p.pos.x; nz=p.pos.z; }
    p.speed*=0.25;
  }
  p.bumpCd=Math.max(0,p.bumpCd-dt);
  p.pos.x=nx; p.pos.z=nz;
  // traffic collision (soft)
  for(const c of traffic){ const dx=p.pos.x-c.pos.x, dz=p.pos.z-c.pos.z; const d2=dx*dx+dz*dz;
    if(d2<9.5 && d2>0.001){ const d=Math.sqrt(d2); const push=(3.1-d)*3.2*dt; p.pos.x+=dx/d*push; p.pos.z+=dz/d*push; p.speed*=0.92; } }
  // ---- Solid ground follow, on the NEW position ----
  // The car rests on supportHeightAt() — terrain height or the ramp wedge,
  // whichever is taller — at ANY speed and ANY approach angle, so it can
  // never sink into or drive through the jump stand. On the wedge the nose
  // pitch is sampled ahead/behind the car so the body lies parallel to the
  // slope; a flat car on the old code buried its front wheels ~0.4 m into
  // the ramp face.
  const supY=supportHeightAt(p.pos.x,p.pos.z);
  p.onRamp=rampSurfY(p.pos.x,p.pos.z)>0.001;
  if(p.onRamp){
    const sfx=Math.sin(p.heading), sfz=Math.cos(p.heading);
    const hF=supportHeightAt(p.pos.x+sfx*1.5,p.pos.z+sfz*1.5), hB=supportHeightAt(p.pos.x-sfx*1.5,p.pos.z-sfz*1.5);
    const pTarget=-Math.atan((hF-hB)/3.0)*Math.cos(p.heading);
    p.rampPitchVis=lerp(p.rampPitchVis||0, pTarget, clamp(dt*12,0,1));
  }
  if(p.airborne>0){
    p.vy-=13*dt; p.y+=p.vy*dt;
    if(p.y<=supY){ p.y=supY; p.airborne=0; p.vy=0; if(G.mission&&G.mission.def.stunt) stuntLanded(); }
  }
  else if((p.prevSupY||0)>3.2 && supY<(p.prevSupY||0)-1.5 && Math.cos(p.heading)<-0.5 && p.speed>6){
    // Crossed the ramp's top edge at speed between frames: LAUNCH. Testing
    // the support DROP (not a narrow z window) means a fast car can never
    // skip the launch and fall inside the wedge.
    p.airborne=1; p.vy=3.8+p.speed*0.20; p.y=p.prevSupY;
    if(G.mission&&G.mission.def.stunt) stuntCheckSpeed();
  }
  else if(supY<p.y-0.9 && Math.abs(p.speed)>2){ p.airborne=1; p.vy=0; } // rolled off a ledge (ramp top/side at low speed): fall, don't snap through the air
  else p.y=supY;
  p.prevSupY=supY;
  // mesh update + suspension bob
  const bob=p.airborne>0?0:Math.sin(G.time*22)*0.012*clamp(Math.abs(p.speed)/10,0,1);
  // Ride height +0.07 (was +0.02): the VISIBLE road surfaces sit above the
  // physics height 0 — city road planes at y .04/.06, snow layers .075/.095,
  // mountain road ribbon at h+.07, summit pad at h+.07. At +0.02 the tyre
  // bottoms (mesh-local y=0) sat BELOW the road surface, so the wheels
  // looked sunk into the ground everywhere. +0.07 rests them on the road.
  p.mesh.position.set(p.pos.x, p.y+bob+0.07, p.pos.z);
  p.mesh.rotation.set(0,p.heading,0);
  p.mesh.rotation.z=clamp(-p.steerVis*clamp(Math.abs(p.speed)/st.top,0,1)*0.55,-0.06,0.06); // body roll in corners
  if(p.airborne>0) p.mesh.rotation.x=-0.16;
  else if(p.onRamp) p.mesh.rotation.x=p.rampPitchVis||0; // nose follows the ramp slope
  else if(p.grade) p.mesh.rotation.x=-Math.atan(p.grade)*0.85; // nose follows the mountain slope
  p.wheelSpin+=p.speed*dt/0.36;
  const ws=p.mesh.userData.wheels;
  ws.forEach((w,i)=>{ w.rotation.y=(i<2)? -p.steerVis*0.9 : 0; if(w.userData.spin) w.userData.spin.rotation.x=p.wheelSpin; });
  // live light states: brake / reverse / indicators follow the real inputs
  const uud=p.mesh.userData, inp=p.input||{};
  if(uud.brakeMats) for(const bm of uud.brakeMats) bm.color.setHex((inp.brk||inp.hand)?0xff2a1e:(p.speed<-0.3?0xd92c22:0x8f1d1d));
  if(uud.revMat) uud.revMat.color.setHex(p.speed<-0.3?0xf4f8ff:0x3a3f45);
  if(uud.indMats){ const blink=Math.floor(G.time*2.4)%2===0; uud.indMats.L.color.setHex((inp.left&&blink)?0xffa726:0x59390a); uud.indMats.R.color.setHex((inp.right&&blink)?0xffa726:0x59390a); }
  // engine audio
  const rpm=clamp(Math.abs(p.speed)/st.top,0,1);
  AudioMan.setEngine(rpm, (gas||brk)?1:0.3);
  AudioMan.setAmbient(clamp(Math.abs(p.speed)/st.top,0,1));
}

/* ---------------- Motorcycle + rider traffic ----------------
   Procedural low-poly motorcycle with visible rider silhouette. This is an
   original in-project asset, not a ripped game asset. ---------------- */
function makeBikeMesh(color){
  const g=new THREE.Group();
  const frame=mat(0x303943,0.58,0.62), rubber=mat(0x101216,0.96), chrome=mat(0xb9c4cf,0.28,0.82);
  const paint=new THREE.MeshStandardMaterial({color,roughness:0.34,metalness:0.42});
  const wheelGeo=new THREE.TorusGeometry(0.34,0.085,10,22);
  const wheels=[];
  for(const z of [-0.82,0.82]){ const pivot=new THREE.Group(); pivot.position.set(0,0.38,z); const w=new THREE.Mesh(wheelGeo,rubber); w.rotation.y=Math.PI/2; pivot.add(w);
    const hub=new THREE.Mesh(new THREE.CylinderGeometry(0.12,0.12,0.16,12),chrome); hub.rotation.z=Math.PI/2; pivot.add(hub); g.add(pivot); wheels.push(pivot); }
  const spine=new THREE.Mesh(new THREE.CylinderGeometry(0.075,0.075,0.82,10),frame); spine.position.set(0,0.68,0); g.add(spine);
  const engine=new THREE.Mesh(new THREE.BoxGeometry(0.42,0.34,0.42),mat(0x59616a,0.7,0.55)); engine.position.set(0,0.64,0.05); g.add(engine);
  const tank=new THREE.Mesh(new THREE.SphereGeometry(0.29,14,10),paint); tank.scale.set(0.9,0.72,1.22); tank.position.set(0,1.02,0.02); g.add(tank);
  const seat=new THREE.Mesh(new THREE.BoxGeometry(0.43,0.12,0.58),mat(0x17191d,0.92)); seat.position.set(0,1.05,-0.42); g.add(seat);
  const fork=new THREE.Mesh(new THREE.CylinderGeometry(0.045,0.055,0.74,8),chrome); fork.position.set(0,0.75,0.68); fork.rotation.x=-0.12; g.add(fork);
  const handle=new THREE.Mesh(new THREE.CylinderGeometry(0.035,0.035,0.72,8),frame); handle.rotation.z=Math.PI/2; handle.position.set(0,1.26,0.64); g.add(handle);
  const lamp=new THREE.Mesh(new THREE.SphereGeometry(0.14,12,8),new THREE.MeshStandardMaterial({color:0xfff2cf,emissive:0xffd77a,emissiveIntensity:0.45})); lamp.position.set(0,1.08,0.79); g.add(lamp);
  const tail=new THREE.Mesh(new THREE.BoxGeometry(0.22,0.10,0.10),mat(0xc32626,0.5)); tail.position.set(0,0.95,-0.78); g.add(tail);
  // Seated rider: torso, limbs, helmet and hands are visibly separate.
  const rider=new THREE.Group(); const jacket=mat(0x263b58,0.88), pants=mat(0x20232a,0.94), skin=mat(0xb9825d,0.9), helmet=mat(0xe8ecf2,0.34,0.25);
  const torso=new THREE.Mesh(new THREE.CapsuleGeometry(0.19,0.40,4,8),jacket); torso.position.set(0,1.43,-0.36); torso.rotation.x=-0.28; rider.add(torso);
  const head=new THREE.Mesh(new THREE.SphereGeometry(0.19,14,12),helmet); head.position.set(0,1.78,-0.02); rider.add(head);
  const visor=new THREE.Mesh(new THREE.SphereGeometry(0.145,12,8),mat(0x243b52,0.22,0.45)); visor.scale.set(1,0.55,0.5); visor.position.set(0,1.79,0.13); rider.add(visor);
  const limb=new THREE.CylinderGeometry(0.065,0.085,0.56,8);
  for(const side of [-1,1]){ const arm=new THREE.Mesh(limb,jacket); arm.position.set(side*0.22,1.31,0.28); arm.rotation.x=-0.85; arm.rotation.z=side*0.22; rider.add(arm);
    const leg=new THREE.Mesh(new THREE.CylinderGeometry(0.085,0.09,0.58,8),pants); leg.position.set(side*0.15,1.03,-0.47); leg.rotation.x=0.72; rider.add(leg);
    const boot=new THREE.Mesh(new THREE.BoxGeometry(0.13,0.13,0.27),mat(0x111317,0.95)); boot.position.set(side*0.15,0.76,-0.18); rider.add(boot);
    const hand=new THREE.Mesh(new THREE.SphereGeometry(0.07,8,8),skin); hand.position.set(side*0.31,1.13,0.54); rider.add(hand); }
  g.add(rider); g.userData.wheels=wheels; g.userData.isBike=true;
  return g;
}

/* ---------------- TrafficManager (waypoint loops on the road grid) ---------------- */
const TRAFFIC_COLORS=[0xd8d8d8,0x8899aa,0xc23b3b,0x3b6dc2,0x53a06b,0xe0a52e,0x7755aa,0xf0f0f0];
function angLerp(a,b,t){ let d=(b-a)%(Math.PI*2); if(d>Math.PI)d-=Math.PI*2; if(d<-Math.PI)d+=Math.PI*2; return a+d*clamp(t,0,1); }
function spawnTraffic(){
  for(const c of traffic) scene.remove(c.mesh); traffic=[];
  const defs=[ {R:80,rev:false}, {R:160,rev:true}, {R:80,rev:true}, {R:160,rev:false}, {R:160,rev:true}, {R:80,rev:false}, {R:160,rev:false}, {R:240,rev:true}, {R:240,rev:false} ];
  defs.forEach((d,i)=>{
    const mesh=makeCarMesh(TRAFFIC_COLORS[i%TRAFFIC_COLORS.length],{style:["sedan","suv","sedan","sedan","suv","jeep","sedan"][i%7], taxi:i===3}); scene.add(mesh);
    let corners=[[-d.R,-d.R],[d.R,-d.R],[d.R,d.R],[-d.R,d.R]];
    if(d.rev) corners.reverse();
    // start each car mid-segment, spread around the loop, away from player start (0,40)
    const seg=i%4, f=0.25+((i*37)%50)/100;
    const A=corners[seg], B=corners[(seg+1)%4];
    const pos=new THREE.Vector3(lerp(A[0],B[0],f), 0, lerp(A[1],B[1],f));
    const heading=Math.atan2(B[0]-A[0], B[1]-A[1]);
    traffic.push({mesh:mesh, corners:corners, target:(seg+1)%4, pos:pos, heading:heading, speed:7.5+(i%3)*1.6, cruise:7.5+(i%3)*1.6, wheelSpin:0});
    mesh.position.copy(pos); mesh.rotation.y=heading;
  });
  const bikeDefs=[{R:80,rev:false},{R:160,rev:true},{R:240,rev:false},{R:160,rev:false}];
  bikeDefs.forEach((d,i)=>{
    const mesh=makeBikeMesh([0xe23b32,0x1e6bd6,0xf2b632,0x252a31][i]); scene.add(mesh);
    let corners=[[-d.R,-d.R],[d.R,-d.R],[d.R,d.R],[-d.R,d.R]]; if(d.rev) corners.reverse();
    const seg=(i+1)%4, f=0.18+((i*23)%45)/100, A=corners[seg], B=corners[(seg+1)%4];
    const pos=new THREE.Vector3(lerp(A[0],B[0],f),0,lerp(A[1],B[1],f));
    const heading=Math.atan2(B[0]-A[0],B[1]-A[1]);
    traffic.push({mesh,corners,target:(seg+1)%4,pos,heading,speed:9.5+i*0.8,cruise:9.5+i*0.8,wheelSpin:0,isBike:true});
    mesh.position.copy(pos); mesh.rotation.y=heading;
  });
}
function stepTraffic(dt){
  for(const c of traffic){
    const B=c.corners[c.target], A=c.corners[(c.target+3)%4];
    const sdx=B[0]-A[0], sdz=B[1]-A[1]; const sl=Math.hypot(sdx,sdz)||1;
    // lane offset: right-hand side of travel direction
    const rx=sdz/sl, rz=-sdx/sl;
    const tx=B[0]+rx*LANE, tz=B[1]+rz*LANE;
    const dx=tx-c.pos.x, dz=tz-c.pos.z, dist=Math.hypot(dx,dz);
    if(dist<7){ c.target=(c.target+1)%4; }
    const desired=Math.atan2(dx,dz);
    c.heading=angLerp(c.heading, desired, dt*2.2);
    // safe spacing: slow down if someone is ahead
    let target=c.cruise;
    const fx=Math.sin(c.heading), fz=Math.cos(c.heading);
    const checkAhead=(ox,oz)=>{ const ax=ox-c.pos.x, az=oz-c.pos.z; const fwd=ax*fx+az*fz; const side=Math.abs(ax*fz-az*fx);
      if(fwd>0&&fwd<11&&side<2.6) target=Math.min(target, Math.max(0,(fwd-5)*1.4)); };
    for(const o of traffic){ if(o!==c) checkAhead(o.pos.x,o.pos.z); }
    if(player) checkAhead(player.pos.x, player.pos.z);
    c.speed=lerp(c.speed, target, clamp(dt*2.5,0,1));
    c.pos.x+=Math.sin(c.heading)*c.speed*dt;
    c.pos.z+=Math.cos(c.heading)*c.speed*dt;
    c.mesh.position.set(c.pos.x, 0.07, c.pos.z); // same ride height as the player car: traffic tyres also rested below the road planes at 0.02
    c.mesh.rotation.y=c.heading;
    c.wheelSpin+=c.speed*dt/0.36;
    const steerA=clamp((desired-c.heading+Math.PI*3)%(Math.PI*2)-Math.PI,-0.5,0.5);
    if(c.mesh.userData.wheels) c.mesh.userData.wheels.forEach((w,i)=>{ if(w.userData.spin) w.userData.spin.rotation.x=c.wheelSpin; else if(c.isBike) w.rotation.x=c.wheelSpin; if(i<2&&!c.isBike) w.rotation.y=-steerA; });
    if(c.mesh.userData.brakeMats){ const bc=(target<c.speed-0.4)?0xff2a1e:0x8f1d1d; for(const bm of c.mesh.userData.brakeMats) bm.color.setHex(bc); }
  }
}

/* ---------------- Police (escape mission) ---------------- */
function spawnPolice(){
  removePolice();
  const mesh=makeCarMesh(0xf2f2f2,{police:true}); scene.add(mesh);
  const px=clamp(player.pos.x+26,-280,280), pz=clamp(player.pos.z+26,-280,280);
  police={mesh:mesh, pos:new THREE.Vector3(px,0,pz), heading:0, speed:0, wheelSpin:0, caught:0};
  mesh.position.copy(police.pos);
}
function removePolice(){ if(police){ scene.remove(police.mesh); police=null; } }
function stepPolice(dt){
  if(!police||!player) return;
  const p=police;
  const dx=player.pos.x-p.pos.x, dz=player.pos.z-p.pos.z, dist=Math.hypot(dx,dz);
  const desired=Math.atan2(dx,dz);
  p.heading=angLerp(p.heading, desired, dt*1.9);
  const top=player.stats.top*0.94+3;
  let target=dist>8? top : Math.min(top, Math.abs(player.speed)+4);
  p.speed=lerp(p.speed, target, clamp(dt*1.6,0,1));
  let nx=p.pos.x+Math.sin(p.heading)*p.speed*dt, nz=p.pos.z+Math.cos(p.heading)*p.speed*dt;
  if(!circleHitsBuildings(nx,nz,1.3)){ p.pos.x=nx; p.pos.z=nz; } else { p.heading+=dt*2.4; }
  p.mesh.position.set(p.pos.x,0.02,p.pos.z); p.mesh.rotation.y=p.heading;
  p.wheelSpin+=p.speed*dt/0.36;
  p.mesh.userData.wheels.forEach(w=>{ if(w.userData.spin) w.userData.spin.rotation.x=p.wheelSpin; });
  if(p.mesh.userData.lightbar){ const on=Math.floor(G.time*4)%2===0;
    p.mesh.userData.lightbar.material.color.setHex(on?0x4466ff:0x112266);
    if(p.mesh.userData.lightbar2) p.mesh.userData.lightbar2.material.color.setHex(on?0x661111:0xff4444); }
  if(dist<4.2){ p.caught+=dt; if(p.caught>1.1) failMission("The police caught you! 🚓"); }
  else p.caught=Math.max(0,p.caught-dt*1.5);
}

/* ---------------- MissionManager ---------------- */
function makeMarker(){
  const grp=new THREE.Group();
  const beam=new THREE.Mesh(new THREE.CylinderGeometry(2.6,2.6,26,18,1,true),
    new THREE.MeshBasicMaterial({color:0xffc93c, transparent:true, opacity:0.35, side:THREE.DoubleSide, depthWrite:false}));
  beam.position.y=13; grp.add(beam);
  const ring=new THREE.Mesh(new THREE.TorusGeometry(3.1,0.28,10,28), new THREE.MeshBasicMaterial({color:0xffc93c}));
  ring.rotation.x=Math.PI/2; ring.position.y=0.35; grp.add(ring);
  // Floating name label above the beam, readable through buildings
  // (depthTest off) — the player can SEE what this marker is from anywhere.
  const lc=document.createElement("canvas"); lc.width=512; lc.height=112;
  const ltex=new THREE.CanvasTexture(lc);
  const spr=new THREE.Sprite(new THREE.SpriteMaterial({map:ltex, depthTest:false, transparent:true}));
  spr.scale.set(17,3.7,1); spr.position.y=20.5; spr.renderOrder=999; grp.add(spr);
  grp.visible=false; scene.add(grp);
  return {grp:grp, ring:ring, labelCanvas:lc, labelTex:ltex};
}
function setMarkerLabel(text){
  if(!marker||!marker.labelCanvas) return;
  const c=marker.labelCanvas, g=c.getContext("2d");
  g.clearRect(0,0,512,112);
  g.fillStyle="rgba(8,14,28,0.88)"; g.strokeStyle="#ffc93c"; g.lineWidth=6;
  g.beginPath(); if(g.roundRect) g.roundRect(6,6,500,100,22); else g.rect(6,6,500,100); g.fill(); g.stroke();
  g.fillStyle="#ffffff"; g.textAlign="center"; g.textBaseline="middle";
  let t=(text||"OBJECTIVE").toUpperCase(); if(t.length>28) t=t.slice(0,28);
  g.font="900 "+(t.length>20?35:42)+"px Arial";
  g.fillText(t,256,58);
  marker.labelTex.needsUpdate=true;
}
function ensureMarker(){ if(!marker) marker=makeMarker(); }
function setMarker(x,z,color,label){ ensureMarker(); marker.grp.position.set(x,0,z); marker.grp.visible=true;
  marker.grp.children[0].material.color.setHex(color); marker.ring.material.color.setHex(color);
  setMarkerLabel(label); }
function hideMarker(){ if(marker) marker.grp.visible=false; }
function makePassenger(x,z){
  const grp=new THREE.Group();
  const body=box(0.55,0.85,0.35,0xd94f70,0,0.95,0); grp.add(body);
  const head=new THREE.Mesh(new THREE.SphereGeometry(0.24,10,10), mat(0xe8b48c,0.7)); head.position.y=1.62; grp.add(head);
  grp.position.set(x,0,z); scene.add(grp); return grp;
}
function clearMissionProps(){ hideMarker(); if(passengerMesh){ scene.remove(passengerMesh); passengerMesh=null; } removePolice(); }

function startMission(id){
  const def=MISSIONS.find(m=>m.id===id); if(!def) return;
  clearMissionProps();
  G.mission={ def:def, step:0, timeLeft:def.time, state:"run", stuntAir:0, stuntSpeed:0, done:false };
  const s=def.steps[0]; setMarker(s.x, s.z, def.id==="escape"?0x34d399:0xffc93c, def.icon+" "+s.label);
  if(def.id==="taxi") passengerMesh=makePassenger(s.x+3.4, s.z+2);
  if(def.police) spawnPolice();
  showBanner(def.icon+" "+def.name, def.steps[0].label+" — reward "+fmt$(def.reward)+" · follow the gold arrow + named marker");
  updateMissionHUD();
}
function endMissionCleanup(){ G.mission=null; clearMissionProps(); updateMissionHUD(); }
function missionReward(def){ return def.reward; }
function completeMission(){
  const m=G.mission; if(!m||m.done) return; m.done=true;
  const reward=missionReward(m.def);
  const first=!SAVE.missionsDone[m.def.id];
  SAVE.missionsDone[m.def.id]=true; addCash(reward); persist();
  AudioMan.chime(true);
  G.result={ok:true, title:"🏆 Mission Complete!", text:m.def.name+" finished"+(first?" (first time!)":"")+". Great driving!", amt:"+"+fmt$(reward)};
  endMissionCleanup(); showResult();
}
function failMission(reason){
  const m=G.mission; if(!m||m.done) return; m.done=true;
  AudioMan.chime(false);
  G.result={ok:false, title:"❌ Mission Failed", text:reason||"Time ran out.", amt:""};
  endMissionCleanup(); showResult();
}
function stuntCheckSpeed(){ const m=G.mission; if(!m) return; m.stuntSpeed=Math.abs(player.speed)*3.6; }
function stuntLanded(){ const m=G.mission; if(!m||m.done) return;
  if(m.stuntSpeed>=60){ completeMission(); } else { showBanner("🛹 Too slow!", "You hit "+Math.round(m.stuntSpeed)+" km/h — need 60+ km/h. Try again!"); m.stuntSpeed=0; } }
function stepMission(dt){
  const m=G.mission; if(!m||m.done||G.mode!=="play"||G.paused) return;
  m.timeLeft-=dt;
  if(m.timeLeft<=0){ failMission("Time ran out on "+m.def.name+"."); return; }
  if(m.def.stunt){ if(player.airborne>0) m.stuntAir+=dt; }
  const s=m.def.steps[m.step]; if(!s) return;
  const dx=player.pos.x-s.x, dz=player.pos.z-s.z, dist=Math.hypot(dx,dz);
  m.dist=dist;
  if(marker){ marker.ring.rotation.z+=dt*1.5; marker.grp.position.y=Math.sin(G.time*2.4)*0.15; }
  if(!m.def.stunt && dist<6.5 && Math.abs(player.speed)<14){
    if(m.def.id==="taxi"&&m.step===0){ if(passengerMesh){ scene.remove(passengerMesh); passengerMesh=null; } showBanner("🚕 Passenger in!", m.def.steps[1].label); AudioMan.click(); }
    if(m.def.id==="delivery"&&m.step===0){ showBanner("📦 Package collected!", m.def.steps[1].label); AudioMan.click(); }
    if(m.def.id==="race"){ showBanner("🏁 Checkpoint "+(m.step+1)+"/"+m.def.steps.length, m.step<m.def.steps.length-1? m.def.steps[m.step+1].label : "Finish!"); AudioMan.click(); }
    m.step++;
    if(m.step>=m.def.steps.length){ completeMission(); return; }
    const ns=m.def.steps[m.step]; setMarker(ns.x, ns.z, m.def.id==="escape"?0x34d399:0xffc93c, m.def.icon+" "+ns.label);
  }
  updateMissionHUD();
}

/* ---------------- HUD + Minimap ---------------- */
function updateMissionHUD(){
  const boxEl=$("missionBox"); const m=G.mission;
  const nav=$("navArrow");
  if(!m){ if(nav) nav.classList.add("hidden");
    boxEl.innerHTML=""; boxEl.classList.add("hidden"); return; } // Free Drive: NO text panel at all — clean view, only essentials on screen
  boxEl.classList.remove("hidden");
  const s=m.def.steps[m.step];
  const t=Math.max(0,Math.ceil(m.timeLeft));
  boxEl.innerHTML='<div class="mt">'+m.def.icon+" "+m.def.name+' <span class="stag">STEP '+(m.step+1)+'/'+m.def.steps.length+'</span></div><div>🎯 '+(s?s.label:"")+'</div>'+
    '<div class="md">📍 '+Math.round(m.dist||0)+' m — follow the gold arrow</div><div class="tm'+(t<=15?" low":"")+'">⏱ '+t+'s</div>';
  // Gold direction arrow: always points toward the current objective,
  // rotated relative to where the car is facing.
  if(nav){ if(s&&player){ nav.classList.remove("hidden");
      const rel=Math.atan2(s.x-player.pos.x, s.z-player.pos.z)-player.heading;
      const inn=$("navArrowIn"); if(inn) inn.style.transform="rotate("+Math.round(-rel*180/Math.PI-90)+"deg)";
    } else nav.classList.add("hidden"); }
}
/* Route along the road grid from the car to a target: snap both ends to
   the nearest streets and run a Manhattan path along real roads — the way
   a sat-nav draws its route. */
function navRoute(tx, tz){
  const nx=v=>ROADS_X.reduce((a,b)=>Math.abs(b-v)<Math.abs(a-v)?b:a);
  const nz=v=>ROADS_Z.reduce((a,b)=>Math.abs(b-v)<Math.abs(a-v)?b:a);
  const px=player.pos.x, pz=player.pos.z;
  const ax=nx(px), az=nz(tz), bx=nx(tx);
  const raw=[[px,pz],[ax,pz],[ax,az],[bx,az],[bx,tz],[tx,tz]];
  const pts=[];
  for(const p of raw){ const l=pts[pts.length-1]; if(!l||Math.abs(l[0]-p[0])>0.6||Math.abs(l[1]-p[1])>0.6) pts.push(p); }
  return pts;
}
function paintMap(g, ox, oy, w, h){
  // Google-Maps-style navigation map: a LIGHT map that reads clearly in
  // full day and at night (never a black grid). It follows the car,
  // north-up: pale land, white streets with grey casing, sand + sea in
  // the south, the mission route as a BLUE line along real streets to a
  // red destination pin, and the car as a blue navigation arrow that
  // moves and turns with the car.
  g.save();
  g.beginPath(); g.rect(ox,oy,w,h); g.clip();
  const tgt=(G.mission&&player)? G.mission.def.steps[G.mission.step] : null;
  let R=115; // visible radius in metres (Free Drive)
  if(tgt){ const d=Math.hypot(tgt.x-player.pos.x, tgt.z-player.pos.z); R=clamp(d*0.60+36, 100, 340); }
  const k=(Math.min(w,h)/2)/R, s=Math.min(w,h)/236;
  const ccx=player?player.pos.x:0, ccz=player?player.pos.z:0;
  const X=x=>ox+w/2+(x-ccx)*k, Y=z=>oy+h/2+(z-ccz)*k;
  // SMALL renders (the cockpit cluster panel + the centre nav screen) get a
  // higher-contrast palette: the pale HUD palette washes out to a blank
  // white rectangle at that size (audit M3). The 236 px HUD minimap keeps
  // the light palette.
  const small=h<160;
  const PAL=small? {land:"#bfd0dd", city:"#c9d6e2", block:"#a9bfd2", mtn:"#c9d4dd", peak:"#93a7ba", casing:"#7e93a8", road:"#f2f6f9", dash:"#c3d0da"}
                 : {land:"#dce8d2", city:"#e9edf0", block:"#dde4ea", mtn:"#e3e7ea", peak:"#b9c2ca", casing:"#bcc9d6", road:"#ffffff", dash:"#d5dde5"};
  // land: green-grey outside the city walls, pale city ground inside
  g.fillStyle=PAL.land; g.fillRect(ox,oy,w,h);
  g.fillStyle=PAL.city; g.fillRect(X(-300),Y(-300),600*k,600*k);
  // city blocks: a touch deeper than the ground, between the streets
  const BE=[-300,-167,-153,-87,-73,-7,7,73,87,153,167,300];
  g.fillStyle=PAL.block;
  for(let i=0;i<BE.length-1;i++) for(let j=0;j<BE.length-1;j++){
    const bx=X(BE[i]), bz=Y(BE[j]), bw=(BE[i+1]-BE[i])*k, bh=(BE[j+1]-BE[j])*k;
    if(bx+bw<ox||bx>ox+w||bz+bh<oy||bz>oy+h) continue;
    g.fillRect(bx+1,bz+1,Math.max(0,bw-2),Math.max(0,bh-2));
  }
  // mountains north of the gate
  g.fillStyle=PAL.mtn; g.fillRect(X(-340),Y(-660),680*k,360*k);
  g.fillStyle=PAL.peak;
  for(let mx=-315;mx<=315;mx+=63) for(let mz=-352;mz>=-610;mz-=86){
    const tx=X(mx), ty=Y(mz), ts=15*k;
    if(tx<ox-20||tx>ox+w+20||ty<oy-20||ty>oy+h+20) continue;
    g.beginPath(); g.moveTo(tx,ty-ts); g.lineTo(tx+ts,ty+ts*0.7); g.lineTo(tx-ts,ty+ts*0.7); g.closePath(); g.fill();
  }
  // beach sand + sea (south)
  g.fillStyle="#f2e0a8"; g.fillRect(X(-340),Y(236),680*k,64*k);
  g.fillStyle="#9ecdf0"; g.fillRect(X(-340),Y(297),680*k,80*k);
  // streets: grey casing, white surface, faint centre line
  const roadLines=(style,lw,dash)=>{ g.strokeStyle=style; g.lineWidth=lw; g.setLineDash(dash||[]);
    for(const z of ROADS_Z){ const y=Y(z); if(y<oy-16||y>oy+h+16) continue; g.beginPath(); g.moveTo(ox,y); g.lineTo(ox+w,y); g.stroke(); }
    for(const x of ROADS_X){ const xx=X(x); if(xx<ox-16||xx>ox+w+16) continue; g.beginPath(); g.moveTo(xx,oy); g.lineTo(xx,oy+h); g.stroke(); }
    g.setLineDash([]); };
  roadLines(PAL.casing, ROAD_W*k+2.2);
  roadLines(PAL.road, Math.max(1.2,ROAD_W*k));
  roadLines(PAL.dash, Math.max(0.7,0.8*k), [Math.max(2,7*k),Math.max(2,7*k)]);
  // BLUE route along real streets to the destination
  if(tgt){
    const pts=navRoute(tgt.x, tgt.z);
    g.lineJoin="round"; g.lineCap="round";
    for(const pass of [[ "#ffffff", 6.4*s+3 ],[ "#1a73e8", 3.8*s+1.6 ]]){
      g.strokeStyle=pass[0]; g.lineWidth=pass[1]; g.beginPath();
      pts.forEach((p,i)=>{ const mx=X(p[0]), my=Y(p[1]); if(i===0) g.moveTo(mx,my); else g.lineTo(mx,my); });
      g.stroke();
    }
  }
  // traffic + police
  for(const c of traffic){ g.fillStyle="#5a6d80"; const dx=X(c.pos.x), dy=Y(c.pos.z), ds=1.7*s+1.1; g.fillRect(dx-ds,dy-ds,ds*2,ds*2); }
  if(police){ g.fillStyle="#e23b30"; g.beginPath(); g.arc(X(police.pos.x),Y(police.pos.z),3.2*s+1.3,0,7); g.fill();
    g.strokeStyle="#ffffff"; g.lineWidth=1.2; g.beginPath(); g.arc(X(police.pos.x),Y(police.pos.z),3.2*s+1.3,0,7); g.stroke(); }
  // landmarks: stunt ramp + mountain gate
  g.fillStyle="#e07820"; const rx=X(0), ry=Y(160), rs=3.2*s+1.4; g.fillRect(rx-rs,ry-rs,rs*2,rs*2);
  g.fillStyle="#f5b301"; const gx=X(0), gy=Y(-300); g.fillRect(gx-rs,gy-rs,rs*2,rs*2);
  // destination: pulsing ring + red Google-style pin
  if(tgt){ const pr=6.2*s+2.6, pu=1+Math.sin(G.time*5)*0.16;
    const mx=clamp(X(tgt.x), ox+pr+3, ox+w-pr-3), mz=clamp(Y(tgt.z), oy+pr*2+3, oy+h-pr-3); // pin clamped INSIDE the map box — never clipped flat against the edge (audit M14)
    g.strokeStyle="rgba(234,67,53,.55)"; g.lineWidth=2; g.beginPath(); g.arc(mx,mz,pr*1.55*pu,0,7); g.stroke();
    g.fillStyle="#ea4335";
    g.beginPath(); g.moveTo(mx-pr*0.74,mz-pr*0.62); g.lineTo(mx+pr*0.74,mz-pr*0.62); g.lineTo(mx,mz+pr*0.95); g.closePath(); g.fill();
    g.beginPath(); g.arc(mx,mz-pr,pr,0,7); g.fill();
    g.fillStyle="#ffffff"; g.beginPath(); g.arc(mx,mz-pr,pr*0.46,0,7); g.fill(); }
  // the car: blue navigation arrow (white halo), turning with the car.
  // Canvas y grows with world +z (south), and the car's forward vector is
  // (sin h, cos h) — so the up-drawn arrow rotates by PI - heading.
  if(player){ const px=X(player.pos.x), pz=Y(player.pos.z), a=8.6*s+3.2;
    g.fillStyle="rgba(255,255,255,.92)"; g.beginPath(); g.arc(px,pz,a*1.28,0,7); g.fill();
    g.strokeStyle="rgba(31,41,55,.18)"; g.lineWidth=1; g.beginPath(); g.arc(px,pz,a*1.28,0,7); g.stroke();
    g.save(); g.translate(px,pz); g.rotate(Math.PI-player.heading);
    g.beginPath(); g.moveTo(0,-a); g.lineTo(a*0.78,a*0.84); g.lineTo(0,a*0.36); g.lineTo(-a*0.78,a*0.84); g.closePath();
    g.fillStyle="#1a73e8"; g.fill(); g.lineWidth=1.6*s+0.7; g.strokeStyle="#ffffff"; g.stroke();
    g.restore(); }
  // north badge (map is north-up)
  const nb=9.5*s+3.5, nxp=ox+w-nb-3.5, nyp=oy+nb+3.5;
  g.fillStyle="rgba(255,255,255,.92)"; g.beginPath(); g.arc(nxp,nyp,nb,0,7); g.fill();
  g.strokeStyle="rgba(31,41,55,.16)"; g.lineWidth=1; g.beginPath(); g.arc(nxp,nyp,nb,0,7); g.stroke();
  g.fillStyle="#3c4b5c"; g.font="900 "+Math.round(nb*1.05)+"px Arial"; g.textAlign="center"; g.fillText("N",nxp,nyp+nb*0.38);
  g.restore();
}
function drawMinimap(){
  if(!mmCtx) mmCtx=$("minimap").getContext("2d");
  paintMap(mmCtx,0,0,236,236);
}

/* ---------------- Full city map (tap the mini-map to open) ----------------
   The WHOLE world on one north-up map: every city street and how they
   connect, the city wall with its GOLD GATE in the north wall, the real
   mountain switchback road through the gate all the way to the SUMMIT,
   the beach + sea in the south, and the garage / gas station. The blue
   route follows real roads — through the gate and up the mountain road
   when the target is outside the city. Opening the map pauses the game;
   ← BACK / DRIVE resumes exactly where it left off. */
function fullRoute(tx, tz){
  const pts=[[player.pos.x, player.pos.z]];
  const inMtn=z=>z<-296;
  const snapX=v=>ROADS_X.reduce((a,b)=>Math.abs(b-v)<Math.abs(a-v)?b:a);
  const snapZ=v=>ROADS_Z.reduce((a,b)=>Math.abs(b-v)<Math.abs(a-v)?b:a);
  const nearIdx=(x,z)=>{ let bi=0, bd=1e12; for(let i=0;i<MTN_SAMPLES.length;i++){ const sm=MTN_SAMPLES[i], d=(sm.x-x)*(sm.x-x)+(sm.z-z)*(sm.z-z); if(d<bd){ bd=d; bi=i; } } return bi; };
  let cx=player.pos.x, cz=player.pos.z;
  if(inMtn(cz)&&MTN_SAMPLES.length){ const bi=nearIdx(cx,cz); for(let i=bi;i>=0;i-=4) pts.push([MTN_SAMPLES[i].x, MTN_SAMPLES[i].z]); pts.push([0,-296]); cx=0; cz=-296; }
  if(inMtn(tz)&&MTN_SAMPLES.length){
    const sx=snapX(cx); pts.push([sx,cz]); pts.push([sx,-160]); pts.push([0,-160]); pts.push([0,-296]);
    const ti=nearIdx(tx,tz); for(let i=0;i<=ti;i+=4) pts.push([MTN_SAMPLES[i].x, MTN_SAMPLES[i].z]); pts.push([tx,tz]);
  } else {
    const sx=snapX(cx), szt=snapZ(tz), sxt=snapX(tx);
    pts.push([sx,cz]); pts.push([sx,szt]); pts.push([sxt,szt]); pts.push([sxt,tz]); pts.push([tx,tz]);
  }
  const out=[]; for(const p of pts){ const l=out[out.length-1]; if(!l||Math.abs(l[0]-p[0])>0.6||Math.abs(l[1]-p[1])>0.6) out.push(p); }
  return out;
}
function paintFullMap(g, w, h){
  const WX0=-348, WX1=348, WZ0=-672, WZ1=388;
  const k=Math.min(w/(WX1-WX0), h/(WZ1-WZ0));
  const ox=(w-(WX1-WX0)*k)/2, oy=(h-(WZ1-WZ0)*k)/2;
  const X=x=>ox+(x-WX0)*k, Y=z=>oy+(z-WZ0)*k;
  g.save();
  // land, then the mountain zone north of the wall
  g.fillStyle="#dce8d2"; g.fillRect(0,0,w,h);
  g.fillStyle="#e3e7ea"; g.fillRect(X(-340),Y(-660),680*k,360*k);
  g.fillStyle="#b9c2ca";
  for(let mx=-315;mx<=315;mx+=63) for(let mz=-352;mz>=-610;mz-=86){
    const tx=X(mx), ty=Y(mz), ts=15*k;
    g.beginPath(); g.moveTo(tx,ty-ts); g.lineTo(tx+ts,ty+ts*0.7); g.lineTo(tx-ts,ty+ts*0.7); g.closePath(); g.fill();
  }
  g.fillStyle="rgba(90,105,125,.6)"; g.font="900 15px Arial"; g.textAlign="left";
  g.fillText("⛰ MOUNTAINS", X(-332), Y(-634));
  // city ground + blocks between the streets
  g.fillStyle="#e9edf0"; g.fillRect(X(-300),Y(-300),600*k,600*k);
  const BE=[-300,-167,-153,-87,-73,-7,7,73,87,153,167,300];
  g.fillStyle="#dde4ea";
  for(let i=0;i<BE.length-1;i++) for(let j=0;j<BE.length-1;j++)
    g.fillRect(X(BE[i])+1, Y(BE[j])+1, Math.max(0,(BE[i+1]-BE[i])*k-2), Math.max(0,(BE[j+1]-BE[j])*k-2));
  // beach sand + sea (south)
  g.fillStyle="#f2e0a8"; g.fillRect(X(-340),Y(236),680*k,64*k);
  g.fillStyle="#9ecdf0"; g.fillRect(X(-340),Y(297),680*k,84*k);
  // city streets: grey casing, white surface, faint centre line
  const roadLines=(style,lw,dash)=>{ g.strokeStyle=style; g.lineWidth=lw; g.setLineDash(dash||[]);
    for(const z of ROADS_Z){ g.beginPath(); g.moveTo(X(-300),Y(z)); g.lineTo(X(300),Y(z)); g.stroke(); }
    for(const x of ROADS_X){ g.beginPath(); g.moveTo(X(x),Y(-300)); g.lineTo(X(x),Y(300)); g.stroke(); }
    g.setLineDash([]); };
  roadLines("#bcc9d6", ROAD_W*k+2.2);
  roadLines("#ffffff", Math.max(1.2,ROAD_W*k));
  roadLines("#d5dde5", Math.max(0.7,0.8*k), [Math.max(2,7*k),Math.max(2,7*k)]);
  // mountain road: the real switchback path, gate -> summit
  if(MTN_SAMPLES.length){
    for(const pass of [["#aeb9c2", ROAD_W*k+2.2],["#ffffff", Math.max(1.2,ROAD_W*k)]]){
      g.strokeStyle=pass[0]; g.lineWidth=pass[1]; g.lineJoin="round"; g.lineCap="round"; g.beginPath();
      for(let i=0;i<MTN_SAMPLES.length;i+=3){ const p=MTN_SAMPLES[i]; if(i===0) g.moveTo(X(p.x),Y(p.z)); else g.lineTo(X(p.x),Y(p.z)); }
      const lp=MTN_SAMPLES[MTN_SAMPLES.length-1]; g.lineTo(X(lp.x),Y(lp.z)); g.stroke();
    }
  }
  // city wall, with a gap in the north wall at the gate
  g.strokeStyle="#8b9bab"; g.lineWidth=3.5; g.lineCap="butt";
  const wall=(x1,z1,x2,z2)=>{ g.beginPath(); g.moveTo(X(x1),Y(z1)); g.lineTo(X(x2),Y(z2)); g.stroke(); };
  wall(-300,-300,-13,-300); wall(13,-300,300,-300);
  wall(-300,300,300,300); wall(-300,-300,-300,300); wall(300,-300,300,300);
  // the GATE: gold bar across the middle road in the north wall
  g.fillStyle="#f5b301"; g.fillRect(X(-12),Y(-304),24*k,8*k);
  g.strokeStyle="#8a6100"; g.lineWidth=1.2; g.strokeRect(X(-12),Y(-304),24*k,8*k);
  // BLUE route along real roads to the target (through the gate if needed)
  const tgt=(G.mission&&player)? G.mission.def.steps[G.mission.step] : null;
  if(tgt){ const pts=fullRoute(tgt.x, tgt.z);
    g.lineJoin="round"; g.lineCap="round";
    for(const pass of [["#ffffff",6],["#1a73e8",3.6]]){
      g.strokeStyle=pass[0]; g.lineWidth=pass[1]; g.beginPath();
      pts.forEach((p,i)=>{ if(i===0) g.moveTo(X(p[0]),Y(p[1])); else g.lineTo(X(p[0]),Y(p[1])); });
      g.stroke();
    }
  }
  // traffic + police
  for(const c of traffic){ g.fillStyle="#5a6d80"; const dx=X(c.pos.x), dy=Y(c.pos.z); g.fillRect(dx-1.6,dy-1.6,3.2,3.2); }
  if(police){ g.fillStyle="#e23b30"; g.beginPath(); g.arc(X(police.pos.x),Y(police.pos.z),3.6,0,7); g.fill();
    g.strokeStyle="#ffffff"; g.lineWidth=1.2; g.beginPath(); g.arc(X(police.pos.x),Y(police.pos.z),3.6,0,7); g.stroke(); }
  // labels: dark text with a white halo — readable on the light map
  const tag=(x,z,txt,dy)=>{ g.font="800 12px Arial"; g.textAlign="center";
    const tx=X(x), ty=Y(z)+(dy||0);
    g.lineWidth=3.5; g.strokeStyle="rgba(255,255,255,.92)"; g.strokeText(txt,tx,ty);
    g.fillStyle="#22314a"; g.fillText(txt,tx,ty); };
  const dot=(x,z,color)=>{ g.fillStyle=color; g.beginPath(); g.arc(X(x),Y(z),3.6,0,7); g.fill();
    g.strokeStyle="#ffffff"; g.lineWidth=1.4; g.beginPath(); g.arc(X(x),Y(z),3.6,0,7); g.stroke(); };
  dot(-120,110,"#0ea5c8"); tag(-120,110,"🔧 GARAGE",-10);
  dot(120,-128,"#f97316"); tag(120,-128,"⛽ GAS",-10);
  g.fillStyle="#e07820"; g.fillRect(X(0)-3.4,Y(160)-3.4,6.8,6.8); tag(0,160,"RAMP",-10);
  tag(0,-300,"🚪 CITY GATE",-13);
  tag(0,-566,"⛰ SUMMIT",-13);
  tag(0,268,"🏖 BEACH",4);
  // destination: ring + red pin + the step's own label
  if(tgt){ const mx=X(tgt.x), mz=Y(tgt.z), pr=7;
    g.strokeStyle="rgba(234,67,53,.55)"; g.lineWidth=2; g.beginPath(); g.arc(mx,mz,pr*1.6,0,7); g.stroke();
    g.fillStyle="#ea4335";
    g.beginPath(); g.moveTo(mx-pr*0.74,mz-pr*0.62); g.lineTo(mx+pr*0.74,mz-pr*0.62); g.lineTo(mx,mz+pr*0.95); g.closePath(); g.fill();
    g.beginPath(); g.arc(mx,mz-pr,pr,0,7); g.fill();
    g.fillStyle="#ffffff"; g.beginPath(); g.arc(mx,mz-pr,pr*0.46,0,7); g.fill();
    tag(tgt.x, tgt.z, "🎯 "+(tgt.label||"TARGET"), -27);
  }
  // the car: blue navigation arrow (same convention as the mini-map) + YOU
  if(player){ const px=X(player.pos.x), pz=Y(player.pos.z), a=9.5;
    g.fillStyle="rgba(255,255,255,.95)"; g.beginPath(); g.arc(px,pz,a*1.3,0,7); g.fill();
    g.strokeStyle="rgba(31,41,55,.2)"; g.lineWidth=1; g.beginPath(); g.arc(px,pz,a*1.3,0,7); g.stroke();
    g.save(); g.translate(px,pz); g.rotate(Math.PI-player.heading);
    g.beginPath(); g.moveTo(0,-a); g.lineTo(a*0.78,a*0.84); g.lineTo(0,a*0.36); g.lineTo(-a*0.78,a*0.84); g.closePath();
    g.fillStyle="#1a73e8"; g.fill(); g.lineWidth=1.6; g.strokeStyle="#ffffff"; g.stroke();
    g.restore();
    tag(player.pos.x, player.pos.z, "YOU", 25);
  }
  // north badge (map is north-up)
  const nb=12, nxp=w-nb-8, nyp=nb+8;
  g.fillStyle="rgba(255,255,255,.92)"; g.beginPath(); g.arc(nxp,nyp,nb,0,7); g.fill();
  g.strokeStyle="rgba(31,41,55,.16)"; g.lineWidth=1; g.beginPath(); g.arc(nxp,nyp,nb,0,7); g.stroke();
  g.fillStyle="#3c4b5c"; g.font="900 13px Arial"; g.textAlign="center"; g.fillText("N",nxp,nyp+4.5);
  g.restore();
}
function drawBigMap(){
  if(!player) return;
  if(!bigCtx) bigCtx=$("bigMap").getContext("2d");
  paintFullMap(bigCtx, 620, 948);
}
function updateBigMapInfo(){
  const el=$("bigMapInfo"); if(!el) return;
  const m=G.mission;
  if(m&&player){ const st=m.def.steps[m.step]; const d=Math.round((m.dist!=null)? m.dist : Math.hypot(st.x-player.pos.x, st.z-player.pos.z)); // the SAME number the HUD shows — one source, recomputed every tick in stepMission (audit M5)
    el.innerHTML='🎯 Target: <b>'+st.label+'</b> — '+d+' m door<br><span style="color:var(--muted)">Neeli line = roads par asal rasta · 🔵 neela teer = aap ki car · 🚪 gold GATE = sheher se bahar, mountains ki taraf</span>';
  } else {
    el.innerHTML='Free Drive — abhi koi target nahi.<br><span style="color:var(--muted)">🚪 Gold GATE map ke upar (north) hai — middle road se gate paar karke ⛰ mountains aur SUMMIT tak ja sakte hain · 🔵 neela teer = aap ki car</span>';
  }
}
function openBigMap(){
  if(G.mode!=="play"||!player||G.mapOpen) return;
  G.mapWasPaused=G.paused; G.mapOpen=true; G.paused=true; AudioMan.engineOff();
  $("pauseMenu").classList.add("hidden");
  $("bigMapMenu").classList.remove("hidden");
  drawBigMap(); updateBigMapInfo();
}
function closeBigMap(){
  if(!G.mapOpen) return;
  G.mapOpen=false; $("bigMapMenu").classList.add("hidden");
  if(G.mapWasPaused){ $("pauseMenu").classList.remove("hidden"); }
  else setPaused(false);
}
let bannerTimer=null;
function showBanner(big, small){ $("bannerBig").textContent=big||""; $("bannerSmall").textContent=small||"";
  $("banner").classList.remove("hidden"); if(bannerTimer) clearTimeout(bannerTimer);
  bannerTimer=setTimeout(()=>$("banner").classList.add("hidden"), 3400); }
let toastTimer=null;
function toast(msg){ const t=$("toast"); t.textContent=msg; t.classList.remove("hidden");
  if(toastTimer) clearTimeout(toastTimer); toastTimer=setTimeout(()=>t.classList.add("hidden"),2600); }

/* ---------------- Breakable street lights ---------------- */
const _pq=new THREE.Quaternion(), _pa=new THREE.Vector3(), _pv=new THREE.Vector3(), _ps=new THREE.Vector3(1,1,1), _pm=new THREE.Matrix4(), _pt=new THREE.Matrix4(), _pr=new THREE.Matrix4();
function stepPoles(dt){
  if(!POLES.length||!G.poleMesh||!G.lampMesh) return;
  let dirty=false;
  for(const pl of POLES){ if(pl.st!==1) continue; dirty=true;
    pl.t=Math.min(1, pl.t+dt/0.8);                       // ~0.8 s tip-over
    const e=pl.t*pl.t, ang=(Math.PI/2*0.985)*e;          // ease-in: gravity accelerates the fall
    _pa.set(pl.ax,0,pl.az); _pq.setFromAxisAngle(_pa,ang);
    _pv.set(pl.x,0,pl.z); _pm.compose(_pv,_pq,_ps);      // rotate about the pole base
    _pt.makeTranslation(0,3,0); _pr.multiplyMatrices(_pm,_pt); G.poleMesh.setMatrixAt(pl.i,_pr);
    _pt.makeTranslation(0,6.1,0); _pr.multiplyMatrices(_pm,_pt); G.lampMesh.setMatrixAt(pl.i,_pr); // lamp head rides the pole down
    if(pl.t>=1) pl.st=2;                                 // stays down for the rest of the session
  }
  if(dirty){ G.poleMesh.instanceMatrix.needsUpdate=true; G.lampMesh.instanceMatrix.needsUpdate=true; }
}

/* ---------------- Day / night cycle ----------------
   One full cycle = 360 s of play: a DAY shift and a NIGHT shift with slow
   dawn/dusk blends (sun elevation curve — never a sudden flash). At night
   the sky and fog go dark, street lamps switch on and the player's
   headlights (spotlight + road light pool) come up. */
const DN_DAY_BG=new THREE.Color(0x9fc8ec), DN_DAY_BG_W=new THREE.Color(0xbdd3e6), DN_NIGHT_BG=new THREE.Color(0x0a1526),
      DN_DAY_FOG=new THREE.Color(0xc6daee), DN_DAY_FOG_W=new THREE.Color(0xd9e4ee), DN_NIGHT_FOG=new THREE.Color(0x0c1727),
      DN_DAY_SUN=new THREE.Color(0xfff2d8), DN_NIGHT_SUN=new THREE.Color(0x93b4e8),
      DN_DAY_SKY=new THREE.Color(0xffffff), DN_SKY_W=new THREE.Color(0xcfe0f2), DN_NIGHT_SKY=new THREE.Color(0x35486b),
      DN_LAMP_OFF=new THREE.Color(0xcfd0c2), DN_LAMP_ON=new THREE.Color(0xffd76a);
function stepDayNight(){
  if(!scene||!G.sun||!scene.background) return;
  const winter=SAVE.settings.season==="winter";
  const cyc=((G.time+100)%360)/360, elev=Math.sin(cyc*Math.PI*2);
  const df=sstep(clamp((elev+0.22)/0.55,0,1));            // 0 = full night, 1 = full day
  scene.background.copy(DN_NIGHT_BG).lerp(winter?DN_DAY_BG_W:DN_DAY_BG, df);
  if(scene.fog) scene.fog.color.copy(DN_NIGHT_FOG).lerp(winter?DN_DAY_FOG_W:DN_DAY_FOG, df);
  if(G.hemi) G.hemi.intensity=lerp(0.22,0.95,df);
  G.sun.intensity=lerp(0.14,1.6,df); G.sun.color.copy(DN_NIGHT_SUN).lerp(DN_DAY_SUN,df);
  if(G.skyMat) G.skyMat.color.copy(DN_NIGHT_SKY).lerp(winter?DN_SKY_W:DN_DAY_SKY, df);
  if(G.lampMat) G.lampMat.color.copy(DN_LAMP_OFF).lerp(DN_LAMP_ON, 1-df); // street lamps on at night
  G.nightF=1-df;
  const hl=clamp((0.55-df)/0.25,0,1);                     // headlights fade in at dusk
  if(player){ if(player.headlight) player.headlight.intensity=hl*90; if(player.hlPool) player.hlPool.material.opacity=hl*0.34; } // v27: toned down from 140 / 0.5 — the beam + pool blew the hood and near road out to flat white at night, hiding the lane markings in cockpit view
}

/* ---------------- Seasons + weather ----------------
   NORMAL: day/night cycle + rain showers that come and go (wet, darker,
   glossier roads; fog pulls in so visibility drops).
   WINTER: same cycle + rain AND snowfall; a snow cover eases in over the
   ground and roads and the whole palette goes cold (see stepDayNight).
   Precipitation is two cheap Points clouds that follow the camera — fine
   on Low graphics / Galaxy A06. */
const WX={ rain:0, snow:0, rainTgt:0, snowTgt:0, timer:3, cover:0 };
const ROAD_BASE=new THREE.Color(0xffffff), ROAD_WET=new THREE.Color(0x848b96), SNOW_TINT=new THREE.Color(0xd7e2ec);
function pickWeather(){
  const winter=SAVE.settings.season==="winter";
  if(WX.rainTgt>0||WX.snowTgt>0){ WX.rainTgt=0; WX.snowTgt=0; WX.timer=winter?26+Math.random()*30:38+Math.random()*40; return; }
  if(winter){ if(Math.random()<0.68){ WX.snowTgt=0.75+Math.random()*0.25; WX.rainTgt=Math.random()<0.35?0.5:0; }
    else { WX.rainTgt=0.8; WX.snowTgt=0.25; } WX.timer=30+Math.random()*26; }
  else { WX.rainTgt=0.65+Math.random()*0.35; WX.timer=26+Math.random()*22; }
}
function buildPrecip(){
  function make(n,size,color){ const g=new THREE.BufferGeometry(); const pos=new Float32Array(n*3); const spd=new Float32Array(n);
    for(let i=0;i<n;i++){ pos[i*3]=(Math.random()-0.5)*52; pos[i*3+1]=Math.random()*30; pos[i*3+2]=(Math.random()-0.5)*52; spd[i]=0.7+Math.random()*0.6; }
    g.setAttribute("position", new THREE.BufferAttribute(pos,3));
    const p=new THREE.Points(g, new THREE.PointsMaterial({color:color,size:size,transparent:true,opacity:0,depthWrite:false}));
    p.frustumCulled=false; p.visible=false; scene.add(p);
    return {p:p,spd:spd,n:n}; }
  G.rainFx=make(650,0.13,0xaecbe8); G.snowFx=make(550,0.24,0xffffff); G.precipScene=scene;
}
function stepPrecip(dt){
  if(!scene||!camera) return;
  if(!G.rainFx||G.precipScene!==scene) buildPrecip();
  const cx=camera.position.x, cy=camera.position.y, cz=camera.position.z;
  function run(fx,inten,fall,sway,maxOp){ if(!fx) return; const on=inten>0.02; fx.p.visible=on; if(!on) return;
    fx.p.material.opacity=maxOp*inten;
    fx.p.position.set(cx,cy-12,cz);
    const a=fx.p.geometry.attributes.position.array;
    for(let i=0;i<fx.n;i++){ let y=a[i*3+1]-fall*fx.spd[i]*dt; if(y<0) y+=30; a[i*3+1]=y;
      if(sway){ a[i*3]+=Math.sin(G.time*1.7+i)*dt*0.8; if(a[i*3]>26) a[i*3]-=52; else if(a[i*3]<-26) a[i*3]+=52; } }
    fx.p.geometry.attributes.position.needsUpdate=true; }
  run(G.rainFx, WX.rain, 23, 0, 0.5);
  run(G.snowFx, WX.snow, 1.7, 1, 0.92);
}
function stepWeather(dt){
  const coverTgt=SAVE.settings.season==="winter"?1:0;
  WX.cover=lerp(WX.cover, coverTgt, clamp(dt*1.4,0,1));  // snow cover eases in fast (~2 s to full) — the old slow ease left Winter gameplay looking dry long after it was selected (audit M6)
  WX.timer-=dt; if(WX.timer<=0) pickWeather();
  WX.rain=lerp(WX.rain, WX.rainTgt, clamp(dt*0.25,0,1));
  WX.snow=lerp(WX.snow, WX.snowTgt, clamp(dt*0.25,0,1));
  // V30 (F2b): ROAD_BASE (pure white) is only the correct tint when the photo
  // map is actually on the material. With the map missing, tint from the
  // baked texMat fallback colour instead (asphalt 0x2e3238, sidewalk
  // 0x9aa0a6, grass 0x5d8a4c, sand 0xe6cf9a) — a texture-less world now shows
  // dark/coloured surfaces, NEVER flat white.
  const baseOf=m=>(m&&m.map)?ROAD_BASE:((m&&m.userData.fbColor)||ROAD_BASE);
  if(G.roadMats) for(const m of G.roadMats){ m.color.copy(baseOf(m)).lerp(ROAD_WET, WX.rain*0.8); m.roughness=lerp(0.96,0.38,WX.rain); }
  if(G.sideMats) for(const m of G.sideMats){ m.color.copy(baseOf(m)).lerp(ROAD_WET, WX.rain*0.45).lerp(SNOW_TINT, WX.cover*0.5); }
  if(G.grassMat) G.grassMat.color.copy(baseOf(G.grassMat)).lerp(SNOW_TINT, WX.cover*0.65);
  if(G.sandMat) G.sandMat.color.copy(baseOf(G.sandMat)).lerp(SNOW_TINT, WX.cover*0.6);
  if(G.snowGroundMat) G.snowGroundMat.opacity=WX.cover*0.8;
  if(G.roadSnowMat) G.roadSnowMat.opacity=WX.cover*0.85;
  if(scene&&scene.fog){ const base=G.fogFarBase||880;   // rain / snow pull visibility in
    scene.fog.far=Math.max(620,base*(1-0.22*WX.rain-0.16*WX.snow));
    scene.fog.near=lerp(G.fogNearBase||360,210,Math.max(WX.rain,WX.snow)); }
  stepPrecip(dt);
}

/* ---------------- CameraController ---------------- */
function drawGauges(g, kmh, st){ st=st||{};
  // Digital cluster in the style of Saleem's reference cockpit: RPM sweep
  // dial on the left, a BIG speed number with the gear under it in the
  // centre, and a live mini-map panel on the right. All values are the
  // car's real state (speed / gear / fuel / indicators).
  g.fillStyle="#04060a"; g.fillRect(0,0,256,96);
  g.strokeStyle="#232c3a"; g.lineWidth=2; g.strokeRect(1,1,254,94);
  const rpm=clamp(kmh/200,0,1)*7, gear=st.gear||(kmh>0.5?"D":"P");
  // LEFT: RPM arc with red zone + needle
  (function(){ const x=40,y=47,r=29;
    g.beginPath(); g.arc(x,y,r,Math.PI*0.75,Math.PI*0.75+Math.PI*1.5); g.strokeStyle="#232c3a"; g.lineWidth=5; g.stroke();
    g.beginPath(); g.arc(x,y,r,Math.PI*0.75+Math.PI*1.5*0.82,Math.PI*0.75+Math.PI*1.5); g.strokeStyle="#8c2323"; g.stroke();
    g.beginPath(); g.arc(x,y,r,Math.PI*0.75,Math.PI*0.75+Math.PI*1.5*clamp(rpm/8,0,1)); g.strokeStyle="#f5b942"; g.stroke();
    for(let i=0;i<=8;i++){ const a=Math.PI*0.75+Math.PI*1.5*i/8;
      g.beginPath(); g.moveTo(x+Math.cos(a)*(r-6),y+Math.sin(a)*(r-6)); g.lineTo(x+Math.cos(a)*(r-9),y+Math.sin(a)*(r-9)); g.strokeStyle=i>=7?"#ff6b6b":"#5f7189"; g.lineWidth=2; g.stroke();
      g.fillStyle=i>=7?"#ff6b6b":"#8fa3c0"; g.font="700 8px Arial"; g.textAlign="center"; g.fillText(""+i, x+Math.cos(a)*(r-15), y+Math.sin(a)*(r-15)+3); }
    const a=Math.PI*0.75+Math.PI*1.5*clamp(rpm/8,0,1);
    g.beginPath(); g.moveTo(x,y); g.lineTo(x+Math.cos(a)*(r-11), y+Math.sin(a)*(r-11)); g.strokeStyle="#ffffff"; g.lineWidth=2.5; g.stroke();
    g.fillStyle="#f5b942"; g.font="900 13px Arial"; g.textAlign="center"; g.fillText(rpm.toFixed(1),x,y+16);
    g.fillStyle="#8fa3c0"; g.font="700 7px Arial"; g.fillText("RPM x1000",x,y+25);
  })();
  // CENTRE: big speed number, gear pill beneath it
  g.fillStyle="#ffffff"; g.font="900 44px Arial"; g.textAlign="center"; g.fillText(""+Math.round(kmh),122,52);
  g.fillStyle="#8fa3c0"; g.font="700 8px Arial"; g.fillText("km/h",122,64);
  g.fillStyle="#12241a"; g.fillRect(100,63,44,20); g.strokeStyle="#3ddc68"; g.lineWidth=1.5; g.strokeRect(100,63,44,20);
  g.fillStyle="#3ddc68"; g.font="900 16px Arial"; g.fillText(gear,122,78);
  // RIGHT: live mini-map panel
  paintMap(g,178,12,68,48);
  g.strokeStyle="#2c3646"; g.lineWidth=1.5; g.strokeRect(176,10,72,52);
  g.fillStyle="#8fa3c0"; g.font="700 7px Arial"; g.textAlign="left"; g.fillText("MAP",178,70);
  // BOTTOM STRIP: turn arrows, warning lights, fuel bar — all live state
  const blink=Math.floor(performance.now()/380)%2===0;
  g.fillStyle=(st.left&&blink)?"#3ddc68":"#1d2b22";
  g.beginPath(); g.moveTo(10,80); g.lineTo(18,75); g.lineTo(18,85); g.fill();
  g.fillStyle=(st.right&&blink)?"#3ddc68":"#1d2b22";
  g.beginPath(); g.moveTo(168,80); g.lineTo(160,75); g.lineTo(160,85); g.fill();
  function light(x,y,col,on){ g.beginPath(); g.arc(x,y,3.5,0,Math.PI*2); g.fillStyle=on?col:"#222a36"; g.fill(); }
  light(30,81,"#4da3ff",true); light(42,81,"#ff5252",!!st.brake);
  const fu=clamp((st.fuel==null?82:st.fuel)/100,0,1);
  g.fillStyle="#222a36"; g.fillRect(56,77,44,7);
  g.fillStyle=fu<0.18?"#ff5252":"#38bdf8"; g.fillRect(57,78,42*fu,5);
  g.fillStyle="#8fa3c0"; g.font="700 7px Arial"; g.textAlign="center"; g.fillText("FUEL",78,93);
  light(150,81,"#ff5252",(st.fuel==null?82:st.fuel)<18);
}
function drawNavScreen(g){
  // Centre infotainment screen: LIVE mini-map on top, A/C + radio strip below
  g.fillStyle="#08131f"; g.fillRect(0,0,256,152);
  paintMap(g,6,6,244,110);
  g.strokeStyle="#1e3a52"; g.lineWidth=3; g.strokeRect(4,4,248,114);
  g.fillStyle="#0d1626"; g.fillRect(0,122,256,30);
  g.fillStyle="#8fd8ff"; g.font="900 16px Arial"; g.textAlign="center"; g.fillText("22.5° A/C AUTO",82,143);
  g.fillStyle="#e8ecf2"; g.fillText("♪ FM 101.2",196,143);
}
function drawGearPlate(g, gear){
  g.fillStyle="#0b0e13"; g.fillRect(0,0,128,36);
  g.font="900 20px Arial"; g.textAlign="center";
  const letters=["P","R","N","D"];
  for(let i=0;i<4;i++){ g.fillStyle=letters[i]===gear?"#3ddc68":"#3a4658"; g.fillText(letters[i], 20+i*30, 25); }
}
function stepCamera(dt){
  const p=player; if(!p) return;
  // FIXED field of view per camera — no speed widening, so the framing seen
  // while parked is exactly the framing kept at any speed
  let tf=63;
  if(G.cam==="cockpit"){ const asp0=innerWidth/Math.max(1,innerHeight); tf=asp0<1?92:(asp0<1.5?82:78); } // portrait phones get a wider cockpit FOV so the whole dash fits the narrow frame
  if(Math.abs(camera.fov-tf)>0.05){ camera.fov=lerp(camera.fov,tf,clamp(dt*3.5,0,1)); camera.updateProjectionMatrix(); }
  // in cockpit view, hide the roof / glass shell / headliner: their undersides
  // walled off the top half of the windshield and left only a slit of road
  const shell=p.mesh.userData.shellParts;
  if(shell){ const vis=G.cam!=="cockpit"; for(let i=0;i<shell.length;i++) if(shell[i].visible!==vis) shell[i].visible=vis; }
  if(G.cam==="cockpit"){
    const fx=Math.sin(p.heading), fz=Math.cos(p.heading);
    const rx=Math.cos(p.heading), rz=-Math.sin(p.heading); // car-local +X (driver side) in world
    // driver head: on the steering axis, set well back in the cabin, HIGH
    // enough to see over the dash top line (1.09 sedan / 1.39 tall bodies)
    // and pitched ~9.5° down. From this eye the ray grazing the dash top
    // meets the road ~6 m ahead of the eye, so a wide band of road — lane
    // dashes, buildings, traffic — opens above the dash, while the FULL
    // steering wheel (centre y=0.90/1.20, rim r=0.205) and the cluster
    // still land inside the frame above the touch-control row.
    // v27 (Saleem's screenshot: cockpit showed only car, no road): the old
    // eye (1.29-1.30, ~5.4° pitch) left the road as a thin sliver over the
    // dash — and in the tall bodies the cabin itself was buried (see
    // makeCarMesh). Tall bodies ride their cabin +0.30, so their eye
    // rises by the same +0.30.
    const asp=innerWidth/Math.max(1,innerHeight);
    const tall=(p.def&&(p.def.style==="suv"||p.def.style==="jeep"))?0.30:0;
    let ex=0.30, ey=1.48+tall, ez=-0.92, ly=ey-1.82;
    if(asp<1){ ex=0.26; ez=-0.96; } // portrait: eye a touch more central + set back, with the wider FOV above, so the WHOLE dash — cluster, full wheel AND the centre screen — still fits the narrow frame (audit M2/M3/M4)
    camera.position.set(p.pos.x+rx*ex+fx*ez, p.y+ey, p.pos.z+rz*ex+fz*ez);
    tmpV.set(p.pos.x+rx*ex+fx*10, p.y+ly, p.pos.z+rz*ex+fz*10); camera.lookAt(tmpV);
    const ud=p.mesh.userData;
    if(ud.steerWheel) ud.steerWheel.rotation.z=-p.steerVis*2.4;
    if(ud.gauge && G.time-ud.gauge.t>0.08){ ud.gauge.t=G.time; drawGauges(ud.gauge.ctx, Math.abs(p.speed)*3.6, {gear:p.speed<-0.3?"R":(Math.abs(p.speed)>0.3?"D":((p.input&&p.input.hand)?"P":"N")), fuel:p.fuel, left:!!(p.input&&p.input.left), right:!!(p.input&&p.input.right), brake:!!(p.input&&(p.input.brk||p.input.hand))}); ud.gauge.tex.needsUpdate=true; }
    if(ud.nav && G.time-ud.nav.t>0.15){ ud.nav.t=G.time; drawNavScreen(ud.nav.ctx); ud.nav.tex.needsUpdate=true; }
    if(ud.gearPlate){ const gl=p.speed<-0.3?"R":(Math.abs(p.speed)>0.3?"D":((p.input&&p.input.hand)?"P":"N"));
      if(ud.gearPlate.last!==gl){ ud.gearPlate.last=gl; drawGearPlate(ud.gearPlate.ctx, gl); ud.gearPlate.tex.needsUpdate=true; } }
  } else {
    const fx=Math.sin(p.heading), fz=Math.cos(p.heading);
    const S=SAVE.settings;
    const baseDist=G.cam==="close"?4.6:6.8, baseH=G.cam==="close"?2.0:2.9;
    const dist=baseDist*(S.camDist/100), hh=baseH*(S.camHeight/100); // default settings (100) reproduce the approved locked framing exactly; the distance never changes with speed
    tmpV.set(p.pos.x-fx*dist, p.y+hh, p.pos.z-fz*dist);
    const gh=groundHeightAt(tmpV.x,tmpV.z)+0.7; if(tmpV.y<gh) tmpV.y=gh; // never sink into the hillside behind the car
    camPos.lerp(tmpV, clamp(dt*4.2*(S.camSmooth/100),0,1));
    camera.position.copy(camPos);
    if(S.camShake&&Math.abs(p.speed)>18){ camera.position.y+=Math.sin(G.time*31)*0.02; }
    tmpV.set(p.pos.x+fx*5, p.y+1.1, p.pos.z+fz*5); camera.lookAt(tmpV);
  }
}

/* ---------------- Screens / UI ---------------- */
function showScreen(id){ for(const s of ["menuMain","menuMissions","menuGarage","menuSettings"]) $(s).classList.add("hidden");
  if(id) $(id).classList.remove("hidden"); }
function refreshMoneyUI(){
  $("menuCash").textContent=fmt$(SAVE.cash); $("hudCash").textContent=fmt$(SAVE.cash);
  $("menuLevel").textContent=SAVE.level; $("lvlBox").textContent="LEVEL "+SAVE.level;
  $("menuDone").textContent=totalMissionsDone()+"/5";
  $("menuCar").textContent=carDef(SAVE.currentCar).name;
  $("garageCash").textContent=fmt$(SAVE.cash);
}
function renderMissions(){
  const list=$("missionList"); list.innerHTML="";
  for(const m of MISSIONS){
    const done=!!SAVE.missionsDone[m.id];
    const card=document.createElement("div"); card.className="card";
    card.innerHTML='<div class="rowflex"><h3>'+m.icon+" "+m.name+'</h3><span class="badge'+(done?" done":"")+'">'+(done?"✅ DONE":"⏱ "+m.time+"s")+'</span></div>'+
      '<p>'+m.desc+'</p><div class="rowflex" style="margin-top:8px;"><span class="reward">Reward '+fmt$(m.reward)+'</span></div>';
    const b=document.createElement("button"); b.className="startbtn";
    b.textContent=(G.selectedMission===m.id)?"✓ Selected — press PLAY":"Select & Play";
    b.addEventListener("click",()=>{ G.selectedMission=m.id; AudioMan.init(); AudioMan.click(); startGame(); });
    card.appendChild(b); list.appendChild(card);
  }
}
function renderGarage(){
  refreshMoneyUI();
  const list=$("carList"); list.innerHTML="";
  for(const c of CARS){
    const owned=SAVE.owned.includes(c.id), cur=SAVE.currentCar===c.id, st=carStats(c.id);
    const card=document.createElement("div"); card.className="card";
    card.innerHTML='<div class="rowflex"><h3><span style="display:inline-block;width:14px;height:14px;border-radius:4px;background:#'+c.color.toString(16).padStart(6,"0")+';vertical-align:-2px;"></span> '+c.name+'</h3>'+
      '<span class="badge'+(cur?" done":owned?"":" lock")+'">'+(cur?"✔ CURRENT":owned?"OWNED":"🔒 "+fmt$(c.price))+'</span></div><p>'+c.desc+'</p>'+
      '<div style="margin-top:8px;"><div class="statlbl"><span>Top speed</span><span>'+Math.round(st.top*3.6)+' km/h</span></div><div class="statbar"><i style="width:'+clamp(st.top/60*100,4,100)+'%"></i></div>'+
      '<div class="statlbl"><span>Acceleration</span><span>'+Math.round(st.accel)+'</span></div><div class="statbar"><i style="width:'+clamp(st.accel/28*100,4,100)+'%"></i></div>'+
      '<div class="statlbl"><span>Grip</span><span>'+st.grip.toFixed(2)+'</span></div><div class="statbar"><i style="width:'+clamp((st.grip-0.9)/0.5*100,4,100)+'%"></i></div></div>';
    const b=document.createElement("button"); b.className="buybtn"+(cur?" own":"");
    if(cur){ b.textContent="Selected"; b.disabled=true; }
    else if(owned){ b.textContent="Select this car"; b.addEventListener("click",()=>{ SAVE.currentCar=c.id; persist(); spawnPlayer(); renderGarage(); toast("🚗 "+c.name+" selected"); }); }
    else { b.textContent=SAVE.cash>=c.price? "Buy for "+fmt$(c.price) : "Need "+fmt$(c.price);
      b.disabled=SAVE.cash<c.price;
      b.addEventListener("click",()=>{ confirmBox("Buy "+c.name+"?", "Buy the "+c.name+" for "+fmt$(c.price)+"? Your balance will be "+fmt$(SAVE.cash-c.price)+".", ()=>{
        if(SAVE.cash<c.price) return; SAVE.cash-=c.price; SAVE.owned.push(c.id); SAVE.currentCar=c.id; persist(); spawnPlayer(); renderGarage(); refreshMoneyUI(); toast("🎉 You bought the "+c.name+"!"); AudioMan.chime(true); }); }); }
    card.appendChild(b); list.appendChild(card);
  }
  $("upgCarName").textContent=carDef(SAVE.currentCar).name;
  const ul=$("upgList"); ul.innerHTML="";
  for(const u of UPG_DEFS){
    const lvl=SAVE.upgrades[SAVE.currentCar][u.id]; const cost=u.base*(lvl+1);
    const row=document.createElement("div"); row.className="upg";
    row.innerHTML='<div><b>'+u.name+'</b> <span class="badge">Lv '+lvl+'/3</span><div style="font-size:12px;color:var(--muted);">'+u.desc+'</div></div>';
    const b=document.createElement("button"); b.className="buybtn";
    if(lvl>=3){ b.textContent="MAX"; b.disabled=true; }
    else { b.textContent="Upgrade "+fmt$(cost); b.disabled=SAVE.cash<cost;
      b.addEventListener("click",()=>{ if(SAVE.cash<cost) return; SAVE.cash-=cost; SAVE.upgrades[SAVE.currentCar][u.id]++; persist();
        if(player) player.stats=carStats(SAVE.currentCar); renderGarage(); refreshMoneyUI(); toast("🔧 "+u.name+" upgraded to level "+(lvl+1)); AudioMan.click(); }); }
    row.appendChild(b); ul.appendChild(row);
  }
}
let confirmCb=null;
function confirmBox(title, text, cb){ $("cfTitle").textContent=title; $("cfText").textContent=text; confirmCb=cb; $("confirmMenu").classList.remove("hidden"); }

/* ---------------- Game flow ---------------- */
function startGame(){
  // World still building (the menu is shown before the city exists): hold
  // the player on a visible loading screen instead of entering a half-built
  // world — startWorld() calls startGame() again the moment it is ready.
  if(!worldReady){
    pendingPlay=true;
    const lt=$("loadTxt"); if(lt){ lt.textContent="City load ho rahi hai… bas ek lamha"; lt.style.color="var(--muted)"; lt.style.fontSize="13px"; }
    const rb=$("btnBootRetry"); if(rb) rb.classList.add("hidden");
    $("splash").classList.remove("hidden");
    return;
  }
  // PLAY never requests fullscreen: on phones inside app frames a fullscreen
  // request can blank/freeze the whole view. Fullscreen stays available only
  // from the explicit FULLSCREEN buttons, which are guarded.
  AudioMan.init(); AudioMan.resume();
  showScreen(null);
  $("menuMain").classList.add("hidden");
  $("game").classList.remove("hidden"); $("hud").classList.remove("hidden");
  G.mode="play"; G.paused=false; G.orientDismissed=false; syncWheelCtl();
  sessionLive=true; // a session now exists — main-menu RESUME can re-enter it in place
  resetPlayerToStart();
  if(SAVE.settings.season==="winter") WX.timer=Math.min(WX.timer,1); // saved Winter season: snow from the first seconds of the drive
  if(G.selectedMission) startMission(G.selectedMission);
  else { endMissionCleanupSilent(); showBanner("🚗 Free Drive","City + ⛰ MOUNTAINS: take the middle road NORTH through the gate, climb to the summit! Garage SW, beach south"); }
  // No rotate gate: the game starts right here, portrait or landscape.
  // Render health check: if the 3D view is silently dead on this phone
  // (frozen / black canvas while the menus worked), say so with a retry
  // instead of leaving the player staring at a stuck screen.
  const f0=G.frames||0;
  setTimeout(()=>{ if(G.mode==="play" && (G.frames||0)<=f0) gfxFail(); }, 3000);
  refreshMoneyUI(); updateMissionHUD();
}
function endMissionCleanupSilent(){ G.mission=null; clearMissionProps(); }
function quitToMenu(){
  G.mode="menu"; G.paused=false; G.orientDismissed=false; AudioMan.engineOff();
  $("pauseMenu").classList.add("hidden"); $("resultMenu").classList.add("hidden");
  $("bigMapMenu").classList.add("hidden"); G.mapOpen=false;
  $("hud").classList.add("hidden");
  endMissionCleanupSilent(); G.selectedMission=null;
  refreshMoneyUI(); showScreen("menuMain");
}
function setPaused(on){
  if(G.mode!=="play") return;
  G.paused=on; $("pauseMenu").classList.toggle("hidden", !on);
  if(on){ AudioMan.engineOff(); $("pauseInfo").textContent=G.mission? ("Mission: "+G.mission.def.name+" — "+Math.max(0,Math.ceil(G.mission.timeLeft))+"s left") : "Free drive — no active mission."; }
  else { AudioMan.resume(); syncWheelCtl(); }
}
function showResult(){
  G.paused=true;
  $("resTitle").textContent=G.result.title; $("resText").textContent=G.result.text; $("resAmt").textContent=G.result.amt||"";
  $("resultMenu").classList.remove("hidden"); AudioMan.engineOff(); refreshMoneyUI();
}
function closeResult(){ $("resultMenu").classList.add("hidden"); G.paused=false; syncWheelCtl(); }

/* ---------------- Input ---------------- */
function bindHold(el, key){
  // Pointer CAPTURE on press: the button keeps the pointer until it is
  // actually released, so a held GAS / BRAKE press can no longer be lost
  // mid-hold when the finger (or a probe's pointer) drifts a few px off the
  // button — the old pointerleave-off dropped the throttle instantly, which
  // is how a "held" GAS could leave the car crawling at 2–3 km/h (audit K2).
  const on=e=>{ e.preventDefault(); try{ el.setPointerCapture(e.pointerId); }catch(_){ }
    G.touch[key]=true; el.classList.add("on"); };
  const off=e=>{ if(e) e.preventDefault(); G.touch[key]=false; el.classList.remove("on"); };
  el.addEventListener("pointerdown", on);
  el.addEventListener("pointerup", off); el.addEventListener("pointercancel", off); el.addEventListener("lostpointercapture", off);
  el.addEventListener("contextmenu", e=>e.preventDefault());
}
function toggleCam(){ G.cam=G.cam==="chase"?"close":(G.cam==="close"?"cockpit":"chase"); $("camMode").textContent=G.cam==="chase"?"CHASE CAM":(G.cam==="close"?"CLOSE CAM":"COCKPIT CAM"); syncWheelCtl(); AudioMan.click(); }
/* The on-screen STEERING WHEEL shows during play in EVERY camera — chase,
   close and cockpit. ROOT CAUSE of "steering phone par nahi aata": the v20
   wheel was gated to the cockpit camera only, but the default camera is
   chase — so in normal driving on the phone the wheel never appeared and
   the car could only be steered with the arrow buttons, exactly what the
   player reported. The wheel is still re-asserted every frame from the
   main loop plus on every play-entry path, so no state change can leave
   it hidden mid-session. (Pause / result / big-map overlays sit above the
   HUD and cover it while they are open, as before.) */
/* STEERING CONTROL — exactly ONE on-screen steering control is ever live
   (Saleem's rule, v28): Settings → Steering control picks "wheel" or
   "arrows". Wheel mode shows the wheel and hides the arrow buttons; arrows
   mode shows the arrows and hides the wheel — never both together. The
   inactive channel's input is also zeroed every sync, so a hidden control
   can never steer the car. Re-asserted every frame from the main loop. */
function syncWheelCtl(){ const wheelMode=SAVE.settings.steerMode!=="arrows";
  const w=$("wheelCtl"); if(w) w.classList.toggle("hidden", G.mode!=="play"||!wheelMode);
  const ar=$("arrowsCtl"); if(ar) ar.classList.toggle("hidden", G.mode!=="play"||wheelMode);
  if(G.mode==="play"){ if(wheelMode){ G.touch.left=false; G.touch.right=false; } else { G.touch.wheel=0; } }
  document.body.classList.toggle("cockpit", G.mode==="play"&&G.cam==="cockpit"); }
function lockLandscape(){
  try{ if(screen.orientation && screen.orientation.lock){ var r=screen.orientation.lock("landscape"); if(r && r.catch) r.catch(function(){}); } }catch(e){}
}
function enterLandscape(){
  try{
    // Inside app frames / webviews that do not grant fullscreen (e.g. the Muse app),
    // document.fullscreenEnabled is false and calling requestFullscreen() can blank
    // the whole view and trap the player on an empty screen. In that case skip
    // fullscreen entirely — the game plays fine in portrait / normal view.
    if(document.fullscreenEnabled===false) return;
    if(document.fullscreenElement || document.webkitFullscreenElement){ lockLandscape(); return; }
    var de=document.documentElement;
    var req=de.requestFullscreen || de.webkitRequestFullscreen;
    if(!req) return;
    var p=null;
    try{ p=req.call(de); }catch(e){ p=null; }
    if(p && p.then){ p.then(lockLandscape, function(){}); } else { lockLandscape(); }
  }catch(e){}
}
/* ---------------- Main-menu rewards & panels (reference layout) ----------------
   Every button on the new main menu does something real: the spin wheel
   awards cash, the daily / bonus buttons grant cash on honest timers saved
   in the save file, RATE US stores the player's stars on this device,
   RESUME re-enters a live session where it was left, and PRIVACY / MORE
   GAMES / EXIT open real panels. There are no ads in this game — the
   "BONUS VIDEO" button says so and simply grants its reward on a timer. */
const RW={ spinCd:3*3600*1000, videoCd:30*60*1000, coinCd:15*60*1000, dailyAmt:300, videoAmt:120, coinAmt:75,
  prizes:[100,250,50,500,150,300], weights:[3,2,4,1,3,2] };
let sessionLive=false, spinRot=0, spinning=false;
function cdText(ms){ if(ms<=0) return ""; const s=Math.ceil(ms/1000), h=Math.floor(s/3600), m=Math.floor(s%3600/60), ss=s%60;
  return h>0?h+"h "+m+"m":(m>0?m+"m "+ss+"s":ss+"s"); }
function todayStr(){ return new Date().toDateString(); }
function refreshRewardTags(){
  const now=Date.now(), R=SAVE.rewards; if(!R) return;
  const st=$("spinTag"); if(st) st.textContent=now-R.spinAt>=RW.spinCd?"FREE SPIN":"⏳ "+cdText(RW.spinCd-(now-R.spinAt));
  const dt=$("dailyTag"); if(dt) dt.textContent=R.lastDaily===todayStr()?"✔ AAJ MIL GAYA":"CLAIM $"+RW.dailyAmt;
  const vt=$("videoTag"); if(vt) vt.textContent=now-R.videoAt>=RW.videoCd?"+$"+RW.videoAmt+" FREE":"⏳ "+cdText(RW.videoCd-(now-R.videoAt));
  const ct=$("coinTag"); if(ct) ct.textContent=now-R.coinAt>=RW.coinCd?"+$"+RW.coinAmt+" FREE":"⏳ "+cdText(RW.coinCd-(now-R.coinAt));
}
function openPanel(title, bodyHTML, actions){
  $("mpTitle").textContent=title; $("mpBody").innerHTML=bodyHTML;
  const box=$("mpActions"); box.innerHTML="";
  for(const a of (actions||[])){
    const b=document.createElement("button"); b.className="mbtn"+(a.primary?" primary":"");
    b.innerHTML='<span class="ic">'+a.icon+"</span><span>"+a.label+"</span>";
    b.addEventListener("click",()=>{ AudioMan.click(); $("menuPanel").classList.add("hidden"); if(a.fn) a.fn(); });
    box.appendChild(b);
  }
  $("menuPanel").classList.remove("hidden");
}
function claimDaily(){
  const R=SAVE.rewards;
  if(R.lastDaily===todayStr()){ openPanel("🎁 Daily Reward","<p>Aaj ka daily reward pehle hi mil chuka hai. Kal dobara aayein — har din <b>$"+RW.dailyAmt+"</b> free cash!</p>"); return; }
  R.lastDaily=todayStr(); addCash(RW.dailyAmt);
  openPanel("🎁 Daily Reward",'<div class="amt">+$'+RW.dailyAmt+'</div><p>Daily reward mil gaya! Kal phir aayein — har din $'+RW.dailyAmt+' free.</p>');
  refreshRewardTags();
}
function claimTimed(kind){
  const R=SAVE.rewards, isV=kind==="video";
  const cd=isV?RW.videoCd:RW.coinCd, amt=isV?RW.videoAmt:RW.coinAmt, at=isV?R.videoAt:R.coinAt;
  const name=isV?"🎬 Bonus Video":"🪙 Free Coins";
  const left=cd-(Date.now()-at);
  if(left>0){ openPanel(name,"<p>Ye reward abhi cooldown par hai — <b>"+cdText(left)+"</b> baad dobara milega.</p>"); return; }
  if(isV) R.videoAt=Date.now(); else R.coinAt=Date.now();
  addCash(amt);
  openPanel(name,'<div class="amt">+$'+amt+'</div><p>'+(isV?"Is game mein asli ads nahi hain — ye seedha bonus reward hai, koi video dekhnay ki zaroorat nahi.":"Free coins mil gaye!")+" Cash aap ke account mein add ho gaya.</p>");
  refreshRewardTags();
}
function openSpin(){
  const lab=$("spinLabels");
  if(!lab.dataset.done){ lab.dataset.done="1";
    for(let i=0;i<6;i++){ const s=document.createElement("span");
      s.textContent="$"+RW.prizes[i];
      s.style.transform="translate(-50%,-50%) rotate("+(i*60+30)+"deg) translateY(-80px)";
      lab.appendChild(s); } }
  $("spinResult").textContent="";
  $("spinPanel").classList.remove("hidden");
  refreshSpinBtn();
}
function refreshSpinBtn(){
  const b=$("btnDoSpin"); if(!b) return;
  const lbl=b.querySelector("span:last-child"); if(!lbl) return;
  const left=RW.spinCd-(Date.now()-SAVE.rewards.spinAt);
  lbl.textContent=spinning?"GHUM RAHA HAI…":(left>0?"⏳ "+cdText(left):"SPIN — FREE");
}
function doSpin(){
  if(spinning) return;
  const left=RW.spinCd-(Date.now()-SAVE.rewards.spinAt);
  if(left>0){ toast("Agla free spin "+cdText(left)+" baad milega"); refreshSpinBtn(); return; }
  spinning=true; refreshSpinBtn(); $("spinResult").textContent="";
  let tw=0; for(const w of RW.weights) tw+=w;
  let r=Math.random()*tw, idx=0; for(let i=0;i<6;i++){ r-=RW.weights[i]; if(r<=0){ idx=i; break; } }
  const target=360-(idx*60+30)+(Math.random()*36-18);
  spinRot+=5*360+(((target-(spinRot%360))%360)+360)%360;
  const tr="transform 4.2s cubic-bezier(.12,.8,.16,1)";
  const w=$("spinWheel"); w.style.transition=tr; w.style.transform="rotate("+spinRot+"deg)";
  const lab=$("spinLabels"); lab.style.transition=tr; lab.style.transform="rotate("+spinRot+"deg)";
  setTimeout(()=>{
    spinning=false; SAVE.rewards.spinAt=Date.now();
    addCash(RW.prizes[idx]);
    $("spinResult").textContent="🎉 +$"+RW.prizes[idx]+" jeeta!";
    AudioMan.chime(true);
    refreshSpinBtn(); refreshRewardTags();
  }, 4400);
}
function resumeGame(){
  if(worldReady && sessionLive && player){
    AudioMan.init(); AudioMan.resume();
    showScreen(null);
    $("game").classList.remove("hidden"); $("hud").classList.remove("hidden");
    G.mode="play"; G.paused=false; syncWheelCtl();
    toast("Session jaari — wahin se drive karein jahan chhoda tha");
  } else { startGame(); } // no live session yet (or world still building — startGame gates that itself)
}
function wireMenuExtras(){
  $("mpClose").addEventListener("click",()=>{ AudioMan.click(); $("menuPanel").classList.add("hidden"); });
  $("spinClose").addEventListener("click",()=>{ AudioMan.click(); $("spinPanel").classList.add("hidden"); });
  $("btnDoSpin").addEventListener("click",()=>{ AudioMan.init(); doSpin(); });
  $("btnSpin").addEventListener("click",()=>{ AudioMan.click(); openSpin(); });
  $("btnDaily").addEventListener("click",()=>{ AudioMan.click(); claimDaily(); });
  $("btnBonus").addEventListener("click",()=>{ AudioMan.click(); claimTimed("video"); });
  $("btnFreeCoins").addEventListener("click",()=>{ AudioMan.click(); claimTimed("coin"); });
  const earn=()=>{ AudioMan.click(); openPanel("💰 Cash kamayein","<p>Cash badhane ke asal tareeqay — koi ads nahi, sab isi game ke andar:</p>",
    [ {icon:"🎡", label:"SPIN WHEEL — free cash", fn:openSpin},
      {icon:"🎁", label:"DAILY REWARD — $"+RW.dailyAmt+" roz", fn:claimDaily},
      {icon:"🎬", label:"BONUS VIDEO — $"+RW.videoAmt, fn:()=>claimTimed("video")},
      {icon:"🪙", label:"FREE COINS — $"+RW.coinAmt, fn:()=>claimTimed("coin")},
      {icon:"🎯", label:"MISSIONS — sab se zyada cash", fn:()=>{ renderMissions(); showScreen("menuMissions"); }} ]); };
  $("btnEarn1").addEventListener("click",earn); $("btnEarn2").addEventListener("click",earn);
  $("btnGearSettings").addEventListener("click",()=>{ AudioMan.click(); G.settingsFromPause=false; showScreen("menuSettings"); });
  $("btnExit").addEventListener("click",()=>{ AudioMan.click();
    openPanel("🚪 Exit","<p>Game band karein? Aap ka saara progress (cash, cars, missions) is device par save ho chuka hai.</p>",
    [ {icon:"🏠", label:"MENU PAR RAHEN", fn:null},
      {icon:"🚪", label:"BAND KAREIN", primary:true, fn:()=>{ $("byeScreen").classList.remove("hidden"); }} ]); });
  $("btnBackFromBye").addEventListener("click",()=>{ AudioMan.click(); $("byeScreen").classList.add("hidden"); });
  $("btnRate").addEventListener("click",()=>{ AudioMan.click();
    const cur=SAVE.rewards.rating||0;
    openPanel("⭐ Rate Us",'<p>Game kaisa laga? Apni rating chunein — rating isi device par save hoti hai.</p><div class="rateStars" id="rateStars">'+
      [1,2,3,4,5].map(n=>'<button data-star="'+n+'">'+(n<=cur?"★":"☆")+"</button>").join("")+'</div><p id="rateMsg">'+(cur?("Aap ki rating: "+cur+" ★ — shukriya!"):"")+"</p>");
    document.querySelectorAll("#rateStars button").forEach(b=>b.addEventListener("click",()=>{
      const n=+b.dataset.star; SAVE.rewards.rating=n; persist();
      document.querySelectorAll("#rateStars button").forEach((x,i)=>{ x.textContent=i<n?"★":"☆"; });
      $("rateMsg").textContent="Aap ki rating: "+n+" ★ — shukriya!";
      AudioMan.chime(true);
    }));
  });
  $("btnPrivacy").addEventListener("click",()=>{ AudioMan.click();
    openPanel("🛡 Privacy","<p><b>Aap ka data aap ke paas.</b></p><p>CITY DRIVE: MISSION X aap ka progress — cash, level, cars, missions, settings aur rewards — sirf <b>isi device</b> par save karta hai (browser ki local storage mein).</p><p>Koi account nahi banta, koi personal maloomat ikatthi nahi hoti, aur kuch bhi kisi server ko nahi bheja jata. Is game mein ads aur trackers bhi nahi hain.</p><p>Browser ka data clear karne se saved progress bhi clear ho jayega.</p>");
  });
  $("btnMore").addEventListener("click",()=>{ AudioMan.click();
    openPanel("▦ More Games","<p>Mazeed games abhi tayyari mein hain — jald aa rahe hain! Filhal CITY DRIVE: MISSION X ke ye modes khelein:</p>",
    [ {icon:"🎯", label:"MISSIONS — 5 missions", fn:()=>{ renderMissions(); showScreen("menuMissions"); }},
      {icon:"🔧", label:"GARAGE — cars & upgrades", fn:()=>{ renderGarage(); showScreen("menuGarage"); }},
      {icon:"▶️", label:"FREE DRIVE — city + mountains", primary:true, fn:()=>{ G.selectedMission=null; startGame(); }} ]);
  });
  $("btnResumeMenu").addEventListener("click",()=>{ AudioMan.click(); resumeGame(); });
  refreshRewardTags();
  setInterval(()=>{ if(!$("menuMain").classList.contains("hidden")) refreshRewardTags(); }, 1000);
}
function wireUI(){
  document.querySelectorAll("[data-back]").forEach(b=>b.addEventListener("click",()=>{ AudioMan.click(); refreshMoneyUI(); if(G.settingsFromPause&&G.mode==="play"){ G.settingsFromPause=false; showScreen(null); $("pauseMenu").classList.remove("hidden"); } else showScreen("menuMain"); }));
  $("btnPlay").addEventListener("click",()=>{ G.selectedMission=null; startGame(); });
  wireMenuExtras();
  $("btnFullMenu").addEventListener("click",()=>{ AudioMan.click(); enterLandscape(); });
  $("btnFullHud").addEventListener("click",()=>{ enterLandscape(); });
  // NOTE: there is deliberately NO rotate/orientation gate anymore. PLAY goes
  // straight into the game in portrait or landscape — the old prompt trapped
  // players inside app webviews, where its buttons never advanced the game.
  $("btnMissions").addEventListener("click",()=>{ renderMissions(); showScreen("menuMissions"); });
  $("btnGarage").addEventListener("click",()=>{ renderGarage(); showScreen("menuGarage"); });
  $("btnSettings").addEventListener("click",()=>{ G.settingsFromPause=false; showScreen("menuSettings"); });
  $("btnPause").addEventListener("click",()=>setPaused(true));
  // Full city map: tap the mini-map (or the pause-menu CITY MAP button)
  $("minimapWrap").addEventListener("click",()=>{ if(G.mode==="play"&&!G.mapOpen){ AudioMan.click(); openBigMap(); } });
  $("btnMapClose").addEventListener("click",()=>{ AudioMan.click(); closeBigMap(); });
  $("btnMapBack").addEventListener("click",()=>{ AudioMan.click(); closeBigMap(); });
  const pmap=$("btnPauseMap"); if(pmap) pmap.addEventListener("click",()=>{ AudioMan.click(); openBigMap(); });
  $("btnResume").addEventListener("click",()=>setPaused(false));
  $("btnQuit").addEventListener("click",quitToMenu);
  $("btnRestartMission").addEventListener("click",()=>{ setPaused(false); $("pauseMenu").classList.add("hidden");
    if(G.selectedMission){ resetPlayerToStart(); startMission(G.selectedMission); } else { resetPlayerToStart(); toast("Back at start"); } });
  $("btnCamTop").addEventListener("click",toggleCam);
  $("btnResNext").addEventListener("click",()=>{ closeResult(); G.selectedMission=null; endMissionCleanupSilent(); updateMissionHUD(); showBanner("🚗 Free Drive","Pick another mission from the menu anytime"); });
  $("btnResRetry").addEventListener("click",()=>{ closeResult(); if(G.selectedMission){ resetPlayerToStart(); startMission(G.selectedMission); } });
  $("btnResMenu").addEventListener("click",quitToMenu);
  $("cfYes").addEventListener("click",()=>{ $("confirmMenu").classList.add("hidden"); if(confirmCb) confirmCb(); confirmCb=null; });
  $("cfNo").addEventListener("click",()=>{ $("confirmMenu").classList.add("hidden"); confirmCb=null; });
  $("btnReset").addEventListener("click",()=>{ confirmBox("Reset progress?","This deletes all cash, cars, upgrades and mission records. This cannot be undone.", ()=>{
    try{ localStorage.removeItem(SAVE_KEY); }catch(e){} SAVE=defaultSave(); persist(); spawnPlayer(); refreshMoneyUI(); syncSettingsUI(); toast("Progress reset to $2,500"); }); });
  // settings
  $("gfxSeg").querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>{ SAVE.settings.gfx=b.dataset.gfx; persist(); syncSettingsUI(); toast("Graphics: "+b.textContent+" — applies fully on next load"); applyGfxLive(); }));
  $("seasonSeg").querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>{ SAVE.settings.season=b.dataset.season; persist(); syncSettingsUI(); toast("Season: "+b.textContent); if(SAVE.settings.season==="winter") WX.timer=Math.min(WX.timer,1); })); // Winter applies at once: snowfall starts within a second of play, snow cover within ~2 s (audit M6)
  const bindVol=(id,key)=>{ $(id).addEventListener("input",e=>{ SAVE.settings[key]=+e.target.value; persist(); }); };
  bindVol("volEngine","volEngine"); bindVol("volEnv","volEnv"); bindVol("volFx","volFx");
  $("volMusic").addEventListener("input",e=>{ SAVE.settings.volMusic=+e.target.value; persist(); AudioMan.init(); AudioMan.setMusicVol(); });
  $("perfSeg").querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>{ SAVE.settings.perfMode=b.dataset.perf; persist(); syncSettingsUI(); applyGfxLive(); toast("Mode: "+b.textContent); }));
  const bindSet=(id,key,after)=>{ const el=$(id); if(el) el.addEventListener("input",e=>{ SAVE.settings[key]=+e.target.value; persist(); if(after) after(); }); };
  bindSet("setRenderScale","renderScale",applyGfxLive); bindSet("setCamDist","camDist"); bindSet("setCamHeight","camHeight"); bindSet("setCamSmooth","camSmooth"); bindSet("setSteerSens","steerSens");
  bindSet("setBtnSize","btnSize",()=>document.documentElement.style.setProperty("--bs", SAVE.settings.btnSize/100));
  $("setCamShake").querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>{ SAVE.settings.camShake=+b.dataset.shake; persist(); syncSettingsUI(); }));
  $("steerSeg").querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>{ SAVE.settings.steerMode=b.dataset.steer; persist(); syncSettingsUI(); syncWheelCtl(); toast(b.dataset.steer==="wheel"?"Steering: WHEEL ON — arrow buttons OFF":"Steering: ARROWS ON — wheel OFF"); }));
  const pset=$("btnPauseSettings"); if(pset) pset.addEventListener("click",()=>{ G.settingsFromPause=true; $("pauseMenu").classList.add("hidden"); showScreen("menuSettings"); });
  const pc=$("btnPauseCam"); if(pc) pc.addEventListener("click",()=>{ toggleCam(); toast("📷 "+$("camMode").textContent); });
  // touch controls
  bindHold($("btnLeft"),"left"); bindHold($("btnRight"),"right"); bindHold($("btnGas"),"gas"); bindHold($("btnBrake"),"brake"); bindHold($("btnHand"),"hand");
  // On-screen STEERING WHEEL: drag it round with a finger (or mouse) to
  // steer — analog. It is the ONLY steering control in "wheel" mode: the
  // arrow buttons are hidden then (and vice versa in "arrows" mode), per
  // the Settings → Steering control option. Clockwise = right,
  // anti-clockwise = left; it springs back to centre on release. The value
  // feeds G.touch.wheel, which stepPlayer reads as the steering input.
  const wheelEl=$("wheelRot"); let wheelR=0, wDrag=null;
  const wheelApply=()=>{ wheelEl.style.transform="rotate("+wheelR+"deg)"; G.touch.wheel=clamp(-wheelR/120,-1,1); };
  wheelEl.addEventListener("pointerdown",e=>{ e.preventDefault(); try{ wheelEl.setPointerCapture(e.pointerId); }catch(_){ }
    const rc=wheelEl.getBoundingClientRect(), cx=rc.left+rc.width/2, cy=rc.top+rc.height/2;
    wDrag={cx:cx, cy:cy, a0:Math.atan2(e.clientY-cy,e.clientX-cx)*180/Math.PI, r0:wheelR};
    wheelEl.style.transition="none"; });
  wheelEl.addEventListener("pointermove",e=>{ if(!wDrag) return;
    let d=Math.atan2(e.clientY-wDrag.cy,e.clientX-wDrag.cx)*180/Math.PI-wDrag.a0;
    while(d>180)d-=360; while(d<-180)d+=360;
    wheelR=clamp(wDrag.r0+d,-135,135); wheelApply(); });
  const wheelEnd=()=>{ if(!wDrag) return; wDrag=null; wheelEl.style.transition="transform .3s ease"; wheelR=0; wheelApply(); };
  wheelEl.addEventListener("pointerup",wheelEnd); wheelEl.addEventListener("pointercancel",wheelEnd);
  $("btnHorn").addEventListener("pointerdown",e=>{ e.preventDefault(); AudioMan.init(); AudioMan.horn(); });
  // keyboard
  addEventListener("keydown",e=>{ G.keys[e.code]=true;
    if(["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Space"].includes(e.code)) e.preventDefault();
    if(e.code==="KeyC"&&G.mode==="play"&&!G.paused) toggleCam();
    if(e.code==="KeyH") AudioMan.horn();
    if(e.code==="KeyM"&&G.mode==="play"&&!G.mapOpen) openBigMap();
    if(e.code==="Escape"&&G.mode==="play"){ if(G.mapOpen) closeBigMap(); else setPaused(!G.paused); } });
  addEventListener("keyup",e=>{ G.keys[e.code]=false; });
  addEventListener("resize",()=>{ if(innerWidth<2||innerHeight<2) return; // ignore broken 0-size events fired during fullscreen flips — they poison the camera aspect and leave a permanent black screen
    if(camera&&renderer){ camera.aspect=innerWidth/innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth,innerHeight); } });
  const fsSync=()=>{ if(camera&&renderer&&innerWidth>1&&innerHeight>1){ camera.aspect=innerWidth/innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth,innerHeight); } };
  document.addEventListener("fullscreenchange", fsSync);
  document.addEventListener("webkitfullscreenchange", fsSync);
  document.addEventListener("gesturestart",e=>e.preventDefault());
  document.addEventListener("touchmove",e=>{ if(G.mode==="play") e.preventDefault(); },{passive:false});
}
function syncSettingsUI(){
  $("gfxSeg").querySelectorAll("button").forEach(b=>b.classList.toggle("on", b.dataset.gfx===SAVE.settings.gfx));
  const ss=$("seasonSeg"); if(ss) ss.querySelectorAll("button").forEach(b=>b.classList.toggle("on", b.dataset.season===SAVE.settings.season));
  const ps=$("perfSeg"); if(ps) ps.querySelectorAll("button").forEach(b=>b.classList.toggle("on", b.dataset.perf===SAVE.settings.perfMode));
  $("volMusic").value=SAVE.settings.volMusic; $("volEngine").value=SAVE.settings.volEngine; $("volEnv").value=SAVE.settings.volEnv; $("volFx").value=SAVE.settings.volFx;
  const keyOf={setRenderScale:"renderScale",setCamDist:"camDist",setCamHeight:"camHeight",setCamSmooth:"camSmooth",setSteerSens:"steerSens",setBtnSize:"btnSize"};
  for(const id in keyOf){ const el=$(id); if(el) el.value=SAVE.settings[keyOf[id]]; }
  const sh=$("setCamShake"); if(sh) sh.querySelectorAll("button").forEach(b=>b.classList.toggle("on", (+b.dataset.shake===1)===!!SAVE.settings.camShake));
  const sg=$("steerSeg"); if(sg) sg.querySelectorAll("button").forEach(b=>b.classList.toggle("on", b.dataset.steer===SAVE.settings.steerMode));
  document.documentElement.style.setProperty("--bs", (SAVE.settings.btnSize||100)/100);
}
function applyGfxLive(){ if(!renderer) return; const S=SAVE.settings, gfx=S.gfx;
  let cap=gfx==="ultra"?2:(gfx==="high"?2:(gfx==="med"?1.5:1));
  if(S.perfMode==="performance") cap=Math.min(cap,1); else if(S.perfMode==="quality") cap=Math.max(cap,1.5);
  const shadows=gfx!=="low"&&S.perfMode!=="performance";
  renderer.setPixelRatio(Math.min(devicePixelRatio||1, cap)*((S.renderScale||100)/100));
  renderer.shadowMap.enabled=shadows; if(G.sun) G.sun.castShadow=shadows;
  if(scene&&scene.fog){ scene.fog.far=gfx==="low"?700:(gfx==="med"?880:(gfx==="high"?1020:1150)); G.fogFarBase=scene.fog.far;
    G.fogNearBase=gfx==="low"?300:360; }  // V29: don't set fog.near here — stepWeather owns it every frame and now starts from this same per-tier base instead of a hard-coded 360 that silently overrode the tier
  scene.traverse(o=>{ if(o.material) o.material.needsUpdate=true; }); }

/* ---------------- Main loop ---------------- */
let lastMM=0, lastBig=0;
let healT=0;
function animate(){
  requestAnimationFrame(animate);
  // Self-heal: if a fullscreen/orientation flip left the drawing buffer at
  // 0px while the window has a real size, force the correct size back —
  // otherwise the canvas renders black forever with no error anywhere.
  if(renderer&&camera&&innerWidth>1&&innerHeight>1){
    const now=performance.now();
    if(now-healT>800){ healT=now;
      if(renderer.domElement.width<2||renderer.domElement.height<2||Math.abs(camera.aspect-innerWidth/innerHeight)>0.02){
        camera.aspect=innerWidth/innerHeight; camera.updateProjectionMatrix();
        try{ renderer.setSize(innerWidth,innerHeight); }catch(e){}
      }
    }
  }
  const rawDt=Math.min(clock.getDelta(), 0.25); // V30 (F3): real wall-clock frame time; the 0.25 cap only guards tab-switch spikes
  const at=performance.now()*0.001;
  // ambient life in every mode: bobbing sea, scrolling water, breathing foam line
  if(G.sea) G.sea.position.y=-0.15+Math.sin(at*0.8)*0.03;
  if(G.waterTex) G.waterTex.offset.set(at*0.01, Math.sin(at*0.23)*0.015);
  if(G.foam){ G.foam.position.z=297+Math.sin(at*0.7)*0.5; G.foam.material.opacity=0.4+0.18*Math.sin(at*0.7); }
  if(G.mode==="play"&&!G.paused){
    syncWheelCtl(); // every frame, before anything else: the cockpit steering control can never be left hidden by an earlier state change
    // V30 (F3) SLOW-MOTION FIX: the old loop simulated ONE step of at most
    // 0.05 s per rendered frame, so at 10 FPS the world advanced 0.05 s per
    // 0.1 s of real time — acceleration, traffic, everything ran at half
    // speed (measured: ~11 KM/H after seconds of GAS at very low FPS). Now
    // the frame's REAL elapsed time is simulated in substeps of at most
    // 0.05 s: every step function still sees exactly the dt the physics was
    // tuned for (no tunnelling, no explosion), but the total simulated time
    // matches the wall clock at any frame rate.
    let left=rawDt;
    while(left>0.0001){ const dt=Math.min(left,0.05); left-=dt;
      G.time+=dt;
      stepPlayer(dt); stepPoles(dt); stepTraffic(dt); stepPolice(dt); stepMission(dt); stepCamera(dt); stepPeds(dt); stepDayNight(); stepWeather(dt);
    }
    $("speedVal").textContent=Math.round(Math.abs(player.speed)*3.6);
    const gb=$("gearBox"); if(gb) gb.textContent="GEAR "+(player.speed<-0.3?"R":(Math.abs(player.speed)>0.3?"D":((player.input&&player.input.hand)?"P":"N")))+" · ⛽ "+Math.round(player.fuel==null?82:player.fuel)+"%";
    if(G.time-lastMM>0.12){ lastMM=G.time; syncWheelCtl(); drawMinimap(); }
  } else if(G.mode!=="play"&&camera){
    // garage showroom: the selected car on a slow turntable inside the
    // menu garage (reference main-menu backdrop). Before the world exists,
    // fall back to the wide city orbit.
    if(player&&player.pos&&garageBuilt){
      // self-heal: cockpit view hides the glass/roof shell — always restore
      // it for the menu turntable (e.g. after quitting out of cockpit cam)
      const sh=player.mesh.userData.shellParts;
      if(sh) for(let i=0;i<sh.length;i++) if(!sh[i].visible) sh[i].visible=true;
      if(player.headlight) player.headlight.intensity=0; if(player.hlPool) player.hlPool.material.opacity=0; // headlights off in the menu garage
      player.mesh.position.set(0, GARAGE_Y+0.02, 0);
      player.mesh.rotation.set(0, at*0.15, 0);
      camera.position.set(5.2+Math.sin(at*0.07)*0.5, GARAGE_Y+1.35, 5.6);
      camera.lookAt(0, GARAGE_Y+0.75, 0);
      if(Math.abs(camera.fov-55)>0.1){ camera.fov=lerp(camera.fov,55,0.05); camera.updateProjectionMatrix(); }
    } else {
      const t=at*0.03;
      camera.position.set(Math.sin(t)*155, 40+Math.sin(at*0.11)*5, Math.cos(t)*155);
      camera.lookAt(0,10,0);
      if(Math.abs(camera.fov-58)>0.1){ camera.fov=lerp(camera.fov,58,0.05); camera.updateProjectionMatrix(); }
    }
  }
  if(G.mapOpen&&player&&at-lastBig>0.3){ lastBig=at; drawBigMap(); updateBigMapInfo(); } // full map + its distance legend stay live while it is open
  if(G.sun&&player&&G.mode==="play"){ G.sun.position.set(player.pos.x+70, player.y+110, player.pos.z+45); G.sun.target.position.set(player.pos.x, player.y, player.pos.z); G.sun.target.updateMatrixWorld(); }
  if(renderer){ renderer.render(scene,camera); G.frames=(G.frames||0)+1; }
}

/* ---------------- Boot ----------------
   Design rule: the player must NEVER be left on a silent blank screen.
   - Menus/buttons are wired immediately, before any 3D work, so the UI is
     never held hostage by WebGL or texture loading.
   - Every failure path ends in bootFail(): a visible message + retry button.
   - A watchdog guarantees the splash cannot spin forever. */
let uiWired=false, bootDone=false, worldReady=false, pendingPlay=false;
function bootFail(msg){
  bootDone=true; window.__gameBooted=true;
  const lt=$("loadTxt"); if(lt){ lt.textContent=msg; lt.style.color="#fca5a5"; lt.style.fontSize="14px"; lt.style.maxWidth="86vw"; }
  const sp=document.querySelector("#splash .spin"); if(sp) sp.style.display="none";
  const rb=$("btnBootRetry"); if(rb) rb.classList.remove("hidden");
  $("splash").classList.remove("hidden");
}
/* Graphics died AFTER a successful start (dead render loop or a lost WebGL
   context on a low-end GPU): never leave a silent black/frozen screen —
   show this message + retry, and drop to Low graphics so the retry is light. */
let gfxFailed=false;
function gfxFail(){
  if(gfxFailed) return; gfxFailed=true;
  try{ if(SAVE.settings.gfx!=="low"){ SAVE.settings.gfx="low"; persist(); } }catch(e){}
  const lt=$("loadTxt"); if(lt){ lt.textContent="Graphics is phone par ruk gaya (screen freeze ho gayi thi). Neeche TAP TO RETRY dabayein — game ab halki Low graphics par chalegi."; lt.style.color="#fca5a5"; lt.style.fontSize="14px"; lt.style.maxWidth="86vw"; }
  const sp=document.querySelector("#splash .spin"); if(sp) sp.style.display="none";
  const lf=$("loadFill"); if(lf) lf.style.width="0%";
  const rb=$("btnBootRetry"); if(rb) rb.classList.remove("hidden");
  $("splash").classList.remove("hidden");
}
function boot(){
  loadSave();
  // Small / low-memory phones ALWAYS run Low graphics — not just on the
  // first run. A "Medium" choice saved by an older version (antialias +
  // 1.5x pixels + shadow maps) can stall or kill the WebGL view on a 4 GB
  // phone inside an app webview, which looks exactly like a frozen game.
  try{ if((navigator.deviceMemory&&navigator.deviceMemory<=4)||(innerWidth<820&&"ontouchstart" in window)){
      if(SAVE.settings.gfx!=="low"){ SAVE.settings.gfx="low"; persist(); }
    } }catch(e){}
  // Wire the whole UI up-front: even if 3D fails below, menus still work.
  try{ wireUI(); uiWired=true; syncSettingsUI(); refreshMoneyUI(); }catch(e){ console.error(e); }
  // MENU FIRST — reveal the main menu the moment the UI is wired, BEFORE any
  // texture load or 3D build. The world build below is one long main-thread
  // block; on a low-end phone webview it can stall first paint or get the
  // page killed before the splash ever hides — the "completely blank dark
  // screen, no menu, no game" failure. With the menu painted first, the
  // player always lands on a working screen; the city finishes building
  // behind it and PLAY enters the moment the world is ready (see the
  // worldReady gate in startGame).
  bootDone=true; window.__gameBooted=true;
  $("splash").classList.add("hidden"); showScreen("menuMain");
  $("loadFill").style.width="20%"; $("loadTxt").textContent="Loading photo textures…";
  // One short breather so the menu actually paints before the heavy
  // synchronous world build takes over the main thread.
  setTimeout(()=>{
    loadAllTextures();
    // V29: the normal path is "all textures settled" (see loadTex). This
    // 4000 ms fallback only fires if an image load truly stalls — and it is
    // now SAFE, because materials built with a fallback colour are patched
    // in place when their texture arrives late (onTexReady). No more flat
    // placeholder roads/buildings from losing this race.
    setTimeout(()=>{ if(!cityBuilt){ cityBuilt=true; console.warn("[V29] Texture fallback timeout — building now; late textures will patch in. States:", JSON.stringify(TEX_STATE)); startWorld(); } }, 4000);
  }, 60);
  // Watchdog: if the WORLD is not up in 25s, say so and offer a retry —
  // never an endless silent wait. The menu above stays usable meanwhile.
  setTimeout(()=>{ if(!worldReady) bootFail("City load hone mein zyada waqt lag raha hai is phone par. Neeche TAP TO RETRY dabayein — phir bhi na chale to game ko Chrome mein kholein."); }, 25000);
}
function startWorld(){
  try{
    buildCity();
    try{ buildGarage(); }catch(e){ console.error(e); } // menu backdrop only — never block the game
    $("loadFill").style.width="65%"; $("loadTxt").textContent="Placing cars & traffic…";
    setTimeout(()=>{
      try{
        spawnPlayer(); spawnTraffic(); ensureMarker();
        clock=new THREE.Clock();
        if(!uiWired){ wireUI(); uiWired=true; }
        syncSettingsUI(); refreshMoneyUI(); applyGfxLive();
        $("game").classList.remove("hidden"); // live city stays visible behind the menus
        $("loadFill").style.width="100%"; $("loadTxt").textContent="Ready!";
        worldReady=true;
        animate(); // cinematic orbit behind the already-visible menu
        if(pendingPlay){ // PLAY was tapped while the city was still building
          pendingPlay=false; $("splash").classList.add("hidden"); startGame();
        } else if(!$("splash").classList.contains("hidden") && G.mode!=="play"){
          // The slow-world watchdog fired while the build was still running;
          // the world is ready now, so clear its message and restore the menu.
          $("splash").classList.add("hidden"); showScreen("menuMain");
        }
      }catch(err2){
        console.error(err2);
        bootFail("The city loaded but cars could not be placed on this device. Tap retry.");
      }
    },60);
  }catch(err){
    console.error(err);
    bootFail("Could not start 3D graphics on this device. Tap retry — or open the game in Chrome.");
  }
}
// The retry button is wired unconditionally at script level, so EVERY
// bootFail() path — including "3D library failed to load", where boot()
// never runs — has a working retry.
const rbBoot=$("btnBootRetry"); if(rbBoot) rbBoot.addEventListener("click",()=>location.reload());
// Any unexpected error during boot becomes a visible, recoverable message.
window.addEventListener("error",function(ev){ if(!bootDone) bootFail("Something went wrong while loading. Tap retry."); });
if(window.THREE) boot();
else { bootFail("3D library failed to load. Check your internet connection, then tap retry."); }

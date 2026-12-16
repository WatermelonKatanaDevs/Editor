import { AUDIO_FILES, BACKGROUND_FILE, SPRITE_DATA } from "./assets.js";
import { AudioEngine } from "./audio.js";
import { MusicMaker } from "./editor.js";

const STAGE_WIDTH=960;
const STAGE_HEIGHT=720;
const canvas=document.querySelector("#music-maker");
const context=canvas.getContext("2d",{alpha:false});

function loadImage(path) {
  return new Promise((resolve,reject)=>{
    const image=new Image();
    image.onload=()=>resolve(image);
    image.onerror=()=>reject(new Error("Could not load original artwork: "+path));
    image.src="./media/"+path;
  });
}

async function loadImageAssets() {
  const files=new Set([BACKGROUND_FILE]);
  for (const sprite of SPRITE_DATA) {
    for (const costume of sprite.costumes) {
      if (costume.file) files.add(costume.file);
    }
  }

  const images=new Map();
  const queue=[...files];
  let nextIndex=0;
  const worker=async()=>{
    while (nextIndex<queue.length) {
      const file=queue[nextIndex++];
      images.set(file,await loadImage(file));
    }
  };
  await Promise.all(Array.from({length:Math.min(8,queue.length)},()=>worker()));
  return images;
}

function initializeInput(musicMaker) {
  canvas.addEventListener("pointerdown",event=>{
    canvas.focus({preventScroll:true});
    event.preventDefault();
    musicMaker.onPointerDown(event);
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch (error) {
      if (error.name!=="NotFoundError") throw error;
    }
  });
  window.addEventListener("pointermove",event=>musicMaker.onPointerMove(event));
  window.addEventListener("pointerup",event=>musicMaker.onPointerUp(event));
  window.addEventListener("pointercancel",event=>musicMaker.onPointerUp(event));
  window.addEventListener("keydown",event=>musicMaker.onKeyDown(event));
  window.addEventListener("keyup",event=>musicMaker.onKeyUp(event));
  window.addEventListener("blur",()=>musicMaker.onWindowBlur());
  canvas.addEventListener("contextmenu",event=>event.preventDefault());
}

function renderFatalError(error) {
  console.error(error);
  context.save();
  context.setTransform(1,0,0,1,0,0);
  context.fillStyle="#000000";
  context.fillRect(0,0,STAGE_WIDTH,STAGE_HEIGHT);
  context.fillStyle="#ffffff";
  context.font="bold 24px monospace";
  context.fillText("Could not start 8-Bit Music Maker.",32,64);
  context.font="16px monospace";
  const words=String(error?.message||error).split(" ");
  let line="",y=96;
  for (const word of words) {
    const candidate=line?line+" "+word:word;
    if (context.measureText(candidate).width>880 && line) {
      context.fillText(line,32,y);
      line=word;
      y+=24;
    } else {
      line=candidate;
    }
  }
  if (line) context.fillText(line,32,y);
  context.restore();
}

async function start() {
  try {
    const images=await loadImageAssets();
    const audio=new AudioEngine();
    const musicMaker=new MusicMaker(canvas,context,images,audio);
    window.WatermelonKatana8BitPreview={stop:options=>musicMaker.stop(options||{})};
    initializeInput(musicMaker);
    musicMaker.start();
    musicMaker.announceHostReady();
    const soundReport=await audio.preloadSounds();
    if (soundReport.failed>0) {
      console.error("Some original sounds could not be preloaded.",soundReport);
    }
    window.addEventListener("beforeunload",()=>musicMaker.stop(),{once:true});
  } catch (error) {
    renderFatalError(error);
  }
}

start();

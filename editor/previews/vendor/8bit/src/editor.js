import { BACKGROUND_FILE, SPRITE_DATA, STAGE_HEIGHT, STAGE_WIDTH } from "./assets.js";
import { createEmptyPage, normalizeSong, noteValueFromFlags, NOTE_INFO } from "./song-format.js";

const STAGE_SCALE = 2;
const GRID_LEFT = -36;
const GRID_TOP = 121;
const GRID_CELL_SIZE = 8;
const GRID_COLUMNS = 32;
const GRID_ROWS = 24;
const NOTE_LAYER = 28;
const HIT_TEST_IGNORED_SPRITES = new Set(["tmp l1","tmp l2","tmp l3"]);
const PLAYHEAD_START_X = -40;
const QUARTER_BEAT = 0.25;
const MAX_HISTORY_ENTRIES = 100;
const LOCAL_STORAGE_KEY = "8-bit-music-maker:last-session";
const LOCAL_STORAGE_KEY_PREFIX = "watermelonkatana:8bit-preview:draft:v2:";
const LEGACY_LOCAL_STORAGE_KEY_PREFIX = "watermelonkatana:8bit-preview:draft:v1:";
const LOCAL_STORAGE_FORMAT = "8-bit-music-maker-local-session";
const LOCAL_STORAGE_VERSION = 1;
const HOST_BRIDGE_CHANNEL = "watermelonkatana-8bit-preview";
const TOOLTIP_TEXT = {
  "12.5%":"Hotkey: 1",
  "25%":"Hotkey: 2",
  "50%":"Hotkey: 3",
  triangle:"Hotkey: 4",
  noise:"Hotkey: 5",
  eraser:"Eraser. Hotkey: E",
  play:"Hotkey: Space",
  fullplay:"Hotkey: Q",
  lp:"Hotkey: L",
  prev:"Hotkey: left arrow or A",
  next:"Hotkey: right arrow or D",
  save:"Save song",
  get:"Export audio file (.wav)",
  import:"Import song data (.8bmm)"
};


const HARMONIZE_PITCH_MIN = 60; // C4
const HARMONIZE_PITCH_MAX = 83; // B5
const HARMONIZE_KEY_PITCH_CLASSES = Object.freeze({
  C:0,
  D:2,
  E:4,
  F:5,
  G:7,
  A:9,
  B:11
});
const HARMONIZE_SCALE_INTERVALS = Object.freeze({
  major:Object.freeze([0,2,4,5,7,9,11]),
  minor:Object.freeze([0,2,3,5,7,8,10]),
  dorian:Object.freeze([0,2,3,5,7,9,10]),
  phrygian:Object.freeze([0,1,3,5,7,8,10]),
  lydian:Object.freeze([0,2,4,6,7,9,11]),
  mixolydian:Object.freeze([0,2,4,5,7,9,10]),
  locrian:Object.freeze([0,1,3,5,6,8,10]),
  majorpentatonic:Object.freeze([0,2,4,7,9]),
  minorpentatonic:Object.freeze([0,3,5,7,10]),
  blues:Object.freeze([0,3,5,6,7,10]),
  harmonicminor:Object.freeze([0,2,3,5,7,8,11]),
  melodicminor:Object.freeze([0,2,3,5,7,9,11]),
  wholetone:Object.freeze([0,2,4,6,8,10]),
  chromatic:Object.freeze([0,1,2,3,4,5,6,7,8,9,10,11])
});
const HARMONIZE_SCALE_ALIASES = Object.freeze({
  ionian:"major",
  aeolian:"minor",
  naturalminor:"minor",
  majpentatonic:"majorpentatonic",
  pentatonic:"majorpentatonic",
  minpentatonic:"minorpentatonic",
  harmonicminor:"harmonicminor",
  melodicminor:"melodicminor",
  wholetone:"wholetone",
  wholetones:"wholetone"
});

export class MusicMaker {
  constructor(canvas,context,imageAssets,audioEngine) {
    this.canvas = canvas;
    this.context = context;
    this.imageAssets = imageAssets;
    this.audio = audioEngine;
    this.sprites = new Map(SPRITE_DATA.map(data => [data.name,{
      ...data,
      costumeIndex:data.currentCostume,
      sayText:"",
      sayUntil:0,
      ghost:0,
      suppressed:data.name === "turbo"
    }]));
    this.state = {
      pages:[createEmptyPage()],
      currentPageIndex:0,
      name:"Untitled",
      bpm:150,
      loop:false,
      waveform:1,
      playingMode:null,
      playbackColumn:0,
      helpOpen:false,
      helpPage:0,
      erasing:false,
      mouseErasing:false,
      keyboardErasing:false,
      eraserActivationPending:false,
      eraserHasEnteredGrid:false,
      mouseDown:false,
      pointerDown:false,
      keysDown:new Set(),
      hoveredName:null,
      selection:null,
      selectionDragging:false
    };
    this.hostMode = window.parent !== window;
    this.localStorageKey = this.hostMode ? null : LOCAL_STORAGE_KEY;
    this.hostSavePending = false;
    this.hostMessageListener = event => this.handleHostMessage(event);
    if (this.hostMode) window.addEventListener("message",this.hostMessageListener);
    this.undoStack = [];
    this.redoStack = [];
    this.historyTransaction = null;
    if (!this.hostMode) this.restoreLocalSong();
    this.mouseX = -10000;
    this.mouseY = -10000;
    this.lastPreviewRow = null;
    this.lastErasedIndex = -1;
    this.selectionClipboard = null;
    this.clipboardPreviewSuppressed = false;
    this.playbackToken = 0;
    this.animationFrame = 0;
    this.running = false;
    this.stopped = false;
    this.resetKeyTimer = 0;
    this.exportingSong = false;
    this.songFileInput = null;
    this.imagePixelCache = new Map();
    this.initializeSongFileInput();
    this.updateVisuals();
  }

  initializeSongFileInput() {
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = ".8bmm,.json,application/json";
    fileInput.hidden = true;
    fileInput.setAttribute("aria-label","Import 8-Bit Music Maker song");
    fileInput.addEventListener("change",() => {
      const file = fileInput.files?.[0];
      fileInput.value = "";
      if (file) this.importSongFile(file);
    });
    document.body.appendChild(fileInput);
    this.songFileInput = fileInput;
  }

  getSprite(name) {
    return this.sprites.get(name) || null;
  }

  getCurrentPage() {
    return this.state.pages[this.state.currentPageIndex] || this.state.pages[0];
  }

  createHistorySnapshot() {
    return {
      pages:this.state.pages.map(page=>[...page]),
      currentPageIndex:this.state.currentPageIndex,
      name:this.state.name,
      bpm:this.state.bpm,
      loop:this.state.loop
    };
  }

  getHostLocalStorageKey(tabId) {
    const normalizedTabId=String(tabId??"").trim();
    if (!normalizedTabId) throw new Error("The Editor did not provide a tab ID for this 8-Bit draft.");
    return LOCAL_STORAGE_KEY_PREFIX+encodeURIComponent(normalizedTabId);
  }

  clearLegacyFileDraft(fileKey) {
    const normalizedPath=String(fileKey??"");
    if (!normalizedPath) return;
    try {
      window.localStorage.removeItem(LEGACY_LOCAL_STORAGE_KEY_PREFIX+encodeURIComponent(normalizedPath));
    } catch (error) {
      console.error("Could not clear the previous per-file 8-Bit draft.",error);
    }
  }

  restoreLocalSong() {
    if (!this.localStorageKey) return false;
    try {
      const storedText=window.localStorage.getItem(this.localStorageKey);
      if (!storedText) return false;

      const stored=JSON.parse(storedText);
      if (!stored || stored.storageFormat!==LOCAL_STORAGE_FORMAT ||
        stored.version!==LOCAL_STORAGE_VERSION) {
        throw new Error("The saved session uses an unsupported format.");
      }

      const song=normalizeSong(stored.song);
      this.state.pages=song.pages.map(page=>[...page]);
      this.state.currentPageIndex=Number.isInteger(stored.currentPageIndex)
        ? Math.max(0,Math.min(song.pages.length-1,stored.currentPageIndex))
        : 0;
      this.state.name=song.name;
      this.state.bpm=song.bpm;
      this.state.loop=song.loop;
      this.setSpriteMessage("save","Restored your last session.",3000);
      return true;
    } catch (error) {
      console.error("Could not restore the last 8-Bit Music Maker session.",error);
      this.setSpriteMessage("import","Could not restore local song: "+(error.message||error),6000);
      return false;
    }
  }

  saveLocalSong() {
    if (!this.localStorageKey) return true;
    try {
      const song=normalizeSong({
        format:"8-bit-music-maker",
        version:1,
        name:this.state.name||"Untitled",
        bpm:this.state.bpm,
        loop:this.state.loop,
        pages:this.state.pages
      });
      const stored={
        storageFormat:LOCAL_STORAGE_FORMAT,
        version:LOCAL_STORAGE_VERSION,
        currentPageIndex:this.state.currentPageIndex,
        song
      };
      window.localStorage.setItem(this.localStorageKey,JSON.stringify(stored));
      return true;
    } catch (error) {
      console.error("Could not save the 8-Bit Music Maker session locally.",error);
      this.setSpriteMessage("save","Local save failed: "+(error.message||error),6000);
      return false;
    }
  }

  clearLocalSong() {
    if (!this.localStorageKey) return true;
    try {
      window.localStorage.removeItem(this.localStorageKey);
      return true;
    } catch (error) {
      console.error("Could not clear the saved 8-Bit Music Maker draft.",error);
      return false;
    }
  }

  announceHostReady() {
    if (!this.hostMode) return;
    window.parent.postMessage({channel:HOST_BRIDGE_CHANNEL,type:"ready",version:1},"*");
  }

  handleHostMessage(event) {
    if (!this.hostMode || event.source!==window.parent) return;
    const message=event.data;
    if (!message || message.channel!==HOST_BRIDGE_CHANNEL) return;
    if (message.type==="load") {
      try {
        this.localStorageKey=this.getHostLocalStorageKey(message.tabId);
        this.clearLegacyFileDraft(message.fileKey);
        const restoredDraft=this.restoreLocalSong();
        if (!restoredDraft) {
          const fallbackName=String(message.fileName||"Untitled")
            .replace(/\.[^.]+$/,"")
            .replace(/[-_]+/g," ")
            .trim()||"Untitled";
          const song=message.song
            ? normalizeSong(message.song,fallbackName)
            : normalizeSong({format:"8-bit-music-maker",version:1,name:fallbackName,bpm:150,loop:false,pages:[createEmptyPage()]},fallbackName);
          this.applySong(song);
          this.clearLocalSong();
        } else {
          this.render();
        }
        this.undoStack.length=0;
        this.redoStack.length=0;
        this.historyTransaction=null;
        this.setSpriteMessage("save",restoredDraft
          ? "Restored unsaved changes for this WAV."
          : message.hasProject?"Loaded saved 8-Bit project.":"Ready for a new song.",3500);
        window.parent.postMessage({channel:HOST_BRIDGE_CHANNEL,type:"loaded",restoredDraft},"*");
      } catch (error) {
        this.reportError(error,"import");
        window.parent.postMessage({channel:HOST_BRIDGE_CHANNEL,type:"loaded",error:error.message||String(error)},"*");
      }
      return;
    }
    if (message.type==="save-result") {
      this.hostSavePending=false;
      if (message.success) {
        const currentSong=normalizeSong({
          format:"8-bit-music-maker",
          version:1,
          name:this.state.name||"Untitled",
          bpm:this.state.bpm,
          loop:this.state.loop,
          pages:this.state.pages
        });
        const savedSong=message.savedSong?normalizeSong(message.savedSong):null;
        if (!savedSong || JSON.stringify(currentSong)===JSON.stringify(savedSong)) this.clearLocalSong();
        else this.saveLocalSong();
        this.audio.playEffect("pop.wav",0.5);
        this.setSpriteMessage("save",message.message||"Saved WAV and 8-Bit project.",5000);
      } else if (message.cancelled) {
        this.setSpriteMessage("save",message.message||"Save cancelled.",3500);
      } else {
        this.reportError(new Error(message.message||"The WatermelonKatana Editor could not save this file."),"save");
      }
    }
  }

  beginHistoryTransaction() {
    if (!this.historyTransaction) this.historyTransaction=this.createHistorySnapshot();
  }

  commitHistoryTransaction() {
    if (!this.historyTransaction) return;
    const previous=this.historyTransaction;
    const current=this.createHistorySnapshot();
    this.historyTransaction=null;
    if (JSON.stringify(previous)===JSON.stringify(current)) return;

    this.undoStack.push(previous);
    if (this.undoStack.length>MAX_HISTORY_ENTRIES) this.undoStack.shift();
    this.redoStack.length=0;
    this.saveLocalSong();
  }

  restoreHistorySnapshot(snapshot) {
    if (this.state.playingMode) {
      this.state.playingMode=null;
      this.state.playbackColumn=0;
      this.playbackToken+=1;
    }
    this.state.pages=snapshot.pages.map(page=>[...page]);
    this.clearSelection();
    this.state.currentPageIndex=Math.min(snapshot.currentPageIndex,this.state.pages.length-1);
    this.state.name=snapshot.name;
    this.state.bpm=snapshot.bpm;
    this.state.loop=snapshot.loop;
    this.state.mouseErasing=false;
    this.state.keyboardErasing=false;
    this.state.eraserActivationPending=false;
    this.state.eraserHasEnteredGrid=false;
    this.state.mouseDown=false;
    this.state.pointerDown=false;
    this.state.erasing=false;
    this.historyTransaction=null;
    this.lastPreviewRow=null;
    this.lastErasedIndex=-1;
    this.restoreEraserSprite();
    this.saveLocalSong();
    this.render();
  }

  undo() {
    this.commitHistoryTransaction();
    if (!this.undoStack.length) return;
    this.redoStack.push(this.createHistorySnapshot());
    this.restoreHistorySnapshot(this.undoStack.pop());
  }

  redo() {
    this.commitHistoryTransaction();
    if (!this.redoStack.length) return;
    this.undoStack.push(this.createHistorySnapshot());
    if (this.undoStack.length>MAX_HISTORY_ENTRIES) this.undoStack.shift();
    this.restoreHistorySnapshot(this.redoStack.pop());
  }

  start() {
    if (this.running) return;
    this.stopped = false;
    this.running = true;
    this.render();
    this.animationFrame = requestAnimationFrame(() => this.animate());
  }

  stop({preserveDraft = true} = {}) {
    if (this.stopped) return;
    this.stopped = true;
    this.commitHistoryTransaction();
    if (this.hostMode) {
      if (preserveDraft) this.saveLocalSong();
      else this.clearLocalSong();
    }
    this.state.keysDown.clear();
    this.state.mouseDown = false;
    this.state.pointerDown = false;
    this.state.mouseErasing = false;
    this.state.keyboardErasing = false;
    this.state.eraserActivationPending = false;
    this.state.eraserHasEnteredGrid = false;
    this.state.erasing = false;
    if (this.resetKeyTimer) window.clearTimeout(this.resetKeyTimer);
    this.resetKeyTimer = 0;
    this.running = false;
    if (this.hostMessageListener) window.removeEventListener("message",this.hostMessageListener);
    if (this.animationFrame) cancelAnimationFrame(this.animationFrame);
    this.animationFrame = 0;
    this.stopPlayback();
    this.audio.dispose();
    if (this.songFileInput?.parentNode) this.songFileInput.remove();
  }

  animate() {
    if (!this.running) return;
    this.render();
    this.animationFrame = requestAnimationFrame(() => this.animate());
  }

  getStagePoint(event) {
    const bounds = this.canvas.getBoundingClientRect();
    return {
      x:(event.clientX-bounds.left)*STAGE_WIDTH/bounds.width,
      y:(event.clientY-bounds.top)*STAGE_HEIGHT/bounds.height
    };
  }

  updateMouse(point) {
    this.mouseX = point.x/STAGE_SCALE-240;
    this.mouseY = 180-point.y/STAGE_SCALE;
  }

  getGridCell() {
    if (!(this.mouseX > -39 && this.mouseX < 216 && this.mouseY > -69 && this.mouseY < 123)) {
      return null;
    }
    const column = Math.floor((this.mouseX+40)/GRID_CELL_SIZE);
    const row = 15-Math.floor((this.mouseY+4)/GRID_CELL_SIZE);
    if (column < 0 || column >= GRID_COLUMNS || row < 0 || row >= GRID_ROWS) return null;
    return {
      row,
      column,
      index:row*GRID_COLUMNS+column,
      x:GRID_LEFT+column*GRID_CELL_SIZE,
      y:GRID_TOP-row*GRID_CELL_SIZE
    };
  }

  getSelectionBounds() {
    const selection=this.state.selection;
    if (!selection) return null;
    return {
      top:Math.min(selection.startRow,selection.endRow),
      left:Math.min(selection.startColumn,selection.endColumn),
      bottom:Math.max(selection.startRow,selection.endRow),
      right:Math.max(selection.startColumn,selection.endColumn)
    };
  }

  isWaveformNote(noteValue,waveform=this.state.waveform) {
    return Number.isInteger(waveform) && waveform>=1 && waveform<=5 &&
      NOTE_INFO[noteValue]?.[waveform-1]==="1";
  }

  getNoteFlags(noteValue) {
    return (NOTE_INFO[noteValue]||NOTE_INFO[0]).split("").map(value=>value==="1");
  }

  extractWaveformNote(noteValue,waveform) {
    if (!this.isWaveformNote(noteValue,waveform)) return 0;
    const flags=[false,false,false,false,false];
    flags[waveform-1]=true;
    return noteValueFromFlags(flags);
  }

  removeWaveformFromNote(noteValue,waveform) {
    if (!this.isWaveformNote(noteValue,waveform)) return noteValue;
    const flags=this.getNoteFlags(noteValue);
    flags[waveform-1]=false;
    const result=noteValueFromFlags(flags);
    return result<0?0:result;
  }

  mergeNoteValues(targetValue,sourceValue,waveformFilter=null) {
    if (!sourceValue) return targetValue;
    const targetFlags=this.getNoteFlags(targetValue);
    const sourceFlags=this.getNoteFlags(sourceValue);

    if (waveformFilter!==null) {
      if (!sourceFlags[waveformFilter-1]) return targetValue;
      if (waveformFilter<=3) {
        const targetBaseIndex=targetFlags.slice(0,3).indexOf(true);
        if (targetBaseIndex>=0 && targetBaseIndex!==waveformFilter-1) return targetValue;
      }
      targetFlags[waveformFilter-1]=true;
    } else {
      const sourceBaseIndex=sourceFlags.slice(0,3).indexOf(true);
      if (sourceBaseIndex>=0) {
        targetFlags[0]=false;
        targetFlags[1]=false;
        targetFlags[2]=false;
        targetFlags[sourceBaseIndex]=true;
      }
      targetFlags[3]=targetFlags[3]||sourceFlags[3];
      targetFlags[4]=targetFlags[4]||sourceFlags[4];
    }

    const mergedValue=noteValueFromFlags(targetFlags);
    return mergedValue<0?sourceValue:mergedValue;
  }

  parseHarmonizeKey(keyName) {
    const match=String(keyName??"").trim().match(/^([A-Ga-g])([#b♯♭]?)$/);
    if (!match) return null;
    const basePitch=HARMONIZE_KEY_PITCH_CLASSES[match[1].toUpperCase()];
    const accidental=match[2]==="#" || match[2]==="♯"
      ? 1
      : match[2]==="b" || match[2]==="♭"
        ? -1
        : 0;
    return (basePitch+accidental+12)%12;
  }

  getHarmonizeScaleIntervals(scaleName) {
    const normalized=String(scaleName??"").trim().toLowerCase().replace(/[\s_-]+/g,"");
    const canonicalName=HARMONIZE_SCALE_ALIASES[normalized]||normalized;
    return HARMONIZE_SCALE_INTERVALS[canonicalName]||null;
  }

  getNearestScalePitches(pitch,keyPitchClass,scaleIntervals) {
    const candidates=[];
    for (let candidate=HARMONIZE_PITCH_MIN;candidate<=HARMONIZE_PITCH_MAX;candidate+=1) {
      if (scaleIntervals.includes((candidate-keyPitchClass+12)%12)) candidates.push(candidate);
    }
    return candidates.sort((first,second)=>
      Math.abs(first-pitch)-Math.abs(second-pitch) || first-second
    );
  }

  getTransposedPitchCandidates(pitch,overflowMode,sourcePitch,waveform=null) {
    const minimumPitch=HARMONIZE_PITCH_MIN;
    const maximumPitch=waveform===5?HARMONIZE_PITCH_MAX-8:HARMONIZE_PITCH_MAX;
    const pitchClass=((pitch%12)+12)%12;

    if (overflowMode==="none") {
      return pitch>=minimumPitch && pitch<=maximumPitch?[pitch]:[];
    }

    if (overflowMode==="octave") {
      // Keep each note in the C-based octave where it started (C4-B4, C5-B5, etc.).
      const octaveStart=minimumPitch+Math.floor((sourcePitch-minimumPitch)/12)*12;
      const wrappedPitch=octaveStart+((pitch-octaveStart)%12+12)%12;

      // A shortened instrument range must never force a note into another octave or delete it.
      return wrappedPitch>=minimumPitch && wrappedPitch<=maximumPitch
        ? [wrappedPitch]
        : [sourcePitch];
    }

    const candidates=[];
    for (let candidate=minimumPitch;candidate<=maximumPitch;candidate+=1) {
      if (((candidate%12)+12)%12===pitchClass) candidates.push(candidate);
    }
    return candidates.sort((first,second)=>
      Math.abs(first-pitch)-Math.abs(second-pitch) || first-second
    );
  }

  getInvertedPitchCandidates(pitch,tonicPitchClass,waveform=null,mode="full") {
    const minimumPitch=HARMONIZE_PITCH_MIN;
    const maximumPitch=waveform===5?HARMONIZE_PITCH_MAX-8:HARMONIZE_PITCH_MAX;

    if (mode==="octave") {
      const octaveStart=pitch-((pitch-tonicPitchClass)%12+12)%12;
      const interval=((pitch-tonicPitchClass)%12+12)%12;
      const reflectedPitch=octaveStart+((12-interval)%12);
      return reflectedPitch>=minimumPitch && reflectedPitch<=maximumPitch
        ? [reflectedPitch]
        : [];
    }

    const rangeCenter=(HARMONIZE_PITCH_MIN+HARMONIZE_PITCH_MAX)/2;
    let tonicPitch=minimumPitch;
    let tonicDistance=Infinity;

    for (let candidate=minimumPitch;candidate<=HARMONIZE_PITCH_MAX;candidate+=1) {
      if (((candidate%12)+12)%12!==tonicPitchClass) continue;
      const distance=Math.abs(candidate-rangeCenter);
      if (distance<tonicDistance || (distance===tonicDistance && candidate<tonicPitch)) {
        tonicPitch=candidate;
        tonicDistance=distance;
      }
    }

    const reflectedPitch=2*tonicPitch-pitch;
    const reflectedPitchClass=((reflectedPitch%12)+12)%12;
    const candidates=[];

    for (let candidate=minimumPitch;candidate<=maximumPitch;candidate+=1) {
      if (((candidate%12)+12)%12===reflectedPitchClass) candidates.push(candidate);
    }

    return candidates.sort((first,second)=>
      Math.abs(first-reflectedPitch)-Math.abs(second-reflectedPitch) || first-second
    );
  }

  reverseSelection({wholeSong=false,waveformFilter=null}={}) {
    const selectionBounds=wholeSong?null:this.getSelectionBounds();
    if ((!wholeSong && !selectionBounds) || this.state.helpOpen ||
      this.state.playingMode || this.state.erasing) return false;

    const effectiveWaveformFilter=waveformFilter??(
      wholeSong?null:this.state.selection.waveformFilter??null
    );
    if (!wholeSong && waveformFilter!==null) {
      this.state.selection.waveformFilter=waveformFilter;
    }
    const targetPages=wholeSong?this.state.pages:[this.getCurrentPage()];
    const pageCount=targetPages.length;
    const totalColumns=wholeSong?pageCount*GRID_COLUMNS:GRID_COLUMNS;
    const top=wholeSong?0:Math.max(0,selectionBounds.top);
    const bottom=wholeSong?GRID_ROWS-1:Math.min(GRID_ROWS-1,selectionBounds.bottom);
    const left=wholeSong?0:Math.max(0,selectionBounds.left);
    const right=wholeSong?totalColumns-1:Math.min(GRID_COLUMNS-1,selectionBounds.right);
    const nextPages=targetPages.map(page=>[...page]);
    let changed=false;
    let conflictRows=0;

    const getCell=(pageIndex,row,column)=>targetPages[pageIndex][row*GRID_COLUMNS+column]??0;
    const setNextCell=(pageIndex,row,column,value)=>{
      nextPages[pageIndex][row*GRID_COLUMNS+column]=value;
    };

    for (let row=top;row<=bottom;row+=1) {
      if (effectiveWaveformFilter===null) {
        // Whole-note reversal is a direct time-axis reflection, including percussion.
        for (let offset=0;offset<Math.ceil((right-left+1)/2);offset+=1) {
          const firstColumn=left+offset;
          const secondColumn=right-offset;
          if (firstColumn>=secondColumn) break;

          const firstPageIndex=Math.floor(firstColumn/GRID_COLUMNS);
          const firstPageColumn=firstColumn%GRID_COLUMNS;
          const secondPageIndex=Math.floor(secondColumn/GRID_COLUMNS);
          const secondPageColumn=secondColumn%GRID_COLUMNS;
          const firstValue=getCell(firstPageIndex,row,firstPageColumn);
          const secondValue=getCell(secondPageIndex,row,secondPageColumn);
          setNextCell(firstPageIndex,row,firstPageColumn,secondValue);
          setNextCell(secondPageIndex,row,secondPageColumn,firstValue);
        }
        continue;
      }

      const rowMoves=[];
      for (let column=left;column<=right;column+=1) {
        const pageIndex=Math.floor(column/GRID_COLUMNS);
        const pageColumn=column%GRID_COLUMNS;
        const value=getCell(pageIndex,row,pageColumn);
        const movingValue=this.extractWaveformNote(value,effectiveWaveformFilter);
        if (!movingValue) continue;
        rowMoves.push({column,pageIndex,pageColumn,value:movingValue});
        setNextCell(
          pageIndex,
          row,
          pageColumn,
          this.removeWaveformFromNote(value,effectiveWaveformFilter)
        );
      }

      let rowConflict=false;
      for (const note of rowMoves) {
        const destinationColumn=left+(right-note.column);
        const destinationPageIndex=Math.floor(destinationColumn/GRID_COLUMNS);
        const destinationPageColumn=destinationColumn%GRID_COLUMNS;
        const destinationValue=nextPages[destinationPageIndex][row*GRID_COLUMNS+destinationPageColumn];
        const destinationBaseIndex=this.getNoteFlags(destinationValue).slice(0,3).indexOf(true);
        const sourceBaseIndex=this.getNoteFlags(note.value).slice(0,3).indexOf(true);

        if (sourceBaseIndex>=0 && destinationBaseIndex>=0 &&
          sourceBaseIndex!==destinationBaseIndex) {
          rowConflict=true;
          break;
        }

        const mergedValue=this.mergeNoteValues(
          destinationValue,
          note.value,
          effectiveWaveformFilter
        );
        if (mergedValue===destinationValue && destinationBaseIndex>=0 &&
          sourceBaseIndex!==destinationBaseIndex) {
          rowConflict=true;
          break;
        }
        nextPages[destinationPageIndex][row*GRID_COLUMNS+destinationPageColumn]=mergedValue;
      }

      if (rowConflict) {
        for (let column=left;column<=right;column+=1) {
          const pageIndex=Math.floor(column/GRID_COLUMNS);
          const pageColumn=column%GRID_COLUMNS;
          setNextCell(pageIndex,row,pageColumn,getCell(pageIndex,row,pageColumn));
        }
        conflictRows+=1;
      }
    }

    for (let pageIndex=0;pageIndex<targetPages.length;pageIndex+=1) {
      if (nextPages[pageIndex].some((value,index)=>value!==targetPages[pageIndex][index])) {
        changed=true;
        break;
      }
    }

    if (changed) {
      this.beginHistoryTransaction();
      for (let pageIndex=0;pageIndex<targetPages.length;pageIndex+=1) {
        const page=targetPages[pageIndex];
        const nextPage=nextPages[pageIndex];
        for (let index=0;index<page.length;index+=1) page[index]=nextPage[index];
      }
      this.commitHistoryTransaction();
    }

    const scopeLabel=wholeSong?"the entire song":"the selection";
    const statusMessage=conflictRows
      ? `Reversed ${scopeLabel}; left ${conflictRows} row(s) unchanged to avoid combining incompatible instruments.`
      : `Reversed ${scopeLabel}.`;
    this.setSpriteMessage("sample",statusMessage,3500);
    this.render();
    return changed;
  }

  invertSelection({wholeSong=false,waveformFilter=null}={}) {
    const selectionBounds=wholeSong?null:this.getSelectionBounds();
    if ((!wholeSong && !selectionBounds) || this.state.helpOpen ||
      this.state.playingMode || this.state.erasing) return false;

    const tonicAnswer=window.prompt(
      "Invert chromatically around which tonic? (For example: C, D#, F, Ab)",
      "C"
    );
    if (tonicAnswer===null) return false;
    const tonicName=tonicAnswer.trim()||"C";
    const tonicPitchClass=this.parseHarmonizeKey(tonicName);
    if (tonicPitchClass===null) {
      this.audio.playEffect("error.wav",0.5);
      this.setSpriteMessage("sample","Invalid tonic. Use a note such as C, D#, F, or Ab.",4000);
      this.render();
      return false;
    }

    const modeAnswer=window.prompt(
      "Inversion mode: enter full or octave. Full allows notes to move between octaves; octave keeps each note in its tonic-relative octave.",
      "full"
    );
    if (modeAnswer===null || modeAnswer.trim()==="") return false;
    const inversionMode=modeAnswer.trim().toLowerCase();
    if (inversionMode!=="full" && inversionMode!=="octave") {
      this.audio.playEffect("error.wav",0.5);
      this.setSpriteMessage("sample","Enter full or octave for the inversion mode.",4000);
      this.render();
      return false;
    }

    const effectiveWaveformFilter=wholeSong?waveformFilter:(waveformFilter??this.state.selection.waveformFilter??null);
    if (!wholeSong && waveformFilter!==null) this.state.selection.waveformFilter=waveformFilter;
    const targetPages=wholeSong?this.state.pages:[this.getCurrentPage()];
    const nextPages=[];
    let changed=false;
    let collisionColumns=0;

    for (const page of targetPages) {
      const nextPage=[...page];
      const bounds=wholeSong
        ? {top:0,left:0,bottom:GRID_ROWS-1,right:GRID_COLUMNS-1}
        : selectionBounds;

      for (let column=Math.max(0,bounds.left);column<=Math.min(GRID_COLUMNS-1,bounds.right);column+=1) {
        const movingNotes=[];

        for (let row=Math.max(0,bounds.top);row<=Math.min(GRID_ROWS-1,bounds.bottom);row+=1) {
          const index=row*GRID_COLUMNS+column;
          const value=page[index];
          if (!value || !NOTE_INFO[value]?.includes("1")) continue;

          let movingValue=0;
          let componentOnly=false;
          let componentWaveform=null;

          if (effectiveWaveformFilter!==null) {
            if (!this.isWaveformNote(value,effectiveWaveformFilter)) continue;
            componentOnly=true;
            componentWaveform=effectiveWaveformFilter;
            movingValue=this.extractWaveformNote(value,componentWaveform);
            nextPage[index]=this.removeWaveformFromNote(value,componentWaveform);
          } else {
            // Noise is percussion: leave it in place unless explicitly selected.
            movingValue=this.removeWaveformFromNote(value,5);
            if (!movingValue) continue;
            nextPage[index]=this.extractWaveformNote(value,5);
          }

          const sourcePitch=HARMONIZE_PITCH_MAX-row;
          const targetPitches=this.getInvertedPitchCandidates(
            sourcePitch,
            tonicPitchClass,
            componentWaveform,
            inversionMode
          );
          movingNotes.push({
            row,
            index,
            value:movingValue,
            componentOnly,
            componentWaveform,
            targetPitches
          });
        }

        let columnConflict=false;
        for (const note of movingNotes) {
          const sourceBaseIndex=this.getNoteFlags(note.value).slice(0,3).indexOf(true);
          let placed=false;

          for (const targetPitch of note.targetPitches) {
            const targetRow=HARMONIZE_PITCH_MAX-targetPitch;
            const targetIndex=targetRow*GRID_COLUMNS+column;
            const targetBaseIndex=this.getNoteFlags(nextPage[targetIndex]??0)
              .slice(0,3).indexOf(true);

            if (sourceBaseIndex>=0 && targetBaseIndex>=0 && sourceBaseIndex!==targetBaseIndex) {
              continue;
            }

            nextPage[targetIndex]=this.mergeNoteValues(
              nextPage[targetIndex]??0,
              note.value,
              note.componentOnly?note.componentWaveform:null
            );
            placed=true;
            break;
          }

          if (!placed) {
            columnConflict=true;
            break;
          }
        }

        if (columnConflict) {
          // Keep the original column intact rather than losing notes in a waveform collision.
          for (let row=0;row<GRID_ROWS;row+=1) {
            const index=row*GRID_COLUMNS+column;
            nextPage[index]=page[index];
          }
          collisionColumns+=1;
        }
      }

      if (nextPage.some((value,index)=>value!==page[index])) changed=true;
      nextPages.push(nextPage);
    }

    if (changed) {
      this.beginHistoryTransaction();
      for (let pageIndex=0;pageIndex<targetPages.length;pageIndex+=1) {
        const page=targetPages[pageIndex];
        const nextPage=nextPages[pageIndex];
        for (let index=0;index<page.length;index+=1) page[index]=nextPage[index];
      }
      this.commitHistoryTransaction();
    }

    const scopeLabel=wholeSong?"the entire song":"the selection";
    const modeLabel=inversionMode==="octave"?"within each octave":"across octaves";
    const statusMessage=collisionColumns
      ? `Inverted ${scopeLabel} around ${tonicName} ${modeLabel}; left ${collisionColumns} column(s) unchanged to avoid combining incompatible instruments or leaving the playable range.`
      : `Inverted ${scopeLabel} chromatically around ${tonicName} ${modeLabel}.`;
    this.setSpriteMessage("sample",statusMessage,4000);
    this.render();
    return changed;
  }

  transposeSelection({wholeSong=false,waveformFilter=null}={}) {
    const selectionBounds=wholeSong?null:this.getSelectionBounds();
    if ((!wholeSong && !selectionBounds) || this.state.helpOpen ||
      this.state.playingMode || this.state.erasing) return false;

    const amountAnswer=window.prompt(
      "Transpose by how many semitones? (For example: -2 moves down 2, 3 moves up 3)"
    );
    if (amountAnswer===null || amountAnswer.trim()==="") return false;
    const semitoneOffset=Number(amountAnswer.trim());
    if (!Number.isSafeInteger(semitoneOffset)) {
      this.audio.playEffect("error.wav",0.5);
      this.setSpriteMessage("sample","Enter a whole-number semitone offset.",4000);
      this.render();
      return false;
    }
    if (semitoneOffset===0) {
      this.setSpriteMessage("sample","A transposition of 0 semitones makes no change.",3000);
      this.render();
      return false;
    }

    const overflowAnswer=window.prompt(
      "Overflow protection: enter octave, full, or none. Full wraps by octaves across the playable range; octave folds into one tonic-relative octave; none removes notes that leave the playable range. Cancel or leave blank for none.",
      "full"
    );
    const overflowMode=overflowAnswer===null || overflowAnswer.trim()===""
      ? "none"
      : overflowAnswer.trim().toLowerCase();
    if (!["octave","full","none"].includes(overflowMode)) {
      this.audio.playEffect("error.wav",0.5);
      this.setSpriteMessage("sample","Choose octave, full, or none for overflow protection.",4000);
      this.render();
      return false;
    }

    const effectiveWaveformFilter=wholeSong?waveformFilter:(waveformFilter??this.state.selection.waveformFilter??null);
    if (!wholeSong && waveformFilter!==null) this.state.selection.waveformFilter=waveformFilter;
    const targetPages=wholeSong?this.state.pages:[this.getCurrentPage()];
    const nextPages=[];
    let changed=false;
    let collisionColumns=0;

    for (const page of targetPages) {
      const nextPage=[...page];
      const bounds=wholeSong
        ? {top:0,left:0,bottom:GRID_ROWS-1,right:GRID_COLUMNS-1}
        : selectionBounds;

      for (let column=Math.max(0,bounds.left);column<=Math.min(GRID_COLUMNS-1,bounds.right);column+=1) {
        const movingNotes=[];

        for (let row=Math.max(0,bounds.top);row<=Math.min(GRID_ROWS-1,bounds.bottom);row+=1) {
          const index=row*GRID_COLUMNS+column;
          const value=page[index];
          if (!value) continue;

          let movingValue=0;
          let componentOnly=false;
          let componentWaveform=null;

          if (effectiveWaveformFilter!==null) {
            if (!this.isWaveformNote(value,effectiveWaveformFilter)) continue;
            componentOnly=true;
            componentWaveform=effectiveWaveformFilter;
            movingValue=this.extractWaveformNote(value,componentWaveform);
            nextPage[index]=this.removeWaveformFromNote(value,componentWaveform);
          } else {
            // Noise is percussion and remains at its original pitch unless explicitly selected.
            movingValue=this.removeWaveformFromNote(value,5);
            if (!movingValue) continue;
            nextPage[index]=this.extractWaveformNote(value,5);
          }

          const sourcePitch=HARMONIZE_PITCH_MAX-row;
          const targetPitches=this.getTransposedPitchCandidates(
            sourcePitch+semitoneOffset,
            overflowMode,
            sourcePitch,
            componentWaveform
          );

          movingNotes.push({
            row,
            index,
            value:movingValue,
            componentOnly,
            componentWaveform,
            targetPitches,
            remainsInPlace:targetPitches.includes(sourcePitch)
          });
        }

        // In octave mode, keep a note already in the tonic-relative octave in place first.
        movingNotes.sort((first,second)=>
          Number(second.remainsInPlace)-Number(first.remainsInPlace)
        );

        let columnConflict=false;
        for (const note of movingNotes) {
          // With no protection, an out-of-range note is deliberately removed.
          if (!note.targetPitches.length) continue;

          const sourceBaseIndex=this.getNoteFlags(note.value).slice(0,3).indexOf(true);
          let placed=false;

          for (const targetPitch of note.targetPitches) {
            const targetRow=HARMONIZE_PITCH_MAX-targetPitch;
            const targetIndex=targetRow*GRID_COLUMNS+column;
            const targetBaseIndex=this.getNoteFlags(nextPage[targetIndex]??0)
              .slice(0,3).indexOf(true);

            if (sourceBaseIndex>=0 && targetBaseIndex>=0 && sourceBaseIndex!==targetBaseIndex) {
              continue;
            }

            nextPage[targetIndex]=this.mergeNoteValues(
              nextPage[targetIndex]??0,
              note.value,
              note.componentOnly?note.componentWaveform:null
            );
            placed=true;
            break;
          }

          if (!placed) {
            // Avoid losing notes when incompatible base waveforms would collide.
            // The complete column is restored below rather than partially overwriting it.
            columnConflict=true;
            break;
          }
        }

        if (columnConflict) {
          for (let row=0;row<GRID_ROWS;row+=1) {
            const index=row*GRID_COLUMNS+column;
            nextPage[index]=page[index];
          }
          collisionColumns+=1;
        }
      }

      if (nextPage.some((value,index)=>value!==page[index])) changed=true;
      nextPages.push(nextPage);
    }

    if (changed) {
      this.beginHistoryTransaction();
      for (let pageIndex=0;pageIndex<targetPages.length;pageIndex+=1) {
        const page=targetPages[pageIndex];
        const nextPage=nextPages[pageIndex];
        for (let index=0;index<page.length;index+=1) page[index]=nextPage[index];
      }
      this.commitHistoryTransaction();
    }

    const scopeLabel=wholeSong?"the entire song":"the selection";
    const statusMessage=collisionColumns
      ? `Transposed ${scopeLabel} by ${semitoneOffset} semitones; left ${collisionColumns} column(s) unchanged to avoid combining incompatible instruments.`
      : `Transposed ${scopeLabel} by ${semitoneOffset} semitones.`;
    this.setSpriteMessage("sample",statusMessage,4000);
    this.render();
    return changed;
  }

  harmonizeSelection({wholeSong=false,waveformFilter=null}={}) {
    const selectionBounds=wholeSong?null:this.getSelectionBounds();
    if ((!wholeSong && !selectionBounds) || this.state.helpOpen ||
      this.state.playingMode || this.state.erasing) return false;

    const keyAnswer=window.prompt(
      "Harmonize to which key? (For example: C, D#, F, Ab)"
    );
    if (keyAnswer===null || keyAnswer.trim()==="") return false;
    const keyPitchClass=this.parseHarmonizeKey(keyAnswer);
    if (keyPitchClass===null) {
      this.audio.playEffect("error.wav",0.5);
      this.setSpriteMessage("sample","Invalid key. Use a note such as C, D#, F, or Ab.",4000);
      this.render();
      return false;
    }

    const scaleAnswer=window.prompt(
      "Which scale? (major, minor, dorian, phrygian, lydian, mixolydian, locrian, pentatonic, minor pentatonic, blues, harmonic minor, melodic minor, whole tone, chromatic)"
    );
    if (scaleAnswer===null || scaleAnswer.trim()==="") return false;
    const scaleIntervals=this.getHarmonizeScaleIntervals(scaleAnswer);
    if (!scaleIntervals) {
      this.audio.playEffect("error.wav",0.5);
      this.setSpriteMessage("sample","Unknown scale. Try major, minor, lydian, or pentatonic.",4000);
      this.render();
      return false;
    }

    const effectiveWaveformFilter=wholeSong?waveformFilter:(waveformFilter??this.state.selection.waveformFilter??null);
    if (!wholeSong && waveformFilter!==null) this.state.selection.waveformFilter=waveformFilter;
    const targetPages=wholeSong?this.state.pages:[this.getCurrentPage()];
    const nextPages=[];
    let changed=false;

    for (const page of targetPages) {
      const nextPage=[...page];
      const movingNotes=[];
      const bounds=wholeSong
        ? {top:0,left:0,bottom:GRID_ROWS-1,right:GRID_COLUMNS-1}
        : selectionBounds;

      for (let row=Math.max(0,bounds.top);row<=Math.min(GRID_ROWS-1,bounds.bottom);row+=1) {
        for (let column=Math.max(0,bounds.left);column<=Math.min(GRID_COLUMNS-1,bounds.right);column+=1) {
          const index=row*GRID_COLUMNS+column;
          const value=page[index];
          if (!value) continue;

          let movingValue=0;
          let componentOnly=false;
          let componentWaveform=null;

          if (effectiveWaveformFilter!==null) {
            if (!this.isWaveformNote(value,effectiveWaveformFilter)) continue;
            componentOnly=true;
            componentWaveform=effectiveWaveformFilter;
            movingValue=this.extractWaveformNote(value,componentWaveform);
            nextPage[index]=this.removeWaveformFromNote(value,componentWaveform);
          } else {
            // Noise is percussion: keep it at its original pitch unless noise is explicitly targeted.
            movingValue=this.removeWaveformFromNote(value,5);
            if (!movingValue) continue;
            nextPage[index]=this.extractWaveformNote(value,5);
          }

          movingNotes.push({row,column,index,value:movingValue,componentOnly,componentWaveform});
        }
      }

      for (const note of movingNotes) {
        const sourcePitch=HARMONIZE_PITCH_MAX-note.row;
        const candidatePitches=this.getNearestScalePitches(
          sourcePitch,
          keyPitchClass,
          scaleIntervals
        ).filter(candidatePitch=>note.componentWaveform!==5 ||
          candidatePitch<=HARMONIZE_PITCH_MAX-8);
        const sourceBaseIndex=this.getNoteFlags(note.value).slice(0,3).indexOf(true);
        let targetPitch=null;

        for (const candidatePitch of candidatePitches) {
          const targetRow=HARMONIZE_PITCH_MAX-candidatePitch;
          const targetIndex=targetRow*GRID_COLUMNS+note.column;
          const targetBaseIndex=this.getNoteFlags(nextPage[targetIndex]??0)
            .slice(0,3).indexOf(true);
          if (sourceBaseIndex>=0 && targetBaseIndex>=0 && sourceBaseIndex!==targetBaseIndex) {
            continue;
          }
          targetPitch=candidatePitch;
          break;
        }

        if (targetPitch===null) {
          nextPage[note.index]=this.mergeNoteValues(
            nextPage[note.index],
            note.value,
            note.componentOnly?note.componentWaveform:null
          );
          continue;
        }

        const targetRow=HARMONIZE_PITCH_MAX-targetPitch;
        const targetIndex=targetRow*GRID_COLUMNS+note.column;
        nextPage[targetIndex]=this.mergeNoteValues(
          nextPage[targetIndex]??0,
          note.value,
          note.componentOnly?note.componentWaveform:null
        );
      }

      if (nextPage.some((value,index)=>value!==page[index])) changed=true;
      nextPages.push(nextPage);
    }

    if (changed) {
      this.beginHistoryTransaction();
      for (let pageIndex=0;pageIndex<targetPages.length;pageIndex+=1) {
        const page=targetPages[pageIndex];
        const nextPage=nextPages[pageIndex];
        for (let index=0;index<page.length;index+=1) page[index]=nextPage[index];
      }
      this.commitHistoryTransaction();
    }

    const scopeLabel=wholeSong
      ? effectiveWaveformFilter!==null?"the selected instrument throughout the song":"the entire song"
      : "the selection";
    this.setSpriteMessage(
      "sample",
      `Harmonized ${scopeLabel} to ${keyAnswer.trim()} ${scaleAnswer.trim()}.`,
      3500
    );
    this.render();
    return changed;
  }
  clearSelection() {
    this.state.selection=null;
    this.state.selectionDragging=false;
  }

  startSelection(cell,waveformFilter=null) {
    if (this.state.playingMode || !cell) return;
    this.commitHistoryTransaction();
    this.state.selection={
      startRow:cell.row,
      startColumn:cell.column,
      endRow:cell.row,
      endColumn:cell.column,
      waveformFilter
    };
    this.state.selectionDragging=true;
    this.lastPreviewRow=null;
  }

  updateSelection(cell) {
    if (!this.state.selectionDragging || !this.state.selection || !cell) return;
    this.state.selection.endRow=cell.row;
    this.state.selection.endColumn=cell.column;
  }

  selectAll(waveformFilter=null) {
    if (this.state.helpOpen || this.state.playingMode) return;
    this.state.selection={
      startRow:0,
      startColumn:0,
      endRow:GRID_ROWS-1,
      endColumn:GRID_COLUMNS-1,
      waveformFilter,
      wholeGrid:true
    };
    this.state.selectionDragging=false;
    this.render();
  }

  copySelection() {
    const bounds=this.getSelectionBounds();
    if (!bounds) return false;
    const rows=bounds.bottom-bounds.top+1;
    const columns=bounds.right-bounds.left+1;
    const waveformFilter=this.state.selection.waveformFilter??null;
    const activeWaveform=waveformFilter??this.state.waveform;
    const page=this.getCurrentPage();
    const componentOnly=[];
    const values=Array.from({length:rows},(_,rowOffset)=>{
      const rowModes=[];
      const rowValues=Array.from({length:columns},(_,columnOffset)=>{
        const row=bounds.top+rowOffset;
        const column=bounds.left+columnOffset;
        if (row<0 || row>=GRID_ROWS || column<0 || column>=GRID_COLUMNS) {
          rowModes.push(false);
          return 0;
        }
        const value=page[row*GRID_COLUMNS+column]??0;
        const isolateComponent=waveformFilter!==null
          ? value!==0 && this.isWaveformNote(value,activeWaveform)
          : this.isWaveformNote(value,activeWaveform);
        rowModes.push(isolateComponent);
        if (waveformFilter!==null) return isolateComponent
          ? this.extractWaveformNote(value,activeWaveform)
          : 0;
        return isolateComponent
          ? this.extractWaveformNote(value,activeWaveform)
          : value;
      });
      componentOnly.push(rowModes);
      return rowValues;
    });
    this.selectionClipboard={
      rows,
      columns,
      values,
      componentOnly,
      waveformFilter,
      waveform:activeWaveform
    };
    this.clipboardPreviewSuppressed=false;
    return true;
  }

  cutSelection() {
    if (!this.copySelection()) return false;
    this.deleteSelection();
    return true;
  }

  deleteSelection() {
    const bounds=this.getSelectionBounds();
    if (!bounds || this.state.playingMode) return false;
    const waveformFilter=this.state.selection.waveformFilter??null;
    const activeWaveform=waveformFilter??this.state.waveform;
    const page=this.getCurrentPage();
    const nextPage=[...page];
    for (let row=Math.max(0,bounds.top);row<=Math.min(GRID_ROWS-1,bounds.bottom);row+=1) {
      for (let column=Math.max(0,bounds.left);column<=Math.min(GRID_COLUMNS-1,bounds.right);column+=1) {
        const index=row*GRID_COLUMNS+column;
        const value=page[index];
        if (!value) continue;
        if (waveformFilter!==null) {
          nextPage[index]=this.removeWaveformFromNote(value,waveformFilter);
        } else if (this.isWaveformNote(value,activeWaveform)) {
          nextPage[index]=this.removeWaveformFromNote(value,activeWaveform);
        } else {
          nextPage[index]=0;
        }
      }
    }
    if (nextPage.some((value,index)=>value!==page[index])) {
      this.beginHistoryTransaction();
      for (let index=0;index<page.length;index+=1) page[index]=nextPage[index];
      this.commitHistoryTransaction();
    }
    this.render();
    return true;
  }

  getClipboardPastePreview(cell=this.getGridCell()) {
    const clipboard=this.selectionClipboard;
    if (!clipboard || !cell || this.state.playingMode || this.state.erasing) return null;
    const targetFilter=this.state.selection?.waveformFilter??null;
    const clipboardFilter=clipboard.waveformFilter??null;
    const waveformFilter=targetFilter??clipboardFilter;
    if (targetFilter!==null && clipboardFilter!==null && targetFilter!==clipboardFilter) return null;

    const page=this.getCurrentPage();
    const targets=[];
    for (let rowOffset=0;rowOffset<clipboard.rows;rowOffset+=1) {
      for (let columnOffset=0;columnOffset<clipboard.columns;columnOffset+=1) {
        const row=cell.row+rowOffset;
        const column=cell.column+columnOffset;
        if (row<0 || row>=GRID_ROWS || column<0 || column>=GRID_COLUMNS) continue;
        const sourceValue=clipboard.values[rowOffset][columnOffset];
        if (!sourceValue) continue;
        const componentOnly=waveformFilter!==null ||
          Boolean(clipboard.componentOnly?.[rowOffset]?.[columnOffset]);
        const componentWaveform=waveformFilter??clipboard.waveform??this.state.waveform;
        const pasteValue=componentOnly
          ? this.extractWaveformNote(sourceValue,componentWaveform)
          : sourceValue;
        if (!pasteValue) continue;
        const index=row*GRID_COLUMNS+column;
        const currentValue=page[index]??0;
        const nextValue=this.mergeNoteValues(
          currentValue,
          pasteValue,
          componentOnly?componentWaveform:null
        );
        if (nextValue!==currentValue) targets.push({row,column,index,value:nextValue});
      }
    }
    return {
      cell,
      rows:clipboard.rows,
      columns:clipboard.columns,
      waveformFilter,
      targets
    };
  }

  pasteSelection() {
    const preview=this.getClipboardPastePreview();
    if (!preview) return false;
    this.clipboardPreviewSuppressed=true;
    const page=this.getCurrentPage();
    const nextPage=[...page];
    for (const target of preview.targets) nextPage[target.index]=target.value;
    if (nextPage.some((value,index)=>value!==page[index])) {
      this.beginHistoryTransaction();
      for (let index=0;index<page.length;index+=1) page[index]=nextPage[index];
      this.commitHistoryTransaction();
    }
    const cell=preview.cell;
    this.state.selection={
      startRow:cell.row,
      startColumn:cell.column,
      endRow:cell.row+preview.rows-1,
      endColumn:cell.column+preview.columns-1,
      waveformFilter:preview.waveformFilter
    };
    this.state.selectionDragging=false;
    this.render();
    return true;
  }

  moveSelection(rowOffset,columnOffset,wrapAround=false) {
    const bounds=this.getSelectionBounds();
    if (!bounds || this.state.playingMode || this.state.erasing) return false;

    const isWholeGridSelection=this.state.selection.wholeGrid===true ||
      (bounds.top===0 && bounds.left===0 &&
        bounds.bottom===GRID_ROWS-1 && bounds.right===GRID_COLUMNS-1);
    const nextTop=bounds.top+rowOffset;
    const nextLeft=bounds.left+columnOffset;
    const nextBottom=bounds.bottom+rowOffset;
    const nextRight=bounds.right+columnOffset;

    if (!isWholeGridSelection &&
      (nextTop<0 || nextLeft<0 || nextBottom>=GRID_ROWS || nextRight>=GRID_COLUMNS)) {
      this.setSpriteMessage("sample","The selection cannot be moved beyond the grid.",2500);
      this.render();
      return false;
    }

    const page=this.getCurrentPage();
    const waveformFilter=this.state.selection.waveformFilter??null;
    const nextPage=[...page];
    const movingNotes=[];

    for (let row=bounds.top;row<=bounds.bottom;row+=1) {
      for (let column=bounds.left;column<=bounds.right;column+=1) {
        const index=row*GRID_COLUMNS+column;
        const value=page[index];
        if (!value) continue;

        if (waveformFilter!==null) {
          if (!this.isWaveformNote(value,waveformFilter)) continue;
          movingNotes.push({
            row,
            column,
            value:this.extractWaveformNote(value,waveformFilter),
            componentWaveform:waveformFilter,
            componentOnly:true,
            index
          });
          nextPage[index]=this.removeWaveformFromNote(value,waveformFilter);
        } else {
          // An unfiltered selection moves the entire note block, including combined waveforms.
          movingNotes.push({row,column,value,componentWaveform:null,componentOnly:false,index});
          nextPage[index]=0;
        }
      }
    }

    for (const note of movingNotes) {
      let targetRow=note.row+rowOffset;
      let targetColumn=note.column+columnOffset;

      if (wrapAround) {
        targetRow=(targetRow+GRID_ROWS)%GRID_ROWS;
        targetColumn=(targetColumn+GRID_COLUMNS)%GRID_COLUMNS;
      } else if (targetRow<0 || targetRow>=GRID_ROWS ||
        targetColumn<0 || targetColumn>=GRID_COLUMNS) {
        // A whole-grid shift drops notes that leave the playable area.
        continue;
      }

      const targetIndex=targetRow*GRID_COLUMNS+targetColumn;
      const targetValue=nextPage[targetIndex];
      const targetBaseIndex=this.getNoteFlags(targetValue).slice(0,3).indexOf(true);
      const sourceBaseIndex=this.getNoteFlags(note.value).slice(0,3).indexOf(true);
      const hasBaseWaveformConflict=targetBaseIndex>=0 && sourceBaseIndex>=0 &&
        targetBaseIndex!==sourceBaseIndex;

      if (hasBaseWaveformConflict) {
        this.setSpriteMessage(
          "sample",
          "The selection cannot move there because a destination cell contains an incompatible instrument.",
          3500
        );
        this.render();
        return false;
      }

      nextPage[targetIndex]=this.mergeNoteValues(
        targetValue,
        note.value,
        note.componentOnly?note.componentWaveform:null
      );
    }

    if (nextPage.some((value,index)=>value!==page[index])) {
      this.beginHistoryTransaction();
      for (let index=0;index<page.length;index+=1) page[index]=nextPage[index];
      this.commitHistoryTransaction();
    }

    if (isWholeGridSelection && !wrapAround) {
      // Clip the select-all region where notes were dropped off the grid.
      const nextSelection={
        startRow:Math.max(0,bounds.top+rowOffset),
        startColumn:Math.max(0,bounds.left+columnOffset),
        endRow:Math.min(GRID_ROWS-1,bounds.bottom+rowOffset),
        endColumn:Math.min(GRID_COLUMNS-1,bounds.right+columnOffset),
        waveformFilter,
        wholeGrid:true
      };

      if (nextSelection.startRow>nextSelection.endRow ||
        nextSelection.startColumn>nextSelection.endColumn) {
        this.clearSelection();
      } else {
        this.state.selection=nextSelection;
      }
    } else if (!isWholeGridSelection) {
      this.state.selection={
        startRow:this.state.selection.startRow+rowOffset,
        startColumn:this.state.selection.startColumn+columnOffset,
        endRow:this.state.selection.endRow+rowOffset,
        endColumn:this.state.selection.endColumn+columnOffset,
        waveformFilter
      };
    }
    this.render();
    return true;
  }

  drawClipboardPreview() {
    const previewKeyDown=this.state.keysDown.has("control") ||
      this.state.keysDown.has("meta") ||
      this.state.keysDown.has("v");
    if (!this.selectionClipboard || !previewKeyDown || this.clipboardPreviewSuppressed ||
      this.state.helpOpen || this.state.selectionDragging || this.state.playingMode || this.state.erasing) return;

    const noteSprite=this.getSprite("note");
    const preview=this.getClipboardPastePreview();
    if (!noteSprite || !preview || !preview.targets.length) return;

    const context=this.context;
    const tileSize=GRID_CELL_SIZE*STAGE_SCALE;
    context.save();
    context.fillStyle="rgba(90,165,255,0.12)";
    for (const target of preview.targets) {
      const x=(GRID_LEFT+target.column*GRID_CELL_SIZE+240)*STAGE_SCALE-tileSize/2;
      const y=(180-(GRID_TOP-target.row*GRID_CELL_SIZE))*STAGE_SCALE-tileSize/2;
      context.fillRect(x,y,tileSize,tileSize);
      this.drawSpriteState(
        noteSprite,
        target.value-1,
        GRID_LEFT+target.column*GRID_CELL_SIZE,
        GRID_TOP-target.row*GRID_CELL_SIZE,
        100,
        90,
        58
      );
    }

    const top=Math.max(0,preview.cell.row);
    const left=Math.max(0,preview.cell.column);
    const bottom=Math.min(GRID_ROWS-1,preview.cell.row+preview.rows-1);
    const right=Math.min(GRID_COLUMNS-1,preview.cell.column+preview.columns-1);
    if (top<=bottom && left<=right) {
      const x=(GRID_LEFT+left*GRID_CELL_SIZE+240)*STAGE_SCALE-tileSize/2;
      const y=(180-(GRID_TOP-top*GRID_CELL_SIZE))*STAGE_SCALE-tileSize/2;
      const width=(right-left+1)*tileSize;
      const height=(bottom-top+1)*tileSize;
      context.strokeStyle="rgba(145,205,255,0.72)";
      context.lineWidth=1;
      context.setLineDash([4,3]);
      context.strokeRect(x+1,y+1,Math.max(0,width-2),Math.max(0,height-2));
      context.setLineDash([]);
    }
    context.restore();
  }

  drawSelectionOverlay() {
    const bounds=this.getSelectionBounds();
    if (!bounds) return;
    const top=Math.max(0,bounds.top);
    const left=Math.max(0,bounds.left);
    const bottom=Math.min(GRID_ROWS-1,bounds.bottom);
    const right=Math.min(GRID_COLUMNS-1,bounds.right);
    if (top>bottom || left>right) return;
    const tileSize=GRID_CELL_SIZE*STAGE_SCALE;
    const x=(GRID_LEFT+left*GRID_CELL_SIZE+240)*STAGE_SCALE-tileSize/2;
    const y=(180-(GRID_TOP-top*GRID_CELL_SIZE))*STAGE_SCALE-tileSize/2;
    const width=(right-left+1)*tileSize;
    const height=(bottom-top+1)*tileSize;
    const context=this.context;
    context.save();
    context.fillStyle="rgba(35,125,255,0.28)";
    context.strokeStyle="rgba(120,190,255,0.95)";
    context.lineWidth=2;
    context.fillRect(x,y,width,height);
    context.strokeRect(x+1,y+1,Math.max(0,width-2),Math.max(0,height-2));
    context.restore();
  }

  getImagePixels(image) {
    if (this.imagePixelCache.has(image)) return this.imagePixelCache.get(image);
    const surface = document.createElement("canvas");
    surface.width = image.width;
    surface.height = image.height;
    const surfaceContext = surface.getContext("2d",{willReadFrequently:true});
    surfaceContext.drawImage(image,0,0);
    const pixels = surfaceContext.getImageData(0,0,image.width,image.height);
    this.imagePixelCache.set(image,pixels);
    return pixels;
  }

  getTransform(sprite) {
    return {
      centerX:(sprite.x+240)*STAGE_SCALE,
      centerY:(180-sprite.y)*STAGE_SCALE,
      scale:sprite.size/100,
      angle:(90-sprite.direction)*Math.PI/180
    };
  }

  getLocalPixel(sprite,stageX,stageY) {
    const costume = sprite.costumes[sprite.costumeIndex];
    const image = costume ? this.imageAssets.get(costume.file) : null;
    if (!image || !sprite.visible || sprite.suppressed) return null;
    const transform = this.getTransform(sprite);
    const deltaX = stageX-transform.centerX;
    const deltaY = stageY-transform.centerY;
    const cosine = Math.cos(transform.angle);
    const sine = Math.sin(transform.angle);
    const localX = (cosine*deltaX+sine*deltaY)/Math.max(0.0001,transform.scale)+costume.centerX;
    const localY = (-sine*deltaX+cosine*deltaY)/Math.max(0.0001,transform.scale)+costume.centerY;
    const pixelX = Math.floor(localX);
    const pixelY = Math.floor(localY);
    if (pixelX < 0 || pixelX >= image.width || pixelY < 0 || pixelY >= image.height) return null;
    return {image,pixelX,pixelY};
  }

  isSpriteOpaqueAt(sprite,stageX,stageY) {
    const point = this.getLocalPixel(sprite,stageX,stageY);
    if (!point) return false;
    return true;
    // const pixels = this.getImagePixels(point.image);
    // const offset = (point.pixelY*pixels.width+point.pixelX)*4;
    // return pixels.data[offset+3] > 16;
  }

  hitTest(point) {
    const ordered = [...this.sprites.values()]
      .filter(sprite => sprite.visible && !sprite.suppressed && sprite.name !== "note")
      .filter(sprite => !HIT_TEST_IGNORED_SPRITES.has(sprite.name))
      .filter(sprite => sprite.name!=="eraser" || (!this.state.erasing && !this.state.helpOpen))
      .sort((first,second) => second.layer-first.layer);
    for (const sprite of ordered) {
      if (this.isSpriteOpaqueAt(sprite,point.x,point.y)) return sprite;
    }
    return null;
  }

  setSpriteCostume(name,index) {
    const sprite = this.getSprite(name);
    if (!sprite || !sprite.costumes.length) return;
    sprite.costumeIndex = Math.max(0,Math.min(sprite.costumes.length-1,index));
  }

  setSpriteMessage(name,message,durationMs = 0) {
    const sprite = this.getSprite(name);
    if (!sprite) return;
    sprite.sayText = String(message??"");
    sprite.sayUntil = durationMs > 0 ? performance.now()+durationMs : 0;
  }

  updateVisuals() {
    const state = this.state;
    const hover = state.hoveredName;
    const simpleButtons = ["help","sample","first","last","prev","next","addpage","rmpage","tmp"];
    for (const name of simpleButtons) {
      this.setSpriteCostume(name,hover===name?0:1);
    }

    const waveformButtons = [
      ["12.5%",1],
      ["25%",2],
      ["50%",3],
      ["triangle",4],
      ["noise",5]
    ];
    for (const [name,waveform] of waveformButtons) {
      const selected = state.waveform===waveform;
      this.setSpriteCostume(name,selected?2:hover===name?1:0);
    }

    const loopSprite = this.getSprite("lp");
    if (loopSprite) {
      loopSprite.costumeIndex = state.loop
        ? (hover==="lp"?2:1)
        : (hover==="lp"?0:3);
    }

    for (const [name,mode] of [["play","page"],["fullplay","song"]]) {
      const active=state.playingMode===mode;
      this.setSpriteCostume(name,active
        ? (hover===name?2:1)
        : (hover===name?0:3));
    }

    const eraser = this.getSprite("eraser");
    if (eraser) {
      eraser.visible = !state.helpOpen;
      if (state.helpOpen) {
        eraser.x = -207;
        eraser.y = -116;
        eraser.layer = 36;
        eraser.costumeIndex = 0;
      } else if (state.erasing && (state.mouseErasing || state.keyboardErasing)) {
        const cell = this.getGridCell();
        if (state.pointerDown && cell) {
          // Scratch snaps to the cell, stamps one unit upward, then returns.
          eraser.x = cell.x;
          eraser.y=cell.y-1;
        } else {
          eraser.x = this.mouseX;
          eraser.y = this.mouseY;
        }
        eraser.costumeIndex = 1;
        eraser.layer = 40;
      } else {
        eraser.x = -207;
        eraser.y = -116;
        eraser.layer = 36;
        eraser.costumeIndex = hover==="eraser"?1:0;
      }
    }

    const help2 = this.getSprite("help2");
    if (help2) {
      if (hover==="fullplay") help2.costumeIndex=0;
      else if (hover==="play") help2.costumeIndex=1;
      else if (hover==="lp") help2.costumeIndex=2;
      else if (state.playingMode) help2.costumeIndex=3;
      else help2.costumeIndex=4;
    }

    const help3 = this.getSprite("help3");
    const next2 = this.getSprite("next2");
    const redX = this.getSprite("red x");
    const scaleButtons = this.getSprite("Sprite2");
    if (help3) {
      help3.visible = state.helpOpen;
      help3.costumeIndex = state.helpPage;
    }
    if (scaleButtons) {
      // Scratch only exposes this transparent hit-area over the scale demo page.
      scaleButtons.visible = state.helpOpen && state.helpPage === 2;
      scaleButtons.layer = 34;
    }
    if (next2) next2.visible = state.helpOpen;
    if (redX) redX.visible = state.helpOpen;

    const playhead = this.getSprite("playhead");
    if (playhead) {
      playhead.visible = Boolean(state.playingMode);
      playhead.x = PLAYHEAD_START_X+state.playbackColumn*8;
      playhead.y = 29;
      playhead.costumeIndex = 0;
    }

    const currentPage = state.currentPageIndex+1;
    const pageCount = state.pages.length;
    this.setDigitSprite("0",Math.floor(currentPage/10),currentPage>=10);
    this.setDigitSprite("1",currentPage%10,true);
    this.setDigitSprite("2",Math.floor(pageCount/10),pageCount>=10);
    this.setDigitSprite("3",pageCount%10,true);

    const tempoDigits = String(state.bpm).padStart(3,"0").slice(-3);
    this.setDigitSprite("tmp l3",Number(tempoDigits[0]),true);
    this.setDigitSprite("tmp l2",Number(tempoDigits[1]),true);
    this.setDigitSprite("tmp l1",Number(tempoDigits[2]),true);

    for (const [name,message] of Object.entries(TOOLTIP_TEXT)) {
      if ((name==="get" || name==="save") && this.exportingSong) continue;
      this.setSpriteMessage(name,!state.playingMode&&hover===name?message:"");
    }
  }

  setDigitSprite(name,digit,visible) {
    const sprite = this.getSprite(name);
    if (!sprite) return;
    sprite.costumeIndex = Math.max(0,Math.min(9,Number(digit)||0));
    sprite.visible = Boolean(visible);
  }

  drawSpriteState(sprite,costumeIndex,x,y,size,direction,ghost = 0) {
    const costume = sprite.costumes[costumeIndex];
    const image = costume ? this.imageAssets.get(costume.file) : null;
    if (!image || !costume) return;

    const centerX = (x+240)*STAGE_SCALE;
    const centerY = (180-y)*STAGE_SCALE;
    const angle = (90-direction)*Math.PI/180;
    const context = this.context;
    context.save();
    context.translate(centerX,centerY);
    context.rotate(angle);
    context.scale(size/100,size/100);
    context.globalAlpha *= 1-Math.max(0,Math.min(100,ghost))/100;
    context.drawImage(image,-costume.centerX,-costume.centerY);
    context.restore();
  }

  drawSprite(sprite) {
    if (!sprite.visible || sprite.suppressed || sprite.name==="note") return;
    this.drawSpriteState(sprite,sprite.costumeIndex,sprite.x,sprite.y,sprite.size,sprite.direction,sprite.ghost);
  }

  drawSpeechBubble(sprite) {
    if (!sprite.visible || !sprite.sayText) return;
    if (sprite.sayUntil && performance.now()>sprite.sayUntil) {
      sprite.sayText = "";
      sprite.sayUntil = 0;
      return;
    }
    const costume = sprite.costumes[sprite.costumeIndex];
    const image = costume ? this.imageAssets.get(costume.file) : null;
    if (!image || !costume) return;

    const transform = this.getTransform(sprite);
    const corners = [
      [-costume.centerX,-costume.centerY],
      [image.width-costume.centerX,-costume.centerY],
      [-costume.centerX,image.height-costume.centerY],
      [image.width-costume.centerX,image.height-costume.centerY]
    ].map(([x,y]) => {
      const scaledX=x*transform.scale,scaledY=y*transform.scale;
      return {
        x:transform.centerX+scaledX*Math.cos(transform.angle)-scaledY*Math.sin(transform.angle),
        y:transform.centerY+scaledX*Math.sin(transform.angle)+scaledY*Math.cos(transform.angle)
      };
    });
    const leftBound=Math.min(...corners.map(point=>point.x));
    const rightBound=Math.max(...corners.map(point=>point.x));
    const topBound=Math.min(...corners.map(point=>point.y));

    const words = String(sprite.sayText).split(" ");
    const lines = [];
    let line = "";
    for (const word of words) {
      const candidate = line ? line+" "+word : word;
      if (candidate.length>28 && line) {
        lines.push(line);
        line=word;
      } else line=candidate;
    }
    if (line) lines.push(line);

    const context=this.context;
    const lineHeight=22;
    context.font="16px Arial, sans-serif";
    const width=Math.min(360,Math.max(70,...lines.map(value=>context.measureText(value).width))+24);
    const height=lines.length*lineHeight+20;
    const left=Math.max(4,Math.min(STAGE_WIDTH-width-4,(leftBound+rightBound-width)/2));
    const top=Math.max(4,topBound-height-10);

    context.save();
    context.fillStyle="#ffffff";
    context.strokeStyle="#444444";
    context.lineWidth=2;
    context.beginPath();
    context.roundRect(left,top,width,height,12);
    context.fill();
    context.stroke();
    context.fillStyle="#222222";
    context.font="16px Arial, sans-serif";
    context.textAlign="center";
    context.textBaseline="middle";
    lines.forEach((value,index)=>context.fillText(value,left+width/2,top+12+index*lineHeight+lineHeight/2));
    context.restore();
  }

  drawNotes() {
    const noteSprite = this.getSprite("note");
    const page = this.getCurrentPage();
    if (!noteSprite || !page) return;
    for (let index=0;index<page.length;index+=1) {
      const value=page[index];
      if (!value) continue;
      const row=Math.floor(index/GRID_COLUMNS);
      const column=index%GRID_COLUMNS;
      this.drawSpriteState(
        noteSprite,
        value-1,
        GRID_LEFT+column*GRID_CELL_SIZE,
        GRID_TOP-row*GRID_CELL_SIZE,
        100,
        90,
        0
      );
    }
  }

  drawNoteCursor() {
    if (this.state.playingMode || this.state.erasing) return;
    const cell=this.getGridCell();
    const noteSprite=this.getSprite("note");
    if (!cell || !noteSprite) return;
    this.drawSpriteState(noteSprite,this.state.waveform-1,cell.x,cell.y,100,90,50);
  }

  render() {
    this.updateVisuals();
    const context=this.context;
    const background=this.imageAssets.get(BACKGROUND_FILE);
    context.save();
    context.setTransform(1,0,0,1,0,0);
    context.globalAlpha=1;
    context.clearRect(0,0,STAGE_WIDTH,STAGE_HEIGHT);
    context.fillStyle="#171717";
    context.fillRect(0,0,STAGE_WIDTH,STAGE_HEIGHT);
    if (background) context.drawImage(background,0,0,STAGE_WIDTH,STAGE_HEIGHT);
    this.drawNotes();
    this.drawClipboardPreview();
    this.drawSelectionOverlay();

    const ordered=[...this.sprites.values()]
      .filter(sprite=>sprite.name!=="note"&&!sprite.suppressed)
      .sort((first,second)=>first.layer-second.layer);
    const helpSpriteNames=new Set(["help3","next2","red x","Sprite2"]);
    const editorSprites=this.state.helpOpen
      ? ordered.filter(sprite=>!helpSpriteNames.has(sprite.name))
      : ordered;
    let cursorDrawn=false;
    for (const sprite of editorSprites) {
      if (!cursorDrawn && sprite.layer>NOTE_LAYER) {
        this.drawNoteCursor();
        cursorDrawn=true;
      }
      this.drawSprite(sprite);
    }
    if (!cursorDrawn) this.drawNoteCursor();

    if (this.state.helpOpen) {
      context.fillStyle="rgba(0,0,0,0.34)";
      context.fillRect(0,0,STAGE_WIDTH,STAGE_HEIGHT);
      for (const sprite of ordered) {
        if (helpSpriteNames.has(sprite.name)) this.drawSprite(sprite);
      }
    } else {
      for (const sprite of ordered) this.drawSpeechBubble(sprite);
    }
    context.restore();
  }

  updateHover(point) {
    if (this.state.helpOpen) {
      this.state.hoveredName=null;
      return;
    }
    const hit=this.hitTest(point);
    this.state.hoveredName=hit?.name||null;
  }

  onPointerDown(event) {
    const point=this.getStagePoint(event);
    const hit=this.hitTest(point);
    const isPrimaryButton=event.button===undefined || event.button===0;
    const isShiftSelection=event.shiftKey || event.getModifierState?.("Shift") || this.state.keysDown.has("shift");
    const isModifierClick=event.ctrlKey || event.metaKey;
    this.updateMouse(point);
    const cell=this.getGridCell();
    const isModifierClickOnPageControl=isModifierClick &&
      (hit?.name==="addpage" || hit?.name==="prev" || hit?.name==="next");
    const isModifierSecondaryClick=isModifierClickOnPageControl && event.button===2;
    const isFilteredSelectionSecondaryClick=event.button===2 && event.shiftKey &&
      isModifierClick && Boolean(cell);
    if (!isPrimaryButton && !isModifierSecondaryClick && !isFilteredSelectionSecondaryClick) return;

    this.audio.startFromGesture();
    this.updateHover(point);
    this.state.mouseDown=true;
    this.state.pointerDown=true;

    if (this.state.helpOpen) {
      if (hit?.name==="Sprite2" && this.state.helpPage===2) {
        // The original Scratch sprite selects a scale by the pointer's vertical band.
        const scaleFile = this.mouseY>68 ? "s0scale.wav"
          : this.mouseY>52 ? "s1scale.wav"
          : this.mouseY>31 ? "s2scale.wav"
          : this.mouseY>1 ? "triscale.wav"
          : "noisescale.wav";
        this.audio.stopAll();
        this.audio.playEffect(scaleFile,0.15);
      } else if (hit?.name==="next2") this.advanceHelp();
      else if (hit?.name==="red x") {
        this.audio.stopAll();
        this.closeHelp();
      }
      this.render();
      return;
    }

    if (this.state.erasing) {
      if (this.state.eraserActivationPending) {
        this.render();
        return;
      }
      if (cell) {
        this.state.eraserHasEnteredGrid=true;
        this.eraseCell(cell);
        this.render();
        return;
      }
      this.deactivateEraser();
    }

    if (hit?.name==="eraser" && !this.state.playingMode) {
      this.commitHistoryTransaction();
      this.state.mouseErasing=true;
      this.state.keyboardErasing=false;
      this.state.eraserActivationPending=true;
      this.state.eraserHasEnteredGrid=false;
      this.state.erasing=true;
      this.lastErasedIndex=-1;
      this.render();
      return;
    }

    if (isShiftSelection && cell && !this.state.playingMode) {
      const waveformFilter=isModifierClick ? this.state.waveform : null;
      this.startSelection(cell,waveformFilter);
      this.render();
      return;
    }

    if (this.state.selection) this.clearSelection();

    if (isModifierClick &&
      (hit?.name==="addpage" || hit?.name==="prev" || hit?.name==="next")) {
      if (hit.name==="addpage") this.duplicateCurrentPage();
      else if (hit.name==="prev") this.swapCurrentPage(-1);
      else if (hit.name==="next") this.swapCurrentPage(1);
      this.render();
      return;
    }

    if (hit && hit.layer>NOTE_LAYER) {
      this.handleSpriteClick(hit.name);
      this.render();
      return;
    }

    if (cell) {
      this.placeNote(cell);
      this.render();
      return;
    }

    if (hit) this.handleSpriteClick(hit.name);
    this.render();
  }

  onPointerMove(event) {
    const point=this.getStagePoint(event);
    this.updateMouse(point);
    if (this.state.helpOpen) {
      this.state.hoveredName=null;
      this.lastPreviewRow=null;
      this.render();
      return;
    }
    this.updateHover(point);
    const cell=this.getGridCell();

    if (this.state.selectionDragging && this.state.pointerDown) {
      if (cell) this.updateSelection(cell);
      this.render();
      return;
    }

    if (this.state.erasing && !this.state.eraserActivationPending) {
      if (cell) {
        this.state.eraserHasEnteredGrid=true;
        if (this.state.pointerDown) this.eraseAtPointer();
      } else if (this.state.eraserHasEnteredGrid) {
        this.deactivateEraser();
      }
    } else if (!this.state.playingMode && !this.state.erasing && cell && cell.row!==this.lastPreviewRow) {
      this.audio.playPreview(this.state.waveform,cell.row);
      this.lastPreviewRow=cell.row;
    } else if (!cell) {
      this.lastPreviewRow=null;
    }
    this.render();
  }

  onPointerUp(event) {
    if (event) this.updateMouse(this.getStagePoint(event));
    if (this.state.selectionDragging && event) this.updateSelection(this.getGridCell());
    this.state.mouseDown=false;
    this.state.pointerDown=false;
    this.state.selectionDragging=false;
    this.finishEraserActivation();
    this.commitHistoryTransaction();
    this.lastErasedIndex=-1;
    this.state.hoveredName=this.state.helpOpen
      ? null
      : this.hitTest(event?this.getStagePoint(event):{x:-10000,y:-10000})?.name||null;
    this.render();
  }

  onWindowBlur() {
    this.commitHistoryTransaction();
    this.state.keysDown.clear();
    this.clipboardPreviewSuppressed=false;
    this.state.mouseDown=false;
    this.state.pointerDown=false;
    this.state.selectionDragging=false;
    this.state.mouseErasing=false;
    this.state.keyboardErasing=false;
    this.state.eraserActivationPending=false;
    this.state.eraserHasEnteredGrid=false;
    this.state.erasing=false;
    this.mouseX=-10000;
    this.mouseY=-10000;
    this.lastErasedIndex=-1;
    this.lastPreviewRow=null;
    this.state.hoveredName=null;
    if (this.resetKeyTimer) window.clearTimeout(this.resetKeyTimer);
    this.resetKeyTimer=0;
    this.restoreEraserSprite();
    this.render();
  }

  normalizeKey(key) {
    const value=String(key??"").toLowerCase();
    if (value===" " || value==="spacebar") return "space";
    if (value==="arrowleft") return "left arrow";
    if (value==="arrowright") return "right arrow";
    if (value==="arrowup") return "up arrow";
    if (value==="arrowdown") return "down arrow";
    return value;
  }

  onKeyDown(event) {
    const key=this.normalizeKey(event.key);
    if ((key==="h" || ((key==="t" || key==="y" || key==="r") && !event.ctrlKey && !event.metaKey)) && !this.state.helpOpen) event.preventDefault();
    if (key==="space") event.preventDefault();
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && key==="s") {
      event.preventDefault();
      if (!event.repeat) {
        this.audio.startFromGesture();
        this.handleSpriteClick("save");
      }
      return;
    }
    if ((event.metaKey || event.ctrlKey) && key==="z") {
      event.preventDefault();
      if (this.state.helpOpen || event.repeat) return;
      if (event.shiftKey) this.redo();
      else this.undo();
      return;
    }

    const hasModifier=event.metaKey || event.ctrlKey;
    if (!this.state.helpOpen && hasModifier && !event.repeat) {
      if (key==="a") {
        event.preventDefault();
        this.selectAll(event.shiftKey?this.state.waveform:null);
        return;
      }
      if (key==="c" && this.state.selection) {
        event.preventDefault();
        this.copySelection();
        this.render();
        return;
      }
      if (key==="x" && this.state.selection) {
        event.preventDefault();
        this.cutSelection();
        return;
      }
      if (key==="v" && this.selectionClipboard) {
        event.preventDefault();
        this.pasteSelection();
        return;
      }
    }

    if (!this.state.helpOpen && this.state.selection &&
      (key==="delete" || key==="backspace")) {
      event.preventDefault();
      if (!event.repeat) this.deleteSelection();
      return;
    }

    if (!this.state.helpOpen && this.state.selection &&
      (key==="left arrow" || key==="right arrow" || key==="up arrow" || key==="down arrow")) {
      event.preventDefault();
      if (!event.repeat) {
        if (key==="left arrow") this.moveSelection(0,-1,event.shiftKey);
        else if (key==="right arrow") this.moveSelection(0,1,event.shiftKey);
        else if (key==="up arrow") this.moveSelection(-1,0,event.shiftKey);
        else if (key==="down arrow") this.moveSelection(1,0,event.shiftKey);
      }
      return;
    }

    if (this.state.keysDown.has(key) || event.repeat) return;
    this.state.keysDown.add(key);
    this.audio.startFromGesture();

    if (this.state.helpOpen) return;
    if (key>="1" && key<="5") {
      if (!this.state.playingMode) this.setWaveform(Number(key));
    } else if (key==="e") {
      if (!this.state.playingMode) {
        if (this.state.erasing && !this.state.eraserActivationPending) {
          this.deactivateEraser();
        } else if (!this.state.erasing) {
          this.commitHistoryTransaction();
          this.state.mouseErasing=false;
          this.state.keyboardErasing=true;
          this.state.eraserActivationPending=true;
          this.state.eraserHasEnteredGrid=false;
          this.state.erasing=true;
          this.lastErasedIndex=-1;
        }
      }
    } else if (key==="h") {
      this.harmonizeSelection({
        wholeSong:!this.state.selection,
        waveformFilter:event.shiftKey?this.state.waveform:null
      });
    } else if (key==="t" && !hasModifier) {
      this.transposeSelection({
        wholeSong:!this.state.selection,
        waveformFilter:event.shiftKey?this.state.waveform:null
      });
    } else if (key==="y" && !hasModifier) {
      this.invertSelection({
        wholeSong:!this.state.selection,
        waveformFilter:event.shiftKey?this.state.waveform:null
      });
    } else if (key==="r" && !hasModifier) {
      this.reverseSelection({
        wholeSong:!this.state.selection,
        waveformFilter:event.shiftKey?this.state.waveform:null
      });
    } else if (key==="l") {
      this.toggleLoop();
    } else if (key==="space") {
      this.togglePlayback("page");
    } else if (key==="q") {
      this.togglePlayback("song");
    } else if (key==="left arrow" || key==="a") {
      this.goToPreviousPage();
    } else if (key==="right arrow" || key==="d") {
      this.goToNextPage();
    } else if (key==="i") {
      this.openSongImport();
    } else if (key==="9") {
      this.resetKeyTimer=window.setTimeout(()=>{
        if (this.state.keysDown.has("9")) this.resetSong();
        this.resetKeyTimer=0;
      },1900);
    }

    this.render();
  }

  onKeyUp(event) {
    const key=this.normalizeKey(event.key);
    this.state.keysDown.delete(key);
    if (key==="control" || key==="meta" || key==="v") {
      if (!this.state.keysDown.has("control") && !this.state.keysDown.has("meta") &&
        !this.state.keysDown.has("v")) this.clipboardPreviewSuppressed=false;
    }
    if (key==="e") {
      this.finishEraserActivation();
    } else if (key==="9" && this.resetKeyTimer) {
      window.clearTimeout(this.resetKeyTimer);
      this.resetKeyTimer=0;
    }
    this.render();
  }

  composeNote(existingValue,waveform,row) {
    const existingFlags=(NOTE_INFO[existingValue]||NOTE_INFO[0]).split("").map(value=>value==="1");
    const flags=[false,false,false,existingFlags[3],existingFlags[4]];

    if (waveform>=1 && waveform<=3) {
      flags[waveform-1]=true;
    } else if (waveform===4) {
      flags[3]=true;
    } else if (waveform===5) {
      if (row<8) return null;
      flags[4]=true;
    }

    return noteValueFromFlags(flags);
  }

  placeNote(cell) {
    if (this.state.playingMode || this.state.erasing) return;
    const page=this.getCurrentPage();
    const noteValue=this.composeNote(page[cell.index],this.state.waveform,cell.row);
    if (noteValue===null || noteValue<0) {
      this.audio.playEffect("error.wav",0.5);
      return;
    }
    if (page[cell.index]===noteValue) return;
    this.beginHistoryTransaction();
    page[cell.index]=noteValue;
    this.commitHistoryTransaction();
    this.audio.playCell(noteValue,cell.row);
    this.render();
  }

  eraseCell(cell) {
    if (this.state.playingMode) return;
    if (cell.index===this.lastErasedIndex) return;
    const page=this.getCurrentPage();
    const value=page[cell.index];
    if (value!==0) {
      const nextValue=this.isWaveformNote(value,this.state.waveform)
        ? this.removeWaveformFromNote(value,this.state.waveform)
        : 0;
      if (nextValue!==value) {
        this.beginHistoryTransaction();
        page[cell.index]=nextValue;
        this.saveLocalSong();
      }
    }
    this.audio.playEffect("eraser/erase.wav",0.3);
    this.lastErasedIndex=cell.index;
    this.render();
  }

  eraseAtPointer() {
    if (!this.state.erasing || this.state.playingMode) return;
    const cell=this.getGridCell();
    if (!cell) {
      this.lastErasedIndex=-1;
      return;
    }
    this.eraseCell(cell);
  }

  finishEraserActivation() {
    if (!this.state.eraserActivationPending || this.state.mouseDown ||
      this.state.keysDown.has("e")) return;
    this.state.eraserActivationPending=false;
    if (this.getGridCell()) this.state.eraserHasEnteredGrid=true;
  }

  deactivateEraser() {
    this.state.mouseErasing=false;
    this.state.keyboardErasing=false;
    this.state.eraserActivationPending=false;
    this.state.eraserHasEnteredGrid=false;
    this.state.erasing=false;
    this.commitHistoryTransaction();
    this.lastErasedIndex=-1;
    this.restoreEraserSprite();
  }

  restoreEraserSprite() {
    const eraser=this.getSprite("eraser");
    if (!eraser) return;
    eraser.visible=!this.state.helpOpen;
    eraser.x=-207;
    eraser.y=-116;
    eraser.layer=36;
    eraser.costumeIndex=this.state.hoveredName==="eraser"?1:0;
  }

  setWaveform(waveform) {
    if (this.state.playingMode || waveform<1 || waveform>5) return;
    this.deactivateEraser();
    this.state.waveform=waveform;
    if (!this.state.erasing) this.audio.playSelection(waveform);
    this.lastPreviewRow=null;
    this.render();
  }

  toggleLoop() {
    this.beginHistoryTransaction();
    this.state.loop=!this.state.loop;
    this.commitHistoryTransaction();
    this.audio.playEffect("switch.wav",0.3);
    this.render();
  }

  setPage(index) {
    if (!Number.isInteger(index) || index<0 || index>=this.state.pages.length) return;
    if (this.state.currentPageIndex!==index) this.clearSelection();
    this.state.currentPageIndex=index;
    this.lastPreviewRow=null;
    this.saveLocalSong();
    this.render();
  }

  goToPreviousPage() {
    const lastIndex=this.state.pages.length-1;
    this.setPage(this.state.currentPageIndex===0?lastIndex:this.state.currentPageIndex-1);
  }

  goToNextPage() {
    const lastIndex=this.state.pages.length-1;
    this.setPage(this.state.currentPageIndex===lastIndex?0:this.state.currentPageIndex+1);
  }

  goToFirstPage() {
    this.setPage(0);
  }

  goToLastPage() {
    this.setPage(this.state.pages.length-1);
  }

  addPage() {
    if (this.state.playingMode || this.state.erasing || this.state.pages.length>=99) return;
    this.beginHistoryTransaction();
    this.state.pages.push(createEmptyPage());
    this.commitHistoryTransaction();
    this.render();
  }

  duplicateCurrentPage() {
    if (this.state.playingMode || this.state.erasing || this.state.pages.length>=99) return;
    this.beginHistoryTransaction();
    const insertIndex=this.state.currentPageIndex+1;
    this.state.pages.splice(insertIndex,0,[...this.getCurrentPage()]);
    this.clearSelection();
    this.state.currentPageIndex=insertIndex;
    this.commitHistoryTransaction();
    this.render();
  }

  swapCurrentPage(direction) {
    if (this.state.playingMode || this.state.erasing || this.state.pages.length<2) return;
    const currentIndex=this.state.currentPageIndex;
    const lastIndex=this.state.pages.length-1;
    const targetIndex=(currentIndex+direction+this.state.pages.length)%this.state.pages.length;
    if (targetIndex===currentIndex) return;

    this.beginHistoryTransaction();
    this.clearSelection();
    [this.state.pages[currentIndex],this.state.pages[targetIndex]]=
      [this.state.pages[targetIndex],this.state.pages[currentIndex]];
    this.state.currentPageIndex=targetIndex;
    this.commitHistoryTransaction();
    this.render();
  }

  removePage() {
    if (this.state.playingMode || this.state.erasing || this.state.pages.length<=1) return;
    this.beginHistoryTransaction();
    this.state.pages.splice(this.state.currentPageIndex,1);
    this.clearSelection();
    this.state.currentPageIndex=Math.min(this.state.currentPageIndex,this.state.pages.length-1);
    this.commitHistoryTransaction();
    this.render();
  }

  resetSong() {
    this.beginHistoryTransaction();
    this.state.pages=[createEmptyPage()];
    this.clearSelection();
    this.state.currentPageIndex=0;
    this.state.name="Untitled";
    this.state.bpm=150;
    this.lastPreviewRow=null;
    this.lastErasedIndex=-1;
    this.commitHistoryTransaction();
    this.render();
  }

  togglePlayback(mode) {
    if (this.state.playingMode===mode) {
      this.stopPlayback();
      return;
    }

    if (this.state.playingMode) {
      this.state.playingMode=null;
      this.state.playbackColumn=0;
      this.playbackToken+=1;
    }
    this.startPlayback(mode);
  }

  startPlayback(mode) {
    if (this.state.playingMode || !this.state.pages.length) return;
    this.audio.startFromGesture();
    this.commitHistoryTransaction();
    this.state.mouseErasing=false;
    this.state.keyboardErasing=false;
    this.state.eraserActivationPending=false;
    this.state.eraserHasEnteredGrid=false;
    this.state.erasing=false;
    this.clearSelection();
    this.restoreEraserSprite();
    if (mode==="song") this.state.currentPageIndex=0;
    this.state.playingMode=mode;
    this.state.playbackColumn=0;
    const token=++this.playbackToken;
    this.updateVisuals();
    this.render();
    this.runPlayback(token);
  }

  async runPlayback(token) {
    while (token===this.playbackToken && this.state.playingMode) {
      for (let column=0;column<GRID_COLUMNS;column+=1) {
        if (token!==this.playbackToken || !this.state.playingMode) return;
        const page=this.getCurrentPage();
        this.state.playbackColumn=column;
        const playhead=this.getSprite("playhead");
        if (playhead) playhead.x=PLAYHEAD_START_X+column*8;
        this.audio.playColumn(page,column);
        this.render();
        const beatDuration=60000/this.state.bpm;
        await new Promise(resolve=>window.setTimeout(resolve,beatDuration*QUARTER_BEAT));
      }

      if (token!==this.playbackToken || !this.state.playingMode) return;

      if (this.state.playingMode==="song") {
        if (this.state.currentPageIndex<this.state.pages.length-1) {
          this.state.currentPageIndex+=1;
          this.state.playbackColumn=0;
          this.render();
          continue;
        }
        if (this.state.loop) {
          this.state.currentPageIndex=0;
          this.state.playbackColumn=0;
          this.render();
          continue;
        }
      } else if (this.state.loop) {
        this.state.playbackColumn=0;
        this.render();
        continue;
      }
      this.finishPlayback(token);
      return;
    }
  }

  finishPlayback(token) {
    if (token!==this.playbackToken) return;
    this.state.playingMode=null;
    this.state.playbackColumn=0;
    this.playbackToken+=1;
    this.render();
  }

  stopPlayback() {
    if (!this.state.playingMode) return;
    this.state.playingMode=null;
    this.state.playbackColumn=0;
    this.playbackToken+=1;
    this.render();
  }

  handleSpriteClick(name) {
    if (this.state.helpOpen) {
      if (name==="next2") this.advanceHelp();
      else if (name==="red x") {
        this.audio.stopAll();
        this.closeHelp();
      }
      return;
    }

    switch (name) {
      case "12.5%": this.setWaveform(1); break;
      case "25%": this.setWaveform(2); break;
      case "50%": this.setWaveform(3); break;
      case "triangle": this.setWaveform(4); break;
      case "noise": this.setWaveform(5); break;
      case "lp": this.toggleLoop(); break;
      case "play": this.togglePlayback("page"); break;
      case "fullplay": this.togglePlayback("song"); break;
      case "first": this.goToFirstPage(); break;
      case "last": this.goToLastPage(); break;
      case "prev": this.goToPreviousPage(); break;
      case "next": this.goToNextPage(); break;
      case "addpage": this.addPage(); break;
      case "rmpage": this.removePage(); break;
      case "tmp": this.promptTempo(); break;
      case "sample": this.promptSampleSong(); break;
      case "save": this.exportFile(); break;
      case "get": this.exportSong(); break;
      case "import": this.openSongImport(); break;
      case "help": this.openHelp(); break;
      case "next2": this.advanceHelp(); break;
      case "red x": this.closeHelp(); break;
      default: break;
    }
  }

  promptTempo() {
    if (this.state.playingMode || this.state.erasing) return;
    const answer=window.prompt("Enter desired BPM: (between 100-400, leave blank to cancel)");
    if (answer===null || answer.trim()==="") return;
    const value=Number(answer.trim());
    if (!Number.isFinite(value)) {
      this.audio.playEffect("error.wav",0.5);
      this.setSpriteMessage("tmp","Error: that's not a number.",4000);
      return;
    }
    if (!Number.isInteger(value)) {
      this.audio.playEffect("error.wav",0.5);
      this.setSpriteMessage("tmp","Error: that's not a number.",4000);
      return;
    }
    if (value<100 || value>400) {
      this.audio.playEffect("error.wav",0.5);
      this.setSpriteMessage("tmp","Error: Tempo out of range.",4000);
      return;
    }
    this.beginHistoryTransaction();
    this.state.bpm=value;
    this.commitHistoryTransaction();
    this.render();
  }

  promptSampleSong() {
    if (this.state.playingMode || this.state.erasing) return;
    const answer=window.prompt("Load which sample song? (Enter a number from 1-4, leave blank to cancel)");
    if (answer===null || answer.trim()==="") return;
    const normalized=answer.trim().toLowerCase();
    if (normalized==="sans") {
      this.loadSampleSong("sans");
      return;
    }
    const sampleNumber=Number(normalized);
    if (!Number.isInteger(sampleNumber) || sampleNumber<1 || sampleNumber>4) {
      this.audio.playEffect("error.wav",0.5);
      this.setSpriteMessage("sample","Error: That's not a valid song!",3000);
      return;
    }
    this.loadSampleSong(sampleNumber);
  }

  async loadSampleSong(sample) {
    const fileName=sample==="sans"?"sans.json":`sample-${String(sample).padStart(2,"0")}.json`;
    try {
      const response=await fetch(`./samples/${fileName}`);
      if (!response.ok) throw new Error(`Could not load ${fileName} (HTTP ${response.status}).`);
      const song=normalizeSong(await response.json(),sample==="sans"?"Sans":`Sample ${sample}`);
      this.applySong(song);
      this.setSpriteMessage("sample",`Loaded ${song.name}.`,3000);
    } catch (error) {
      this.reportError(error,"sample");
    }
  }

  applySong(songData) {
    const song=normalizeSong(songData);
    this.beginHistoryTransaction();
    this.stopPlayback();
    this.state.pages=song.pages.map(page=>[...page]);
    this.clearSelection();
    this.state.currentPageIndex=0;
    this.state.name=song.name;
    this.state.bpm=song.bpm;
    this.state.loop=song.loop;
    this.state.mouseErasing=false;
    this.state.keyboardErasing=false;
    this.state.eraserActivationPending=false;
    this.state.eraserHasEnteredGrid=false;
    this.state.erasing=false;
    this.lastPreviewRow=null;
    this.commitHistoryTransaction();
    this.render();
    return song;
  }

  async exportFile() {
    if (this.state.playingMode || this.state.erasing || this.exportingSong) return;
    try {
      const song=normalizeSong({
        format:"8-bit-music-maker",
        version:1,
        name:this.state.name||"Untitled",
        bpm:this.state.bpm,
        loop:this.state.loop,
        pages:this.state.pages
      });
      if (!song.pages.some(page=>page.some(value=>NOTE_INFO[value]?.includes("1")))) {
        this.audio.playEffect("error.wav",0.5);
        this.setSpriteMessage("save","Place some notes first.",4000);
        return;
      }

      if (this.hostMode) {
        if (this.hostSavePending) return;
        this.exportingSong=true;
        let lastProgress=-1;
        const updateProgress=percent=>{
          if (percent===lastProgress) return;
          lastProgress=percent;
          this.setSpriteMessage("save",`Rendering WAV Audio: ${percent}%`);
          this.render();
        };
        updateProgress(0);
        const wavBlob=await this.audio.renderSong(song,updateProgress);
        const wavBuffer=await wavBlob.arrayBuffer();
        this.hostSavePending=true;
        window.parent.postMessage({
          channel:HOST_BRIDGE_CHANNEL,
          type:"save",
          song,
          wavBuffer
        },"*",[wavBuffer]);
        this.setSpriteMessage("save","Saving WAV Audio…",5000);
        return;
      }

      const requestedName=window.prompt("Name the exported song file (without the .8bmm extension):",song.name);
      if (requestedName===null) return;
      const fileName=requestedName.trim()
        .replace(/[<>:"/\\|?*\u0000-\u001f]/g,"-")
        .replace(/\s+/g," ")
        .replace(/[. ]+$/g,"")
        .replace(/\.(?:wav|mp3|json|8bmm)$/i,"")
        .slice(0,120);
      if (!fileName) {
        this.audio.playEffect("error.wav",0.5);
        this.setSpriteMessage("save","Enter a valid file name to export.",4000);
        return;
      }
      song.name=fileName;
      const songBlob=new Blob([JSON.stringify(song,null,2)],{type:"application/json"});
      this.downloadBlob(songBlob,fileName+".8bmm");
      this.audio.playEffect("pop.wav",0.5);
      this.setSpriteMessage("save",`Exported ${fileName}.8bmm.`,5000);
    } catch (error) {
      this.reportError(error,"save");
    } finally {
      this.exportingSong=false;
    }
  }

  async exportSong() {
    if (this.state.playingMode || this.state.erasing || this.exportingSong) return;
    try {
      const song=normalizeSong({
        format:"8-bit-music-maker",
        version:1,
        name:this.state.name||"Untitled",
        bpm:this.state.bpm,
        loop:this.state.loop,
        pages:this.state.pages
      });
      if (!song.pages.some(page=>page.some(value=>NOTE_INFO[value]?.includes("1")))) {
        this.audio.playEffect("error.wav",0.5);
        this.setSpriteMessage("get","Place some notes first.",4000);
        return;
      }

      const requestedName=window.prompt("Name the exported WAV file (without the .wav extension):",song.name);
      if (requestedName===null) return;
      const fileName=requestedName.trim()
        .replace(/[<>:"/\\|?*\u0000-\u001f]/g,"-")
        .replace(/\s+/g," ")
        .replace(/[. ]+$/g,"")
        .replace(/\.(?:wav|mp3|json|8bmm)$/i,"")
        .slice(0,120);
      if (!fileName) {
        this.audio.playEffect("error.wav",0.5);
        this.setSpriteMessage("get","Enter a valid file name to export.",4000);
        return;
      }

      song.name=fileName;
      this.exportingSong=true;
      let lastProgress=-1;
      const updateProgress=percent=>{
        if (percent===lastProgress) return;
        lastProgress=percent;
        this.setSpriteMessage("get",`Rendering WAV Audio: ${percent}%`);
        this.render();
      };
      updateProgress(0);
      const wavBlob=await this.audio.renderSong(song,updateProgress);
      if (this.hostMode) {
        const songBlob=new Blob([JSON.stringify(song,null,2)],{type:"application/json"});
        this.downloadBlob(songBlob,fileName+".8bmm");
      }
      this.downloadBlob(wavBlob,fileName+".wav");
      this.audio.playEffect("pop.wav",0.5);
      this.setSpriteMessage("get",this.hostMode
        ? `Exported ${fileName}.wav and ${fileName}.8bmm.`
        : `Exported ${fileName}.wav.`,5000);
    } catch (error) {
      this.reportError(error,"get");
    } finally {
      this.exportingSong=false;
    }
  }
  downloadBlob(blob,fileName) {
    const downloadUrl=URL.createObjectURL(blob);
    const link=document.createElement("a");
    link.href=downloadUrl;
    link.download=fileName;
    link.hidden=true;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(()=>URL.revokeObjectURL(downloadUrl),60000);
  }

  openSongImport() {
    if (this.state.playingMode || this.state.erasing) return;
    if (!this.songFileInput) {
      this.setSpriteMessage("import","The song file picker is unavailable.",5000);
      return;
    }
    this.songFileInput.value="";
    this.songFileInput.click();
  }

  async importSongFile(file) {
    try {
      const text=await file.text();
      let parsed;
      try {
        parsed=JSON.parse(text);
      } catch (error) {
        throw new Error(`The selected file is not valid JSON: ${error.message}`);
      }
      const fallbackName=file.name.replace(/\.(?:8bmm|json)$/i,"").replace(/[-_]+/g," ");
      const song=normalizeSong(parsed,fallbackName);
      this.applySong(song);
      this.audio.playEffect("pop.wav",0.5);
      this.setSpriteMessage("import","Import successful!",3000);
    } catch (error) {
      this.reportError(error,"import");
    }
  }

  reportError(error,spriteName="import") {
    console.error("8-Bit Music Maker error",error);
    this.audio.playEffect("error.wav",0.5);
    this.setSpriteMessage(spriteName,`Error: ${error.message||error}`,6000);
  }

  openHelp() {
    this.stopPlayback();
    this.audio.stopAll();
    this.lastPreviewRow=null;
    this.commitHistoryTransaction();
    this.state.mouseErasing=false;
    this.state.keyboardErasing=false;
    this.state.eraserActivationPending=false;
    this.state.eraserHasEnteredGrid=false;
    this.state.erasing=false;
    this.restoreEraserSprite();
    this.clearSelection();
    this.state.helpOpen=true;
    this.state.helpPage=0;
    this.render();
  }

  advanceHelp() {
    if (!this.state.helpOpen) return;
    if (this.state.helpPage<13) {
      this.state.helpPage+=1;
    } else {
      this.closeHelp();
      return;
    }
    this.render();
  }

  closeHelp() {
    this.state.helpOpen=false;
    this.state.helpPage=0;
    this.render();
  }
}

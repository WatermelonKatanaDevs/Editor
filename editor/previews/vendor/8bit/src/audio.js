import { AUDIO_FILES } from "./assets.js";
import { NOTE_INFO } from "./song-format.js";

const PREVIEW_WAVEFORMS = ["s0","s1","s2","tri"];
const SELECT_SOUNDS = {
  1:"s0sel.wav",
  2:"s1sel.wav",
  3:"s2sel.wav",
  4:"trisel.wav",
  5:"noisesel.wav"
};

export class AudioEngine {
  constructor() {
    this.audioContextClass = window.AudioContext || window.webkitAudioContext;
    this.audioContext = null;
    this.soundBuffers = new Map();
    this.soundSources = new Set();
    this.preloadFailures = [];
    this.disposed = false;
  }

  startFromGesture() {
    if (this.disposed) return null;
    if (!this.audioContext && this.audioContextClass) {
      this.audioContext = new this.audioContextClass();
    }
    if (this.audioContext?.state === "suspended") {
      this.audioContext.resume().catch(error => this.reportError(error));
    }
    return this.audioContext;
  }

  async loadSoundBuffer(file) {
    if (this.disposed) return null;
    if (!this.audioContext && this.audioContextClass) {
      this.audioContext = new this.audioContextClass();
    }
    const audioContext=this.audioContext;
    if (!audioContext) return null;

    let cached = this.soundBuffers.get(file);
    if (!cached) {
      cached = (async () => {
        const response = await fetch("./media/" + file);
        if (!response.ok) {
          throw new Error(`Could not load sound "${file}" (HTTP ${response.status}).`);
        }
        const encodedAudio = await response.arrayBuffer();
        if (this.disposed || this.audioContext!==audioContext) return null;
        return audioContext.decodeAudioData(encodedAudio);
      })();
      this.soundBuffers.set(file,cached);
    }

    try {
      const buffer = await cached;
      if (!buffer || this.disposed || this.audioContext!==audioContext) return null;
      this.soundBuffers.set(file,buffer);
      return buffer;
    } catch (error) {
      if (this.soundBuffers.get(file) === cached) this.soundBuffers.delete(file);
      throw error;
    }
  }

  async preloadSounds() {
    if (this.disposed || !this.audioContextClass) return {loaded:0,failed:0};
    if (!this.audioContext) this.audioContext = new this.audioContextClass();
    const queue = [...new Set(AUDIO_FILES)];
    const failures = [];
    let nextIndex = 0;

    const worker = async () => {
      while (nextIndex < queue.length) {
        const file = queue[nextIndex++];
        try {
          await this.loadSoundBuffer(file);
        } catch (error) {
          failures.push({file,error});
        }
      }
    };

    await Promise.all(Array.from({length:Math.min(12,queue.length)},()=>worker()));
    this.preloadFailures = failures;
    for (const failure of failures) this.reportError(failure.error);
    return {loaded:queue.length-failures.length,failed:failures.length};
  }

  async playSound(file, volume = 0.5) {
    if (!file || !this.audioContextClass || this.disposed) return;
    try {
      this.startFromGesture();
      const buffer = await this.loadSoundBuffer(file);
      if (!buffer || this.disposed || !this.audioContext) return;

      const source = this.audioContext.createBufferSource();
      const gain = this.audioContext.createGain();
      source.buffer = buffer;
      gain.gain.value = Math.max(0,Math.min(1,volume));
      source.connect(gain);
      gain.connect(this.audioContext.destination);
      this.soundSources.add(source);
      source.onended = () => {
        this.soundSources.delete(source);
        source.disconnect();
        gain.disconnect();
      };
      source.start();
    } catch (error) {
      this.reportError(error);
    }
  }

  playSelection(waveform) {
    const file = SELECT_SOUNDS[waveform];
    if (file) this.playSound(file,0.5);
  }

  playPreview(waveform,row) {
    if (!Number.isInteger(row) || row < 0 || row >= 24) return;
    const sampleNumber = 24-row;
    let file;

    if (waveform >= 1 && waveform <= 4) {
      file = `${PREVIEW_WAVEFORMS[waveform-1]}/${sampleNumber}.wav`;
    } else if (waveform === 5) {
      file = row < 8 ? "silent.wav" : `note/noise${sampleNumber}.wav`;
    }

    if (file) this.playSound(file,0.2);
  }

  playCell(noteValue,row) {
    const flags = NOTE_INFO[noteValue];
    if (!flags || noteValue === 0) return;

    for (let waveform = 1; waveform <= 5; waveform += 1) {
      if (flags[waveform-1] !== "1") continue;
      let file;
      const sampleNumber = 24-row;

      if (waveform <= 4) {
        file = `${PREVIEW_WAVEFORMS[waveform-1]}/${sampleNumber}.wav`;
      } else if (row >= 8) {
        file = `playhead/noise${sampleNumber}.wav`;
      }

      if (file) this.playSound(file,0.5);
    }
  }

  playColumn(page,column) {
    for (let row = 0; row < 24; row += 1) {
      this.playCell(page[row*32+column],row);
    }
  }

  getSongSampleFiles(song) {
    const waveformFolders=["s0","s1","s2","tri"];
    const files=new Set();
    for (const page of song.pages) {
      for (let index=0;index<page.length;index+=1) {
        const noteValue=page[index];
        const flags=NOTE_INFO[noteValue];
        if (!flags || noteValue===0) continue;
        const row=Math.floor(index/32);
        const sampleNumber=24-row;
        for (let waveform=0;waveform<5;waveform+=1) {
          if (flags[waveform]!=="1") continue;
          if (waveform<4) files.add(`${waveformFolders[waveform]}/${sampleNumber}.wav`);
          else if (row>=8) files.add(`playhead/noise${sampleNumber}.wav`);
        }
      }
    }
    return [...files];
  }

  async renderSong(song,onProgress = () => {}) {
    const OfflineContext=window.OfflineAudioContext||window.webkitOfflineAudioContext;
    if (!OfflineContext) {
      throw new Error("This browser does not support offline audio rendering, so the WAV file cannot be created.");
    }

    const reportProgress=percent=>{
      if (typeof onProgress==="function") onProgress(Math.max(0,Math.min(100,Math.round(percent))));
    };
    const sampleFiles=this.getSongSampleFiles(song);
    if (!sampleFiles.length) throw new Error("The song does not contain any playable notes.");

    let loadedCount=0;
    const loadedBuffers=await Promise.all(sampleFiles.map(async file=>{
      const buffer=await this.loadSoundBuffer(file);
      if (!buffer) throw new Error(`Could not load the audio sample "${file}".`);
      loadedCount+=1;
      reportProgress(loadedCount/sampleFiles.length*5);
      return [file,buffer];
    }));
    const buffers=new Map(loadedBuffers);
    const sampleRate=this.audioContext?.sampleRate||44100;
    const columnDuration=(60000/song.bpm)*0.25/1000;
    const songDuration=song.pages.length*32*columnDuration;
    const tailDuration=Math.max(...loadedBuffers.map(([,buffer])=>buffer.duration));
    const frameCount=Math.ceil((songDuration+tailDuration)*sampleRate);
    const totalDuration=frameCount/sampleRate;
    const events=[];

    for (let pageIndex=0;pageIndex<song.pages.length;pageIndex+=1) {
      const page=song.pages[pageIndex];
      for (let column=0;column<32;column+=1) {
        const startTime=(pageIndex*32+column)*columnDuration;
        for (let row=0;row<24;row+=1) {
          const noteValue=page[row*32+column];
          const flags=NOTE_INFO[noteValue];
          if (!flags || noteValue===0) continue;
          const sampleNumber=24-row;
          for (let waveform=0;waveform<5;waveform+=1) {
            if (flags[waveform]!=="1") continue;
            let file;
            if (waveform<4) file=[ "s0","s1","s2","tri" ][waveform]+`/${sampleNumber}.wav`;
            else if (row>=8) file=`playhead/noise${sampleNumber}.wav`;
            if (!file) continue;

            const buffer=buffers.get(file);
            if (!buffer) throw new Error(`Could not load the audio sample "${file}".`);
            events.push({
              startTime,
              endTime:startTime+buffer.duration,
              buffer
            });
          }
        }
      }
    }

    reportProgress(5);
    const chunkDuration=Math.max(0.75,Math.min(4,totalDuration/40));
    const chunkFrameLimit=Math.max(1,Math.floor(chunkDuration*sampleRate));
    const chunkCount=Math.ceil(frameCount/chunkFrameLimit);
    const outputChannel=new Float32Array(frameCount);
    let firstActiveEvent=0;

    for (let chunkIndex=0;chunkIndex<chunkCount;chunkIndex+=1) {
      const chunkStartFrame=chunkIndex*chunkFrameLimit;
      const chunkFrames=Math.min(chunkFrameLimit,frameCount-chunkStartFrame);
      const chunkStart=chunkStartFrame/sampleRate;
      const chunkEnd=(chunkStartFrame+chunkFrames)/sampleRate;
      const offlineContext=new OfflineContext(1,chunkFrames,sampleRate);

      while (firstActiveEvent<events.length && events[firstActiveEvent].endTime<=chunkStart) {
        firstActiveEvent+=1;
      }

      for (let eventIndex=firstActiveEvent;eventIndex<events.length;eventIndex+=1) {
        const event=events[eventIndex];
        if (event.startTime>=chunkEnd) break;
        if (event.endTime<=chunkStart) continue;

        const source=offlineContext.createBufferSource();
        const gain=offlineContext.createGain();
        source.buffer=event.buffer;
        gain.gain.value=0.5;
        source.connect(gain);
        gain.connect(offlineContext.destination);
        source.start(
          Math.max(0,event.startTime-chunkStart),
          Math.max(0,chunkStart-event.startTime)
        );
      }

      const renderedChunk=await offlineContext.startRendering();
      outputChannel.set(renderedChunk.getChannelData(0),chunkStartFrame);
      reportProgress(5+(chunkIndex+1)/chunkCount*75);
    }

    const renderedBuffer={
      numberOfChannels:1,
      sampleRate,
      length:frameCount,
      getChannelData:channelIndex=>{
        if (channelIndex!==0) throw new RangeError(`Channel index ${channelIndex} is out of range.`);
        return outputChannel;
      }
    };
    return this.encodeWav(renderedBuffer,progress=>reportProgress(80+progress*0.2));
  }

  async encodeWav(audioBuffer,onProgress = () => {}) {
    const channelCount=audioBuffer.numberOfChannels;
    const sampleRate=audioBuffer.sampleRate;
    const frameCount=audioBuffer.length;
    const bytesPerSample=2;
    const blockAlign=channelCount*bytesPerSample;
    const dataSize=frameCount*blockAlign;
    const output=new ArrayBuffer(44+dataSize);
    const view=new DataView(output);

    const writeText=(offset,value)=>{
      for (let index=0;index<value.length;index+=1) {
        view.setUint8(offset+index,value.charCodeAt(index));
      }
    };
    writeText(0,"RIFF");
    view.setUint32(4,36+dataSize,true);
    writeText(8,"WAVE");
    writeText(12,"fmt ");
    view.setUint32(16,16,true);
    view.setUint16(20,1,true);
    view.setUint16(22,channelCount,true);
    view.setUint32(24,sampleRate,true);
    view.setUint32(28,sampleRate*blockAlign,true);
    view.setUint16(32,blockAlign,true);
    view.setUint16(34,16,true);
    writeText(36,"data");
    view.setUint32(40,dataSize,true);

    const channels=Array.from({length:channelCount},(_,channelIndex)=>audioBuffer.getChannelData(channelIndex));
    const framesPerUpdate=16384;
    let offset=44;
    for (let firstFrame=0;firstFrame<frameCount;firstFrame+=framesPerUpdate) {
      const endFrame=Math.min(frameCount,firstFrame+framesPerUpdate);
      for (let frame=firstFrame;frame<endFrame;frame+=1) {
        for (let channel=0;channel<channelCount;channel+=1) {
          const sample=Math.max(-1,Math.min(1,channels[channel][frame]));
          view.setInt16(offset,sample<0?sample*0x8000:sample*0x7fff,true);
          offset+=bytesPerSample;
        }
      }
      onProgress(endFrame/frameCount*100);
      await new Promise(resolve=>window.setTimeout(resolve,0));
    }
    return new Blob([output],{type:"audio/wav"});
  }

  playEffect(file,volume = 0.5) {
    this.playSound(file,volume);
  }

  stopAll() {
    for (const source of this.soundSources) {
      try {
        source.stop();
      } catch (error) {
        if (error?.name !== "InvalidStateError") this.reportError(error);
      }
    }
    this.soundSources.clear();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.stopAll();
    const audioContext=this.audioContext;
    this.audioContext=null;
    this.soundBuffers.clear();
    if (!audioContext || audioContext.state==="closed") return;
    try {
      audioContext.close().catch(error=>{
        if (error?.name!=="InvalidStateError") this.reportError(error);
      });
    } catch (error) {
      if (error?.name!=="InvalidStateError") this.reportError(error);
    }
  }

  reportError(error) {
    console.error("8-Bit Music Maker audio error",error);
  }
}

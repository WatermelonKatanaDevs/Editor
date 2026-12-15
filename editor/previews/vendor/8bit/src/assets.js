export const STAGE_WIDTH = 960;
export const STAGE_HEIGHT = 720;
export const BACKGROUND_FILE = "bg.png";

const makeCostume = (name, file, centerX, centerY) => ({ name, file, centerX, centerY });

const numberedCostumes = (directory, count, centerX, centerY, firstCenterX = centerX) =>
  new Array(count).fill(0).map((_, index) =>
    makeCostume(String(index), `${directory}/${index}.png`, index === 1 ? firstCenterX : centerX, centerY)
  );

const buttonCostumes = (directory, centerX) =>
  ["neutral", "hover", "select"].map(state =>
    makeCostume(`${directory}-${state}`, `${directory}/${state}.png`, centerX, 16)
  );

const numberedSoundFiles = (prefix, count) =>
  new Array(count).fill(0).map((_, index) => `${prefix}${index + 1}.wav`);

const melodicSoundFiles = ["s0", "s1", "s2", "tri"]
  .map(directory => numberedSoundFiles(`${directory}/`, 24))
  .flat();
const silentSoundFiles = new Array(8).fill("silent.wav");
const scaleSoundFiles = ["s0", "s1", "s2", "tri", "noise"].map(name => `${name}scale.wav`);

const makeSprite = (name, x, y, layer, costumes, options = {}) => ({
  name, x, y, size: 100, direction: 90,
  visible: options.visible ?? true,
  currentCostume: options.currentCostume ?? 0,
  layer,
  volume: options.volume ?? 100,
  costumes,
  sounds: options.sounds ?? []
});

export const SPRITE_DATA = [
  makeSprite("12.5%", -152, 108, 23, buttonCostumes("125", 112), { currentCostume: 2 }),
  makeSprite("25%", -160, 84, 22, buttonCostumes("25", 96)),
  makeSprite("50%", -160, 60, 21, buttonCostumes("50", 96)),
  makeSprite("triangle", -164, 36, 1, buttonCostumes("tri", 88)),
  makeSprite("noise", -176, 12, 2, buttonCostumes("noise", 64)),
  makeSprite("lp", -112, -44, 3, [
      makeCostume("loop-off-hover", "loop-off/hover.png", 32, 16),
      makeCostume("loop-on-neutral", "loop-on/neutral.png", 32, 16),
      makeCostume("loop-on-hover", "loop-on/hover.png", 32, 16),
      makeCostume("loop-off-neutral", "loop-off/neutral.png", 32, 16)
    ], { currentCostume: 3, volume: 30, sounds: ["switch.wav"] }),
  makeSprite("help", -168, -108, 14, [
      makeCostume("help-hover", "help/hover.png", 32, 16),
      makeCostume("help-neutral", "help/neutral.png", 32, 16)
    ], { currentCostume: 1 }),
  makeSprite("playhead", 40, 29, 4, [
      makeCostume("playhead", "playhead.png", 1, 192),
      makeCostume("play", "playhead/play.png", -11, -178)
    ], { visible: false, volume: 50, sounds: [...melodicSoundFiles, ...numberedSoundFiles("playhead/noise", 16), ...silentSoundFiles] }),
  makeSprite("note", 44, 41, 28, [
      makeCostume("125", "125.png", 8, 8),
      makeCostume("25", "25.png", 8, 8),
      makeCostume("50", "50.png", 8, 8),
      makeCostume("tri", "tri.png", 8, 8),
      makeCostume("noi", "noi.png", 8, 8),
      makeCostume("125-tri", "125/tri.png", 8, 8),
      makeCostume("25-tri", "25/tri.png", 8, 8),
      makeCostume("50-tri", "50/tri.png", 8, 8),
      makeCostume("125-noise", "125/noise.png", 8, 8),
      makeCostume("25-noise", "25/noise.png", 8, 8),
      makeCostume("50-noise", "50/noise.png", 8, 8),
      makeCostume("125-tri-noise", "125-tri/noise.png", 8, 8),
      makeCostume("25-tri-noise", "25-tri/noise.png", 8, 8),
      makeCostume("50-tri-noise", "50-tri/noise.png", 8, 8),
      makeCostume("tri-noise", "tri/noise.png", 8, 8),
      makeCostume("blank", "blank.png", 0, 0)
    ], { visible: false, volume: 20, sounds: [...melodicSoundFiles, ...numberedSoundFiles("note/noise", 16), ...silentSoundFiles, "note/erase.wav"] }),
  makeSprite("turbo", 240, 25, 37, [
      makeCostume("turbo-message", "turbo/message.png", 480, 22),
      makeCostume("costume1", "costume1.png", 2, 2),
      makeCostume("costume2", "costume2.png", 6, 2)
    ], { visible: false, currentCostume: 1 }),
  makeSprite("fullplay", -193, -44, 25, [
      makeCostume("fullplay-hover", "fullplay/hover.png", 32, 16),
      makeCostume("stop-neutral", "stop/neutral.png", 32, 16),
      makeCostume("stop-hover", "stop/hover.png", 32, 16),
      makeCostume("fullplay-neutral", "fullplay/neutral.png", 32, 16)
    ], { currentCostume: 3 }),
  makeSprite("play", -152, -44, 5, [
      makeCostume("play-hover", "play/hover.png", 32, 16),
      makeCostume("stop-neutral", "stop/neutral.png", 32, 16),
      makeCostume("stop-hover", "stop/hover.png", 32, 16),
      makeCostume("play-neutral", "play/neutral.png", 32, 16)
    ], { currentCostume: 3 }),
  makeSprite("tmp", -116, -108, 15, [
      makeCostume("tempo-hover", "tempo/hover.png", 40, 16),
      makeCostume("tempo-neutral", "tempo/neutral.png", 40, 16)
    ], { currentCostume: 1 }),
  ...[
    ["tmp l3", -124, -112, 18, 1],
    ["tmp l2", -116, -112, 17, 5],
    ["tmp l1", -108, -112, 16, 0]
  ].map(([name, x, y, layer, currentCostume]) =>
    makeSprite(name, x, y, layer, numberedCostumes("tmp-l3", 10, 6, 6, 4), { currentCostume })
  ),
  makeSprite("eraser", -207, -116, 36, [
      makeCostume("eraser-neutral", "eraser/neutral.png", 2, 37),
      makeCostume("eraser-hover", "eraser/hover.png", 4, 39),
      makeCostume("darksquare", "darksquare.png", 8, 8),
      makeCostume("lightsquare", "lightsquare.png", 8, 8)
    ], { volume: 30, sounds: ["eraser/erase.wav"] }),
  makeSprite("sample", -56, -108, 27, [
      makeCostume("sample-hover", "sample/hover.png", 48, 16),
      makeCostume("sample-neutral", "sample/neutral.png", 48, 16)
    ], { currentCostume: 1 }),
  makeSprite("help2", -152, -60, 6, [
      makeCostume("whole", "whole.png", 78, 14),
      makeCostume("page", "help2/page.png", 78, 14),
      makeCostume("loop", "loop.png", 46, 14),
      makeCostume("stop", "stop.png", 30, 14),
      makeCostume("blank", "blank.png", 0, 0)
    ], { currentCostume: 4 }),
  ...[
    ["0", 87, false, 7],
    ["1", 103, true, 8],
    ["2", 135, false, 9],
    ["3", 151, true, 10]
  ].map(([name, x, visible, layer]) =>
    makeSprite(name, x, -108, layer, numberedCostumes("0", 10, 8, 12, 6), { visible, currentCostume: 1 })
  ),
  makeSprite("first", 40, -108, 11, [
      makeCostume("firstpage-hover", "firstpage/hover.png", 16, 16),
      makeCostume("firstpage-neutral", "firstpage/neutral.png", 16, 16)
    ], { currentCostume: 1 }),
  makeSprite("last", 200, -108, 12, [
      makeCostume("lastpage-hover", "lastpage/hover.png", 16, 16),
      makeCostume("lastpage-neutral", "lastpage/neutral.png", 16, 16)
    ], { currentCostume: 1 }),
  makeSprite("prev", 64, -107.99999999999999, 29, [
      makeCostume("prevpage-hover", "prevpage/hover.png", 16, 16),
      makeCostume("prevpage-neutral", "prevpage/neutral.png", 16, 16)
    ], { currentCostume: 1 }),
  makeSprite("next", 176, -108, 13, [
      makeCostume("nextpage-hover", "nextpage/hover.png", 16, 16),
      makeCostume("nextpage-neutral", "nextpage/neutral.png", 16, 16)
    ], { currentCostume: 1 }),
  makeSprite("red x", 226, 166, 34, [
      makeCostume("x", "x.png", 24, 24)
    ], { visible: false }),
  makeSprite("cover", 0, 0, 39, [
      makeCostume("full", "full.png", 480, 360),
      makeCostume("wv", "wv.png", 480, 360),
      makeCostume("nt", "nt.png", 480, 360),
      makeCostume("both", "both.png", 480, 360),
      makeCostume("pb", "pb.png", 480, 360),
      makeCostume("page", "cover/page.png", 480, 360),
      makeCostume("more", "more.png", 480, 360),
      makeCostume("turbo", "turbo.png", 480, 360)
    ], { visible: false }),
  makeSprite("help3", 0, 0, 33, [
      makeCostume("1", "help3/1.png", 360, -2),
      makeCostume("2", "help3/2.png", 360, 80),
      makeCostume("3", "help3/3.png", 360, 326),
      makeCostume("4", "help3/4.png", 460, 298),
      makeCostume("5", "help3/5.png", 168, 240),
      makeCostume("6", "help3/6.png", 130, 216),
      makeCostume("7", "help3/7.png", -26, 8),
      makeCostume("8", "help3/8.png", 288, 128),
      makeCostume("9", "help3/9.png", 280, 162),
      makeCostume("10", "10.png", 410, 326),
      makeCostume("11", "11.png", 398, 350),
      makeCostume("12", "12.png", 442, 348),
      makeCostume("13", "13.png", 456, 348),
      makeCostume("14", "14.png", 426, 122)
    ], { visible: false }),
  makeSprite("next2", 205, -162, 35, [
      makeCostume("next", "next.png", 64, 24)
    ], { visible: false }),
  makeSprite("Sprite2", 0, 0, 32, [
      makeCostume("play", "sprite2/play.png", -296, 176)
    ], { visible: false, volume: 15, sounds: scaleSoundFiles }),
  makeSprite("addpage", 16, -100, 19, [
      makeCostume("addpage-hover", "addpage/hover.png", 16, 16),
      makeCostume("addpage-neutral", "addpage/neutral.png", 16, 16)
    ], { currentCostume: 1 }),
  makeSprite("rmpage", 16, -116, 20, [
      makeCostume("rmpage-hover", "rmpage/hover.png", 16, 16),
      makeCostume("rmpage-neutral", "rmpage/neutral.png", 16, 16)
    ], { currentCostume: 1 }),
  makeSprite("save", 0, -150, 24, [
      makeCostume("savefile", "savefile.png", 88, 24)
    ], { sounds: ["pop.wav"] }),
  makeSprite("get", -112, -150, 25, [
      makeCostume("exportsong", "exportsong.png", 104, 24)
    ], { sounds: ["pop.wav"] }),
  makeSprite("import", 112, -150, 26, [
      makeCostume("importfile", "importfile.png", 104, 24)
    ], { sounds: ["pop.wav"] }),
  makeSprite("instructions1", 1.4210854715202004e-14, 0, 30, [
      makeCostume("inst1", "instructions1/inst1.png", 480, 360),
      makeCostume("inst2", "instructions1/inst2.png", 480, 360)
    ], { visible: false, currentCostume: 1, sounds: ["pop.wav"] }),
  makeSprite("clickhere", 0, 11.000000000000007, 31, [
      makeCostume("inst1", "clickhere/inst1.png", 480, 311),
      makeCostume("inst2", "clickhere/inst2.png", 428, 2)
    ], { visible: false, currentCostume: 1, sounds: ["pop.wav"] }),
  makeSprite("4", 6, -11, 38, [
      makeCostume("Screen Shot 2017-03-25 at 11.14.35 PM", "screen-shot-2017-03-25-at-11-14-35/pm.png", 448, 308)
    ], { visible: false, sounds: ["pop.wav"] })
];
export const AUDIO_FILES = [
  "switch.wav",
  ["s0","s1","s2","tri"].map(v=>new Array(24).fill(0).map((_,i)=>v+"/"+(i+1)+".wav")).flat(),
  new Array(16).fill(0).map((_,i)=>"playhead/noise"+(i+1)+".wav"),
  "silent.wav",
  new Array(16).fill(0).map((_,i)=>"note/noise"+(i+1)+".wav"),
  "note/erase.wav",
  "eraser/erase.wav",
  ["s0","s1","s2","tri","noise"].map(v=>v+"scale.wav"),
  "pop.wav"
].flat();
export const NOTE_INFO = ["00000","10000","01000","00100","00010","00001","10010","01010","00110","10001","01001","00101","10011","01011","00111","00011","00000"];

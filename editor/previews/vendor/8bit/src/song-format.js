export const SONG_FORMAT = "8-bit-music-maker";
export const SONG_VERSION = 1;
export const PAGE_COLUMNS = 32;
export const PAGE_ROWS = 24;
export const CELLS_PER_PAGE = PAGE_COLUMNS * PAGE_ROWS;
export const MAX_PAGES = 99;

export const NOTE_INFO = [
  "00000",
  "10000",
  "01000",
  "00100",
  "00010",
  "00001",
  "10010",
  "01010",
  "00110",
  "10001",
  "01001",
  "00101",
  "10011",
  "01011",
  "00111",
  "00011",
  "00000"
];

export function createEmptyPage() {
  return Array(CELLS_PER_PAGE).fill(0);
}

export function noteValueFromFlags(flags) {
  const key = flags.map(Boolean).map(value => value ? "1" : "0").join("");
  return NOTE_INFO.indexOf(key);
}

export function normalizeSong(data, fallbackName = "Untitled") {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("The song file must contain a JSON object.");
  }
  if (data.format !== SONG_FORMAT) {
    throw new Error(`Unsupported song format. Expected "${SONG_FORMAT}".`);
  }
  if (data.version !== SONG_VERSION) {
    throw new Error(`Unsupported song version: ${String(data.version)}.`);
  }
  if (!Number.isInteger(data.bpm) || data.bpm < 100 || data.bpm > 400) {
    throw new Error("BPM must be a whole number from 100 through 400.");
  }
  if (typeof data.loop !== "boolean") {
    throw new Error("The loop field must be true or false.");
  }
  if (!Array.isArray(data.pages) || data.pages.length < 1 || data.pages.length > MAX_PAGES) {
    throw new Error(`A song must contain between 1 and ${MAX_PAGES} pages.`);
  }

  const pages = data.pages.map((page, pageIndex) => {
    if (!Array.isArray(page) || page.length !== CELLS_PER_PAGE) {
      throw new Error(`Page ${pageIndex + 1} must contain exactly ${CELLS_PER_PAGE} note cells.`);
    }
    return page.map((value, cellIndex) => {
      if (!Number.isInteger(value) || value < 0 || value >= NOTE_INFO.length) {
        throw new Error(`Page ${pageIndex + 1}, cell ${cellIndex + 1} must be an integer from 0 through 15.`);
      }
      return value;
    });
  });

  const requestedName = typeof data.name === "string" ? data.name.trim() : "";
  const name = (requestedName || String(fallbackName || "Untitled").trim() || "Untitled").slice(0,120);
  return {
    format:SONG_FORMAT,
    version:SONG_VERSION,
    name,
    bpm:data.bpm,
    loop:data.loop,
    pages
  };
}


export function decodeScratchCode(code, songName = "Imported Scratch song") {
  if (typeof code !== "string" || !code.trim()) {
    throw new Error("Paste the complete Code.txt export from the original Scratch 8-Bit Music Maker.");
  }

  const normalizedCode = code.replace(/^\uFEFF/, "").trim().replace(/\s+/g, " ");
  const tokens = normalizedCode.split(" ");
  const pageTokenCount = tokens.length - 3;

  if (tokens.length < 3 || !/^\d+$/.test(tokens[0])) {
    throw new Error("The Scratch code is missing its BPM, loop setting, or checksum.");
  }

  const bpm = Number(tokens[0]);
  if (!Number.isInteger(bpm) || bpm < 100 || bpm > 400) {
    throw new Error("The Scratch code BPM must be a whole number from 100 through 400.");
  }

  if (tokens[1] !== "0" && tokens[1] !== "1") {
    throw new Error("The Scratch code loop setting must be 0 or 1.");
  }

  if (!/^\d{1,6}$/.test(tokens[2])) {
    throw new Error("The Scratch code checksum is invalid.");
  }

  if (pageTokenCount < CELLS_PER_PAGE || pageTokenCount % CELLS_PER_PAGE !== 0) {
    throw new Error("The Scratch code must contain one or more complete 768-note pages.");
  }

  const pageCount = pageTokenCount / CELLS_PER_PAGE;
  if (pageCount > MAX_PAGES) {
    throw new Error("The Scratch code contains too many pages; the maximum is " + MAX_PAGES + ".");
  }

  const noteTokens = tokens.slice(3);
  const pages = [];
  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    const pageTokens = noteTokens.slice(
      pageIndex * CELLS_PER_PAGE,
      (pageIndex + 1) * CELLS_PER_PAGE
    );
    const page = pageTokens.map((token, cellIndex) => {
      if (!/^\d{2}$/.test(token)) {
        throw new Error("Page " + (pageIndex + 1) + ", note " + (cellIndex + 1) +
          " is not a two-digit Scratch note value.");
      }
      const value = Number(token);
      if (value >= NOTE_INFO.length) {
        throw new Error("Page " + (pageIndex + 1) + ", note " + (cellIndex + 1) +
          " has an unsupported note value: " + token + ".");
      }
      return value;
    });
    pages.push(page);
  }

  const checksumInput = [tokens[0], tokens[1], ...noteTokens].join(" ");
  let checksum = 0;
  for (let index = 0; index < checksumInput.length; index += 1) {
    const character = checksumInput[index];
    const value = character === " " ? 43 : Number(character) + 1;
    checksum += value * ((index + 1) % 11 + 1);
  }
  checksum %= 1000000;

  if (checksum !== Number(tokens[2])) {
    throw new Error("The Scratch code checksum does not match. Check that the entire Code.txt file was pasted.");
  }

  return normalizeSong({
    format: SONG_FORMAT,
    version: SONG_VERSION,
    name: songName,
    bpm,
    loop: tokens[1] === "1",
    pages
  }, songName);
}

export function createSong(name, bpm, loop, pages) {
  return normalizeSong({
    format:SONG_FORMAT,
    version:SONG_VERSION,
    name,
    bpm,
    loop,
    pages
  });
}

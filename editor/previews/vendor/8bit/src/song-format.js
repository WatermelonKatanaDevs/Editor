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
    throw new Error("Paste the code exported by the original Scratch 8-Bit Music Maker.");
  }

  const tokens = code.replace(/^\uFEFF/, "").trim().split(/\s+/);
  let headerIndex = -1;

  // The original Scratch importer skips leading list entries until it finds
  // a valid BPM, loop flag, and checksum triple.
  for (let index = 0; index < tokens.length - 2; index += 1) {
    const bpmToken = tokens[index];
    const loopToken = tokens[index + 1];
    const checksumToken = tokens[index + 2];
    const bpm = Number(bpmToken);
    const checksum = Number(checksumToken);

    if (/^\d+$/.test(bpmToken) &&
        Number.isInteger(bpm) && bpm >= 100 && bpm <= 400 &&
        (loopToken === "0" || loopToken === "1") &&
        /^\d{1,6}$/.test(checksumToken) &&
        Number.isInteger(checksum) && checksum >= 0 && checksum < 1000000) {
      headerIndex = index;
      break;
    }
  }

  if (headerIndex < 0) {
    throw new Error("The Scratch code is missing a valid BPM, loop setting, or checksum.");
  }

  const bpmToken = tokens[headerIndex];
  const loopToken = tokens[headerIndex + 1];
  const checksumToken = tokens[headerIndex + 2];
  const noteTokens = tokens.slice(headerIndex + 3);

  if (!noteTokens.length || noteTokens.length % CELLS_PER_PAGE !== 0) {
    throw new Error("The Scratch code must contain one or more complete 768-note pages.");
  }

  const pageCount = noteTokens.length / CELLS_PER_PAGE;
  if (pageCount > MAX_PAGES) {
    throw new Error("The Scratch code contains too many pages. The maximum is " + MAX_PAGES + ".");
  }

  const pages = [];
  const pageStrings = [];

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
    pageStrings.push(pageTokens.join(" "));
  }

  // Scratch calculates its checksum over the Code list after removing the
  // checksum entry. List items are joined with one space for this calculation.
  const checksumInput = [bpmToken, loopToken, ...pageStrings].join(" ");
  let checksum = 0;

  for (let index = 0; index < checksumInput.length; index += 1) {
    const character = checksumInput[index];
    const value = character === " " ? 43 : Number(character) + 1;
    checksum += value * ((index + 1) % 11 + 1);
  }

  checksum %= 1000000;
  if (checksum !== Number(checksumToken)) {
    throw new Error("The Scratch code checksum does not match. Make sure the complete code was pasted.");
  }

  return normalizeSong({
    format: SONG_FORMAT,
    version: SONG_VERSION,
    name: songName,
    bpm: Number(bpmToken),
    loop: loopToken === "1",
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

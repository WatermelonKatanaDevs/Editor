# 8BMM song format

The 8-Bit Music Maker exports songs with the `.8bmm` extension. The file contents are versioned JSON, so they remain human-readable and can be edited with a text editor. The importer also accepts legacy `.json` song files. Bundled samples remain JSON files.

## Example

```json
{
  "format": "8-bit-music-maker",
  "version": 1,
  "name": "Untitled",
  "bpm": 150,
  "loop": false,
  "pages": [
    [0, 0, 0]
  ]
}
```

The page above is abbreviated for readability. Every actual page must contain exactly **768 integer values**.

## Fields

| Field | Type | Rules |
|---|---|---|
| `format` | string | Must be `8-bit-music-maker`. |
| `version` | integer | Currently `1`. |
| `name` | string | Optional display name; defaults to the filename or `Untitled`. |
| `bpm` | integer | From 100 through 400, inclusive. |
| `loop` | boolean | `true` enables looping; `false` disables it. |
| `pages` | array of arrays | One to 99 pages. |
| Each page | array of integers | Exactly 768 values, each from 0 through 16. |

## Note values

Each non-zero note value selects one or more of five audio components. The five positions in the following flags are, in order, the 12.5% pulse waveform, 25% pulse waveform, 50% pulse waveform, triangle waveform, and noise waveform.

| Value | Components |
|---:|---|
| 0 | Empty |
| 1 | 12.5% |
| 2 | 25% |
| 3 | 50% |
| 4 | Triangle |
| 5 | Noise |
| 6–8 | 12.5%, 25%, or 50% plus triangle |
| 9–11 | 12.5%, 25%, or 50% plus noise |
| 12–14 | 12.5%, 25%, or 50% plus triangle and noise |
| 15 | Triangle plus noise |
| 16 | Blank (transparent note costume) |

Noise notes are only playable in the lower 16 rows, matching the original editor's restrictions.

The page arrays preserve the editor's existing row-major cell order. The importer validates the entire file before replacing the current song, so malformed input cannot partially change the open song.

## Bundled samples

The original sample songs have been migrated from the recovered project into standalone JSON files:

- `samples/sample-01.json`
- `samples/sample-02.json`
- `samples/sample-03.json`
- `samples/sample-04.json`
- `samples/sans.json`

Their note values, page order, BPM, and loop settings are preserved.

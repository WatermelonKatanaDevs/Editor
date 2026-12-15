# 8-Bit Music Maker (vendored)

The native JavaScript 8-Bit Music Maker application is bundled locally for the WatermelonKatana Editor's WAV preview.

The source and media are vendored from DragonFireGames/8-bit-music-maker. All runtime paths are relative to this directory; the preview does not depend on a separate deployment, repository request, or CDN.

The host integration is a same-origin iframe bridge. Each WAV's editable song is stored as a hidden `.wav.8bmm` sidecar.

(function () {
  const CHANNEL = 'watermelonkatana-8bit-preview';
  const APP_URL = 'https://dragonfiregames.github.io/8-bit-music-maker/';

  function fileName(file) {
    return String(file?.name || String(file?.path || 'audio.wav').split('/').pop() || 'audio.wav');
  }

  function toBytes(value) {
    if (value == null) throw new Error('The selected WAV file is empty.');
    if (value instanceof Uint8Array) return new Uint8Array(value);
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset || 0, value.byteLength);
    if (Array.isArray(value)) return Uint8Array.from(value);
    if (typeof value === 'string') {
      const bytes = new Uint8Array(value.length);
      for (let i = 0; i < value.length; i++) bytes[i] = value.charCodeAt(i) & 255;
      return bytes;
    }
    throw new TypeError('The Editor returned an unsupported WAV data format.');
  }

  function hasAudioData(parsed) {
    return (parsed?.chunks || []).some(chunk => chunk.id === 'data' && chunk.data?.length > 0);
  }

  async function create(ctx) {
    const sidecarPath = ctx.file.path + '.8bmm';
    const initialWavBytes = toBytes(ctx.readBinary());
    let sourceTags;
    let parsedWav;
    try {
      parsedWav = window.EditorAudioTags.parseWav(initialWavBytes);
      sourceTags = window.EditorAudioTags.read(initialWavBytes, 'wav');
    } catch (error) {
      throw new Error('8-Bit can only edit valid RIFF/WAVE files: ' + (error?.message || error));
    }

    const hadProjectOnOpen = ctx.exists(sidecarPath);
    const originalProjectText = hadProjectOnOpen ? ctx.readText(sidecarPath) : '';
    let projectData = null;
    if (hadProjectOnOpen) {
      try {
        projectData = JSON.parse(originalProjectText);
      } catch (error) {
        throw new Error('The paired 8-Bit project is not valid JSON: ' + (error?.message || error));
      }
    }

    const shell = document.createElement('div');
    shell.className = 'editor-8bit-shell';
    shell.style.cssText = 'position:relative;width:100%;height:100%;min-height:0;display:flex;overflow:hidden;background:#000;';

    const iframe = document.createElement('iframe');
    iframe.className = 'editor-8bit-frame';
    iframe.title = '8-Bit music editor';
    iframe.allow = 'autoplay';
    iframe.style.cssText = 'display:block;width:100%;height:100%;min-height:0;flex:1;border:0;background:#000;';

    const status = document.createElement('div');
    status.className = 'editor-8bit-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.style.cssText = 'position:absolute;right:12px;bottom:10px;z-index:20;max-width:75%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:5px 9px;border:1px solid #ffffff20;border-radius:5px;background:#151515d9;color:#ddd;font:12px/1.35 system-ui,sans-serif;pointer-events:none;';

    shell.append(iframe, status);
    ctx.host.appendChild(shell);

    const appOrigin = new URL(APP_URL).origin;
    let disposed = false;
    let ready = false;
    let loaded = false;
    let overwriteConfirmed = false;
    let hasProject = hadProjectOnOpen;
    let currentWavBytes = initialWavBytes;
    let currentTags = sourceTags;

    function setStatus(message, isError = false) {
      if (disposed) return;
      status.textContent = String(message || '');
      status.style.color = isError ? '#ff9b9b' : '#ddd';
    }

    function send(message) {
      if (disposed || !iframe.contentWindow) return;
      iframe.contentWindow.postMessage({ channel: CHANNEL, ...message }, appOrigin);
    }

    function reply(success, message, extra = {}) {
      send({
        type: 'save-result',
        success,
        message,
        ...extra
      });
    }

    async function saveProject(message) {
      if (!loaded) throw new Error('The 8-Bit editor has not finished loading its project.');
      const song = message.song;
      if (!song || typeof song !== 'object') throw new Error('The 8-Bit editor did not provide a valid song project.');

      const wavBytes = toBytes(message.wavBuffer);
      if (!wavBytes.length) throw new Error('The rendered WAV file is empty.');
      window.EditorAudioTags.parseWav(wavBytes);

      if (!hasProject && hasAudioData(parsedWav) && !overwriteConfirmed) {
        const accepted = window.confirm(
          'This WAV file already contains audio and does not have a paired .8bmm project. Saving from 8-Bit will replace the existing audio in "' +
          fileName(ctx.file) +
          '" while preserving its metadata. Continue?'
        );
        if (!accepted) {
          reply(false, 'Save cancelled. The original WAV was left unchanged.', { cancelled: true });
          return;
        }
        overwriteConfirmed = true;
      }

      const outputBytes = window.EditorAudioTags.preserveMetadata(wavBytes, currentTags, 'wav');
      if (!outputBytes?.length) throw new Error('Metadata preservation produced an empty WAV file.');

      const previousWavBytes = currentWavBytes;
      const previousProjectText = hasProject ? ctx.readText(sidecarPath) : null;
      let wavWritten = false;
      try {
        ctx.writeBinary(outputBytes, ctx.file.path);
        wavWritten = true;
        ctx.writeText(JSON.stringify(song, null, 2), sidecarPath);
      } catch (error) {
        if (wavWritten) {
          try {
            ctx.writeBinary(previousWavBytes, ctx.file.path);
          } catch (rollbackError) {
            throw new Error(
              (error?.message || error) +
              ' The WAV rollback also failed: ' +
              (rollbackError?.message || rollbackError)
            );
          }
        }
        if (previousProjectText !== null) {
          try { ctx.writeText(previousProjectText, sidecarPath); } catch (_) {}
        } else if (ctx.exists(sidecarPath)) {
          try {
            ctx.state.fs.deleteFileSync(sidecarPath);
            ctx.markDirty(sidecarPath);
          } catch (_) {}
        }
        throw error;
      }

      currentWavBytes = outputBytes;
      currentTags = window.EditorAudioTags.read(outputBytes, 'wav');
      parsedWav = window.EditorAudioTags.parseWav(outputBytes);
      hasProject = true;
      ctx.state.fileManager?.refresh?.();
      window.dispatchEvent(new CustomEvent('editor-audio-file-saved', {
        detail: { path: ctx.file.path, source: '8bit-edit' }
      }));
      setStatus('Saved ' + fileName(ctx.file) + ' and its .8bmm project.');
      reply(true, 'Saved WAV and 8-Bit project.');
    }

    function onMessage(event) {
      if (disposed || event.source !== iframe.contentWindow || event.origin !== appOrigin) return;
      const message = event.data;
      if (!message || message.channel !== CHANNEL) return;

      if (message.type === 'ready') {
        if (ready) return;
        ready = true;
        setStatus('Loading ' + fileName(ctx.file) + '…');
        send({
          type: 'load',
          fileName: fileName(ctx.file),
          hasProject,
          song: projectData
        });
        return;
      }

      if (message.type === 'loaded') {
        if (message.error) {
          loaded = false;
          setStatus('Could not load the paired 8-Bit project: ' + message.error, true);
          return;
        }
        loaded = true;
        setStatus(hasProject ? 'Loaded saved 8-Bit project.' : 'Ready · ' + fileName(ctx.file));
        return;
      }

      if (message.type === 'save') {
        setStatus('Saving WAV audio…');
        void saveProject(message).catch(error => {
          setStatus(error?.message || 'Could not save the 8-Bit project.', true);
          console.error('8-Bit preview could not save the WAV file:', error);
          reply(false, error?.message || 'Could not save the 8-Bit project.');
        });
      }
    }

    function onFrameError() {
      setStatus('The 8-Bit Music Maker could not be loaded.', true);
    }

    function cleanup() {
      if (disposed) return;
      disposed = true;
      window.removeEventListener('message', onMessage);
      iframe.removeEventListener('error', onFrameError);
      iframe.remove();
      shell.remove();
    }

    window.addEventListener('message', onMessage);
    iframe.addEventListener('error', onFrameError);
    iframe.src = APP_URL;
    ctx.addCleanup(cleanup);
  }

  const providers = window.EditorPreviewProviders = window.EditorPreviewProviders || [];
  const audioProvider = providers.find(provider => provider.id === 'audio');
  if (audioProvider) {
    audioProvider.views.push({
      id: 'audio-8bit',
      label: '8-Bit',
      priority: 85,
      match(file) {
        return /\.wav$/i.test(String(file?.name || file?.path || ''));
      },
      create
    });
  }
})();

(function() {
  function escapeMergeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
      '&':'&amp;',
      '<':'&lt;',
      '>':'&gt;',
      '"':'&quot;',
      "'":'&#39;'
    }[character]));
  }

  function parseMergeConflictBlocks(value) {
    const lines = String(value ?? '').split('\n');
    const blocks = [];
    let malformed = 0;
    for (let i = 0; i < lines.length; i++) {
      if (!/^<{7}(?:\s|$)/.test(lines[i])) continue;
      let separator = -1;
      let baseMarker = -1;
      let end = -1;
      for (let j = i + 1; j < lines.length; j++) {
        if (separator < 0 && /^\|{7}(?:\s|$)/.test(lines[j])) baseMarker = j;
        if (/^={7}$/.test(lines[j])) { separator = j; break; }
      }
      if (separator >= 0) {
        for (let j = separator + 1; j < lines.length; j++) {
          if (/^>{7}(?:\s|$)/.test(lines[j])) { end = j; break; }
        }
      }
      if (separator < 0 || end < 0) {
        malformed++;
        continue;
      }
      const currentEnd = baseMarker > i && baseMarker < separator ? baseMarker : separator;
      blocks.push({
        startLine:i,
        endLine:end,
        current:lines.slice(i + 1, currentEnd).join('\n'),
        base:baseMarker > i && baseMarker < separator ? lines.slice(baseMarker + 1, separator).join('\n') : null,
        incoming:lines.slice(separator + 1, end).join('\n')
      });
      i = end;
    }
    return {lines, blocks, malformed};
  }

  async function renderMergeConflictTab(ctx, g, tab, data) {
    const wrap = document.createElement('div');
    wrap.className = 'source-control-merge-tab';
    const path = String(data.path || 'Conflicting file');
    const escape = escapeMergeHtml;
    const sideLabel = (name, exists) => name + (exists ? '' : ' · deleted');
    wrap.innerHTML =
      '<div class="source-control-merge-toolbar">' +
        '<div class="source-control-merge-heading"><strong>Merge conflict</strong><span></span></div>' +
        '<div class="source-control-merge-toolbar-actions">' +
          '<button type="button" data-merge-delete-result>Delete Result</button>' +
          '<button type="button" data-merge-reload>Reload</button>' +
          '<button type="button" data-merge-save class="primary">Save &amp; Stage</button>' +
        '</div>' +
      '</div>' +
      '<div class="source-control-merge-file"><strong></strong><span></span></div>' +
      '<div class="source-control-merge-sources">' +
        '<section class="source-control-merge-source"><header>Base</header><pre data-merge-base></pre></section>' +
        '<section class="source-control-merge-source"><header>Current · ' + escape(data.branch || 'local') + '</header><pre data-merge-current></pre><button type="button" data-merge-file-side="current">Use Current File</button></section>' +
        '<section class="source-control-merge-source"><header>Incoming · ' + escape(data.target || 'remote') + '</header><pre data-merge-incoming></pre><button type="button" data-merge-file-side="incoming">Use Incoming File</button></section>' +
      '</div>' +
      '<div class="source-control-merge-conflicts"><div class="source-control-merge-section-heading"><strong>Conflicts in this file</strong><span data-merge-conflict-count></span></div><div data-merge-hunks class="source-control-merge-hunks"></div></div>' +
      '<div class="source-control-merge-result"><div class="source-control-merge-section-heading"><strong>Result · editable</strong><span data-merge-result-state></span></div><div data-merge-result-editor class="source-control-merge-result-editor"></div></div>' +
      '<div class="source-control-merge-footer"><span data-merge-status role="status"></span><span>Save &amp; Stage marks this file resolved; the merge is not committed until you choose Continue Merge.</span></div>';
    g.viewBody.appendChild(wrap);

    const fileHeading = wrap.querySelector('.source-control-merge-file strong');
    const fileSubheading = wrap.querySelector('.source-control-merge-file span');
    const baseView = wrap.querySelector('[data-merge-base]');
    const currentView = wrap.querySelector('[data-merge-current]');
    const incomingView = wrap.querySelector('[data-merge-incoming]');
    const hunkHost = wrap.querySelector('[data-merge-hunks]');
    const countLabel = wrap.querySelector('[data-merge-conflict-count]');
    const resultState = wrap.querySelector('[data-merge-result-state]');
    const resultHost = wrap.querySelector('[data-merge-result-editor]');
    const status = wrap.querySelector('[data-merge-status]');
    const saveButton = wrap.querySelector('[data-merge-save]');
    const reloadButton = wrap.querySelector('[data-merge-reload]');
    const saveLabel = saveButton.textContent;
    fileHeading.textContent = path;
    fileSubheading.textContent = 'Base → Current + Incoming · ' + String(data.branch || '') + ' ← ' + String(data.target || '');
    let disposed = false;
    let busy = false;
    let resolved = false;
    let binarySide = null;
    let resultDeleted = false;
    let monaco = null;
    let resultModel = null;
    let resultEditor = null;
    let resizeObserver = null;
    let contentSubscription = null;
    let currentData = {...data};
    let closeNotified = false;
    const notifyClose = () => {
      if (closeNotified) return;
      closeNotified = true;
      try { data.onClose?.(); } catch (error) { console.error('[Source Control] Closing merge editor', error); }
    };
    tab._mergeCleanup = notifyClose;
    const setStatus = (message, isError = false) => {
      status.textContent = message || '';
      status.classList.toggle('is-error', !!isError);
    };
    const setBusy = value => {
      busy = !!value;
      reloadButton.disabled = busy;
      saveButton.disabled = busy || resolved;
      saveButton.textContent = busy ? 'Saving…' : resolved ? 'Staged' : saveLabel;
      for (const button of wrap.querySelectorAll('[data-merge-file-side], [data-merge-hunk-action], [data-merge-delete-result]')) button.disabled = busy || resolved;
    };
    const toDisplayText = (text, exists) => !exists ? 'This version deletes the file.' : text == null ? 'Binary or non-text data · preview unavailable.' : String(text);
    const renderSource = () => {
      baseView.textContent = toDisplayText(currentData.baseText, currentData.baseExists);
      currentView.textContent = toDisplayText(currentData.currentText, currentData.currentExists);
      incomingView.textContent = toDisplayText(currentData.incomingText, currentData.incomingExists);
      wrap.querySelector('[data-merge-file-side="current"]').textContent = currentData.currentExists ? 'Use Current File' : 'Delete File (Current)';
      wrap.querySelector('[data-merge-file-side="incoming"]').textContent = currentData.incomingExists ? 'Use Incoming File' : 'Delete File (Incoming)';
      const baseButton = document.createElement('button');
      baseButton.type = 'button';
      baseButton.dataset.mergeFileSide = 'base';
      baseButton.textContent = currentData.baseExists ? 'Use Base File' : 'Delete File (Base)';
      let existingBaseButton = wrap.querySelector('[data-merge-file-side="base"]');
      if (!existingBaseButton) {
        existingBaseButton = baseButton;
        baseView.parentElement.appendChild(existingBaseButton);
      } else {
        existingBaseButton.textContent = baseButton.textContent;
      }
      existingBaseButton.hidden = !currentData.baseExists && !currentData.currentExists && !currentData.incomingExists;
      for (const button of wrap.querySelectorAll('[data-merge-file-side]')) button.disabled = busy || resolved;
    };
    const renderHunks = () => {
      if (!resultModel) return;
      const parsed = parseMergeConflictBlocks(resultModel.getValue());
      countLabel.textContent = parsed.blocks.length + ' remaining';
      resultState.textContent = resultDeleted ? 'File will be deleted' : parsed.malformed ? 'Malformed conflict marker' : parsed.blocks.length ? 'Resolve every conflict marker before staging' : 'No conflict markers';
      if (!parsed.blocks.length && !parsed.malformed) {
        hunkHost.innerHTML = '<div class="source-control-merge-no-conflicts">No conflict markers remain. Review the result, then save and stage it.</div>';
      } else {
        hunkHost.innerHTML = parsed.blocks.map((block, index) =>
          '<div class="source-control-merge-hunk"><div><strong>Conflict ' + (index + 1) + '</strong><span>Lines ' + (block.startLine + 1) + '–' + (block.endLine + 1) + '</span></div>' +
          '<div class="source-control-merge-hunk-actions">' +
            '<button type="button" data-merge-hunk-action="current" data-merge-hunk-index="' + index + '">Use Current</button>' +
            '<button type="button" data-merge-hunk-action="incoming" data-merge-hunk-index="' + index + '">Use Incoming</button>' +
            (block.base !== null ? '<button type="button" data-merge-hunk-action="base" data-merge-hunk-index="' + index + '">Use Base</button>' : '') +
            '<button type="button" data-merge-hunk-action="both" data-merge-hunk-index="' + index + '">Use Both</button>' +
          '</div></div>'
        ).join('') + (parsed.malformed ? '<div class="source-control-merge-malformed">' + parsed.malformed + ' incomplete conflict marker block(s) remain. Fix them manually before staging.</div>' : '');
        for (const button of hunkHost.querySelectorAll('button')) button.disabled = busy || resolved;
      }
      saveButton.disabled = busy || resolved || (!resultDeleted && (parsed.blocks.length > 0 || parsed.malformed > 0));
    };
    const setResult = (text, deleted = false) => {
      if (!resultModel) return;
      resultModel.setValue(String(text ?? ''));
      resultDeleted = !!deleted;
      resultEditor?.updateOptions({readOnly:resultDeleted});
      renderHunks();
    };
    const fileSideText = side => ({
      base:{text:currentData.baseText, exists:currentData.baseExists},
      current:{text:currentData.currentText, exists:currentData.currentExists},
      incoming:{text:currentData.incomingText, exists:currentData.incomingExists}
    }[side]);
    const completeResolution = async resolution => {
      if (busy || resolved || typeof data.onComplete !== 'function') return;
      setBusy(true);
      try {
        await data.onComplete(resolution);
        resolved = true;
        setStatus('Resolved and staged. You can close this tab or reopen the file to review it.');
        setBusy(false);
        renderHunks();
        saveButton.textContent = 'Staged';
        saveButton.disabled = true;
        for (const button of wrap.querySelectorAll('[data-merge-file-side], [data-merge-hunk-action], [data-merge-delete-result]')) button.disabled = true;
      } catch (error) {
        setBusy(false);
        setStatus(error?.message || String(error), true);
        renderHunks();
      }
    };

    try {
      if (currentData.binary) {
        wrap.classList.add('is-binary');
        hunkHost.innerHTML =
          '<div class="source-control-merge-binary"><strong>This file is binary or is not valid UTF-8.</strong><span>Text editing is unavailable. Choose one complete version to resolve the conflict.</span></div>';
        resultHost.innerHTML = '<div class="source-control-merge-binary-result">Binary result · choose a version above.</div>';
        renderSource();
        for (const button of wrap.querySelectorAll('[data-merge-file-side]')) {
          button.addEventListener('click', () => completeResolution({side:button.dataset.mergeFileSide}));
        }
        wrap.querySelector('[data-merge-delete-result]').addEventListener('click', () => completeResolution({deleted:true}));
        saveButton.hidden = true;
        reloadButton.addEventListener('click', async () => {
          if (busy || typeof data.onReload !== 'function') return;
          setBusy(true);
          try {
            currentData = {...currentData, ...await data.onReload()};
            renderSource();
            setStatus('Reloaded the current merge versions.');
          } catch (error) { setStatus(error?.message || String(error), true); }
          setBusy(false);
          renderSource();
        });
        return wrap;
      }

      monaco = await ctx.state.ensureMonaco();
      if (disposed || !wrap.isConnected) return wrap;
      renderSource();
      const language = window.EditorMonacoLanguage?.(path) || 'plaintext';
      const uri = monaco.Uri.parse('inmemory://watermelonkatana-merge-result/' + encodeURIComponent(path) + '-' + Math.random().toString(36).slice(2));
      resultModel = monaco.editor.createModel(String(currentData.resultText ?? ''), language, uri);
      resultDeleted = !currentData.resultExists;
      resultEditor = monaco.editor.create(resultHost, {
        model:resultModel,
        theme:window.EditorTheme?.id || 'vs-dark',
        readOnly:resultDeleted,
        domReadOnly:resultDeleted,
        minimap:{enabled:false},
        automaticLayout:true,
        scrollBeyondLastLine:false,
        wordWrap:'off',
        lineNumbers:'on',
        glyphMargin:false,
        folding:true,
        renderLineHighlight:'line',
        contextmenu:true,
        scrollbar:{vertical:'auto',horizontal:'auto',alwaysConsumeMouseWheel:false}
      });
      contentSubscription = resultModel.onDidChangeContent(() => {
        resultDeleted = false;
        renderHunks();
      });
      hunkHost.addEventListener('click', event => {
        const button = event.target.closest('[data-merge-hunk-action]');
        if (!button || busy || resolved) return;
        const parsed = parseMergeConflictBlocks(resultModel.getValue());
        const index = Number(button.dataset.mergeHunkIndex);
        const block = parsed.blocks[index];
        if (!block) return;
        const action = button.dataset.mergeHunkAction;
        const replacement = action === 'current' ? block.current
          : action === 'incoming' ? block.incoming
            : action === 'base' ? block.base
              : [block.current, block.incoming].filter(Boolean).join('\n');
        if (replacement == null) return;
        const lines = parsed.lines.slice();
        lines.splice(block.startLine, block.endLine - block.startLine + 1, ...String(replacement).split('\n'));
        setResult(lines.join('\n'));
      });
      wrap.querySelector('[data-merge-delete-result]').addEventListener('click', () => {
        if (busy || resolved) return;
        setResult('', true);
        setStatus('Result will delete this file. Save & Stage to confirm.');
      });
      for (const button of wrap.querySelectorAll('[data-merge-file-side]')) {
        button.addEventListener('click', () => {
          if (busy || resolved) return;
          const selected = fileSideText(button.dataset.mergeFileSide);
          if (!selected) return;
          setResult(selected.text || '', !selected.exists);
          setStatus(selected.exists ? 'Loaded that complete file version into Result.' : 'Result will delete this file.');
        });
      }
      wrap.querySelector('[data-merge-reload]').addEventListener('click', async () => {
        if (busy || typeof data.onReload !== 'function') return;
        setBusy(true);
        try {
          currentData = {...currentData, ...await data.onReload()};
          setResult(currentData.resultText || '', !currentData.resultExists);
          renderSource();
          setStatus('Reloaded the current merge result.');
        } catch (error) { setStatus(error?.message || String(error), true); }
        setBusy(false);
        renderSource();
        renderHunks();
      });
      saveButton.addEventListener('click', () => {
        if (resultDeleted) return void completeResolution({deleted:true});
        const parsed = parseMergeConflictBlocks(resultModel.getValue());
        if (parsed.blocks.length || parsed.malformed) {
          setStatus('Resolve every conflict marker before saving this file.', true);
          return;
        }
        void completeResolution({text:resultModel.getValue()});
      });
      const layout = () => {
        if (disposed || !wrap.isConnected || !resultEditor) return;
        const rect = resultHost.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) resultEditor.layout({width:Math.floor(rect.width),height:Math.floor(rect.height)});
      };
      resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(layout) : null;
      resizeObserver?.observe(resultHost);
      window.addEventListener('resize', layout);
      tab._mergeCleanup = () => {
        disposed = true;
        notifyClose();
        window.removeEventListener('resize', layout);
        try { resizeObserver?.disconnect(); } catch (_) {}
        try { contentSubscription?.dispose(); } catch (_) {}
        try { resultEditor?.dispose(); } catch (_) {}
        try { resultModel?.dispose(); } catch (_) {}
      };
      requestAnimationFrame(() => requestAnimationFrame(layout));
      renderHunks();
      setStatus('Choose versions per conflict or edit Result directly. Save & Stage when the markers are gone.');
    } catch (error) {
      const message = document.createElement('div');
      message.className = 'source-control-diff-error';
      message.textContent = error?.message || String(error);
      resultHost.appendChild(message);
    }
    return wrap;
  }

  window.EditorBuiltinFactories = window.EditorBuiltinFactories || {};
  window.EditorBuiltinFactories['source-control-diff'] = ctx => ({
    title: 'Diff Viewer',
    icon: '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M5 4h14v16H5zM8 8h3m-3 4h3m2-4h3m-3 4h3M8 16h3m2 0h3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    async render(g, tab) {
      const data = tab.diffData || {};
      if (data.mode === 'merge-conflict') return await renderMergeConflictTab(ctx, g, tab, data);
      const wrap = document.createElement('div');
      wrap.className = 'source-control-diff-tab';
      wrap.innerHTML = '<div class="source-control-diff-tab-head"><strong></strong><span>Read only</span></div><div class="source-control-diff-tab-editor"></div>';
      wrap.querySelector('strong').textContent = data.path || 'File diff';
      const status = wrap.querySelector('.source-control-diff-tab-head span');
      const host = wrap.querySelector('.source-control-diff-tab-editor');
      g.viewBody.appendChild(wrap);

      let disposed = false, editor = null, model = null, resizeObserver = null;
      const cleanup = () => {
        disposed = true;
        try { resizeObserver?.disconnect(); } catch (_) {}
        try { editor?.dispose(); } catch (_) {}
        try { model?.dispose(); } catch (_) {}
      };
      tab._diffCleanup = cleanup;
      const toBytes = value => {
        if (value instanceof Uint8Array) return value;
        if (value instanceof ArrayBuffer) return new Uint8Array(value);
        if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
        if (typeof value === 'string') {
          const bytes = new Uint8Array(value.length);
          for (let i = 0; i < value.length; i++) bytes[i] = value.charCodeAt(i) & 255;
          return bytes;
        }
        if (Array.isArray(value)) return Uint8Array.from(value);
        return new Uint8Array(value || []);
      };
      const decode = value => new TextDecoder('utf-8', {fatal:false}).decode(toBytes(value));
      const lineDiff = (before, after) => {
        const a = before.split('\n'), b = after.split('\n');
        const n = a.length, m = b.length;
        let prefix = 0;
        while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
        let suffix = 0;
        while (suffix < n-prefix && suffix < m-prefix && a[n-1-suffix] === b[m-1-suffix]) suffix++;
        const an = n-prefix-suffix, bm = m-prefix-suffix;
        const ops = [];
        for (let i=0;i<prefix;i++) ops.push({type:'equal',line:i});
        if (an * bm <= 4000000) {
          const width = bm + 1;
          const table = new Uint32Array((an + 1) * width);
          for (let i=an-1;i>=0;i--) {
            for (let j=bm-1;j>=0;j--) {
              table[i*width+j] = a[prefix+i] === b[prefix+j]
                ? table[(i+1)*width+j+1] + 1
                : Math.max(table[(i+1)*width+j], table[i*width+j+1]);
            }
          }
          let i=0,j=0;
          while (i<an || j<bm) {
            if (i<an && j<bm && a[prefix+i] === b[prefix+j]) {
              ops.push({type:'equal',line:prefix+j}); i++; j++;
            } else if (j<bm && (i===an || table[i*width+j+1] >= table[(i+1)*width+j])) {
              ops.push({type:'add',line:prefix+j}); j++;
            } else {
              ops.push({type:'remove',text:a[prefix+i]}); i++;
            }
          }
        } else {
          for (let i=0;i<an;i++) ops.push({type:'remove',text:a[prefix+i]});
          for (let j=0;j<bm;j++) ops.push({type:'add',line:prefix+j});
        }
        for (let i=suffix;i>0;i--) ops.push({type:'equal',line:m-i});
        return ops;
      };
      try {
        if (data.ready && typeof data.ready.then === 'function') {
          status.textContent = 'Loading diff…';
          await data.ready;
          if (disposed || !host.isConnected) return wrap;
          if (data.loadError) throw new Error(data.loadError);
        }
        let bytes = data.newBytes || new Uint8Array();
        let oldText = '';
        if (data.type === 'deleted') {
          if (!data.oldSha) throw new Error('The previous GitHub version could not be matched to this file.');
          bytes = await window.GitHubService.readBlob(data.owner, data.repo, data.oldSha);
        } else if (ctx.state.fs?.readFileSync && (data.fsPath || data.path)) {
          const liveBytes = ctx.state.fs.readFileSync(data.fsPath || data.path, 'binary');
          if (liveBytes != null) bytes = liveBytes;
        }
        if (data.type === 'modified' && data.oldSha) {
          const previousBytes = await window.GitHubService.readBlob(data.owner, data.repo, data.oldSha);
          oldText = decode(previousBytes).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        }
        if (disposed || !host.isConnected) return wrap;

        let content = decode(bytes).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        if (typeof data.localBeforeText === 'string') {
          oldText = data.localBeforeText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
          content = (data.type === 'deleted' ? oldText : String(data.localAfterText || '')).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        }
        if (content.includes('\0') || oldText.includes('\0')) throw new Error('This file appears to be binary and cannot be shown as text.');
        const monaco = await ctx.state.ensureMonaco();
        if (disposed || !host.isConnected) return wrap;
        if (typeof data.localDiffText === 'string') {
          const uri = monaco.Uri.parse('inmemory://watermelonkatana-diff/' + encodeURIComponent(data.path || 'file') + '-' + Math.random().toString(36).slice(2) + '.patch');
          model = monaco.editor.createModel(data.localDiffText, 'diff', uri);
          editor = monaco.editor.create(host, {
            model,
            theme:window.EditorTheme?.id || 'vs-dark',
            readOnly:true,
            domReadOnly:true,
            minimap:{enabled:false},
            automaticLayout:true,
            scrollBeyondLastLine:false,
            wordWrap:'off',
            lineNumbers:'on',
            glyphMargin:false,
            folding:true,
            renderLineHighlight:'none',
            contextmenu:false,
            scrollbar:{vertical:'auto',horizontal:'auto',alwaysConsumeMouseWheel:false}
          });
          status.textContent = data.diffSource || 'Git patch · read only';
          return wrap;
        }
        const language = window.EditorMonacoLanguage?.(data.path) || 'plaintext';
        const uri = monaco.Uri.parse('inmemory://watermelonkatana-source-view/' + encodeURIComponent(data.path || 'file') + '-' + Math.random().toString(36).slice(2));
        model = monaco.editor.createModel(content, language, uri);
        editor = monaco.editor.create(host, {
          model,
          theme:window.EditorTheme?.id || 'vs-dark',
          readOnly:true,
          domReadOnly:true,
          minimap:{enabled:false},
          automaticLayout:true,
          scrollBeyondLastLine:false,
          wordWrap:'off',
          lineNumbers:'on',
          glyphMargin:false,
          folding:true,
          renderLineHighlight:'none',
          contextmenu:false,
          scrollbar:{vertical:'auto',horizontal:'auto',alwaysConsumeMouseWheel:false}
        });

        const ops = data.type === 'added'
          ? content.split('\n').map((_, line) => ({type:'add',line}))
          : data.type === 'deleted'
            ? content.split('\n').map(text => ({type:'remove',text}))
            : data.type === 'modified'
              ? lineDiff(oldText, content)
              : [];
        const addedLines = ops.filter(op => op.type === 'add').map(op => op.line + 1);
        const removed = [];
        const unchangedRuns = [];
        let currentLine = 0;
        for (let i=0;i<ops.length;) {
          if (ops[i].type === 'remove') {
            const lines = [];
            while (i<ops.length && ops[i].type === 'remove') lines.push(ops[i++].text);
            removed.push({afterLineNumber:currentLine,lines});
            continue;
          }
          if (ops[i].type === 'equal') {
            const first = currentLine + 1;
            while (i<ops.length && ops[i].type === 'equal') { currentLine++; i++; }
            unchangedRuns.push({first,last:currentLine});
            continue;
          }
          if (ops[i].type === 'add') { currentLine++; i++; }
        }
        // Keep a little context around each change and collapse the middle of
        // long unchanged stretches into a clickable-looking visual divider.
        const hiddenRanges = [];
        const collapsed = [];
        const contextLines = 3;
        const collapseThreshold = 12;
        for (const run of unchangedRuns) {
          const count = run.last - run.first + 1;
          if (count > collapseThreshold) {
            const start = run.first + contextLines;
            const end = run.last - contextLines;
            if (end >= start) {
              hiddenRanges.push(new monaco.Range(start,1,end,1));
              collapsed.push({afterLineNumber:start-1,count:end-start+1});
            }
          }
        }
        if (hiddenRanges.length) editor.setHiddenAreas(hiddenRanges);
        const decorations = addedLines.map(line => ({
          range:new monaco.Range(line,1,line,1),
          options:{isWholeLine:true,className:'source-control-monaco-added',linesDecorationsClassName:'source-control-monaco-added-gutter'}
        }));
        editor.deltaDecorations([], decorations);
        if (removed.length || collapsed.length) {
          editor.changeViewZones(accessor => {
            for (const block of removed) {
              const node = document.createElement('div');
              node.className = 'source-control-monaco-removed-zone';
              for (const text of block.lines) {
                const row = document.createElement('div');
                row.className = 'source-control-monaco-removed-line';
                row.textContent = text || ' ';
                node.appendChild(row);
              }
              accessor.addZone({
                afterLineNumber:block.afterLineNumber,
                heightInLines:block.lines.length,
                domNode:node,
                suppressMouseDown:true
              });
            }
            for (const block of collapsed) {
              const node = document.createElement('div');
              node.className = 'source-control-monaco-collapse-zone';
              node.textContent = '··· ' + block.count + ' unchanged lines ···';
              // Keep the separator self-styled: the viewer can be mounted
              // before the sidebar stylesheet finishes loading, and a missing
              // class rule otherwise leaves the view-zone content effectively
              // invisible.
              node.style.cssText = 'box-sizing:border-box;display:flex;align-items:center;justify-content:center;width:100%;height:22px;min-height:22px;padding:0 10px;overflow:hidden;background:#242424;border-top:1px solid #383838;border-bottom:1px solid #383838;color:#b0b0b0;font:11px/20px sans-serif;letter-spacing:.2px;white-space:nowrap;user-select:none;';
              accessor.addZone({
                afterLineNumber:block.afterLineNumber,
                heightInPx:22,
                domNode:node,
                suppressMouseDown:true
              });
            }
          });
        }
        const addedCount = ops.filter(op => op.type === 'add').length;
        const removedCount = ops.filter(op => op.type === 'remove').length;
        status.textContent = addedCount + ' added · ' + removedCount + ' removed · Read only';

        const layout = () => {
          if (disposed || !host.isConnected || !editor) return;
          const rect = host.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) editor.layout({width:Math.floor(rect.width),height:Math.floor(rect.height)});
        };
        resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(layout) : null;
        resizeObserver?.observe(host);
        window.addEventListener('resize', layout);
        const previousCleanup = tab._diffCleanup;
        tab._diffCleanup = () => { window.removeEventListener('resize',layout); previousCleanup(); };
        requestAnimationFrame(() => requestAnimationFrame(layout));
      } catch (error) {
        if (!disposed) {
          const message = document.createElement('div');
          message.className = 'source-control-diff-error';
          message.textContent = error?.message || String(error);
          host.appendChild(message);
        }
      }
      return wrap;
    },
    dispose(tab) { tab._mergeCleanup?.(); tab._diffCleanup?.(); }
  });
})();
(function() {
  const root = window.EditorSidebar = window.EditorSidebar || {};
  root.SourceControl = function(options) {
    const {tree, state, openDiffTab} = options;
    const github = window.GitHubService;
    const configKey = () => 'editor.github.project.' + encodeURIComponent(state.projectId || 'workspace');
    let repos = [];
    let branches = [];
    let selected = loadConfig();
    let refreshToken = 0;
    let sourceLoadToken = 0;
    let branchLoadToken = 0;
    let statusToken = 0;
    let historyToken = 0;
    let commitBusy = false;
    let currentDiffState = null;
    let selectionProjectId = null;
    let localGitMode = false;
    let localGitInstance = null;
    let localGitFilesystem = null;
    let localGitRepository = null;
    let localGitStatus = null;
    let localGitPushStatus = null;
    let localGitMergeState = null;
    let localGitMergeStateFilesystem = null;
    const activeMergeEditorCounts = new Map();
    function getActiveMergeEditorCounts(filesystem = state.fs) {
      if (!filesystem) return new Map();
      let counts = activeMergeEditorCounts.get(filesystem);
      if (!counts) {
        counts = new Map();
        activeMergeEditorCounts.set(filesystem, counts);
      }
      return counts;
    }
    function getLocalGit() {
      if (!state.fs) throw new Error('No workspace filesystem is open.');
      if (typeof window.LocalGitService !== 'function') throw new Error('Local Git support has not loaded.');
      if (!localGitInstance || localGitFilesystem !== state.fs) {
        localGitFilesystem = state.fs;
        localGitInstance = new window.LocalGitService(state.fs, {onWrite:() => state.markDirty?.('.git')});
      }
      return localGitInstance;
    }
    async function detectLocalRepository() {
      if (!state.fs) return null;
      return await getLocalGit().detect('/');
    }
    async function openLocalSourceControl() {
      const token = ++sourceLoadToken;
      const preferLocal = !!state.fs?.supportsLocalGit && !state.gitRemote?.provider;
      const hasRemoteSubmodules = state.gitRemote?.provider === 'github' && (state.gitSubmodules || []).some(module => !module.removed);
      localGitMode = !hasRemoteSubmodules && (preferLocal || !!localGitRepository?.isRepository || !github?.isSignedIn?.());
      if (!localGitMode) syncSelection();

      // Paint the sidebar before doing any Git or GitHub work. Remote projects
      // used to wait for local-repository detection before rendering anything.
      renderShell();
      if (localGitMode && !localGitRepository?.isRepository) showStatus('Checking the selected folder for a Git repository…');

      try {
        localGitRepository = await detectLocalRepository();
        if (token !== sourceLoadToken) return;
        const detectedLocalMode = !hasRemoteSubmodules && (!!localGitRepository?.isRepository || preferLocal || !github?.isSignedIn?.());
        if (detectedLocalMode !== localGitMode) {
          localGitMode = detectedLocalMode;
          if (!localGitMode) syncSelection();
          renderShell();
        } else if (localGitMode) renderLocalShell();

        if (localGitMode) {
          if (localGitRepository?.isRepository) {
            showStatus('Loading repository status…');
            void refreshLocalStatus().then(() => loadLocalHistory());
          } else clearStatus();
          return;
        }
        if (github?.isSignedIn?.()) void loadRemoteData(false);
      } catch (error) {
        if (token !== sourceLoadToken) return;
        localGitMode = !hasRemoteSubmodules && (preferLocal || !!localGitRepository?.isRepository || !github?.isSignedIn?.());
        renderShell();
        showStatus(error?.message || String(error), true);
      }
    }
    function esc(value) { return String(value ?? '').replace(/[&<>\"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;','\\':'&#39;'}[ch])); }
    function validateGitHubRepositoryName(value) {
      const name = String(value || '').trim();
      if (!name) throw new Error('Enter a repository name.');
      if (name.length > 100) throw new Error('Repository names must be 100 characters or fewer.');
      if (!/^[A-Za-z0-9._-]+$/.test(name) || name === '.' || name === '..') {
        throw new Error('Use only letters, numbers, periods, underscores, and hyphens.');
      }
      return name;
    }
    function loadConfig() {
      try { const value = JSON.parse(localStorage.getItem(configKey()) || 'null'); if (value?.owner && value?.repo) return {...value}; } catch (_) {}
      return {owner:'', repo:'', branch:'main'};
    }
    function saveConfig() { try { localStorage.setItem(configKey(), JSON.stringify(selected)); } catch (_) {} }
    function syncSelection() {
      const currentProjectId = String(state.projectId || 'workspace');
      if (selectionProjectId === currentProjectId) return;
      selectionProjectId = currentProjectId;
      const remote = state.gitRemote?.provider === 'github' ? state.gitRemote : null;
      if (remote?.owner && remote?.repo) {
        selected = {owner:String(remote.owner), repo:String(remote.repo), branch:String(remote.branch || 'main')};
        saveConfig();
        branches = [];
        return;
      }
      const id = String(state.projectId || '');
      const match = id.match(/^github:([^/]+)\/([^@]+)@(.+)$/);
      if (match) {
        selected = {owner:match[1], repo:match[2], branch:match[3] || 'main'};
        saveConfig();
        branches = [];
        return;
      }
      selected = loadConfig();
      if (selected.owner && selected.repo) {
        state.gitRemote = {provider:'github', owner:String(selected.owner), repo:String(selected.repo), branch:String(selected.branch || 'main')};
        state.deploymentSettings = {...(state.deploymentSettings || {}), branch: state.deploymentSettings?.branch || String(selected.branch || 'main')};
        try { state.saveProjectMetadata?.(); } catch (_) {}
      }
    }
    function show() { void openLocalSourceControl().catch(error => { renderShell(); showStatus(error?.message || String(error), true); }); }
    function isLocalProject() { return !state.gitRemote?.provider; }
    function setLocalGitRemote(owner, repo, branch = 'main') {
      state.gitSubmodules = [];
      state.gitRemote = {provider:'github', owner:String(owner), repo:String(repo), branch:String(branch || 'main')};
      try { state.saveProjectMetadata?.(); } catch (_) {}
      selected = {owner:String(owner), repo:String(repo), branch:String(branch || 'main')};
      selectionProjectId = String(state.projectId || 'workspace');
      saveConfig();
    }

    function renderLocalShell() {
      tree.classList.remove('activity-collapsed');
      const persistent = !!state.fs?.isPersistentDirectory;
      const localGitAvailable = !!state.fs?.supportsLocalGit;
      const hasRepository = !!localGitRepository?.isRepository;
      const connectedRemote = state.gitRemote?.provider === 'github' ? state.gitRemote : null;
      const changes = localGitStatus?.changes || [];
      const mergeState = localGitMergeStateFilesystem === state.fs ? localGitMergeState : null;
      const mergeInProgress = !!mergeState;
      const mergeReady = mergeState?.phase === 'conflicted';
      const conflictPaths = mergeState?.conflictPaths || [];
      const resolvedPaths = new Set(mergeState?.resolvedPaths || []);
      const unresolvedCount = conflictPaths.filter(path => !resolvedPaths.has(path)).length;
      const openMergeEditorCount = Array.from(getActiveMergeEditorCounts().values()).reduce((total, count) => total + count, 0);
      const staged = changes.filter(change => change.staged);
      const unstaged = changes.filter(change => change.unstaged);
      const hasPendingPush = !!connectedRemote && !!localGitPushStatus?.ahead;
      const remoteFetchMatches = !!connectedRemote && !!localGitPushStatus?.lastFetchAt && localGitPushStatus?.lastFetchBranch === String(connectedRemote.branch || 'main');
      const remoteFetchComplete = !!remoteFetchMatches && !!localGitPushStatus.lastFetch && localGitPushStatus.lastFetchComplete === localGitPushStatus.lastFetch;
      const remoteFetchStatus = !connectedRemote ? '' : !remoteFetchMatches
        ? 'Remote not fetched yet'
        : !localGitPushStatus.lastFetch
          ? 'Remote branch is empty'
          : !remoteFetchComplete
            ? 'Remote objects not downloaded yet'
            : localGitPushStatus.lastFetchShallow === 'true'
              ? 'Fetched origin; history is still shallow'
              : localGitPushStatus.lastPush && localGitPushStatus.lastFetch !== localGitPushStatus.lastPush
                ? 'Fetched remote differs from last push'
                : 'Fetched origin at ' + localGitPushStatus.lastFetch.slice(0, 7);
      const localIdentity = (() => { try { return JSON.parse(localStorage.getItem('editor.localGit.identity') || '{}'); } catch (_) { return {}; } })();
      const hasLocalIdentity = !!String(localIdentity.name || '').trim() && !!String(localIdentity.email || '').trim();
      const commitDisabled = mergeInProgress || commitBusy || (staged.length > 0 && !hasLocalIdentity) || (connectedRemote ? (!staged.length && !hasPendingPush) : !staged.length);
      const commitLabel = connectedRemote ? (hasPendingPush && !staged.length ? 'Push' : 'Commit & Push') : 'Commit';
      const renderChange = (change, area) => {
        const type = area === 'staged'
          ? (change.head === 0 ? 'added' : change.stage === 0 ? 'deleted' : 'modified')
          : (change.stage === 0 ? 'added' : change.workdir === 0 ? 'deleted' : 'modified');
        const label = type === 'added' ? 'A' : type === 'deleted' ? 'D' : 'M';
        const action = area === 'staged' ? 'unstage' : 'stage';
        const actionLabel = area === 'staged' ? 'Unstage' : 'Stage';
        return '<div class="source-control-change source-control-local-change"><span class="source-control-change-type source-' + type + '">' + label + '</span><button type="button" class="source-control-change-open" data-local-diff="' + esc(change.path) + '" title="View changes in ' + esc(change.path) + '"><span>' + esc(change.path) + '</span><span class="source-control-diff-indicator">Diff</span></button><button type="button" class="source-control-local-action" data-local-action="' + action + '" data-local-path="' + esc(change.path) + '">' + actionLabel + '</button></div>';
      };
      const mergeSection = mergeInProgress
        ? '<section class="source-control-section source-control-merge-section"><div class="source-control-section-title">Merge in progress</div>' +
          '<div class="source-control-merge-sidebar-summary"><strong>' + esc(mergeState.branch) + ' ← ' + esc(mergeState.targetName || mergeState.target) + '</strong><span>' + unresolvedCount + ' unresolved · ' + (conflictPaths.length - unresolvedCount) + ' resolved</span><p>' + (mergeReady ? 'Resolve each conflicting file in the Merge Editor. Files merged automatically are already included in the merge result.' : 'Merge preparation was interrupted. Abort this merge to restore the workspace before starting again.') + '</p></div>' +
          '<div class="source-control-merge-sidebar-files">' + conflictPaths.map(path =>
            '<button type="button" data-local-merge-conflict data-local-path="' + esc(path) + '"' + (mergeReady ? '' : ' disabled') + ' class="source-control-merge-sidebar-file' + (resolvedPaths.has(path) ? ' is-resolved' : '') + '"><span class="source-control-merge-file-status">' + (resolvedPaths.has(path) ? '✓' : '!') + '</span><span>' + esc(path) + '</span><span>' + (resolvedPaths.has(path) ? 'Review' : 'Resolve') + '</span></button>'
          ).join('') + '</div>' +
          '<label class="source-control-merge-message-label">Merge commit message<textarea data-local-merge-message rows="2">' + esc(mergeState.message || ('Merge ' + (mergeState.targetName || mergeState.target) + ' into ' + mergeState.branch)) + '</textarea></label>' +
          '<div class="source-control-merge-sidebar-actions"><span data-local-merge-status>' + (unresolvedCount ? unresolvedCount + ' file(s) still need resolution' : openMergeEditorCount ? 'Close open Merge Editor tabs to continue' : 'All conflicts resolved · ready to continue') + '</span><div><button type="button" data-local-merge-abort' + (openMergeEditorCount ? ' disabled' : '') + '>Abort Merge</button><button type="button" data-local-merge-continue class="primary"' + (!mergeReady || unresolvedCount || openMergeEditorCount ? ' disabled' : '') + '>Continue Merge</button></div></div>' +
        '</section>'
        : '';
      const defaultRepositoryName = String(state.projectName || 'workspace').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'workspace';
      const publishPanel = github?.isSignedIn?.()
        ? '<form class="source-control-create-panel source-control-repository-create-form" data-local-publish-form hidden>' +
            '<div class="source-control-create-heading"><strong>New GitHub repository</strong><span>Publish the current workspace and its local Git history to GitHub.</span></div>' +
            '<label>Repository name<input data-local-publish-name type="text" value="' + esc(defaultRepositoryName) + '" placeholder="my-game" maxlength="100" required spellcheck="false" autocomplete="off"></label>' +
            '<label>Description<textarea data-local-publish-description rows="3" maxlength="350" placeholder="What is this repository for?"></textarea></label>' +
            '<label>Visibility<select data-local-publish-visibility><option value="public">Public — anyone can view</option><option value="private">Private — only you and collaborators</option></select></label>' +
            '<div class="source-control-create-actions"><button type="button" data-local-publish-cancel>Cancel</button><button type="submit" data-local-publish-confirm class="primary">Publish Workspace</button></div>' +
            '<div class="source-control-create-error" data-local-publish-error role="alert" hidden></div>' +
          '</form>'
        : '';
      tree.innerHTML = '<div class="source-control-sidebar">' +
        '<div class="source-control-head"><div class="activity-sidebar-title">Source Control</div><button data-refresh title="Refresh">↻</button></div>' +
        '<section class="source-control-section"><div class="source-control-section-title">Local Repository</div>' +
        (hasRepository
          ? '<div class="source-control-local-repo"><strong>' + esc(state.projectName || 'Workspace') + '</strong><span>Branch: ' + esc(localGitRepository.branch || 'HEAD') + '</span>' + (connectedRemote ? '<span>GitHub: ' + esc(connectedRemote.owner + '/' + connectedRemote.repo) + '</span><span>' + (hasPendingPush ? 'Local commit ready to push' : 'Tracking ' + esc(connectedRemote.branch || 'main')) + '</span><span class="source-control-local-remote-status">' + esc(remoteFetchStatus) + '</span>' : '<span>' + (persistent ? 'Stored in the selected folder' : 'Stored in project ZIP; export the project to keep its Git history') + '</span>') + '</div><button type="button" class="source-control-local-identity' + (hasLocalIdentity ? ' assigned' : ' missing') + '" data-local-identity>' + (hasLocalIdentity ? 'Committing as ' + esc(localIdentity.name) + ' &lt;' + esc(localIdentity.email) + '&gt; · Edit in Profile' : 'Please assign local identity · Open Profile') + '</button><div class="source-control-local-branch"><select data-local-branch aria-label="Switch branch"' + (mergeInProgress ? ' disabled' : '') + '></select><button type="button" data-local-branch-create' + (!localGitRepository.head || mergeInProgress ? ' disabled' : '') + '>New Branch</button><button type="button" data-local-branch-delete' + (!localGitRepository.head || mergeInProgress ? ' disabled' : '') + '>Delete</button></div>'
          : localGitAvailable
            ? '<div class="source-control-local-hint">' + (persistent ? 'This folder is not being tracked by Git yet. Choose how to start source control.' : 'This project can keep Git history inside its virtual filesystem. Export the project as a ZIP to carry that history with it.') + '</div><div class="source-control-local-setup"><button type="button" class="source-control-create-repo" data-local-init>Initialize Local Git</button>' + (github?.isSignedIn?.() ? '<button type="button" class="source-control-create-repo" data-local-publish>Create GitHub Repository</button>' + publishPanel : '<button type="button" class="source-control-create-repo" data-local-github-signin>Sign in to create GitHub repository</button>') + '</div>'
            : '<div class="source-control-local-hint">Local Git is unavailable for this read-only project source.</div>') +
        '</section>' +
        (hasRepository && connectedRemote ? '<section class="source-control-section"><div class="source-control-local-remote-actions"><button type="button" class="source-control-local-fetch" data-local-fetch' + (mergeInProgress ? ' disabled' : '') + ' title="Download remote commits and objects without changing workspace files">Fetch</button><button type="button" class="source-control-local-pull" data-local-pull' + (localGitStatus?.clean && !mergeInProgress ? '' : ' disabled') + ' title="Fetch and fast-forward the current branch; refuses divergent histories and local changes">Pull (FF only)</button><button type="button" class="source-control-local-pull" data-local-merge' + (localGitStatus?.clean && localGitRepository?.head && !mergeInProgress ? '' : ' disabled') + ' title="Merge the fetched origin branch; conflicting files open in the Merge Editor">Merge</button></div></section>' : '') +
        (!mergeInProgress && !connectedRemote && hasRepository && github?.isSignedIn?.() ? '<section class="source-control-section"><button type="button" class="source-control-create-repo" data-local-publish>Publish to GitHub</button>' + publishPanel + '</section>' : '') +
        (hasRepository
          ? (mergeInProgress ? mergeSection :
            '<section class="source-control-section"><div class="source-control-section-title">Changes</div>' +
            '<div class="source-control-local-bulk"><button type="button" data-local-stage-all ' + (unstaged.length ? '' : 'disabled') + '>Stage All</button><button type="button" data-local-unstage-all ' + (staged.length ? '' : 'disabled') + '>Unstage All</button></div>' +
            '<div class="source-control-local-group"><div class="source-control-local-group-title">Staged Changes <span>' + staged.length + '</span></div><div data-local-staged>' + (staged.length ? staged.map(change => renderChange(change, 'staged')).join('') : localGitStatus ? '<div class="source-control-clean">No staged changes</div>' : '<div class="source-control-loading">Checking repository status…</div>') + '</div></div>' +
            '<div class="source-control-local-group"><div class="source-control-local-group-title">Changes <span>' + unstaged.length + '</span></div><div data-local-unstaged>' + (unstaged.length ? unstaged.map(change => renderChange(change, 'unstaged')).join('') : localGitStatus ? '<div class="source-control-clean">No unstaged changes</div>' : '<div class="source-control-loading">Checking repository status…</div>') + '</div></div>' +
            '<textarea data-local-commit-message placeholder="Commit message" rows="3"></textarea><button class="source-control-commit" data-local-commit ' + (commitDisabled ? 'disabled' : '') + '>' + commitLabel + '</button></section>') +
            '<section class="source-control-section"><div class="source-control-section-title">History</div><div data-local-history class="source-control-history"><div class="source-control-loading">Loading commits…</div></div></section>'
          : '') +
        '<div data-status class="source-control-status"></div></div>';
      tree.querySelector('[data-refresh]')?.addEventListener('click', () => void openLocalSourceControl());
      tree.querySelectorAll('[data-local-merge-conflict]').forEach(button => button.addEventListener('click', () => {
        void openLocalMergeConflict(button.dataset.localPath);
      }));
      tree.querySelector('[data-local-merge-continue]')?.addEventListener('click', () => {
        const message = tree.querySelector('[data-local-merge-message]')?.value.trim() || '';
        void runLocalGitAction(['merge', '--continue', ...(message ? ['-m', message] : [])], 'Completed the merge.');
      });
      tree.querySelector('[data-local-merge-abort]')?.addEventListener('click', () => {
        if (!window.confirm('Abort this merge and restore the workspace to ' + String(mergeState?.currentHead || '').slice(0, 7) + '?')) return;
        void runLocalGitAction(['merge', '--abort'], 'Aborted the merge.');
      });
      tree.querySelector('[data-local-branch]')?.addEventListener('change', event => {
        const branch = event.currentTarget.value;
        if (branch && branch !== localGitRepository?.branch) void runLocalGitAction(['switch', branch], 'Switched to branch ' + branch + '.');
      });
      tree.querySelector('[data-local-branch-create]')?.addEventListener('click', () => {
        const name = window.prompt('New local branch name');
        if (name == null || !name.trim()) return;
        void runLocalGitAction(['switch', '-c', name.trim()], 'Created and switched to branch ' + name.trim() + '.');
      });
      void loadLocalBranches();
      tree.querySelector('[data-local-fetch]')?.addEventListener('click', () => {
        const remoteBranch = String(state.gitRemote?.branch || localGitRepository?.branch || 'main');
        void runLocalGitAction(['fetch', 'origin', remoteBranch], 'Fetched origin/' + remoteBranch + '.');
      });
      tree.querySelector('[data-local-pull]')?.addEventListener('click', () => {
        const remoteBranch = String(state.gitRemote?.branch || localGitRepository?.branch || 'main');
        void runLocalGitAction(['pull', '--ff-only', 'origin', remoteBranch], 'Pulled origin/' + remoteBranch + '.');
      });
      tree.querySelector('[data-local-merge]')?.addEventListener('click', () => {
        const remoteBranch = String(state.gitRemote?.branch || localGitRepository?.branch || 'main');
        void runLocalGitAction(['merge', 'refs/remotes/origin/' + remoteBranch], 'Merged origin/' + remoteBranch + '.');
      });
      tree.querySelector('[data-local-branch-delete]')?.addEventListener('click', () => {
        const branch = window.prompt('Name of local branch to delete');
        if (!branch || !branch.trim() || !window.confirm('Delete the local branch "' + branch.trim() + '"? Only fully merged branches can be deleted.')) return;
        void runLocalGitAction(['branch', '-d', branch.trim()], 'Deleted branch ' + branch.trim() + '.');
      });
      tree.querySelector('[data-local-init]')?.addEventListener('click', async event => {
        const button = event.currentTarget;
        button.disabled = true;
        button.textContent = 'Initializing…';
        try {
          if (state.fs?.canSave?.()) {
            showStatus('Checking folder write permission…');
            const permission = await state.fs.requestPermission?.();
            if (permission && permission !== 'granted') throw new Error('Write permission is required to create the .git directory in this folder.');
          }
          showStatus('Creating the local Git repository…');
          localGitRepository = await getLocalGit().init('/', 'main');
          if (!localGitRepository?.isRepository) throw new Error('Git initialization returned without creating a detectable repository.');
          state.markDirty?.('.git');
          showStatus(state.fs?.canSave?.() ? 'Saving .git metadata to the selected folder…' : 'Keeping .git metadata in this workspace…');
          await state.fs.flush?.();
          localGitStatus = {changes:[], clean:true};
          renderLocalShell();
          showStatus('Refreshing repository status…');
          await refreshLocalStatus();
          await loadLocalHistory();
          showStatus('Initialized a local Git repository on branch main.');
        } catch (error) {
          renderLocalShell();
          showStatus(error?.message || String(error), true);
          const retryButton = tree.querySelector('[data-local-init]');
          if (retryButton) { retryButton.disabled = false; retryButton.textContent = 'Initialize Local Git'; }
        }
      });
      tree.querySelector('[data-local-stage-all]')?.addEventListener('click', () => void runLocalGitAction(['add', '-A'], 'Staged all changes.'));
      tree.querySelector('[data-local-unstage-all]')?.addEventListener('click', () => void runLocalGitAction(['reset'], 'Unstaged all changes.'));
      tree.querySelectorAll('[data-local-action]').forEach(button => button.addEventListener('click', () => {
        const args = button.dataset.localAction === 'stage' ? ['add', button.dataset.localPath] : ['restore', '--staged', button.dataset.localPath];
        void runLocalGitAction(args, button.dataset.localAction === 'stage' ? 'Staged ' + button.dataset.localPath + '.' : 'Unstaged ' + button.dataset.localPath + '.');
      }));
      tree.querySelectorAll('[data-local-diff]').forEach(button => button.addEventListener('click', () => void openLocalFileDiff(button.dataset.localDiff)));
      tree.querySelector('[data-local-identity]')?.addEventListener('click', () => state.sidebarController?.show?.('Profile'));
      tree.querySelector('[data-local-commit]')?.addEventListener('click', () => void commitLocal());
      tree.querySelectorAll('[data-local-publish]').forEach(button => button.addEventListener('click', () => {
        const form = tree.querySelector('[data-local-publish-form]');
        if (!form) return;
        form.hidden = !form.hidden;
        if (!form.hidden) form.querySelector('[data-local-publish-name]')?.focus();
      }));
      const localPublishForm = tree.querySelector('[data-local-publish-form]');
      localPublishForm?.querySelector('[data-local-publish-cancel]')?.addEventListener('click', () => {
        localPublishForm.hidden = true;
        const error = localPublishForm.querySelector('[data-local-publish-error]');
        if (error) { error.hidden = true; error.textContent = ''; }
      });
      localPublishForm?.addEventListener('submit', event => {
        event.preventDefault();
        const name = localPublishForm.querySelector('[data-local-publish-name]')?.value || '';
        const description = localPublishForm.querySelector('[data-local-publish-description]')?.value || '';
        const visibility = localPublishForm.querySelector('[data-local-publish-visibility]')?.value || 'public';
        void publishLocalRepository({
          name,
          description,
          privateRepo:visibility === 'private',
          form:localPublishForm,
          button:localPublishForm.querySelector('[data-local-publish-confirm]')
        });
      });
      tree.querySelector('[data-local-github-signin]')?.addEventListener('click', async () => { try { await github?.startLogin?.(); } catch (error) { showStatus(error.message || String(error), true); } });
      bindCommitHistory(tree.querySelector('[data-local-history]'));
    }

    async function loadLocalBranches() {
      const select = tree.querySelector('[data-local-branch]');
      if (!select || !localGitRepository?.isRepository) return;
      try {
        const service = getLocalGit();
        const branches = await service.git.listBranches({fs:service.fs, dir:(await service._repository('/')).dir});
        const current = localGitRepository.branch || '';
        select.innerHTML = branches.map(name => '<option value="' + esc(name) + '"' + (name === current ? ' selected' : '') + '>' + esc(name) + '</option>').join('');
        select.disabled = branches.length < 2 || !!localGitMergeState;
      } catch (error) {
        select.innerHTML = '<option value="">' + esc(error.message || 'Could not load branches') + '</option>';
        select.disabled = true;
      }
    }
    async function runLocalGitAction(args, message) {
      const operation = args[0];
      const refreshHistory = operation === 'fetch' || operation === 'pull' || operation === 'merge';
      try {
        const result = await getLocalGit().runSerialized(args, {cwd:'/'});
        state.markDirty?.('.git');
        const refreshed = await refreshLocalStatus();
        if (refreshHistory) await loadLocalHistory();
        if (!refreshed) return;
        showStatus((operation === 'fetch' || operation === 'pull' || operation === 'merge') && result?.output ? result.output : message);
      } catch (error) {
        console.error('[Source Control] Running local Git command: ' + args.join(' '), error);
        if (operation === 'fetch' || operation === 'pull' || operation === 'merge') {
          state.markDirty?.('.git');
          await refreshLocalStatus();
          if (refreshHistory) await loadLocalHistory();
        }
        showStatus(error.message || String(error), true);
      }
    }

    function reportLocalGitError(context, error, target) {
      const message = error?.message || String(error);
      const details = error?.stack || String(error);
      const cause = error?.cause ? '\n\nCaused by:\n' + (error.cause.stack || error.cause.message || String(error.cause)) : '';
      console.error('[Source Control] ' + context, error);
      if (target) target.innerHTML = '<div class="source-control-error">' + esc(message) + '<details class="source-control-error-details"><summary>Technical details</summary><pre>' + esc(details + cause) + '</pre></details></div>';
    }

    async function refreshLocalStatus() {
      const token = ++statusToken;
      if (!tree.querySelector('[data-local-history]') || !localGitRepository?.isRepository) return;
      try {
        const service = getLocalGit();
        const [status, pushStatus] = await Promise.all([service.status('/'), service.pushStatus('/')]);
        if (token !== statusToken) return;
        localGitStatus = status;
        localGitPushStatus = pushStatus;
        localGitMergeState = status.mergeState || null;
        localGitMergeStateFilesystem = state.fs;
        if (!state.gitRemote?.provider && localGitPushStatus.remoteUrl) {
          try {
            const remote = service._parseGitHubRemote(localGitPushStatus.remoteUrl);
            state.gitRemote = {provider:'github', owner:remote.owner, repo:remote.repo, branch:localGitPushStatus.branch || 'main', revision:localGitPushStatus.lastPush || ''};
            selected = {owner:remote.owner, repo:remote.repo, branch:localGitPushStatus.branch || 'main'};
            selectionProjectId = String(state.projectId || 'workspace');
            saveConfig();
            state.saveProjectMetadata?.();
          } catch (_) {}
        }
        localGitRepository = {...localGitRepository, isRepository:true, root:status.root, branch:status.branch, head:status.head, bare:false};
        if (token !== statusToken) return false;
        renderLocalShell();
        const button = tree.querySelector('[data-local-commit]');
        if (button) {
          const staged = status.changes.some(change => change.staged);
          const remote = state.gitRemote?.provider === 'github';
          button.disabled = commitBusy || (remote ? (!staged && !localGitPushStatus?.ahead) : !staged);
          button.textContent = remote ? (localGitPushStatus?.ahead && !staged ? 'Push' : 'Commit & Push') : 'Commit';
        }
        if (status.clean) clearStatus();
        return true;
      } catch (error) {
        if (token !== statusToken) return false;
        const target = tree.querySelector('[data-local-staged], [data-local-history]');
        reportLocalGitError('Refreshing local repository status', error, target);
        const button = tree.querySelector('[data-local-commit]');
        if (button) button.disabled = true;
        return false;
      }
    }

    function updateMergeContinueControl() {
      const button = tree.querySelector('[data-local-merge-continue]');
      const abortButton = tree.querySelector('[data-local-merge-abort]');
      if (!button && !abortButton) return;
      const state = localGitMergeState;
      const paths = state?.conflictPaths || [];
      const resolved = new Set(state?.resolvedPaths || []);
      const unresolved = paths.filter(path => !resolved.has(path)).length;
      const openCount = Array.from(getActiveMergeEditorCounts().values()).reduce((total, count) => total + count, 0);
      if (button) button.disabled = !state || state.phase !== 'conflicted' || unresolved > 0 || openCount > 0;
      if (abortButton) abortButton.disabled = openCount > 0;
      const label = tree.querySelector('[data-local-merge-status]');
      if (label) label.textContent = unresolved
        ? unresolved + ' file(s) still need resolution'
        : openCount
          ? 'Close open Merge Editor tabs to continue'
          : 'All conflicts resolved · ready to continue';
    }

    function markMergeEditorOpen(path, filesystem = state.fs) {
      const counts = getActiveMergeEditorCounts(filesystem);
      counts.set(path, (counts.get(path) || 0) + 1);
      updateMergeContinueControl();
    }

    function markMergeEditorClosed(path, filesystem = state.fs) {
      const counts = getActiveMergeEditorCounts(filesystem);
      const count = counts.get(path) || 0;
      if (count <= 1) counts.delete(path);
      else counts.set(path, count - 1);
      updateMergeContinueControl();
    }

    async function openLocalMergeConflict(path) {
      let markedOpen = false;
      const editorFilesystem = state.fs;
      try {
        if ((getActiveMergeEditorCounts(editorFilesystem).get(path) || 0) > 0) {
          showStatus(path + ' is already open in the Merge Editor.', true);
          return;
        }
        const service = getLocalGit();
        const conflict = await service.getMergeConflict('/', path);
        markMergeEditorOpen(path, editorFilesystem);
        markedOpen = true;
        const tab = openDiffTab?.({
          title:'Merge: ' + String(path).split('/').pop(),
          diffData:{
            mode:'merge-conflict',
            ...conflict,
            onComplete:async resolution => {
              await service.runSerialized(['merge', '--resolve', path, JSON.stringify(resolution)], {cwd:'/'});
              state.markDirty?.('.git');
              await refreshLocalStatus();
              await loadLocalHistory();
              showStatus('Resolved and staged ' + path + '.');
            },
            onReload:async () => await service.getMergeConflict('/', path),
            onClose:() => markMergeEditorClosed(path, editorFilesystem)
          }
        });
        if (!tab) {
          markMergeEditorClosed(path, editorFilesystem);
          markedOpen = false;
          showStatus('Could not open the Merge Editor for ' + path + '.', true);
        }
      } catch (error) {
        if (markedOpen) markMergeEditorClosed(path, editorFilesystem);
        showStatus(error?.message || String(error), true);
      }
    }

    // Local file diffs open their workbench tab before any Git reads begin.
    // This keeps a slow object lookup from making the Diff button appear inert.
    async function openLocalFileDiff(path) {
      const change = localGitStatus?.changes?.find(item => item.path === path);
      if (!change) {
        showStatus('This file is no longer listed as changed. Refresh Source Control and try again.', true);
        return;
      }

      const type = change.head === 0
        ? 'added'
        : change.workdir === 0
          ? 'deleted'
          : 'modified';

      const diffData = {
        path,
        type,
        localBeforeText:'',
        localAfterText:'',
        loadError:'',
        ready:null
      };
      let finishLoading;
      diffData.ready = new Promise(resolve => { finishLoading = resolve; });

      try {
        const createDiffTab = typeof openDiffTab === 'function' ? openDiffTab : state.openDiffTab;
        if (typeof createDiffTab !== 'function') {
          throw new Error('The workbench diff-tab opener is unavailable.');
        }
        const tab = createDiffTab({
          title:'Diff: ' + path.split('/').pop(),
          diffData
        });
        if (!tab) throw new Error('The workbench did not create a diff tab.');
      } catch (error) {
        finishLoading();
        console.error('[Source Control] Opening local diff tab', error);
        showStatus(error?.message || String(error), true);
        return;
      }

      // The tab now exists and its renderer is waiting on diffData.ready.
      // Load HEAD and working-tree contents afterwards.
      void (async () => {
        try {
          const service = getLocalGit();
          if (change.head !== 0) {
            // Resolve HEAD to its commit, then read the exact file blob from
            // that commit's tree. The local Git command shim intentionally
            // does not implement the Git CLI's "HEAD:path" revision syntax.
            const repository = await service._repository('/');
            const headOid = await service.git.resolveRef({
              fs:service.fs,
              dir:repository.dir,
              ref:'HEAD'
            });
            const previousFiles = await service._walkDiff(
              repository,
              [service.git.TREE({ref:headOid})],
              {pathspecs:[path]}
            );
            const previousFile = previousFiles.find(file => file.path === path);
            const previousBytes = previousFile?.contents?.[0]?.bytes;
            if (!previousBytes) {
              throw new Error('The committed version of ' + path + ' could not be found in HEAD.');
            }
            diffData.localBeforeText = new TextDecoder('utf-8', {fatal:false}).decode(previousBytes);
          }
          if (type !== 'deleted') {
            const filePath = service.resolvePath('/' + path);
            const bytes = await service.adapter.readFile(filePath);
            if (bytes == null) throw new Error('The current workspace file could not be read: ' + path);
            diffData.localAfterText = new TextDecoder('utf-8', {fatal:false}).decode(bytes);
          }
        } catch (error) {
          diffData.loadError = error?.message || String(error);
          console.error('[Source Control] Loading local file diff for ' + path, error);
        } finally {
          finishLoading();
        }
      })();
    }

    async function loadLocalHistory() {
      const token = ++historyToken;
      const historyEl = tree.querySelector('[data-local-history]');
      if (!historyEl || !localGitRepository?.isRepository) return;
      try {
        const service = getLocalGit();
        const result = await service.runSerialized(['log', '--max-count', '20'], {cwd:'/'});
        if (token !== historyToken) return;
        const commits = result.value || [];
        const remote = state.gitRemote?.provider === 'github' ? state.gitRemote : null;
        if (remote && github?.listCommits) {
          const pushState = await service.pushStatus('/');
          const unpushed = [];
          for (const entry of commits) {
            if (entry.oid === pushState.lastPushedLocal) break;
            unpushed.push(entry);
          }
          let remoteCommits = [];
          let remoteError = null;
          try {
            remoteCommits = await github.listCommits(remote.owner, remote.repo, remote.branch || 'main', 20);
          } catch (error) {
            remoteError = error;
          }
          if (token !== historyToken) return;
          const localHtml = unpushed.map(entry => {
            const commit = entry.commit || {};
            const message = String(commit.message || '(no message)').trim().split('\n')[0];
            const author = commit.author?.name || 'Unknown';
            const date = commit.author?.timestamp ? new Date(commit.author.timestamp * 1000).toLocaleString() : '';
            return '<button type="button" class="source-control-commit-row" data-local-commit-sha="' + esc(entry.oid) + '"><div><strong>' + esc(message) + '</strong><span>Local · not pushed · ' + esc(author) + ' · ' + esc(date) + '</span></div><code>' + esc(entry.oid.slice(0, 7)) + '</code></button>';
          }).join('');
          const remoteHtml = remoteCommits.map(commit => '<button type="button" class="source-control-commit-row" data-remote-commit-sha="' + esc(commit.sha) + '"><div><strong>' + esc(commit.message || '(no message)') + '</strong><span>' + esc(commit.author || 'Unknown') + ' · ' + (commit.date ? new Date(commit.date).toLocaleString() : '') + '</span></div><code>' + esc(commit.sha.slice(0, 7)) + '</code></button>').join('');
          const html = localHtml + remoteHtml;
          historyEl.innerHTML = html || (remoteError ? '<div class="source-control-error">' + esc(remoteError.message || String(remoteError)) + '</div>' : '<div class="source-control-empty-inline">No commits yet.</div>');
           bindCommitHistory(historyEl);
          return;
        }
        historyEl.innerHTML = commits.length ? commits.map(entry => {
          const commit = entry.commit || {};
          const message = String(commit.message || '(no message)').trim().split('\n')[0];
          const author = commit.author?.name || 'Unknown';
          const date = commit.author?.timestamp ? new Date(commit.author.timestamp * 1000).toLocaleString() : '';
          return '<button type="button" class="source-control-commit-row" data-local-commit-sha="' + esc(entry.oid) + '"><div><strong>' + esc(message) + '</strong><span>' + esc(author) + ' · ' + esc(date) + '</span></div><code>' + esc(entry.oid.slice(0, 7)) + '</code></button>';
        }).join('') : '<div class="source-control-empty-inline">No commits yet.</div>';
           bindCommitHistory(historyEl);
      } catch (error) {
        if (token === historyToken) historyEl.innerHTML = '<div class="source-control-error">' + esc(error.message || String(error)) + '</div>';
      }
    }

    function bindCommitHistory(historyEl) {
      if (!historyEl || historyEl.dataset.commitEventsBound) return;
      historyEl.dataset.commitEventsBound = 'true';
      historyEl.addEventListener('click', event => {
        const local = event.target.closest('[data-local-commit-sha]');
        if (local) {
          if (localGitMergeState) { showStatus('Cannot restore a commit while a merge is in progress. Continue or abort the merge first.', true); return; }
          void restoreLocalCommit(local.dataset.localCommitSha);
          return;
        }
        const remote = event.target.closest('[data-remote-commit-sha]');
        if (remote) { void openCommitRestore(remote.dataset.remoteCommitSha); return; }
        const githubCommit = event.target.closest('[data-commit-sha]');
        if (githubCommit) void openCommitRestore(githubCommit.dataset.commitSha);
      });
      historyEl.addEventListener('contextmenu', event => {
        const local = event.target.closest('[data-local-commit-sha]');
        if (local) { showCommitContextMenu(event, () => openLocalCommit(local.dataset.localCommitSha)); return; }
        const remote = event.target.closest('[data-remote-commit-sha]');
        if (remote) { showCommitContextMenu(event, () => openRemoteCommitDiff(remote.dataset.remoteCommitSha)); return; }
        const githubCommit = event.target.closest('[data-commit-sha]');
        if (githubCommit) showCommitContextMenu(event, () => openRemoteCommitDiff(githubCommit.dataset.commitSha));
      });
    }

    function showCommitContextMenu(event, action) {
      event.preventDefault();
      document.querySelector('.source-control-commit-context-menu')?.remove();
      const menu = document.createElement('div');
      menu.className = 'source-control-commit-context-menu';
      menu.style.left = Math.max(4, Math.min(event.clientX, window.innerWidth - 190)) + 'px';
      menu.style.top = Math.max(4, Math.min(event.clientY, window.innerHeight - 48)) + 'px';
      const item = document.createElement('button');
      item.type = 'button';
      item.textContent = 'View changes in Git syntax';
      menu.appendChild(item);
      document.body.appendChild(menu);
      const close = () => { menu.remove(); document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', onKey); };
      const onKey = keyEvent => { if (keyEvent.key === 'Escape') close(); };
      item.addEventListener('click', () => { close(); void action(); });
      menu.addEventListener('pointerdown', menuEvent => menuEvent.stopPropagation());
      document.addEventListener('pointerdown', close);
      document.addEventListener('keydown', onKey);
    }

    async function openRemoteCommitDiff(sha) {
      try {
        const patch = await github.getCommitDiff(selected.owner, selected.repo, sha);
        const tab = openDiffTab?.({title:'Commit: ' + sha.slice(0, 7), diffData:{path:'Commit ' + sha.slice(0, 7), localDiffText:patch, diffSource:'GitHub · read only'}});
        if (!tab) showStatus('Could not open the commit viewer.', true);
      } catch (error) {
        showStatus(error.message || String(error), true);
      }
    }

    async function restoreLocalCommit(oid) {
      if (localGitMergeState) { showStatus('Cannot restore a commit while a merge is in progress. Continue or abort the merge first.', true); return; }
      if (!oid || !window.confirm('Restore the workspace files to commit ' + oid.slice(0, 7) + '? Current tracked files will be overwritten. Your current branch will not move.')) return;
      try {
        const service = getLocalGit();
        await service.runSerialized(['restore-commit', oid], {cwd:'/'});
        state.markDirty?.('.git');
        state.refreshExplorer?.();
        localGitRepository = await service.detect('/');
        await refreshLocalStatus();
        await loadLocalHistory();
        showStatus('Workspace restored to ' + oid.slice(0, 7) + '. Review the changes and commit them to create an undo point.');
      } catch (error) {
        showStatus(error.message || String(error), true);
      }
    }

    async function openLocalCommit(oid) {
      try {
        const result = await getLocalGit().runSerialized(['show', oid], {cwd:'/'});
        const tab = openDiffTab?.({title:'Commit: ' + oid.slice(0, 7), diffData:{path:'Commit ' + oid.slice(0, 7), localDiffText:result.output, diffSource:'Local Git · read only'}});
        if (!tab) showStatus('Could not open the commit viewer.', true);
      } catch (error) {
        showStatus(error.message || String(error), true);
      }
    }

    async function publishLocalRepository({name, description = '', privateRepo = false, form = null, button = null} = {}) {
      if (!github?.isSignedIn?.() || !state.fs || commitBusy) return;
      const errorNode = form?.querySelector('[data-local-publish-error]');
      const setFormError = message => {
        if (!errorNode) return;
        errorNode.textContent = message || '';
        errorNode.hidden = !message;
      };
      try {
        name = validateGitHubRepositoryName(name);
      } catch (error) {
        setFormError(error.message || String(error));
        form?.querySelector('[data-local-publish-name]')?.focus();
        return;
      }
      description = String(description || '').trim();
      setFormError('');
      commitBusy = true;
      if (button) { button.disabled = true; button.textContent = 'Publishing…'; }
      try {
        const service = getLocalGit();
        if (!localGitRepository?.isRepository) {
          if (state.fs?.canSave?.()) {
            const permission = await state.fs.requestPermission?.();
            if (permission && permission !== 'granted') throw new Error('Write permission is required to create the .git directory in this folder.');
          }
          showStatus('Initializing local Git before creating the GitHub repository…');
          localGitRepository = await service.init('/', 'main');
          if (!localGitRepository?.isRepository) throw new Error('Git initialization returned without creating a detectable repository.');
          state.markDirty?.('.git');
          await state.fs.flush?.();
        }
        const repository = await service._repository('/');
        const account = github.getUser?.() || {};
        const login = String(account.login || 'github-user');
        const currentName = await service.git.getConfig({fs:service.fs, dir:repository.dir, path:'user.name'}).catch(() => null);
        const currentEmail = await service.git.getConfig({fs:service.fs, dir:repository.dir, path:'user.email'}).catch(() => null);
        if (!currentName) await service.runSerialized(['config', 'user.name', String(account.name || login)], {cwd:'/'});
        if (!currentEmail) await service.runSerialized(['config', 'user.email', String(account.email || (account.id ? account.id + '+' : '') + login + '@users.noreply.github.com')], {cwd:'/'});
        await service.runSerialized(['add', '-A'], {cwd:'/'});
        const status = await service.status('/');
        if (status.changes.some(change => change.staged)) await service.runSerialized(['commit', '-m', 'Published workspace baseline'], {cwd:'/'});
        const created = await github.createRepository({name, description, privateRepo, autoInit:false});
        const owner = created?.owner?.login || github.getUser?.()?.login;
        const repoName = created?.name || name.trim();
        const branch = created?.default_branch || 'main';
        if (!owner || !repoName) throw new Error('GitHub did not return the new repository details.');
        const pushed = await github.commitWorkspaceAndPush({owner, repo:repoName, branch, message:'Initialized Repository', fs:state.fs, submodules:[]});
        if (!pushed.changed) throw new Error('The GitHub repository was created, but there were no files to publish.');
        const head = (await service.detect('/')).head || '';
        state.gitRemote = {provider:'github', owner:String(owner), repo:String(repoName), branch:String(branch), revision:pushed.commitSha};
        selected = {owner:String(owner), repo:String(repoName), branch:String(branch)};
        selectionProjectId = String(state.projectId || 'workspace');
        saveConfig();
        await service.runSerialized(['config', 'remote.origin.url', 'https://github.com/' + owner + '/' + repoName + '.git'], {cwd:'/'});
        await service.runSerialized(['config', 'branch.' + branch + '.remote', 'origin'], {cwd:'/'});
        await service.runSerialized(['config', 'branch.' + branch + '.merge', 'refs/heads/' + branch], {cwd:'/'});
        await service.runSerialized(['config', 'remote.origin.lastPushedLocal', head], {cwd:'/'});
        await service.runSerialized(['config', 'remote.origin.lastPush', pushed.commitSha], {cwd:'/'});
        await state.fs.flush?.();
        state.saveProjectMetadata?.();
        localGitRepository = await service.detect('/');
        localGitPushStatus = await service.pushStatus('/');
        renderLocalShell();
        await refreshLocalStatus();
        await loadLocalHistory();
        showStatus('Published to https://github.com/' + owner + '/' + repoName + '.');
      } catch (error) {
        setFormError(error?.message || String(error));
        showStatus(error.message || String(error), true);
        if (button?.isConnected) { button.disabled = false; button.textContent = 'Publish Workspace'; }
      } finally {
        commitBusy = false;
        await refreshLocalStatus();
      }
    }

    async function ensureLocalGitIdentity(service) {
      let identity = {};
      try { identity = JSON.parse(localStorage.getItem('editor.localGit.identity') || '{}'); } catch (_) {}
      const name = String(identity.name || '').trim();
      const email = String(identity.email || '').trim();
      if (!name || !email) throw new Error('Please assign a local Git identity in Profile before committing.');
      await service.runSerialized(['config', 'user.name', name], {cwd:'/'});
      await service.runSerialized(['config', 'user.email', email], {cwd:'/'});
    }

    async function commitLocal() {
      const button = tree.querySelector('[data-local-commit]');
      if (!button || button.disabled || commitBusy) return;
      const message = tree.querySelector('[data-local-commit-message]')?.value.trim() || '';
      const connectedRemote = state.gitRemote?.provider === 'github';
      commitBusy = true;
      button.disabled = true;
      button.textContent = 'Committing…';
      let successMessage = '';
      let errorMessage = '';
      let localCommitCreated = false;
      try {
        const service = getLocalGit();
        const status = await service.status('/');
        if (status.changes.some(change => change.staged)) {
          if (!message) throw new Error('Enter a commit message.');
          await ensureLocalGitIdentity(service);
          const result = await service.runSerialized(['commit', '-m', message], {cwd:'/'});
          localCommitCreated = true;
          state.markDirty?.('.git');
          const messageInput = tree.querySelector('[data-local-commit-message]');
          if (messageInput) messageInput.value = '';
          successMessage = result.output || 'Commit created.';
        } else if (!connectedRemote || !localGitPushStatus?.ahead) {
          throw new Error('Nothing staged to commit.');
        }
        if (connectedRemote) {
          const pushed = await service.runSerialized(['push'], {cwd:'/'});
          state.markDirty?.('.git');
          if (pushed.value?.commitSha) {
            state.gitRemote.revision = pushed.value.commitSha;
            state.saveProjectMetadata?.();
          }
          successMessage = (localCommitCreated ? successMessage + '\n' : '') + (pushed.output || 'Pushed to GitHub.');
        }
      } catch (error) {
        console.error('[Source Control] Creating local commit or pushing to GitHub', error);
        errorMessage = error?.message || String(error);
        if (localCommitCreated && connectedRemote) errorMessage = 'Committed locally, but the push failed: ' + errorMessage;
      } finally {
        commitBusy = false;
        try {
          await refreshLocalStatus();
        } catch (error) {
          console.error('[Source Control] Refreshing status after commit', error);
          if (!errorMessage) errorMessage = 'The commit operation finished, but refreshing repository status failed: ' + (error?.message || String(error));
        }
        try {
          await loadLocalHistory();
        } catch (error) {
          console.error('[Source Control] Refreshing commit history', error);
          if (!errorMessage) errorMessage = (localCommitCreated ? 'Commit created, but ' : '') + 'commit history could not be refreshed: ' + (error?.message || String(error));
        }
      }
      if (errorMessage) showStatus(errorMessage, true);
      else if (successMessage) showStatus(successMessage);
    }

    function renderShell() {
      tree.classList.remove('activity-collapsed');
      if (localGitMode) { renderLocalShell(); return; }
      if (!github?.isSignedIn?.()) {
        tree.innerHTML = `<div class="source-control-sidebar"><div class="activity-sidebar-title">Source Control</div><div class="source-control-empty"><strong>Sign in to GitHub</strong><span>Source Control uses your GitHub account to load repositories and push commits.</span><button data-open-profile>Open Profile</button></div></div>`;
        tree.querySelector('[data-open-profile]')?.addEventListener('click', () => state.sidebarController?.show('Profile'));
        return;
      }
      const localProject = isLocalProject();
      tree.innerHTML = `<div class="source-control-sidebar">
        <div class="source-control-head"><div class="activity-sidebar-title">Source Control</div><button data-refresh title="Refresh">↻</button></div>
        ${!selected.repo ? `<section class="source-control-section"><div class="source-control-section-title">GitHub repository</div><div class="source-control-local-hint">No repository is selected. Connect this workspace to a new GitHub repository to start tracking and pushing changes.</div><button data-create-local-repo class="source-control-create-repo">Create GitHub Repository</button><form class="source-control-create-panel source-control-repository-create-form" data-create-panel hidden><div class="source-control-create-heading"><strong>New GitHub repository</strong><span>Create a repository on GitHub and connect this workspace to it.</span></div><label>Repository name<input data-create-name type="text" placeholder="my-game" maxlength="100" required spellcheck="false" autocomplete="off"></label><label>Description<textarea data-create-description rows="3" maxlength="350" placeholder="What is this repository for?"></textarea></label><label>Visibility<select data-create-visibility><option value="public">Public — anyone can view</option><option value="private">Private — only you and collaborators</option></select></label><div class="source-control-create-actions"><button type="button" data-create-cancel>Cancel</button><button type="submit" data-create-confirm class="primary">Create Repository</button></div><div class="source-control-create-error" data-create-error role="alert" hidden></div></form></section>` : ''}
        <section class="source-control-section">
          <div class="source-control-label">Repository</div>
          <div class="source-control-select-row"><select data-repo ${repos.length ? '' : 'disabled'}><option value="">${repos.length ? 'Select repository…' : 'Loading repositories…'}</option>${repos.map(r => `<option value="${esc(r.fullName)}" ${r.fullName === `${selected.owner}/${selected.repo}` ? 'selected' : ''}>${esc(r.fullName)}${r.private ? ' · private' : ''}</option>`).join('')}</select><button data-repo-refresh title="Refresh repositories">↻</button></div>
          <div class="source-control-select-row"><select data-branch ${branches.length ? '' : 'disabled'}><option value="">${branches.length ? 'Select branch…' : (selected.repo ? 'Loading branches…' : 'Select repository first')}</option>${branches.map(branch => `<option value="${esc(branch)}" ${branch === selected.branch ? 'selected' : ''}>${esc(branch)}</option>`).join('')}</select><button data-branch-refresh title="Refresh branches">↻</button></div>
        </section>
        ${selected.repo ? `<section class="source-control-section"><div class="source-control-section-title">Changes</div><div data-changes class="source-control-changes"><div class="source-control-loading">Checking working tree…</div></div><div class="source-control-submodule-section"><div class="source-control-submodule-heading"><div class="source-control-section-title">Submodules</div><button type="button" data-submodule-add>Add</button></div><div data-submodules class="source-control-submodules"><div class="source-control-loading">Checking submodules…</div></div><div class="source-control-submodule-form" data-submodule-form hidden><label>GitHub repository URL<input data-submodule-url type="text" placeholder="https://github.com/owner/repository" spellcheck="false"></label><div class="source-control-submodule-form-row"><label>Path<input data-submodule-path type="text" placeholder="vendor/repository" spellcheck="false"></label><label>Parent<select data-submodule-parent><option value="">Workspace root</option></select></label></div><label>Branch<input data-submodule-branch type="text" placeholder="Default branch, or . to follow parent"></label><div class="source-control-submodule-form-actions"><button type="button" data-submodule-cancel>Cancel</button><button type="button" data-submodule-confirm class="primary">Add Submodule</button></div></div></div><textarea data-commit-message placeholder="Commit message" rows="3"></textarea><button class="source-control-commit" data-commit disabled>Commit & Push</button><div data-status class="source-control-status"></div></section><section class="source-control-section"><div class="source-control-section-title">History</div><div data-history class="source-control-history"><div class="source-control-loading">Loading commits…</div></div></section>` : `<div class="source-control-empty"><strong>Select a repository</strong><span>Once a repository is selected, the editor compares this workspace against the selected branch.</span></div>`}
      </div>`;
      const parentSelect = tree.querySelector('[data-submodule-parent]');
      if (parentSelect) parentSelect.innerHTML = '<option value="">Workspace root</option>' + (state.gitSubmodules || []).filter(module => !module.removed).map(module => '<option value="' + esc(module.path) + '">' + esc(module.path) + '</option>').join('');
      tree.querySelector('[data-refresh]')?.addEventListener('click', () => refresh());
      const createLocalButton = tree.querySelector('[data-create-local-repo]');
      const createPanel = tree.querySelector('[data-create-panel]');
      createLocalButton?.addEventListener('click', () => { createPanel.hidden = !createPanel.hidden; if (!createPanel.hidden) createPanel.querySelector('[data-create-name]')?.focus(); });
      createPanel?.querySelector('[data-create-cancel]')?.addEventListener('click', () => {
        createPanel.hidden = true;
        const error = createPanel.querySelector('[data-create-error]');
        if (error) { error.hidden = true; error.textContent = ''; }
      });
      createPanel?.addEventListener('submit', async event => {
        event.preventDefault();
        const nameInput = createPanel.querySelector('[data-create-name]');
        const button = createPanel.querySelector('[data-create-confirm]');
        const errorNode = createPanel.querySelector('[data-create-error]');
        const setCreateError = message => {
          if (!errorNode) return;
          errorNode.textContent = message || '';
          errorNode.hidden = !message;
        };
        let name;
        try {
          name = validateGitHubRepositoryName(nameInput?.value);
        } catch (error) {
          setCreateError(error.message || String(error));
          nameInput?.focus();
          return;
        }
        const description = createPanel.querySelector('[data-create-description]')?.value.trim() || '';
        const privateRepo = createPanel.querySelector('[data-create-visibility]')?.value === 'private';
        setCreateError('');
        button.disabled = true; button.textContent = 'Creating…';
        try {
          const created = await github.createRepository({name, description, privateRepo, autoInit:false});
          const owner = created?.owner?.login || github.getUser()?.login;
          const repo = created?.name || name;
          const branch = created?.default_branch || 'main';
          if (!owner || !repo) throw new Error('GitHub did not return the new repository details.');
          // Bind the workspace to the newly-created repository immediately.
          // Do not make the user select the repo/branch again.
          setLocalGitRemote(owner, repo, branch);
          state.runDebugRefresh?.();
          selected = {owner:String(owner), repo:String(repo), branch:String(branch)};
          branches = [String(branch)];
          // The repository was created after the repository list was loaded.
          // Add it to the in-memory list immediately so the UI stays selected
          // on the new repo instead of falling back to "Select repository…".
          const fullName = String(owner) + '/' + String(repo);
          if (!repos.some(item => item.fullName === fullName)) {
            repos = [...repos, {
              id: created?.id,
              name: String(repo),
              fullName,
              owner: String(owner),
              private: !!created?.private,
              defaultBranch: String(branch),
              permissions: {push:true}
            }];
          }
          saveConfig();

          // GitHub may take a moment to provision the Git database after the
          // repository itself has been created. commitAndPush waits through
          // that transient 409 state before creating the initial commit.
          button.textContent = 'Initializing…';
          showStatus('Waiting for GitHub to initialize the repository…');
          const initialCommit = await github.commitAndPush({
            owner:String(owner),
            repo:String(repo),
            branch:String(branch),
            message:'Initialized Repository',
            fs:state.fs
          });
          if (!initialCommit.changed) {
            throw new Error('The new GitHub repository could not be initialized because the workspace has no files.');
          }

          // The repository is already selected. Refresh only the state that
          // changed instead of rebuilding the entire sidebar and racing
          // several independent repository/branch requests.
          selected = {owner:String(owner), repo:String(repo), branch:String(branch)};
          branches = [String(branch)];
          saveConfig();
          renderShell();
          await refreshStatus();
          await loadHistory();
        } catch (e) {
          button.disabled = false; button.textContent = 'Create Repository';
          setCreateError(e?.message || String(e));
          showStatus(e.message || String(e), true);
        }
      });
      tree.querySelector('[data-repo-refresh]')?.addEventListener('click', () => loadRepositories(true));
      tree.querySelector('[data-branch-refresh]')?.addEventListener('click', () => selected.repo && loadBranches(true));
      tree.querySelector('[data-repo]')?.addEventListener('change', async e => {
        const fullName = e.target.value;
        if (!fullName) { ++branchLoadToken; ++refreshToken; selected = {owner:'', repo:'', branch:'main'}; branches = []; state.gitRemote = null; state.deploymentSettings = {...(state.deploymentSettings || {}), branch:'', commit:''}; state.saveProjectMetadata?.(); saveConfig(); state.runDebugRefresh?.(); renderShell(); return; }
        const [owner, ...repoParts] = fullName.split('/');
        selected = {owner, repo:repoParts.join('/'), branch:repos.find(r => r.fullName === fullName)?.defaultBranch || 'main'};
        state.gitSubmodules = [];
        state.gitRemote = {provider:'github', owner, repo:selected.repo, branch:selected.branch};
        state.deploymentSettings = {...(state.deploymentSettings || {}), branch: state.deploymentSettings?.branch || selected.branch};
        state.saveProjectMetadata?.(); state.markDirty?.('editor/project.json');
        saveConfig();
        ++branchLoadToken;
        branches = [];
        renderShell();
        await loadBranches(false);
        await refreshStatus();
      });
      tree.querySelector('[data-branch]')?.addEventListener('change', e => {
        selected.branch = e.target.value || 'main';
        state.gitRemote = {provider:'github', owner:selected.owner, repo:selected.repo, branch:selected.branch};
        state.saveProjectMetadata?.(); state.markDirty?.('editor/project.json');
        saveConfig(); state.runDebugRefresh?.(); void refreshStatus(); void loadHistory();
      });
      tree.querySelector('[data-commit]')?.addEventListener('click', () => void commit());
      const submoduleForm = tree.querySelector('[data-submodule-form]');
      tree.querySelector('[data-submodule-add]')?.addEventListener('click', () => {
        submoduleForm.hidden = !submoduleForm.hidden;
        if (!submoduleForm.hidden) submoduleForm.querySelector('[data-submodule-url]')?.focus();
      });
      submoduleForm?.querySelector('[data-submodule-cancel]')?.addEventListener('click', () => { submoduleForm.hidden = true; });
      submoduleForm?.querySelector('[data-submodule-confirm]')?.addEventListener('click', async () => {
        const url = submoduleForm.querySelector('[data-submodule-url]')?.value.trim();
        const path = submoduleForm.querySelector('[data-submodule-path]')?.value.trim();
        const parentPath = submoduleForm.querySelector('[data-submodule-parent]')?.value || '';
        const branch = submoduleForm.querySelector('[data-submodule-branch]')?.value.trim() || '';
        const button = submoduleForm.querySelector('[data-submodule-confirm]');
        if (!url || !path) { showStatus('Enter a repository URL and submodule path.', true); return; }
        button.disabled = true;
        button.textContent = 'Downloading…';
        try {
          const module = await state.addGitSubmodule({url, path, parentPath, branch});
          showStatus('Added ' + module.path + '. Review the changes and commit to push the gitlink.');
          renderShell();
          await refreshStatus();
        } catch (error) { showStatus(error.message || String(error), true); }
        finally {
          if (button.isConnected) { button.disabled = false; button.textContent = 'Add Submodule'; }
        }
      });
    }
    async function loadRepositories(force = false, loadSelectedData = true, shouldRender = true) {
      if (!github.isSignedIn()) return;
      try {
        syncSelection();
        if (!force && repos.length) return;
        repos = await github.listRepositories();
        if (selected.repo && !repos.some(r => r.fullName === `${selected.owner}/${selected.repo}`)) selected = {owner:'', repo:'', branch:'main'};
        saveConfig();
        if (shouldRender) renderShell();
        if (selected.repo && loadSelectedData) await loadBranches(false);
      } catch (e) { showStatus(e.message || String(e), true); }
    }
    async function loadBranches(force = false, loadSelectedData = true, shouldRender = true) {
      if (!selected.repo || !selected.owner) return;
      if (!force && branches.length) return;
      const token = ++branchLoadToken;
      const owner = selected.owner, repo = selected.repo, branch = selected.branch;
      try {
        const loaded = await github.listBranches(owner, repo);
        if (token !== branchLoadToken || selected.owner !== owner || selected.repo !== repo) return;
        branches = loaded.length ? loaded : [branch || 'main'];
        if (!branches.includes(selected.branch)) selected.branch = branches[0];
        saveConfig();
        if (shouldRender) renderShell();
        if (loadSelectedData) await Promise.all([refreshStatus(), loadHistory()]);
      } catch (e) {
        if (token !== branchLoadToken || selected.owner !== owner || selected.repo !== repo) return;
        if (e?.status === 409 || e?.status === 404) {
          branches = [selected.branch || 'main'];
          if (shouldRender) renderShell();
          if (loadSelectedData) await Promise.all([refreshStatus(), loadHistory()]);
          return;
        }
        showStatus(e.message || String(e), true);
      }
    }
    async function loadRemoteData(force = false) {
      if (!github?.isSignedIn?.()) { renderShell(); return; }
      syncSelection();
      if (!selected.repo) {
        await loadRepositories(force, false, false);
        renderShell();
        return;
      }

      // Load repository and branch metadata together, but defer the one
      // sidebar rebuild until both are ready. The changes/history elements
      // must exist in their final shell before their own async reads begin.
      await Promise.all([
        loadRepositories(force, false, false),
        loadBranches(force, false, false)
      ]);
      renderShell();
      if (!selected.repo) return;
      await Promise.all([refreshStatus(), loadHistory()]);
    }

    async function refresh() {
      if (localGitMode) {
        const token = ++sourceLoadToken;
        try {
          localGitRepository = await detectLocalRepository();
          if (token !== sourceLoadToken) return;
          renderLocalShell();
          if (localGitRepository?.isRepository) {
            void refreshLocalStatus().then(() => loadLocalHistory());
          } else clearStatus();
        } catch (error) { if (token === sourceLoadToken) showStatus(error.message || String(error), true); }
        return;
      }
      const token = ++refreshToken;
      try {
        if (!github?.isSignedIn?.()) { renderShell(); return; }
        await loadRemoteData(true);
      } catch (e) { if (token === refreshToken) showStatus(e.message || String(e), true); }
    }
    async function refreshStatus() {
      const token = ++statusToken;
      const changesEl = tree.querySelector('[data-changes]');
      if (!changesEl || !selected.repo || !state.fs) return;
      changesEl.innerHTML = '<div class="source-control-loading">Checking working tree…</div>';
      try {
        const repoInfo = repos.find(r => r.fullName === `${selected.owner}/${selected.repo}`);
        const canPush = repoInfo ? repoInfo.permissions?.push !== false : true;
        const remote = await github.getRemoteState(selected.owner, selected.repo, selected.branch || 'main');
        if (token !== statusToken) return;
        if (remote.unavailable) {
          changesEl.innerHTML = '<div class="source-control-loading">GitHub is still initializing this repository…</div>';
          const button = tree.querySelector('[data-commit]');
          if (button) button.disabled = true;
          showStatus('GitHub is still initializing this repository…');
          return;
        }
        if (remote.truncated) {
          currentDiffState = null;
          changesEl.innerHTML = '<div class="source-control-error">GitHub returned an incomplete repository tree. Changes are hidden because showing a partial comparison can produce false additions and deletions.</div>';
          const button = tree.querySelector('[data-commit]');
          if (button) button.disabled = true;
          showStatus('GitHub truncated the remote tree; Source Control cannot safely compare or commit this repository.', true);
          return;
        }
        const submoduleRoots = (state.gitSubmodules || []).filter(module => !module.removed && !module.parentPath);
        const changes = await github.compareWorkingTree(state.fs, remote.tree, {excludePaths:submoduleRoots.map(module => module.path)});
        currentDiffState = {remote, changes};
        const submoduleStatuses = await github.getSubmoduleStatuses(state.fs, state.gitSubmodules || []);
        if (token !== statusToken) return;
        const renderSubmodules = (items, depth = 0, parentBranch = selected.branch || 'main') => (items || []).map(module => {
          const label = module.pendingCommitSha ? 'Pushed · parent pending' : module.dirty ? 'Modified' : 'Clean';
          const statusClass = module.pendingCommitSha ? 'pending' : module.dirty ? 'modified' : 'clean';
          const targetBranch = module.configuredBranch === '.' ? parentBranch : module.branch || 'main';
          return `<div class="source-control-submodule ${statusClass}" style="padding-left:${Math.min(depth, 8) * 12}px"><span class="source-control-submodule-dot"></span><div><strong>${esc(module.path)}</strong><span>${esc(module.owner + '/' + module.repo)} · ${esc(targetBranch)}</span></div><em>${label}</em></div>${renderSubmodules(module.children, depth + 1, targetBranch)}`;
        }).join('');
        const allSubmodules = [];
        const collectSubmodules = items => (items || []).forEach(module => { allSubmodules.push(module); collectSubmodules(module.children); });
        collectSubmodules(submoduleStatuses);
        const submoduleDirty = allSubmodules.some(module => module.dirty);
        const submoduleBlocked = allSubmodules.some(module => !module.canPush && (!!module.changes?.length || (module.children || []).some(child => child.dirty)));
        const submoduleElement = tree.querySelector('[data-submodules]');
        if (submoduleElement) {
          submoduleElement.innerHTML = submoduleStatuses.length ? renderSubmodules(submoduleStatuses) : '<div class="source-control-clean">No submodules</div>';
          submoduleElement.querySelectorAll('.source-control-submodule').forEach(row => {
            const path = row.querySelector('strong')?.textContent || '';
            if (!path) return;
            const actions = document.createElement('div');
            actions.className = 'source-control-submodule-actions';
            for (const [action, label] of [['rename','Rename'],['update','Update'],['remove','Remove']]) {
              const button = document.createElement('button');
              button.type = 'button';
              button.textContent = label;
              button.dataset.submoduleAction = action;
              button.dataset.submodulePath = path;
              actions.appendChild(button);
            }
            row.appendChild(actions);
          });
          submoduleElement.querySelectorAll('[data-submodule-action]').forEach(button => button.addEventListener('click', async () => {
            const action = button.dataset.submoduleAction;
            const path = button.dataset.submodulePath;
            const module = (state.gitSubmodules || []).find(item => !item.removed && item.path === path);
            if (!module) return;
            button.disabled = true;
            try {
              if (action === 'remove') {
                if (!window.confirm('Remove submodule "' + path + '" and discard its local contents? This is staged locally until you commit.')) return;
                state.removeGitSubmodule(path);
                showStatus('Removed ' + path + '. Commit to remove its gitlink from GitHub.');
              } else if (action === 'rename') {
                const prefix = module.parentPath ? module.parentPath + '/' : '';
                const current = module.path.slice(prefix.length);
                const nextPath = window.prompt('New submodule path (relative to its parent)', current);
                if (nextPath == null || !nextPath.trim()) return;
                state.renameGitSubmodule(path, nextPath.trim());
                showStatus('Renamed ' + path + '. Commit to update its gitlink path.');
              } else if (action === 'update') {
                const url = window.prompt('GitHub repository URL', module.url || 'https://github.com/' + module.owner + '/' + module.repo);
                if (url == null || !url.trim()) return;
                const branch = window.prompt('Branch (blank keeps the current/default branch; use . to follow parent)', module.configuredBranch || module.branch || '');
                if (branch == null) return;
                if (!window.confirm('Updating replaces the submodule contents at the selected revision and discards local edits inside it. Continue?')) return;
                await state.updateGitSubmodule({path, url:url.trim(), branch});
                showStatus('Updated ' + path + '. Commit to push the new pinned revision.');
              }
              renderShell();
              await refreshStatus();
            } catch (error) { showStatus(error.message || String(error), true); }
            finally { if (button.isConnected) button.disabled = false; }
          }));
        }

        const showHidden = !!state.behavior?.showHiddenFolders;
        const visibleChanges = [];
        let settingsChanged = false;
        for (const change of changes) {
          const path = String(change.path || '').replace(/^\/+/, '');
          if (path === '.editor' || path.startsWith('.editor/')) {
            settingsChanged = true;
            if (showHidden) visibleChanges.push(change);
          } else visibleChanges.push(change);
        }
        if (!showHidden && settingsChanged) visibleChanges.push({path:'.editor', type:'modified', settings:true});
        changesEl.innerHTML = visibleChanges.length ? visibleChanges.map(c => {
          if (c.settings) return `<div class="source-control-change"><span class="source-control-change-type source-modified">M</span><span>Settings changed</span></div>`;
          return `<button type="button" class="source-control-change source-control-change-open" data-diff-path="${esc(c.path)}" title="View changes in ${esc(c.path)}"><span class="source-control-change-type source-${c.type}">${c.type === 'modified' ? 'M' : c.type === 'added' ? 'A' : 'D'}</span><span>${esc(c.path)}</span><span class="source-control-diff-indicator">Diff</span></button>`;
        }).join('') : '<div class="source-control-clean">No changes</div>';
        changesEl.dataset.count = String(changes.length);
        changesEl.querySelectorAll('[data-diff-path]').forEach(row => row.addEventListener('click', () => openFileDiff(row.dataset.diffPath)));
        const button = tree.querySelector('[data-commit]');
        const isInitialCommit = !!remote.empty || !remote.commitSha;
        if (button) {
          button.disabled = commitBusy || (!changes.length && !submoduleDirty) || !canPush || submoduleBlocked;
          button.textContent = isInitialCommit ? 'Initial Commit & Push' : 'Commit & Push';
          button.title = canPush ? (isInitialCommit ? 'Create the first commit on this empty GitHub repository.' : '') : 'You do not have push permission for this repository.';
        }
        if (!canPush) showStatus('This repository is read-only for your GitHub account.', true);
        else if (submoduleBlocked) showStatus('A modified submodule is read-only. Grant push access to its repository or discard its changes.', true);
        else if (remote.truncated) showStatus('GitHub truncated the remote tree; large repositories may need a more focused sync later.', true);
        else if (isInitialCommit && changes.length) showStatus('This GitHub repository has no commits yet. Your next commit will become its initial commit.');
        else clearStatus();
      } catch (e) {
        if (token !== statusToken) return;
        changesEl.innerHTML = `<div class="source-control-error">${esc(e.message || String(e))}</div>`;
        const button = tree.querySelector('[data-commit]');
        if (button) button.disabled = true;
      }
    }

    async function openFileDiff(path) {
      if (!state.fs || !selected.repo) return;
      // Recompute the working-tree comparison every time a diff is opened.
      // This prevents a previously-opened/cached change snapshot from being
      // used after the file or remote branch has changed.
      await refreshStatus();
      const snapshot = currentDiffState;
      if (!snapshot) return;
      const change = snapshot.changes.find(item => item.path === path);
      if (!change) return;
      const oldEntry = (snapshot.remote.tree || []).find(entry => entry.path === path && entry.type === 'blob');
      const fsPath = change.fsPath || path;
      const tab = openDiffTab?.({
        title:'Diff: ' + path.split('/').pop(),
        diffData:{
          path,
          fsPath,
          type:change.type,
          owner:selected.owner,
          repo:selected.repo,
          oldSha:oldEntry?.sha || null,
          // Read the file again here and normalize the filesystem's binary
          // representation instead of carrying compareWorkingTree's buffer
          // through the Workbench tab object.
          newBytes: (() => {
            try {
              const raw = state.fs.readFileSync(fsPath, 'binary');
              if (raw == null) throw new Error('Workspace file is unavailable: ' + fsPath);
              if (raw instanceof Uint8Array) return raw;
              if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
              if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
              if (typeof raw === 'string') {
                const bytes = new Uint8Array(raw.length);
                for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i) & 255;
                return bytes;
              }
              return new Uint8Array(raw || []);
            } catch (_) { return change.data || new Uint8Array(); }
          })()
        }
      });
      if (!tab) showStatus('Could not open the diff viewer.', true);
    }

    async function loadHistory() {
      const token = ++historyToken;
      const historyEl = tree.querySelector('[data-history]');
      if (!historyEl || !selected.repo) return;
      historyEl.innerHTML = '<div class="source-control-loading">Loading commits…</div>';
      try {
        const commits = await github.listCommits(selected.owner, selected.repo, selected.branch || 'main', 20);
        if (token !== historyToken) return;
        historyEl.innerHTML = commits.length ? commits.map(commit => `<button type="button" class="source-control-commit-row" data-commit-sha="${esc(commit.sha)}"><div><strong>${esc(commit.message || '(no message)')}</strong><span>${esc(commit.author)} · ${commit.date ? new Date(commit.date).toLocaleString() : ''}</span></div><code>${esc(commit.sha.slice(0, 7))}</code></button>`).join('') : '<div class="source-control-empty-inline">No commits on this branch.</div>';
        bindCommitHistory(historyEl);
      } catch (e) {
        if (token === historyToken) historyEl.innerHTML = `<div class="source-control-error">${esc(e.message || String(e))}</div>`;
      }
    }

    async function openCommitRestore(commitSha) {
      if (localGitMergeState) { showStatus('Cannot restore a commit while a merge is in progress. Continue or abort the merge first.', true); return; }
      if (!selected.repo || !commitSha) return;
      let commit = null;
      try {
        const commits = await github.listCommits(selected.owner, selected.repo, selected.branch || 'main', 100);
        commit = commits.find(item => item.sha === commitSha) || {sha:commitSha, message:'Selected commit', author:'Unknown', date:''};
      } catch (_) {
        commit = {sha:commitSha, message:'Selected commit', author:'Unknown', date:''};
      }

      const existing = document.querySelector('.source-control-restore-modal');
      existing?.remove();
      const modal = document.createElement('div');
      modal.className = 'source-control-restore-modal';
      modal.innerHTML = `<div class="source-control-restore-dialog" role="dialog" aria-modal="true">
        <div class="source-control-restore-title">Return workspace to this commit?</div>
        <div class="source-control-restore-info"><strong>${esc(commit.message || '(no message)')}</strong><span>${esc(commit.author || 'Unknown')} · ${commit.date ? new Date(commit.date).toLocaleString() : ''}</span><code>${esc(commit.sha.slice(0, 7))}</code></div>
        <p>This changes the local workspace to exactly match this commit. Nothing is pushed yet. You can review the changes and make a new commit to create an undo/revert commit on the branch.</p>
        <div class="source-control-restore-actions"><button data-restore-cancel>Cancel</button><button data-restore-confirm class="primary">Restore Workspace</button></div>
        <div data-restore-status class="source-control-restore-status"></div>
      </div>`;
      document.body.appendChild(modal);
      const close = () => modal.remove();
      modal.querySelector('[data-restore-cancel]').onclick = close;
      modal.addEventListener('click', e => { if (e.target === modal) close(); });
      const confirmButton = modal.querySelector('[data-restore-confirm]');
      const status = modal.querySelector('[data-restore-status]');
      confirmButton.onclick = async () => {
        confirmButton.disabled = true;
        confirmButton.textContent = 'Restoring…';
        status.textContent = '';
        try {
          if (localGitMergeState) throw new Error('Cannot restore a commit while a merge is in progress. Continue or abort the merge first.');
          if (typeof JSZip === 'undefined') throw new Error('JSZip is unavailable, so the commit archive cannot be restored.');
          const ignoreNodeModules = state.behavior?.ignoreNodeModules !== false;
          const isNodeModulesPath = path => ignoreNodeModules && String(path || '').replace(/^\/+/, '').split('/').includes('node_modules');
          const isGitMetadataPath = path => {
            const normalized = String(path || '').replace(/^\/+/, '');
            return normalized === '.git' || normalized.startsWith('.git/');
          };
          const formatBytes = value => {
            const size = Number(value) || 0;
            if (size < 1024) return size + ' B';
            if (size < 1024 * 1024) return (size / 1024).toFixed(size < 10240 ? 1 : 0) + ' KB';
            return (size / (1024 * 1024)).toFixed(size < 10 * 1024 * 1024 ? 1 : 0) + ' MB';
          };

          // A ZIP archive replaces thousands of serial Git blob requests with
          // one streamed download. GitHub accepts a commit SHA as the archive ref.
          const archive = await github.downloadArchive(selected.owner, selected.repo, commitSha, {
            onProgress(received, total) {
              status.textContent = total
                ? `Downloading commit archive… ${formatBytes(received)} / ${formatBytes(total)}`
                : `Downloading commit archive… ${formatBytes(received)} received`;
            }
          });
          if (!archive?.size) throw new Error('GitHub returned an empty commit archive.');

          status.textContent = 'Inspecting commit archive…';
          const zip = await JSZip.loadAsync(archive, {
            onUpdate(meta) {
              status.textContent = `Inspecting commit archive… ${Math.round(Number(meta?.percent) || 0)}%`;
            }
          });
          const archiveEntries = [];
          const topLevels = new Set();
          let hasRootFile = false;
          zip.forEach((relativePath, entry) => {
            const path = String(relativePath || '').replace(/^\/+|\/+$/g, '');
            if (!path) return;
            const parts = path.split('/');
            if (parts.length === 1) {
              if (!entry.dir) hasRootFile = true;
              return;
            }
            topLevels.add(parts[0]);
            archiveEntries.push({path, entry});
          });

          // GitHub wraps repository archives in a single <repo>-<sha> folder.
          const wrapper = !hasRootFile && topLevels.size === 1 && archiveEntries.length ? [...topLevels][0] : '';
          const files = archiveEntries
            .filter(item => !item.entry.dir)
            .map(item => ({
              path: wrapper && item.path.startsWith(wrapper + '/') ? item.path.slice(wrapper.length + 1) : item.path,
              entry: item.entry
            }))
            .filter(item => item.path && item.path !== '.git' && !item.path.startsWith('.git/') && !isNodeModulesPath(item.path));

          // Extract a few files at a time. This keeps the UI responsive without
          // creating thousands of concurrent decompression jobs.
          const restoredFiles = new Array(files.length);
          let cursor = 0;
          let extracted = 0;
          const workers = Array.from({length:Math.min(8, files.length)}, async () => {
            while (cursor < files.length) {
              const index = cursor++;
              const item = files[index];
              restoredFiles[index] = {path:item.path, bytes:await item.entry.async('uint8array')};
              extracted++;
              if (extracted % 20 === 0 || extracted === files.length) {
                status.textContent = `Extracting files… ${extracted}/${files.length}`;
              }
            }
          });
          await Promise.all(workers);

          // Replace the workspace while preserving node_modules when the
          // editor's ignoreNodeModules setting is enabled.
          status.textContent = 'Removing files from the current workspace…';
          const localPaths = state.fs.listFilesSync().map(path => String(path).replace(/^\/+/, '')).filter(Boolean);
          for (const path of localPaths) {
            if (!isNodeModulesPath(path) && !isGitMetadataPath(path)) state.fs.deleteFileSync(path);
          }
          const localDirs = typeof state.fs.listDirectoriesSync === 'function'
            ? state.fs.listDirectoriesSync().map(path => String(path).replace(/^\/+/, '')).filter(Boolean)
            : [];
          const preservedNodeModulesDirs = ignoreNodeModules ? localDirs.filter(isNodeModulesPath) : [];
          for (const dir of localDirs.sort((a,b) => b.split('/').length - a.split('/').length)) {
            if (isGitMetadataPath(dir) || isNodeModulesPath(dir) || preservedNodeModulesDirs.some(path => path.startsWith(dir + '/'))) continue;
            state.fs.deleteDirectorySync?.(dir);
          }

          for (let index = 0; index < restoredFiles.length; index++) {
            const file = restoredFiles[index];
            state.fs.writeFileSync(file.path, file.bytes);
            if ((index + 1) % 20 === 0 || index + 1 === restoredFiles.length) {
              status.textContent = `Writing files… ${index + 1}/${restoredFiles.length}`;
            }
          }
          if (state.loadGitSubmodules) {
            status.textContent = 'Loading submodules from restored commit…';
            await state.loadGitSubmodules(selected.owner, selected.repo, commitSha, selected.branch || 'main');
          }
          state.markDirty?.();
          state.runDebugRefresh?.();
          state.refreshExplorer?.();
          close();
          await refreshStatus();
          showStatus(`Workspace restored to ${commitSha.slice(0, 7)}. Review the changes and commit them to create a new revert point.`);
        } catch (e) {
          status.textContent = e.message || String(e);
          confirmButton.disabled = false;
          confirmButton.textContent = 'Restore Workspace';
        }
      };
    }

    async function commit() {
      const button = tree.querySelector('[data-commit]');
      const message = tree.querySelector('[data-commit-message]')?.value || '';
      if (!button || button.disabled || commitBusy) return;
      commitBusy = true;
      button.disabled = true;
      button.textContent = 'Pushing…';
      clearStatus();
      try {
        const result = await github.commitWorkspaceAndPush({owner:selected.owner, repo:selected.repo, branch:selected.branch || 'main', message, fs:state.fs, submodules:state.gitSubmodules || []});
        if (!result.changed) {
          showStatus('Nothing to commit.');
          return;
        }
        if (state.gitRemote?.provider === 'github') state.gitRemote.revision = result.commitSha;
        state.saveProjectMetadata?.();
        state.saveGitSubmodules?.();
        tree.querySelector('[data-commit-message]').value = '';
        showStatus(`Committed ${result.commitSha.slice(0, 7)} and pushed to ${selected.branch || 'main'}.`);
        // GitHub can briefly lag when the branch ref is read immediately after
        // a push. Wait for the new head before repainting the sidebar so the
        // changes/history view does not require leaving and reopening it.
        for (let attempt = 0; attempt < 8; attempt++) {
          const remote = await github.getRemoteState(selected.owner, selected.repo, selected.branch || 'main').catch(() => null);
          if (remote?.commitSha === result.commitSha) break;
          await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
        }
        await refreshStatus();
        await loadHistory();
      } catch (e) {
        state.saveGitSubmodules?.();
        showStatus(e.message || String(e), true);
        await refreshStatus();
      } finally {
        commitBusy = false;
        const currentButton = tree.querySelector('[data-commit]');
        if (currentButton) currentButton.textContent = 'Commit & Push';
        await refreshStatus();
      }
    }

    function showStatus(message, error = false) {
      const el = tree.querySelector('[data-status]');
      if (!el) return;
      el.textContent = message || '';
      el.classList.toggle('error', !!error);
    }
    function clearStatus() { showStatus(''); }
    return {show};
  };
})();

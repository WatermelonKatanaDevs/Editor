(function() {
  const root = window.EditorSidebar = window.EditorSidebar || {};
  root.Search = function(options) {
    const {tree, state, onOpenResult, scheduleWorkspaceLayoutSave} = options;
    const PAGE_SIZE = 100;
    const MAX_RESULTS = 2000;
    let timer = 0;
    let lastSearchQuery = null;
    let currentResults = [];
    let visibleResultCount = PAGE_SIZE;
    const textExtensions = new Set(['js','mjs','cjs','ts','tsx','jsx','json','html','htm','css','md','txt','xml','svg','yaml','yml','py','java','c','h','cpp','hpp','cc','rs','go','wgsl','glsl','vert','frag','shader','toml','ini','env','sh','bat','ps1','vue','svelte']);

    function isTextFile(path) {
      const name = String(path).split('/').pop() || '';
      const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
      return textExtensions.has(ext) || !ext;
    }

    function clearSearchTimer() {
      if (timer) {
        clearTimeout(timer);
        timer = 0;
      }
    }

    function search(query, force = false) {
      query = String(query || '').trim();
      if (!force && query === lastSearchQuery) return;
      lastSearchQuery = query;
      visibleResultCount = PAGE_SIZE;

      if (!query) {
        currentResults = [];
        render([], 'Type a search term to search the workspace.');
        return;
      }

      const files = state.fs?.listFilesSync?.() || [];
      const results = [];
      const needle = query.toLowerCase();

      for (const path of files) {
        if (!isTextFile(path)) continue;
        try {
          const text = String(state.fs.readFileSync(path, 'utf8') || '');
          const lines = text.split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const lower = line.toLowerCase();
            let from = 0;
            while (from < line.length) {
              const col = lower.indexOf(needle, from);
              if (col < 0) break;
              results.push({path, line: i + 1, column: col + 1, text: line});
              if (results.length >= MAX_RESULTS) break;
              from = col + Math.max(needle.length, 1);
            }
            if (results.length >= MAX_RESULTS) break;
          }
        } catch (_) {}
        if (results.length >= MAX_RESULTS) break;
      }

      currentResults = results;
      render(results, results.length ? '' : `No results for “${query}”.`);
    }

    function render(results, message) {
      let input = tree.querySelector('.sidebar-search-input');
      let container = tree.querySelector('.sidebar-search-results');

      if (!input || !container) {
        tree.innerHTML = `<div class="sidebar-search"><input class="sidebar-search-input" type="search" placeholder="Search" spellcheck="false"><div class="sidebar-search-results"></div></div>`;
        input = tree.querySelector('.sidebar-search-input');
        container = tree.querySelector('.sidebar-search-results');

        input.addEventListener('input', () => {
          clearSearchTimer();
          timer = setTimeout(() => {
            timer = 0;
            search(input.value);
          }, 100);
        });

        input.addEventListener('keydown', event => {
          if (event.key === 'Enter') {
            event.preventDefault();
            clearSearchTimer();
            search(input.value, true);
          }
        });

        input.addEventListener('change', () => {
          clearSearchTimer();
          search(input.value);
        });
      }

      // Only replace descendants of the results container. The search input and
      // its listeners remain mounted while results are refreshed or paged.
      container.replaceChildren();

      if (message) {
        const messageElement = document.createElement('div');
        messageElement.className = 'sidebar-search-message';
        messageElement.textContent = message;
        container.appendChild(messageElement);
        return;
      }

      const groups = new Map();
      const displayedResults = results.slice(0, visibleResultCount);
      for (const result of displayedResults) {
        if (!groups.has(result.path)) groups.set(result.path, []);
        groups.get(result.path).push(result);
      }

      const resultCountsByPath = new Map();
      for (const result of currentResults) {
        resultCountsByPath.set(result.path, (resultCountsByPath.get(result.path) || 0) + 1);
      }

      for (const [path, matches] of groups) {
        const group = document.createElement('div');
        group.className = 'sidebar-search-file';

        const fileName = document.createElement('div');
        fileName.className = 'sidebar-search-file-name';
        fileName.appendChild(document.createTextNode(path));

        const matchCount = document.createElement('span');
        matchCount.textContent = String(resultCountsByPath.get(path) || 0);
        fileName.appendChild(matchCount);
        group.appendChild(fileName);

        for (const result of matches) {
          const row = document.createElement('button');
          row.type = 'button';
          row.className = 'sidebar-search-result';
          row.title = `${path}:${result.line}:${result.column}`;

          const location = document.createElement('span');
          location.className = 'sidebar-search-location';
          location.textContent = String(result.line);

          const line = document.createElement('span');
          line.className = 'sidebar-search-line';
          const text = result.text.length > 180 ? result.text.slice(0, 180) + '…' : result.text;
          line.textContent = text.trim() || ' ';

          row.append(location, line);
          row.addEventListener('click', () => onOpenResult?.(result.path, result.line, result.column));
          group.appendChild(row);
        }

        container.appendChild(group);
      }

      if (results.length > visibleResultCount) {
        const viewMore = document.createElement('button');
        viewMore.type = 'button';
        viewMore.className = 'sidebar-search-view-more';
        viewMore.textContent = 'View More';
        viewMore.addEventListener('click', () => {
          visibleResultCount = Math.min(visibleResultCount + PAGE_SIZE, currentResults.length);
          render(currentResults, '');
        });
        container.appendChild(viewMore);
      }
    }

    return {
      show() {
        clearSearchTimer();
        tree.classList.remove('activity-collapsed');
        render([], 'Type a search term to search the workspace.');
        scheduleWorkspaceLayoutSave();
      }
    };
  };
})();

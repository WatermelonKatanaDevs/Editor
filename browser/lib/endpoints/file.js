// dependencies:
// network.js
// filesystem.js
(function() {
  function fileEndpointMimeType(path) {
    const extension = String(path || '').split('?')[0].split('#')[0].split('.').pop().toLowerCase();
    const types = {
      html:'text/html', htm:'text/html', css:'text/css',
      js:'text/javascript', mjs:'text/javascript', cjs:'text/javascript',
      json:'application/json', map:'application/json', txt:'text/plain', md:'text/markdown',
      xml:'application/xml', svg:'image/svg+xml',
      png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif',
      webp:'image/webp', avif:'image/avif', ico:'image/x-icon', bmp:'image/bmp',
      woff:'font/woff', woff2:'font/woff2', ttf:'font/ttf', otf:'font/otf',
      mp3:'audio/mpeg', wav:'audio/wav', ogg:'audio/ogg', m4a:'audio/mp4',
      mp4:'video/mp4', webm:'video/webm', wasm:'application/wasm', pdf:'application/pdf',
      zip:'application/zip', piskel:'application/json'
    };
    return types[extension] || 'application/octet-stream';
  }

  class FileEndpoint extends NetworkEndpoint {
    constructor(filesystem = null) {
      super(true, true);
      this.filesystem = filesystem;
      this.domain = 'file:///';
      this.path = '/';
      this.rootfolder = '/';
      this.__editorFileEndpoint = true;
    }

    resolvePath(requestUrl) {
      let url;
      try { url = requestUrl instanceof URL ? requestUrl : new URL(String(requestUrl || '')); }
      catch (_) { return null; }
      if (url.protocol !== 'file:' || url.hostname || url.username || url.password) return null;

      let decoded;
      try { decoded = decodeURIComponent(url.pathname || '/'); }
      catch (_) { return null; }
      const parts = [];
      for (const part of decoded.replace(/\\/g, '/').split('/')) {
        if (!part || part === '.') continue;
        if (part === '..') {
          if (!parts.length) return null;
          parts.pop();
          continue;
        }
        if (part.includes('\0')) return null;
        parts.push(part);
      }
      return parts.join('/');
    }

    getFile(path) {
      const filesystem = this.filesystem;
      if (!filesystem || typeof filesystem.existsSync !== 'function' || path == null) return null;

      // file:/// represents the repository root; directory URLs use their
      // index.html when one exists. Files are always resolved from the active
      // workspace root, never from the Run Configuration's project subfolder.
      let filePath = path;
      if (!filePath || filePath.endsWith('/')) {
        const indexPath = (filePath ? filePath.replace(/\/+$/, '') + '/' : '') + 'index.html';
        if (filesystem.existsSync(indexPath)) filePath = indexPath;
        else return null;
      } else if (filesystem.isDirectorySync?.(filePath)) {
        const indexPath = filePath + '/index.html';
        if (filesystem.existsSync(indexPath)) filePath = indexPath;
        else return null;
      }

      if (!filesystem.existsSync(filePath) || filesystem.isDirectorySync?.(filePath)) return null;
      const data = filesystem.readFileSync(filePath, 'binary');
      return data == null ? null : { path: filePath, data };
    }

    createResponse(file, requestUrl, method = 'GET') {
      if (!file) {
        return new Response('File not found', {
          status: 404,
          statusText: 'Not Found',
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      }
      const body = method === 'HEAD' ? null : file.data;
      return new Response(body, {
        status: 200,
        statusText: 'OK',
        headers: {
          'Content-Type': fileEndpointMimeType(file.path),
          'Content-Length': String(file.data.byteLength ?? file.data.length ?? 0),
          'X-Content-Type-Options': 'nosniff'
        }
      });
    }

    async handleRequest(request) {
      let url;
      try { url = new URL(request.url); } catch (_) { return null; }
      if (url.protocol !== 'file:') return null;
      const path = this.resolvePath(url);
      if (path == null) return new Response('Invalid file URL', { status: 400, headers: { 'Content-Type': 'text/plain' } });
      const method = String(request.method || 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') {
        return new Response('Method Not Allowed', {
          status: 405,
          headers: { Allow: 'GET, HEAD', 'Content-Type': 'text/plain' }
        });
      }
      return this.createResponse(this.getFile(path), request.url, method);
    }

    handleSyncRequest(request) {
      let url;
      try { url = new URL(request.url); } catch (_) { return null; }
      if (url.protocol !== 'file:') return null;
      const path = this.resolvePath(url);
      if (path == null) {
        return createSyncNetworkResponse(400, 'Bad Request', { 'Content-Type': 'text/plain' }, 'Invalid file URL', request.url);
      }
      const method = String(request.method || 'GET').toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') {
        return createSyncNetworkResponse(405, 'Method Not Allowed', { Allow: 'GET, HEAD', 'Content-Type': 'text/plain' }, 'Method Not Allowed', request.url);
      }
      const file = this.getFile(path);
      if (!file) {
        return createSyncNetworkResponse(404, 'Not Found', { 'Content-Type': 'text/plain' }, 'File not found', request.url);
      }
      return createSyncNetworkResponse(200, 'OK', {
        'Content-Type': fileEndpointMimeType(file.path),
        'Content-Length': String(file.data.byteLength ?? file.data.length ?? 0),
        'X-Content-Type-Options': 'nosniff'
      }, method === 'HEAD' ? null : file.data, request.url);
    }

    async handleSocket() {
      return null;
    }
  }

  window.FileEndpoint = FileEndpoint;
})();

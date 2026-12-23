(function () {
  class NodeConsoleTerminal {
    constructor(output, input, send, prompt, ensureRunner) {
      this.output = output;
      this.input = input;
      this.send = send;
      this.prompt = prompt;
      this.ensureRunner = typeof ensureRunner === 'function' ? ensureRunner : null;
      this.runner = null;
      this.boundConsole = null;
      this.boundTerminalWrite = null;
      this.boundError = null;
      this.pendingInput = null;
      this.defaultInputType = input?.type || 'text';
      this.defaultInputPlaceholder = input?.placeholder || '';
      this.console = new BrowserConsole(output, {
        urlCache: {}
      });

      this.onSendClick = () => this.run();
      this.onInputKeyDown = event => {
        if (event.key === 'Enter') {
          event.preventDefault();
          this.run();
        }
      };

      send?.addEventListener('click', this.onSendClick);
      input?.addEventListener('keydown', this.onInputKeyDown);
    }

    attach(runner) {
      if (this.runner) {
        if (this.runner !== runner && this.pendingInput) {
          this.cancelInput(this.pendingInput.requestId);
        }
        if (this.boundConsole) {
          this.runner.removeEventListener?.('console', this.boundConsole);
        }
        if (this.boundTerminalWrite) {
          this.runner.removeEventListener?.('terminalwrite', this.boundTerminalWrite);
        }
        if (this.boundError) {
          this.runner.removeEventListener?.('error', this.boundError);
        }
        this.runner.setTerminalInputHandler?.(null, this);
      }

      this.runner = runner;
      this.boundConsole = null;
      this.boundTerminalWrite = null;
      this.boundError = null;

      if (runner) {
        this.boundConsole = (method, args) => {
          if (method === 'error') this.console.error(...args || []);
          else if (method === 'warn') this.console.warn(...args || []);
          else if (method === 'logText') this.console.logText(...args || []);
          else this.console.log(...args || []);
        };
        this.boundTerminalWrite = (stream, text) => this.write(text, stream);
        this.boundError = (error, source) => {
          const prefix = source ? String(source) + ': ' : '';
          this.console.error(prefix, error instanceof Error ? error : error || 'Unknown runtime error');
        };

        runner.addEventListener?.('console', this.boundConsole);
        runner.addEventListener?.('terminalwrite', this.boundTerminalWrite);
        runner.addEventListener?.('error', this.boundError);
        runner.setTerminalInputHandler?.(this, this);
      }

      this.updatePrompt();
    }

    write(text, stream = 'stdout') {
      const value = String(text ?? '');
      if (!value) return;
      if (stream === 'stderr') this.console.error(value);
      else this.console.logText(value);
    }

    requestInput(options = {}) {
      if (!this.input) {
        return Promise.reject(new Error('The editor terminal input control is unavailable.'));
      }
      if (this.pendingInput) {
        return Promise.reject(new Error('The editor terminal already has an active input request.'));
      }

      return new Promise((resolve, reject) => {
        this.pendingInput = {
          requestId: options.requestId,
          resolve,
          reject,
          echo: options.echo !== false
        };

        this.input.value = '';
        this.input.type = options.password ? 'password' : this.defaultInputType;
        this.input.placeholder = options.password
          ? 'Enter password and press Enter'
          : 'Enter a response and press Enter';
        if (this.prompt) this.prompt.textContent = options.password ? 'Password:' : '>';
        this.input.focus();
      });
    }

    cancelInput(requestId) {
      const pending = this.pendingInput;
      if (!pending || (requestId != null && pending.requestId !== requestId)) return false;

      this.pendingInput = null;
      if (this.input) this.input.value = '';
      this.restoreInput();
      const error = new Error('The terminal input request was cancelled.');
      error.name = 'AbortError';
      error.code = 'ABORT_ERR';
      pending.reject(error);
      return true;
    }

    restoreInput() {
      if (this.input) {
        this.input.type = this.defaultInputType;
        this.input.placeholder = this.defaultInputPlaceholder;
      }
      this.updatePrompt();
    }

    async runCommand(command) {
      const cmd = String(command || '').trim();
      if (!cmd) return;

      this.console.add(this.console.styledSpan('$ ' + cmd, 'log-command'));
      try {
        if (!this.runner && this.ensureRunner) await this.ensureRunner();
        if (!this.runner) {
          throw new Error('Node runtime setup completed without attaching a runtime.');
        }
        return await this.runner.terminalCommand(cmd);
      } finally {
        this.updatePrompt();
      }
    }

    async run() {
      if (this.pendingInput) {
        const pending = this.pendingInput;
        const answer = String(this.input?.value ?? '');
        if (this.input) this.input.value = '';
        this.pendingInput = null;
        this.restoreInput();
        if (pending.echo) this.write(answer + '\n');
        pending.resolve(answer);
        return;
      }

      const command = this.input?.value.trim();
      if (!command) return;
      this.input.value = '';

      try {
        await this.runCommand(command);
      } catch (error) {
        this.console.error(error);
      }
    }

    updatePrompt() {
      if (this.pendingInput) return;
      if (this.prompt) {
        this.prompt.textContent = this.runner?.cwd
          ? this.runner.cwd + ' $'
          : '$';
      }
    }

    clear() {
      this.console.clear();
    }

    dispose() {
      this.cancelInput();
      if (this.runner) {
        if (this.boundConsole) {
          this.runner.removeEventListener?.('console', this.boundConsole);
        }
        if (this.boundTerminalWrite) {
          this.runner.removeEventListener?.('terminalwrite', this.boundTerminalWrite);
        }
        if (this.boundError) {
          this.runner.removeEventListener?.('error', this.boundError);
        }
        this.runner.setTerminalInputHandler?.(null, this);
      }
      this.send?.removeEventListener('click', this.onSendClick);
      this.input?.removeEventListener('keydown', this.onInputKeyDown);
      this.boundConsole = null;
      this.boundTerminalWrite = null;
      this.boundError = null;
      this.runner = null;
    }
  }

  window.NodeConsoleTerminal = NodeConsoleTerminal;
  window.NodeTerminal = NodeConsoleTerminal;
})();

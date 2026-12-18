'use strict';

const readline = require('readline');
const vm = require('vm');
const util = require('util');
const processObject = require('process');

const REPL_MODE_SLOPPY = Symbol('repl-sloppy');
const REPL_MODE_STRICT = Symbol('repl-strict');

class Recoverable extends SyntaxError {
  constructor(error) {
    super(error?.message || String(error));
    this.name = 'Recoverable';
    if (error?.stack) this.stack = error.stack;
    if (error?.code) this.code = error.code;
  }
}

function writer(value) {
  return util.inspect(value, {
    colors: false,
    depth: 2,
    compact: true,
    breakLength: 80
  });
}

function isRecoverableSyntaxError(error) {
  if (!(error instanceof SyntaxError)) return false;
  return /unexpected end of input|unterminated (?:string|template)|expected an? expression|missing\s*\)/i.test(error.message);
}

function defaultEval(command, context, filename, callback) {
  try {
    const result = context === globalThis
      ? vm.runInThisContext(command, { filename })
      : vm.runInContext(command, context, { filename });
    callback(null, result);
  } catch (error) {
    callback(isRecoverableSyntaxError(error) ? new Recoverable(error) : error);
  }
}

class REPLServer extends readline.Interface {
  constructor(options = {}) {
    const settings = typeof options === 'string'
      ? { prompt: options }
      : { ...(options || {}) };
    const input = settings.input ?? processObject.stdin;
    const output = settings.output ?? processObject.stdout;

    super({
      input,
      output,
      terminal: settings.terminal,
      historySize: settings.historySize,
      removeHistoryDuplicates: settings.removeHistoryDuplicates,
      crlfDelay: settings.crlfDelay,
      completer: settings.completer
    });

    this.input = input;
    this.output = output;
    this.promptString = settings.prompt === undefined ? '> ' : String(settings.prompt);
    this.setPrompt(this.promptString);
    this.filename = settings.filename || '[repl]';
    this.ignoreUndefined = settings.ignoreUndefined !== false;
    this.writer = typeof settings.writer === 'function' ? settings.writer : writer;
    this.eval = typeof settings.eval === 'function' ? settings.eval : defaultEval;
    this.useGlobal = !!settings.useGlobal;
    this.context = this.useGlobal
      ? globalThis
      : vm.createContext(settings.context && typeof settings.context === 'object'
        ? settings.context
        : {});
    this.commands = Object.create(null);
    this._closedByRepl = false;
    this._exitEmitted = false;
    this._pendingCommand = '';

    this.on('line', line => this._evaluateLine(line));
    this.on('SIGINT', () => {
      if (this._pendingCommand) {
        this._pendingCommand = '';
        this.displayPrompt();
      } else {
        this.close();
      }
    });
    this.once('close', () => {
      if (this._exitEmitted) return;
      this._exitEmitted = true;
      this.emit('exit');
    });

    this.defineCommand('break', {
      help: 'Cancel the current multiline input.',
      action() {
        this._pendingCommand = '';
        this.displayPrompt();
      }
    });
    this.defineCommand('clear', {
      help: 'Reset the REPL context.',
      action() {
        this.context = this.useGlobal ? globalThis : vm.createContext({});
        this.emit('reset', this.context);
        this.displayPrompt();
      }
    });
    this.defineCommand('exit', {
      help: 'Exit the REPL.',
      action() {
        this.close();
      }
    });
    this.defineCommand('help', {
      help: 'Show this help message.',
      action() {
        const commands = Object.entries(this.commands)
          .map(([name, command]) => '  .' + name + (command.help ? ' - ' + command.help : ''))
          .join('\n');
        this.output.write(commands + '\n');
        this.displayPrompt();
      }
    });

    this.displayPrompt();
  }

  displayPrompt(preserveCursor) {
    if (this.closed) return;
    this.setPrompt(this._pendingCommand ? '... ' : this.promptString);
    this.prompt(preserveCursor);
  }

  defineCommand(keyword, command) {
    if (typeof keyword !== 'string' || !keyword || /[\s.]/.test(keyword)) {
      throw new TypeError('The command name must be a non-empty string without whitespace or dots.');
    }
    if (typeof command === 'function') command = { action: command };
    if (!command || typeof command.action !== 'function') {
      throw new TypeError('The command must provide an action function.');
    }
    this.commands[keyword] = {
      help: command.help === undefined ? '' : String(command.help),
      action: command.action
    };
  }

  clearBufferedCommand() {
    this._pendingCommand = '';
    this.displayPrompt();
  }

  _writeResult(error, result) {
    if (error) {
      const message = error.stack || error.message || String(error);
      this.output.write(String(message) + '\n');
      if (this.listenerCount('error') > 0) this.emit('error', error);
      return;
    }

    if (result === undefined && this.ignoreUndefined) return;
    this.output.write(this.writer(result) + '\n');
  }

  _evaluateLine(line) {
    if (this.closed) return;

    const sourceLine = String(line);
    const input = this._pendingCommand
      ? this._pendingCommand + '\n' + sourceLine
      : sourceLine;
    this._pendingCommand = '';

    if (!input.trim()) {
      this.displayPrompt();
      return;
    }

    const commandMatch = /^\.([a-zA-Z][\w-]*)(?:\s+(.*))?$/.exec(input.trim());
    if (commandMatch && !input.includes('\n')) {
      const command = this.commands[commandMatch[1]];
      if (!command) {
        this.output.write('Invalid REPL command: .' + commandMatch[1] + '\n');
        this.displayPrompt();
        return;
      }

      try {
        command.action.call(this, commandMatch[2] || '');
      } catch (error) {
        this._writeResult(error);
        this.displayPrompt();
      }
      return;
    }

    let completed = false;
    const finish = (error, result) => {
      if (completed || this.closed) return;
      completed = true;

      if (error instanceof Recoverable) {
        this._pendingCommand = input;
        this.displayPrompt();
        return;
      }

      try {
        this._writeResult(error, result);
      } catch (writeError) {
        this.emit('error', writeError);
      }
      this.displayPrompt();
    };

    try {
      const result = this.eval(input, this.context, this.filename, finish);
      if (result && typeof result.then === 'function') {
        result.then(value => finish(null, value), error => finish(error));
      }
    } catch (error) {
      finish(error);
    }
  }

  close() {
    if (this.closed) return this;
    this._closedByRepl = true;
    super.close();
    return this;
  }
}

function start(options) {
  return new REPLServer(options);
}

module.exports = {
  start,
  writer,
  REPLServer,
  REPL_MODE_SLOPPY,
  REPL_MODE_STRICT,
  Recoverable
};

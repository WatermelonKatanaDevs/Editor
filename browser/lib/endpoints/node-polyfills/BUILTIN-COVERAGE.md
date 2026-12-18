# Node.js builtin coverage audit

**Compatibility baseline:** Node.js v22.24.0  
**Registry:** `browser/lib/endpoints/app.js` → `builtinRegistry`  
**Implementations:** `browser/lib/endpoints/node-polyfills/`

## Result

The public builtin surface contains **72 entry points**: **68 optional-prefix names** (available with or without `node:`) and **4 prefix-only names**. Every registry entry maps to a concrete implementation asset. Every public builtin source asset is represented in the registry.

The registry is the shared source of truth for module resolution, `module.isBuiltin()`, `module.builtinModules`, and `process.getBuiltinModule()`. Prefix-only names are recognized only when requested with `node:` and are excluded from `module.builtinModules`, matching Node's CommonJS loader rules.

The underscore-prefixed HTTP, stream, and TLS IDs are included because Node v22.24.0 exposes them to the builtin loader. They are not `internal/*` modules. They are low-level interfaces, but they are still part of the user-loadable builtin inventory.

## Complete inventory

| Builtin specifier | Prefix requirement | Coverage | Deprecated | Notes |
|---|---|---|---|---|
| `_http_agent` | Optional | Partially implemented | No | Browser-compatible Agent/globalAgent and connection naming; no Node socket-pool internals. |
| `_http_client` | Optional | Partially implemented | No | Browser-backed ClientRequest/request/get implementation with limited Node request semantics. |
| `_http_common` | Optional | Partially implemented | No | HTTP methods/status/header validation and browser-header conversion helpers. |
| `_http_incoming` | Optional | Partially implemented | No | IncomingMessage stream adapter over browser request bodies. |
| `_http_outgoing` | Optional | Partially implemented | No | OutgoingMessage header/state compatibility over the browser response adapter. |
| `_http_server` | Optional | Partially implemented | No | Virtual HTTP server and ServerResponse adapter; not an OS network server. |
| `_stream_duplex` | Optional | Partially implemented | No | Browser-compatible Duplex built from the local Readable and Writable classes. |
| `_stream_passthrough` | Optional | Partially implemented | No | PassThrough stream built on the local Transform implementation. |
| `_stream_readable` | Optional | Partially implemented | No | Browser-compatible Readable with buffering, flow control, decoding, wrapping, and async iteration. |
| `_stream_transform` | Optional | Partially implemented | No | Browser-compatible Transform with transform/flush callbacks and backpressure integration. |
| `_stream_wrap` | Optional | Unsupported-operation shim | Yes | Node's separate low-level native socket-stream wrapper is unsupported; the local legacy-stream helper lives in _stream_legacy_wrap.js. |
| `_stream_writable` | Optional | Partially implemented | No | Browser-compatible Writable with buffering, callbacks, backpressure, and finalization. |
| `_tls_common` | Optional | Partially implemented | No | Simulated TLS option/error helpers; no native TLS or certificate engine. |
| `_tls_wrap` | Optional | Partially implemented | No | Simulated TLS sockets/servers over virtual net; no encryption or certificate verification. |
| `assert` | Optional | Implemented | No | Core API behavior is present; complete Node.js behavioral parity is not implied. |
| `assert/strict` | Optional | Implemented | No | Core API behavior is present; complete Node.js behavioral parity is not implied. |
| `async_hooks` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `buffer` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `child_process` | Optional | Unsupported-operation shim | No | OS processes cannot be launched from the browser runtime; methods fail explicitly. |
| `cluster` | Optional | Partially implemented | No | Primary-state compatibility only; worker forking is unavailable. |
| `console` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `constants` | Optional | Partially implemented | No | Limited constants surface sourced from the virtual filesystem implementation. |
| `crypto` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `dgram` | Optional | Unsupported-operation shim | No | UDP sockets are unavailable; createSocket throws. |
| `diagnostics_channel` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `dns` | Optional | Unsupported-operation shim | No | DNS resolution is not exposed; operations report ERR_DNS_UNAVAILABLE. |
| `dns/promises` | Optional | Unsupported-operation shim | No | Promise DNS operations reject because browser DNS resolution is unavailable. |
| `domain` | Optional | Partially implemented | Yes | Partial domain context/error propagation; Node marks this Stability 0 / deprecated. |
| `events` | Optional | Implemented | No | Core API behavior is present; complete Node.js behavioral parity is not implied. |
| `fs` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `fs/promises` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `http` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `http2` | Optional | Unsupported-operation shim | No | HTTP/2 client/server operations are unavailable; methods throw. |
| `https` | Optional | Partially implemented | No | Browser HTTP adapter only; it does not provide Node TLS encryption. |
| `inspector` | Optional | Unsupported-operation shim | No | Inspector debugger/session operations are unavailable. |
| `inspector/promises` | Optional | Unsupported-operation shim | No | Promise wrapper around the inspector shim; Session operations reject/fail as unsupported. |
| `module` | Optional | Partially implemented | No | Subset of createRequire, isBuiltin, getBuiltinModule, and builtinModules. |
| `net` | Optional | Partially implemented | No | Virtual runtime sockets and servers, not native operating-system networking. |
| `os` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `path` | Optional | Implemented | No | Core API behavior is present; complete Node.js behavioral parity is not implied. |
| `path/posix` | Optional | Implemented | No | Core API behavior is present; complete Node.js behavioral parity is not implied. |
| `path/win32` | Optional | Implemented | No | Core API behavior is present; complete Node.js behavioral parity is not implied. |
| `perf_hooks` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `process` | Optional | Partially implemented | No | Browser process facade with terminal-backed stdin, stdout, and stderr. |
| `punycode` | Optional | Implemented | Yes | Punycode implementation; emits runtime deprecation DEP0040. |
| `querystring` | Optional | Implemented | No | Core API behavior is present; complete Node.js behavioral parity is not implied. |
| `readline` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `readline/promises` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `repl` | Optional | Unsupported-operation shim | No | Interactive Node REPL startup is unavailable. |
| `node:sea` | Required | Partially implemented | No | Prefix-only; isSea() is false and SEA asset operations are unavailable. |
| `node:sqlite` | Required | Unsupported-operation shim | No | Prefix-only and experimental/gated in Node v22.24.0; unsupported in this browser runtime. |
| `stream` | Optional | Partially implemented | No | Partial Node stream facade backed by browser-compatible Readable/Writable/Duplex/Transform/PassThrough classes. |
| `stream/consumers` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `stream/promises` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `stream/web` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `string_decoder` | Optional | Implemented | No | Core API behavior is present; complete Node.js behavioral parity is not implied. |
| `sys` | Optional | Implemented | Yes | Legacy alias to util; emits runtime deprecation DEP0025. |
| `node:test` | Required | Unsupported-operation shim | No | Built-in Node test runner APIs fail explicitly as unsupported. |
| `node:test/reporters` | Required | Unsupported-operation shim | No | Prefix-only reporter shim; reporter execution is unsupported. |
| `timers` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `timers/promises` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `tls` | Optional | Partially implemented | No | Simulated TLS API only; sockets are not encrypted and authorization is never successful. |
| `trace_events` | Optional | Unsupported-operation shim | No | Trace-event collection is unavailable. |
| `tty` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `url` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `util` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `util/types` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `v8` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `vm` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |
| `wasi` | Optional | Unsupported-operation shim | No | No WASI runtime is available in the browser. |
| `worker_threads` | Optional | Partially implemented | No | Browser MessageChannel/MessagePort adapters are exposed; Node Worker is unavailable. |
| `zlib` | Optional | Partially implemented | No | Browser-compatible subset; Node-specific operations and edge cases may be unavailable. |

## Prefix-only builtins

| Specifier | Node v22.24.0 behavior | Browser runtime |
|---|---|---|
| `node:sea` | Prefix-only | `isSea()` returns false; SEA assets are unavailable. |
| `node:sqlite` | Prefix-only; experimental/gated | SQLite methods fail explicitly as unsupported. |
| `node:test` | Prefix-only | Test-runner operations are unsupported. |
| `node:test/reporters` | Prefix-only | Reporter execution is unsupported. |

Bare `sea`, `sqlite`, `test`, and `test/reporters` are not builtins. They must not appear in `module.builtinModules`. Their `node:` forms are recognized by `module.isBuiltin()` and resolve to the matching assets.

## Deprecated but still loadable

| Builtin | Node v22.24.0 status | Browser runtime |
|---|---|---|
| `domain` | Stability 0 / deprecated; pending deprecation | Partial domain context/error propagation. |
| `punycode` | Runtime deprecation DEP0040 | Functional implementation; emits DEP0040 on load. |
| `sys` | Runtime deprecation DEP0025 | Alias to `util`; emits DEP0025 on load. |
| `_stream_wrap` | Runtime deprecation DEP0125 | Unsupported-operation shim; emits DEP0125 on load. |
| `node:constants` | Documentation-only deprecation DEP0008 | Still loadable; the deprecation is specific to this specifier, not the entire `constants` API. |

The `deprecated` registry metadata marks the module-level deprecated entries. `node:constants` is documented separately because Node's deprecation applies to that specifier.

## Coverage meanings and platform boundaries

- **Implemented:** substantive behavior is present for the module's core contract; complete Node.js behavioral parity is not implied.
- **Partially implemented:** browser-backed adapters or a limited API surface exist, but platform-specific operations, Node edge cases, or security semantics are unavailable.
- **Unsupported-operation shim:** the module is resolvable, but unsupported calls fail explicitly. Depending on the API, the failure code is `ERR_UNSUPPORTED_BUILTIN`, `ERR_UNSUPPORTED_NODE_API`, or a module-specific code such as `ERR_DNS_UNAVAILABLE` or `ERR_DGRAM_UNAVAILABLE`.

Important platform limits include virtual rather than native filesystem/network access; no OS process creation; no DNS lookup; no UDP sockets; no HTTP/2 implementation; and no native worker threads. TLS interfaces (`tls`, `https`, `_tls_common`, and `_tls_wrap`) are compatibility surfaces only: they do **not** implement encryption or certificate verification and must never be treated as secure transport.

The legacy stream family has browser-compatible Readable, Writable, Duplex, Transform, and PassThrough implementations built from shared stream state helpers. The public low-level `_stream_wrap` module is different from the local legacy-stream helper.

## Private modules excluded from the public inventory

Node's `internal/*` modules are implementation details and are outside this audit. The editor runtime also exposes private capability IDs solely to its own builtin implementation assets:

- `editor:runtime-bridge`
- `internal/filesystem`
- `internal/server-registry`

These IDs are not Node public builtins, are not listed in `module.builtinModules`, and are not available to ordinary user modules.

The following files are private implementation/test support, not public Node builtins:

- `_stream_shared.js` — shared stream state, encoding, and destruction helpers.
- `_stream_legacy_wrap.js` — legacy stream adapter used by Readable.
- `tests/stream-modules.test.js`, `tests/http-modules.test.js`, and `tests/tls-modules.test.js` — local test files.

## Audit method and upstream sources

The inventory was compared with the release-tagged Node.js v22.24.0 source and builtin loader:

- [Node.js v22.24.0 `lib/` source tree](https://github.com/nodejs/node/tree/v22.24.0/lib)
- [Builtin allowlist, public filter, experimental list, and scheme-only names](https://github.com/nodejs/node/blob/v22.24.0/lib/internal/bootstrap/realm.js)
- [CommonJS builtin resolution and `module.builtinModules`](https://github.com/nodejs/node/blob/v22.24.0/lib/internal/modules/cjs/loader.js)
- [Node.js builtin module documentation](https://github.com/nodejs/node/blob/v22.24.0/doc/api/modules.md)
- [Node.js v22.24.0 deprecations](https://github.com/nodejs/node/blob/v22.24.0/doc/api/deprecations.md)
- [Domain module documentation](https://github.com/nodejs/node/blob/v22.24.0/doc/api/domain.md)
- [Punycode module documentation](https://github.com/nodejs/node/blob/v22.24.0/doc/api/punycode.md)

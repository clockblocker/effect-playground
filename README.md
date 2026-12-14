# Effect playground

A **C++ → React single-source-of-truth (SSOT) type-safe pipeline demonstration**
— and the public guinea pig for [reflect-cpp's `<rfl/rpc.hpp>`](https://github.com/clockblocker/reflect-cpp/pull/334).
C++ `rfl::rpc::Procedure` contracts and validators in `cpp/domain/protocol/`
are the contract: they serve directly over `<rfl/rpc/effect.hpp>`, emit a
structured JSON RPC manifest via `rfl::rpc::to_manifest`, generate Effect v4
Schemas and `CoreRpcs`, and validate both the Bun BFF (Effect RPC, REST, MCP)
and the React forms end-to-end.

The page has four forms, and each talks to
the BFF over Effect RPC (`effect/rpc`). In the first, type a file name,
submit, and the file's contents come back. In the second, type a file name
and some text, and every line of the file with that text in it comes back.
In the third, type an input and an output file, and `custom_cat` copies one
to the other. In the fourth, type a file name, and `custom_wc` counts its
lines, words and bytes. Files live in `files/`.

A request whose fields are wrong fails with `InvalidRequest`, which lists
every problem as an **issue**: `{ message, path }`, a Standard Schema
issue. The rules:

- every field is present;
- a name is 5 to 25 characters long;
- a name is a plain file name, not a path: no `/` or `\`, and not `.` or
  `..`;
- a name ends in `.txt`;
- a name isn't a link in `files/`. No link is followed, even one that stays
  in `files/`, and neither is a name that resolves outside it;
- the file to read, copy or count exists;
- a copy's output isn't its input, by name or through a hard link.

An issue's `message` is whatever checked the rule says, as it says it: a
reflect-cpp validator's error in `custom_cat`, Effect Schema's message in
the page and the BFF, or the system's error for a file that doesn't exist.
Where nothing says anything, the check has a plain literal. There are no
message templates and no rule codes, and the errors that aren't issues
follow the same rule.

Who checks the rules depends on the operation:

- `CustomCat`'s and `CustomWc`'s rules live on C++ types, each operation's in
  its own header in `cpp/domain/protocol/`. The page's forms check them with
  the TypeScript schemas generated from them (see below), so they show
  Effect's own messages and send nothing that breaks one. The BFF checks a
  request's shape only and leaves the rules to the core, so every issue a
  copy or a count comes back with is the C++'s, word for word.
- `ReadFile` and `SearchFile` are the BFF's own, with no C++ step: their
  contracts live directly in `src/shared/bun-side.ts`, reusing `FileName` from
  the C++-generated `CustomCat` schema so `cpp/domain/protocol/names.hpp` stays
  the single source of truth for file-name rules across all four operations.
  `ReadFileBff` checks a read's name with `ReadFile.Request`, then the files;
  `SearchFileBff` checks a search's name and query, then reads with
  `ReadFileBff`.

Two processes run it, and the C++ one is the parent:

```
core                                   cpp/build/core: serves the C++ operations over JSON-RPC
 ├─ watchdog                           a fork of the core that takes the BFF down if the core dies, SIGKILL included
 └─ BFF                                bun src/server/main.ts, or dist/bff compiled; launched by the core
```

The **core** (`cpp/build/core`) serves `CustomCat` and `CustomWc` over
JSON-RPC on 127.0.0.1, and launches the command after its `--`, the BFF,
with the port in `EFFECT_PLAYGROUND_CORE_PORT`. The **BFF**
(backend-for-frontend) is a Bun server; it serves the page, over RPC a
client for it, a REST API (`effect/http-api`) for other clients, and an MCP
server (`effect/ai`) whose two tools are `custom_cat` and `custom_wc`. It
serves `ReadFile` and `SearchFile` itself, and calls the core for the
others.

## What can go wrong

Every way a request can go wrong is in one bucket, and each bucket is one of
the three things an Effect's cause can hold: a `Fail` (a typed error, in the
error channel), a `Die` (a defect) or an `Interrupt`.

| Bucket | What it is | Effect | Type |
|---|---|---|---|
| Shape | a wrong type, a missing or unknown field | `Fail`, or `Die` on RPC | `InvalidRequest` |
| Rule | a value breaks a rule on its own, or against another field | `Fail` | `InvalidRequest` |
| Precondition | a value conflicts with the files: the input is missing, a name is a link, the output is the input | `Fail` | `InvalidRequest` |
| Dependency | a file can't be read or written, or the core can't be reached | `Fail` | `IoFailed`, `CoreUnavailable` |
| Transport | the page can't reach the BFF | `Fail` | `RpcClientError` |
| Contract | the core's answer doesn't match the protocol | `Die` | a defect |
| Defect | a bug | `Die` | anything |
| Interruption | the call was abandoned | `Interrupt` | none |

- `IoFailed` is a read or write that failed for a reason that isn't about a
  name, such as a directory named `x.txt` or a read-only `files/`:
  `{ message }`, what the system said about the errno. The core says
  `Is a directory` (`std::generic_category()`), and the BFF's reader
  `illegal operation on a directory` (`getSystemErrorMessage`). Each
  operation declares its own, as it does its `InvalidRequest`:
  `CustomCat.IoFailed` and `CustomWc.IoFailed` from C++, `ReadFile.IoFailed`
  in its DTOs.
- `CoreUnavailable` is the BFF failing to get an answer from the core:
  `{ message }`, such as
  `The core at 127.0.0.1:61234 can't be reached: SocketOpenError: …`,
  `The core at 127.0.0.1:61234 didn't answer in 5000 ms` after five
  seconds, by default, or, when the BFF runs without the core,
  `The BFF runs without the core, which launches it: bun run dev starts both`.
  Only the BFF sees it, so it's declared in TS, in
  `src/shared/helpers/tagged-errors.ts`, which holds the BFF's own errors
  that cross the wire. An operation's errors are in its DTOs instead.
- An answer from the core that doesn't decode is the BFF and the core
  disagreeing, and a defect, as is a defect the core answers with, such as a
  method it doesn't have: no caller can act on either.

Each hop on the way to the page adds its own errors to an operation's, and
each has a name for the result:

| Hop | Its failure | Adds |
|---|---|---|
| core, the C++ core or the BFF's own code | `CustomCat.Failure`, generated | the operation's `InvalidRequest` and other errors, such as `IoFailed` |
| the BFF, calling the core | `CppSideFailure<CustomCat.Failure>`, and `cppSideFailure(CustomCat.Failure)` as a schema, in `src/shared/helpers/tagged-errors.ts` | `CoreUnavailable` |
| the page, over RPC | `PageFailure<…>`, in `src/client/data-access/data-access.ts` | the transport's `RpcClientError` |

The RPC group, the REST endpoints, the MCP tools and the CLI services all
take a C++ operation's failure as `cppSideFailure`, and the RPC client adds
`RpcClientError` itself, so
`Atom.Failure<typeof dataService.mutation.customCat>` is already the page's.
Code that treats an `InvalidRequest` apart, whichever operation's,
asks `isInvalidRequest` or `isInvalidRequestClass`, in
`src/shared/helpers/procedure.ts`, the one place the TS writes its tag.

How each surfaces:

| Bucket | RPC (the page) | REST | MCP |
|---|---|---|---|
| Shape | a raw request gets a `Die` | 422, the `InvalidRequest` as JSON | a tool error from McpServer: `Invalid parameters for tool 'custom_cat': …` |
| Rule, Precondition | `InvalidRequest`: each issue under its field; the form shows a rule's issue in Effect's words and sends nothing | 422, the `InvalidRequest` as JSON | a tool error, a line per issue: `outputFile: Must not be the input file` |
| Dependency | the error's `message` as the root message | 500 for an operation's error, such as `IoFailed`, 503 for `CoreUnavailable`, as JSON | a tool error whose text is the `message` |
| Transport | `Request failed: ` and its cause, such as `Transport error (POST …/rpc/)` | | |
| Contract, Defect | `Something went wrong.` | an empty 500 | `Tool execution failed due to an internal server error.` |
| Interruption | nothing | | |

The BFF logs every defect: the RPC handlers theirs, which RpcServer sends
without logging, and HttpApi and McpServer their own.

Shape is a `Die` on RPC because `RpcServer` decodes the payload before any
handler or middleware runs, and a payload that doesn't decode becomes a
defect with the schema's message, with no hook to turn it into a typed
error. So each method's payload schema is its `RequestShape`, the request's
fields with their types and no rules: a payload that breaks a rule decodes,
and the handler answers it with the method's `InvalidRequest`, the core's
for a copy or a count, and `ReadFileBff`'s or `SearchFileBff`'s for a read or
a search. Only a payload of the wrong shape
dies, which the page's client never sends, since it encodes the payload
with the same schema. The REST body and the MCP tool's parameters are
`RequestShape`s too.

HttpApi has the hook: `HttpApiMiddleware.layerSchemaErrorTransform`. A
middleware on the copy endpoint turns a body that doesn't decode into
`CustomCat.InvalidRequest`, and one on the count endpoint into
`CustomWc.InvalidRequest`, their issues from
`SchemaIssue.makeFormatterStandardSchemaV1` as they come:
`{"inputFile": 42}` is `Expected string` on `["inputFile"]` and
`Missing key` on `["outputFile"]`. An issue off the method's fields goes on
`[]`, the whole request, its message saying where: an unknown field is
`verbose: Expected no excess property`, and a body that isn't an object
`Expected object`. No form or MCP client meets `[]`. The read endpoint's
`:name` is any string, so it needs no middleware.

## Prerequisites

Bun, plus a C++20 toolchain: CMake 3.24 or newer,
Ninja and a recent Clang or GCC. On macOS, `xcode-select --install` and
`brew install cmake ninja`. The first build fetches
[reflect-cpp](https://github.com/clockblocker/reflect-cpp/tree/add-json-and-effect-rpc-support)
at the `add-json-and-effect-rpc-support` branch (which sits on top of
[`perf/json-maxxing`](https://github.com/clockblocker/reflect-cpp/pull/335)
and adds opt-in `<rfl/rpc.hpp>`, `<rfl/rpc/jsonrpc.hpp>`, `<rfl/rpc/effect.hpp>`,
`rfl::rpc::to_manifest`, and direct-buffer `rfl::json::Raw`), with the yyjson
it bundles; nothing else is installed.

## Run

```sh
bun install
bun run dev
```

Open <http://127.0.0.1:5200/>. `bun run dev` builds `cpp/` if needed, then
runs the core, which launches the BFF as `bun --watch src/server/main.ts`.
One Bun server serves it all on 5200: the page at `/`, which Bun bundles
from `src/client/index.html` as it's requested and hot-reloads as
`src/client` changes, the RPC at `/rpc`, the REST API at
`http://127.0.0.1:5200/api/…` and the MCP server at
`http://127.0.0.1:5200/mcp`. `EFFECT_PLAYGROUND_PORT` moves it; the core
takes an ephemeral port, or `EFFECT_PLAYGROUND_CORE_PORT`'s, and tells the
BFF.

```sh
bun run build   # builds cpp/, and compiles the BFF, page included, into dist/bff
bun run start   # cpp/build/core -- dist/bff
```

`bun run build` makes two executables: the core, and the BFF compiled with
`bun build --compile`, Bun and the page's bundle inside it. `bun run start`
runs the core with it, from the directory whose `files/` they serve: both
take `files/` under their working directory.

Stop either with Ctrl-C: the core forwards SIGINT, SIGTERM and SIGHUP to the
BFF and exits with its status, and if the core dies any other way, even
SIGKILLed, its watchdog stops the BFF.

What each transport serves:

- RPC, which the page uses: `ReadFile({ name })`,
  `SearchFile({ name, query })`, `CustomCat({ inputFile, outputFile })` and
  `CustomWc({ file })`, all over `POST /rpc`.
- REST, for other clients: `GET /api/files/read/:name`, and
  `POST /api/files/search`, `POST /api/files/copy` and
  `POST /api/files/count`, whose JSON bodies are each operation's
  `RequestShape`. Each endpoint is named after its operation, so a client
  HttpApi derives from `BffApi` calls them as
  `client.files.ReadFile({ params: { name } })`,
  `client.files.SearchFile({ payload })`,
  `client.files.CustomCat({ payload })` and
  `client.files.CustomWc({ payload })`. An `InvalidRequest` is a 422 whose body
  is its JSON, such as
  `{"_tag":"InvalidRequest","issues":[{"message":"Expected a string matching the RegExp ^.+\\.txt$","path":["name"]}]}`.
- MCP, for MCP clients: the `custom_cat` and `custom_wc` tools, over
  Streamable HTTP at `/mcp`, protocol 2025-11-25 or 2025-06-18. Their
  parameters are each operation's `RequestShape`; an `InvalidRequest` comes
  back as a tool error whose text has a line per issue, its field first:
  `inputFile: String 'config.json' did not match format '.txt file name': '^.+\.txt$'.`

For example, after `initialize` (whose response carries `mcp-session-id`)
and `notifications/initialized`:

```sh
curl http://127.0.0.1:5200/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -H "mcp-session-id: $session" -H 'mcp-protocol-version: 2025-11-25' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"custom_cat","arguments":{"inputFile":"hello.txt","outputFile":"copy.txt"}}}'
```

copies `files/hello.txt` to `files/copy.txt`, and its JSON-RPC `result` is
`{"content":[{"type":"text","text":"{\"bytesCopied\":54}"}],"structuredContent":{"bytesCopied":54},"isError":false}`.

## The core

```sh
cpp/build/core -- bun --watch src/server/main.ts   # what bun run dev runs
cpp/build/core                                     # serves alone, as the tests run it
```

The core (`cpp/server/`) serves the C++ operations over JSON-RPC on
127.0.0.1, in `files/` under its working directory, and launches its
command, if it has one, with the port in `EFFECT_PLAYGROUND_CORE_PORT`. It
logs `core: serving over JSON-RPC on 127.0.0.1:PORT` on stderr.

- `custom_cat` copies one `.txt` file to another, replacing the output if it
  exists. It writes a temporary file next to the output and renames it over
  the output, so a write that fails leaves the old output as it was, and
  removes the temporary file. One killed mid-copy can leave a
  `.custom_cat-…` file, which no request can name. Both names follow the
  name rules, and only the input must exist.
- `custom_wc` counts a `.txt` file's lines, words and bytes, as `wc` does: a
  line ends in a newline, and a word is a run of characters that aren't
  whitespace.

The core speaks Effect's own JSON-RPC dialect, `RpcSerialization.layerNdJsonRpc()`,
one JSON value per line each way, via reflect-cpp's opt-in
`rfl::rpc::effect::jsonrpc::handle_frame` (`<rfl/rpc/effect.hpp>`, which also
ships `rfl::rpc::effect::json` for `RpcSerialization.layerNdjson()` and
`<rfl/rpc/jsonrpc.hpp>` for plain JSON-RPC 2.0): a success is the response's
`result`, such as
`{"jsonrpc":"2.0","id":1,"result":{"lines":2,"words":7,"bytes":40}}`, and a
failure its `error`, an encoded Effect `Cause` of the operation's
`InvalidRequest` or `IoFailed`, so the BFF's `RpcClient` decodes it as
the very error the core failed with. It answers Effect's pings automatically,
parses payloads directly from `yyjson` without an intermediate `rfl::Generic`
DOM, and treats each connection on its own thread.

An operation is four files' worth of steps, each in its own place:

| Step | Where | For `custom_cat` |
|---|---|---|
| its contract: the request, its success, its `rfl::rpc::Procedure` | `cpp/domain/protocol/<operation>.hpp` | `CustomCatRequest`, `CustomCatSuccess`, `CustomCat` |
| the rules a field's type carries, which reach the TS form through the schema | `cpp/domain/protocol/names.hpp` | both names are a `FileName` |
| what only the files can say, and every touch of the disk | `cpp/domain/files.hpp` and `files.cpp` | `link_issue`, `missing_issue`, `same_file`, `read_file`, `write_file` |
| its check and its work | `cpp/domain/operations/<operation>.hpp` and `.cpp` | `custom_cat::check()`, `custom_cat::copy()` |

and the core serves it with one chained call on `rfl::rpc::Router`, in `cpp/server/main.cpp`:

```cpp
router
	.on_decode_error([](rfl::Error&& error) {
		return protocol::InvalidRequest{.issues = protocol::issues(std::move(error))};
	})
	.on_exception<files::IoFailure>(
		[](const files::IoFailure& failure) { return failure.failed; })
	.add<protocol::CustomCat>(custom_cat::check, custom_cat::copy)
	.add<protocol::CustomWc>(custom_wc::check, custom_wc::count);
```

under its procedure's name, `CustomCat`, as the generated `CoreRpcs` calls
it. `rfl::rpc::Router<protocol::Wire, rfl::NoExtraFields>` runs it for a
request in its steps:

1. read: reflect-cpp reads the request from the request's params, with the
   rules its fields' types carry, and reports every field that breaks one; a
   missing field is an issue in its words, `Field named 'outputFile' not
   found.`, and an unknown one an issue under its own name, `["verbose"]`,
   which no `Path` has;
2. check: the operation's `check`, a request → `rfl::Result` of it, asks
   what the types can't, such as the files, once every field passes its own
   rules, and puts each issue on its field;
3. act: the operation's work, which may fail to read or write;
4. answer: the success, or the `InvalidRequest` of what 1 or 2 found, or the
   `IoFailed` of 3, as a failure. Anything else it throws, or a method it
   doesn't have, is a defect.

The BFF calls it through `Core` (`src/server/cpp-side/core.ts`), an Effect
`RpcClient` of the generated `CoreRpcs` over a socket:
`core.call((operations) => operations.CustomCat(request))` succeeds with
the operation's success, fails with its own errors, and turns a transport
failure, or a call it doesn't answer in five seconds, into
`CoreUnavailable`. `Core.layer` connects to `EFFECT_PLAYGROUND_CORE_PORT`;
`Core.connect(port, { timeout })` to any core, as the tests do.

## The protocol

Each C++ operation has a header of its own, `cpp/domain/protocol/custom_cat.hpp`
and `custom_wc.hpp`, which declares its request, success, and
`rfl::rpc::Procedure<"Name", Request, Success, InvalidRequest, IoFailed>`
contract; what every procedure shares is in `cpp/domain/protocol/wire.hpp`, and
the name rules in `names.hpp`. `cpp/domain/protocol.hpp` includes them all and
lists them in `Procedures = rfl::rpc::Group<...>`, which `protocol_manifest`
exports via `rfl::rpc::to_manifest`. Fields are snake_case in C++ and camelCase
in JSON, through reflect-cpp's `SnakeCaseToCamelCase` (`protocol::Wire`).

A field carries the rules a JSON Schema can say in its type, an
`rfl::Validator` of reflect-cpp's built-in validators. reflect-cpp checks
them when it reads a request and writes them into the schema, so the TS
form checks them too:

```cpp
using PlainName =
	rfl::PatternValidator<R"(^(?!\.\.?$)[^/\\]*$)", "plain file name">;
using TxtFile = rfl::PatternValidator<R"(^.+\.txt$)", ".txt file name">;
using FileName =
	rfl::Validator<std::string, rfl::CodePoints<rfl::Minimum<5>>,
				   rfl::CodePoints<rfl::Maximum<25>>, PlainName, TxtFile>;
```

A field reports the first of its rules it breaks, so `x.md` is too short
and nothing else, and reflect-cpp reports every field that breaks one. What
a schema can't say, such as what the files are, is the operation's `check`,
which runs once every field passes its own rules, and puts each issue on a
compile-time-checked field with `protocol::FieldIssues<Request>` (or
`error_on<Request, "field">` for one), resolved to its wire name via
`protocol::Wire`:

```cpp
rfl::Result<CustomCatRequest> check(const CustomCatRequest& request) {
	// each name on its own, every field at once …
	if (auto link = files::link_issue(input)) issues.add<"input_file">(*link);
	// … then the two together, the first that fails
	if (input == output) return protocol::error_on<CustomCatRequest, "output_file">("Must not be the input file");
	…
}
```

An issue's message is the rule's own:

| Rule | Where | Message |
|---|---|---|
| present | reflect-cpp's read | `Field named 'outputFile' not found.` |
| 5 or more characters | `rfl::CodePoints<rfl::Minimum<5>>`, in the type | `Code point count validation failed: Value expected to be greater than or equal to 5, but got 4.` |
| 25 or fewer | `rfl::CodePoints<rfl::Maximum<25>>`, in the type | `Code point count validation failed: Value expected to be less than or equal to 25, but got 27.` |
| a plain name | `PlainName`, in the type | `String '../x.txt' did not match format 'plain file name': '^(?!\.\.?$)[^/\\]*$'.` |
| `.txt` | `TxtFile`, in the type | `String 'config.json' did not match format '.txt file name': '^.+\.txt$'.` |
| not a link | `files::link_issue`, in the check | `"out.txt" is a link, which could lead outside the files directory` |
| exists, for a file read | `files::missing_issue`, in the check | the `std::error_code`'s message: `No such file or directory` |
| not the input | `custom_cat`'s check | `Must not be the input file` |
| not a hard link to the input | `custom_cat`'s check, with `files::same_file` | `"same.txt" is the input file under another name` |

`rfl::CodePoints<V>` is reflect-cpp's built-in code-point length validator
(counting UTF-8 code points rather than bytes, matching JSON Schema's
`minLength`/`maxLength` and the generated TS form; malformed UTF-8 is already
rejected by `yyjson` at the JSON frame boundary as a protocol defect). The
comparison and its words are the wrapped `rfl::Minimum` or `rfl::Maximum`'s.

Since the check runs once the read passes, a request with a name that
breaks a rule and a file that's missing gets the rule's issue first, and the
missing file's once the name is fixed. Either way, the read's or the check's
`rfl::Error` lists each failure in `details()`, a message and a wire-cased
path (`["inputFile"]` or array indexes), which `protocol::issues` copies
straight into `Issue` structs.

`bun run generate` (`scripts/generate.ts`) writes one flat module per C++
operation under `src/shared/generated/`, plus `core-rpcs.ts` and `generated.ts`
(re-exported alongside `src/shared/bun-side.ts` through `src/shared/protocol.ts`):

```
src/shared/generated/
  custom-cat.ts
  custom-wc.ts
  core-rpcs.ts
  generated.ts
```

1. reflect-cpp turns the procedure group into a structured JSON RPC manifest:
   `cpp/build/protocol_manifest` runs
   `rfl::rpc::to_manifest<protocol::Procedures, protocol::Wire, rfl::NoExtraFields>`
   and writes `cpp/protocol.manifest.json`. A validator with a schema becomes
   its keyword (`rfl::CodePoints` → `minLength`/`maxLength`, `PatternValidator`
   → `pattern`), and `rfl::NoExtraFields` emits `"additionalProperties": false`
   natively. What only the files can say stays in each operation's `check`.
2. For each C++ operation, the generator writes one self-contained module
   (`custom-cat.ts`) exporting a namespace named after the operation
   (`CustomCat`): `Request`, `Success`, any nested structs, each `TaggedError`
   class besides `InvalidRequest`, `RequestShape` (the request with validation
   checks stripped on the `SchemaRepresentation` AST and nested structs
   inlined), `Path` (the union of every leaf field path plus `[]`), and the
   shared helpers from `src/shared/helpers/procedure.ts`: `Issue`,
   `InvalidRequest`, and `Failure`. Each name is both the schema and its type,
   so `CustomCat.Success` works in either position and hovers read cleanly.
   `core-rpcs.ts` exports `CoreRpcs`, the RPC group the BFF calls the core with.
3. The page's forms validate with each operation's `Request`; the RPC
   payloads, REST bodies, and MCP tools' parameters use their `RequestShape`s.

Nothing is shared between operations: each declares every struct and error
it uses, so `CustomCat.IoFailed` and `CustomWc.IoFailed` are two classes
with one tag.

`ReadFileBff` decodes a read's name with `ReadFile.Request.fields.name`, and a
name it rejects is an issue with the decode's message, such as
`Expected a string with at least 5 code points`. `SearchFileBff` decodes each
of a search's fields so, with an issue for each that fails, such as
`Expected a value with a length of at least 1` on `["query"]`. Then it refuses a link, a
literal, `"out.txt" is a link, which could lead outside the files directory`,
and a file that doesn't exist with the system's message,
`no such file or directory`.

`src/shared/rest-api.ts` gives each endpoint `errorsOf(Operation.Failure)`,
or `errorsOf(cppSideFailure(Operation.Failure))` for a C++ operation, and
each endpoint with a JSON body a middleware, one line with `SchemaErrorsOf`,
both in `src/shared/helpers/rest-errors.ts`. Neither knows an operation's
errors, only the hops': its `InvalidRequest` is 422, the client's fault,
`CoreUnavailable` 503, a service the BFF depends on failing, and any other of its
errors 500, the server's. An endpoint's errors are its operation's, so an
error an operation gains is on its endpoint too.

`fieldOf(path)` (`src/shared/helpers/field-of.ts`) turns any operation's
path into react-hook-form's field name, typed: `fieldOf(["inputFile"])` is
`"inputFile"`, a path `["files", number, "input"]` is
`` `files.${number}.input` ``.

After changing the C++ contracts in `cpp/domain/protocol/`, run
`bun run generate`: it rebuilds the C++, re-emits `cpp/protocol.manifest.json`,
and regenerates `src/shared/generated/`. Both outputs are committed.
`bun run generate:check` fails if either is stale, or if
`src/shared/generated/` holds any file the generator no longer writes. The
generator fails on a C++ operation with no header of its own, on an Issue with
more than `message` and `path`, on a procedure without `InvalidRequest` as its
first error, and on an error field that would shadow `Error`'s own, such as
`name`.

## Checks

```sh
bun run check            # tsc
bun run lint             # biome; bun run fix formats
bun run knip
bun run deps             # dependency-cruiser: the generated protocol only through generated.ts
bun run test             # builds the C++; runs the core, the BFF, compiled too, and the forms' matching
bun run generate:check
```

The tests that run the C++ skip when `cmake` isn't on the PATH.
`test/protocol-types.test.ts` holds the
type tests, which `bun run check` runs.

## Layout

- `cpp/` is in two halves, and `server/` uses `domain/`, never the reverse:
  - `domain/` is what the operations are and do, with no sockets,
    processes or JSON-RPC: `protocol.hpp`, the list of operations the
    generator reads, and `protocol/`, their contracts, `names.hpp` and
    `wire.hpp`; `operations/`, each one's check and work; and `files.hpp`,
    every touch of the disk. CMake builds it as the `domain` library.
  - `server/` is the core, how it serves them: `main.cpp`, wiring the
    operations onto `rfl::rpc::Router` (`.on_decode_error`, `.on_exception`,
    `.add`), then listen, launch, supervise; `tcp_server.hpp`, dispatching
    newline-delimited frames through `rfl::rpc::effect::jsonrpc::handle_frame`;
    `launcher.hpp`, spawning the BFF, forwarding signals and waiting for it;
    and `watchdog.hpp`.
  - `tools/protocol_manifest.cpp` emits the RPC manifest via
    `rfl::rpc::to_manifest`.

  Each `.hpp` declares and the `.cpp` beside it defines; only types and
  templates stay in headers, which every file that uses them must see.
  `cpp/build/` is ignored.
- `src/shared/` is the contract the page and the BFF import:
  `generated/` (C++-generated namespaces + `CoreRpcs`), `bun-side.ts`
  (`ReadFile` & `SearchFile`, reusing `FileName` from `CustomCat`),
  `protocol.ts` (the single barrel re-exporting all four operations),
  `rest-api.ts` (`BffApi`), `rpc.ts` (`BffRpcs`), and `helpers/`:
  `tagged-errors.ts` (`CoreUnavailable`), `field-of.ts`, `rest-errors.ts`, and
  `procedure.ts`.
- `src/server/` is the BFF: `bun-side/` holds `read-file.ts` (`ReadFileBff`)
  and `search-file.ts` (`SearchFileBff`), `cpp-side/` holds `core.ts` (`Core`,
  the client of the C++ core), and `protocols/` holds the three transports,
  which `main.ts` mounts on one router.
- `src/client/data-access/` builds the RPC client as `AtomRpc` atoms
  (`effect/reactivity`), `BffRpcClient` in `clients/bff-rpc-client.ts`, and
  `data-access.ts` gives the forms one facade, `dataService`, with a mutation
  per procedure under `dataService.mutation`: `readFile`, `searchFile`,
  `customCat` and `customWc`.
  The client's runtime is an atom too, so the protocol is built once, not per
  submit. `main.tsx` wraps the page in `@effect/atom-react`'s
  `RegistryProvider`, which holds the atoms. `App` renders four forms,
  `forms/read-file.tsx` (`ReadFileForm`), `forms/search.tsx` (`SearchForm`),
  `forms/copy.tsx` (`CopyForm`) and `forms/count.tsx` (`CountForm`),
  and passes each its operation's `Request`, which its react-hook-form
  resolver uses.
  Each runs its procedure's mutation, which holds an `AsyncResult` of the success
  struct, failing with exactly the procedure's `Failure` (and `CoreUnavailable`, for
  a C++ operation) or the client's `RpcClientError`:
  `Atom.Failure<typeof dataService.mutation.customCat>`. `forms/shared/` holds what they all
  use, and knows no operation's errors: in `components/`, `TextField`, a
  text field with its error under it, and `Outcome`; in `helpers.ts`, the
  resolver hook, `issuesOf` and `setIssues`. A submit runs the mutation and
  waits for its `Exit`, which keeps the button disabled meanwhile, and calls
  `setIssues(issuesOf(exit), setError)`: `issuesOf` gives an
  `InvalidRequest`'s issues, typed by the operation's paths, and nothing for
  anything else, and `setIssues` puts the first issue per field under it with
  `setError(fieldOf(issue.path), { type: "server", message })`, where the
  resolver's errors go; react-hook-form drops it once the field changes and
  passes the resolver, or on the next submit. `Outcome` renders the
  mutation's `AsyncResult` with `AsyncResult.builder`, where the success
  goes: the success, `Something went wrong.` for a defect, nothing for an
  `InvalidRequest`, an interruption, or a failure while the next submit
  waits, `Request failed: ` for the transport, and any other failure's own
  `message`, whichever operation's it is.
- `test/` holds the Bun tests.
- `scripts/` builds the C++ and runs the code generator.

`@effect/platform-node-shared` is pinned to 4.0.7 only to match
`effect` 4.0.7. `@effect/platform-bun` asks for `^4.0.7`, which would pull in
4.1, and 4.1 needs effect 4.1.

`@swc/core` is there for dependency-cruiser alone, which parses with it
(`parser: "swc"`): TypeScript 7 has no compiler API to parse with. Nothing
imports it, so knip ignores it. Its postinstall script stays blocked; its
platform binary comes as an optional dependency, which is all it needs.

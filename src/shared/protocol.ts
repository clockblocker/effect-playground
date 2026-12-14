// Single barrel for every operation's contract: C++ operations generated from
// cpp/domain/protocol.hpp plus the BFF's own Bun-side operations.

export { ReadFile, SearchFile } from "./bun-side.ts";
export { CoreRpcs, CustomCat, CustomWc } from "./generated/generated.ts";

#pragma once

// The operations the core serves, each with a contract of its own in
// protocol/: an `rfl::rpc::Procedure` declaring its payload, success, and
// errors, with the name rules in protocol/names.hpp and shared error types in
// protocol/wire.hpp. Edit them and run `bun run generate`, which writes
// `cpp/protocol.manifest.json` and `src/shared/generated/`.

#include <rfl/rpc.hpp>

#include "domain/protocol/custom_cat.hpp"
#include "domain/protocol/custom_wc.hpp"

namespace protocol {

using Procedures = rfl::rpc::Group<CustomCat, CustomWc>;

}  // namespace protocol

#pragma once

// custom_wc's contract: what it takes, and what it answers.
// What it checks and does is in domain/operations/custom_wc.hpp.

#include <cstdint>
#include <rfl.hpp>
#include <rfl/rpc/Types.hpp>

#include "domain/protocol/names.hpp"
#include "domain/protocol/wire.hpp"

namespace protocol {

struct CustomWcRequest {
	rfl::Description<"The file to count, such as \"hello.txt\", in the files "
					 "directory.",
					 FileName>
		file;
};

struct CustomWcSuccess {
	rfl::Description<"How many newlines the file holds.", std::uint64_t> lines;
	rfl::Description<"How many runs of non-space characters it holds.",
					 std::uint64_t>
		words;
	rfl::Description<"How many bytes it holds.", std::uint64_t> bytes;
};

using CustomWc =
	rfl::rpc::Procedure<"CustomWc", CustomWcRequest, CustomWcSuccess,
						InvalidRequest, IoFailed>;

}  // namespace protocol

#pragma once

// custom_cat's contract: what it takes, and what it answers.
// What it checks and does is in domain/operations/custom_cat.hpp.

#include <cstdint>
#include <rfl.hpp>
#include <rfl/rpc/Types.hpp>

#include "domain/protocol/names.hpp"
#include "domain/protocol/wire.hpp"

namespace protocol {

struct CustomCatRequest {
	rfl::Description<"The file to copy, such as \"hello.txt\", in the files "
					 "directory.",
					 FileName>
		input_file;
	rfl::Description<
		"The file to write the copy to, in the files directory, replacing it "
		"if it exists.",
		FileName>
		output_file;
};

struct CustomCatSuccess {
	rfl::Description<"How many bytes the output file holds.", std::uint64_t>
		bytes_copied;
};

using CustomCat = rfl::rpc::Procedure<"CustomCat", CustomCatRequest,
									  CustomCatSuccess, InvalidRequest,
									  IoFailed>;

}  // namespace protocol

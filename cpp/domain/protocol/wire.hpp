#pragma once

// What every operation's output shares, on the wire: an Issue, an
// InvalidRequest of them, and IoFailed; and how a read's or a check's
// failures become issues. The bodies are in wire.cpp.

#include <rfl.hpp>
#include <rfl/StringLiteral.hpp>
#include <rfl/rpc/Types.hpp>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

namespace protocol {

// snake_case here, camelCase in JSON: the schema, the core's answers and
// an issue's path all pass it.
using Wire = rfl::SnakeCaseToCamelCase;

// Resolves a C++ struct's field name to its wire spelling at compile time
// through `Wire`, failing to compile if `Field` is not a field of `Struct`.
template <class Struct, rfl::StringLiteral Field>
constexpr std::string_view wire_name() noexcept {
	using CppNames = typename rfl::named_tuple_t<Struct>::Names;
	using WireNames = typename rfl::named_tuple_t<Struct, Wire>::Names;
	constexpr auto index = CppNames::template value_of<Field>();
	return decltype(WireNames::template name_of<index>())::name_view();
}

// A field name, as on the wire, or an index into an array.
using PathSegment = std::variant<std::string, int>;

struct Issue {
	rfl::Description<"What is wrong, in a sentence.", std::string> message;
	rfl::Description<"Where in the request the problem is: a field, such as "
					 "[\"files\", 2, \"input\"], or [] for the request "
					 "as a whole.",
					 std::vector<PathSegment>>
		path;
};

struct InvalidRequest {
	rfl::Description<
		"Every problem with the request's fields, one per failed rule.",
		rfl::Validator<std::vector<Issue>, rfl::Size<rfl::Minimum<1>>>>
		issues;
};

// A file couldn't be read or written for a reason that isn't about its name,
// such as a directory where a file should be, or a read-only disk.
struct IoFailed {
	rfl::Description<"What the system said, such as \"Is a directory\".",
					 std::string>
		message;
};

// The message an InvalidRequest carries on the wire: its issues' messages
// joined with "; ". IoFailed's message is extracted automatically from its
// `message` field by rfl::rpc::ErrorTraits.
std::string message_of(const InvalidRequest& error);

// An issue per failure in `error`, its message and its path (already wire-cased
// by reflect-cpp's `Wire` processor or `FieldIssues`), and an array's indexes
// as numbers.
std::vector<Issue> issues(rfl::Error&& error);

// Builds an `rfl::Error` summarizing `details` (in wire.cpp).
rfl::Unexpected<rfl::Error> details_error(
	std::vector<rfl::ErrorDetail> details);

// The issues a check finds, each on a compile-time-checked field of `Struct`
// resolved through `Wire`, so that checks report paths just like reflect-cpp's
// own reads.
template <class Struct>
class FieldIssues {
   public:
	template <rfl::StringLiteral Field>
	void add(std::string message) {
		details_.push_back(rfl::ErrorDetail{
			.path = {std::string(wire_name<Struct, Field>())},
			.message = std::move(message)});
	}

	bool empty() const noexcept { return details_.empty(); }

	rfl::Unexpected<rfl::Error> error() && {
		return details_error(std::move(details_));
	}

   private:
	std::vector<rfl::ErrorDetail> details_;
};

// One issue, on compile-time-checked field `Field` of `Struct`.
template <class Struct, rfl::StringLiteral Field>
rfl::Unexpected<rfl::Error> error_on(std::string message) {
	FieldIssues<Struct> issues;
	issues.template add<Field>(std::move(message));
	return std::move(issues).error();
}

}  // namespace protocol

template <>
struct rfl::rpc::ErrorTraits<protocol::InvalidRequest> {
	static std::string message(const protocol::InvalidRequest& error) {
		return protocol::message_of(error);
	}
};

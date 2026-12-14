#include "domain/protocol/wire.hpp"

#include <cstddef>
#include <utility>

namespace protocol {

std::string message_of(const InvalidRequest& error) {
	std::string message;
	for (const auto& issue : error.issues().value()) {
		message += (message.empty() ? "" : "; ") + issue.message();
	}
	return message;
}

std::vector<Issue> issues(rfl::Error&& error) {
	std::vector<Issue> result;
	for (auto& detail : std::move(error).details()) {
		std::vector<PathSegment> path;
		path.reserve(detail.path.size());
		for (auto& segment : detail.path) {
			if (auto* name = std::get_if<std::string>(&segment)) {
				path.emplace_back(std::move(*name));
			} else {
				path.emplace_back(
					static_cast<int>(std::get<std::size_t>(segment)));
			}
		}
		result.push_back(Issue{.message = std::move(detail.message),
							   .path = std::move(path)});
	}
	return result;
}

rfl::Unexpected<rfl::Error> details_error(
	std::vector<rfl::ErrorDetail> details) {
	std::string what;
	for (const auto& detail : details) {
		what += (what.empty() ? "" : "; ") + detail.message;
	}
	return rfl::error(rfl::Error(std::move(what), std::move(details)));
}

}  // namespace protocol

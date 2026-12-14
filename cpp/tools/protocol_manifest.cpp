// protocol_manifest: prints the structured JSON RPC manifest of
// domain/protocol.hpp via rfl::rpc::to_manifest.

#include <iostream>
#include <rfl/rpc.hpp>

#include "domain/protocol.hpp"

int main() {
	std::cout << rfl::rpc::to_manifest<protocol::Procedures, protocol::Wire,
									   rfl::NoExtraFields>(rfl::json::pretty)
			  << "\n";
}

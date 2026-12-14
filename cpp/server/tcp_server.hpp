#pragma once

// Where the core listens for the BFF: 127.0.0.1, one newline-delimited
// Effect JSON-RPC frame at a time per connection. The bodies are in
// tcp_server.cpp.

#include <cstdint>
#include <rfl/rpc.hpp>

#include "domain/protocol/wire.hpp"

namespace server {

using Router = rfl::rpc::Router<protocol::Wire, rfl::NoExtraFields>;

namespace tcp_server {

struct Listener {
	int fd;
	std::uint16_t port;
};

// Binds 127.0.0.1:port; port 0 picks an ephemeral one. Throws
// std::system_error.
Listener listen_on_loopback(std::uint16_t port);

// Accepts connections on a background thread and serves each on its own.
// `router` must outlive the process's last connection.
void serve_in_background(Listener listener, const Router& router);

}  // namespace tcp_server
}  // namespace server

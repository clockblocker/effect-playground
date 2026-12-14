cmake_minimum_required(VERSION 3.24)
project(effect_playground LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)
if(NOT CMAKE_BUILD_TYPE)
	set(CMAKE_BUILD_TYPE Release)
endif()

include(FetchContent)

# JSON (bundled yyjson) + opt-in <rfl/rpc.hpp> from reflect-cpp PR #334.
# Subproject defaults already enable JSON with bundled dependencies and disable
# vcpkg/tests, so no option overrides are needed.
FetchContent_Declare(
	reflectcpp
	GIT_REPOSITORY https://github.com/clockblocker/reflect-cpp.git
	GIT_TAG add-json-and-effect-rpc-support
	GIT_SHALLOW TRUE
	GIT_SUBMODULES ""
)
FetchContent_MakeAvailable(reflectcpp)

# What the operations are and do, with no sockets, processes or JSON-RPC:
# their contracts, their checks and work, and the disk. Each header there
# declares, and the .cpp beside it defines; only types and templates stay in
# headers, which every file that uses them must see.
add_library(domain STATIC
	domain/files.cpp
	domain/operations/custom_cat.cpp
	domain/operations/custom_wc.cpp
	domain/protocol/wire.cpp
)
target_include_directories(domain PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})
target_link_libraries(domain PUBLIC reflectcpp::reflectcpp)

find_package(Threads REQUIRED)

# The core: how it serves the domain's operations over Effect JSON-RPC via
# <rfl/rpc/effect.hpp>, and launches the BFF.
add_executable(core
	server/launcher.cpp
	server/main.cpp
	server/tcp_server.cpp
	server/watchdog.cpp
)
target_link_libraries(core PRIVATE domain Threads::Threads)

# Prints the protocol's JSON RPC manifest, which bun run generate reads.
add_executable(protocol_manifest tools/protocol_manifest.cpp)
target_link_libraries(protocol_manifest PRIVATE domain)

foreach(target domain core protocol_manifest)
	target_compile_options(${target} PRIVATE -Wall -Wextra -Wpedantic)
endforeach()

// Runs the C++ → TS protocol pipeline: C++ `rfl::rpc::Procedure` contracts →
// `rfl::rpc::to_manifest` (`cpp/protocol.manifest.json`) → Effect Schema
// namespaces and `CoreRpcs` under `src/shared/generated/`. With `--check`,
// writes nothing and fails if any committed artifact is stale or unexpected.

import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { Glob } from "bun";
import { buildCpp, protocolManifestBinary } from "./cpp.ts";
import { emit, type File, type Origin } from "./protocol/emit.ts";
import { normalize } from "./protocol/normalize.ts";

const root = join(import.meta.dir, "..");
const manifestPath = join(root, "cpp/protocol.manifest.json");
const origin: Origin = {
	cpp: "cpp/domain/protocol.hpp",
	cppHeaders: "cpp/domain/protocol",
	by: "scripts/generate.ts",
	into: "src/shared/generated",
	helpers: "src/shared/helpers/procedure.ts",
};
const generated = join(root, origin.into);
const check = process.argv.includes("--check");

buildCpp();
const emitted = Bun.spawnSync([protocolManifestBinary], { stderr: "inherit" });
if (emitted.exitCode !== 0) throw new Error("protocol_manifest failed");
const manifest = emitted.stdout.toString();
const protocol = normalize(JSON.parse(manifest));
const rawFiles = emit(protocol, origin);
for (const { from } of rawFiles) {
	if (!existsSync(join(root, from))) {
		throw new Error(`Missing C++ contract header ${from}`);
	}
}
const formatted = formatAll(rawFiles);

const artifacts: ReadonlyArray<readonly [string, string]> = [
	[manifestPath, manifest],
	...formatted.map(
		([path, source]) => [join(generated, path), source] as const,
	),
];

if (check) {
	const expected = new Set(formatted.map(([path]) => path));
	const existing = existsSync(generated)
		? [...new Glob("**/*").scanSync({ cwd: generated })].sort()
		: [];
	const leftovers = existing.filter((path) => !expected.has(path));
	const stale = artifacts.filter(([path, text]) => read(path) !== text);
	for (const [path] of stale) {
		console.error(`${relative(root, path)} is stale; run bun run generate`);
	}
	for (const path of leftovers) {
		console.error(
			`${origin.into}/${path} isn't generated anymore; run bun run generate`,
		);
	}
	process.exitCode = stale.length + leftovers.length > 0 ? 1 : 0;
} else {
	rmSync(generated, { recursive: true, force: true });
	for (const [path, text] of artifacts) {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, text);
	}
}

/** Formats every emitted file with one Biome pass in a temporary directory. */
function formatAll(files: readonly File[]): Array<readonly [string, string]> {
	const staging = mkdtempSync(join(tmpdir(), "effect-playground-gen-"));
	try {
		for (const { path, source } of files) {
			const file = join(staging, path);
			mkdirSync(dirname(file), { recursive: true });
			writeFileSync(file, source);
		}
		const result = Bun.spawnSync(
			[
				join(root, "node_modules/.bin/biome"),
				"check",
				"--write",
				"--config-path",
				join(root, "biome.json"),
				staging,
			],
			{ cwd: root, stderr: "inherit" },
		);
		if (result.exitCode !== 0) throw new Error("biome could not format");
		return files.map(({ path }) => [
			path,
			readFileSync(join(staging, path), "utf8"),
		]);
	} finally {
		rmSync(staging, { recursive: true, force: true });
	}
}

function read(path: string): string | undefined {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return undefined;
	}
}

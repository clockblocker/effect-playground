import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import { emit, type Origin } from "../scripts/protocol/emit.ts";
import { normalize } from "../scripts/protocol/normalize.ts";
import { fieldOf } from "../src/shared/helpers/field-of.ts";
import { CoreRpcs, CustomCat, ReadFile } from "../src/shared/protocol.ts";

// The JSON forms both sides agree on.
const wire = {
	request: { inputFile: "hello.txt", outputFile: "copy.txt" },
	success: { bytesCopied: 6 },
	invalidRequest: {
		_tag: "InvalidRequest",
		issues: [
			{ message: "Must not be the input file", path: ["outputFile"] },
		],
	},
} as const;

// Names that test each rule a name has: 5 to 25 characters, a plain name,
// and .txt.
const names = [
	"hello.txt",
	"..txt",
	"..hello.txt",
	"../hello.txt",
	"dir\\hello.txt",
	"config.json",
	"x.md",
	`${"a".repeat(21)}.txt`,
	`${"a".repeat(22)}.txt`,
];

describe("generated protocol", () => {
	test("structs decode and encode their wire form", () => {
		expect(
			Schema.decodeUnknownSync(CustomCat.Request)(wire.request),
		).toEqual(wire.request);
		expect(Schema.encodeSync(CustomCat.Success)(wire.success)).toEqual(
			wire.success,
		);
		expect(() =>
			Schema.decodeUnknownSync(CustomCat.Request)({
				...wire.request,
				inputFile: 42,
			}),
		).toThrow();
	});

	test("a name must be a plain .txt file name, in Effect's own words", () => {
		const accepts = Schema.is(CustomCat.Request.fields.outputFile);
		expect(names.filter(accepts)).toEqual([
			"hello.txt",
			"..txt",
			"..hello.txt",
			`${"a".repeat(21)}.txt`,
		]);
		expect(() =>
			Schema.decodeUnknownSync(CustomCat.Request)({
				...wire.request,
				inputFile: "a/b.txt",
			}),
		).toThrow(
			String.raw`Expected a string matching the RegExp ^(?!\.\.?$)[^/\\]*$`,
		);
		expect(() =>
			Schema.decodeUnknownSync(CustomCat.Request)({
				...wire.request,
				outputFile: "config.json",
			}),
		).toThrow(String.raw`Expected a string matching the RegExp ^.+\.txt$`);
		expect(() =>
			Schema.decodeUnknownSync(CustomCat.Request)({
				...wire.request,
				inputFile: "x.md",
			}),
		).toThrow("Expected a string with at least 5 code points");
	});

	test("RequestShape is the request without its rules", () => {
		const accepts = Schema.is(CustomCat.RequestShape);
		expect(accepts({ inputFile: "x.md", outputFile: "../x.json" })).toBe(
			true,
		);
		expect(accepts({ inputFile: "hello.txt" })).toBe(false);
		expect(accepts({ inputFile: 42, outputFile: "copy.txt" })).toBe(false);
	});

	test("an InvalidRequest decodes into its class and encodes back", () => {
		const decode = Schema.decodeUnknownSync(CustomCat.Failure);
		const invalid = decode(wire.invalidRequest);
		expect(invalid).toBeInstanceOf(CustomCat.InvalidRequest);
		expect(
			invalid._tag === "InvalidRequest" && invalid.issues[0].path,
		).toEqual(["outputFile"]);
		expect(Schema.encodeSync(CustomCat.Failure)(invalid)).toEqual(
			wire.invalidRequest,
		);
		expect(() => decode({ ...wire.invalidRequest, issues: [] })).toThrow();
		expect(() =>
			decode({
				...wire.invalidRequest,
				issues: [{ ...wire.invalidRequest.issues[0], path: ["file"] }],
			}),
		).toThrow();
	});

	test("IoFailed decodes into its class, whose message is the system's", () => {
		const wireForm = {
			_tag: "IoFailed",
			message: "Read-only file system",
		} as const;
		const failed = Schema.decodeUnknownSync(CustomCat.Failure)(wireForm);
		expect(failed).toBeInstanceOf(CustomCat.IoFailed);
		expect(failed.message).toBe("Read-only file system");
		expect(String(failed)).toBe("IoFailed: Read-only file system");
		expect(Schema.encodeSync(CustomCat.Failure)(failed)).toEqual(wireForm);
		expect(() =>
			Schema.decodeUnknownSync(CustomCat.IoFailed)({ _tag: "IoFailed" }),
		).toThrow();
	});

	test("CoreRpcs calls each C++ operation by its shape, failing with its Failure", () => {
		expect([...CoreRpcs.requests.keys()]).toEqual([
			"CustomCat",
			"CustomWc",
		]);
		const copy = CoreRpcs.requests.get("CustomCat");
		expect(copy?.payloadSchema).toBe(CustomCat.RequestShape);
		expect(copy?.successSchema).toBe(CustomCat.Success);
		expect(copy?.errorSchema).toBe(CustomCat.Failure);
	});

	test("an issue's path is one of its method's fields, or the whole request", () => {
		const accepts = Schema.is(CustomCat.Path);
		expect(accepts(["inputFile"])).toBe(true);
		expect(accepts(["outputFile"])).toBe(true);
		expect(accepts(["name"])).toBe(false);
		expect(accepts(["inputFile", 0])).toBe(false);
		expect(accepts([])).toBe(true);
	});

	test("its message joins the issues' messages, and none of it is sent", () => {
		const invalid = new CustomCat.InvalidRequest({
			issues: [
				{ message: "No such file or directory", path: ["inputFile"] },
				{ message: "Must not be the input file", path: ["outputFile"] },
			],
		});
		expect(invalid.message).toBe(
			"No such file or directory; Must not be the input file",
		);
		expect(String(invalid)).toStartWith("InvalidRequest: ");
		expect(
			Object.keys(Schema.encodeSync(CustomCat.InvalidRequest)(invalid)),
		).toEqual(["_tag", "issues"]);
	});

	test("an issue is just a message and a path, and the manifest has no templates or __tagged wrappers", async () => {
		const manifest = await Bun.file(
			new URL("../cpp/protocol.manifest.json", import.meta.url),
		).json();
		expect(Object.keys(manifest.$defs.protocol__Issue.properties)).toEqual([
			"message",
			"path",
		]);
		expect(Object.keys(manifest)).not.toContain("x-issues");
		expect(JSON.stringify(manifest)).not.toContain("__tagged");
	});

	test("fieldOf names a path the way react-hook-form does", () => {
		expect(fieldOf(["inputFile"])).toBe("inputFile");
		expect(fieldOf(["files", 2, "input"])).toBe("files.2.input");
	});

	test("an InvalidRequest can be raised and caught by tag", async () => {
		const caught = await Effect.runPromise(
			Effect.gen(function* () {
				return yield* Schema.decodeUnknownSync(
					CustomCat.InvalidRequest,
				)(wire.invalidRequest);
			}).pipe(
				Effect.catchTags({
					InvalidRequest: ({ issues }) => Effect.succeed(issues),
				}),
			),
		);
		expect(caught).toEqual(wire.invalidRequest.issues);
	});
});

describe("ReadFile", () => {
	test("a name has the rules a copy's names have", () => {
		expect(names.filter(Schema.is(ReadFile.Request.fields.name))).toEqual(
			names.filter(Schema.is(CustomCat.Request.fields.inputFile)),
		);
		expect(Schema.is(ReadFile.RequestShape)({ name: "x.md" })).toBe(true);
	});

	test("an issue's path is its one field, or the whole request", () => {
		expect(Schema.is(ReadFile.Path)(["name"])).toBe(true);
		expect(Schema.is(ReadFile.Path)([])).toBe(true);
		expect(Schema.is(ReadFile.Path)(["inputFile"])).toBe(false);
	});
});

/** `rfl::rpc::to_manifest` shape for what `protocol_manifest` prints. */
function fixture() {
	return {
		$schema: "https://json-schema.org/draft/2020-12/schema",
		procedures: [
			{
				name: "Get",
				kind: "unary",
				payload: { $ref: "#/$defs/a__b__Query" },
				success: { $ref: "#/$defs/a__b__Found" },
				errors: [
					{
						tag: "InvalidRequest",
						schema: { $ref: "#/$defs/a__InvalidRequest" },
					},
					{
						tag: "Busy",
						schema: { $ref: "#/$defs/a__Busy" },
					},
				],
			},
		],
		$defs: {
			a__b__Query: {
				type: "object",
				properties: {
					files: {
						type: "array",
						items: { $ref: "#/$defs/a__b__Pair" },
					},
					label: {
						description: "What the batch is called.",
						allOf: [
							{ type: "string", minLength: 2 },
							{ type: "string", pattern: "^[a-z]*$" },
						],
					},
					limit: { anyOf: [{ type: "integer" }, { type: "null" }] },
				},
				required: ["files", "label"],
				additionalProperties: false,
			},
			a__b__Pair: {
				type: "object",
				properties: {
					input: { type: "string", minLength: 3 },
					output: { type: "string" },
				},
				required: ["input", "output"],
				additionalProperties: false,
			},
			a__b__Found: {
				type: "object",
				properties: {
					count: { type: "integer" },
				},
				required: ["count"],
				additionalProperties: false,
			},
			a__Issue: {
				type: "object",
				properties: {
					message: { type: "string" },
					path: {
						type: "array",
						items: {
							anyOf: [{ type: "string" }, { type: "integer" }],
						},
					},
				},
				required: ["message", "path"],
				additionalProperties: false,
			},
			a__Busy: {
				type: "object",
				properties: {
					message: { type: "string", description: "What is busy." },
					seconds: { type: "integer" },
				},
				required: ["message", "seconds"],
				additionalProperties: false,
			},
			a__InvalidRequest: {
				type: "object",
				properties: {
					issues: {
						type: "array",
						items: { $ref: "#/$defs/a__Issue" },
						minItems: 1,
					},
				},
				required: ["issues"],
				additionalProperties: false,
			},
		} as Record<string, Record<string, unknown>>,
	};
}

const origin: Origin = {
	cpp: "a.hpp",
	cppHeaders: "a",
	by: "gen.ts",
	into: "out",
	helpers: "src/shared/helpers/procedure.ts",
};

const emittedFiles = (document: unknown) =>
	new Map(
		emit(normalize(document), origin).map(({ path, source }) => [
			path,
			source,
		]),
	);

const emittedFile = (document: unknown, path: string) => {
	const source = emittedFiles(document).get(path);
	if (source === undefined) throw new Error(`No file ${path}`);
	return source;
};

const emitted = (document: unknown) =>
	[...emittedFiles(document).values()].join("\n");

// Under node_modules, so that the module finds effect.
mkdirSync(join(import.meta.dir, "../node_modules/.cache"), { recursive: true });
const scratch = mkdtempSync(
	join(import.meta.dir, "../node_modules/.cache/emitted-"),
);
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Imports the index the emitter writes for `document`, beside the helpers. */
async function load(document: unknown) {
	const directory = join(scratch, crypto.randomUUID());
	for (const [path, source] of emittedFiles(document)) {
		await Bun.write(join(directory, origin.into, path), source);
	}
	await Bun.write(
		join(directory, origin.helpers),
		Bun.file(join(import.meta.dir, "..", origin.helpers)),
	);
	return import(join(directory, origin.into, "generated.ts"));
}

describe("emitter", () => {
	test("writes one flat file per C++ operation, CoreRpcs, and an index", () => {
		const files = emittedFiles(fixture());
		expect([...files.keys()]).toEqual([
			"get.ts",
			"core-rpcs.ts",
			"generated.ts",
		]);
		expect(files.get("generated.ts")).toBe(
			[
				"/*",
				"Generated",
				"- from: a.hpp",
				"- by: gen.ts",
				"*/",
				"",
				'export { Get } from "./get.ts";',
				'export { CoreRpcs } from "./core-rpcs.ts";',
				"",
			].join("\n"),
		);
		expect(files.get("get.ts")).toStartWith(
			"/*\nGenerated\n- from: a/get.hpp\n- by: gen.ts\n*/\n",
		);
		expect(emitted(fixture())).not.toContain("What the batch is called.");
		expect(emitted(fixture())).not.toContain("__");
	});

	test("writes a self-contained namespace per operation with its DTOs, errors, and helpers", () => {
		const source = emittedFile(fixture(), "get.ts");
		expect(source).toContain('import { Schema } from "effect";');
		expect(source).toContain('from "../src/shared/helpers/procedure.ts";');
		expect(source).toContain(
			"/** Generated from [a/get.hpp](../a/get.hpp) by [gen.ts](../gen.ts). */\nexport namespace Get {",
		);
		expect(source).toContain("export const Pair = Schema.Struct({");
		expect(source).toContain("export const Request = Schema.Struct({");
		expect(source).toContain("limit: Schema.optionalKey(Schema.Int),");
		expect(source).toContain("export const Success = Schema.Struct({");
		expect(source).toContain(
			'export class Busy extends Schema.TaggedError<Busy>()("Busy", {',
		);
		expect(source).toContain(
			"export const Issue = issueOf(Path);\nexport interface Issue extends Schema.Schema.Type<typeof Issue> {}",
		);
		expect(source).toContain(
			"export class InvalidRequest extends InvalidRequestOf<InvalidRequest>()(Issue) {}",
		);
		expect(source).toContain(
			"export const Failure = failureOf(InvalidRequest, [Busy] as const);\nexport type Failure = typeof Failure.Type;",
		);
		expect(source).not.toContain("Query");
	});

	test("lists a path per field, through arrays by index", async () => {
		expect(emitted(fixture())).toContain(
			'export const Path = Schema.Union([Schema.Tuple([Schema.Literal("files"), Schema.Int, Schema.Literal("input")]), Schema.Tuple([Schema.Literal("files"), Schema.Int, Schema.Literal("output")]), Schema.Tuple([Schema.Literal("label")]), Schema.Tuple([Schema.Literal("limit")]), Schema.Tuple([])]);',
		);
		const { Get } = await load(fixture());
		const accepts = Schema.is(Get.Path);
		expect(accepts(["files", 2, "input"])).toBe(true);
		expect(accepts(["files", 0, "output"])).toBe(true);
		expect(accepts(["label"])).toBe(true);
		expect(accepts(["files"])).toBe(false);
		expect(accepts(["files", "2", "input"])).toBe(false);
		expect(accepts(["files", 2, "label"])).toBe(false);
		expect(accepts([])).toBe(true);
		const decode = Schema.decodeUnknownSync(Get.InvalidRequest);
		expect(
			decode({
				_tag: "InvalidRequest",
				issues: [{ message: "odd", path: ["files", 2, "input"] }],
			}).issues[0].path,
		).toEqual(["files", 2, "input"]);
		expect(() =>
			decode({
				_tag: "InvalidRequest",
				issues: [{ message: "odd", path: ["nope"] }],
			}),
		).toThrow();
	});

	test("leaves each check Effect's own message", async () => {
		expect(emitted(fixture())).not.toContain("{ message:");
		expect(emitted(fixture())).not.toContain(".annotate(");
		const { Get } = await load(fixture());
		const decode = Schema.decodeUnknownSync(Get.Request);
		expect(() => decode({ files: [], label: "a" })).toThrow(
			"Expected a string with at least 2 code points",
		);
		expect(() => decode({ files: [], label: "AB" })).toThrow(
			"Expected a string matching the RegExp ^[a-z]*$",
		);
	});

	test("writes RequestShape without validation checks, keeping Schema.Int and inlining nested structs", async () => {
		const { Get } = await load(fixture());
		const request = {
			files: [{ input: "x", output: "y" }],
			label: "AB",
			limit: 3,
		};
		expect(Schema.is(Get.Request)(request)).toBe(false);
		expect(Schema.is(Get.RequestShape)(request)).toBe(true);
		expect(
			Schema.is(Get.RequestShape)({
				files: [{ input: 1, output: "y" }],
				label: "AB",
			}),
		).toBe(false);
		expect(
			Schema.is(Get.RequestShape)({
				files: [],
				label: "AB",
				limit: 1.5,
			}),
		).toBe(false);
		expect(Schema.is(Get.RequestShape)({ files: [] })).toBe(false);
	});

	test("rejects an Issue with more than a message and a path", () => {
		const document = fixture();
		Object.assign(document.$defs.a__Issue?.properties as object, {
			code: { type: "string" },
		});
		expect(() => normalize(document)).toThrow(
			"Issue must have just `message` (a string) and `path` (an array)",
		);
	});

	test("declares each error in the namespace, a field message its message", async () => {
		expect(emitted(fixture()).match(/export class Busy /g)).toHaveLength(1);
		const { Get } = await load(fixture());
		const busy = Schema.decodeUnknownSync(Get.Failure)({
			_tag: "Busy",
			message: "the disk is busy",
			seconds: 3,
		});
		expect(busy).toBeInstanceOf(Get.Busy);
		expect(busy.message).toBe("the disk is busy");
	});

	test("writes CoreRpcs, an RPC per C++ operation, by its shape", async () => {
		expect(emitted(fixture())).not.toContain("Output");
		const { CoreRpcs, Get } = await load(fixture());
		const get = CoreRpcs.requests.get("Get");
		expect([...CoreRpcs.requests.keys()]).toEqual(["Get"]);
		expect(get.payloadSchema).toBe(Get.RequestShape);
		expect(get.successSchema).toBe(Get.Success);
		expect(get.errorSchema).toBe(Get.Failure);
	});

	test("rejects an error field that would shadow Error's own", () => {
		const document = fixture();
		Object.assign(document.$defs.a__Busy?.properties as object, {
			name: { type: "string" },
		});
		expect(() => normalize(document)).toThrow(
			"Busy.name would shadow Error.name; rename the field",
		);
	});

	test("rejects a procedure that does not declare InvalidRequest first", () => {
		const document = fixture();
		const [first] = document.procedures;
		if (first === undefined) throw new Error("Missing procedure");
		document.procedures[0] = {
			...first,
			errors: [{ tag: "Busy", schema: { $ref: "#/$defs/a__Busy" } }],
		};
		expect(() => normalize(document)).toThrow(
			"Get must declare InvalidRequest as its first error",
		);
	});

	test("rejects an InvalidRequest field that would shadow Error's own", () => {
		const document = fixture();
		Object.assign(document.$defs.a__InvalidRequest?.properties as object, {
			name: { type: "string" },
		});
		expect(() => normalize(document)).toThrow(
			"InvalidRequest.name would shadow Error.name; rename the field",
		);
	});

	test("fails on a struct named after a namespace member", () => {
		const document = fixture();
		const pair = document.$defs.a__b__Pair;
		delete document.$defs.a__b__Pair;
		document.$defs.a__b__Path = pair ?? {};
		Object.assign(document.$defs.a__b__Query?.properties as object, {
			files: { type: "array", items: { $ref: "#/$defs/a__b__Path" } },
		});
		expect(() => emitted(document)).toThrow(
			"Path would clash with Get.Path; rename the struct",
		);
	});

	test("fails on a struct that refers to the success by its C++ name", () => {
		const document = fixture();
		Object.assign(document.$defs.a__b__Pair?.properties as object, {
			found: { $ref: "#/$defs/a__b__Found" },
		});
		expect(() => emitted(document)).toThrow(
			"Pair refers to Found, which Get declares as Success",
		);
	});
});

describe("emitter, for operations that use the same struct", () => {
	const both = () => {
		const document = fixture();
		const [first] = document.procedures;
		if (first === undefined) throw new Error("Missing procedure");
		document.procedures.push({
			name: "Put",
			kind: "unary",
			payload: { $ref: "#/$defs/a__b__Item" },
			success: { $ref: "#/$defs/a__b__Stored" },
			errors: first.errors,
		});
		document.$defs.a__b__Item = {
			type: "object",
			properties: { pair: { $ref: "#/$defs/a__b__Pair" } },
			required: ["pair"],
			additionalProperties: false,
		};
		document.$defs.a__b__Stored = {
			type: "object",
			properties: { id: { type: "string" } },
			required: ["id"],
			additionalProperties: false,
		};
		return document;
	};

	test("declares shared structs and errors independently in each operation", () => {
		const files = emittedFiles(both());
		for (const file of ["get.ts", "put.ts"]) {
			const source = files.get(file);
			expect(source).toContain("export const Pair = Schema.Struct({");
			expect(source).toContain("export class Busy ");
		}
		expect([...files.keys()].some((path) => path.includes("common"))).toBe(
			false,
		);
	});

	test("gives each its own Path, InvalidRequest and errors", async () => {
		const { Get, Put } = await load(both());
		expect(Schema.is(Put.Path)(["pair", "input"])).toBe(true);
		expect(Schema.is(Get.Path)(["pair", "input"])).toBe(false);
		expect(Put.InvalidRequest).not.toBe(Get.InvalidRequest);
		expect(Put.Busy).not.toBe(Get.Busy);
	});

	test("declares a payload both take as each one's Request", async () => {
		const document = both();
		const [, second] = document.procedures;
		if (second === undefined) throw new Error("Missing second procedure");
		document.procedures[1] = {
			...second,
			payload: { $ref: "#/$defs/a__b__Query" },
		};
		const { Get, Put } = await load(document);
		const request = { files: [], label: "ab" };
		expect(Schema.is(Get.Request)(request)).toBe(true);
		expect(Schema.is(Put.Request)(request)).toBe(true);
	});
});

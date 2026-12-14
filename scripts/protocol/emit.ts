import { dirname, join, relative } from "node:path/posix";
import { SchemaRepresentation } from "effect";
import type {
	Definition,
	ErrorDefinition,
	Procedure,
	Protocol,
} from "./normalize.ts";

/** Where the generated files come from and go, from the repository's root. */
export interface Origin {
	/** The header that lists the C++ operations, `cpp/domain/protocol.hpp`. */
	readonly cpp: string;
	/** The directory of each C++ operation's own header, `cpp/domain/protocol`. */
	readonly cppHeaders: string;
	/** The generator, such as `scripts/generate.ts`. */
	readonly by: string;
	/** The directory the files go in, such as `src/shared/generated`. */
	readonly into: string;
	/** The module of what every namespace shares, `src/shared/helpers/procedure.ts`. */
	readonly helpers: string;
}

/** A generated file, its path relative to `Origin.into`. */
export interface File {
	readonly path: string;
	readonly from: string;
	readonly source: string;
}

/**
 * Writes one flat module per C++ procedure (e.g. `custom-cat.ts`), plus
 * `core-rpcs.ts` (`CoreRpcs`) and `generated.ts` (the barrel index).
 *
 * Each procedure module exports one namespace with its DTOs (`Request`,
 * `Success`, helper structs, `TaggedError` classes), its derived `RequestShape`
 * (the request without validation checks) and `Path`, and the shared error
 * types built via `Origin.helpers`: `Issue`, `InvalidRequest`, and `Failure`.
 *
 * Effect's own `SchemaRepresentation` engine translates every field schema
 * into Effect Schema code — and strips non-shape checks on the representation
 * AST for `RequestShape`.
 */
export function emit(protocol: Protocol, origin: Origin): readonly File[] {
	const files: File[] = [];
	const exports: string[] = [];

	for (const procedure of protocol.procedures) {
		for (const { name } of procedure.errors) {
			if ((roleNames as readonly string[]).includes(name)) {
				throw new Error(
					`${name} would clash with ${procedure.name}.${name}; rename the error`,
				);
			}
		}
		const names = dependencyOrder(
			[
				procedure.payload,
				procedure.success,
				...procedure.errors.flatMap((error) => refsOf(error)),
			],
			protocol.definitions,
		);
		checkNames(procedure, names, protocol.definitions);

		const fileName = `${kebabCase(procedure.name)}.ts`;
		const from = `${origin.cppHeaders}/${snakeCase(procedure.name)}.hpp`;
		const fromHere = (target: string) =>
			relativeImport(join(origin.into, fileName), target);
		const structs = names.map((name) => ({
			definition: required(protocol.definitions, name),
			name: roleOf(procedure, name),
		}));
		const sameStruct = procedure.success === procedure.payload;

		files.push({
			path: fileName,
			from,
			source: [
				...header(from, origin.by),
				'import { Schema } from "effect";',
				`import { failureOf, InvalidRequestOf, issueOf } from "${fromHere(origin.helpers)}";`,
				"",
				`/** Generated from [${from}](${fromHere(from)}) by [${origin.by}](${fromHere(origin.by)}). */`,
				procedureNamespace(
					procedure,
					structs,
					sameStruct,
					protocol.definitions,
				),
			].join("\n"),
		});
		exports.push(`export { ${procedure.name} } from "./${fileName}";`);
	}

	files.push({
		path: "core-rpcs.ts",
		from: origin.cpp,
		source: [
			...header(origin.cpp, origin.by),
			'import { Rpc, RpcGroup } from "effect/rpc";',
			...protocol.procedures.map(
				({ name }) =>
					`import { ${name} } from "./${kebabCase(name)}.ts";`,
			),
			"",
			"/** The C++ core's operations, as the BFF calls them over JSON-RPC: each request by its shape alone, as the core checks its rules. */",
			"export class CoreRpcs extends RpcGroup.make(",
			...protocol.procedures.map(
				({ name }) =>
					`Rpc.make(${JSON.stringify(name)}, { payload: ${name}.RequestShape, success: ${name}.Success, error: ${name}.Failure }),`,
			),
			") {}",
			"",
		].join("\n"),
	});
	exports.push('export { CoreRpcs } from "./core-rpcs.ts";');

	files.push({
		path: "generated.ts",
		from: origin.cpp,
		source: [...header(origin.cpp, origin.by), ...exports, ""].join("\n"),
	});
	return files;
}

const header = (from: string, by: string) => [
	"/*",
	"Generated",
	`- from: ${from}`,
	`- by: ${by}`,
	"*/",
	"",
];

function relativeImport(from: string, to: string): string {
	const path = relative(dirname(from), to);
	return path.startsWith(".") ? path : `./${path}`;
}

/** The names a procedure's namespace declares itself. */
const roleNames = [
	"Request",
	"RequestShape",
	"Success",
	"Path",
	"Issue",
	"InvalidRequest",
	"Failure",
] as const;

function checkNames(
	procedure: Procedure,
	names: readonly string[],
	definitions: ReadonlyMap<string, Definition>,
): void {
	const { payload, success } = procedure;
	for (const name of names) {
		if (
			name !== payload &&
			name !== success &&
			(roleNames as readonly string[]).includes(name)
		) {
			throw new Error(
				`${name} would clash with ${procedure.name}.${name}; rename the struct`,
			);
		}
		for (const ref of refsOf(required(definitions, name))) {
			if (ref === payload || ref === success) {
				throw new Error(
					`${name} refers to ${ref}, which ${procedure.name} declares ` +
						`as ${ref === payload ? "Request" : "Success"}; the ` +
						"generator can't refer to it by that name yet",
				);
			}
		}
	}
}

function roleOf(procedure: Procedure, name: string): string {
	if (name === procedure.payload) return "Request";
	if (name === procedure.success) return "Success";
	return name;
}

function procedureNamespace(
	procedure: Procedure,
	structs: ReadonlyArray<{
		readonly definition: Definition;
		readonly name: string;
	}>,
	sameStruct: boolean,
	definitions: ReadonlyMap<string, Definition>,
): string {
	// First, so a self-referential struct fails before inlining RequestShape.
	const path = pathDeclaration(procedure.payload, definitions);
	const errorNames = procedure.errors.map(({ name }) => name);
	return [
		`export namespace ${procedure.name} {`,
		...structs.flatMap(({ definition, name }) => [
			`export const ${name} = Schema.Struct({`,
			...fieldsOf(definition, definitions, false),
			"});",
			`export interface ${name} extends Schema.Schema.Type<typeof ${name}> {}`,
			"",
		]),
		...(sameStruct
			? [
					"export const Success = Request;",
					"export interface Success extends Request {}",
					"",
				]
			: []),
		...procedure.errors.map((error) =>
			errorDeclaration(error, definitions),
		),
		"export const RequestShape = Schema.Struct({",
		...fieldsOf(
			required(definitions, procedure.payload),
			definitions,
			true,
		),
		"});",
		"export interface RequestShape extends Schema.Schema.Type<typeof RequestShape> {}",
		"",
		path,
		"export const Issue = issueOf(Path);",
		"export interface Issue extends Schema.Schema.Type<typeof Issue> {}",
		"",
		"export class InvalidRequest extends InvalidRequestOf<InvalidRequest>()(Issue) {}",
		"",
		`export const Failure = failureOf(InvalidRequest, [${errorNames.join(", ")}] as const);`,
		"export type Failure = typeof Failure.Type;",
		"}",
		"",
	].join("\n");
}

function errorDeclaration(
	definition: ErrorDefinition,
	definitions: ReadonlyMap<string, Definition>,
): string {
	const fields = fieldsOf(definition, definitions, false);
	return [
		`export class ${definition.name} extends Schema.TaggedError<${definition.name}>()(${JSON.stringify(definition.tag)}, {`,
		...fields,
		"}) {}",
		"",
	].join("\n");
}

type Segment = { readonly field: string } | "index";

function leafPaths(
	schema: Record<string, unknown>,
	definitions: ReadonlyMap<string, Definition>,
	seen: ReadonlySet<string> = new Set(),
): Segment[][] {
	const ref = schema.$ref;
	if (typeof ref === "string") {
		const name = ref.slice("#/$defs/".length);
		if (seen.has(name)) {
			throw new Error(`${name} contains itself, so its paths never end`);
		}
		const definition = required(definitions, name);
		if (definition.schema.type !== "object") return [[]];
		return leafPaths(
			definition.schema as Record<string, unknown>,
			definitions,
			new Set([...seen, name]),
		);
	}
	if (schema.type === "array" && typeof schema.items === "object") {
		return leafPaths(
			schema.items as Record<string, unknown>,
			definitions,
			seen,
		).map((path) => ["index", ...path]);
	}
	if (schema.type === "object" && typeof schema.properties === "object") {
		return Object.entries(
			schema.properties as Record<string, Record<string, unknown>>,
		).flatMap(([field, property]) =>
			leafPaths(property, definitions, seen).map((path) => [
				{ field },
				...path,
			]),
		);
	}
	return [[]];
}

function pathDeclaration(
	payload: string,
	definitions: ReadonlyMap<string, Definition>,
): string {
	const paths = leafPaths({ $ref: `#/$defs/${payload}` }, definitions).filter(
		(path) => path.length > 0,
	);
	if (paths.length === 0) {
		throw new Error(`${payload} has no fields, so no issue has a path`);
	}
	const tuples = [...paths, []].map(
		(path) =>
			`Schema.Tuple([${path
				.map((segment) =>
					segment === "index"
						? "Schema.Int"
						: `Schema.Literal(${JSON.stringify(segment.field)})`,
				)
				.join(", ")}])`,
	);
	return [
		`export const Path = Schema.Union([${tuples.join(", ")}]);`,
		"export type Path = typeof Path.Type;",
		"",
	].join("\n");
}

function fieldsOf(
	definition: Definition,
	definitions: ReadonlyMap<string, Definition>,
	shape: boolean,
): string[] {
	const properties = definition.schema.properties as Record<
		string,
		Record<string, unknown>
	>;
	const req = new Set(definition.schema.required as string[] | undefined);
	return Object.entries(properties).map(([field, schema]) => {
		const code = fieldCode(schema, definitions, shape);
		return `${field}: ${req.has(field) ? code : `Schema.optionalKey(${code})`},`;
	});
}

function fieldCode(
	schema: Record<string, unknown>,
	definitions: ReadonlyMap<string, Definition>,
	shape: boolean,
): string {
	const imported = SchemaRepresentation.fromJsonSchemaDocument(
		{
			dialect: "draft-2020-12",
			schema,
			definitions: Object.fromEntries(
				[...definitions].map(([name, { schema }]) => [name, schema]),
			),
		},
		{ patterns: shape ? "ignore" : "apply" },
	);
	const representation = SchemaRepresentation.toRepresentation(
		imported.ast,
		shape ? { referencePolicy: () => undefined } : undefined,
	);
	const code = SchemaRepresentation.toCodeDocument(
		SchemaRepresentation.toMultiDocument(
			cleanRepresentation(representation, shape),
		),
	);
	if (code.artifacts.length > 0) {
		throw new Error(`Unsupported field schema ${JSON.stringify(schema)}`);
	}
	const [root] = code.codes;
	if (root === undefined) throw new Error("The engine emitted no code");
	return root.runtime;
}

/**
 * Strips default `expected` annotations from filters (leaving each Effect
 * check its own default message), and for `RequestShape` strips validation
 * checks while keeping `effect/schema/isInt` so integer fields stay `Schema.Int`.
 */
function cleanRepresentation<T>(representation: T, stripChecks: boolean): T {
	const walk = (value: unknown): unknown => {
		if (Array.isArray(value)) return value.map(walk);
		if (typeof value !== "object" || value === null) return value;
		const node = Object.fromEntries(
			Object.entries(value).map(([key, item]) => [key, walk(item)]),
		) as Record<string, unknown>;
		if (typeof node.annotations === "object" && node.annotations !== null) {
			const annotations = {
				...(node.annotations as Record<string, unknown>),
			};
			if (node._tag === "Filter") delete annotations.expected;
			if (stripChecks) delete annotations.identifier;
			node.annotations = annotations;
		}
		if (stripChecks && Array.isArray(node.checks)) {
			node.checks = node.checks.filter(
				(check) =>
					typeof check === "object" &&
					check !== null &&
					(check as { representation?: { id?: string } })
						.representation?.id === "effect/schema/isInt",
			);
		}
		return node;
	};
	return walk(representation) as T;
}

function dependencyOrder(
	roots: readonly string[],
	definitions: ReadonlyMap<string, Definition>,
): string[] {
	const ordered: string[] = [];
	const visit = (name: string) => {
		if (ordered.includes(name)) return;
		for (const ref of refsOf(required(definitions, name))) visit(ref);
		ordered.push(name);
	};
	for (const root of roots) visit(root);
	return ordered;
}

function refsOf(definition: Definition): string[] {
	return [
		...JSON.stringify(definition.schema).matchAll(/"#\/\$defs\/([^"]+)"/g),
	].flatMap(([, ref]) => (ref === undefined ? [] : [ref]));
}

function required(
	definitions: ReadonlyMap<string, Definition>,
	name: string,
): Definition {
	const definition = definitions.get(name);
	if (definition === undefined) throw new Error(`No definition ${name}`);
	return definition;
}

function snakeCase(identifier: string): string {
	return kebabCase(identifier).replaceAll("-", "_");
}

function kebabCase(identifier: string): string {
	return identifier.replaceAll(/(?<=.)([A-Z])/g, "-$1").toLowerCase();
}

import { type JsonSchema, Predicate } from "effect";

/** A struct from `cpp/domain/protocol.hpp`, under its unqualified C++ name. */
export interface Definition {
	readonly name: string;
	/** The JSON Schema, with `$ref`s shortened, descriptions removed and objects closed. */
	readonly schema: JsonSchema.JsonSchema;
}

/** A domain error struct alongside its wire `_tag` discriminator. */
export interface ErrorDefinition extends Definition {
	readonly tag: string;
}

/** A unary C++ RPC procedure declared in `cpp/domain/protocol.hpp`. */
export interface Procedure {
	readonly name: string;
	readonly payload: string;
	readonly success: string;
	/** Declared domain errors besides InvalidRequest, such as `IoFailed`. */
	readonly errors: readonly ErrorDefinition[];
}

export interface Protocol {
	readonly procedures: readonly Procedure[];
	readonly definitions: ReadonlyMap<string, Definition>;
}

const definitionRef = "#/$defs/";

/**
 * Fields an error can't have, because every JavaScript `Error` has them: a
 * field `name` would turn `String(error)` into `config.json: …`. A field
 * `message` is the error's message.
 */
const errorOwnFields = new Set(["name", "stack", "cause"]);

/**
 * Reads the structured JSON RPC manifest that `rfl::rpc::to_manifest` emits
 * for `protocol::Procedures`: `{ procedures: [{ name, kind, payload, success,
 * errors: [{ tag, schema }] }], $defs }`. Shortens qualified `$defs` keys such
 * as `protocol__Issue` to unqualified C++ names, strips descriptions, and fails
 * on any contract shape the emitter does not support.
 */
export function normalize(document: unknown): Protocol {
	if (!Predicate.isObject(document) || !Array.isArray(document.procedures)) {
		throw new Error("Expected an RPC manifest with a `procedures` array");
	}
	if (document.procedures.length === 0) {
		throw new Error("Expected at least one procedure in the manifest");
	}
	const defs = Predicate.isObject(document.$defs) ? document.$defs : {};

	const names = new Map<string, string>();
	for (const key of Object.keys(defs)) {
		const name = key.split("__").pop() ?? key;
		if ([...names.values()].includes(name)) {
			throw new Error(`Two definitions are both named ${name}`);
		}
		names.set(key, name);
	}
	const rename = (ref: string) => {
		const name = ref.startsWith(definitionRef)
			? names.get(ref.slice(definitionRef.length))
			: undefined;
		if (name === undefined) throw new Error(`Unsupported $ref ${ref}`);
		return name;
	};

	const definitions = new Map<string, Definition>();
	for (const [key, raw] of Object.entries(defs)) {
		const name = names.get(key) ?? key;
		definitions.set(name, normalizeDefinition(name, raw, rename));
	}

	const refName = (schema: unknown, context: string) => {
		const ref = Predicate.isObject(schema) ? schema.$ref : undefined;
		if (typeof ref !== "string") {
			throw new Error(`${context} must be a struct`);
		}
		return rename(ref);
	};

	const procedures: Procedure[] = document.procedures.map((entry) => {
		if (
			!Predicate.isObject(entry) ||
			typeof entry.name !== "string" ||
			entry.kind !== "unary"
		) {
			throw new Error("Expected a unary procedure entry");
		}
		const name = entry.name;
		const payload = refName(entry.payload, `${name}.payload`);
		const success = refName(entry.success, `${name}.success`);
		const rawErrors = Array.isArray(entry.errors) ? entry.errors : [];
		const parsedErrors = rawErrors.map((err, index) => {
			if (!Predicate.isObject(err) || typeof err.tag !== "string") {
				throw new Error(
					`${name}.errors[${index}] must have a string \`tag\``,
				);
			}
			const defName = refName(err.schema, `${name}.errors[${index}]`);
			return { ...required(definitions, defName), tag: err.tag };
		});
		const [firstError, ...errors] = parsedErrors;
		if (firstError?.tag !== "InvalidRequest") {
			throw new Error(
				`${name} must declare InvalidRequest as its first error`,
			);
		}
		checkInvalidRequest(firstError);
		for (const error of errors) {
			checkErrorFields(error, Object.keys(properties(error)));
		}
		return { name, payload, success, errors };
	});

	checkIssue(required(definitions, "Issue"));
	return { procedures, definitions };
}

const properties = (definition: Definition) =>
	(definition.schema.properties ?? {}) as Record<
		string,
		Record<string, unknown>
	>;

function checkErrorFields(
	definition: Definition,
	fields: readonly string[],
): void {
	for (const field of fields) {
		if (errorOwnFields.has(field)) {
			throw new Error(
				`${definition.name}.${field} would shadow Error.${field}; rename the field`,
			);
		}
	}
}

/** `{ issues }`, a non-empty array of Issue, and no field `Error` has. */
function checkInvalidRequest(definition: Definition): void {
	const fields = Object.keys(properties(definition));
	checkErrorFields(definition, fields);
	const issues = properties(definition).issues;
	const items = issues?.items;
	if (
		fields.length !== 1 ||
		issues?.type !== "array" ||
		issues.minItems !== 1 ||
		!Predicate.isObject(items) ||
		items.$ref !== `${definitionRef}Issue`
	) {
		throw new Error(
			`${definition.name} must have just \`issues\`, a non-empty array of Issue`,
		);
	}
}

/** `{ message, path }`, a Standard Schema issue: a string and an array. */
function checkIssue(definition: Definition): void {
	const { message, path } = properties(definition);
	if (
		Object.keys(properties(definition)).length !== 2 ||
		message?.type !== "string" ||
		path?.type !== "array"
	) {
		throw new Error(
			"Issue must have just `message` (a string) and `path` (an array)",
		);
	}
}

function required(
	definitions: ReadonlyMap<string, Definition>,
	name: string,
): Definition {
	const definition = definitions.get(name);
	if (definition === undefined) throw new Error(`No definition ${name}`);
	return definition;
}

function normalizeDefinition(
	name: string,
	raw: unknown,
	rename: (ref: string) => string,
): Definition {
	if (
		!Predicate.isObject(raw) ||
		raw.type !== "object" ||
		!Predicate.isObject(raw.properties)
	) {
		throw new Error(`${name} must be a struct`);
	}
	const req = new Set(Array.isArray(raw.required) ? raw.required : []);
	const props: Record<string, JsonSchema.JsonSchema> = {};
	for (const [field, schema] of Object.entries(raw.properties)) {
		if (!Predicate.isObject(schema)) {
			throw new Error(`${name}.${field} is not a schema`);
		}
		const rewritten = rewrite(schema, rename);
		props[field] = req.has(field) ? rewritten : withoutNull(rewritten);
	}
	return {
		name,
		schema: { ...raw, properties: props, additionalProperties: false },
	};
}

/** Renames `$ref`s, closes objects and drops descriptions at any depth. */
function rewrite(
	schema: JsonSchema.JsonSchema,
	rename: (ref: string) => string,
): JsonSchema.JsonSchema {
	const result: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(schema)) {
		if (key === "description") continue;
		if (key === "$ref" && typeof value === "string") {
			result.$ref = `${definitionRef}${rename(value)}`;
		} else if (Array.isArray(value)) {
			result[key] = value.map((item) =>
				Predicate.isObject(item) ? rewrite(item, rename) : item,
			);
		} else if (Predicate.isObject(value)) {
			result[key] = rewrite(value, rename);
		} else {
			result[key] = value;
		}
	}
	if (result.type === "object" && !("additionalProperties" in result)) {
		result.additionalProperties = false;
	}
	return result;
}

/**
 * reflect-cpp describes a `std::optional<T>` field as a non-required
 * `anyOf: [T, null]`, but writes `std::nullopt` by leaving the field out. The
 * missing key is the optionality, so the null branch goes.
 */
function withoutNull(schema: JsonSchema.JsonSchema): JsonSchema.JsonSchema {
	if (!Array.isArray(schema.anyOf)) return schema;
	const { anyOf, ...rest } = schema;
	const branches = anyOf.filter(
		(branch) => !(Predicate.isObject(branch) && branch.type === "null"),
	);
	const [only] = branches;
	return branches.length === 1 && Predicate.isObject(only)
		? { ...rest, ...only }
		: { ...rest, anyOf: branches };
}

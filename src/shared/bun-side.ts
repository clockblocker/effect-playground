// Contracts for the operations the BFF serves itself (ReadFile and SearchFile).
// Both reuse FileName directly from C++-generated CustomCat so cpp/domain/protocol/names.hpp
// remains the single source of truth for file-name rules across all four operations.

import { Schema } from "effect";
import { CustomCat } from "./generated/generated.ts";
import { failureOf, InvalidRequestOf, issueOf } from "./helpers/procedure.ts";

const FileName = CustomCat.Request.fields.inputFile;

export namespace ReadFile {
	export const Request = Schema.Struct({
		name: FileName,
	});
	export interface Request extends Schema.Schema.Type<typeof Request> {}

	export const Success = Schema.Struct({
		contents: Schema.String,
	});
	export interface Success extends Schema.Schema.Type<typeof Success> {}

	export class IoFailed extends Schema.TaggedError<IoFailed>()("IoFailed", {
		message: Schema.String,
	}) {}

	export const RequestShape = Schema.Struct({
		name: Schema.String,
	});
	export interface RequestShape
		extends Schema.Schema.Type<typeof RequestShape> {}

	export const Path = Schema.Union([
		Schema.Tuple([Schema.Literal("name")]),
		Schema.Tuple([]),
	]);
	export type Path = typeof Path.Type;

	export const Issue = issueOf(Path);
	export interface Issue extends Schema.Schema.Type<typeof Issue> {}

	export class InvalidRequest extends InvalidRequestOf<InvalidRequest>()(
		Issue,
	) {}

	export const Failure = failureOf(InvalidRequest, [IoFailed] as const);
	export type Failure = typeof Failure.Type;
}

export namespace SearchFile {
	export const Request = Schema.Struct({
		name: FileName,
		query: Schema.String.check(Schema.isMinLength(1)),
	});
	export interface Request extends Schema.Schema.Type<typeof Request> {}

	export const Success = Schema.Struct({
		matches: Schema.Array(
			Schema.Struct({
				line: Schema.Int,
				text: Schema.String,
			}),
		),
	});
	export interface Success extends Schema.Schema.Type<typeof Success> {}

	export class IoFailed extends Schema.TaggedError<IoFailed>()("IoFailed", {
		message: Schema.String,
	}) {}

	export const RequestShape = Schema.Struct({
		name: Schema.String,
		query: Schema.String,
	});
	export interface RequestShape
		extends Schema.Schema.Type<typeof RequestShape> {}

	export const Path = Schema.Union([
		Schema.Tuple([Schema.Literal("name")]),
		Schema.Tuple([Schema.Literal("query")]),
		Schema.Tuple([]),
	]);
	export type Path = typeof Path.Type;

	export const Issue = issueOf(Path);
	export interface Issue extends Schema.Schema.Type<typeof Issue> {}

	export class InvalidRequest extends InvalidRequestOf<InvalidRequest>()(
		Issue,
	) {}

	export const Failure = failureOf(InvalidRequest, [IoFailed] as const);
	export type Failure = typeof Failure.Type;
}

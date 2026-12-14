/*
Generated
- from: cpp/domain/protocol/custom_wc.hpp
- by: scripts/generate.ts
*/

import { Schema } from "effect";
import { failureOf, InvalidRequestOf, issueOf } from "../helpers/procedure.ts";

/** Generated from [cpp/domain/protocol/custom_wc.hpp](../../../cpp/domain/protocol/custom_wc.hpp) by [scripts/generate.ts](../../../scripts/generate.ts). */
export namespace CustomWc {
	export const Request = Schema.Struct({
		file: Schema.String.check(Schema.isMinCodePoints(5))
			.check(Schema.isMaxCodePoints(25))
			.check(Schema.isPattern(/^(?!\.\.?$)[^/\\]*$/u))
			.check(Schema.isPattern(/^.+\.txt$/u)),
	});
	export interface Request extends Schema.Schema.Type<typeof Request> {}

	export const Success = Schema.Struct({
		lines: Schema.Int,
		words: Schema.Int,
		bytes: Schema.Int,
	});
	export interface Success extends Schema.Schema.Type<typeof Success> {}

	export class IoFailed extends Schema.TaggedError<IoFailed>()("IoFailed", {
		message: Schema.String,
	}) {}

	export const RequestShape = Schema.Struct({
		file: Schema.String,
	});
	export interface RequestShape
		extends Schema.Schema.Type<typeof RequestShape> {}

	export const Path = Schema.Union([
		Schema.Tuple([Schema.Literal("file")]),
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

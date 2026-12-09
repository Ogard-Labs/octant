import { describe, expect, it } from "vitest";
import { unsupportedSchemaKeywords, validateJsonAgainstSchema } from "./jsonSchemaValidation";

describe("unsupportedSchemaKeywords", () => {
  it("names every schema keyword the check would ignore, and no property name", () => {
    const schema = {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      title: "Result",
      description: "A step result",
      type: "object",
      required: ["pattern", "items"],
      additionalProperties: false,
      patternProperties: { "^x": { type: "string" } },
      properties: {
        // Properties named like keywords are data, not keywords.
        pattern: { type: "string", pattern: "^[a-z]+$" },
        items: { type: "array", items: [{ type: "string" }], uniqueItems: true },
        format: { type: "string", format: "email", default: "a@b" },
        nested: {
          type: "object",
          additionalProperties: { type: "decimal" },
        },
        list: { type: "array", items: { type: "object", if: { type: "object" } } },
        either: {
          anyOf: [{ type: "string", multipleOf: 2 }, { not: { type: "null" } }],
          oneOf: [{ type: "number", exclusiveMinimum: 0 }],
        },
      },
      allOf: [{ type: "object" }],
      $ref: "#/definitions/x",
    };
    expect(unsupportedSchemaKeywords(schema)).toEqual([
      "$ref",
      "allOf",
      "exclusiveMinimum",
      "format",
      "if",
      "items",
      "multipleOf",
      "not",
      "pattern",
      "patternProperties",
      "type",
      "uniqueItems",
    ]);
  });

  it("names a keyword whose value the check would not apply as written", () => {
    expect(unsupportedSchemaKeywords({ type: "object", properties: { secret: false } })).toEqual([
      "properties",
    ]);
    expect(unsupportedSchemaKeywords({ type: "array", items: false })).toEqual(["items"]);
    expect(unsupportedSchemaKeywords({ type: "object", required: "name" })).toEqual(["required"]);
    expect(unsupportedSchemaKeywords({ type: "number", minimum: "5" })).toEqual(["minimum"]);
    expect(unsupportedSchemaKeywords({ type: "object", additionalProperties: "no" })).toEqual([
      "additionalProperties",
    ]);
    expect(unsupportedSchemaKeywords({ type: [] })).toEqual(["type"]);
    expect(unsupportedSchemaKeywords({ type: "string", maxLength: 1.5 })).toEqual(["maxLength"]);
    expect(unsupportedSchemaKeywords({ anyOf: [true] })).toEqual(["anyOf"]);
    // The same values written as the check reads them pass.
    expect(
      unsupportedSchemaKeywords({
        type: ["object", "null"],
        required: ["name"],
        properties: { name: { type: "string", minLength: 1 } },
        additionalProperties: false,
        anyOf: [{ required: ["name"] }],
      }),
    ).toEqual([]);
  });

  it("reports nothing for a schema made only of checked keywords and annotations", () => {
    expect(
      unsupportedSchemaKeywords({
        type: ["object", "null"],
        required: ["a"],
        properties: {
          a: { type: "integer", minimum: 0, maximum: 9, examples: [1], $comment: "count" },
          b: { enum: ["x", "y"] },
          c: { const: 1 },
          d: { type: "string", minLength: 1, maxLength: 4 },
          e: { type: "array", minItems: 0, maxItems: 2, items: { type: "boolean" } },
        },
      }),
    ).toEqual([]);
  });

  it("still validates values as before", () => {
    expect(validateJsonAgainstSchema({ a: 1 }, { type: "object", required: ["a"] })).toEqual({
      ok: true,
    });
    expect(validateJsonAgainstSchema({}, { type: "object", required: ["a"] }).ok).toBe(false);
  });
});

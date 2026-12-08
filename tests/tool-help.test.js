import { expect, test } from "@jest/globals";
import { describeTools } from "../src/tool-help.js";

const schema = { type: "object", properties: { id: { type: "string" } }, required: ["id"] };
const definitions = { lookup: { input: schema } };
const valid = { description: "Read a record.", parameters: { id: "Record identity." } };

test.each([
  [{}, "Missing tool help: lookup"],
  [{ lookup: { ...valid, description: " " } }, "Missing tool help: lookup"],
  [{ lookup: { description: valid.description } }, "Missing parameter help: lookup.id"],
  [{ lookup: { ...valid, parameters: { id: "  " } } }, "Missing parameter help: lookup.id"],
  [{ lookup: { ...valid, parameters: { ...valid.parameters, removed: "Old field" } } }, "Unknown parameter help for lookup: removed"],
  [{ lookup: valid, old: valid }, "Unknown tool help: old"]
])("detects mismatched help %#", (help, message) => {
  expect(() => describeTools(definitions, help)).toThrow(message);
});

test("help does not mutate shared schemas or change required fields", () => {
  const tools = describeTools({ ...definitions, other: { input: schema } }, {
    lookup: valid, other: { description: "Read another record.", parameters: { id: "A different identity." } }
  });
  expect(tools.lookup.input.properties.id.description).toBe(valid.parameters.id);
  expect(tools.other.input.properties.id.description).toBe("A different identity.");
  expect(tools.lookup.input.required).toEqual(["id"]);
  expect(schema.properties.id).toEqual({ type: "string" });
});

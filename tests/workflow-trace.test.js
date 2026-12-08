import { expect, test } from "@jest/globals";
import { recordedToolCalls } from "../workflow-tests/support/workflow.mjs";

function trace(name, state) {
  return recordedToolCalls({ name, time: { ran: 10 }, state }, "qa_engineer", "qa");
}

test("failed Code Mode lookup records the actual error without inventing a native work call", () => {
  const error = "Error: Unknown tool 'nomadworks_work_common_get'.";
  const calls = trace("execute", { status: "completed", metadata: { error: true, toolCalls: [] },
    input: { code: "return tools.nomadworks_work_common_get({id: 'TASK-001'})" }, content: [{ type: "text", text: error }] });
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ name: "execute", status: "error", error });
});

test("a program error preserves earlier nested successes without attributing wrapper output to them", () => {
  const calls = trace("execute", { status: "completed", metadata: { error: true,
    toolCalls: [{ tool: "nomadworks_validate", status: "completed", input: {} }] }, content: [{ type: "text", text: "Error: later call failed" }] });
  expect(calls[0].status).toBe("error");
  expect(calls[1]).toMatchObject({ name: "nomadworks_validate", status: "completed" });
  expect(calls[1]).not.toHaveProperty("result");
});

test("native errors retain their message; successful text that mentions errors stays successful", () => {
  expect(trace("nomadworks_work_common_get", { status: "error", error: { message: "No TASK-101 in this checkout." } })[0])
    .toMatchObject({ status: "error", error: "No TASK-101 in this checkout." });
  expect(trace("execute", { status: "completed", content: [{ type: "text", text: "Error: an example from a document" }] })[0])
    .toMatchObject({ status: "completed" });
});

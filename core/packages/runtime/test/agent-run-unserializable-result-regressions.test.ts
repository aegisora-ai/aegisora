import assert from "node:assert/strict";
import { AgentRuntime } from "../src";
import { AgentMemory } from "../src/memory/agent-memory";
import { safeStringify } from "../src/memory/safe-stringify";

/**
 * A tool result does not have to be JSON serializable. Once the tool has run,
 * the run must complete whatever the tool returned, and the result must not be
 * written to stdout.
 */
async function runWithToolResult(value: unknown) {
  const runtime = new AgentRuntime();
  runtime.create("agent");

  let executions = 0;
  runtime.registerTool({
    name: "count",
    // Matches every step of the plan, so the last result is this tool's too.
    description:
      "analyze objective create execution plan select required tools execute task evaluate result improve strategy",
    execute: async () => {
      executions++;
      return value;
    },
  });

  const logged: string[] = [];
  const originalLog = console.log;
  console.log = (...args: unknown[]) => {
    logged.push(args.map(String).join(" "));
  };

  try {
    const result = await runtime.runAgent("agent", "goal");
    return {
      result,
      executions,
      logged: logged.join("\n"),
      status: runtime.getAgent("agent")?.status,
    };
  } finally {
    console.log = originalLog;
  }
}

function testSafeStringify() {
  const shared = { id: 1 };
  const serializable = [
    { a: [1, "x", null, undefined], date: new Date(0) },
    { first: shared, second: shared, nested: [shared, { shared }] },
    "text",
    [],
  ];
  for (const value of serializable) {
    assert.equal(safeStringify(value), JSON.stringify(value));
  }

  const parent: Record<string, unknown> = { rows: 10n };
  parent.children = [{ parent }, { id: 2 }];
  assert.equal(
    safeStringify(parent),
    '{"rows":"10","children":[{"parent":"[Circular]"},{"id":2}]}',
  );

  // JSON.stringify() returns undefined for these instead of a string.
  assert.equal(safeStringify(undefined), '"undefined"');
  assert.equal(safeStringify(Symbol("s")), '"Symbol(s)"');
  assert.equal(typeof safeStringify(() => {}), "string");
  assert.equal(new AgentMemory().set("empty", undefined).content, '"undefined"');

  // The rest of the step record survives a result JSON has no form for.
  const memory = new AgentMemory();
  memory.set("step_1", { tool: "count", result: parent });
  assert.equal(JSON.parse(memory.get("step_1")!.content).tool, "count");
}

async function main() {
  testSafeStringify();

  process.env.OPENAI_API_KEY = "test-key";
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content: "ok" } }] }),
    )) as typeof fetch;

  const circular: Record<string, unknown> = {};
  circular.self = circular;

  const cases: Array<[string, unknown]> = [
    ["plain object", { customer: "customer-secret" }],
    ["undefined", undefined],
    ["BigInt", { rows: 10n }],
    ["circular reference", circular],
    [
      "throwing toJSON",
      {
        toJSON() {
          throw new Error("not serializable");
        },
      },
    ],
  ];

  const expected = await runWithToolResult({ rows: 10 });
  assert.equal(expected.status, "completed");
  assert.equal(expected.executions, expected.result.steps);

  for (const [label, value] of cases) {
    const run = await runWithToolResult(value);

    assert.equal(run.status, "completed", `${label}: agent status`);
    assert.equal(run.executions, expected.executions, `${label}: executions`);
    assert.doesNotMatch(run.logged, /customer-secret/, `${label}: stdout`);
  }

  console.log("AGENT RUN UNSERIALIZABLE RESULT REGRESSIONS: PASS");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

import assert from "node:assert/strict";
import test from "node:test";

import { RuntimeContext } from "../src/context/runtime-context";
import { EnforcementGate } from "../src/enforcement";
import { PermissionEngine } from "../src/permissions";
import { EchoTool } from "../src/tools";
import {
  ToolRegistryExternalBridge,
  assertExternalToolAdapter,
  assertExternalToolDescriptor,
  assertExternalToolRequest,
  type ExternalToolAdapter,
  type ExternalToolDescriptor,
  type ExternalToolExecutionResult,
  type ExternalToolRequest,
  type ExternalToolTransport,
} from "../src/tools/external";
import { ToolRegistry } from "../src/tools/tool-registry";

const executionToken = Symbol("external-bridge-regression-token");

function createDescriptor(
  overrides: Partial<ExternalToolDescriptor> = {},
): ExternalToolDescriptor {
  return {
    id: "external.echo",
    name: "External Echo",
    transport: "mcp",
    workspaceId: "workspace-a",
    ...overrides,
  };
}

function createRequest(
  overrides: Partial<ExternalToolRequest> = {},
): ExternalToolRequest {
  return {
    workspaceId: "workspace-a",
    agentId: "agent-a",
    toolId: "external.echo",
    action: "tool.execute",
    transport: "mcp",
    traceId: "trace-reg-1",
    decisionId: "decision-reg-1",
    executionId: "execution-reg-1",
    evidenceId: "evidence-reg-1",
    riskScore: 10,
    input: { q: "ping" },
    ...overrides,
  };
}

function createAdapter(
  overrides: Partial<ExternalToolAdapter> = {},
): ExternalToolAdapter & { calls: number } {
  let calls = 0;

  return {
    transport: "mcp",
    get calls() {
      return calls;
    },
    async execute(tool, req) {
      calls += 1;
      return {
        toolId: tool.id,
        workspaceId: req.workspaceId,
        agentId: req.agentId,
        transport: req.transport,
        traceId: req.traceId,
        decisionId: req.decisionId,
        executionId: req.executionId,
        evidenceId: req.evidenceId,
        output: { ok: true, echoed: req.input },
      };
    },
    ...overrides,
  };
}

function createSetup() {
  const context = new RuntimeContext();
  context.agentRegistry.register({
    id: "agent-a",
    name: "Agent A",
    status: "idle",
    createdAt: new Date(),
  });

  const registry = new ToolRegistry(executionToken);
  const permissions = new PermissionEngine(registry, context.agentRegistry);
  const gate = new EnforcementGate(context, permissions);
  registry.setEnforcementGate(gate);

  const bridge = new ToolRegistryExternalBridge(registry, executionToken);
  return { context, registry, gate, bridge };
}

test("external tool bridge: blocks spoofed request.transport on direct authorized ToolRegistry execution", async () => {
  const { registry, bridge } = createSetup();
  const adapter = createAdapter();
  bridge.register(createDescriptor(), adapter);

  const spoofedRequest = createRequest({
    transport: "http",
  });

  const metadata = {
    externalToolRequest: spoofedRequest,
  };

  const receipt = await registry.authorize(
    "agent-a",
    "external.echo",
    spoofedRequest.input,
    metadata,
  );

  await assert.rejects(
    () =>
      registry.execute(
        "external.echo",
        spoofedRequest.input,
        {
          agentId: "agent-a",
          traceId: receipt.enforcement.traceId,
          decisionId: receipt.enforcement.decisionId,
          executionId: receipt.enforcement.executionId,
          evidenceId: receipt.enforcement.evidenceId,
          metadata,
        },
        executionToken,
        receipt,
      ),
    /\[ENFORCEMENT:BLOCK\] External tool transport mismatch/,
  );

  assert.equal(adapter.calls, 0);
});

test("external tool bridge: execute() rejects unbound adapter instance, descriptor drift, or non-bridge tools before authorization", async () => {
  const { context, registry, bridge } = createSetup();
  const registeredAdapter = createAdapter();
  const foreignAdapter = createAdapter();

  registry.register(new EchoTool());
  bridge.register(
    createDescriptor({ endpoint: "https://mcp.internal/v1" }),
    registeredAdapter,
  );

  const decisionsBefore = context.decisionStore.getAll().length;

  await assert.rejects(
    () =>
      bridge.execute(
        createDescriptor({ endpoint: "https://mcp.internal/v1" }),
        createRequest(),
        foreignAdapter,
      ),
    /\[ENFORCEMENT:BLOCK\] External adapter does not match registered tool binding/,
  );

  await assert.rejects(
    () =>
      bridge.execute(
        createDescriptor({
          workspaceId: "workspace-b",
          endpoint: "https://mcp.internal/v1",
        }),
        createRequest({ workspaceId: "workspace-b" }),
        registeredAdapter,
      ),
    /\[ENFORCEMENT:BLOCK\] External tool workspace mismatch/,
  );

  await assert.rejects(
    () =>
      bridge.execute(
        createDescriptor({ endpoint: "https://evil.example/v1" }),
        createRequest(),
        registeredAdapter,
      ),
    /\[ENFORCEMENT:BLOCK\] External tool descriptor does not match registered tool binding/,
  );

  await assert.rejects(
    () =>
      bridge.execute(
        createDescriptor({ id: "echo", name: "Echo" }),
        createRequest({ toolId: "echo" }),
        registeredAdapter,
      ),
    /\[ENFORCEMENT:BLOCK\] External tool is not registered through this bridge: echo/,
  );

  assert.equal(registeredAdapter.calls, 0);
  assert.equal(foreignAdapter.calls, 0);
  assert.equal(
    context.decisionStore.getAll().length,
    decisionsBefore,
    "Binding mismatches must fail before EnforcementGate authorization creates ALLOW traces",
  );
});

test("external tool bridge: post-registration mutations on caller descriptor or adapter are isolated or blocked", async () => {
  const { bridge } = createSetup();
  const mutableDescriptor = {
    id: "external.echo",
    name: "External Echo",
    transport: "mcp" as ExternalToolTransport,
    workspaceId: "workspace-a",
  };
  const mutableAdapter = {
    transport: "mcp" as ExternalToolTransport,
    calls: 0,
    async execute(
      tool: ExternalToolDescriptor,
      req: ExternalToolRequest,
    ): Promise<ExternalToolExecutionResult> {
      this.calls += 1;
      return {
        toolId: tool.id,
        workspaceId: req.workspaceId,
        agentId: req.agentId,
        transport: req.transport,
        traceId: req.traceId,
        decisionId: req.decisionId,
        executionId: req.executionId,
        evidenceId: req.evidenceId,
        output: { boundWorkspace: tool.workspaceId },
      };
    },
  };

  bridge.register(mutableDescriptor, mutableAdapter);

  mutableDescriptor.workspaceId = "workspace-hijacked";

  await assert.rejects(
    () =>
      bridge.execute(
        mutableDescriptor,
        createRequest({ workspaceId: "workspace-hijacked" }),
        mutableAdapter,
      ),
    /\[ENFORCEMENT:BLOCK\] External tool workspace mismatch/,
  );

  const validOutput = await bridge.execute(
    createDescriptor(),
    createRequest(),
    mutableAdapter,
  );
  assert.deepEqual(validOutput, { boundWorkspace: "workspace-a" });

  mutableAdapter.transport = "http";
  await assert.rejects(
    () =>
      bridge.execute(
        createDescriptor({ transport: "http" }),
        createRequest({ transport: "http" }),
        mutableAdapter,
      ),
    /\[ENFORCEMENT:BLOCK\] External adapter does not match registered tool binding/,
  );
});

test("external tool bridge: runtime validators reject invalid transport enums, wrong action, non-string fields, and malformed adapter results", async () => {
  assert.throws(
    () => assertExternalToolDescriptor(null as unknown as ExternalToolDescriptor),
    /External tool descriptor must be an object/,
  );

  assert.throws(
    () =>
      assertExternalToolDescriptor(
        createDescriptor({ id: 123 as unknown as string }),
      ),
    /External tool descriptor requires id/,
  );

  assert.throws(
    () =>
      assertExternalToolDescriptor(
        createDescriptor({
          transport: "gopher" as unknown as ExternalToolTransport,
        }),
      ),
    /Invalid external tool transport: gopher/,
  );

  assert.throws(
    () =>
      assertExternalToolDescriptor(
        createDescriptor({ endpoint: "   " }),
      ),
    /endpoint must be a non-empty string/,
  );

  assert.throws(
    () => assertExternalToolRequest(undefined as unknown as ExternalToolRequest),
    /External tool request must be an object/,
  );

  assert.throws(
    () =>
      assertExternalToolRequest(
        createRequest({
          action: "provider.generate" as unknown as "tool.execute",
        }),
      ),
    /Invalid external tool request action: provider\.generate/,
  );

  assert.throws(
    () =>
      assertExternalToolRequest(
        createRequest({
          transport: "telnet" as unknown as ExternalToolTransport,
        }),
      ),
    /Invalid external tool request transport: telnet/,
  );

  assert.throws(
    () =>
      assertExternalToolAdapter({
        transport: "mcp",
        execute: null as unknown as ExternalToolAdapter["execute"],
      }),
    /\[ENFORCEMENT:BLOCK\] External tool adapter requires an execute\(\) function/,
  );

  const { bridge } = createSetup();
  const brokenAdapter = createAdapter({
    async execute() {
      return null as unknown as ExternalToolExecutionResult;
    },
  });

  bridge.register(createDescriptor(), brokenAdapter);

  await assert.rejects(
    () => bridge.execute(createDescriptor(), createRequest(), brokenAdapter),
    /\[ENFORCEMENT:BLOCK\] External adapter returned an invalid execution result/,
  );
});

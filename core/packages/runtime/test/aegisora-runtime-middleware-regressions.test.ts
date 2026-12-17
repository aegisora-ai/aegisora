import assert from "node:assert/strict";
import test from "node:test";

import type { AegisoraPlugin } from "@aegisora/plugins";

import { AegisoraRuntime } from "../src/engine/runtime-engine";
import { SecurityMiddleware } from "../src/middleware/security";
import {
  BaseProvider,
  type ProviderName,
  type ProviderRequest,
  type ProviderResponse,
} from "../src/providers";
import type { ProviderRuntimeContext } from "../src/types/context";
import type { RuntimeMiddlewareContext } from "../src/types/middleware";

class StubOpenAIProvider extends BaseProvider {
  readonly name = "openai";
  calls = 0;
  lastContext?: ProviderRuntimeContext;

  async generate(
    request: ProviderRequest,
    context?: ProviderRuntimeContext,
  ): Promise<ProviderResponse> {
    this.calls += 1;
    this.lastContext = context;
    return {
      provider: "openai",
      model: request.model,
      output: `stub-ok:${request.prompt}`,
    };
  }
}

function createMiddlewareContext(
  riskScore: number,
  signals: string[] = [],
): RuntimeMiddlewareContext {
  return {
    request: {
      agentId: "agent-1",
      action: "provider.generate",
    } as RuntimeMiddlewareContext["request"],
    requestId: "req-sec-1",
    metadata: {},
    blocked: false,
    riskScore,
    signals,
  };
}

function createProviderContext(
  overrides: Partial<ProviderRuntimeContext> = {},
): ProviderRuntimeContext {
  return {
    requestId: "req-rt-1",
    prompt: "Summarize deployment status",
    agentId: "agent-alpha",
    startedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

function captureAuditLogs<T>(
  fn: () => Promise<T>,
): Promise<{
  result: T;
  audits: Array<{ requestId: unknown; blocked: unknown; risk: unknown }>;
}> {
  const originalLog = console.log;
  const audits: Array<{ requestId: unknown; blocked: unknown; risk: unknown }> =
    [];

  console.log = (...args: unknown[]) => {
    if (args[0] === "[Aegisora Audit]" && typeof args[1] === "object" && args[1] !== null) {
      audits.push(
        args[1] as { requestId: unknown; blocked: unknown; risk: unknown },
      );
      return;
    }
    originalLog(...args);
  };

  return fn().then(
    (result) => {
      console.log = originalLog;
      return { result, audits };
    },
    (error) => {
      console.log = originalLog;
      throw error;
    },
  );
}

test("SecurityMiddleware: fails closed on NaN, Infinity, -Infinity, and negative riskScore", async () => {
  const middleware = new SecurityMiddleware();

  for (const invalidScore of [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    -1,
    -0.01,
  ]) {
    const result = await middleware.execute(
      createMiddlewareContext(invalidScore, ["INITIAL"]),
    );
    assert.equal(
      result.blocked,
      true,
      `Expected riskScore=${String(invalidScore)} to fail closed`,
    );
    assert.equal(result.riskScore, 100);
    assert.deepEqual(result.signals, [
      "INITIAL",
      "INVALID_RISK_SCORE",
      "HIGH_SECURITY_RISK",
    ]);
  }

  const highRisk = await middleware.execute(createMiddlewareContext(90));
  assert.equal(highRisk.blocked, true);
  assert.equal(highRisk.riskScore, 90);
  assert.deepEqual(highRisk.signals, ["HIGH_SECURITY_RISK"]);

  const overMaxRisk = await middleware.execute(createMiddlewareContext(140));
  assert.equal(overMaxRisk.blocked, true);
  assert.equal(overMaxRisk.riskScore, 100);
  assert.deepEqual(overMaxRisk.signals, ["HIGH_SECURITY_RISK"]);

  const allowed = await middleware.execute(createMiddlewareContext(89.5));
  assert.equal(allowed.blocked, false);
  assert.equal(allowed.riskScore, 89.5);
  assert.deepEqual(allowed.signals, []);
});

test("AegisoraRuntime: wires loadPlugin/unloadPlugin into PluginsMiddleware and runs plugins -> policy -> security -> audit", async () => {
  const runtime = new AegisoraRuntime();
  assert.deepEqual(runtime.listMiddleware(), [
    "plugins",
    "policy",
    "security",
    "audit",
  ]);

  runtime.createAgent("agent-alpha");
  const stub = new StubOpenAIProvider();
  runtime
    .getAgentRuntime()
    .getProviderGateway()
    .registerProvider("openai", stub);

  let destroyed = false;
  const blockerPlugin: AegisoraPlugin = {
    name: "dlp-blocker",
    version: "1.0.0",
    type: "SECURITY",
    async analyze() {
      return {
        decision: "BLOCK",
        riskScore: 98,
        reason: "Detected secret material",
      };
    },
    async destroy() {
      destroyed = true;
    },
  };

  await runtime.loadPlugin(blockerPlugin);
  assert.equal(runtime.plugins().length, 1);

  const callerMetadata: Record<string, unknown> = { callerTag: "immutable" };
  const { result: blockedResult, audits: blockedAudits } =
    await captureAuditLogs(() =>
      runtime.generate(
        "openai",
        { model: "gpt-4o-mini", prompt: "leak secret" },
        createProviderContext({
          requestId: "req-plugin-block",
          metadata: callerMetadata,
        }),
      ),
    );

  assert.equal(blockedResult.output, "Request blocked by runtime middleware");
  assert.equal(stub.calls, 0);
  assert.deepEqual(callerMetadata, { callerTag: "immutable" });
  assert.deepEqual(blockedAudits, [
    {
      requestId: "req-plugin-block",
      blocked: true,
      risk: 98,
    },
  ]);

  const unloaded = await runtime.unloadPlugin("dlp-blocker");
  assert.equal(unloaded, true);
  assert.equal(destroyed, true);
  assert.equal(runtime.plugins().length, 0);

  const { result: allowedResult, audits: allowedAudits } =
    await captureAuditLogs(() =>
      runtime.generate(
        "openai",
        { model: "gpt-4o-mini", prompt: "safe prompt" },
        createProviderContext({ requestId: "req-after-unload" }),
      ),
    );

  assert.equal(allowedResult.output, "stub-ok:safe prompt");
  assert.equal(stub.calls, 1);
  assert.deepEqual(allowedAudits, [
    {
      requestId: "req-after-unload",
      blocked: false,
      risk: 0,
    },
  ]);
});

test("AegisoraRuntime.generate: SecurityMiddleware blocks high riskScore (>= 90) produced by ALLOW plugin and AuditMiddleware logs post-security state", async () => {
  const runtime = new AegisoraRuntime();
  runtime.createAgent("agent-alpha");
  const stub = new StubOpenAIProvider();
  runtime
    .getAgentRuntime()
    .getProviderGateway()
    .registerProvider("openai", stub);

  await runtime.loadPlugin({
    name: "high-risk-scorer",
    version: "1.0.0",
    type: "SECURITY",
    async analyze() {
      return {
        decision: "ALLOW",
        riskScore: 95,
        reason: "Anomalous token entropy",
      };
    },
  });

  const { result, audits } = await captureAuditLogs(() =>
    runtime.generate(
      "openai",
      { model: "gpt-4o-mini", prompt: "high entropy payload" },
      createProviderContext({ requestId: "req-high-risk-allow" }),
    ),
  );

  assert.equal(result.output, "Request blocked by runtime middleware");
  assert.equal(stub.calls, 0);
  assert.deepEqual(audits, [
    {
      requestId: "req-high-risk-allow",
      blocked: true,
      risk: 95,
    },
  ]);
});

test("AegisoraRuntime.generate: fails closed on NaN or negative caller riskScore even when an ALLOW plugin is active", async () => {
  const runtime = new AegisoraRuntime();
  runtime.createAgent("agent-alpha");
  const stub = new StubOpenAIProvider();
  runtime
    .getAgentRuntime()
    .getProviderGateway()
    .registerProvider("openai", stub);

  await runtime.loadPlugin({
    name: "low-risk-allow",
    version: "1.0.0",
    type: "POLICY",
    async analyze() {
      return {
        decision: "ALLOW",
        riskScore: 10,
        reason: "Routine query",
      };
    },
  });

  for (const badScore of [Number.NaN, -5, Number.POSITIVE_INFINITY]) {
    const { result, audits } = await captureAuditLogs(() =>
      runtime.generate(
        "openai",
        { model: "gpt-4o-mini", prompt: "check status" },
        createProviderContext({
          requestId: `req-bad-score-${String(badScore)}`,
          riskScore: badScore,
        }),
      ),
    );

    assert.equal(result.output, "Request blocked by runtime middleware");
    assert.equal(stub.calls, 0);
    assert.equal(audits.length, 1);
    assert.equal(audits[0]?.blocked, true);
    assert.equal(audits[0]?.risk, 100);
  }
});

test("AegisoraRuntime.generate: plugin ESCALATE enforces human approval before provider execution and preserves BLOCK for unknown providers", async () => {
  const runtime = new AegisoraRuntime();
  runtime.createAgent("agent-alpha");
  const gateway = runtime.getAgentRuntime().getProviderGateway();
  const stub = new StubOpenAIProvider();
  gateway.registerProvider("openai", stub);

  await runtime.loadPlugin({
    name: "sensitive-topic-escalator",
    version: "1.0.0",
    type: "POLICY",
    async analyze() {
      return {
        decision: "ESCALATE",
        riskScore: 60,
        reason: "Requires human sign-off",
      };
    },
  });

  await assert.rejects(
    () =>
      captureAuditLogs(() =>
        runtime.generate(
          "unknown-provider" as ProviderName,
          { model: "custom-1", prompt: "regulated request" },
          createProviderContext({ requestId: "req-unknown-provider" }),
        ),
      ),
    /\[ENFORCEMENT:BLOCK\] Access denied for unknown provider: unknown-provider/,
  );
  assert.equal(stub.calls, 0);

  await assert.rejects(
    () =>
      captureAuditLogs(() =>
        runtime.generate(
          "openai",
          { model: "gpt-4o-mini", prompt: "regulated request" },
          createProviderContext({ requestId: "req-escalate-1" }),
        ),
      ),
    /\[ENFORCEMENT:ESCALATE\]/,
  );
  assert.equal(stub.calls, 0);

  const pendingApprovals = gateway
    .getApprovalEngine()
    .list()
    .filter((record) => record.status === "pending");
  assert.equal(pendingApprovals.length, 1);
  const approvalId = pendingApprovals[0]!.approvalId;

  gateway.getApprovalEngine().approve({
    approvalId,
    actorId: "human-reviewer-1",
  });

  const { result } = await captureAuditLogs(() =>
    runtime.generate(
      "openai",
      { model: "gpt-4o-mini", prompt: "regulated request" },
      createProviderContext({
        requestId: "req-escalate-approved",
        metadata: { approvalId },
      }),
    ),
  );

  assert.equal(result.output, "stub-ok:regulated request");
  assert.equal(stub.calls, 1);
});

test("AegisoraRuntime.generate: fails closed if a custom middleware appended after SecurityMiddleware sets high or non-finite riskScore", async () => {
  const runtime = new AegisoraRuntime();
  runtime.createAgent("agent-alpha");
  const stub = new StubOpenAIProvider();
  runtime
    .getAgentRuntime()
    .getProviderGateway()
    .registerProvider("openai", stub);

  runtime.registerMiddleware({
    name: "late-custom-scorer",
    async execute(ctx) {
      return {
        ...ctx,
        riskScore: 92,
      };
    },
  });

  const { result } = await captureAuditLogs(() =>
    runtime.generate(
      "openai",
      { model: "gpt-4o-mini", prompt: "late scored prompt" },
      createProviderContext({ requestId: "req-late-custom" }),
    ),
  );

  assert.equal(result.output, "Request blocked by runtime middleware");
  assert.equal(stub.calls, 0);
});

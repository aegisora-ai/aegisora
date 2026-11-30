import assert from "node:assert/strict";
import test from "node:test";

import { PolicyEngine } from "../src";
import type { PolicyContext, PolicyEvaluation, PolicyRule } from "../src";

test("matching rule produces expected BLOCK decision, reason, and risk score", async () => {
  const blockShellRule: PolicyRule = {
    name: "block-shell",
    evaluate(context) {
      if (context.action === "shell.exec") {
        return {
          decision: "BLOCK",
          reason: "Shell execution is prohibited",
          riskScore: 95,
        };
      }
      return null;
    },
  };

  const engine = new PolicyEngine([blockShellRule]);
  const evaluation = await engine.evaluate({
    agentId: "agent-1",
    action: "shell.exec",
    input: { command: "rm -rf /" },
  });

  assert.deepEqual(evaluation, {
    decision: "BLOCK",
    reason: "Shell execution is prohibited",
    riskScore: 95,
  });
});

test("matching rule can return ESCALATE decision with custom risk score", async () => {
  const escalateTransferRule: PolicyRule = {
    name: "escalate-wire-transfer",
    evaluate(context) {
      if (context.action === "payment.transfer") {
        return {
          decision: "ESCALATE",
          reason: "Human review required for payment transfer",
          riskScore: 60,
        };
      }
      return null;
    },
  };

  const engine = new PolicyEngine([escalateTransferRule]);
  const evaluation = await engine.evaluate({
    agentId: "finance-agent",
    action: "payment.transfer",
    input: { amount: 5000 },
  });

  assert.deepEqual(evaluation, {
    decision: "ESCALATE",
    reason: "Human review required for payment transfer",
    riskScore: 60,
  });
});

test("empty rule list defaults to ALLOW with zero risk score", async () => {
  // PolicyEngine defaults to ALLOW ("No policy violation detected", riskScore 0)
  // when no rule returns a PolicyEvaluation.
  const engine = new PolicyEngine();
  const evaluation = await engine.evaluate({
    agentId: "agent-1",
    action: "docs.read",
  });

  assert.deepEqual(evaluation, {
    decision: "ALLOW",
    reason: "No policy violation detected",
    riskScore: 0,
  });
});

test("when no rule matches, PolicyEngine defaults to ALLOW", async () => {
  const evaluatedRules: string[] = [];

  const nonMatchingRules: PolicyRule[] = [
    {
      name: "rule-a",
      evaluate() {
        evaluatedRules.push("rule-a");
        return null;
      },
    },
    {
      name: "rule-b",
      evaluate() {
        evaluatedRules.push("rule-b");
        return null;
      },
    },
  ];

  const engine = new PolicyEngine(nonMatchingRules);
  const evaluation = await engine.evaluate({
    agentId: "agent-1",
    action: "search.query",
    input: "aegisora",
  });

  assert.deepEqual(evaluatedRules, ["rule-a", "rule-b"]);
  assert.deepEqual(evaluation, {
    decision: "ALLOW",
    reason: "No policy violation detected",
    riskScore: 0,
  });
});

test("rules are evaluated in order and stop at the first matching rule", async () => {
  const callOrder: string[] = [];

  const firstRule: PolicyRule = {
    name: "first-rule",
    evaluate() {
      callOrder.push("first-rule");
      return {
        decision: "ESCALATE",
        reason: "Matched first rule",
        riskScore: 50,
      };
    },
  };

  const secondRule: PolicyRule = {
    name: "second-rule",
    evaluate() {
      callOrder.push("second-rule");
      return {
        decision: "BLOCK",
        reason: "Should not be reached",
        riskScore: 100,
      };
    },
  };

  const engine = new PolicyEngine([firstRule, secondRule]);
  const evaluation = await engine.evaluate({
    agentId: "agent-2",
    action: "email.send",
  });

  assert.deepEqual(callOrder, ["first-rule"]);
  assert.equal(evaluation.decision, "ESCALATE");
  assert.equal(evaluation.reason, "Matched first rule");
  assert.equal(evaluation.riskScore, 50);
});

test("evaluation falls through non-matching rules to the first matching rule", async () => {
  const callOrder: string[] = [];

  const rules: PolicyRule[] = [
    {
      name: "skip-rule",
      evaluate() {
        callOrder.push("skip-rule");
        return null;
      },
    },
    {
      name: "catch-rule",
      evaluate() {
        callOrder.push("catch-rule");
        return {
          decision: "BLOCK",
          reason: "Blocked by second rule",
          riskScore: 80,
        };
      },
    },
    {
      name: "trailing-rule",
      evaluate() {
        callOrder.push("trailing-rule");
        return {
          decision: "ALLOW",
          reason: "Should not be reached",
          riskScore: 0,
        };
      },
    },
  ];

  const engine = new PolicyEngine(rules);
  const evaluation = await engine.evaluate({
    agentId: "agent-3",
    action: "db.drop",
  });

  assert.deepEqual(callOrder, ["skip-rule", "catch-rule"]);
  assert.deepEqual(evaluation, {
    decision: "BLOCK",
    reason: "Blocked by second rule",
    riskScore: 80,
  });
});

test("PolicyRule receives the exact PolicyContext passed to evaluate", async () => {
  const observed: PolicyContext[] = [];
  const expectedEvaluation: PolicyEvaluation = {
    decision: "ALLOW",
    reason: "Explicitly allowed",
    riskScore: 5,
  };

  const inspectRule: PolicyRule = {
    name: "inspect-context",
    evaluate(context) {
      observed.push(context);
      return expectedEvaluation;
    },
  };

  const engine = new PolicyEngine([inspectRule]);
  const context: PolicyContext = {
    agentId: "agent-context",
    action: "tool.invoke",
    input: { tool: "calendar.list", limit: 10 },
  };

  const evaluation = await engine.evaluate(context);

  assert.equal(observed.length, 1);
  assert.deepEqual(observed[0], context);
  assert.deepEqual(evaluation, expectedEvaluation);
});

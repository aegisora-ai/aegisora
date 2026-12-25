import assert from "node:assert/strict";
import test from "node:test";

import {
  DeterministicDetectionEngine,
  DeterministicRiskEngine,
} from "../src/enterprise/risk";

import type {
  WorkspaceId,
} from "../src/enterprise/access";

const ws = (
  value: string,
): WorkspaceId =>
  value as WorkspaceId;

const detector =
  new DeterministicDetectionEngine();

const engine =
  new DeterministicRiskEngine(
    detector,
  );

test("sensitive data pattern ignores ordinary words containing credential names", () => {

  for (const word of [
    "manager",
    "secretary",
    "passwordless",
    "tokenizer",
    "nontoken",
    "tokenizer",
  ]) {

    const assessment =
      engine.assess({
        workspaceId: ws("workspace-a"),
        agentId: "agent-a",
        action: "email.send",
        payload: {
          to: word,
        },
        environment: "production",
        declaredTool: true,
      });

    assert.equal(
      assessment.signals.some(
        (signal) =>
          signal.type ===
          "sensitive_data",
      ),
      false,
      `unexpected sensitive_data signal for ${word}`,
    );

    assert.equal(
      assessment.score,
      10,
      `score for ${word}`,
    );

    assert.equal(
      assessment.recommendedDecision,
      "ALLOW",
      `decision for ${word}`,
    );
  }
});

test("sensitive data pattern requires boundaries in the action", () => {

  for (const action of [
    "secretary",
    "passwordless",
    "tokenizer",
    "nontoken",
    "tokenizer",
  ]) {

    const signals =
      detector.detect({
        workspaceId: ws("workspace-a"),
        agentId: "agent-a",
        action,
        declaredTool: true,
      });

    assert.equal(
      signals.some(
        (signal) =>
          signal.type ===
          "sensitive_data",
      ),
      false,
      `unexpected sensitive_data signal for action ${action}`,
    );
  }

  for (const action of [
    "secret",
    "password",
    "token",
    "api_key",
  ]) {

    const signals =
      detector.detect({
        workspaceId: ws("workspace-a"),
        agentId: "agent-a",
        action,
        declaredTool: true,
      });

    assert.equal(
      signals.some(
        (signal) =>
          signal.type ===
          "sensitive_data",
      ),
      true,
      `missing sensitive_data signal for action ${action}`,
    );
  }
});

test("sensitive data pattern still matches credential names with underscores and separators", () => {

  for (const value of [
    "client_secret",
    "db_password",
    "api_key",
    "api-key",
    "api key",
    "apikey",
    "token",
  ]) {

    const signals =
      detector.detect({
        workspaceId: ws("workspace-a"),
        agentId: "agent-a",
        action: "email.send",
        payload: {
          value,
        },
        declaredTool: true,
      });

    assert.equal(
      signals.some(
        (signal) =>
          signal.type ===
          "sensitive_data",
      ),
      true,
      `missing sensitive_data signal for ${value}`,
    );
  }
});

test("plural and camelCase credential names still trigger sensitive_data", () => {
  for (const name of [
    "secrets",
    "passwords",
    "api_keys",
    "tokens",
    "clientSecret",
    "userPassword",
    "accessToken",
    "apiKey",
    "APIKey",
    "userAPIKey",
  ]) {
    const signals = detector.detect({
      workspaceId: ws("workspace-a"),
      agentId: "agent-a",
      action: `read_${name}`,
      payload: { value: "redacted" },
      declaredTool: true,
    });
    assert.equal(
      signals.some((item) => item.type === "sensitive_data"),
      true,
      `expected sensitive_data for action ${name}`,
    );

    const payloadSignals = detector.detect({
      workspaceId: ws("workspace-a"),
      agentId: "agent-a",
      action: "inspect_record",
      payload: { [name]: "redacted" },
      declaredTool: true,
    });
    assert.equal(
      payloadSignals.some((item) => item.type === "sensitive_data"),
      true,
      `expected sensitive_data for payload key ${name}`,
    );
  }
});

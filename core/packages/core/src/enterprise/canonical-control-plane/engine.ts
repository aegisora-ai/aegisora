import { createHash } from "node:crypto";

import { resolveControlDecision } from "../control/decision";

import type {
  CanonicalExecutionControlPlaneInput,
  CanonicalExecutionDecision,
  CanonicalExecutionIntent,
  CanonicalExecutionIntentCurrentState,
  CanonicalExecutionIntentInput,
  CanonicalExecutionIntentVerification,
  CanonicalExecutionResourceType,
} from "./types";

const RESOURCE_TYPES: readonly CanonicalExecutionResourceType[] = [
  "tool",
  "provider",
  "agent",
  "code",
  "authority",
  "policy",
  "runtime",
];

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Converts supported values into a deterministic, type-tagged representation.
 * Accessors, symbols, functions, class instances, sparse arrays and cycles are
 * rejected so hashing never silently executes getters or drops hidden values.
 */
function canonicalize(
  value: unknown,
  seen: WeakSet<object> = new WeakSet<object>(),
): unknown {
  if (value === null) return ["null"];

  switch (typeof value) {
    case "undefined":
      return ["undefined"];
    case "string":
      return ["string", value];
    case "boolean":
      return ["boolean", value];
    case "number":
      if (Number.isNaN(value)) return ["number", "NaN"];
      if (value === Number.POSITIVE_INFINITY) return ["number", "+Infinity"];
      if (value === Number.NEGATIVE_INFINITY) return ["number", "-Infinity"];
      if (Object.is(value, -0)) return ["number", "-0"];
      return ["number", value];
    case "bigint":
      return ["bigint", value.toString()];
    case "symbol":
    case "function":
      throw new Error("Execution input contains an unsupported value type.");
    case "object":
      break;
    default:
      throw new Error("Execution input contains an unsupported value type.");
  }

  if (value instanceof Date) {
    const time = value.getTime();
    if (!Number.isFinite(time)) {
      throw new Error("Execution input contains an invalid Date.");
    }
    return ["date", value.toISOString()];
  }

  if (seen.has(value)) {
    throw new Error("Execution input contains a circular reference.");
  }

  seen.add(value);

  try {
    if (Array.isArray(value)) {
      const ownKeys = Reflect.ownKeys(value);
      for (const key of ownKeys) {
        if (key === "length") continue;
        if (typeof key !== "string" || !/^(0|[1-9]\d*)$/.test(key)) {
          throw new Error("Execution input arrays cannot contain custom or symbol properties.");
        }
        const index = Number(key);
        if (!Number.isSafeInteger(index) || index >= value.length) {
          throw new Error("Execution input array contains an invalid index.");
        }
      }

      const items: unknown[] = [];
      for (let index = 0; index < value.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
          throw new Error("Execution input arrays cannot be sparse or accessor-backed.");
        }
        items.push(canonicalize(descriptor.value, seen));
      }
      return ["array", items];
    }

    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error("Execution input must contain only plain objects, arrays and supported primitives.");
    }

    const keys = Reflect.ownKeys(value);
    if (keys.some((key) => typeof key !== "string")) {
      throw new Error("Execution input objects cannot contain symbol keys.");
    }

    const entries: Array<[string, unknown]> = [];
    for (const key of (keys as string[]).sort((a, b) => a.localeCompare(b))) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
        throw new Error("Execution input objects cannot contain non-enumerable or accessor-backed properties.");
      }
      entries.push([key, canonicalize(descriptor.value, seen)]);
    }

    return ["object", entries];
  } finally {
    seen.delete(value);
  }
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function assertIdentifier(value: string, field: string): string {
  if (typeof value !== "string" || value.length === 0 || value.trim().length === 0) {
    throw new Error(`${field} must be a non-empty string.`);
  }
  if (value !== value.trim()) {
    throw new Error(`${field} must not contain leading or trailing whitespace.`);
  }
  return value;
}

function normalizeTimestamp(value?: string): string {
  const source = value ?? new Date().toISOString();
  const parsed = Date.parse(source);
  if (!Number.isFinite(parsed)) {
    throw new Error("createdAt must be a valid timestamp.");
  }
  return new Date(parsed).toISOString();
}

type UnsignedIntent = Omit<CanonicalExecutionIntent, "intentHash">;

function intentPayload(intent: UnsignedIntent): string {
  return JSON.stringify([
    "aegisora-canonical-execution-intent",
    intent.version,
    intent.workspaceId,
    intent.agentId,
    intent.requestId,
    intent.executionId,
    intent.traceId,
    intent.decisionId,
    intent.action,
    intent.resourceType,
    intent.resource,
    intent.tool,
    intent.inputHash,
    intent.createdAt,
  ]);
}

function intentHashFor(intent: UnsignedIntent): string {
  return sha256(intentPayload(intent));
}

function invalidIntent(
  code: "INTENT_TAMPERED" | "INTENT_MISMATCH" | "INVALID_INTENT",
  reason: string,
  intentHash: string,
): CanonicalExecutionIntentVerification {
  return { valid: false, code, reason, intentHash };
}

export class CanonicalExecutionIntentEngine {
  create(input: CanonicalExecutionIntentInput): CanonicalExecutionIntent {
    const workspaceId = assertIdentifier(input.workspaceId, "workspaceId") as CanonicalExecutionIntent["workspaceId"];
    const agentId = assertIdentifier(input.agentId, "agentId");
    const requestId = assertIdentifier(input.requestId, "requestId");
    const executionId = assertIdentifier(input.executionId, "executionId");
    const traceId = assertIdentifier(input.traceId, "traceId");
    const decisionId = assertIdentifier(input.decisionId, "decisionId");
    const action = assertIdentifier(input.action, "action");
    const resource = assertIdentifier(input.resource, "resource");
    const tool = assertIdentifier(input.tool, "tool");

    if (!RESOURCE_TYPES.includes(input.resourceType)) {
      throw new Error("resourceType is not supported by the canonical intent contract.");
    }

    const unsigned: UnsignedIntent = {
      version: "1",
      workspaceId,
      agentId,
      requestId,
      executionId,
      traceId,
      decisionId,
      action,
      resourceType: input.resourceType,
      resource,
      tool,
      inputHash: sha256(canonicalJson(input.input)),
      createdAt: normalizeTimestamp(input.createdAt),
    };

    return Object.freeze({
      ...unsigned,
      intentHash: intentHashFor(unsigned),
    });
  }

  verify(
    intent: CanonicalExecutionIntent,
    current: CanonicalExecutionIntentCurrentState,
  ): CanonicalExecutionIntentVerification {
    const suppliedHash =
      intent && typeof intent.intentHash === "string" ? intent.intentHash : "";

    try {
      if (!intent || intent.version !== "1") {
        return invalidIntent("INVALID_INTENT", "Canonical intent version is invalid.", suppliedHash);
      }

      const unsigned: UnsignedIntent = {
        version: intent.version,
        workspaceId: intent.workspaceId,
        agentId: intent.agentId,
        requestId: intent.requestId,
        executionId: intent.executionId,
        traceId: intent.traceId,
        decisionId: intent.decisionId,
        action: intent.action,
        resourceType: intent.resourceType,
        resource: intent.resource,
        tool: intent.tool,
        inputHash: intent.inputHash,
        createdAt: intent.createdAt,
      };

      if (intentHashFor(unsigned) !== intent.intentHash) {
        return invalidIntent("INTENT_TAMPERED", "Canonical intent fields no longer match their integrity hash.", suppliedHash);
      }

      const timestamp = Date.parse(intent.createdAt);
      if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString() !== intent.createdAt) {
        return invalidIntent("INVALID_INTENT", "Canonical intent timestamp is invalid or non-canonical.", suppliedHash);
      }

      const sameBinding =
        current.workspaceId === intent.workspaceId &&
        current.agentId === intent.agentId &&
        current.requestId === intent.requestId &&
        current.executionId === intent.executionId &&
        current.traceId === intent.traceId &&
        current.decisionId === intent.decisionId &&
        current.action === intent.action &&
        current.resourceType === intent.resourceType &&
        current.resource === intent.resource &&
        current.tool === intent.tool;

      if (!sameBinding) {
        return invalidIntent("INTENT_MISMATCH", "Current execution identity or target differs from the canonical intent.", suppliedHash);
      }

      const currentInputHash = sha256(canonicalJson(current.input));
      if (currentInputHash !== intent.inputHash) {
        return invalidIntent("INTENT_MISMATCH", "Current execution input differs from the canonical intent.", suppliedHash);
      }

      return { valid: true, code: "VALID", intentHash: intent.intentHash };
    } catch (error) {
      return invalidIntent(
        "INVALID_INTENT",
        error instanceof Error ? error.message : "Canonical intent verification failed.",
        suppliedHash,
      );
    }
  }
}

function policyBindingIsValid(
  policyResolution: CanonicalExecutionControlPlaneInput["controlDecision"]["policy"],
  workspaceId: string,
  action: string,
): boolean {
  const { policy, version, matched, effect } = policyResolution;

  if (typeof matched !== "boolean") return false;

  if (policy === null && version === null) {
    return matched === false && effect === undefined;
  }

  if (!policy || !version) return false;
  if (policy.workspaceId !== workspaceId || version.workspaceId !== workspaceId) return false;
  if (policy.state !== "published") return false;
  if (!policy.currentVersionId || policy.currentVersionId !== version.id) return false;
  if (version.policyId !== policy.id) return false;
  if (version.validation !== "valid" || version.immutable !== true) return false;
  if (!version.document || version.document.version !== 1 || !Array.isArray(version.document.rules)) return false;
  if (effect !== "allow" && effect !== "block" && effect !== "escalate") return false;

  // Re-derive the resolved effect from the exact published immutable version.
  // This prevents a caller from pairing a valid policy version with a forged ALLOW.
  const matchingRule = version.document.rules.find(
    (rule) => rule.action === action || rule.action === "*",
  );

  if (matched) {
    return matchingRule !== undefined && matchingRule.effect === effect;
  }

  return matchingRule === undefined && version.document.defaultEffect === effect;
}

function riskAssessmentIsConsistent(
  risk: CanonicalExecutionControlPlaneInput["controlDecision"]["risk"],
): boolean {
  if (!Array.isArray(risk.signals)) return false;

  const validSeverities = new Set(["low", "medium", "high", "critical"]);
  if (risk.signals.some((signal) => !signal || !validSeverities.has(signal.severity))) {
    return false;
  }

  const hasCriticalSignal = risk.signals.some(
    (signal) => signal.severity === "critical",
  );

  const expectedLevel =
    hasCriticalSignal || risk.score >= 80
      ? "critical"
      : risk.score >= 60
        ? "high"
        : risk.score >= 30
          ? "medium"
          : "low";

  const expectedDecision =
    hasCriticalSignal || risk.score >= 80
      ? "BLOCK"
      : risk.score >= 30
        ? "ESCALATE"
        : "ALLOW";

  return risk.level === expectedLevel && risk.recommendedDecision === expectedDecision;
}

export class CanonicalExecutionControlPlane {
  private readonly intents = new CanonicalExecutionIntentEngine();

  evaluate(input: CanonicalExecutionControlPlaneInput): CanonicalExecutionDecision {
    const intent = input.intent;

    const finish = (
      decision: CanonicalExecutionDecision["decision"],
      reasonCode: CanonicalExecutionDecision["reasonCode"],
      reason: string,
    ): CanonicalExecutionDecision => ({
      requestId: intent.requestId,
      workspaceId: intent.workspaceId,
      agentId: intent.agentId,
      executionId: intent.executionId,
      traceId: intent.traceId,
      decisionId: intent.decisionId,
      intentHash: intent.intentHash,
      decision,
      reasonCode,
      reason,
      riskAssessmentId: input.controlDecision?.risk?.id,
      policyId: input.controlDecision?.policy?.policy?.id,
      policyVersionId: input.controlDecision?.policy?.version?.id,
      authoritySnapshotId: input.authorityDecision?.authoritySnapshotId,
      decidedAt: new Date().toISOString(),
    });

    try {
      const intentVerification = this.intents.verify(intent, input.current);
      if (!intentVerification.valid) {
        return finish("BLOCK", intentVerification.code, intentVerification.reason);
      }

      const agent = input.agent;
      if (
        agent.id !== intent.agentId ||
        agent.workspaceId !== intent.workspaceId
      ) {
        return finish("BLOCK", "IDENTITY_BINDING_MISMATCH", "Registered agent identity does not match the canonical workspace and agent binding.");
      }

      if (agent.status !== "active") {
        return finish("BLOCK", "AGENT_NOT_ACTIVE", `Agent status is ${agent.status}; only active agents may execute.`);
      }

      const control = input.controlDecision;
      if (
        control.requestId !== intent.requestId ||
        control.workspaceId !== intent.workspaceId ||
        control.agentId !== intent.agentId
      ) {
        return finish("BLOCK", "CONTROL_BINDING_MISMATCH", "Control decision is not bound to the canonical request, workspace and agent.");
      }

      const risk = control.risk;
      if (
        risk.workspaceId !== intent.workspaceId ||
        risk.agentId !== intent.agentId ||
        risk.action !== intent.action
      ) {
        return finish("BLOCK", "RISK_BINDING_MISMATCH", "Risk assessment is not bound to the canonical workspace, agent and action.");
      }

      if (!Number.isFinite(risk.score) || risk.score < 0 || risk.score > 100) {
        return finish("BLOCK", "RISK_SCORE_INVALID", "Risk score must be a finite value between 0 and 100.");
      }

      if (!riskAssessmentIsConsistent(risk)) {
        return finish("BLOCK", "RISK_ASSESSMENT_INVALID", "Risk level or recommended decision is inconsistent with its score and critical signals.");
      }

      if (!policyBindingIsValid(control.policy, intent.workspaceId, risk.action)) {
        return finish("BLOCK", "POLICY_BINDING_MISMATCH", "Policy resolution is not a valid, published and workspace-bound policy version.");
      }

      const expectedControl = resolveControlDecision(risk, control.policy);
      if (
        control.decision !== expectedControl.decision ||
        control.reason !== expectedControl.reason
      ) {
        return finish("BLOCK", "CONTROL_DECISION_MISMATCH", "Control decision does not match the risk and policy precedence contract.");
      }

      const authority = input.authorityDecision;
      if (
        authority.workspaceId !== intent.workspaceId ||
        authority.agentId !== intent.agentId ||
        authority.executionId !== intent.executionId ||
        typeof authority.authoritySnapshotId !== "string" ||
        authority.authoritySnapshotId.length === 0
      ) {
        return finish("BLOCK", "AUTHORITY_BINDING_MISMATCH", "Authority decision is not bound to the canonical workspace, agent and execution.");
      }

      if (authority.decision !== "ALLOW" && authority.decision !== "BLOCK" && authority.decision !== "ESCALATE") {
        return finish("BLOCK", "AUTHORITY_BINDING_MISMATCH", "Authority decision contains an unsupported decision value.");
      }

      // BLOCK has strict precedence over every approval or escalation path.
      if (control.decision === "BLOCK") {
        return finish("BLOCK", "GOVERNANCE_BLOCK", "Risk or policy governance blocked execution.");
      }
      if (authority.decision === "BLOCK") {
        return finish("BLOCK", "AUTHORITY_BLOCK", authority.reason || "Authority control blocked execution.");
      }

      if (input.continuityVerification && input.continuityVerification.valid !== true) {
        return finish("BLOCK", "CONTINUITY_INVALID", input.continuityVerification.reason || "Continuity Seal verification failed.");
      }

      if (control.decision === "ESCALATE") {
        return finish("ESCALATE", "GOVERNANCE_ESCALATION", "Risk or policy governance requires approval before execution.");
      }
      if (authority.decision === "ESCALATE") {
        return finish("ESCALATE", "AUTHORITY_ESCALATION", authority.reason || "Authority control requires human approval.");
      }

      if (input.requireContinuitySeal && !input.continuityVerification) {
        return finish("BLOCK", "CONTINUITY_REQUIRED", "A verified Continuity Seal is required before execution.");
      }

      return finish(
        "ALLOW",
        "GOVERNANCE_ALLOW",
        "Canonical intent, active identity, risk, policy, authority and continuity bindings passed.",
      );
    } catch (error) {
      return finish(
        "BLOCK",
        "INVALID_GOVERNANCE_DATA",
        error instanceof Error ? error.message : "Canonical governance evaluation failed closed.",
      );
    }
  }
}
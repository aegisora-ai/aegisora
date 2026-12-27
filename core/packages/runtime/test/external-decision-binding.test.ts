import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { schnorr } from "@noble/curves/secp256k1.js";

import {
  verifyExecutionBinding,
  verifyExternalDecision,
  type ExternalDecisionBinding,
  type ExternalDecisionEvent,
} from "../src/enforcement/external-decision-binding";

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function makeSignedBinding(contentObj: unknown): ExternalDecisionBinding {
  const privKey = Uint8Array.from(Buffer.from("11".repeat(32), "hex"));
  const pubkey = Buffer.from(schnorr.getPublicKey(privKey)).toString("hex");
  const content = JSON.stringify(contentObj);
  const created_at = 1_700_000_000;
  const kind = 30078;
  const tags: unknown[] = [];
  const id = sha256Hex(JSON.stringify([0, pubkey, created_at, kind, tags, content]));
  const sig = Buffer.from(schnorr.sign(Uint8Array.from(Buffer.from(id, "hex")), privKey)).toString("hex");

  const event: ExternalDecisionEvent = {
    id,
    pubkey,
    created_at,
    kind,
    tags,
    content,
    sig,
  };

  return {
    event,
    decisionRef: "sha256:" + sha256Hex("{}"),
    actionBindingToolHash: "sha256:" + sha256Hex("crm.lookup"),
    actionBindingArgsHash: "sha256:" + sha256Hex('{"id":"1"}'),
    actionBindingAgentId: "agent-1",
  };
}

test("verifyExecutionBinding fails closed without throwing on unsupported args", () => {
  const binding = makeSignedBinding({});

  for (const args of [undefined, { opt: undefined }, Number.NaN, Number.POSITIVE_INFINITY]) {
    const result = verifyExecutionBinding(binding, {
      agentId: "agent-1",
      tool: "crm.lookup",
      args,
    });
    assert.equal(result.valid, false);
    assert.equal(result.toolHashValid, true);
    assert.equal(result.agentBindingValid, true);
    assert.equal(result.argsHashValid, false);
    assert.ok(result.reason.length > 0);
  }
});

test("verifyExternalDecision rejects inherited Object.prototype preimage fields", () => {
  const binding = makeSignedBinding({
    decision_ref_preimage_fields: ["toString"],
    action_binding_tool_hash: "sha256:" + sha256Hex("crm.lookup"),
    action_binding_args_hash: "sha256:" + sha256Hex('{"id":"1"}'),
    action_binding_agent_id: "agent-1",
  });

  const result = verifyExternalDecision(binding);
  assert.equal(result.valid, false);
  assert.equal(result.decisionRefValid, false);
});

test("verifyExternalDecision rejects non-object JSON content cleanly", () => {
  const binding = makeSignedBinding(null);
  const result = verifyExternalDecision(binding);
  assert.equal(result.valid, false);
  assert.equal(result.decisionRefValid, false);
  assert.match(result.reason, /JSON object/i);
});

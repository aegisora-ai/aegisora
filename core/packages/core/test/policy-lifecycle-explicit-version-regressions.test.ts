import assert from "node:assert/strict";
import test from "node:test";

import {
  InMemoryPolicyRegistry,
  PolicyLifecycleEngine,
  policyId,
} from "../src/enterprise/policies";

import type {
  PolicyDefinition,
  PolicyDocument,
  PolicyId,
  PolicyRegistry,
} from "../src/enterprise/policies";

import type {
  WorkspaceId,
} from "../src/enterprise/access";

function workspaceId(
  value: string,
): WorkspaceId {
  return value as WorkspaceId;
}

function fixtureDocument(
  effect: "allow" | "block" | "escalate" = "allow",
): PolicyDocument {
  return {
    version: 1,
    rules: [
      {
        id: "rule-1",
        effect,
        action: "database.read",
        conditions: {},
        priority: 1,
      },
    ],
    defaultEffect: "block",
  };
}

function createPolicy(
  registry: InMemoryPolicyRegistry,
  id = "policy-explicit-version",
): PolicyDefinition {
  return registry.createPolicy({
    id: policyId(id),
    workspaceId: workspaceId("workspace-1"),
    name: "Explicit Version Policy",
    description: "Explicit version review regression fixture",
    document: fixtureDocument("allow"),
  });
}

test("explicit versionId review preserves in_review and approved when currentVersionId points to another draft", () => {
  const registry = new InMemoryPolicyRegistry();
  const policy = createPolicy(registry);
  const v1Id = policy.currentVersionId!;

  const v2 = registry.createVersion({
    policyId: policy.id,
    workspaceId: policy.workspaceId,
    document: fixtureDocument("block"),
  });

  assert.equal(
    registry.getPolicy(policy.workspaceId, policy.id)?.currentVersionId,
    v2.id,
  );

  const lifecycle = new PolicyLifecycleEngine(registry);

  const submitted = lifecycle.submitForReview(
    policy.workspaceId,
    policy.id,
    "author-1",
    v1Id,
  );

  assert.equal(submitted.state, "in_review");
  assert.equal(submitted.versionId, v1Id);
  assert.equal("observedCurrentVersionId" in submitted, false);

  const reviewState = lifecycle.getState(
    policy.workspaceId,
    policy.id,
  );

  assert.equal(reviewState.state, "in_review");
  assert.equal(reviewState.versionId, v1Id);
  assert.equal("observedCurrentVersionId" in reviewState, false);

  const approved = lifecycle.approve(
    policy.workspaceId,
    policy.id,
    "reviewer-1",
  );

  assert.equal(approved.state, "approved");
  assert.equal(approved.versionId, v1Id);
  assert.equal(approved.approvedBy, "reviewer-1");

  const approvedState = lifecycle.getState(
    policy.workspaceId,
    policy.id,
  );

  assert.equal(approvedState.state, "approved");
  assert.equal(approvedState.versionId, v1Id);

  const published = lifecycle.publish(
    policy.workspaceId,
    policy.id,
    "release-manager",
  );

  assert.equal(published.state, "published");
  assert.equal(published.versionId, v1Id);
  assert.equal(published.publishedBy, "release-manager");

  const finalState = lifecycle.getState(
    policy.workspaceId,
    policy.id,
  );

  assert.equal(finalState.state, "published");
  assert.equal(finalState.versionId, v1Id);
  assert.equal(
    registry.getPolicy(policy.workspaceId, policy.id)?.currentVersionId,
    v1Id,
  );
});

test("creating a new version after recording in_review or approved resets lifecycle state to draft", () => {
  const registry = new InMemoryPolicyRegistry();
  const policy = createPolicy(registry);
  const v1Id = policy.currentVersionId!;

  const v2 = registry.createVersion({
    policyId: policy.id,
    workspaceId: policy.workspaceId,
    document: fixtureDocument("block"),
  });

  const lifecycle = new PolicyLifecycleEngine(registry);

  lifecycle.submitForReview(
    policy.workspaceId,
    policy.id,
    "author-1",
    v1Id,
  );

  const v3 = registry.createVersion({
    policyId: policy.id,
    workspaceId: policy.workspaceId,
    document: fixtureDocument("escalate"),
  });

  const resetFromReview = lifecycle.getState(
    policy.workspaceId,
    policy.id,
  );

  assert.equal(resetFromReview.state, "draft");
  assert.equal(resetFromReview.versionId, v3.id);
  assert.equal(resetFromReview.submittedBy, undefined);

  lifecycle.submitForReview(
    policy.workspaceId,
    policy.id,
    "author-1",
    v2.id,
  );

  const approvedV2 = lifecycle.approve(
    policy.workspaceId,
    policy.id,
    "reviewer-1",
  );

  assert.equal(approvedV2.state, "approved");
  assert.equal(approvedV2.versionId, v2.id);

  const v4 = registry.createVersion({
    policyId: policy.id,
    workspaceId: policy.workspaceId,
    document: fixtureDocument("allow"),
  });

  assert.throws(
    () =>
      lifecycle.publish(
        policy.workspaceId,
        policy.id,
        "release-manager",
      ),
    /Policy must be approved before publishing; current state is draft/,
  );

  const resetFromApproved = lifecycle.getState(
    policy.workspaceId,
    policy.id,
  );

  assert.equal(resetFromApproved.state, "draft");
  assert.equal(resetFromApproved.versionId, v4.id);
  assert.equal(resetFromApproved.approvedBy, undefined);
});

test("published lifecycle state resets to draft when currentVersionId drifts from published versionId", () => {
  const baseRegistry = new InMemoryPolicyRegistry();
  const policy = createPolicy(baseRegistry);
  const v1Id = policy.currentVersionId!;

  const v2 = baseRegistry.createVersion({
    policyId: policy.id,
    workspaceId: policy.workspaceId,
    document: fixtureDocument("block"),
  });

  let forcedCurrentVersionId = v2.id;

  const customRegistry: PolicyRegistry = {
    createPolicy: (input) => baseRegistry.createPolicy(input),
    createVersion: (input) => baseRegistry.createVersion(input),
    validateVersion: (ws, vid) => baseRegistry.validateVersion(ws, vid),
    publishVersion: (ws, vid, actor) => baseRegistry.publishVersion(ws, vid, actor),
    rollback: (ws, pid, vid, actor) => baseRegistry.rollback(ws, pid, vid, actor),
    getPolicy: (ws: WorkspaceId, pid: PolicyId) => {
      const found = baseRegistry.getPolicy(ws, pid);
      return found
        ? {
            ...found,
            currentVersionId: forcedCurrentVersionId,
          }
        : null;
    },
    getVersion: (ws, vid) => baseRegistry.getVersion(ws, vid),
    listPolicies: (query) => baseRegistry.listPolicies(query),
    listVersions: (query) => baseRegistry.listVersions(query),
    bindPolicy: (binding) => baseRegistry.bindPolicy(binding),
    isPolicyEnabled: (ws, pid) => baseRegistry.isPolicyEnabled(ws, pid),
  };

  const lifecycle = new PolicyLifecycleEngine(customRegistry);

  lifecycle.submitForReview(
    policy.workspaceId,
    policy.id,
    "author-1",
    v1Id,
  );
  lifecycle.approve(
    policy.workspaceId,
    policy.id,
    "reviewer-1",
  );
  const published = lifecycle.publish(
    policy.workspaceId,
    policy.id,
    "release-manager",
  );

  assert.equal(published.state, "published");
  assert.equal(published.versionId, v1Id);

  // Even though observedCurrentVersionId remained forcedCurrentVersionId (v2.id),
  // published state must reset to draft because policy.currentVersionId !== existing.versionId.
  const afterDrift = lifecycle.getState(
    policy.workspaceId,
    policy.id,
  );

  assert.equal(afterDrift.state, "draft");
  assert.equal(afterDrift.versionId, v2.id);

  forcedCurrentVersionId = v1Id;
  assert.equal(
    lifecycle.getState(policy.workspaceId, policy.id).versionId,
    v1Id,
  );
});

test("lifecycle methods require non-empty trimmed actor strings and trim valid actors", () => {
  const registry = new InMemoryPolicyRegistry();
  const policy = createPolicy(registry);
  const v1Id = policy.currentVersionId!;
  const lifecycle = new PolicyLifecycleEngine(registry);

  assert.throws(
    () =>
      lifecycle.submitForReview(
        policy.workspaceId,
        policy.id,
        "",
      ),
    /submittedBy/,
  );

  assert.throws(
    () =>
      lifecycle.submitForReview(
        policy.workspaceId,
        policy.id,
        "   \t\n ",
      ),
    /submittedBy/,
  );

  assert.equal(
    lifecycle.getState(policy.workspaceId, policy.id).state,
    "draft",
  );

  const submitted = lifecycle.submitForReview(
    policy.workspaceId,
    policy.id,
    "  author-1  ",
  );
  assert.equal(submitted.submittedBy, "author-1");

  assert.throws(
    () =>
      lifecycle.approve(
        policy.workspaceId,
        policy.id,
        "",
      ),
    /approvedBy/,
  );

  assert.throws(
    () =>
      lifecycle.approve(
        policy.workspaceId,
        policy.id,
        "   ",
      ),
    /approvedBy/,
  );

  assert.equal(
    lifecycle.getState(policy.workspaceId, policy.id).state,
    "in_review",
  );

  const approved = lifecycle.approve(
    policy.workspaceId,
    policy.id,
    "  reviewer-1  ",
  );
  assert.equal(approved.approvedBy, "reviewer-1");

  assert.throws(
    () =>
      lifecycle.publish(
        policy.workspaceId,
        policy.id,
        "",
      ),
    /publishedBy/,
  );

  assert.throws(
    () =>
      lifecycle.publish(
        policy.workspaceId,
        policy.id,
        " \t ",
      ),
    /publishedBy/,
  );

  assert.equal(
    lifecycle.getState(policy.workspaceId, policy.id).state,
    "approved",
  );

  const publishedV1 = lifecycle.publish(
    policy.workspaceId,
    policy.id,
    "  release-manager  ",
  );
  assert.equal(publishedV1.publishedBy, "release-manager");
  assert.equal(
    registry.getVersion(policy.workspaceId, v1Id)?.publishedBy,
    "release-manager",
  );

  const v2 = registry.createVersion({
    policyId: policy.id,
    workspaceId: policy.workspaceId,
    document: fixtureDocument("block"),
  });

  lifecycle.submitForReview(
    policy.workspaceId,
    policy.id,
    "author-2",
    v2.id,
  );
  lifecycle.approve(
    policy.workspaceId,
    policy.id,
    "reviewer-2",
  );
  lifecycle.publish(
    policy.workspaceId,
    policy.id,
    "release-manager-2",
  );

  assert.throws(
    () =>
      lifecycle.rollback(
        policy.workspaceId,
        policy.id,
        v1Id,
        "",
      ),
    /publishedBy/,
  );

  assert.throws(
    () =>
      lifecycle.rollback(
        policy.workspaceId,
        policy.id,
        v1Id,
        "   ",
      ),
    /publishedBy/,
  );

  assert.equal(
    lifecycle.getState(policy.workspaceId, policy.id).versionId,
    v2.id,
  );

  const rolledBack = lifecycle.rollback(
    policy.workspaceId,
    policy.id,
    v1Id,
    "  incident-responder  ",
  );

  assert.equal(rolledBack.state, "published");
  assert.equal(rolledBack.versionId, v1Id);
  assert.equal(rolledBack.publishedBy, "incident-responder");
  assert.equal(
    registry.getVersion(policy.workspaceId, v1Id)?.publishedBy,
    "incident-responder",
  );
});

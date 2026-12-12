import assert from "node:assert/strict";
import test from "node:test";

import {
  DeterministicDetectionEngine,
  DeterministicRiskEngine,
} from "../src/enterprise/risk";

import {
  InMemoryPolicyRegistry,
  PolicyLifecycleEngine,
  PolicySimulator,
  policyId,
  policyVersionId,
} from "../src/enterprise/policies";

import type {
  ControlRequest,
} from "../src/enterprise/control";

import type {
  PolicyDefinition,
  PolicyDocument,
  PolicyRegistry,
  PolicyVersion,
} from "../src/enterprise/policies";

import type {
  WorkspaceId,
} from "../src/enterprise/access";

function workspaceId(
  value: string,
): WorkspaceId {
  return value as WorkspaceId;
}

function request(
  workspace: WorkspaceId,
  action: string,
  requestId = `${action}-request`,
): ControlRequest {
  return {
    requestId,
    workspaceId: workspace,
    agentId: "agent-rollback-test",
    action,
    environment: "development",
    declaredTool: true,
  };
}

function document(
  action: string,
  effect: "allow" | "block" | "escalate",
  defaultEffect:
    | "allow"
    | "block"
    | "escalate" = "block",
): PolicyDocument {
  return {
    version: 1,
    rules: [
      {
        id: `${action}-rule`,
        effect,
        action,
        conditions: {},
        priority: 1,
      },
    ],
    defaultEffect,
  };
}

function createSimulator(
  registry: PolicyRegistry,
): PolicySimulator {
  return new PolicySimulator({
    registry,
    riskEngine:
      new DeterministicRiskEngine(
        new DeterministicDetectionEngine(),
      ),
  });
}

function installFakeClock(
  t: test.TestContext,
  initialIso: string,
) {
  const originalToISOString =
    Date.prototype.toISOString;
  let currentMs =
    Date.parse(initialIso);

  t.mock.method(
    Date.prototype,
    "toISOString",
    function toISOString() {
      return originalToISOString.call(
        new Date(currentMs),
      );
    },
  );

  return {
    tick(ms: number) {
      currentMs += ms;
    },
  };
}

test(
  "rollback baseline: uses active policy.currentVersionId when simulating existing draft after same-millisecond rollback",
  (t) => {
    installFakeClock(
      t,
      "2026-06-01T12:00:00.000Z",
    );

    const registry =
      new InMemoryPolicyRegistry();
    const workspace =
      workspaceId("ws-rollback-current");
    const id =
      policyId("ops-governance");

    const policy =
      registry.createPolicy({
        id,
        workspaceId: workspace,
        name: "Ops Governance",
        document: document(
          "database.write",
          "allow",
        ),
      });

    const v1Id =
      policy.currentVersionId!;

    registry.publishVersion(
      workspace,
      v1Id,
      "ops",
    );

    const v2 =
      registry.createVersion({
        policyId: id,
        workspaceId: workspace,
        document: document(
          "database.write",
          "block",
        ),
      });

    registry.publishVersion(
      workspace,
      v2.id,
      "ops",
    );

    const v3 =
      registry.createVersion({
        policyId: id,
        workspaceId: workspace,
        document: document(
          "database.write",
          "escalate",
        ),
      });

    registry.rollback(
      workspace,
      id,
      v1Id,
      "ops",
    );

    const simulator =
      createSimulator(registry);

    const result =
      simulator.simulate({
        workspaceId: workspace,
        policyId: id,
        candidateVersionId: v3.id,
        requests: [
          request(
            workspace,
            "database.write",
            "same-ms-rollback",
          ),
        ],
      });

    assert.equal(
      result.baselineVersionId,
      v1Id,
    );
    assert.equal(
      result.transitions["ALLOW->ESCALATE"],
      1,
    );
    assert.equal(
      result.transitions["BLOCK->ESCALATE"],
      0,
    );
  },
);

test(
  "rollback baseline: uses most recent publishedAt when a new draft created after rollback advances currentVersionId",
  (t) => {
    const clock = installFakeClock(
      t,
      "2026-06-01T12:00:00.000Z",
    );

    const registry =
      new InMemoryPolicyRegistry();
    const workspace =
      workspaceId("ws-rollback-draft-after");
    const id =
      policyId("deploy-governance");

    const policy =
      registry.createPolicy({
        id,
        workspaceId: workspace,
        name: "Deploy Governance",
        document: document(
          "database.write",
          "allow",
        ),
      });

    const v1Id =
      policy.currentVersionId!;

    registry.publishVersion(
      workspace,
      v1Id,
      "release-manager",
    );

    clock.tick(1000);

    const v2 =
      registry.createVersion({
        policyId: id,
        workspaceId: workspace,
        document: document(
          "database.write",
          "block",
        ),
      });

    registry.publishVersion(
      workspace,
      v2.id,
      "release-manager",
    );

    clock.tick(1000);

    registry.rollback(
      workspace,
      id,
      v1Id,
      "ops",
    );

    clock.tick(1000);

    const v3 =
      registry.createVersion({
        policyId: id,
        workspaceId: workspace,
        document: document(
          "database.write",
          "escalate",
        ),
      });

    assert.equal(
      registry.getPolicy(workspace, id)
        ?.currentVersionId,
      v3.id,
    );

    const simulator =
      createSimulator(registry);

    const result =
      simulator.simulate({
        workspaceId: workspace,
        policyId: id,
        candidateVersionId: v3.id,
        requests: [
          request(
            workspace,
            "database.write",
            "post-rollback-draft",
          ),
        ],
      });

    assert.equal(
      result.baselineVersionId,
      v1Id,
    );
    assert.equal(
      result.changedRequests,
      1,
    );
    assert.equal(
      result.transitions["ALLOW->ESCALATE"],
      1,
    );
    assert.equal(
      result.transitions["BLOCK->ESCALATE"],
      0,
    );
  },
);

test(
  "rollback baseline: simulating rolled-back published v2 compares against active v1 while simulating active v1 reports zero changes",
  (t) => {
    const clock = installFakeClock(
      t,
      "2026-06-01T12:00:00.000Z",
    );

    const registry =
      new InMemoryPolicyRegistry();
    const workspace =
      workspaceId("ws-rollback-published-candidate");
    const id =
      policyId("published-candidate-policy");

    const policy =
      registry.createPolicy({
        id,
        workspaceId: workspace,
        name: "Published Candidate Policy",
        document: document(
          "database.write",
          "allow",
        ),
      });

    const v1Id =
      policy.currentVersionId!;

    registry.publishVersion(
      workspace,
      v1Id,
      "ops",
    );

    clock.tick(500);

    const v2 =
      registry.createVersion({
        policyId: id,
        workspaceId: workspace,
        document: document(
          "database.write",
          "block",
        ),
      });

    registry.publishVersion(
      workspace,
      v2.id,
      "ops",
    );

    clock.tick(500);

    registry.rollback(
      workspace,
      id,
      v1Id,
      "ops",
    );

    const simulator =
      createSimulator(registry);

    const replayV2 =
      simulator.simulate({
        workspaceId: workspace,
        policyId: id,
        candidateVersionId: v2.id,
        requests: [
          request(
            workspace,
            "database.write",
            "reapply-v2",
          ),
        ],
      });

    assert.equal(
      replayV2.baselineVersionId,
      v1Id,
    );
    assert.equal(
      replayV2.candidateVersionId,
      v2.id,
    );
    assert.equal(
      replayV2.changedRequests,
      1,
    );
    assert.equal(
      replayV2.transitions["ALLOW->BLOCK"],
      1,
    );

    const replayActiveV1 =
      simulator.simulate({
        workspaceId: workspace,
        policyId: id,
        candidateVersionId: v1Id,
        requests: [
          request(
            workspace,
            "database.write",
            "reapply-v1",
          ),
        ],
      });

    assert.equal(
      replayActiveV1.baselineVersionId,
      v1Id,
    );
    assert.equal(
      replayActiveV1.changedRequests,
      0,
    );
    assert.equal(
      replayActiveV1.transitions["ALLOW->ALLOW"],
      1,
    );
  },
);

test(
  "rollback baseline: Date.parse orders timezone-offset publishedAt instants accurately and breaks ties by version descending",
  () => {
    const workspace =
      workspaceId("ws-custom-registry");
    const id =
      policyId("timezone-tiebreak-policy");

    const v1Id =
      policyVersionId(`${workspace}:${id}:v1`);
    const v2Id =
      policyVersionId(`${workspace}:${id}:v2`);
    const v3Id =
      policyVersionId(`${workspace}:${id}:v3`);

    const buildRegistry = (
      v1PublishedAt: string,
      v2PublishedAt: string,
    ): PolicyRegistry => {
      const policyRecord: PolicyDefinition = {
        id,
        workspaceId: workspace,
        name: "Timezone Tiebreak Policy",
        state: "published",
        currentVersionId: v3Id,
        createdAt: "2026-06-01T12:00:00.000Z",
        updatedAt: "2026-06-01T15:00:00.000Z",
      };

      const v1: PolicyVersion = {
        id: v1Id,
        policyId: id,
        workspaceId: workspace,
        version: 1,
        document: document(
          "database.write",
          "allow",
        ),
        validation: "valid",
        validationErrors: [],
        createdAt: "2026-06-01T12:00:00.000Z",
        publishedAt: v1PublishedAt,
        publishedBy: "ops",
        immutable: true,
      };

      const v2: PolicyVersion = {
        id: v2Id,
        policyId: id,
        workspaceId: workspace,
        version: 2,
        document: document(
          "database.write",
          "block",
        ),
        validation: "valid",
        validationErrors: [],
        createdAt: "2026-06-01T12:30:00.000Z",
        publishedAt: v2PublishedAt,
        publishedBy: "ops",
        immutable: true,
      };

      const v3: PolicyVersion = {
        id: v3Id,
        policyId: id,
        workspaceId: workspace,
        version: 3,
        document: document(
          "database.write",
          "escalate",
        ),
        validation: "valid",
        validationErrors: [],
        createdAt: "2026-06-01T15:00:00.000Z",
        immutable: true,
      };

      const versions = new Map<
        string,
        PolicyVersion
      >([
        [v1Id, v1],
        [v2Id, v2],
        [v3Id, v3],
      ]);

      return {
        createPolicy() {
          throw new Error("unused");
        },
        createVersion() {
          throw new Error("unused");
        },
        validateVersion() {
          throw new Error("unused");
        },
        publishVersion() {
          throw new Error("unused");
        },
        rollback() {
          throw new Error("unused");
        },
        getPolicy(ws, pid) {
          return ws === workspace && pid === id
            ? policyRecord
            : null;
        },
        getVersion(ws, vid) {
          return ws === workspace
            ? (versions.get(vid) ?? null)
            : null;
        },
        listPolicies() {
          return [policyRecord];
        },
        listVersions(query) {
          if (
            query.workspaceId !== workspace ||
            (query.policyId &&
              query.policyId !== id)
          ) {
            return [];
          }
          const all = [...versions.values()];
          return query.publishedOnly
            ? all.filter((item) =>
                Boolean(item.publishedAt),
              )
            : all;
        },
        bindPolicy() {
          throw new Error("unused");
        },
        isPolicyEnabled() {
          return true;
        },
      };
    };

    // 10:00:05-04:00 is 14:00:05Z (newer than 13:00:00Z, despite "10" < "13" lexicographically)
    const offsetSimulator = createSimulator(
      buildRegistry(
        "2026-06-01T10:00:05.000-04:00",
        "2026-06-01T13:00:00.000Z",
      ),
    );

    const offsetResult =
      offsetSimulator.simulate({
        workspaceId: workspace,
        policyId: id,
        candidateVersionId: v3Id,
        requests: [
          request(
            workspace,
            "database.write",
            "tz-offset",
          ),
        ],
      });

    assert.equal(
      offsetResult.baselineVersionId,
      v1Id,
    );
    assert.equal(
      offsetResult.transitions[
        "ALLOW->ESCALATE"
      ],
      1,
    );

    // 12:00:00Z === 14:00:00+02:00 -> equal epoch ms ties break by higher version number (v2 > v1)
    const tieSimulator = createSimulator(
      buildRegistry(
        "2026-06-01T12:00:00.000Z",
        "2026-06-01T14:00:00.000+02:00",
      ),
    );

    const tieResult =
      tieSimulator.simulate({
        workspaceId: workspace,
        policyId: id,
        candidateVersionId: v3Id,
        requests: [
          request(
            workspace,
            "database.write",
            "equal-instant-tie",
          ),
        ],
      });

    assert.equal(
      tieResult.baselineVersionId,
      v2Id,
    );
    assert.equal(
      tieResult.transitions["BLOCK->ESCALATE"],
      1,
    );
  },
);

test(
  "rollback baseline: PolicyLifecycleEngine multi-step rollbacks keep PolicySimulator aligned with active baseline",
  (t) => {
    const clock = installFakeClock(
      t,
      "2026-06-01T12:00:00.000Z",
    );

    const registry =
      new InMemoryPolicyRegistry();
    const lifecycle =
      new PolicyLifecycleEngine(registry);
    const workspace =
      workspaceId("ws-lifecycle-rollback");
    const id =
      policyId("lifecycle-policy");

    const created =
      registry.createPolicy({
        id,
        workspaceId: workspace,
        name: "Lifecycle Policy",
        document: document(
          "database.write",
          "allow",
        ),
      });

    const v1Id =
      created.currentVersionId!;

    lifecycle.submitForReview(
      workspace,
      id,
      "author",
      v1Id,
    );
    lifecycle.approve(
      workspace,
      id,
      "reviewer",
    );
    lifecycle.publish(
      workspace,
      id,
      "release-manager",
    );

    clock.tick(1000);

    const v2 =
      registry.createVersion({
        policyId: id,
        workspaceId: workspace,
        document: document(
          "database.write",
          "block",
        ),
      });

    lifecycle.submitForReview(
      workspace,
      id,
      "author",
      v2.id,
    );
    lifecycle.approve(
      workspace,
      id,
      "reviewer",
    );
    lifecycle.publish(
      workspace,
      id,
      "release-manager",
    );

    clock.tick(1000);

    const v3 =
      registry.createVersion({
        policyId: id,
        workspaceId: workspace,
        document: document(
          "database.write",
          "escalate",
        ),
      });

    lifecycle.submitForReview(
      workspace,
      id,
      "author",
      v3.id,
    );
    lifecycle.approve(
      workspace,
      id,
      "reviewer",
    );
    lifecycle.publish(
      workspace,
      id,
      "release-manager",
    );

    clock.tick(1000);

    lifecycle.rollback(
      workspace,
      id,
      v2.id,
      "ops",
    );

    clock.tick(1000);

    const v4 =
      registry.createVersion({
        policyId: id,
        workspaceId: workspace,
        document: document(
          "database.write",
          "allow",
        ),
      });

    const simulator =
      createSimulator(registry);

    const againstV2 =
      simulator.simulate({
        workspaceId: workspace,
        policyId: id,
        candidateVersionId: v4.id,
        requests: [
          request(
            workspace,
            "database.write",
            "after-rollback-to-v2",
          ),
        ],
      });

    assert.equal(
      againstV2.baselineVersionId,
      v2.id,
    );
    assert.equal(
      againstV2.transitions["BLOCK->ALLOW"],
      1,
    );

    clock.tick(1000);

    // Note: lifecycle state refreshed to "draft" when v4 changed currentVersionId;
    // registry.rollback directly rolls the active published baseline back to v1.
    registry.rollback(
      workspace,
      id,
      v1Id,
      "ops",
    );

    const againstV1 =
      simulator.simulate({
        workspaceId: workspace,
        policyId: id,
        candidateVersionId: v4.id,
        requests: [
          request(
            workspace,
            "database.write",
            "after-rollback-to-v1",
          ),
        ],
      });

    assert.equal(
      againstV1.baselineVersionId,
      v1Id,
    );
    assert.equal(
      againstV1.changedRequests,
      0,
    );
    assert.equal(
      againstV1.transitions["ALLOW->ALLOW"],
      1,
    );
  },
);

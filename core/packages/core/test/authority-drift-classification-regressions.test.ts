import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  AuthorityDriftEngine,
} from "../src/enterprise/authority-drift";

import {
  AuthorityDriftEnforcementEngine,
} from "../src/enterprise/authority-drift-enforcement";

import type {
  CompromiseSimulationGraph,
} from "../src/enterprise/compromise-simulation";

function baseApprovedProductionGraph(): CompromiseSimulationGraph {
  return {
    nodes: [
      {
        id: "agent:finance",
        workspaceId: "workspace-a",
        type: "agent",
      },
      {
        id: "identity:finance",
        workspaceId: "workspace-a",
        type: "identity",
      },
      {
        id: "capability:read",
        workspaceId: "workspace-a",
        type: "capability",
      },
      {
        id: "tool:query",
        workspaceId: "workspace-a",
        type: "tool",
      },
      {
        id: "provider:warehouse",
        workspaceId: "workspace-a",
        type: "provider",
      },
      {
        id: "resource:analytics",
        workspaceId: "workspace-a",
        type: "resource",
        sensitive: false,
        environment: "production",
      },
    ],
    edges: [
      {
        id: "e1",
        workspaceId: "workspace-a",
        from: "agent:finance",
        to: "identity:finance",
        type: "IDENTIFIED_AS",
      },
      {
        id: "e2",
        workspaceId: "workspace-a",
        from: "identity:finance",
        to: "capability:read",
        type: "GRANTS",
      },
      {
        id: "e3",
        workspaceId: "workspace-a",
        from: "capability:read",
        to: "tool:query",
        type: "USES",
      },
      {
        id: "e4",
        workspaceId: "workspace-a",
        from: "tool:query",
        to: "provider:warehouse",
        type: "ROUTES_TO",
      },
      {
        id: "e5",
        workspaceId: "workspace-a",
        from: "provider:warehouse",
        to: "resource:analytics",
        type: "REACHES",
      },
    ],
  };
}

describe("authority drift path classification regressions", () => {
  it("classifies an alternate non-critical path to an already-approved production resource as PATH_EXPANSION instead of NEW_PRODUCTION_RESOURCE", () => {
    const approved = baseApprovedProductionGraph();

    const observed: CompromiseSimulationGraph = {
      nodes: [
        ...approved.nodes,
        {
          id: "capability:export",
          workspaceId: "workspace-a",
          type: "capability",
        },
      ],
      edges: [
        ...approved.edges,
        {
          id: "e6",
          workspaceId: "workspace-a",
          from: "identity:finance",
          to: "capability:export",
          type: "GRANTS",
        },
        {
          id: "e7",
          workspaceId: "workspace-a",
          from: "capability:export",
          to: "tool:query",
          type: "USES",
        },
      ],
    };

    const engine = new AuthorityDriftEngine();
    const result = engine.detect({
      workspaceId: "workspace-a",
      agentId: "finance",
      approvedGraph: approved,
      observedGraph: observed,
    });

    assert.deepEqual(result.impact.newReachableResources, []);
    assert.deepEqual(result.impact.newSensitiveResources, []);
    assert.deepEqual(result.impact.newProductionResources, []);
    assert.deepEqual(result.impact.newCriticalPaths, []);
    assert.equal(result.impact.newPaths.length, 1);
    assert.equal(result.impact.severity, "LOW");
    assert.equal(result.impact.recommendedAction, "MONITOR");

    assert.equal(result.pathChanges.length, 1);
    assert.equal(result.pathChanges[0].reason, "PATH_EXPANSION");
    assert.equal(result.pathChanges[0].severity, "LOW");
  });

  it("classifies delegated expansion paths to already-approved sensitive staging and development resources as PATH_EXPANSION", () => {
    const approved: CompromiseSimulationGraph = {
      nodes: [
        {
          id: "agent:finance",
          workspaceId: "workspace-a",
          type: "agent",
        },
        {
          id: "agent:delegate",
          workspaceId: "workspace-a",
          type: "agent",
        },
        {
          id: "capability:read",
          workspaceId: "workspace-a",
          type: "capability",
        },
        {
          id: "resource:staging-secrets",
          workspaceId: "workspace-a",
          type: "resource",
          sensitive: true,
          environment: "staging",
        },
        {
          id: "resource:dev-docs",
          workspaceId: "workspace-a",
          type: "resource",
          sensitive: false,
          environment: "development",
        },
      ],
      edges: [
        {
          id: "e1",
          workspaceId: "workspace-a",
          from: "agent:finance",
          to: "capability:read",
          type: "GRANTS",
        },
        {
          id: "e2",
          workspaceId: "workspace-a",
          from: "capability:read",
          to: "resource:staging-secrets",
          type: "REACHES",
        },
        {
          id: "e3",
          workspaceId: "workspace-a",
          from: "capability:read",
          to: "resource:dev-docs",
          type: "REACHES",
        },
        {
          id: "e4",
          workspaceId: "workspace-a",
          from: "agent:delegate",
          to: "capability:read",
          type: "GRANTS",
        },
      ],
    };

    const observed: CompromiseSimulationGraph = {
      nodes: approved.nodes,
      edges: [
        ...approved.edges,
        {
          id: "e5",
          workspaceId: "workspace-a",
          from: "agent:finance",
          to: "agent:delegate",
          type: "DELEGATES_TO",
        },
      ],
    };

    const engine = new AuthorityDriftEngine();
    const result = engine.detect({
      workspaceId: "workspace-a",
      agentId: "finance",
      approvedGraph: approved,
      observedGraph: observed,
    });

    assert.deepEqual(result.impact.newReachableResources, []);
    assert.deepEqual(result.impact.newSensitiveResources, []);
    assert.deepEqual(result.impact.newProductionResources, []);
    assert.deepEqual(result.impact.newCriticalPaths, []);
    assert.equal(result.impact.newPaths.length, 2);

    assert.equal(result.pathChanges.length, 2);
    for (const change of result.pathChanges) {
      assert.equal(change.reason, "PATH_EXPANSION");
      assert.equal(change.severity, "LOW");
    }
  });

  it("detects newly critical paths and surfaces NEW_CRITICAL_PATH when an existing reachable production resource escalates sensitivity without topology changes", () => {
    const approvedBase = baseApprovedProductionGraph();
    const approvedTwoPaths: CompromiseSimulationGraph = {
      nodes: [
        ...approvedBase.nodes,
        {
          id: "capability:backup-read",
          workspaceId: "workspace-a",
          type: "capability",
        },
      ],
      edges: [
        ...approvedBase.edges,
        {
          id: "e6",
          workspaceId: "workspace-a",
          from: "identity:finance",
          to: "capability:backup-read",
          type: "GRANTS",
        },
        {
          id: "e7",
          workspaceId: "workspace-a",
          from: "capability:backup-read",
          to: "tool:query",
          type: "USES",
        },
      ],
    };

    const observedSinglePath: CompromiseSimulationGraph = {
      nodes: approvedBase.nodes.map((node) =>
        node.id === "resource:analytics"
          ? { ...node, sensitive: true }
          : node,
      ),
      edges: approvedBase.edges,
    };

    const engine = new AuthorityDriftEngine();
    const singleResult = engine.detect({
      workspaceId: "workspace-a",
      agentId: "finance",
      approvedGraph: approvedBase,
      observedGraph: observedSinglePath,
    });

    assert.deepEqual(singleResult.impact.newPaths, []);
    assert.equal(singleResult.impact.pathDelta, 0);
    assert.deepEqual(singleResult.impact.newSensitiveResources, [
      "resource:analytics",
    ]);
    assert.equal(singleResult.impact.criticalPathDelta, 1);
    assert.equal(singleResult.impact.newCriticalPaths.length, 1);
    assert.equal(singleResult.pathChanges.length, 1);
    assert.equal(
      singleResult.pathChanges[0].reason,
      "NEW_CRITICAL_PATH",
    );
    assert.equal(
      singleResult.pathChanges[0].severity,
      "CRITICAL",
    );

    const observedTwoPaths: CompromiseSimulationGraph = {
      nodes: approvedTwoPaths.nodes.map((node) =>
        node.id === "resource:analytics"
          ? { ...node, sensitive: true }
          : node,
      ),
      edges: approvedTwoPaths.edges,
    };

    const multiResult = engine.detect({
      workspaceId: "workspace-a",
      agentId: "finance",
      approvedGraph: approvedTwoPaths,
      observedGraph: observedTwoPaths,
    });

    assert.deepEqual(multiResult.impact.newPaths, []);
    assert.equal(multiResult.impact.criticalPathDelta, 2);
    assert.equal(multiResult.impact.newCriticalPaths.length, 2);
    assert.equal(multiResult.impact.severity, "CRITICAL");
    assert.equal(multiResult.impact.recommendedAction, "CONTAIN");
    assert.equal(multiResult.pathChanges.length, 2);
    assert.ok(
      multiResult.pathChanges.every(
        (change) =>
          change.reason === "NEW_CRITICAL_PATH" &&
          change.severity === "CRITICAL",
      ),
    );

    const enforcement = new AuthorityDriftEnforcementEngine();
    const decision = enforcement.decide(multiResult);
    assert.equal(decision.containmentRequired, true);
    assert.equal(decision.newCriticalPaths, 2);
  });

  it("surfaces NEW_CRITICAL_PATH when an existing sensitive resource promotes to production without changing graph topology", () => {
    const approved: CompromiseSimulationGraph = {
      nodes: [
        {
          id: "agent:finance",
          workspaceId: "workspace-a",
          type: "agent",
        },
        {
          id: "capability:read",
          workspaceId: "workspace-a",
          type: "capability",
        },
        {
          id: "resource:customer-ledger",
          workspaceId: "workspace-a",
          type: "resource",
          sensitive: true,
          environment: "staging",
        },
      ],
      edges: [
        {
          id: "e1",
          workspaceId: "workspace-a",
          from: "agent:finance",
          to: "capability:read",
          type: "GRANTS",
        },
        {
          id: "e2",
          workspaceId: "workspace-a",
          from: "capability:read",
          to: "resource:customer-ledger",
          type: "REACHES",
        },
      ],
    };

    const observed: CompromiseSimulationGraph = {
      nodes: approved.nodes.map((node) =>
        node.id === "resource:customer-ledger"
          ? { ...node, environment: "production" }
          : node,
      ),
      edges: approved.edges,
    };

    const engine = new AuthorityDriftEngine();
    const result = engine.detect({
      workspaceId: "workspace-a",
      agentId: "finance",
      approvedGraph: approved,
      observedGraph: observed,
    });

    assert.deepEqual(result.impact.newReachableResources, []);
    assert.deepEqual(result.impact.newSensitiveResources, []);
    assert.deepEqual(result.impact.newProductionResources, [
      "resource:customer-ledger",
    ]);
    assert.deepEqual(result.impact.newPaths, []);
    assert.equal(result.impact.criticalPathDelta, 1);
    assert.equal(result.impact.newCriticalPaths.length, 1);
    assert.equal(result.pathChanges.length, 1);
    assert.equal(result.pathChanges[0].reason, "NEW_CRITICAL_PATH");
    assert.equal(result.pathChanges[0].severity, "CRITICAL");
  });

  it("excludes already-approved critical paths while classifying new paths to approved critical vs non-critical production resources accurately", () => {
    const base = baseApprovedProductionGraph();
    const approved: CompromiseSimulationGraph = {
      nodes: [
        ...base.nodes,
        {
          id: "resource:prod-vault",
          workspaceId: "workspace-a",
          type: "resource",
          sensitive: true,
          environment: "production",
        },
      ],
      edges: [
        ...base.edges,
        {
          id: "e6",
          workspaceId: "workspace-a",
          from: "provider:warehouse",
          to: "resource:prod-vault",
          type: "REACHES",
        },
      ],
    };

    const observed: CompromiseSimulationGraph = {
      nodes: [
        ...approved.nodes,
        {
          id: "capability:admin",
          workspaceId: "workspace-a",
          type: "capability",
        },
      ],
      edges: [
        ...approved.edges,
        {
          id: "e7",
          workspaceId: "workspace-a",
          from: "identity:finance",
          to: "capability:admin",
          type: "GRANTS",
        },
        {
          id: "e8",
          workspaceId: "workspace-a",
          from: "capability:admin",
          to: "tool:query",
          type: "USES",
        },
      ],
    };

    const engine = new AuthorityDriftEngine();
    const result = engine.detect({
      workspaceId: "workspace-a",
      agentId: "finance",
      approvedGraph: approved,
      observedGraph: observed,
    });

    assert.deepEqual(result.impact.newReachableResources, []);
    assert.deepEqual(result.impact.newSensitiveResources, []);
    assert.deepEqual(result.impact.newProductionResources, []);
    assert.equal(result.approved.criticalPaths, 1);
    assert.equal(result.observed.criticalPaths, 2);
    assert.equal(result.impact.criticalPathDelta, 1);
    assert.equal(result.impact.newCriticalPaths.length, 1);
    assert.ok(
      result.impact.newCriticalPaths[0].nodeIds.includes(
        "capability:admin",
      ),
    );

    assert.equal(result.pathChanges.length, 2);

    const analyticsChange = result.pathChanges.find(
      (change) =>
        change.path.nodeIds[change.path.nodeIds.length - 1] ===
        "resource:analytics",
    );
    const vaultChange = result.pathChanges.find(
      (change) =>
        change.path.nodeIds[change.path.nodeIds.length - 1] ===
        "resource:prod-vault",
    );

    assert.ok(analyticsChange);
    assert.equal(analyticsChange.reason, "PATH_EXPANSION");
    assert.equal(analyticsChange.severity, "LOW");

    assert.ok(vaultChange);
    assert.equal(vaultChange.reason, "NEW_CRITICAL_PATH");
    assert.equal(vaultChange.severity, "CRITICAL");
  });
});

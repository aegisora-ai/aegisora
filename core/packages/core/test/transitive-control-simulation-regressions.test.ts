import assert from "node:assert/strict";
import {
  AuthorityAwareExecutionControlEngine,
  CompromiseSimulationEngine,
  TransitiveAuthorityEngine,
  type CompromiseSimulationGraph,
  type TransitiveAuthorityResult,
} from "../src";

function runTransitiveDepthLimitTest() {
  const graph: CompromiseSimulationGraph = {
    nodes: [
      { id: "agent:a", workspaceId: "ws-1", type: "agent" },
      { id: "agent:b", workspaceId: "ws-1", type: "agent" },
      { id: "agent:c", workspaceId: "ws-1", type: "agent" },
      { id: "identity:c", workspaceId: "ws-1", type: "identity" },
      { id: "capability:db", workspaceId: "ws-1", type: "capability" },
      {
        id: "resource:prod-db",
        workspaceId: "ws-1",
        type: "resource",
        sensitive: true,
        environment: "production",
      },
    ],
    edges: [
      {
        id: "del-ab",
        workspaceId: "ws-1",
        from: "agent:a",
        to: "agent:b",
        type: "DELEGATES_TO",
      },
      {
        id: "del-bc",
        workspaceId: "ws-1",
        from: "agent:b",
        to: "agent:c",
        type: "DELEGATES_TO",
      },
      {
        id: "id-c",
        workspaceId: "ws-1",
        from: "agent:c",
        to: "identity:c",
        type: "IDENTIFIED_AS",
      },
      {
        id: "cap-c",
        workspaceId: "ws-1",
        from: "identity:c",
        to: "capability:db",
        type: "GRANTS",
      },
      {
        id: "res-c",
        workspaceId: "ws-1",
        from: "capability:db",
        to: "resource:prod-db",
        type: "REACHES",
      },
    ],
  };

  const engine = new TransitiveAuthorityEngine();
  const result = engine.analyze({
    workspaceId: "ws-1",
    sourceAgentId: "a",
    graph,
    maxDelegationDepth: 1,
  });

  assert.deepEqual(result.transitivelyReachableAgentIds, ["b"]);
  assert.equal(result.reachableResources.includes("resource:prod-db"), false);
}

function runExecutionControlRestrictAuthorityTest() {
  const lowTransitive: TransitiveAuthorityResult = {
    workspaceId: "ws-1",
    sourceAgentId: "agent-1",
    directlyReachableAgentIds: [],
    transitivelyReachableAgentIds: [],
    delegationHops: [],
    delegationDepth: 0,
    reachableResources: [],
    sensitiveResources: [],
    productionResources: [],
    blastRadiusScore: 0,
    riskLevel: "LOW",
    transitivePaths: [],
  };

  const engine = new AuthorityAwareExecutionControlEngine();
  const decision = engine.decide({
    workspaceId: "ws-1",
    agentId: "agent-1",
    executionId: "exec-1",
    action: "tool.execute",
    resource: "echo",
    containmentAction: "RESTRICT_AUTHORITY",
    driftStatus: "NONE",
    driftScore: 0,
    transitiveAuthority: lowTransitive,
  });

  assert.notEqual(decision.decision, "ALLOW");
  assert.equal(decision.decision, "ESCALATE");
  assert.equal(decision.reasonCode, "APPROVAL_REQUIRED");
}

function runCompromiseSimulationIsolationTest() {
  const engine = new CompromiseSimulationEngine();

  const graph: CompromiseSimulationGraph = {
    nodes: [
      { id: "agent:shared", workspaceId: "ws-a", type: "agent" },
      { id: "identity:shared", workspaceId: "ws-a", type: "identity" },
      { id: "capability:cap", workspaceId: "ws-a", type: "capability" },
      {
        id: "resource:res-a",
        workspaceId: "ws-a",
        type: "resource",
        sensitive: false,
        environment: "staging",
      },
      // Same node IDs in ws-b must not shadow ws-a in nodesById.
      { id: "agent:shared", workspaceId: "ws-b", type: "agent" },
      { id: "identity:shared", workspaceId: "ws-b", type: "identity" },
      { id: "capability:cap", workspaceId: "ws-b", type: "capability" },
      { id: "agent:only-b", workspaceId: "ws-b", type: "agent" },
    ],
    edges: [
      {
        id: "e0",
        workspaceId: "ws-a",
        from: "agent:shared",
        to: "identity:shared",
        type: "IDENTIFIED_AS",
      },
      {
        id: "e1",
        workspaceId: "ws-a",
        from: "identity:shared",
        to: "capability:cap",
        type: "GRANTS",
      },
      {
        id: "e2",
        workspaceId: "ws-a",
        from: "capability:cap",
        to: "resource:res-a",
        type: "REACHES",
      },
    ],
  };

  assert.throws(
    () =>
      engine.simulate({
        workspaceId: "ws-a",
        agentId: "only-b",
        graph,
      }),
    /agent only-b not found/,
  );

  const simA = engine.simulate({
    workspaceId: "ws-a",
    agentId: "shared",
    graph,
  });
  assert.deepEqual(simA.after.exposure.reachableResources, ["resource:res-a"]);
}

runTransitiveDepthLimitTest();
runExecutionControlRestrictAuthorityTest();
runCompromiseSimulationIsolationTest();
console.log("transitive-control-simulation-regressions.test.ts passed");

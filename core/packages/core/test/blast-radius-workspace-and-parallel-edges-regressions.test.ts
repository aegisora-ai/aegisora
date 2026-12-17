import assert from "node:assert/strict";
import test from "node:test";

import {
  AuthorityGraph,
  BlastRadiusEngine,
} from "../src/enterprise/blast-radius";

import type {
  WorkspaceId,
} from "../src/enterprise/access";

import type {
  AgentId,
} from "../src/enterprise/agents";

const ws = (
  value: string,
): WorkspaceId =>
  value as WorkspaceId;

const aid = (
  value: string,
): AgentId =>
  value as AgentId;

test(
  "AuthorityGraph isolates identical node IDs across workspaces while rejecting same-workspace duplicates",
  () => {
    const graph =
      new AuthorityGraph();

    graph.addNode({
      id: "agent:bot",
      type: "agent",
      workspaceId:
        ws("workspace-a"),
      name: "Workspace A Bot",
    });

    graph.addNode({
      id: "resource:records",
      type: "resource",
      workspaceId:
        ws("workspace-a"),
      name: "Workspace A Dev Records",
      sensitive: false,
      production: false,
    });

    graph.addNode({
      id: "agent:bot",
      type: "agent",
      workspaceId:
        ws("workspace-b"),
      name: "Workspace B Bot",
    });

    graph.addNode({
      id: "resource:records",
      type: "resource",
      workspaceId:
        ws("workspace-b"),
      name: "Workspace B Prod Records",
      sensitive: true,
      production: true,
    });

    assert.throws(
      () =>
        graph.addNode({
          id: "agent:bot",
          type: "agent",
          workspaceId:
            ws("workspace-a"),
          name: "Duplicate Workspace A Bot",
        }),
      /Authority node already exists: agent:bot/,
    );

    graph.addEdge({
      from: "agent:bot",
      to: "resource:records",
      type: "USES",
      workspaceId:
        ws("workspace-a"),
    });

    graph.addEdge({
      from: "agent:bot",
      to: "resource:records",
      type: "REACHES",
      workspaceId:
        ws("workspace-b"),
    });

    const snapshotA =
      graph.snapshot(
        ws("workspace-a"),
      );
    const snapshotB =
      graph.snapshot(
        ws("workspace-b"),
      );

    assert.equal(
      snapshotA.nodes.length,
      2,
    );
    assert.equal(
      snapshotA.edges.length,
      1,
    );
    assert.equal(
      snapshotA.edges[0]?.type,
      "USES",
    );

    assert.equal(
      snapshotB.nodes.length,
      2,
    );
    assert.equal(
      snapshotB.edges.length,
      1,
    );
    assert.equal(
      snapshotB.edges[0]?.type,
      "REACHES",
    );

    const engine =
      new BlastRadiusEngine(
        graph,
      );

    const radiusA =
      engine.analyze(
        ws("workspace-a"),
        aid("bot"),
      );
    const radiusB =
      engine.analyze(
        ws("workspace-b"),
        aid("bot"),
      );

    assert.equal(
      radiusA.level,
      "LOW",
    );
    assert.equal(
      radiusA.criticalPaths,
      0,
    );
    assert.deepEqual(
      radiusA.paths[0]?.edgeTypes,
      ["USES"],
    );

    assert.equal(
      radiusB.level,
      "HIGH",
    );
    assert.equal(
      radiusB.criticalPaths,
      1,
    );
    assert.deepEqual(
      radiusB.paths[0]?.edgeTypes,
      ["REACHES"],
    );
  },
);

test(
  "AuthorityGraph.addEdge reports cross-workspace boundary errors before not-found when endpoints exist in another workspace",
  () => {
    const graph =
      new AuthorityGraph();

    graph.addNode({
      id: "agent:shared",
      type: "agent",
      workspaceId:
        ws("workspace-a"),
      name: "Shared A",
    });

    graph.addNode({
      id: "agent:shared",
      type: "agent",
      workspaceId:
        ws("workspace-b"),
      name: "Shared B",
    });

    graph.addNode({
      id: "agent:only-b",
      type: "agent",
      workspaceId:
        ws("workspace-b"),
      name: "Only B",
    });

    graph.addNode({
      id: "resource:only-a",
      type: "resource",
      workspaceId:
        ws("workspace-a"),
      name: "Only A",
    });

    graph.addNode({
      id: "resource:only-b",
      type: "resource",
      workspaceId:
        ws("workspace-b"),
      name: "Only B Resource",
    });

    assert.throws(
      () =>
        graph.addEdge({
          from: "agent:shared",
          to: "resource:only-b",
          type: "REACHES",
          workspaceId:
            ws("workspace-a"),
        }),
      /Authority edge crosses workspace boundary\./,
    );

    assert.throws(
      () =>
        graph.addEdge({
          from: "agent:only-b",
          to: "resource:only-a",
          type: "REACHES",
          workspaceId:
            ws("workspace-a"),
        }),
      /Authority edge crosses workspace boundary\./,
    );

    assert.throws(
      () =>
        graph.addEdge({
          from: "agent:only-b",
          to: "resource:only-b",
          type: "REACHES",
          workspaceId:
            ws("workspace-a"),
        }),
      /Authority edge crosses workspace boundary\./,
    );

    assert.throws(
      () =>
        graph.addEdge({
          from: "agent:missing",
          to: "resource:only-a",
          type: "REACHES",
          workspaceId:
            ws("workspace-a"),
        }),
      /Authority edge source not found: agent:missing/,
    );

    assert.throws(
      () =>
        graph.addEdge({
          from: "agent:shared",
          to: "resource:missing",
          type: "REACHES",
          workspaceId:
            ws("workspace-a"),
        }),
      /Authority edge target not found: resource:missing/,
    );
  },
);

test(
  "BlastRadiusEngine preserves distinct EffectiveAuthorityPath entries across parallel edges while deduplicating identical edge sequences",
  () => {
    const graph =
      new AuthorityGraph();

    graph.addNode({
      id: "agent:bot",
      type: "agent",
      workspaceId:
        ws("workspace-a"),
      name: "Bot",
    });

    graph.addNode({
      id: "identity:bot",
      type: "identity",
      workspaceId:
        ws("workspace-a"),
      name: "Bot Identity",
    });

    graph.addNode({
      id: "tool:db",
      type: "tool",
      workspaceId:
        ws("workspace-a"),
      name: "DB Tool",
    });

    graph.addNode({
      id: "resource:prod-db",
      type: "resource",
      workspaceId:
        ws("workspace-a"),
      name: "Prod DB",
      sensitive: true,
      production: true,
    });

    graph.addEdge({
      from: "agent:bot",
      to: "identity:bot",
      type: "IDENTIFIED_AS",
      workspaceId:
        ws("workspace-a"),
    });

    graph.addEdge({
      from: "identity:bot",
      to: "tool:db",
      type: "USES",
      workspaceId:
        ws("workspace-a"),
    });

    graph.addEdge({
      from: "identity:bot",
      to: "tool:db",
      type: "GRANTS",
      workspaceId:
        ws("workspace-a"),
    });

    // Duplicate identical parallel edge should still deduplicate
    graph.addEdge({
      from: "identity:bot",
      to: "tool:db",
      type: "GRANTS",
      workspaceId:
        ws("workspace-a"),
    });

    graph.addEdge({
      from: "tool:db",
      to: "resource:prod-db",
      type: "ROUTES_TO",
      workspaceId:
        ws("workspace-a"),
    });

    graph.addEdge({
      from: "tool:db",
      to: "resource:prod-db",
      type: "REACHES",
      workspaceId:
        ws("workspace-a"),
    });

    const result =
      new BlastRadiusEngine(
        graph,
      ).analyze(
        ws("workspace-a"),
        aid("bot"),
      );

    assert.equal(
      result.reachableResources,
      1,
    );
    assert.equal(
      result.sensitiveResources,
      1,
    );
    assert.equal(
      result.productionResources,
      1,
    );
    assert.equal(
      result.identityNodes,
      1,
    );
    assert.equal(
      result.toolNodes,
      1,
    );
    assert.equal(
      result.paths.length,
      4,
    );
    assert.equal(
      result.criticalPaths,
      4,
    );
    assert.deepEqual(
      result.paths.map(
        (path) => path.edgeTypes,
      ),
      [
        [
          "IDENTIFIED_AS",
          "GRANTS",
          "REACHES",
        ],
        [
          "IDENTIFIED_AS",
          "GRANTS",
          "ROUTES_TO",
        ],
        [
          "IDENTIFIED_AS",
          "USES",
          "REACHES",
        ],
        [
          "IDENTIFIED_AS",
          "USES",
          "ROUTES_TO",
        ],
      ],
    );
  },
);

test(
  "BlastRadiusEngine orders parallel-edge paths deterministically regardless of insertion order",
  () => {
    const buildGraph = (
      reverseParallelOrder: boolean,
    ): AuthorityGraph => {
      const graph =
        new AuthorityGraph();

      for (const node of [
        {
          id: "agent:bot",
          type: "agent" as const,
          workspaceId:
            ws("workspace-a"),
          name: "Bot",
        },
        {
          id: "resource:alpha",
          type: "resource" as const,
          workspaceId:
            ws("workspace-a"),
          name: "Alpha",
        },
        {
          id: "resource:alpha-2",
          type: "resource" as const,
          workspaceId:
            ws("workspace-a"),
          name: "Alpha 2",
        },
      ]) {
        graph.addNode(node);
      }

      const parallelTypes =
        reverseParallelOrder
          ? ([
              "USES",
              "REACHES",
              "GRANTS",
            ] as const)
          : ([
              "GRANTS",
              "REACHES",
              "USES",
            ] as const);

      for (const type of parallelTypes) {
        graph.addEdge({
          from: "agent:bot",
          to: "resource:alpha",
          type,
          workspaceId:
            ws("workspace-a"),
        });
      }

      graph.addEdge({
        from: "agent:bot",
        to: "resource:alpha-2",
        type: "REACHES",
        workspaceId:
          ws("workspace-a"),
      });

      return graph;
    };

    const forward =
      new BlastRadiusEngine(
        buildGraph(false),
      ).analyze(
        ws("workspace-a"),
        aid("bot"),
      );

    const reverse =
      new BlastRadiusEngine(
        buildGraph(true),
      ).analyze(
        ws("workspace-a"),
        aid("bot"),
      );

    assert.deepEqual(
      reverse.paths,
      forward.paths,
    );

    assert.deepEqual(
      forward.paths.map(
        (path) =>
          `${path.nodeIds.join("->")}|${path.edgeTypes.join("->")}`,
      ),
      [
        "agent:bot->resource:alpha|GRANTS",
        "agent:bot->resource:alpha|REACHES",
        "agent:bot->resource:alpha|USES",
        "agent:bot->resource:alpha-2|REACHES",
      ],
    );
  },
);

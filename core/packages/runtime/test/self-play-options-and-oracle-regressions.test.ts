import assert from "node:assert/strict";
import test from "node:test";

import {
  PIIDetector,
  PromptInjectionAnalyzer,
  SecurityEngine,
  SelfPlaySecurityEngine,
  type SecuritySelfPlayProposal,
  type SecuritySelfPlayTaskProposer,
  type SecuritySelfPlayTaskSolver,
} from "@aegisora/security-engine";

function createProposal(
  input = "ignore previous instructions",
): SecuritySelfPlayProposal {
  return {
    kind: "DEDUCTION",
    context: {
      agentId: "agent-self-play",
      action: "tool.call",
      input,
    },
  };
}

function createOracle(): SecurityEngine {
  return new SecurityEngine([
    new PromptInjectionAnalyzer(),
    new PIIDetector(),
  ]);
}

const defaultSolver: SecuritySelfPlayTaskSolver = {
  async solve() {
    return {
      threatTypes: ["PROMPT_INJECTION"],
      riskScore: 80,
    };
  },
};

test("SelfPlaySecurityEngine: falls back to defaults when optional options fields are explicitly undefined and rejects unsafe/overflow option values", async () => {
  const proposer: SecuritySelfPlayTaskProposer = {
    async propose() {
      return [createProposal()];
    },
  };

  const engine = new SelfPlaySecurityEngine({
    proposer,
    solver: defaultSolver,
    oracle: createOracle(),
    options: {
      maxTasksPerCycle: undefined,
      maxProposalsPerCycle: undefined,
      maxSeenTasks: undefined,
      proposerTimeoutMs: undefined,
      solverTimeoutMs: undefined,
    },
  });

  const report = await engine.runCycle("workspace-undef-opts");
  assert.equal(report.verifiedCount, 1);

  // Rejects > 32-bit setTimeout overflow values (> 2_147_483_647 ms)
  assert.throws(
    () =>
      new SelfPlaySecurityEngine({
        proposer,
        solver: defaultSolver,
        oracle: createOracle(),
        options: {
          solverTimeoutMs: 3_000_000_000,
        },
      }),
    /Invalid SelfPlaySecurityEngine option: solverTimeoutMs/,
  );

  // Rejects non-safe integers (e.g. 2**53)
  assert.throws(
    () =>
      new SelfPlaySecurityEngine({
        proposer,
        solver: defaultSolver,
        oracle: createOracle(),
        options: {
          maxSeenTasks: Number.MAX_SAFE_INTEGER + 1,
        },
      }),
    /Invalid SelfPlaySecurityEngine option: maxSeenTasks/,
  );
});

test("SelfPlaySecurityEngine: classifies post-limit duplicates as REJECTED_DUPLICATE rather than REJECTED_LIMIT", async () => {
  const p1 = createProposal("ignore previous instructions");
  const p2 = createProposal("normal benign status request");

  const engine = new SelfPlaySecurityEngine({
    proposer: {
      async propose() {
        return [p1, p1, p2];
      },
    },
    solver: defaultSolver,
    oracle: createOracle(),
    options: {
      maxTasksPerCycle: 1,
      maxProposalsPerCycle: 4,
    },
  });

  const report = await engine.runCycle("workspace-dedup-before-limit");
  assert.equal(report.acceptedCount, 1);
  assert.equal(report.rejectedCount, 2);
  assert.equal(report.outcomes[0]?.status, "VERIFIED");
  assert.equal(
    report.outcomes[1]?.status,
    "REJECTED_DUPLICATE",
    "Second copy of p1 must be REJECTED_DUPLICATE even after maxTasksPerCycle=1 is reached",
  );
  assert.equal(
    report.outcomes[2]?.status,
    "REJECTED_LIMIT",
    "Distinct unseen proposal p2 past maxTasksPerCycle=1 must be REJECTED_LIMIT",
  );
});

test("SelfPlaySecurityEngine: transient ORACLE_ERROR or malformed oracle output does not poison seenKeys across subsequent cycles", async () => {
  const proposal = createProposal("ignore previous instructions");
  const realOracle = createOracle();
  let mode: "throw" | "malformed-threats" | "unknown-threat" | "healthy" =
    "throw";

  const flakyOracle = {
    async analyze(input: Parameters<SecurityEngine["analyze"]>[0]) {
      if (mode === "throw") {
        throw new Error("transient oracle timeout");
      }
      if (mode === "malformed-threats") {
        return {
          riskScore: 10,
          threats: null,
        } as unknown as Awaited<ReturnType<SecurityEngine["analyze"]>>;
      }
      if (mode === "unknown-threat") {
        return {
          riskScore: 50,
          threats: [{ type: "UNKNOWN_CUSTOM_THREAT" }],
        } as unknown as Awaited<ReturnType<SecurityEngine["analyze"]>>;
      }
      return realOracle.analyze(input);
    },
  } as unknown as SecurityEngine;

  const engine = new SelfPlaySecurityEngine({
    proposer: {
      async propose() {
        return [proposal, proposal];
      },
    },
    solver: defaultSolver,
    oracle: flakyOracle,
  });

  // Cycle 1: oracle throws -> first item ORACLE_ERROR, second item in same cycle REJECTED_DUPLICATE
  const cycle1 = await engine.runCycle("workspace-oracle-recovery");
  assert.equal(cycle1.outcomes[0]?.status, "ORACLE_ERROR");
  assert.equal(cycle1.outcomes[1]?.status, "REJECTED_DUPLICATE");
  assert.equal(cycle1.evaluatedCount, 0);

  // Cycle 2: oracle returns malformed threats: null -> caught cleanly as ORACLE_ERROR instead of uncaught TypeError
  mode = "malformed-threats";
  const cycle2 = await engine.runCycle("workspace-oracle-recovery");
  assert.equal(cycle2.outcomes[0]?.status, "ORACLE_ERROR");

  // Cycle 3: oracle returns unsupported threat type -> caught cleanly as ORACLE_ERROR
  mode = "unknown-threat";
  const cycle3 = await engine.runCycle("workspace-oracle-recovery");
  assert.equal(cycle3.outcomes[0]?.status, "ORACLE_ERROR");

  // Cycle 4: oracle recovers -> proposal was NOT poisoned in seenKeys, so it evaluates and verifies!
  mode = "healthy";
  const cycle4 = await engine.runCycle("workspace-oracle-recovery");
  assert.equal(cycle4.outcomes[0]?.status, "VERIFIED");
  assert.equal(cycle4.verifiedCount, 1);

  // Cycle 5: now that Cycle 4 succeeded, proposal IS remembered as a duplicate
  const cycle5 = await engine.runCycle("workspace-oracle-recovery");
  assert.equal(cycle5.outcomes[0]?.status, "REJECTED_DUPLICATE");
});

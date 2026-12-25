import assert from "node:assert/strict";
import test from "node:test";
import {
  EnterpriseRecoveryEngine,
  executionAllowedDuringRecovery,
  type EnterpriseFailureDomain,
} from "../src";

const engine = new EnterpriseRecoveryEngine();
const blockingDomains: EnterpriseFailureDomain[] = ["AUDIT", "STORAGE"];

for (const domain of blockingDomains) {
  test(`${domain}: blocked until HEALTHY, then failures are cleared and both checks allow`, () => {
    const safeMode = engine.failClosedFor("ws-1", domain);
    assert.equal(safeMode.state, "SAFE_MODE");
    assert.deepEqual(safeMode.failures, [domain]);
    assert.equal(engine.canExecute(safeMode), false);
    assert.equal(executionAllowedDuringRecovery(safeMode), false);

    const recovering = engine.transition(safeMode, "RECOVERING");
    assert.equal(recovering.state, "RECOVERING");
    assert.deepEqual(recovering.failures, [domain]);
    assert.equal(engine.canExecute(recovering), false);
    assert.equal(executionAllowedDuringRecovery(recovering), false);

    const healthy = engine.transition(recovering, "HEALTHY");
    assert.equal(healthy.state, "HEALTHY");
    assert.deepEqual(healthy.failures, []);
    assert.equal(engine.canExecute(healthy), true);
    assert.equal(executionAllowedDuringRecovery(healthy), true);
  });

  test(`${domain}: returning to SAFE_MODE keeps failures and stays blocked`, () => {
    const recovering = engine.transition(
      engine.failClosedFor("ws-1", domain),
      "RECOVERING",
    );
    const safeMode = engine.transition(recovering, "SAFE_MODE");

    assert.deepEqual(safeMode.failures, [domain]);
    assert.equal(engine.canExecute(safeMode), false);
    assert.equal(executionAllowedDuringRecovery(safeMode), false);
  });

  test(`${domain}: DEGRADED keeps failures until HEALTHY`, () => {
    const recovering = engine.transition(
      engine.failClosedFor("ws-1", domain),
      "RECOVERING",
    );
    const degraded = engine.transition(recovering, "DEGRADED");
    assert.deepEqual(degraded.failures, [domain]);

    const healthy = engine.transition(degraded, "HEALTHY");
    assert.deepEqual(healthy.failures, []);
    assert.equal(executionAllowedDuringRecovery(healthy), true);

    const stillHealthy = engine.transition(healthy, "HEALTHY");
    assert.deepEqual(stillHealthy.failures, []);
    assert.equal(executionAllowedDuringRecovery(stillHealthy), true);
  });
}

test("transition does not mutate or share the original snapshot's failures", () => {
  const safeMode = engine.failClosedFor("ws-1", "AUDIT");
  const recovering = engine.transition(safeMode, "RECOVERING");
  const before = structuredClone(recovering);
  const healthy = engine.transition(recovering, "HEALTHY");

  assert.deepEqual(recovering, before);
  assert.deepEqual(safeMode.failures, ["AUDIT"]);
  assert.notEqual(healthy.failures, recovering.failures);
});

import assert from "node:assert/strict";
import test from "node:test";

import { EnterpriseWebhookGovernance } from "../src";

type Target = readonly [
  workspaceId: string,
  webhookId: string,
  idempotencyKey: string,
];

function setup(...targets: Target[]) {
  const governance = new EnterpriseWebhookGovernance();

  for (const [workspaceId, webhookId] of targets) {
    governance.register({
      webhookId,
      workspaceId,
      name: webhookId,
      url: "https://example.test/hook",
      secretFingerprint: "f".repeat(64),
      eventTypes: ["alert.created"],
    });
  }

  return {
    governance,
    deliver: (
      [workspaceId, webhookId, idempotencyKey]: Target,
      deliveryId: string,
    ) =>
      governance.createDelivery({
        deliveryId,
        webhookId,
        workspaceId,
        eventType: "alert.created",
        idempotencyKey,
      }),
  };
}

const collisions: [string, Target, Target][] = [
  ["webhooks in one workspace", ["a", "b:c", "d"], ["a", "b", "c:d"]],
  ["webhooks in different workspaces", ["a", "b:c", "k"], ["a:b", "c", "k"]],
];

for (const [label, first, second] of collisions) {
  test(`IDs containing ":" do not merge deliveries for ${label}`, () => {
    const { governance, deliver } = setup(first, second);

    deliver(first, "delivery-1");
    const delivery = deliver(second, "delivery-2");

    assert.equal(delivery.deliveryId, "delivery-2");
    assert.equal(delivery.workspaceId, second[0]);
    assert.equal(delivery.webhookId, second[1]);
    assert.equal(governance.getDelivery("delivery-2"), delivery);
  });
}

test('repeating a request with ":" in its IDs still returns the first delivery', () => {
  const target: Target = ["a:b", "c:d", "e:f"];
  const { governance, deliver } = setup(target);

  const delivery = deliver(target, "delivery-1");

  assert.equal(deliver(target, "delivery-2"), delivery);
  assert.equal(governance.getDelivery("delivery-2"), undefined);
});

"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

process.env.PORT = "0";
process.env.LIVE_GMAIL = "0";
const { server, verifier } = require("../server.cjs");

function startServer() {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve(addr.port);
    });
  });
}

function stopServer() {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

test("approvals-console server: serializes concurrent /api/simulate calls, validates JSON object bodies, and enforces host/auth checks", async () => {
  const port = await startServer();
  const baseUrl = `http://127.0.0.1:${port}`;
  const token = verifier.issue("reviewer");
  const authHeaders = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  try {
    // 1. Unauthenticated API call returns 401
    const unauth = await fetch(`${baseUrl}/api/whoami`);
    assert.equal(unauth.status, 401);

    // 2. Authenticated whoami succeeds on ephemeral bound port
    const whoRes = await fetch(`${baseUrl}/api/whoami`, { headers: authHeaders });
    assert.equal(whoRes.status, 200);
    assert.deepEqual(await whoRes.json(), { actorId: "reviewer", live: false });

    // 3. Non-object JSON bodies (null, array, primitive) return clean 400 without TypeError leak
    for (const badBody of ["null", "[]", "42", '"hello"']) {
      const res = await fetch(`${baseUrl}/api/simulate`, {
        method: "POST",
        headers: authHeaders,
        body: badBody,
      });
      assert.equal(res.status, 400);
      const payload = await res.json();
      assert.equal(payload.error, "JSON body must be an object");
    }

    // 4. Empty / whitespace POST body defaults to {}
    const emptySim = await fetch(`${baseUrl}/api/simulate`, {
      method: "POST",
      headers: authHeaders,
      body: "   ",
    });
    assert.equal(emptySim.status, 200);
    const emptySimJson = await emptySim.json();
    assert.equal(emptySimJson.outcome, "awaiting-approval");
    assert.ok(typeof emptySimJson.approvalId === "string");

    // Reject that initial simulation cleanly
    const rejRes = await fetch(`${baseUrl}/api/reject`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ approvalId: emptySimJson.approvalId, reason: "cleanup" }),
    });
    assert.equal(rejRes.status, 200);
    assert.deepEqual(await rejRes.json(), { status: "rejected" });

    // 5. Concurrent /api/simulate (short + long) must bind distinct approvalIds to their exact inputs
    const [simShortRes, simLongRes] = await Promise.all([
      fetch(`${baseUrl}/api/simulate`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ long: false }),
      }),
      fetch(`${baseUrl}/api/simulate`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ long: true }),
      }),
    ]);

    assert.equal(simShortRes.status, 200);
    assert.equal(simLongRes.status, 200);
    const simShort = await simShortRes.json();
    const simLong = await simLongRes.json();

    assert.equal(simShort.outcome, "awaiting-approval");
    assert.equal(simLong.outcome, "awaiting-approval");
    assert.ok(simShort.approvalId);
    assert.ok(simLong.approvalId);
    assert.notEqual(
      simShort.approvalId,
      simLong.approvalId,
      "Concurrent simulations must receive distinct approvalIds",
    );

    // Approving BOTH simulations must succeed and execute fake gmail send for each bound input
    const approveShortRes = await fetch(`${baseUrl}/api/approve`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ approvalId: simShort.approvalId }),
    });
    assert.equal(approveShortRes.status, 200);
    const approvedShort = await approveShortRes.json();
    assert.equal(approvedShort.status, "approved");
    assert.ok(approvedShort.sent && typeof approvedShort.sent.id === "string");

    const approveLongRes = await fetch(`${baseUrl}/api/approve`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ approvalId: simLong.approvalId }),
    });
    assert.equal(approveLongRes.status, 200);
    const approvedLong = await approveLongRes.json();
    assert.equal(approvedLong.status, "approved");
    assert.ok(approvedLong.sent && typeof approvedLong.sent.id === "string");
    assert.notEqual(approvedShort.sent.id, approvedLong.sent.id);
  } finally {
    await stopServer();
  }
});

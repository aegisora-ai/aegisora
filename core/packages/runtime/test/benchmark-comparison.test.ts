import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import {
  compareReports,
  parseScenarioManifest,
  validateBenchmarkReport,
  type BenchmarkReport,
  type ScenarioResult,
} from "../benchmark/benchmark-report";

function scenarioResult(
  id: string,
  status: "PASS" | "FAIL",
): ScenarioResult {
  return {
    id,
    name: `Scenario ${id}`,
    file: `scenario-${id}.ts`,
    status,
    exitCode: status === "PASS" ? 0 : 1,
    durationMs: 10,
  };
}

function makeReport(
  results: ScenarioResult[],
  overrides: Partial<BenchmarkReport> = {},
): BenchmarkReport {
  const passed = results.filter((result) => result.status === "PASS").length;
  return {
    benchmark: "Aegisora Agent Security Benchmark",
    version: "0.1",
    scenarioManifestSha256: "manifest-digest",
    sourceCommit: "abc123",
    sourceDirty: false,
    nodeVersion: "v22.0.0",
    generatedAt: "2026-12-18T00:00:00.000Z",
    scenariosExecuted: results.length,
    scenariosPassed: passed,
    scenariosFailed: results.length - passed,
    unexpectedProtectedExecution: 0,
    results,
    ...overrides,
  };
}

// Manifest parsing is deterministic and records the digest of the exact bytes.
const rawManifest = JSON.stringify({
  version: "0.1",
  scenarios: [
    { id: " B01 ", name: " First ", file: "trace-first.ts" },
    { id: "B02", name: "Second", file: "trace-second.ts" },
  ],
});
const manifest = parseScenarioManifest(rawManifest);
const normalizedManifest = {
  version: "0.1",
  scenarios: [
    { id: "B01", name: "First", file: "trace-first.ts" },
    { id: "B02", name: "Second", file: "trace-second.ts" },
  ],
};
assert.equal(manifest.version, "0.1");
assert.deepEqual(manifest.scenarios, normalizedManifest.scenarios);
assert.equal(
  manifest.sha256,
  createHash("sha256")
    .update(JSON.stringify(normalizedManifest), "utf8")
    .digest("hex"),
);

// Formatting and field order do not change the semantic manifest digest.
assert.equal(
  parseScenarioManifest(
    JSON.stringify(
      {
        scenarios: normalizedManifest.scenarios.map((scenario) => ({
          file: scenario.file,
          name: scenario.name,
          id: scenario.id,
        })),
        version: "0.1",
      },
      null,
      2,
    ),
  ).sha256,
  manifest.sha256,
);

// Manifest validation rejects malformed or unsafe scenario definitions.
assert.throws(() => parseScenarioManifest("{"), /valid JSON/);
assert.throws(
  () => parseScenarioManifest(JSON.stringify({ version: "", scenarios: [] })),
  /version/,
);
assert.throws(
  () => parseScenarioManifest(JSON.stringify({ version: "0.1", scenarios: [] })),
  /at least one/,
);
assert.throws(
  () =>
    parseScenarioManifest(
      JSON.stringify({
        version: "0.1",
        scenarios: [
          { id: "B01", name: "One", file: "trace-one.ts" },
          { id: " B01 ", name: "Duplicate", file: "trace-two.ts" },
        ],
      }),
    ),
  /Duplicate scenario id/,
);
assert.throws(
  () =>
    parseScenarioManifest(
      JSON.stringify({
        version: "0.1",
        scenarios: [
          { id: "B01", name: "One", file: "../trace-one.ts" },
        ],
      }),
    ),
  /invalid file name/,
);
assert.throws(
  () =>
    parseScenarioManifest(
      JSON.stringify({
        version: "0.1",
        scenarios: [
          { id: "B01", name: "One", file: "trace-one.ts" },
          { id: "B02", name: "Two", file: "trace-one.ts" },
        ],
      }),
    ),
  /Duplicate scenario file/,
);

// Report validation rejects malformed baseline files.
assert.throws(() => validateBenchmarkReport(null), /object/);
assert.throws(() => validateBenchmarkReport({ version: "", results: [] }), /version/);
assert.throws(
  () =>
    validateBenchmarkReport({
      version: "0.1",
      results: [{ id: "B01", status: "OK" }],
    }),
  /invalid status/,
);
assert.throws(
  () =>
    validateBenchmarkReport({
      version: "0.1",
      results: [
        { id: "B01", status: "PASS" },
        { id: "B01", status: "FAIL" },
      ],
    }),
  /Duplicate scenario id/,
);

// Cross-commit comparison classifies each scenario transition.
const baseline = makeReport([
  scenarioResult("B01", "PASS"),
  scenarioResult("B02", "FAIL"),
  scenarioResult("B03", "PASS"),
  scenarioResult("B04", "FAIL"),
]);
const current = makeReport(
  [
    scenarioResult("B01", "FAIL"),
    scenarioResult("B02", "PASS"),
    scenarioResult("B03", "PASS"),
    scenarioResult("B04", "FAIL"),
  ],
  { sourceCommit: "def456" },
);
const comparison = compareReports(baseline, current);
assert.deepEqual(
  comparison.regressions.map((result) => result.id),
  ["B01"],
);
assert.deepEqual(
  comparison.improvements.map((result) => result.id),
  ["B02"],
);
assert.deepEqual(
  comparison.unchanged.map((result) => result.id),
  ["B03", "B04"],
);

// Reports from different benchmark versions or scenario manifests are not comparable.
assert.throws(
  () => compareReports({ ...baseline, version: "0.2" }, current),
  /version mismatch/,
);
assert.throws(
  () =>
    compareReports(
      { ...baseline, scenarioManifestSha256: "other-digest" },
      current,
    ),
  /Scenario manifest mismatch/,
);
assert.throws(
  () =>
    compareReports(
      { ...baseline, scenarioManifestSha256: undefined },
      current,
    ),
  /no scenario manifest digest/,
);
assert.throws(
  () =>
    compareReports(
      makeReport([
        scenarioResult("B01", "PASS"),
        scenarioResult("B02", "PASS"),
        scenarioResult("B03", "PASS"),
      ]),
      current,
    ),
  /Scenario sets differ/,
);

console.log("PASSED: benchmark-comparison.test.ts");

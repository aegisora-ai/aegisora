import { createHash } from "node:crypto";

export interface Scenario {
  id: string;
  name: string;
  file: string;
}

export interface ScenarioManifest {
  version: string;
  scenarios: Scenario[];
}

export interface LoadedScenarioManifest extends ScenarioManifest {
  sha256: string;
}

export interface ScenarioResult extends Scenario {
  status: "PASS" | "FAIL";
  exitCode: number | null;
  durationMs: number;
}

export interface BenchmarkReport {
  benchmark: string;
  version: string;
  scenarioManifestSha256: string;
  sourceCommit: string;
  sourceDirty: boolean;
  nodeVersion: string;
  generatedAt: string;
  scenariosExecuted: number;
  scenariosPassed: number;
  scenariosFailed: number;
  unexpectedProtectedExecution: number;
  results: ScenarioResult[];
}

export interface ComparableReport {
  version: string;
  scenarioManifestSha256?: string;
  sourceCommit?: string;
  sourceDirty?: boolean;
  results: Array<Pick<ScenarioResult, "id" | "status">>;
}

export interface ReportComparison {
  regressions: ScenarioResult[];
  improvements: ScenarioResult[];
  unchanged: ScenarioResult[];
}

const SCENARIO_FILE = /^[A-Za-z0-9._-]+\.ts$/;

export function parseScenarioManifest(raw: string): LoadedScenarioManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Scenario manifest is not valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Scenario manifest must be an object");
  }
  const { version, scenarios } = parsed as {
    version?: unknown;
    scenarios?: unknown;
  };
  if (typeof version !== "string" || !version.trim()) {
    throw new Error("Scenario manifest requires a non-empty version");
  }
  if (!Array.isArray(scenarios) || scenarios.length === 0) {
    throw new Error("Scenario manifest requires at least one scenario");
  }

  const ids = new Set<string>();
  const files = new Set<string>();
  const normalized: Scenario[] = [];

  for (const entry of scenarios) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error("Each scenario must be an object");
    }
    const { id, name, file } = entry as {
      id?: unknown;
      name?: unknown;
      file?: unknown;
    };
    if (typeof id !== "string" || !id.trim()) {
      throw new Error("Each scenario requires a non-empty id");
    }
    if (typeof name !== "string" || !name.trim()) {
      throw new Error(`Scenario ${id} requires a non-empty name`);
    }
    if (typeof file !== "string" || !SCENARIO_FILE.test(file)) {
      throw new Error(`Scenario ${id} has an invalid file name`);
    }
    const normalizedId = id.trim();
    const normalizedName = name.trim();
    if (ids.has(normalizedId)) {
      throw new Error(`Duplicate scenario id: ${normalizedId}`);
    }
    if (files.has(file)) {
      throw new Error(`Duplicate scenario file: ${file}`);
    }
    ids.add(normalizedId);
    files.add(file);
    normalized.push({ id: normalizedId, name: normalizedName, file });
  }

  const normalizedVersion = version.trim();
  const semanticManifest = JSON.stringify({
    version: normalizedVersion,
    scenarios: normalized,
  });
  return {
    version: normalizedVersion,
    scenarios: normalized,
    sha256: createHash("sha256").update(semanticManifest, "utf8").digest("hex"),
  };
}

export function validateBenchmarkReport(value: unknown): ComparableReport {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Benchmark report must be an object");
  }
  const report = value as Partial<ComparableReport>;
  if (typeof report.version !== "string" || !report.version.trim()) {
    throw new Error("Benchmark report requires a version");
  }
  if (!Array.isArray(report.results) || report.results.length === 0) {
    throw new Error("Benchmark report requires results");
  }
  const ids = new Set<string>();
  for (const result of report.results) {
    if (!result || typeof result !== "object") {
      throw new Error("Each benchmark result must be an object");
    }
    if (typeof result.id !== "string" || !result.id.trim()) {
      throw new Error("Each benchmark result requires an id");
    }
    if (result.status !== "PASS" && result.status !== "FAIL") {
      throw new Error(`Scenario ${result.id} has an invalid status`);
    }
    if (ids.has(result.id)) {
      throw new Error(`Duplicate scenario id in report: ${result.id}`);
    }
    ids.add(result.id);
  }
  return report as ComparableReport;
}

export function compareReports(
  baselineInput: unknown,
  current: BenchmarkReport,
): ReportComparison {
  const baseline = validateBenchmarkReport(baselineInput);

  if (baseline.version !== current.version) {
    throw new Error(
      `Benchmark version mismatch: baseline ${baseline.version}, current ${current.version}`,
    );
  }
  if (!baseline.scenarioManifestSha256) {
    throw new Error(
      "Baseline report has no scenario manifest digest; regenerate it with this benchmark harness",
    );
  }
  if (baseline.scenarioManifestSha256 !== current.scenarioManifestSha256) {
    throw new Error(
      "Scenario manifest mismatch: baseline and current reports used different scenario definitions",
    );
  }

  const baselineIds = new Set(baseline.results.map((result) => result.id));
  const currentIds = new Set(current.results.map((result) => result.id));
  if (
    baselineIds.size !== currentIds.size ||
    [...baselineIds].some((id) => !currentIds.has(id))
  ) {
    throw new Error(
      "Scenario sets differ between baseline and current reports despite identical manifest digests",
    );
  }

  const comparison: ReportComparison = {
    regressions: [],
    improvements: [],
    unchanged: [],
  };
  const baselineById = new Map(
    baseline.results.map((result) => [result.id, result.status]),
  );

  for (const result of current.results) {
    const before = baselineById.get(result.id);
    if (before === "PASS" && result.status === "FAIL") {
      comparison.regressions.push(result);
    } else if (before === "FAIL" && result.status === "PASS") {
      comparison.improvements.push(result);
    } else {
      comparison.unchanged.push(result);
    }
  }

  return comparison;
}

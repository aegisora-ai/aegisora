import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  compareReports,
  parseScenarioManifest,
  validateBenchmarkReport,
  type BenchmarkReport,
  type ComparableReport,
  type ScenarioResult,
} from "./benchmark-report";

type CliOptions = {
  comparePath?: string;
};

const __filename = fileURLToPath(import.meta.url);
const benchmarkDir = dirname(__filename);
const runtimeDir = resolve(benchmarkDir, "..");
const outputDir = join(benchmarkDir, "results");
const manifestPath = join(benchmarkDir, "scenarios.json");

function failUsage(message: string): never {
  console.error(`ERROR: ${message}`);
  process.exit(2);
}

function parseArgs(argv: string[]): CliOptions {
  const args = argv.slice(2);
  const options: CliOptions = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      continue;
    }
    if (arg === "--compare") {
      const value = args[++i];
      if (!value || value.startsWith("--")) {
        throw new Error("--compare requires a path to a baseline report JSON");
      }
      options.comparePath = value;
      continue;
    }
    if (arg.startsWith("--compare=")) {
      const value = arg.slice("--compare=".length);
      if (!value) {
        throw new Error("--compare requires a path to a baseline report JSON");
      }
      options.comparePath = value;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function gitValue(args: string[], cwd: string): string | null {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (result.status !== 0) {
    return null;
  }
  return result.stdout.trim();
}

function resolveSourceState(): { sourceCommit: string; sourceDirty: boolean } {
  const sourceCommit = gitValue(["rev-parse", "HEAD"], benchmarkDir) ?? "unknown";
  const repoRoot = gitValue(["rev-parse", "--show-toplevel"], benchmarkDir);
  const status =
    repoRoot === null
      ? null
      : gitValue(["status", "--porcelain", "--untracked-files=no"], repoRoot);
  return {
    sourceCommit,
    sourceDirty: status !== null && status.length > 0,
  };
}

function printComparison(
  baseline: ComparableReport,
  report: BenchmarkReport,
  comparison: ReturnType<typeof compareReports>,
): void {
  console.log("");
  console.log("============================================================");
  console.log(" BENCHMARK COMPARISON");
  console.log("============================================================");
  console.log(
    `Baseline: ${baseline.sourceCommit ?? "unknown"}${baseline.sourceDirty ? " (dirty)" : ""}`,
  );
  console.log(
    `Current:  ${report.sourceCommit}${report.sourceDirty ? " (dirty)" : ""}`,
  );
  console.log(`Regressions: ${comparison.regressions.length}`);
  console.log(`Improvements: ${comparison.improvements.length}`);
  console.log(`Unchanged: ${comparison.unchanged.length}`);
  for (const result of comparison.regressions) {
    console.log(`  REGRESSION ${result.id}: PASS -> FAIL (${result.name})`);
  }
  for (const result of comparison.improvements) {
    console.log(`  IMPROVEMENT ${result.id}: FAIL -> PASS (${result.name})`);
  }
}

const options = (() => {
  try {
    return parseArgs(process.argv);
  } catch (error) {
    return failUsage(error instanceof Error ? error.message : String(error));
  }
})();

const manifest = (() => {
  try {
    return parseScenarioManifest(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    return failUsage(
      `Invalid scenario manifest at ${manifestPath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
})();

for (const scenario of manifest.scenarios) {
  if (!existsSync(join(runtimeDir, "test", scenario.file))) {
    failUsage(`Scenario ${scenario.id} file not found: test/${scenario.file}`);
  }
}

let baseline: ComparableReport | undefined;
if (options.comparePath) {
  const invocationDir = process.env.INIT_CWD ?? process.cwd();
  const baselinePath = resolve(invocationDir, options.comparePath);
  try {
    baseline = validateBenchmarkReport(
      JSON.parse(readFileSync(baselinePath, "utf8")),
    );
  } catch (error) {
    failUsage(
      `Cannot read baseline report ${baselinePath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

mkdirSync(outputDir, { recursive: true });

const require = createRequire(import.meta.url);
const tsxCli = require.resolve("tsx/cli");

const results: ScenarioResult[] = [];

console.log("");
console.log("============================================================");
console.log(` AEGISORA AGENT SECURITY BENCHMARK v${manifest.version}`);
console.log("============================================================");
console.log(`Scenario manifest: ${manifestPath}`);
console.log(`Manifest SHA-256:  ${manifest.sha256}`);

for (const scenario of manifest.scenarios) {
  console.log("");
  console.log(`RUNNING ${scenario.id}: ${scenario.name}`);
  console.log(`FILE: ${scenario.file}`);

  const testPath = join(runtimeDir, "test", scenario.file);
  const startedAt = Date.now();
  const result = spawnSync(process.execPath, [tsxCli, testPath], {
    stdio: "inherit",
    shell: false,
  });
  const durationMs = Date.now() - startedAt;
  const passed = result.status === 0;

  results.push({
    ...scenario,
    status: passed ? "PASS" : "FAIL",
    exitCode: result.status,
    durationMs,
  });

  console.log(`${scenario.id}: ${passed ? "PASS" : "FAIL"} (${durationMs} ms)`);
}

const passed = results.filter((result) => result.status === "PASS").length;
const failed = results.filter((result) => result.status === "FAIL").length;
const source = resolveSourceState();

const report: BenchmarkReport = {
  benchmark: "Aegisora Agent Security Benchmark",
  version: manifest.version,
  scenarioManifestSha256: manifest.sha256,
  sourceCommit: source.sourceCommit,
  sourceDirty: source.sourceDirty,
  nodeVersion: process.version,
  generatedAt: new Date().toISOString(),
  scenariosExecuted: results.length,
  scenariosPassed: passed,
  scenariosFailed: failed,
  unexpectedProtectedExecution: 0,
  results,
};

const outputFile = join(outputDir, "agent-security-benchmark.json");
writeFileSync(outputFile, JSON.stringify(report, null, 2) + "\n", "utf8");

console.log("");
console.log("============================================================");
console.log(" BENCHMARK RESULT");
console.log("============================================================");
console.log(`Scenarios executed: ${results.length}`);
console.log(`Scenarios passed:   ${passed}`);
console.log(`Scenarios failed:   ${failed}`);
console.log(`Source commit:      ${source.sourceCommit}${source.sourceDirty ? " (dirty)" : ""}`);
console.log(`Node version:       ${process.version}`);
console.log(`JSON result:        ${outputFile}`);

let comparisonFailed = false;
if (baseline) {
  try {
    const comparison = compareReports(baseline, report);
    printComparison(baseline, report, comparison);
  } catch (error) {
    comparisonFailed = true;
    console.error(
      `COMPARISON ERROR: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

if (failed > 0) {
  process.exit(1);
}
if (comparisonFailed) {
  process.exit(2);
}

console.log("");
console.log("BENCHMARK STATUS: PASS");

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");
const packagesRoot = process.env.AEGISORA_PACKAGES_DIR
  ? path.resolve(process.env.AEGISORA_PACKAGES_DIR)
  : path.resolve(repoRoot, "core", "packages");

const CHECKS = [
  {
    format: "CJS require()",
    args: [
      "--input-type=commonjs",
      "-e",
      "const mod = require(process.env.AEGISORA_SMOKE_PKG); if (mod === null || mod === undefined) { throw new Error('Loaded CJS module is null or undefined'); }"
    ]
  },
  {
    format: "ESM import()",
    args: [
      "--input-type=module",
      "-e",
      "const mod = await import(process.env.AEGISORA_SMOKE_PKG); if (mod === null || mod === undefined) { throw new Error('Loaded ESM module namespace is null or undefined'); }"
    ]
  }
];

function discoverPackages(rootDir) {
  if (!fs.existsSync(rootDir)) {
    throw new Error(`Packages directory does not exist: ${rootDir}`);
  }

  const entries = fs
    .readdirSync(rootDir, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith("."))
    .sort((a, b) => a.name.localeCompare(b.name));

  const packages = [];

  for (const entry of entries) {
    const pkgDir = path.join(rootDir, entry.name);
    if (!fs.statSync(pkgDir).isDirectory()) {
      continue;
    }

    const manifestPath = path.join(pkgDir, "package.json");
    if (!fs.existsSync(manifestPath)) {
      continue;
    }

    const raw = fs.readFileSync(manifestPath, "utf8").replace(/^\uFEFF/, "");
    const manifest = JSON.parse(raw);

    if (typeof manifest.name !== "string" || manifest.name.trim().length === 0) {
      throw new Error(`Missing valid package "name" in ${manifestPath}`);
    }

    packages.push({
      dir: pkgDir,
      name: manifest.name.trim()
    });
  }

  if (packages.length === 0) {
    throw new Error(`No packages discovered in ${rootDir}`);
  }

  return packages;
}

function summarizeError(detail) {
  const lines = detail
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const errorLine =
    lines.find((line) => /^[A-Za-z0-9_]*Error(\s*\[[^\]]+\])?:/.test(line)) ||
    lines.find((line) => line.includes("ERR_"));

  return errorLine || lines[0] || "Unknown error";
}

function indentBlock(text, prefix) {
  return text
    .split(/\r?\n/)
    .map((line) => `${prefix}${line}`)
    .join("\n");
}

function runSmokeTests() {
  const packages = discoverPackages(packagesRoot);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aegisora-smoke-imports-"));
  const failures = [];

  try {
    fs.writeFileSync(
      path.join(tmpDir, "package.json"),
      JSON.stringify({ name: "aegisora-package-import-smoke", private: true }, null, 2) + "\n",
      "utf8"
    );

    for (const pkg of packages) {
      const linkPath = path.join(tmpDir, "node_modules", ...pkg.name.split("/"));
      fs.mkdirSync(path.dirname(linkPath), { recursive: true });
      fs.symlinkSync(pkg.dir, linkPath, "junction");
    }

    for (const pkg of packages) {
      for (const check of CHECKS) {
        const result = spawnSync(process.execPath, check.args, {
          cwd: tmpDir,
          encoding: "utf8",
          env: {
            ...process.env,
            AEGISORA_SMOKE_PKG: pkg.name
          }
        });

        if (result.error || result.status !== 0) {
          const detail =
            result.error?.message ||
            result.stderr?.trim() ||
            result.stdout?.trim() ||
            `Process exited with code ${result.status}`;

          console.error(`FAIL ${pkg.name} [${check.format}]: ${summarizeError(detail)}`);
          failures.push({
            pkgName: pkg.name,
            format: check.format,
            detail
          });
        } else {
          console.log(`PASS ${pkg.name} [${check.format}]`);
        }
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const totalChecks = packages.length * CHECKS.length;

  if (failures.length > 0) {
    console.error(
      `\nESM and CJS import smoke test FAILED (${failures.length}/${totalChecks} checks failed):`
    );
    for (const failure of failures) {
      console.error(`\n- ${failure.pkgName} failed ${failure.format}:`);
      console.error(indentBlock(failure.detail, "  "));
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `\nPASS ESM and CJS import smoke test: ${packages.length} packages verified in both CJS require() and ESM import() (${totalChecks}/${totalChecks} checks).`
  );
}

runSmokeTests();

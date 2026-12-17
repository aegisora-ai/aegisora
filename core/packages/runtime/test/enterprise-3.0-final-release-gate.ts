import { execSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type Case = {
  name: string;
  cwd: string;
  args: string[];
};

const testDir = dirname(
  fileURLToPath(import.meta.url),
);

const runtimeRoot = dirname(
  testDir,
);

const coreRoot = resolve(
  runtimeRoot,
  "../core",
);

const pnpmCommand =
  process.platform === "win32"
    ? "pnpm.cmd"
    : "pnpm";

const cases: Case[] = [
  {
    name: "Core typecheck",
    cwd: coreRoot,
    args: [
      "exec",
      "tsc",
      "-p",
      "./tsconfig.json",
      "--noEmit",
    ],
  },
  {
    name: "Runtime typecheck",
    cwd: runtimeRoot,
    args: [
      "exec",
      "tsc",
      "-p",
      "./tsconfig.json",
      "--noEmit",
    ],
  },
  {
    name: "17A Entitlement Engine",
    cwd: coreRoot,
    args: [
      "exec",
      "tsx",
      "./test/enterprise-entitlement-engine.test.ts",
    ],
  },
  {
    name: "17B Runtime Entitlement Enforcement",
    cwd: runtimeRoot,
    args: [
      "exec",
      "tsx",
      "./test/trace-17b-entitlement-runtime-enforcement.test.ts",
    ],
  },
  {
    name: "Billing Contract",
    cwd: coreRoot,
    args: [
      "exec",
      "tsx",
      "./test/enterprise-billing-contract.test.ts",
    ],
  },
  {
    name: "Identity Contract",
    cwd: coreRoot,
    args: [
      "exec",
      "tsx",
      "./test/enterprise-identity-contract.test.ts",
    ],
  },
  {
    name: "Recovery Contract",
    cwd: coreRoot,
    args: [
      "exec",
      "tsx",
      "./test/enterprise-recovery-contract.test.ts",
    ],
  },
];

function run(test: Case): void {
  const command = [
    pnpmCommand,
    ...test.args.map((arg) => `"${arg.replaceAll('"', '""')}"`),
  ].join(" ");

  execSync(command, {
    cwd: test.cwd,
    stdio: "inherit",
    windowsHide: true,
    shell: true,
  });
}

let passed = 0;

for (const test of cases) {
  process.stdout.write(`\n[RUN ] ${test.name}\n`);

  try {
    run(test);
    console.log(`[PASS] ${test.name}`);
    passed++;
  } catch (error) {
    console.error(`[FAIL] ${test.name}`);

    if (error instanceof Error) {
      console.error(error.message);
    }
  }
}

console.log("");
console.log("============================================================");
console.log(`ENTERPRISE 3.0 RELEASE GATE: ${passed}/${cases.length}`);
console.log("============================================================");

if (passed !== cases.length) {
  console.error("RELEASE BLOCKED");
  process.exit(1);
}

console.log("RELEASE GATE GREEN");

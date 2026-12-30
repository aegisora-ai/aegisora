import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const migrationsDir = resolve(
  __dirname,
  "../../../supabase/migrations",
);

function readMigration(file: string): string {
  return readFileSync(join(migrationsDir, file), "utf8").replace(/--.*$/gm, "");
}

// 021 must run on the legacy production schema and on the one 001-020 create.
const migration = "021_production_schema_reconciliation.sql";
const sql = readMigration(migration);

const enumBody = /create type public\.workspace_role as enum \(([^)]*)\)/.exec(
  readMigration("002_enterprise_identity_workspace_rls.sql"),
);
assert.ok(enumBody, "002: public.workspace_role enum not found");
const roles = [...enumBody[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);

const comparedRoles = [
  ...sql.matchAll(/\bwm\.role\b[^=\n]*=\s*'([^']+)'/g),
].map((match) => match[1]);
assert.ok(comparedRoles.length > 0, `${migration}: no wm.role comparison found`);

for (const role of comparedRoles) {
  assert.ok(
    roles.includes(role),
    `${migration}: '${role}' is not a public.workspace_role value (${roles.join(", ")})`,
  );
}

// Columns of the legacy tables that 004 does not create.
const legacyColumns: Record<string, string[]> = {
  policies: ["enabled"],
  policy_versions: ["version", "conditions", "metadata", "enabled"],
};

for (const [table, columns] of Object.entries(legacyColumns)) {
  const update = new RegExp(`update public\\.${table}\\nset[^;]*;`).exec(sql);
  assert.ok(update, `${migration}: update of public.${table} not found`);
  const withoutLiterals = update[0].replace(/'[^']*'/g, "''");

  for (const column of columns) {
    assert.doesNotMatch(
      withoutLiterals,
      new RegExp(`\\b${column}\\b`),
      `${migration}: public.${table}.${column} does not exist on a fresh database`,
    );
  }
}

const constraints = [...sql.matchAll(/add constraint (\w+)/g)];
assert.ok(constraints.length > 0, `${migration}: no constraints found`);

for (const { 1: name, index } of constraints) {
  const block = sql.slice(sql.lastIndexOf("do $$", index), index);
  assert.ok(
    block.startsWith("do $$") &&
      !/\bend\s*\$\$;/i.test(block) &&
      block.includes("if not exists (") &&
      block.includes(`conname = '${name}'`),
    `${migration}: ${name} is added without checking that it already exists`,
  );
}

console.log(
  `Checked ${migration} against the schema created by 001-020: PASS`,
);

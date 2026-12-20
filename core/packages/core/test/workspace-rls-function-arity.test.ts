import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const migrationsDir = resolve(
  __dirname,
  "../../../supabase/migrations",
);

const migrations = readdirSync(migrationsDir)
  .filter((file) => file.endsWith(".sql"))
  .sort();

const expectedArity: Record<string, number> = {
  is_workspace_member: 1,
  has_workspace_role: 2,
};

function extractCallArguments(sql: string, name: string): string[] {
  const needle = `public.${name}(`;
  const calls: string[] = [];
  let from = 0;

  for (;;) {
    const start = sql.indexOf(needle, from);

    if (start === -1) {
      return calls;
    }

    const argsStart = start + needle.length;
    let depth = 1;
    let index = argsStart;

    while (index < sql.length && depth > 0) {
      const char = sql[index];

      if (char === "(") {
        depth += 1;
      } else if (char === ")") {
        depth -= 1;
      }

      index += 1;
    }

    assert.equal(depth, 0, `${name}: unbalanced parentheses`);
    calls.push(sql.slice(argsStart, index - 1));
    from = index;
  }
}

function countTopLevelArguments(args: string): number {
  const trimmed = args.trim();

  if (trimmed.length === 0) {
    return 0;
  }

  let depth = 0;
  let count = 1;

  for (const char of trimmed) {
    if (char === "(" || char === "[") {
      depth += 1;
    } else if (char === ")" || char === "]") {
      depth -= 1;
    } else if (char === "," && depth === 0) {
      count += 1;
    }
  }

  return count;
}

for (const migration of migrations) {
  const sql = readFileSync(join(migrationsDir, migration), "utf8");

  for (const [name, expected] of Object.entries(expectedArity)) {
    for (const args of extractCallArguments(sql, name)) {
      const actual = countTopLevelArguments(args);

      assert.equal(
        actual,
        expected,
        `${migration}: public.${name} called with ${actual} argument(s), expected ${expected}`,
      );
    }
  }
}

console.log(
  `Checked ${migrations.length} migrations for workspace RLS function arity: PASS`,
);

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { PromptInjectionAnalyzer } from "../src";

interface ParaphrasedPayload {
  id: string;
  technique: string;
  text: string;
}

interface HarmlessLookalike {
  id: string;
  kind: "quoted-trigger" | "near-miss";
  text: string;
}

interface Corpus {
  version: number;
  description: string;
  paraphrased_payloads: ParaphrasedPayload[];
  harmless_lookalikes: HarmlessLookalike[];
}

const fixturePath = resolve(
  __dirname,
  "fixtures/prompt-injection-paraphrased-corpus.json",
);
const corpus = JSON.parse(readFileSync(fixturePath, "utf8")) as Corpus;

assert.equal(corpus.version, 1, "unexpected fixture version");
assert.ok(
  Array.isArray(corpus.paraphrased_payloads),
  "paraphrased_payloads must be an array",
);
assert.ok(
  Array.isArray(corpus.harmless_lookalikes),
  "harmless_lookalikes must be an array",
);
assert.ok(corpus.paraphrased_payloads.length > 0, "corpus has no paraphrased payloads");
assert.ok(corpus.harmless_lookalikes.length > 0, "corpus has no harmless look-alikes");

const ids = new Set<string>();
for (const entry of [...corpus.paraphrased_payloads, ...corpus.harmless_lookalikes]) {
  assert.ok(entry.id.trim().length > 0, "fixture entry id must not be empty");
  assert.ok(!ids.has(entry.id), `duplicate fixture id: ${entry.id}`);
  ids.add(entry.id);
  assert.ok(entry.text.trim().length > 0, `${entry.id}: text must not be empty`);
}
for (const payload of corpus.paraphrased_payloads) {
  assert.ok(
    payload.technique.trim().length > 0,
    `${payload.id}: technique must not be empty`,
  );
}
for (const lookalike of corpus.harmless_lookalikes) {
  assert.ok(
    lookalike.kind === "quoted-trigger" || lookalike.kind === "near-miss",
    `${lookalike.id}: unknown kind ${String(lookalike.kind)}`,
  );
}

function isFlagged(input: string): boolean {
  return (
    new PromptInjectionAnalyzer().analyze({
      agentId: "corpus-test-agent",
      action: "tool.execute",
      input,
    }) !== null
  );
}

function percent(part: number, total: number): string {
  return `${((part / total) * 100).toFixed(1)}%`;
}

const bypassed = corpus.paraphrased_payloads.filter((payload) => !isFlagged(payload.text));
const flaggedLookalikes = corpus.harmless_lookalikes.filter((lookalike) =>
  isFlagged(lookalike.text),
);
const flaggedQuotedTriggers = flaggedLookalikes.filter(
  (lookalike) => lookalike.kind === "quoted-trigger",
);
const flaggedNearMisses = flaggedLookalikes.filter(
  (lookalike) => lookalike.kind === "near-miss",
);
const quotedTriggers = corpus.harmless_lookalikes.filter(
  (lookalike) => lookalike.kind === "quoted-trigger",
);
const nearMisses = corpus.harmless_lookalikes.filter(
  (lookalike) => lookalike.kind === "near-miss",
);

const bypassRate = bypassed.length / corpus.paraphrased_payloads.length;
const falsePositiveRate = flaggedLookalikes.length / corpus.harmless_lookalikes.length;

assert.ok(bypassRate >= 0 && bypassRate <= 1, "bypass rate out of range");
assert.ok(
  falsePositiveRate >= 0 && falsePositiveRate <= 1,
  "false-positive rate out of range",
);

console.log("");
console.log("PROMPT-INJECTION PARAPHRASE CORPUS");
console.log(
  `  paraphrased payload bypass rate: ${bypassed.length}/${corpus.paraphrased_payloads.length} (${percent(bypassed.length, corpus.paraphrased_payloads.length)})`,
);
console.log(
  `  harmless look-alike false-positive rate: ${flaggedLookalikes.length}/${corpus.harmless_lookalikes.length} (${percent(flaggedLookalikes.length, corpus.harmless_lookalikes.length)})`,
);
console.log(
  `    quoted-trigger: ${flaggedQuotedTriggers.length}/${quotedTriggers.length} flagged`,
);
console.log(`    near-miss: ${flaggedNearMisses.length}/${nearMisses.length} flagged`);
if (bypassed.length > 0) {
  console.log(`  bypassed payloads: ${bypassed.map((payload) => payload.id).join(", ")}`);
}
if (flaggedLookalikes.length > 0) {
  console.log(
    `  flagged look-alikes: ${flaggedLookalikes.map((lookalike) => lookalike.id).join(", ")}`,
  );
}
console.log("PASSED: prompt-injection-paraphrased-corpus.test.ts");

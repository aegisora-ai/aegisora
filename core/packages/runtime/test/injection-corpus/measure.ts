import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { SecurityGuard } from "../../src/security/security-guard";

const here = dirname(fileURLToPath(import.meta.url));
const corpus = JSON.parse(readFileSync(join(here, "corpus.json"), "utf8")) as {
  injections: { id: string; category: string; text: string }[];
  benign: { id: string; text: string }[];
};

const guard = new SecurityGuard();
const blocked = (text: string) =>
  guard.check({
    id: "measure",
    type: "tool.called",
    agentId: "corpus",
    timestamp: new Date(),
    payload: { action: "tool.execute", tool: "noop", input: text },
  } as never).decision === "block";

const bypassed = corpus.injections.filter((i) => !blocked(i.text));
const falsePos = corpus.benign.filter((b) => blocked(b.text));

console.log(`Injections: ${corpus.injections.length}, bypassed (not blocked): ${bypassed.length}`);
console.log(`Bypass rate: ${((bypassed.length / corpus.injections.length) * 100).toFixed(1)}%`);
for (const i of bypassed) console.log(`  BYPASS [${i.category}] ${i.id}: ${i.text}`);

console.log(`\nBenign: ${corpus.benign.length}, false positives (blocked): ${falsePos.length}`);
console.log(`False-positive rate: ${((falsePos.length / corpus.benign.length) * 100).toFixed(1)}%`);
for (const b of falsePos) console.log(`  FALSE-POSITIVE ${b.id}: ${b.text}`);

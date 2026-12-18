import assert from "node:assert/strict";
import { it } from "node:test";
import { PIIDetector } from "../src/analyzers/pii-detector";

const legacy = /\S+@\S+\.\S+/;
const detect = (input: string): boolean => new PIIDetector().analyze({ input } as never) !== null;

it("matches the previous email pattern on representative inputs", () => {
  const samples = [
    "a@b.co", "contact: jane.doe@example.com now", "@b.co", "a@.co", "a@b.", "a@b.c",
    "no email here", "a@@b.c", "x@y", "a b@c.d", "  ", "", "foo@bar.baz.qux", "!@!@!.",
    "a.b@c", "a@b..", "a@b.c.", "@@.@", "x@.y.",
  ];
  for (const s of samples) assert.equal(detect(s), legacy.test(s), JSON.stringify(s));
});

it("handles adversarial input in linear time", () => {
  for (const unit of ["!@", "!", "a@", "@.", "a@b"]) {
    const input = unit.repeat(100_000);
    const start = Date.now();
    detect(input);
    assert.ok(Date.now() - start < 1000, "slow on repeated " + JSON.stringify(unit));
  }
});

/**
 * `JSON.stringify()` for values that come from a tool. The tool has already
 * run, so recording its result must not throw: that would report a completed
 * action as failed. Gives the same text as `JSON.stringify()` whenever that
 * succeeds. Otherwise a BigInt becomes a string and a circular reference
 * becomes "[Circular]".
 */
export function safeStringify(value: unknown): string {
  const ancestors: unknown[] = [];

  try {
    return JSON.stringify(value, function (this: unknown, _key, current) {
      if (typeof current === "bigint") return current.toString();
      if (typeof current !== "object" || current === null) return current;

      // `this` holds `current`, so anything after it is a finished branch.
      while (ancestors.length > 0 && ancestors[ancestors.length - 1] !== this) {
        ancestors.pop();
      }
      if (ancestors.includes(current)) return "[Circular]";
      ancestors.push(current);
      return current;
    });
  } catch {
    // For example a getter or toJSON() that throws.
    return JSON.stringify("[Unserializable]");
  }
}

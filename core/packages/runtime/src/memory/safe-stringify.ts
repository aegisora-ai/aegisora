/**
 * `JSON.stringify()` for values that come from a tool. The tool has already
 * run, so recording its result must not throw: that would report a completed
 * action as failed. Gives the same text as `JSON.stringify()` whenever that
 * returns one. Otherwise a BigInt becomes a string, a circular reference
 * becomes "[Circular]", and a value without JSON text, such as `undefined`,
 * becomes its `String()` form.
 */
export function safeStringify(value: unknown): string {
  const ancestors: unknown[] = [];

  try {
    const text = JSON.stringify(value, function (this: unknown, _key, current) {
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

    // `undefined`, functions and symbols have no JSON text of their own.
    return text === undefined ? JSON.stringify(String(value)) : text;
  } catch {
    // For example a getter or toJSON() that throws.
    return JSON.stringify("[Unserializable]");
  }
}

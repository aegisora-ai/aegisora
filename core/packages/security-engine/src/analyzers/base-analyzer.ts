import type { SecurityContext, ThreatSignal } from "../types/security";

export interface SecurityAnalyzer {
  name: string;

  analyze(context: SecurityContext): ThreatSignal | null;
}

// Keys and values are scanned, but adjacent fields must not combine into a phrase.
const FIELD_SEPARATOR = "\u0000";

// Literal NUL bytes in input text must not forge field boundaries or split tokens.
function stripFieldSeparator(text: string): string {
  return text.replaceAll(FIELD_SEPARATOR, "");
}

/**
 * Extracts scannable text from arbitrary analyzer inputs, including cyclic,
 * null-prototype, BigInt-bearing, binary, and collection objects.
 */
function extractText(value: unknown, ancestors: WeakSet<object>): string {
  if (typeof value === "string") return stripFieldSeparator(value);
  if (value === undefined || value === null || typeof value === "function") {
    return "";
  }
  if (typeof value === "symbol") {
    return stripFieldSeparator(value.description ?? "");
  }
  if (typeof value !== "object") return String(value);

  if (value instanceof String || value instanceof Number || value instanceof Boolean) {
    return stripFieldSeparator(String(value.valueOf()));
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  }
  if (value instanceof URL) return stripFieldSeparator(value.href);
  if (value instanceof RegExp) return stripFieldSeparator(String(value));
  if (value instanceof ArrayBuffer) {
    return stripFieldSeparator(
      new TextDecoder().decode(new Uint8Array(value)),
    );
  }
  if (ArrayBuffer.isView(value)) {
    return stripFieldSeparator(
      new TextDecoder().decode(
        new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
      ),
    );
  }

  if (ancestors.has(value)) return "";
  ancestors.add(value);
  try {
    const parts: string[] = [];
    if (value instanceof Error) {
      if (value.name) parts.push(stripFieldSeparator(value.name));
      if (value.message) parts.push(stripFieldSeparator(value.message));
    }
    // Arrays and Sets stay space-joined so phrases split across adjacent items still match.
    if (Array.isArray(value)) {
      for (const item of value) {
        const text = extractText(item, ancestors);
        if (text) parts.push(text);
      }
      return parts.join(" ");
    }
    if (value instanceof Set) {
      for (const item of value) {
        const text = extractText(item, ancestors);
        if (text) parts.push(text);
      }
      return parts.join(" ");
    }
    if (value instanceof Map) {
      for (const [k, v] of value.entries()) {
        const kt = extractText(k, ancestors);
        const vt = extractText(v, ancestors);
        if (kt) parts.push(kt);
        if (vt) parts.push(vt);
      }
      return parts.join(FIELD_SEPARATOR);
    }
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      parts.push(stripFieldSeparator(key));
      try {
        const text = extractText(record[key], ancestors);
        if (text) parts.push(text);
      } catch {
        // Ignore throwing property accessors while continuing extraction.
      }
    }
    return parts.join(FIELD_SEPARATOR);
  } finally {
    ancestors.delete(value);
  }
}

export function normalizeAnalyzerInput(value: unknown): string {
  return extractText(value, new WeakSet<object>());
}

export interface RuntimeApprovalPreview {
  readonly resourceType?: string;
  readonly tool?: string;
  /** Clipped copy of the request input, safe to show to a human reviewer. */
  readonly input: unknown;
  /** True when anything was shortened or omitted. The reviewer has not seen the full request. */
  readonly truncated: boolean;
}

const MAX_STRING = 1000;
const MAX_ARRAY = 20;
const MAX_KEYS = 25;
const MAX_DEPTH = 4;
const MAX_NODES = 200;

interface ClipState {
  truncated: boolean;
  nodes: number;
}

function clipString(value: string, state: ClipState): string {
  if (value.length <= MAX_STRING) return value;
  state.truncated = true;
  return value.slice(0, MAX_STRING) + "...";
}

function setOwnProperty(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

function clip(value: unknown, depth: number, state: ClipState): unknown {
  state.nodes += 1;
  if (state.nodes > MAX_NODES) {
    state.truncated = true;
    return "[truncated]";
  }
  if (value === null || value === undefined || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "bigint") return clipString(String(value), state);
  if (typeof value === "string") return clipString(value, state);
  if (typeof value !== "object") {
    state.truncated = true;
    return "[unsupported]";
  }

  if (value instanceof String || value instanceof Number || value instanceof Boolean) {
    return clip(value.valueOf(), depth, state);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
  }
  if (value instanceof URL) {
    return clipString(value.href, state);
  }
  if (value instanceof RegExp) {
    return clipString(String(value), state);
  }
  if (value instanceof ArrayBuffer) {
    if (value.byteLength > 0) state.truncated = true;
    return `[binary: ${value.byteLength} bytes]`;
  }
  if (ArrayBuffer.isView(value)) {
    if (value.byteLength > 0) state.truncated = true;
    return `[binary: ${value.byteLength} bytes]`;
  }

  if (depth >= MAX_DEPTH) {
    state.truncated = true;
    return "[nested]";
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_ARRAY) state.truncated = true;
    return value.slice(0, MAX_ARRAY).map((item) => clip(item, depth + 1, state));
  }
  if (value instanceof Set) {
    const items = Array.from(value);
    if (items.length > MAX_ARRAY) state.truncated = true;
    return items.slice(0, MAX_ARRAY).map((item) => clip(item, depth + 1, state));
  }
  if (value instanceof Map) {
    const entries = Array.from(value.entries());
    if (entries.length > MAX_ARRAY) state.truncated = true;
    return entries
      .slice(0, MAX_ARRAY)
      .map(([k, v]) => [clip(k, depth + 1, state), clip(v, depth + 1, state)]);
  }
  if (value instanceof Error) {
    const errOut: Record<string, unknown> = {};
    setOwnProperty(errOut, "name", clipString(value.name, state));
    setOwnProperty(errOut, "message", clipString(value.message, state));
    return errOut;
  }

  const source = value as Record<string, unknown>;
  const keys = Object.keys(source);
  const proto = Object.getPrototypeOf(source);
  if (keys.length === 0 && proto !== Object.prototype && proto !== null) {
    state.truncated = true;
    return "[object]";
  }
  if (keys.length > MAX_KEYS) state.truncated = true;
  const out: Record<string, unknown> = {};
  for (const key of keys.slice(0, MAX_KEYS)) {
    const clippedKey = clipString(key, state);
    setOwnProperty(out, clippedKey, clip(source[key], depth + 1, state));
  }
  return out;
}

/** Builds a bounded, immutable-by-copy preview of an approval request. */
export function buildApprovalPreview(request: unknown): RuntimeApprovalPreview {
  const r = request && typeof request === "object" && !Array.isArray(request)
    ? (request as Record<string, unknown>)
    : {};
  const state: ClipState = { truncated: false, nodes: 0 };
  return {
    ...(typeof r.resourceType === "string" ? { resourceType: clipString(r.resourceType, state) } : {}),
    ...(typeof r.tool === "string" ? { tool: clipString(r.tool, state) } : {}),
    input: clip(r.input, 0, state),
    truncated: state.truncated,
  };
}
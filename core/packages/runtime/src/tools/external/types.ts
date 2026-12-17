export type ExternalToolTransport =
  | "mcp"
  | "http"
  | "webhook"
  | "plugin"
  | "custom";

export type ExternalToolDescriptor =
  Readonly<{
    id: string;
    name: string;
    transport: ExternalToolTransport;
    workspaceId: string;
    endpoint?: string;
    metadata?: Readonly<Record<string, unknown>>;
  }>;

export type ExternalToolRequest =
  Readonly<{
    workspaceId: string;
    agentId: string;
    toolId: string;
    action: "tool.execute";
    transport: ExternalToolTransport;

    traceId: string;
    decisionId: string;
    executionId: string;
    evidenceId: string;

    riskScore: number;

    input: unknown;

    metadata?: Readonly<Record<string, unknown>>;
  }>;

export type ExternalToolExecutionResult =
  Readonly<{
    toolId: string;
    workspaceId: string;
    agentId: string;
    transport: ExternalToolTransport;

    traceId: string;
    decisionId: string;
    executionId: string;
    evidenceId: string;

    output: unknown;
  }>;

export type ExternalToolAdapter =
  Readonly<{
    readonly transport: ExternalToolTransport;

    execute(
      tool: ExternalToolDescriptor,
      request: ExternalToolRequest,
    ): Promise<ExternalToolExecutionResult>;
  }>;

const VALID_EXTERNAL_TOOL_TRANSPORTS =
  new Set<ExternalToolTransport>([
    "mcp",
    "http",
    "webhook",
    "plugin",
    "custom",
  ]);

export function isExternalToolTransport(
  value: unknown,
): value is ExternalToolTransport {
  return (
    typeof value === "string" &&
    VALID_EXTERNAL_TOOL_TRANSPORTS.has(
      value as ExternalToolTransport,
    )
  );
}

function isPlainRecord(
  value: unknown,
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

export function assertExternalToolDescriptor(
  tool: ExternalToolDescriptor,
): void {
  if (!isPlainRecord(tool)) {
    throw new Error(
      "External tool descriptor must be an object.",
    );
  }

  if (typeof tool.id !== "string" || !tool.id.trim()) {
    throw new Error(
      "External tool descriptor requires id.",
    );
  }

  if (typeof tool.name !== "string" || !tool.name.trim()) {
    throw new Error(
      "External tool descriptor requires name.",
    );
  }

  if (
    typeof tool.workspaceId !== "string" ||
    !tool.workspaceId.trim()
  ) {
    throw new Error(
      "External tool descriptor requires workspaceId.",
    );
  }

  if (!isExternalToolTransport(tool.transport)) {
    throw new Error(
      `Invalid external tool transport: ${String(tool.transport)}`,
    );
  }

  if (
    tool.endpoint !== undefined &&
    (typeof tool.endpoint !== "string" || !tool.endpoint.trim())
  ) {
    throw new Error(
      "External tool descriptor endpoint must be a non-empty string when provided.",
    );
  }

  if (
    tool.metadata !== undefined &&
    !isPlainRecord(tool.metadata)
  ) {
    throw new Error(
      "External tool descriptor metadata must be a plain object when provided.",
    );
  }
}

export function assertExternalToolRequest(
  request: ExternalToolRequest,
): void {
  if (!isPlainRecord(request)) {
    throw new Error(
      "External tool request must be an object.",
    );
  }

  const required = [
    ["workspaceId", request.workspaceId],
    ["agentId", request.agentId],
    ["toolId", request.toolId],
    ["action", request.action],
    ["transport", request.transport],
    ["traceId", request.traceId],
    ["decisionId", request.decisionId],
    ["executionId", request.executionId],
    ["evidenceId", request.evidenceId],
  ] as const;

  for (const [name, value] of required) {
    if (typeof value !== "string" || !value.trim()) {
      throw new Error(
        `External tool request requires ${name}.`,
      );
    }
  }

  if (request.action !== "tool.execute") {
    throw new Error(
      `Invalid external tool request action: ${String(request.action)}`,
    );
  }

  if (!isExternalToolTransport(request.transport)) {
    throw new Error(
      `Invalid external tool request transport: ${String(request.transport)}`,
    );
  }

  if (
    !Number.isInteger(request.riskScore) ||
    request.riskScore < 0 ||
    request.riskScore > 100
  ) {
    throw new Error(
      "External tool riskScore must be between 0 and 100.",
    );
  }

  if (
    request.metadata !== undefined &&
    !isPlainRecord(request.metadata)
  ) {
    throw new Error(
      "External tool request metadata must be a plain object when provided.",
    );
  }
}

export function assertExternalToolAdapter(
  adapter: ExternalToolAdapter,
): void {
  if (!isPlainRecord(adapter)) {
    throw new Error(
      "[ENFORCEMENT:BLOCK] External tool adapter must be an object.",
    );
  }

  if (!isExternalToolTransport(adapter.transport)) {
    throw new Error(
      `[ENFORCEMENT:BLOCK] Invalid external adapter transport: ${String(adapter.transport)}`,
    );
  }

  if (typeof adapter.execute !== "function") {
    throw new Error(
      "[ENFORCEMENT:BLOCK] External tool adapter requires an execute() function.",
    );
  }
}

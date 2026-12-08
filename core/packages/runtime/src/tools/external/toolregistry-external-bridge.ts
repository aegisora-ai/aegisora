import type {
  ToolRegistry,
} from "../tool-registry";

import type {
  ToolContext,
  RuntimeTool,
} from "../tool";

import type {
  ExternalToolAdapter,
  ExternalToolDescriptor,
  ExternalToolExecutionResult,
  ExternalToolRequest,
} from "./types";

import {
  assertExternalToolAdapter,
  assertExternalToolDescriptor,
  assertExternalToolRequest,
} from "./types";

interface RegisteredExternalToolBinding {
  readonly descriptor: ExternalToolDescriptor;
  readonly adapter: ExternalToolAdapter;
  readonly transport: ExternalToolDescriptor["transport"];
}

export class ToolRegistryExternalBridge {

  private readonly bindings =
    new Map<string, RegisteredExternalToolBinding>();

  constructor(
    private readonly registry: ToolRegistry,
    private readonly executionToken: symbol,
  ) {}

  register(
    descriptor: ExternalToolDescriptor,
    adapter: ExternalToolAdapter,
  ): RuntimeTool {
    assertExternalToolDescriptor(
      descriptor,
    );

    assertExternalToolAdapter(
      adapter,
    );

    if (
      adapter.transport !==
      descriptor.transport
    ) {
      throw new Error(
        "[ENFORCEMENT:BLOCK] External adapter transport does not match tool descriptor.",
      );
    }

    let clonedMetadata: Record<string, unknown> | undefined;
    if (descriptor.metadata !== undefined) {
      try {
        clonedMetadata = structuredClone(
          descriptor.metadata,
        ) as Record<string, unknown>;
      } catch {
        throw new Error(
          "[ENFORCEMENT:BLOCK] External tool descriptor metadata must be structured-cloneable.",
        );
      }
    }

    const boundDescriptor: ExternalToolDescriptor = Object.freeze({
      id: descriptor.id,
      name: descriptor.name,
      transport: descriptor.transport,
      workspaceId: descriptor.workspaceId,
      ...(descriptor.endpoint !== undefined
        ? { endpoint: descriptor.endpoint }
        : {}),
      ...(clonedMetadata !== undefined
        ? { metadata: Object.freeze(clonedMetadata) }
        : {}),
    });

    const boundTransport = adapter.transport;
    const boundExecute = adapter.execute.bind(adapter);

    const runtimeTool: RuntimeTool = {
      name:
        boundDescriptor.id,

      description:
        boundDescriptor.name,

      execute:
        async (
          input: unknown,
          context: ToolContext,
        ): Promise<unknown> => {

          const request =
            context.metadata
              ?.externalToolRequest as
              | ExternalToolRequest
              | undefined;

          if (!request) {
            throw new Error(
              "[ENFORCEMENT:BLOCK] External tool request context is missing.",
            );
          }

          assertExternalToolRequest(
            request,
          );

          if (
            request.toolId !==
            boundDescriptor.id
          ) {
            throw new Error(
              "[ENFORCEMENT:BLOCK] External tool identity mismatch.",
            );
          }

          if (
            request.workspaceId !==
            boundDescriptor.workspaceId
          ) {
            throw new Error(
              "[ENFORCEMENT:BLOCK] External tool workspace mismatch.",
            );
          }

          if (
            request.transport !==
            boundDescriptor.transport
          ) {
            throw new Error(
              "[ENFORCEMENT:BLOCK] External tool transport mismatch.",
            );
          }

          if (
            adapter.transport !==
            boundTransport
          ) {
            throw new Error(
              "[ENFORCEMENT:BLOCK] External adapter transport does not match registered tool binding.",
            );
          }

          if (
            request.agentId !==
            context.agentId
          ) {
            throw new Error(
              "[ENFORCEMENT:BLOCK] External tool agent identity mismatch.",
            );
          }

          const result =
            await boundExecute(
              boundDescriptor,
              {
                ...request,
                input,
              },
            );

          this.assertResult(
            boundDescriptor,
            request,
            result,
          );

          return result.output;
        },
    };

    const registered =
      this.registry.register(
        runtimeTool,
      );

    this.bindings.set(
      boundDescriptor.id,
      {
        descriptor: boundDescriptor,
        adapter,
        transport: boundTransport,
      },
    );

    return registered;
  }

  async execute(
    descriptor: ExternalToolDescriptor,
    request: ExternalToolRequest,
    adapter: ExternalToolAdapter,
  ): Promise<unknown> {
    assertExternalToolDescriptor(
      descriptor,
    );

    assertExternalToolRequest(
      request,
    );

    assertExternalToolAdapter(
      adapter,
    );

    if (
      descriptor.id !==
      request.toolId
    ) {
      throw new Error(
        "[ENFORCEMENT:BLOCK] External tool identity mismatch.",
      );
    }

    if (
      descriptor.workspaceId !==
      request.workspaceId
    ) {
      throw new Error(
        "[ENFORCEMENT:BLOCK] External tool workspace mismatch.",
      );
    }

    if (
      descriptor.transport !==
      request.transport
    ) {
      throw new Error(
        "[ENFORCEMENT:BLOCK] External tool transport mismatch.",
      );
    }

    if (
      adapter.transport !==
      request.transport
    ) {
      throw new Error(
        "[ENFORCEMENT:BLOCK] External adapter transport mismatch.",
      );
    }

    if (!this.registry.has(descriptor.id)) {
      throw new Error(
        `[ENFORCEMENT:BLOCK] Unknown or unregistered external tool: ${descriptor.id}`,
      );
    }

    const binding =
      this.bindings.get(descriptor.id);

    if (!binding) {
      throw new Error(
        `[ENFORCEMENT:BLOCK] External tool is not registered through this bridge: ${descriptor.id}`,
      );
    }

    if (
      binding.adapter !== adapter ||
      adapter.transport !== binding.transport
    ) {
      throw new Error(
        "[ENFORCEMENT:BLOCK] External adapter does not match registered tool binding.",
      );
    }

    if (
      binding.descriptor.workspaceId !==
      descriptor.workspaceId
    ) {
      throw new Error(
        "[ENFORCEMENT:BLOCK] External tool workspace mismatch.",
      );
    }

    if (
      binding.descriptor.transport !==
      descriptor.transport
    ) {
      throw new Error(
        "[ENFORCEMENT:BLOCK] External tool transport mismatch.",
      );
    }

    if (
      binding.descriptor.name !== descriptor.name ||
      binding.descriptor.endpoint !== descriptor.endpoint
    ) {
      throw new Error(
        "[ENFORCEMENT:BLOCK] External tool descriptor does not match registered tool binding.",
      );
    }

    const context = {
      agentId:
        request.agentId,

      traceId:
        request.traceId,

      decisionId:
        request.decisionId,

      executionId:
        request.executionId,

      evidenceId:
        request.evidenceId,

      metadata: {
        ...(request.metadata ?? {}),
        externalToolRequest:
          request,
      },
    };

    const receipt =
      await this.registry.authorize(
        request.agentId,
        descriptor.id,
        request.input,
        context.metadata,
      );

    const result =
      await this.registry.execute(
        descriptor.id,
        request.input,
        context,
        this.executionToken,
        receipt,
      );

    return result;
  }

  private assertResult(
    descriptor: ExternalToolDescriptor,
    request: ExternalToolRequest,
    result: ExternalToolExecutionResult,
  ): void {
    if (
      !result ||
      typeof result !== "object" ||
      Array.isArray(result)
    ) {
      throw new Error(
        "[ENFORCEMENT:BLOCK] External adapter returned an invalid execution result.",
      );
    }

    if (
      result.toolId !==
      descriptor.id
    ) {
      throw new Error(
        "[ENFORCEMENT:BLOCK] External adapter returned mismatched tool identity.",
      );
    }

    if (
      result.workspaceId !==
      request.workspaceId ||
      result.workspaceId !==
      descriptor.workspaceId
    ) {
      throw new Error(
        "[ENFORCEMENT:BLOCK] External adapter returned mismatched workspace.",
      );
    }

    if (
      result.agentId !==
      request.agentId
    ) {
      throw new Error(
        "[ENFORCEMENT:BLOCK] External adapter returned mismatched agent identity.",
      );
    }

    if (
      result.transport !==
      request.transport ||
      result.transport !==
      descriptor.transport
    ) {
      throw new Error(
        "[ENFORCEMENT:BLOCK] External adapter returned mismatched transport.",
      );
    }

    if (
      result.traceId !== request.traceId ||
      result.decisionId !== request.decisionId ||
      result.executionId !== request.executionId ||
      result.evidenceId !== request.evidenceId
    ) {
      throw new Error(
        "[ENFORCEMENT:BLOCK] External adapter returned mismatched execution correlation.",
      );
    }
  }
}

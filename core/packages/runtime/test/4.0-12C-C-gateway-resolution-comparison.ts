import { AgentRuntime } from "../src/agent/runtime/agent-runtime";

import {
  ProviderExecutionGateway as DirectGateway,
} from "../src/providers/provider-execution-gateway";

import {
  ProviderExecutionGateway as BarrelGateway,
} from "../src/providers";

const runtime =
  new AgentRuntime();

const runtimeGateway =
  runtime.getProviderGateway();

function methods(value: object): string[] {
  return Object.getOwnPropertyNames(
    Object.getPrototypeOf(value),
  );
}

console.log("");
console.log("============================================================");
console.log(" GATEWAY CONSTRUCTOR / PROTOTYPE COMPARISON");
console.log("============================================================");

console.log("");
console.log("Direct source constructor:");
console.log(
  DirectGateway.name,
);

console.log("");
console.log("Barrel constructor:");
console.log(
  BarrelGateway.name,
);

console.log("");
console.log("AgentRuntime gateway constructor:");
console.log(
  runtimeGateway.constructor?.name,
);

console.log("");
console.log("Direct source methods:");
console.log(
  methods(
    Object.create(
      DirectGateway.prototype,
    ),
  ),
);

console.log("");
console.log("Barrel methods:");
console.log(
  methods(
    Object.create(
      BarrelGateway.prototype,
    ),
  ),
);

console.log("");
console.log("AgentRuntime gateway methods:");
console.log(
  methods(
    runtimeGateway,
  ),
);

console.log("");
console.log(
  "Direct === Barrel:",
  DirectGateway === BarrelGateway,
);

console.log(
  "Direct prototype === Barrel prototype:",
  DirectGateway.prototype ===
    BarrelGateway.prototype,
);

console.log(
  "AgentRuntime gateway instanceof Direct:",
  runtimeGateway instanceof DirectGateway,
);

console.log(
  "AgentRuntime gateway instanceof Barrel:",
  runtimeGateway instanceof BarrelGateway,
);

console.log("");
console.log(
  "typeof direct.registerProvider:",
  typeof (Object.create(
    DirectGateway.prototype,
  ) as any).registerProvider,
);

console.log(
  "typeof barrel.registerProvider:",
  typeof (Object.create(
    BarrelGateway.prototype,
  ) as any).registerProvider,
);

console.log(
  "typeof runtime.registerProvider:",
  typeof (runtimeGateway as any).registerProvider,
);

console.log("");
console.log(
  "typeof direct.configureAuthorityAwareExecutionFromRuntimeContext:",
  typeof (
    Object.create(
      DirectGateway.prototype,
    ) as any
  ).configureAuthorityAwareExecutionFromRuntimeContext,
);

console.log(
  "typeof barrel.configureAuthorityAwareExecutionFromRuntimeContext:",
  typeof (
    Object.create(
      BarrelGateway.prototype,
    ) as any
  ).configureAuthorityAwareExecutionFromRuntimeContext,
);

console.log(
  "typeof runtime.configureAuthorityAwareExecutionFromRuntimeContext:",
  typeof (
    runtimeGateway as any
  ).configureAuthorityAwareExecutionFromRuntimeContext,
);

console.log("");
console.log("AgentRuntime gateway object:");
console.log(
  runtimeGateway,
);

console.log("");
console.log("============================================================");
console.log(" COMPARISON COMPLETE");
console.log("============================================================");
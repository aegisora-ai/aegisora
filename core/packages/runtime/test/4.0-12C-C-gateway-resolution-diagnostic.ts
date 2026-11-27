import { AgentRuntime } from "../src/agent/runtime/agent-runtime";

const runtime =
  new AgentRuntime();

const gateway =
  runtime.getProviderGateway();

console.log("");
console.log("GATEWAY CONSTRUCTOR:");
console.log(
  gateway.constructor?.name,
);

console.log("");
console.log("GATEWAY PROTOTYPE METHODS:");

const methods =
  Object.getOwnPropertyNames(
    Object.getPrototypeOf(
      gateway,
    ),
  );

for (const method of methods) {
  console.log(
    method,
  );
}

console.log("");

console.log(
  "typeof registerProvider:",
  typeof (gateway as any)
    .registerProvider,
);

console.log(
  "typeof configureAuthorityAwareExecutionFromRuntimeContext:",
  typeof (gateway as any)
    .configureAuthorityAwareExecutionFromRuntimeContext,
);

console.log("");

console.log(
  "gateway instanceof Object:",
  gateway instanceof Object,
);
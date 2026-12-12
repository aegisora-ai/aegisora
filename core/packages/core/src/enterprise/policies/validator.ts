import type {
  PolicyDecisionEffect,
  PolicyDocument,
  PolicyRule,
} from "./types";

export interface PolicyValidationResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
}

function isPolicyDecisionEffect(
  value: unknown,
): value is PolicyDecisionEffect {
  return (
    value === "allow" ||
    value === "block" ||
    value === "escalate"
  );
}

function isPlainObject(
  value: unknown,
): boolean {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return false;
  }

  const prototype =
    Object.getPrototypeOf(value);

  return (
    prototype === Object.prototype ||
    prototype === null
  );
}

function validateRule(
  rule: PolicyRule,
  index: number,
): string[] {

  const errors: string[] = [];

  if (
    typeof rule.id !== "string" ||
    !rule.id.trim()
  ) {
    errors.push(`rule[${index}].id must not be empty`);
  }

  if (!isPolicyDecisionEffect(rule.effect)) {
    errors.push(
      `rule[${index}].effect must be allow, block, or escalate`,
    );
  }

  if (
    typeof rule.action !== "string" ||
    !rule.action.trim()
  ) {
    errors.push(`rule[${index}].action must not be empty`);
  }

  if (!isPlainObject(rule.conditions)) {
    errors.push(
      `rule[${index}].conditions must be a plain object`,
    );
  }

  if (!Number.isInteger(rule.priority)) {
    errors.push(`rule[${index}].priority must be an integer`);
  }

  if (
    typeof rule.priority === "number" &&
    rule.priority < 0
  ) {
    errors.push(`rule[${index}].priority must be >= 0`);
  }

  return errors;
}

export function validatePolicyDocument(
  document: PolicyDocument,
): PolicyValidationResult {

  if (!isPlainObject(document)) {
    return {
      valid: false,
      errors: [
        "policy document must be a plain object",
      ],
    };
  }

  const errors: string[] = [];

  if (document.version !== 1) {
    errors.push("Unsupported policy document version");
  }

  if (!isPolicyDecisionEffect(document.defaultEffect)) {
    errors.push(
      "defaultEffect must be allow, block, or escalate",
    );
  }

  if (!Array.isArray(document.rules)) {
    errors.push("rules must be an array");

    return {
      valid: false,
      errors,
    };
  }

  const seen = new Set<string>();

  document.rules.forEach(
    (rule, index) => {

      if (!isPlainObject(rule)) {
        errors.push(
          `rule[${index}] must be a plain object`,
        );
        return;
      }

      errors.push(
        ...validateRule(rule, index),
      );

      const normalizedId =
        typeof rule.id === "string"
          ? rule.id.trim()
          : "";

      if (normalizedId) {
        if (seen.has(normalizedId)) {
          errors.push(
            `duplicate rule id: ${normalizedId}`,
          );
        }

        seen.add(normalizedId);
      }
    },
  );

  return {
    valid: errors.length === 0,
    errors,
  };
}

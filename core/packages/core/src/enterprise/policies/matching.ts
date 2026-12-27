import { isDeepStrictEqual } from "node:util";

import type {
  ControlRequest,
} from "../control";

import type {
  PolicyRule,
} from "./types";

function conditionsMatchRequest(
  rule: PolicyRule,
  request: ControlRequest,
): boolean {
  const requestFields =
    request as unknown as Record<string, unknown>;

  return Object.entries(rule.conditions).every(
    ([key, expected]) => {
      if (
        !Object.prototype.hasOwnProperty.call(
          request,
          key,
        )
      ) {
        return false;
      }

      return isDeepStrictEqual(
        requestFields[key],
        expected,
      );
    },
  );
}

function ruleMatchesRequest(
  rule: PolicyRule,
  request: ControlRequest,
): boolean {
  return (
    (rule.action === "*" ||
      rule.action === request.action) &&
    conditionsMatchRequest(rule, request)
  );
}

export function selectMatchingRule(
  rules: readonly PolicyRule[],
  request: ControlRequest,
): PolicyRule | undefined {
  let selected: PolicyRule | undefined;

  for (const rule of rules) {
    if (!ruleMatchesRequest(rule, request)) {
      continue;
    }

    if (
      selected === undefined ||
      rule.priority > selected.priority
    ) {
      selected = rule;
    }
  }

  return selected;
}

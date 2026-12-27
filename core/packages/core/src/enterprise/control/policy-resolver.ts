import type {
  PolicyRegistry,
} from "../policies";

import type {
  PolicyResolution,
} from "./types";

import type {
  ControlRequest,
} from "./types";

const EFFECT_PRECEDENCE = {
  block: 3,
  escalate: 2,
  allow: 1,
} as const;

export class ControlPolicyResolver {

  constructor(
    private readonly policies:
      PolicyRegistry,
  ) {}

  resolve(
    request: ControlRequest,
  ): PolicyResolution {

    const candidates =
      this.policies.listPolicies({
        workspaceId:
          request.workspaceId,
        state: "published",
      });

    let bestMatched: PolicyResolution | null = null;
    let bestDefault: PolicyResolution | null = null;

    for (const policy of candidates) {

      if (!policy.currentVersionId) {
        continue;
      }

      const version =
        this.policies.getVersion(
          request.workspaceId,
          policy.currentVersionId,
        );

      if (!version) {
        continue;
      }

      for (const rule of version.document.rules) {

        if (
          rule.action !== request.action &&
          rule.action !== "*"
        ) {
          continue;
        }

        const candidate: PolicyResolution = {
          policy,
          version,
          matched: true,
          effect: rule.effect,
        };

        if (
          !bestMatched ||
          EFFECT_PRECEDENCE[rule.effect] >
            EFFECT_PRECEDENCE[bestMatched.effect!]
        ) {
          bestMatched = candidate;
        }
      }

      if (version.document.defaultEffect) {
        const fallback: PolicyResolution = {
          policy,
          version,
          matched: false,
          effect: version.document.defaultEffect,
        };

        if (
          !bestDefault ||
          EFFECT_PRECEDENCE[version.document.defaultEffect] >
            EFFECT_PRECEDENCE[bestDefault.effect!]
        ) {
          bestDefault = fallback;
        }
      }
    }

    if (bestMatched) {
      return bestMatched;
    }

    if (bestDefault) {
      return bestDefault;
    }

    return {
      policy: null,
      version: null,
      matched: false,
    };
  }
}

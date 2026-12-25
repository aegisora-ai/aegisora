import type {
  PolicyRegistry,
} from "../policies";

import {
  selectMatchingRule,
} from "../policies/matching";

import type {
  PolicyResolution,
} from "./types";

import type {
  ControlRequest,
} from "./types";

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

      const matchedRule =
        selectMatchingRule(
          version.document.rules,
          request,
        );

      if (matchedRule) {
        return {
          policy,
          version,
          matched: true,
          effect: matchedRule.effect,
        };
      }

      if (
        version.document.defaultEffect
      ) {
        return {
          policy,
          version,
          matched: false,
          effect:
            version.document.defaultEffect,
        };
      }
    }

    return {
      policy: null,
      version: null,
      matched: false,
    };
  }
}

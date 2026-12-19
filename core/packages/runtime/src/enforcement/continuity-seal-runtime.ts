import {
  ContinuitySealEngine,
} from "@aegisora/core";

import type {
  ContinuitySeal,
  ContinuitySealInput,

  ContinuitySealVerification,
} from "@aegisora/core";

type ContinuitySealEffectInput =
  Parameters<
    ContinuitySealEngine["reconcileEffect"]
  >[1];

export interface ContinuitySealLedgerEntry {
  readonly type:
    | "created"
    | "verified"
    | "reconciled";

  readonly sealId: string;

  readonly timestamp: string;

  readonly verification?:
    ContinuitySealVerification;

  readonly reconciliation?:
    ContinuitySealVerification;
}

export class ContinuitySealRuntime {
  private readonly engine =
    new ContinuitySealEngine();

  private readonly seals =
    new Map<
      string,
      ContinuitySeal
    >();

  private readonly ledger:
    ContinuitySealLedgerEntry[] = [];

  create(
    input: ContinuitySealInput,
  ): ContinuitySeal {
    const seal =
      this.engine.create(
        structuredClone(input),
      );

    this.seals.set(
      seal.sealId,
      structuredClone(seal),
    );

    this.ledger.push({
      type:
        "created",

      sealId:
        seal.sealId,

      timestamp:
        new Date().toISOString(),
    });

    return structuredClone(seal);
  }

  private checkRegisteredSeal(
    seal: ContinuitySeal,
  ):
    | { ok: true; stored: ContinuitySeal }
    | { ok: false; failure: ContinuitySealVerification; sealId: string } {
    if (
      !seal ||
      typeof seal !== "object" ||
      typeof seal.sealId !== "string" ||
      seal.sealId.trim().length === 0
    ) {
      return {
        ok: false,
        sealId: "",
        failure: {
          valid: false,
          code: "INVALID_SEAL",
          reason: "Continuity seal identity is missing or invalid.",
          sealId: "",
        },
      };
    }

    const stored = this.seals.get(seal.sealId);
    if (!stored) {
      return {
        ok: false,
        sealId: seal.sealId,
        failure: {
          valid: false,
          code: "INVALID_SEAL",
          reason: "Continuity seal is not registered in this runtime.",
          sealId: seal.sealId,
        },
      };
    }

    if (stored.sealHash !== seal.sealHash) {
      return {
        ok: false,
        sealId: seal.sealId,
        failure: {
          valid: false,
          code: "SEAL_TAMPERED",
          reason: "Continuity seal hash does not match registered runtime seal.",
          sealId: seal.sealId,
        },
      };
    }

    return { ok: true, stored };
  }

  verify(
    seal: ContinuitySeal,
    current: ContinuitySealInput,
  ): ContinuitySealVerification {
    const registration = this.checkRegisteredSeal(seal);
    const verification: ContinuitySealVerification = registration.ok
      ? this.engine.verify(seal, current)
      : registration.failure;
    const sealId = registration.ok ? seal.sealId : registration.sealId;

    this.ledger.push({
      type:
        "verified",

      sealId,

      timestamp:
        new Date().toISOString(),

      verification:
        structuredClone(verification),
    });

    return structuredClone(verification);
  }

  reconcileEffect(
    seal: ContinuitySeal,
    actual: ContinuitySealEffectInput,
  ): ContinuitySealVerification {
    const registration = this.checkRegisteredSeal(seal);
    const sealId = registration.ok ? seal.sealId : registration.sealId;
    const reconciliation: ContinuitySealVerification = registration.ok
      ? {
          ...this.engine.reconcileEffect(
            seal,
            actual,
          ),
          sealId,
        }
      : registration.failure;

    this.ledger.push({
      type:
        "reconciled",

      sealId,

      timestamp:
        new Date().toISOString(),

      reconciliation:
        structuredClone(reconciliation),
    });

    return structuredClone(reconciliation);
  }

  get(
    sealId: string,
  ): ContinuitySeal | undefined {
    const stored = this.seals.get(
      sealId,
    );
    return stored ? structuredClone(stored) : undefined;
  }

  list(): readonly ContinuitySeal[] {
    return Array.from(
      this.seals.values(),
      (seal) => structuredClone(seal),
    );
  }

  getLedger():
    readonly ContinuitySealLedgerEntry[] {
    return this.ledger.map((entry) =>
      structuredClone(entry),
    );
  }

  clear(): void {
    this.seals.clear();
    this.ledger.length = 0;
  }
}
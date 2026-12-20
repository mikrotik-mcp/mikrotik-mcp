import type { RiskLevel } from "./access";

export interface ApprovalPolicy {
  fourEyes?: boolean;
  persist?: boolean;
  enabled?: boolean;
  /** The lowest risk that needs approval. Default DESTRUCTIVE. */
  minRisk?: "WRITE" | "DESTRUCTIVE" | "DANGEROUS";
  /** How long a request, and then its approval, stays valid. Default 30. */
  ttlMinutes?: number;
}

const RANK: Record<RiskLevel, number> = {
  READ: 0,
  WRITE: 1,
  WRITE_IDEMPOTENT: 1,
  DESTRUCTIVE: 2,
  DANGEROUS: 3,
};
export function needsApproval(policy: ApprovalPolicy | undefined, risk: RiskLevel): boolean {
  return policy?.enabled === true && RANK[risk] >= RANK[policy.minRisk ?? "DESTRUCTIVE"];
}

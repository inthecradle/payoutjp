export const bankDestinationFields = Object.freeze([
  "bankCode",
  "branchCode",
  "accountType",
  "accountNumber",
  "accountHolder",
] as const);

export interface AuditRow {
  readonly destination: unknown;
  readonly id?: unknown;
  readonly profileId?: string;
  readonly line?: number;
  readonly malformed?: boolean;
}

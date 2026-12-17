import {
  type CompatibilityProfileV1,
  type FindingV1,
  PayoutJpInputError,
  prepareProfileExecution,
  type RegistryEnvelopeV1,
  resolveItemId,
  validateItemIndex,
} from "@payoutjp/core";
import { BankTransferDestinationV1Schema } from "./destination.js";
import { bankGenericJpProfileV1 } from "./profile.js";
import {
  type BankDirectoryRegistryV1,
  type BankEntryV1,
  loadBankDirectoryRegistryV1,
} from "./registry.js";
import { type BankRuleContextV1, bankRules } from "./rules.js";

const registryRuleIds = new Set(["BANK-CODE-002", "BANK-BRANCH-002", "BANK-BRANCH-003"]);

export interface ValidateBankTransferDestinationV1Options {
  readonly profile?: CompatibilityProfileV1;
  readonly registries?: ReadonlyMap<string, RegistryEnvelopeV1<BankDirectoryRegistryV1>>;
  readonly itemIndex?: number;
  readonly allowExperimental?: boolean;
}

/** Prepares an owned immutable Profile/Registry snapshot once for repeated local validation. */
export function prepareBankTransferValidatorV1(
  options: Omit<ValidateBankTransferDestinationV1Options, "itemIndex"> = {},
): (input: unknown, itemIndex?: number) => readonly FindingV1[] {
  const prepared = prepareProfileExecution<BankRuleContextV1, BankDirectoryRegistryV1>({
    profile: options.profile ?? bankGenericJpProfileV1,
    expectedRail: "bank_transfer",
    rules: bankRules,
    ...(options.registries === undefined ? {} : { registries: options.registries }),
    loadRegistry: loadBankDirectoryRegistryV1,
    registryRuleIds,
    ...(options.allowExperimental === undefined
      ? {}
      : { allowExperimental: options.allowExperimental }),
  });

  const bankIndex = new Map<string, BankEntryV1[]>();
  const branchIndex = new Map<string, BankEntryV1[]>();
  const bankBranchSetIndex = new Map<string, Set<string>>();
  for (const registry of prepared.registries.values()) {
    for (const bank of registry.payload.banks) {
      const banks = bankIndex.get(bank.code) ?? [];
      banks.push(bank);
      bankIndex.set(bank.code, banks);
      let branchCodes = bankBranchSetIndex.get(bank.code);
      if (branchCodes === undefined) {
        branchCodes = new Set<string>();
        bankBranchSetIndex.set(bank.code, branchCodes);
      }
      for (const branch of bank.branches) {
        branchCodes.add(branch.code);
        const owners = branchIndex.get(branch.code) ?? [];
        owners.push(bank);
        branchIndex.set(branch.code, owners);
      }
    }
  }

  return (input, suppliedIndex = 0) => {
    const parsed = BankTransferDestinationV1Schema.safeParse(input);
    if (!parsed.success) throw new PayoutJpInputError();
    const destination = parsed.data;
    const itemIndex = validateItemIndex(suppliedIndex);
    const itemId = resolveItemId(itemIndex, destination.id);
    return prepared.execute((rule) => ({
      destination,
      profile: prepared.profile,
      params: prepared.paramsById.get(rule.id) ?? {},
      registries: prepared.registries,
      itemIndex,
      itemId,
      bankIndex,
      branchIndex,
      bankBranchSetIndex,
    }));
  };
}

/** Validates one destination without normalization, input mutation, network access or I/O. */
export function validateBankTransferDestinationV1(
  input: unknown,
  options: ValidateBankTransferDestinationV1Options = {},
): readonly FindingV1[] {
  if (!BankTransferDestinationV1Schema.safeParse(input).success) throw new PayoutJpInputError();
  return prepareBankTransferValidatorV1(options)(input, options.itemIndex ?? 0);
}

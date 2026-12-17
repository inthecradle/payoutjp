import {
  type CompatibilityProfileV1,
  type FindingV1,
  PayoutJpConfigurationError,
  PayoutJpInputError,
  prepareProfileExecution,
  type RegistryEnvelopeV1,
  resolveItemId,
  validateItemIndex,
} from "@payoutjp/core";
import {
  type JpycApplicationConfigV1,
  JpycApplicationConfigV1Schema,
  type JpycDestinationV1,
  JpycDestinationV1Schema,
} from "./contracts.js";
import { jpycOfficialMainnetRegistryV1 } from "./official-registry.js";
import { jpycCurrentMainnetProfileV1 } from "./profile.js";
import { type JpycContractRegistryV1, loadJpycContractRegistryV1 } from "./registry.js";
import { type JpycRuleContextV1, jpycRules } from "./rules.js";

const registryRuleIds = new Set([
  "JPYC-ADDRESS-004",
  "JPYC-CHAIN-001",
  "JPYC-CONTRACT-002",
  "JPYC-CONTRACT-003",
]);

export interface ValidateJpycDestinationV1Options {
  readonly profile?: CompatibilityProfileV1;
  readonly registries?: ReadonlyMap<string, RegistryEnvelopeV1<JpycContractRegistryV1>>;
  readonly applicationConfig?: unknown;
  readonly itemIndex?: number;
}

/** Prepares an owned immutable JPYC Profile/Registry validator once for repeated local checks. */
export function prepareJpycDestinationValidatorV1(
  options: Omit<ValidateJpycDestinationV1Options, "itemIndex"> = {},
): (input: unknown, itemIndex?: number) => readonly FindingV1[] {
  let applicationConfig: JpycApplicationConfigV1 | undefined;
  if (options.applicationConfig !== undefined) {
    const configResult = JpycApplicationConfigV1Schema.safeParse(options.applicationConfig);
    if (!configResult.success) {
      throw new PayoutJpConfigurationError("PJP_CONFIG_INVALID");
    }
    applicationConfig = Object.freeze({ ...configResult.data });
  }

  const defaultRegistries = new Map([
    [jpycOfficialMainnetRegistryV1.id, jpycOfficialMainnetRegistryV1],
  ]);
  const prepared = prepareProfileExecution<JpycRuleContextV1, JpycContractRegistryV1>({
    profile: options.profile ?? jpycCurrentMainnetProfileV1,
    expectedRail: "jpyc",
    rules: jpycRules,
    registries: options.registries ?? defaultRegistries,
    loadRegistry: loadJpycContractRegistryV1,
    registryRuleIds,
  });

  return (input, suppliedIndex = 0) => {
    const destinationResult = JpycDestinationV1Schema.safeParse(input);
    if (!destinationResult.success) {
      throw new PayoutJpInputError();
    }
    const destination: JpycDestinationV1 = destinationResult.data;
    const itemIndex = validateItemIndex(suppliedIndex);
    const itemId = resolveItemId(itemIndex, destination.id);
    return prepared.execute((rule) => ({
      destination,
      ...(applicationConfig === undefined ? {} : { applicationConfig }),
      profile: prepared.profile,
      params: prepared.paramsById.get(rule.id) ?? {},
      registries: prepared.registries,
      itemIndex,
      itemId,
    }));
  };
}

/** Validates one JPYC destination using only exact local Profile and Registry data. */
export function validateJpycDestinationV1(
  input: unknown,
  options: ValidateJpycDestinationV1Options = {},
): readonly FindingV1[] {
  if (!JpycDestinationV1Schema.safeParse(input).success) {
    throw new PayoutJpInputError();
  }
  return prepareJpycDestinationValidatorV1(options)(input, options.itemIndex ?? 0);
}

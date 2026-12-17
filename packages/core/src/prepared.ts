import { type PreparedRuleExecutor, prepareRuleExecutor } from "./engine.js";
import { PayoutJpConfigurationError, PayoutJpIntegrityError } from "./errors.js";
import type { FindingV1 } from "./finding.js";
import { createItemId, type ItemId } from "./identifiers.js";
import { type CompatibilityProfileV1, loadCompatibilityProfileV1 } from "./profile.js";
import type { RegistryEnvelopeV1 } from "./registry.js";
import type { Rail } from "./report.js";
import type { Rule, RuleContextV1 } from "./rule.js";

/** Deeply freezes a plain snapshot object tree to isolate prepared validators from mutations. */
export function freezeSnapshot<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const entry of Object.values(value)) {
      freezeSnapshot(entry);
    }
  }
  return value;
}

/** Validates that a caller-supplied item index is a non-negative integer. */
export function validateItemIndex(value: number): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new PayoutJpConfigurationError("PJP_CONFIG_INVALID");
  }
  return value;
}

/** Returns an explicit branded ItemId or the canonical 1-based generated ItemId for the index. */
export function resolveItemId(itemIndex: number, suppliedId?: string): ItemId {
  return createItemId(suppliedId ?? `item-${String(itemIndex + 1).padStart(6, "0")}`);
}

function verifyRegistries<TRegistryPayload>(
  registries: ReadonlyMap<string, RegistryEnvelopeV1<TRegistryPayload>>,
  loadRegistry: (input: unknown) => RegistryEnvelopeV1<TRegistryPayload>,
): ReadonlyMap<string, RegistryEnvelopeV1<TRegistryPayload>> {
  const verified = new Map<string, RegistryEnvelopeV1<TRegistryPayload>>();
  for (const [key, input] of registries) {
    const registry = loadRegistry(input);
    if (key !== registry.id) {
      throw new PayoutJpIntegrityError("PJP_REGISTRY_INVALID");
    }
    verified.set(key, registry);
  }
  return verified;
}

function selectReferencedRegistries<TRegistryPayload>(
  profile: CompatibilityProfileV1,
  registries: ReadonlyMap<string, RegistryEnvelopeV1<TRegistryPayload>>,
): ReadonlyMap<string, RegistryEnvelopeV1<TRegistryPayload>> {
  const selected = new Map<string, RegistryEnvelopeV1<TRegistryPayload>>();
  for (const reference of profile.registries) {
    const registry = registries.get(reference.id);
    if (registry === undefined || registry.version !== reference.version) {
      throw new PayoutJpIntegrityError("PJP_REGISTRY_NOT_FOUND");
    }
    if (registry.sha256 !== reference.sha256) {
      throw new PayoutJpIntegrityError("PJP_REGISTRY_DIGEST_MISMATCH");
    }
    selected.set(registry.id, freezeSnapshot(registry));
  }
  return selected;
}

function effectiveRule<TContext extends RuleContextV1>(
  rule: Rule<TContext>,
  severity: FindingV1["severity"] | undefined,
): Rule<TContext> {
  if (severity === undefined) {
    return rule;
  }
  return {
    ...rule,
    defaultSeverity: severity,
    evaluate(context) {
      return rule.evaluate(context).map((entry) => ({ ...entry, severity }));
    },
  };
}

/** Shared options for preparing a rail-specific immutable Profile/Registry validator. */
export interface PrepareProfileExecutionOptions<TContext extends RuleContextV1, TRegistryPayload> {
  readonly profile: unknown;
  readonly expectedRail: Rail;
  readonly rules: readonly Rule<TContext>[];
  readonly registries?: ReadonlyMap<string, RegistryEnvelopeV1<TRegistryPayload>>;
  readonly loadRegistry: (input: unknown) => RegistryEnvelopeV1<TRegistryPayload>;
  readonly registryRuleIds: ReadonlySet<string>;
  readonly allowExperimental?: boolean;
  readonly allowRetired?: boolean;
}

/** Owned, immutable Profile, Registry, and compiled-rule execution bundle. */
export interface PreparedProfileExecution<TContext extends RuleContextV1, TRegistryPayload> {
  readonly profile: CompatibilityProfileV1;
  readonly registries: ReadonlyMap<string, RegistryEnvelopeV1<TRegistryPayload>>;
  readonly paramsById: ReadonlyMap<string, TContext["params"]>;
  readonly selectedRules: readonly Rule<TContext>[];
  readonly execute: PreparedRuleExecutor<TContext>;
}

/**
 * Loads, pins, and deeply freezes a Profile and its referenced Registries once for repeated runs.
 */
export function prepareProfileExecution<TContext extends RuleContextV1, TRegistryPayload>(
  options: PrepareProfileExecutionOptions<TContext, TRegistryPayload>,
): PreparedProfileExecution<TContext, TRegistryPayload> {
  const decodedProfile = loadCompatibilityProfileV1(options.profile, {
    rules: options.rules,
    ...(options.allowExperimental === undefined
      ? {}
      : { allowExperimental: options.allowExperimental }),
    ...(options.allowRetired === undefined ? {} : { allowRetired: options.allowRetired }),
  });
  const profile = freezeSnapshot(structuredClone(decodedProfile));
  if (profile.rail !== options.expectedRail) {
    throw new PayoutJpConfigurationError("PJP_CONFIG_INVALID");
  }

  const registries = selectReferencedRegistries(
    profile,
    verifyRegistries(options.registries ?? new Map(), options.loadRegistry),
  );
  const enabledConfigurations = profile.rules.filter((configuration) => configuration.enabled);
  if (
    enabledConfigurations.some((configuration) => options.registryRuleIds.has(configuration.id)) &&
    profile.registries.length === 0
  ) {
    throw new PayoutJpIntegrityError("PJP_REGISTRY_NOT_FOUND");
  }

  const ruleById = new Map(options.rules.map((rule) => [rule.id, rule]));
  const paramsById = new Map<string, TContext["params"]>();
  const selectedRules = enabledConfigurations.map((configuration) => {
    const rule = ruleById.get(configuration.id);
    if (rule === undefined) {
      throw new PayoutJpConfigurationError("PJP_RULE_UNKNOWN");
    }
    paramsById.set(rule.id, freezeSnapshot(rule.parseParams(configuration.params)));
    return effectiveRule(rule, configuration.severity);
  });

  return {
    profile,
    registries,
    paramsById,
    selectedRules,
    execute: prepareRuleExecutor(selectedRules),
  };
}

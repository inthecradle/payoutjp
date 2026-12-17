import { describe, expect, it } from "vitest";
import {
  calculateRegistryEnvelopeSha256,
  createProfileId,
  createRegistryId,
  createRuleId,
  executeRules,
  freezeSnapshot,
  loadRegistryEnvelopeV1,
  PayoutJpConfigurationError,
  PayoutJpIntegrityError,
  prepareProfileExecution,
  prepareRuleExecutor,
  type RegistryEnvelopeV1,
  resolveItemId,
  type Rule,
  type RuleContextV1,
  validateItemIndex,
} from "../src/index.js";
import { z } from "zod";

const PayloadSchema = z.strictObject({ kind: z.literal("demo"), items: z.array(z.string()) });
type DemoPayload = z.infer<typeof PayloadSchema>;

function makeRegistry(items: string[]): RegistryEnvelopeV1<DemoPayload> {
  const base = {
    schemaVersion: "1" as const,
    id: createRegistryId("demo-registry"),
    version: "2026-12-18",
    kind: "demo",
    source: {
      publisher: "Synthetic",
      uri: "https://example.invalid/demo",
      retrievedAt: "2026-12-18",
    },
    payload: { kind: "demo" as const, items },
  };
  return { ...base, sha256: calculateRegistryEnvelopeSha256(base) };
}

function makeRule(id: string): Rule<RuleContextV1<string, Record<string, unknown>, DemoPayload>> {
  const ruleId = createRuleId(id);
  return {
    id: ruleId,
    defaultSeverity: "warning",
    parseParams: (input) => (typeof input === "object" && input !== null ? { ...input } : {}),
    applies: () => true,
    evaluate: (context) => [
      {
        schemaVersion: "1",
        ruleId,
        severity: "warning",
        messageKey: "demo.finding",
        message: "Demo finding",
        path: "destination",
        location: { itemIndex: context.itemIndex },
        profileId: context.profile.id,
        profileVersion: context.profile.version,
      },
    ],
  };
}

describe("prepared execution helpers", () => {
  it("prepares a reusable rule executor matching executeRules", () => {
    const rules = [makeRule("DEMO-B-002"), makeRule("DEMO-A-001")];
    const executor = prepareRuleExecutor(rules);
    const profile = {
      schemaVersion: "1" as const,
      id: createProfileId("demo-profile"),
      version: "0.1.0",
      status: "verified" as const,
      rail: "bank_transfer" as const,
      title: "Demo",
      description: "Demo",
      rules: [],
      registries: [],
    };
    const createContext = (itemIndex: number) => () => ({
      destination: "value",
      profile,
      params: {},
      registries: new Map<string, RegistryEnvelopeV1<DemoPayload>>(),
      itemIndex,
      itemId: resolveItemId(itemIndex),
    });

    expect(executor(createContext(0))).toEqual(executeRules(rules, createContext(0)));
    expect(executor(createContext(3))).toEqual(executeRules(rules, createContext(3)));
    expect(() => prepareRuleExecutor([makeRule("DEMO-A-001"), makeRule("DEMO-A-001")])).toThrow(
      PayoutJpConfigurationError,
    );
  });

  it("isolates Profile and Registry snapshots from caller mutation", () => {
    const registry = makeRegistry(["0001"]);
    const rule = makeRule("DEMO-REG-001");
    const profile = {
      schemaVersion: "1" as const,
      id: createProfileId("demo-profile"),
      version: "0.1.0",
      status: "verified" as const,
      rail: "bank_transfer" as const,
      title: "Demo",
      description: "Demo",
      rules: [{ id: rule.id, enabled: true, severity: "error" as const, params: { tags: ["a"] } }],
      registries: [{ id: registry.id, version: registry.version, sha256: registry.sha256 }],
    };
    const registries = new Map([[registry.id, registry]]);
    const prepared = prepareProfileExecution({
      profile,
      expectedRail: "bank_transfer",
      rules: [rule],
      registries,
      loadRegistry: (input) => loadRegistryEnvelopeV1(input, PayloadSchema),
      registryRuleIds: new Set([rule.id]),
    });

    profile.rules[0]?.params.tags.push("mutated");
    registry.payload.items.push("9999");
    registries.clear();

    expect(prepared.registries.get(registry.id)?.payload.items).toEqual(["0001"]);
    const findings = prepared.execute((current) => ({
      destination: "ok",
      profile: prepared.profile,
      params: prepared.paramsById.get(current.id) ?? {},
      registries: prepared.registries,
      itemIndex: 0,
      itemId: resolveItemId(0),
    }));
    expect(findings[0]?.severity).toBe("error");
  });

  it("validates item index, freezes snapshots, and rejects rail or registry mismatches", () => {
    expect(validateItemIndex(0)).toBe(0);
    expect(() => validateItemIndex(-1)).toThrow(PayoutJpConfigurationError);
    expect(() => validateItemIndex(1.5)).toThrow(PayoutJpConfigurationError);
    expect(resolveItemId(0)).toBe("item-000001");

    const frozen = freezeSnapshot({ nested: [1, 2] });
    expect(Object.isFrozen(frozen)).toBe(true);
    expect(Object.isFrozen(frozen.nested)).toBe(true);

    const rule = makeRule("DEMO-REG-001");
    expect(() =>
      prepareProfileExecution({
        profile: {
          schemaVersion: "1",
          id: "demo-profile",
          version: "0.1.0",
          status: "verified",
          rail: "jpyc",
          title: "Demo",
          description: "Demo",
          rules: [{ id: rule.id, enabled: true }],
          registries: [],
        },
        expectedRail: "bank_transfer",
        rules: [rule],
        loadRegistry: (input) => loadRegistryEnvelopeV1(input, PayloadSchema),
        registryRuleIds: new Set(),
      }),
    ).toThrow(PayoutJpConfigurationError);

    expect(() =>
      prepareProfileExecution({
        profile: {
          schemaVersion: "1",
          id: "demo-profile",
          version: "0.1.0",
          status: "verified",
          rail: "bank_transfer",
          title: "Demo",
          description: "Demo",
          rules: [{ id: rule.id, enabled: true }],
          registries: [],
        },
        expectedRail: "bank_transfer",
        rules: [rule],
        loadRegistry: (input) => loadRegistryEnvelopeV1(input, PayloadSchema),
        registryRuleIds: new Set([rule.id]),
      }),
    ).toThrow(PayoutJpIntegrityError);
  });
});

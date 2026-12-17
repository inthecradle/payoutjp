import { describe, expect, it } from "vitest";
import {
  jpycCurrentMainnetProfileV1,
  jpycOfficialMainnetRegistryV1,
  prepareJpycDestinationValidatorV1,
  validateJpycDestinationV1,
} from "../src/index.js";

const validDestination = {
  schemaVersion: "1" as const,
  rail: "jpyc" as const,
  chainId: 137,
  walletAddress: "0x1111111111111111111111111111111111111111",
};

const validConfig = {
  schemaVersion: "1" as const,
  kind: "jpyc" as const,
  environment: "mainnet" as const,
  chainId: 137,
  tokenContract: "0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29",
};

describe("prepared JPYC validator", () => {
  it("matches single-item validation and isolates caller mutations", () => {
    const profile = structuredClone(jpycCurrentMainnetProfileV1);
    const registry = structuredClone(jpycOfficialMainnetRegistryV1);
    const registries = new Map([[registry.id, registry]]);
    const config = { ...validConfig };
    const prepared = prepareJpycDestinationValidatorV1({
      profile,
      registries,
      applicationConfig: config,
    });

    const expectedValid = validateJpycDestinationV1(validDestination, {
      profile,
      registries,
      applicationConfig: config,
      itemIndex: 2,
    });
    const invalidDestination = { ...validDestination, chainId: 999999 };
    const expectedInvalid = validateJpycDestinationV1(invalidDestination, {
      profile,
      registries,
      applicationConfig: config,
      itemIndex: 3,
    });

    profile.rules.splice(0);
    registry.payload.entries.splice(0);
    registries.clear();
    config.chainId = 1;

    expect(prepared(validDestination, 2)).toEqual(expectedValid);
    expect(prepared(invalidDestination, 3)).toEqual(expectedInvalid);
  });
});

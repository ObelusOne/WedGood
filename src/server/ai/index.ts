import "server-only";
import { createAnthropicProvider } from "./anthropic";
import type { AiConfig, ProviderId } from "./config";
import { createFixtureProvider } from "./fixture";
import { offProvider, type ModelProvider } from "./provider";

/** The provider the configuration names (INTAKE-5). Nothing is contacted until a file is read. */
export function createProvider(
  config: Pick<AiConfig, "model" | "effort"> & { provider: ProviderId },
): ModelProvider {
  switch (config.provider) {
    case "off":
      return offProvider;
    case "fixture":
      return createFixtureProvider();
    case "anthropic":
      return createAnthropicProvider({ model: config.model, effort: config.effort });
  }
}

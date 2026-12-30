import { describe, expect, it } from "vitest";
import { aiConfig } from "@/infrastructure/config/env-schema";

const KEY = "test-key-not-real";

describe("aiConfig", () => {
  const full = {
    AI_BASE_URL: "https://generativelanguage.googleapis.com/v1beta/openai/",
    AI_API_KEY: KEY,
    AI_MODEL: "model-1",
  };

  it("is null unless base URL, key and model are all set", () => {
    expect(aiConfig({})).toBeNull();
    expect(aiConfig({ ...full, AI_MODEL: undefined })).toBeNull();
    expect(aiConfig({ ...full, AI_API_KEY: undefined })).toBeNull();
    expect(aiConfig({ ...full, AI_BASE_URL: undefined })).toBeNull();
  });

  it("names the provider by its host when no name is set", () => {
    expect(aiConfig(full)).toEqual({
      baseUrl: full.AI_BASE_URL,
      apiKey: KEY,
      model: "model-1",
      providerName: "generativelanguage.googleapis.com",
      noTraining: false,
    });
    expect(aiConfig({ ...full, AI_PROVIDER_NAME: "Google Gemini" })?.providerName).toBe(
      "Google Gemini",
    );
  });

  it("refuses plain http (the key would travel in the clear) unless the host is this machine", () => {
    expect(aiConfig({ ...full, AI_BASE_URL: "http://ai.example/v1" })).toBeNull();
    for (const local of [
      "http://localhost:11434/v1",
      "http://127.0.0.1:11434/v1",
      "http://[::1]:11434/v1",
    ]) {
      expect(aiConfig({ ...full, AI_BASE_URL: local })?.baseUrl).toBe(local);
    }
  });

  it('counts "no training" only when it is exactly "true"', () => {
    expect(aiConfig({ ...full, AI_NO_TRAINING: "true" })?.noTraining).toBe(true);
    for (const value of ["TRUE", "1", "yes", "false"]) {
      expect(aiConfig({ ...full, AI_NO_TRAINING: value })?.noTraining).toBe(false);
    }
  });
});

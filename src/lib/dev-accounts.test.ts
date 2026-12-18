import { describe, expect, it } from "vitest";
import { devAccountByKey, isDevLoginEnabled } from "./dev-accounts";

const local = {
  NODE_ENV: "development",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
};

describe("isDevLoginEnabled", () => {
  it("is on for next dev against a loopback Supabase", () => {
    expect(isDevLoginEnabled(local)).toBe(true);
    expect(
      isDevLoginEnabled({ ...local, NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321" }),
    ).toBe(true);
  });

  it("is off outside development", () => {
    expect(isDevLoginEnabled({ ...local, NODE_ENV: "production" })).toBe(false);
    expect(isDevLoginEnabled({ ...local, NODE_ENV: "test" })).toBe(false);
    expect(isDevLoginEnabled({ ...local, NODE_ENV: undefined })).toBe(false);
  });

  it("is off for any non-loopback or missing Supabase host", () => {
    for (const url of [
      "https://abc.supabase.co",
      "http://127.0.0.1.example.com:54321",
      "http://192.168.1.5:54321",
      "not a url",
      "",
      undefined,
    ]) {
      expect(isDevLoginEnabled({ ...local, NEXT_PUBLIC_SUPABASE_URL: url })).toBe(false);
    }
  });

  it("can be switched off", () => {
    expect(isDevLoginEnabled({ ...local, DEV_LOGIN: "off" })).toBe(false);
    expect(isDevLoginEnabled({ ...local, DEV_LOGIN: " OFF " })).toBe(false);
  });
});

describe("devAccountByKey", () => {
  it("accepts only listed accounts", () => {
    expect(devAccountByKey("alex")?.email).toBe("alex.example@example.test");
    expect(devAccountByKey("someone@else.com")).toBeUndefined();
    expect(devAccountByKey(null)).toBeUndefined();
  });
});

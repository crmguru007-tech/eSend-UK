import { describe, expect, it } from "vitest";
import { canAccessPath, navForRole } from "./nav";
import { csvCell, hashIp, originAllowed, parseEnquiry } from "./website-enquiries";

const good = {
  name: "Sam Patel",
  email: "Sam@School.example",
  organisation: "Oak Primary",
  orgType: "SCHOOL",
  interest: "DEMO",
  message: "We have 24 pupils with EHCPs and would like a demo.",
  privacyAgreed: true,
  startedAt: 1_000,
};

describe("eSEND 360 website enquiries", () => {
  it("accepts a complete enquiry and normalises the email", () => {
    const r = parseEnquiry({ ...good, pupilCount: "24", marketingOptIn: "on" }, 60_000);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.email).toBe("sam@school.example");
      expect(r.value.pupilCount).toBe(24);
      expect(r.value.marketingOptIn).toBe(true);
      expect(r.value.phone).toBeNull();
    }
  });

  it("names each missing or wrong field", () => {
    const r = parseEnquiry({ email: "nope", orgType: "X", phone: "abc" }, 60_000);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["email", "message", "name", "orgType", "organisation", "phone", "privacyAgreed"].sort());
  });

  it("treats the hidden field and a too-fast post as a bot", () => {
    expect(parseEnquiry({ ...good, website: "http://spam" }, 60_000)).toMatchObject({ ok: false, bot: true });
    expect(parseEnquiry({ ...good, startedAt: 59_000 }, 60_000)).toMatchObject({ ok: false, bot: true });
  });

  it("refuses overlong messages and strips control characters", () => {
    expect(parseEnquiry({ ...good, message: "x".repeat(3001) }, 60_000).ok).toBe(false);
    const r = parseEnquiry({ ...good, name: "Sam\u0007 Patel" }, 60_000);
    expect(r.ok && r.value.name).toBe("Sam Patel");
  });

  it("allows only the website origins that are configured", () => {
    const env = { WEBSITE_ORIGINS: "https://esend360.co.uk, https://www.esend360.co.uk/" } as unknown as NodeJS.ProcessEnv;
    expect(originAllowed("https://www.esend360.co.uk", env)).toBe(true);
    expect(originAllowed("https://evil.example", env)).toBe(false);
    expect(originAllowed(null, env)).toBe(false);
    expect(originAllowed("https://esend360.co.uk", {} as NodeJS.ProcessEnv)).toBe(false);
  });

  it("never keeps the raw IP", () => {
    const env = { ENQUIRY_IP_SECRET: "s" } as unknown as NodeJS.ProcessEnv;
    const h = hashIp("203.0.113.9, 10.0.0.1", env);
    expect(h).toMatch(/^[0-9a-f]{32}$/);
    expect(h).toBe(hashIp("203.0.113.9", env));
    expect(hashIp(null, env)).toBeNull();
  });

  it("neutralises spreadsheet formulas in the CSV", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell(null)).toBe("");
  });

  it("is a platform administrator screen only", () => {
    expect(navForRole("SYSTEM_ADMIN").some((i) => i.href === "/app/enquiries")).toBe(true);
    expect(canAccessPath("SYSTEM_ADMIN", "/app/enquiries")).toBe(true);
    expect(canAccessPath("SENCO", "/app/enquiries")).toBe(false);
    expect(canAccessPath("HEADTEACHER", "/app/enquiries")).toBe(false);
  });
});

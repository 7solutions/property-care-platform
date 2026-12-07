import { describe, expect, it } from "vitest";
import {
  customerInputSchema,
  fieldErrors,
  memberInputSchema,
  residenceCountries,
} from "./customers";

const valid = { name: "Milan Jovanović" };

describe("customerInputSchema (AP-10, AP-11)", () => {
  it("accepts a customer with only a name and fills defaults", () => {
    expect(customerInputSchema.parse(valid)).toEqual({
      name: "Milan Jovanović",
      countryOfResidence: null,
      language: "bs",
      phone: null,
      email: null,
      whatsapp: null,
      billingAddress: null,
      taxNumber: null,
      notes: null,
      status: "lead",
      source: null,
    });
  });

  it("trims text and turns empty form fields into null", () => {
    const parsed = customerInputSchema.parse({
      name: "  Ana  ",
      phone: "   ",
      notes: "",
      source: "",
      countryOfResidence: "",
    });
    expect(parsed).toMatchObject({
      name: "Ana",
      phone: null,
      notes: null,
      source: null,
      countryOfResidence: null,
    });
  });

  it("requires a name", () => {
    const result = customerInputSchema.safeParse({ name: "  " });
    expect(result.success).toBe(false);
    if (!result.success) expect(fieldErrors(result.error)).toEqual({ name: "required" });
  });

  it("accepts every field", () => {
    const parsed = customerInputSchema.parse({
      name: "Milan Jovanović",
      countryOfResidence: "de",
      language: "de",
      phone: "+49 170 123 45 67",
      email: "Milan.Jovanovic@Example.com",
      whatsapp: "+49 (170) 123-4567",
      billingStreet: "Königstraße 1",
      billingPostalCode: "70173",
      billingCity: "Stuttgart",
      billingCountry: "DE",
      taxNumber: "DE123456789",
      notes: "Zove poslije 18 h.",
      status: "active",
      source: "referral",
    });
    expect(parsed).toEqual({
      name: "Milan Jovanović",
      countryOfResidence: "DE",
      language: "de",
      phone: "+49 170 123 45 67",
      email: "milan.jovanovic@example.com",
      whatsapp: "+49 (170) 123-4567",
      billingAddress: {
        street: "Königstraße 1",
        postalCode: "70173",
        city: "Stuttgart",
        country: "DE",
      },
      taxNumber: "DE123456789",
      notes: "Zove poslije 18 h.",
      status: "active",
      source: "referral",
    });
  });

  it("keeps a partly filled billing address and drops empty parts", () => {
    expect(customerInputSchema.parse({ ...valid, billingCity: "Wien" }).billingAddress).toEqual({
      street: null,
      postalCode: null,
      city: "Wien",
      country: null,
    });
  });

  it("reports every invalid field with a message key", () => {
    const result = customerInputSchema.safeParse({
      name: "x".repeat(201),
      countryOfResidence: "XX",
      language: "fr",
      phone: "call me",
      email: "not-an-email",
      whatsapp: "12",
      billingCountry: "Germany",
      notes: "x".repeat(2001),
      status: "deleted",
      source: "tv",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(fieldErrors(result.error)).toEqual({
        name: "tooLong",
        countryOfResidence: "invalid",
        language: "invalid",
        phone: "invalidPhone",
        email: "invalidEmail",
        whatsapp: "invalidPhone",
        billingCountry: "invalid",
        notes: "tooLong",
        status: "invalid",
        source: "invalid",
      });
    }
  });

  it("offers the usual countries of residence, all ISO 3166 codes", () => {
    for (const code of ["DE", "AT", "CH", "SI", "BA"]) expect(residenceCountries).toContain(code);
    for (const code of residenceCountries) expect(code).toMatch(/^[A-Z]{2}$/);
    expect(new Set(residenceCountries).size).toBe(residenceCountries.length);
  });
});

describe("memberInputSchema (AP-12)", () => {
  it("accepts a family member without the approval right", () => {
    expect(
      memberInputSchema.parse({
        fullName: " Ana Jovanović ",
        email: "ANA@example.com",
        role: "member",
      }),
    ).toEqual({
      fullName: "Ana Jovanović",
      email: "ana@example.com",
      phone: null,
      role: "member",
      canApprove: false,
    });
  });

  it("reads the approval checkbox", () => {
    expect(
      memberInputSchema.parse({
        fullName: "Ana",
        email: "a@example.com",
        role: "member",
        canApprove: "on",
      }).canApprove,
    ).toBe(true);
  });

  it("an owner can always approve", () => {
    expect(
      memberInputSchema.parse({ fullName: "Milan", email: "m@example.com", role: "owner" })
        .canApprove,
    ).toBe(true);
  });

  it("requires name, email and a valid role", () => {
    const result = memberInputSchema.safeParse({ fullName: "", email: "", role: "admin" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(fieldErrors(result.error)).toEqual({
        fullName: "required",
        email: "required",
        role: "invalid",
      });
    }
  });
});

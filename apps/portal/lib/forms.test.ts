import { describe, expect, it } from "vitest";
import { formValues, isEmailTaken } from "./forms";

describe("formValues", () => {
  it("returns the text fields of a form and skips files and Next.js internals", () => {
    const form = new FormData();
    form.set("name", "Ana");
    form.set("canApprove", "on");
    form.set("$ACTION_ID_abc", "");
    form.set("file", new Blob(["x"]), "x.txt");
    expect(formValues(form)).toEqual({ name: "Ana", canApprove: "on" });
  });
});

describe("isEmailTaken", () => {
  it("recognises Supabase's error for an email that already has an account", () => {
    expect(isEmailTaken({ code: "email_exists", status: 422 })).toBe(true);
    expect(isEmailTaken({ code: "user_already_exists", status: 422 })).toBe(true);
  });

  it("does not treat other errors as a taken email", () => {
    expect(isEmailTaken({ code: "validation_failed", status: 400 })).toBe(false);
    expect(isEmailTaken({ status: 500 })).toBe(false);
    expect(isEmailTaken(null)).toBe(false);
  });
});

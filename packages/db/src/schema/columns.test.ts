import { getTableConfig, pgTable, text } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { baseColumns } from "./columns";

describe("baseColumns", () => {
  const example = pgTable("example", { ...baseColumns, name: text("name") });
  const columns = Object.fromEntries(getTableConfig(example).columns.map((c) => [c.name, c]));

  it("adds the columns every table must have", () => {
    expect(Object.keys(columns)).toEqual(
      expect.arrayContaining(["id", "tenant_id", "created_at", "updated_at", "deleted_at"]),
    );
  });

  it("uses a uuid primary key and requires a tenant", () => {
    expect(columns.id?.getSQLType()).toBe("uuid");
    expect(columns.id?.primary).toBe(true);
    expect(columns.tenant_id?.notNull).toBe(true);
  });

  it("stores timestamps with time zone and keeps deleted_at nullable", () => {
    for (const name of ["created_at", "updated_at", "deleted_at"]) {
      expect(columns[name]?.getSQLType()).toBe("timestamp with time zone");
    }
    expect(columns.deleted_at?.notNull).toBe(false);
  });
});

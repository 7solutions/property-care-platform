import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { claimsFor, customers, people, seed, tenantA } from "./fixtures";
import { asOwner, asService, asUser, createTestDb, rows, type SupabaseDefaults } from "./harness";

// Table privileges must not depend on which default privileges a Supabase project has
// (older projects grant everything on new tables, newer ones almost nothing).

const tables = ["tenant", "profiles", "customer", "customer_member", "audit_log"] as const;

describe.each<SupabaseDefaults>(["permissive", "restrictive"])(
  "with %s Supabase defaults",
  (defaults) => {
    let pg: PGlite;

    beforeAll(async () => {
      pg = await createTestDb(defaults);
      await seed(pg);
    }, 120_000);

    afterAll(async () => {
      await pg?.close();
    });

    describe("service role (trusted server code)", () => {
      it("reads every table", async () => {
        const counts = await asService(pg, async (tx) => {
          const result: Record<string, number> = {};
          for (const table of tables) {
            result[table] = (await rows(tx, `select 1 from ${table}`)).length;
          }
          return result;
        });
        expect(counts.profiles).toBeGreaterThan(0);
        expect(counts.customer).toBeGreaterThan(0);
      });

      it("writes profiles, customers and memberships", async () => {
        const done = await asService(pg, async (tx) => {
          await tx.query("update profiles set full_name = 'Changed' where id = $1", [
            people.owner1.id,
          ]);
          const customer = await rows<{ id: string }>(
            tx,
            "insert into customer (tenant_id, name) values ($1, 'New') returning id",
            [tenantA],
          );
          await tx.query(
            "insert into customer_member (tenant_id, customer_id, profile_id, role, can_approve) values ($1, $2, $3, 'owner', true)",
            [tenantA, customer[0]!.id, people.owner2.id],
          );
          await tx.query("update customer set name = 'Renamed' where id = $1", [customers.c2.id]);
          return true;
        });
        expect(done).toBe(true);
      });

      it("cannot truncate any table (TRUNCATE skips row triggers: audit, last admin)", async () => {
        for (const table of tables) {
          await expect(
            asService(pg, (tx) => tx.query(`truncate ${table} cascade`)),
          ).rejects.toThrow(/permission denied|cannot be changed/);
        }
      });

      it("cannot write audit rows directly", async () => {
        await expect(
          asService(pg, (tx) =>
            tx.query(
              "insert into audit_log (tenant_id, object_type, object_id, action) values ($1, 'x', $1, 'insert')",
              [tenantA],
            ),
          ),
        ).rejects.toThrow(/permission denied/);
      });
    });

    describe("logged-in users and anonymous visitors", () => {
      it("cannot truncate any table", async () => {
        for (const table of tables) {
          await expect(
            asUser(pg, claimsFor("adminA"), (tx) => tx.query(`truncate ${table} cascade`)),
          ).rejects.toThrow(/permission denied/);
          await expect(
            asOwner(pg, async (tx) => {
              await tx.exec("set local role anon");
              return tx.query(`truncate ${table} cascade`);
            }),
          ).rejects.toThrow(/permission denied/);
        }
      });

      it("anonymous visitors read nothing", async () => {
        for (const table of tables) {
          await expect(
            asOwner(pg, async (tx) => {
              await tx.exec("set local role anon");
              return tx.query(`select 1 from ${table}`);
            }),
          ).rejects.toThrow(/permission denied/);
        }
      });

      it("the grants the policies rely on are in place", async () => {
        expect(
          await asUser(
            pg,
            claimsFor("adminA"),
            async (tx) => (await rows(tx, "select id from customer")).length,
          ),
        ).toBe(2);
        expect(
          await asUser(
            pg,
            claimsFor("owner1"),
            async (tx) => (await rows(tx, "select id from customer")).length,
          ),
        ).toBe(1);
        const renamed = await asUser(pg, claimsFor("owner1"), async (tx) => {
          await tx.query("update profiles set full_name = 'Me' where id = $1", [people.owner1.id]);
          return (await rows<{ full_name: string }>(tx, "select full_name from profiles"))[0]
            ?.full_name;
        });
        expect(renamed).toBe("Me");
      });
    });
  },
);

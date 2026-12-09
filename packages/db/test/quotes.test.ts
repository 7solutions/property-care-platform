import type { PGlite, Transaction } from "@electric-sql/pglite";
import { convertMoney, lineTotalCents, money, needsReapproval } from "@pcp/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  catalogItems,
  claimsFor,
  memberships,
  people,
  properties,
  seed,
  seedCatalog,
  seedProperties,
  seedWorkOrders,
  servicePrices,
  tenantA,
  tenantB,
  workOrders,
  type Person,
} from "./fixtures";
import { asOwner, become, createTestDb, rows } from "./harness";

// Quotes and approvals (docs/fsd.md §4.2, §8; decisions of 2026-12-09). The office prepares a
// quote for a work order; sending it routes it: within the contract's limit and without
// "requires approval" items it is approved automatically, otherwise the work order waits for the
// owner. The office records phone (up to the emergency limit), written (with evidence) and
// emergency decisions; owners and members with the approval right decide themselves. Amounts are
// locked once sent; approvals are append-only; owners read quotes through views without the cost
// price. Fixtures: wo1 is a scheduled visit on p1 (Basic contract, EUR: limit 50,00, emergency
// 150,00, 48 h); wo2 is a draft on p2, whose Comfort contract starts only in 2030 (no active
// contract: limits 0).

let pg: PGlite;

beforeAll(async () => {
  pg = await createTestDb();
  await seed(pg);
  await seedProperties(pg);
  await seedCatalog(pg);
  await seedWorkOrders(pg);
}, 120_000);

afterAll(async () => {
  await pg?.close();
});

const wo1 = workOrders.wo1.id;
const wo2 = workOrders.wo2.id;

const one = async <T>(tx: Transaction, sql: string, params: unknown[] = []) =>
  (await rows<T>(tx, sql, params))[0]!;

/** Read as the migration owner without leaving the current user's session. */
const peek = async <T>(tx: Transaction, sql: string, params: unknown[] = []) => {
  await tx.exec("reset role");
  const result = await rows<T>(tx, sql, params);
  await tx.exec("set local role authenticated");
  return result;
};

/** Run fn as this person inside a rolled-back transaction. */
const as = <T>(person: Person, fn: (tx: Transaction) => Promise<T>, aal?: "aal1" | "aal2") =>
  asOwner(pg, async (tx) => {
    await become(tx, claimsFor(person, aal));
    return fn(tx);
  });

type Line = {
  id?: string;
  kind?: string;
  catalogItemId?: string | null;
  description?: string | null;
  unit?: string | null;
  quantityMilli?: number;
  unitPriceCents?: number | null;
  costPriceCents?: number | null;
  requiresApproval?: boolean;
};

const createQuote = async (tx: Transaction, wo = wo1, replaces: string | null = null) =>
  (
    await one<{ id: string }>(tx, "select public.create_quote($1, 'Popravka', null, $2) as id", [
      wo,
      replaces,
    ])
  ).id;

const saveLine = async (tx: Transaction, quote: string, line: Line = {}) =>
  (
    await one<{ id: string }>(tx, "select public.save_quote_line($1, $2) as id", [
      quote,
      JSON.stringify({
        kind: "labour",
        catalogItemId: null,
        description: "Rad",
        unit: "hour",
        quantityMilli: 1000,
        unitPriceCents: 1000,
        costPriceCents: null,
        requiresApproval: false,
        ...line,
      }),
    ])
  ).id;

const send = async (tx: Transaction, quote: string) =>
  (await one<{ s: string }>(tx, "select public.send_quote($1) as s", [quote])).s;

/** A quote with one free line of this amount, sent. */
const sentQuote = async (tx: Transaction, cents: number, wo = wo1, extra: Line = {}) => {
  const quote = await createQuote(tx, wo);
  await saveLine(tx, quote, { unitPriceCents: cents, ...extra });
  const status = await send(tx, quote);
  return { quote, status };
};

const decide = async (
  tx: Transaction,
  quote: string,
  decision: "approved" | "rejected",
  channel: string,
  options: {
    member?: string | null;
    reason?: string | null;
    source?: string | null;
    at?: string | null;
  } = {},
) =>
  (
    await one<{ s: string }>(
      tx,
      "select public.record_quote_decision($1, $2, $3, $4, $5, $6, $7) as s",
      [
        quote,
        decision,
        channel,
        options.member ?? null,
        options.reason ?? null,
        options.source ?? null,
        options.at ?? null,
      ],
    )
  ).s;

const ownerDecide = async (
  tx: Transaction,
  quote: string,
  decision: "approved" | "rejected",
  reason: string | null = null,
  device: string | null = "iPhone 15 / app 1.0",
) =>
  (
    await one<{ s: string }>(tx, "select public.decide_quote($1, $2, $3, $4) as s", [
      quote,
      decision,
      reason,
      device,
    ])
  ).s;

const evidencePath = (
  quote: string,
  id: string,
  ext = "pdf",
  property: string = properties.p1.id,
) => `${tenantA}/${property}/quotes/${quote}/${id}.${ext}`;

let evidenceCounter = 0;
const addEvidence = async (
  tx: Transaction,
  quote: string,
  contentType = "application/pdf",
  property: string = properties.p1.id,
) => {
  evidenceCounter += 1;
  const id = `00000000-0000-4000-9000-${String(evidenceCounter).padStart(12, "0")}`;
  const ext =
    contentType === "application/pdf" ? "pdf" : contentType.split("/")[1]!.replace("jpeg", "jpg");
  await tx.query("select public.add_quote_evidence($1, $2, $3, $4, $5)", [
    quote,
    id,
    evidencePath(quote, id, ext, property),
    contentType,
    1234,
  ]);
  return id;
};

const workOrderStatus = async (tx: Transaction, wo = wo1) =>
  (await peek<{ status: string }>(tx, "select status from work_order where id = $1", [wo]))[0]!
    .status;

const quoteRow = async (tx: Transaction, quote: string) =>
  (
    await peek<{
      status: string;
      total_cents: number;
      currency: string;
      limit_without_approval_cents: number | null;
      emergency_limit_cents: number | null;
      sent_at: Date | null;
      deadline_at: Date | null;
      sent_by: string | null;
    }>(tx, "select * from quote where id = $1", [quote])
  )[0]!;

const approvals = (tx: Transaction, quote: string) =>
  peek<{
    decision: string;
    channel: string;
    amount_cents: number;
    currency: string;
    member_id: string | null;
    entered_by: string;
    device: string | null;
    reason: string | null;
    written_source: string | null;
    message_at: Date | null;
  }>(tx, "select * from approval where quote_id = $1 order by created_at", [quote]);

// --- Money ---------------------------------------------------------------------------------------

describe("money in the database", () => {
  it("computes line totals with the same half-up rounding as the shared helper", async () => {
    const pairs: [number, number][] = [
      [1500, 1], // 1,5 cents → 2
      [500, 1], // 0,5 → 1
      [2500, 3], // 7,5 → 8
      [1250, 1002], // 1252,5 → 1253
      [1499, 1], // 1,499 → 1
      [1501, 1], // 1,501 → 2
      [1333, 2999], // 3997,667 → 3998
      [1000, 4000],
      [3000, 2550],
    ];
    const totals = await as("dispatcherA", async (tx) => {
      const quote = await createQuote(tx);
      const result: number[] = [];
      for (const [quantityMilli, unitPriceCents] of pairs) {
        const id = await saveLine(tx, quote, { quantityMilli, unitPriceCents });
        result.push(
          (
            await one<{ t: number }>(
              tx,
              "select line_total_cents as t from quote_line where id = $1",
              [id],
            )
          ).t,
        );
      }
      return result;
    });
    expect(totals).toEqual(pairs.map(([q, p]) => lineTotalCents(q, p)));
    expect(totals.slice(0, 4)).toEqual([2, 1, 8, 1253]);
  });

  it("app.round_money rounds exactly .5 up, like the shared helper", async () => {
    const values = await asOwner(pg, (tx) =>
      rows<{ a: number; b: number; c: number; d: number }>(
        tx,
        "select app.round_money(0.5) as a, app.round_money(2.5) as b, app.round_money(2.4999) as c, app.round_money(1252.5) as d",
      ),
    );
    expect(values[0]).toEqual({ a: 1, b: 3, c: 2, d: 1253 });
  });

  it("converts at the fixed rate exactly like the shared helper", async () => {
    const samples: [number, "EUR" | "BAM", "EUR" | "BAM"][] = [
      [100, "EUR", "BAM"],
      [5000, "EUR", "BAM"],
      [50_000, "EUR", "BAM"], // 97.791,5 → 97.792
      [9779, "BAM", "EUR"],
      [100, "BAM", "EUR"],
      [1234, "EUR", "EUR"],
    ];
    const converted = await asOwner(pg, async (tx) => {
      const result: number[] = [];
      for (const [cents, from, to] of samples) {
        result.push(
          (
            await one<{ c: number }>(tx, "select app.convert_cents($1, $2, $3) as c", [
              cents,
              from,
              to,
            ])
          ).c,
        );
      }
      return result;
    });
    expect(converted).toEqual(
      samples.map(([c, from, to]) => convertMoney(money(c, from), to).amountCents),
    );
  });

  it("keeps the quote's total equal to the sum of its lines, also when a line is removed", async () => {
    const totals = await as("dispatcherA", async (tx) => {
      const quote = await createQuote(tx);
      const a = await saveLine(tx, quote, { unitPriceCents: 1500, quantityMilli: 1500 }); // 2250
      await saveLine(tx, quote, { unitPriceCents: 999 }); // 999
      const afterAdd = (await quoteRow(tx, quote)).total_cents;
      await saveLine(tx, quote, { id: a, unitPriceCents: 1500, quantityMilli: 2000 }); // 3000
      const afterEdit = (await quoteRow(tx, quote)).total_cents;
      await tx.query("select public.remove_quote_line($1)", [a]);
      const afterRemove = (await quoteRow(tx, quote)).total_cents;
      return [afterAdd, afterEdit, afterRemove];
    });
    expect(totals).toEqual([3249, 3999, 999]);
  });

  it("takes a price-list line's name, unit, price and approval flag from the list for the property's area", async () => {
    const line = await as("dispatcherA", async (tx) => {
      await peek(tx, "update service_catalog_item set requires_approval = true where id = $1", [
        catalogItems.mowing.id,
      ]);
      const quote = await createQuote(tx);
      const id = await saveLine(tx, quote, {
        kind: "other",
        catalogItemId: catalogItems.mowing.id,
        description: null,
        unit: null,
        unitPriceCents: null,
        quantityMilli: 2000,
      });
      return one<Record<string, unknown>>(tx, "select * from quote_line where id = $1", [id]);
    });
    expect(line).toMatchObject({
      description: "Košenje trave",
      unit: "visit",
      unit_price_cents: 4000,
      line_total_cents: 8000,
      requires_approval: true,
      original_unit_price_cents: null,
      original_currency: null,
    });
  });

  it("refuses a price for a price-list line and an item not offered in the property's area", async () => {
    await expect(
      as("dispatcherA", async (tx) => {
        const quote = await createQuote(tx);
        await saveLine(tx, quote, { catalogItemId: catalogItems.mowing.id, unitPriceCents: 1 });
      }),
    ).rejects.toThrow(/price list/);
    await expect(
      as("dispatcherA", async (tx) => {
        const quote = await createQuote(tx, wo2); // p2 has no area: nothing is offered there
        await saveLine(tx, quote, {
          catalogItemId: catalogItems.mowing.id,
          description: null,
          unit: null,
          unitPriceCents: null,
        });
      }),
    ).rejects.toThrow(/not offered/);
    await expect(
      as("dispatcherA", async (tx) => {
        const quote = await createQuote(tx);
        await saveLine(tx, quote, {
          catalogItemId: catalogItems.itemB.id, // tenant B's item
          description: null,
          unit: null,
          unitPriceCents: null,
        });
      }),
    ).rejects.toThrow(/not offered/);
  });

  it("converts a price-list price in another currency at the fixed rate and marks the line", async () => {
    const line = await as("dispatcherA", async (tx) => {
      await peek(
        tx,
        "update service_price set price_cents = 9779, currency = 'BAM' where id = $1",
        [servicePrices.mowingGradiska.id],
      );
      const quote = await createQuote(tx);
      const id = await saveLine(tx, quote, {
        catalogItemId: catalogItems.mowing.id,
        description: null,
        unit: null,
        unitPriceCents: null,
      });
      return one<Record<string, unknown>>(tx, "select * from quote_line where id = $1", [id]);
    });
    expect(line).toMatchObject({
      unit_price_cents: 5000, // 97,79 KM → 50,00 €
      original_unit_price_cents: 9779,
      original_currency: "BAM",
    });
  });

  it("takes the currency from the contract and EUR without one", async () => {
    const currencies = await as("dispatcherA", async (tx) => {
      // The terms of an active contract never change; skip the triggers to stage a BAM contract.
      await tx.exec("reset role");
      await tx.exec("set local session_replication_role = replica");
      await tx.query("update contract set currency = 'BAM' where id = $1", [
        "00000000-0000-4000-8000-000000000211",
      ]);
      await tx.exec("set local session_replication_role = origin");
      await tx.exec("set local role authenticated");
      const a = await createQuote(tx, wo1);
      const b = await createQuote(tx, wo2); // p2: no contract in force yet
      return [(await quoteRow(tx, a)).currency, (await quoteRow(tx, b)).currency];
    });
    expect(currencies).toEqual(["BAM", "EUR"]);
  });
});

// --- Routing when sent ---------------------------------------------------------------------------

describe("sending a quote", () => {
  it("approves automatically at exactly the limit, with an auto approval, and leaves the work order planned", async () => {
    const result = await as("dispatcherA", async (tx) => {
      const { quote, status } = await sentQuote(tx, 5000);
      return {
        status,
        row: await quoteRow(tx, quote),
        approvals: await approvals(tx, quote),
        wo: await workOrderStatus(tx),
      };
    });
    expect(result.status).toBe("approved");
    expect(result.row).toMatchObject({
      status: "approved",
      limit_without_approval_cents: 5000,
      emergency_limit_cents: 15000,
    });
    expect(result.approvals).toMatchObject([
      {
        decision: "approved",
        channel: "auto",
        amount_cents: 5000,
        currency: "EUR",
        member_id: null,
      },
    ]);
    expect(result.wo).toBe("scheduled");
  });

  it("sends one cent above the limit to the owner: awaiting approval, deadline after the contract's hours", async () => {
    const result = await as("dispatcherA", async (tx) => {
      const { quote, status } = await sentQuote(tx, 5001);
      return {
        status,
        row: await quoteRow(tx, quote),
        approvals: await approvals(tx, quote),
        wo: await workOrderStatus(tx),
      };
    });
    expect(result.status).toBe("sent");
    expect(result.approvals).toEqual([]);
    expect(result.wo).toBe("awaiting_approval");
    expect(result.row.sent_by).toBe(people.dispatcherA.id);
    expect(result.row.deadline_at!.getTime() - result.row.sent_at!.getTime()).toBe(
      48 * 3600 * 1000,
    );
  });

  it("sends a quote with a 'requires approval' item to the owner, whatever the amount", async () => {
    const status = await as(
      "dispatcherA",
      async (tx) => (await sentQuote(tx, 100, wo1, { requiresApproval: true })).status,
    );
    expect(status).toBe("sent");
  });

  it("without an active contract the limit and the emergency limit are 0", async () => {
    const result = await as("dispatcherA", async (tx) => {
      const { quote, status } = await sentQuote(tx, 1, wo2);
      return { status, row: await quoteRow(tx, quote) };
    });
    expect(result.status).toBe("sent");
    expect(result.row).toMatchObject({
      limit_without_approval_cents: 0,
      emergency_limit_cents: 0,
      currency: "EUR",
    });
  });

  it("an ended contract counts as no contract", async () => {
    const result = await as("dispatcherA", async (tx) => {
      await tx.exec("reset role");
      await tx.exec("set local session_replication_role = replica");
      await tx.query("update contract set end_date = '2026-11-30' where id = $1", [
        "00000000-0000-4000-8000-000000000211",
      ]);
      await tx.exec("set local session_replication_role = origin");
      await tx.exec("set local role authenticated");
      const { quote, status } = await sentQuote(tx, 100);
      return { status, row: await quoteRow(tx, quote) };
    });
    expect(result.status).toBe("sent");
    expect(result.row.limit_without_approval_cents).toBe(0);
  });

  it("refuses to send a quote without lines, and sending twice returns the status", async () => {
    await expect(as("dispatcherA", async (tx) => send(tx, await createQuote(tx)))).rejects.toThrow(
      /at least one line/,
    );
    const again = await as("dispatcherA", async (tx) => {
      const { quote } = await sentQuote(tx, 9000);
      return send(tx, quote);
    });
    expect(again).toBe("sent");
  });

  it("allows one open quote per work order", async () => {
    await expect(
      as("dispatcherA", async (tx) => {
        await createQuote(tx);
        await createQuote(tx);
      }),
    ).rejects.toThrow(/open quote/);
  });
});

// --- Locked after sending ------------------------------------------------------------------------

describe("amounts are locked once sent", () => {
  it("lines can no longer be added, changed or removed", async () => {
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000);
        await saveLine(tx, quote, { unitPriceCents: 1 });
      }),
    ).rejects.toThrow(/draft/);
    await expect(
      as("dispatcherA", async (tx) => {
        const quote = await createQuote(tx);
        const line = await saveLine(tx, quote, { unitPriceCents: 9000 });
        await send(tx, quote);
        await tx.query("select public.remove_quote_line($1)", [line]);
      }),
    ).rejects.toThrow(/draft/);
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000);
        await tx.query("select public.update_quote($1, 'Changed', null)", [quote]);
      }),
    ).rejects.toThrow(/draft/);
  });

  it("not even the table owner can change a sent quote's lines or total directly", async () => {
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000);
        await peek(tx, "update quote_line set unit_price_cents = 1 where quote_id = $1", [quote]);
      }),
    ).rejects.toThrow(/locked/);
    // A change that leaves the total alone is stopped by the line rule itself.
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000);
        await peek(tx, "update quote_line set description = $2 where quote_id = $1", [quote, "x"]);
      }),
    ).rejects.toThrow(/only a draft quote can be changed/);
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000);
        await peek(tx, "update quote set total_cents = 1 where id = $1", [quote]);
      }),
    ).rejects.toThrow(/locked/);
  });
});

// --- Decisions recorded by the office ----------------------------------------------------------

describe("phone decisions", () => {
  const owner1 = memberships.owner1OfC1.id;

  it("approve up to and including the emergency limit, naming the owner", async () => {
    const result = await as("dispatcherA", async (tx) => {
      const { quote } = await sentQuote(tx, 15_000);
      const status = await decide(tx, quote, "approved", "phone", { member: owner1 });
      return { status, approvals: await approvals(tx, quote), wo: await workOrderStatus(tx) };
    });
    expect(result.status).toBe("approved");
    expect(result.approvals).toMatchObject([
      {
        decision: "approved",
        channel: "phone",
        amount_cents: 15_000,
        member_id: owner1,
        entered_by: people.dispatcherA.id,
      },
    ]);
    expect(result.wo).toBe("scheduled");
  });

  it("refuse an approval one cent above the emergency limit", async () => {
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 15_001);
        await decide(tx, quote, "approved", "phone", { member: owner1 });
      }),
    ).rejects.toThrow(/emergency limit/);
  });

  it("record a rejection of any amount, with a reason; the work order is rejected", async () => {
    const result = await as("dispatcherA", async (tx) => {
      const { quote } = await sentQuote(tx, 90_000);
      const status = await decide(tx, quote, "rejected", "phone", {
        member: owner1,
        reason: "Preskupo",
      });
      return { status, wo: await workOrderStatus(tx) };
    });
    expect(result).toEqual({ status: "rejected", wo: "rejected" });
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 90_000);
        await decide(tx, quote, "rejected", "phone", { member: owner1 });
      }),
    ).rejects.toThrow(/reason/);
  });
});

describe("who gave the decision on the owner's side", () => {
  const record = (member: string, channel: "phone" | "written") =>
    as("dispatcherA", async (tx) => {
      const { quote } = await sentQuote(tx, 9000);
      if (channel === "written") await addEvidence(tx, quote);
      return decide(tx, quote, "approved", channel, {
        member,
        source: channel === "written" ? "email" : null,
        at: channel === "written" ? new Date().toISOString() : null,
      });
    });

  for (const channel of ["phone", "written"] as const) {
    it(`${channel}: the owner can be named`, async () => {
      expect(await record(memberships.owner1OfC1.id, channel)).toBe("approved");
    });

    it(`${channel}: a member without the approval right cannot be named`, async () => {
      await expect(record(memberships.member1OfC1.id, channel)).rejects.toThrow(/approval right/);
    });

    it(`${channel}: a member with the approval right can be named`, async () => {
      const status = await as("dispatcherA", async (tx) => {
        await peek(tx, "update customer_member set can_approve = true where id = $1", [
          memberships.member1OfC1.id,
        ]);
        const { quote } = await sentQuote(tx, 9000);
        if (channel === "written") await addEvidence(tx, quote);
        return decide(tx, quote, "approved", channel, {
          member: memberships.member1OfC1.id,
          source: channel === "written" ? "sms" : null,
          at: channel === "written" ? new Date().toISOString() : null,
        });
      });
      expect(status).toBe("approved");
    });

    it(`${channel}: the owner of another customer cannot be named`, async () => {
      await expect(record(memberships.owner2OfC2.id, channel)).rejects.toThrow(/approval right/);
    });
  }

  it("a removed member cannot be named", async () => {
    await expect(
      as("dispatcherA", async (tx) => {
        await peek(
          tx,
          "update customer_member set can_approve = true, deleted_at = now() where id = $1",
          [memberships.member1OfC1.id],
        );
        const { quote } = await sentQuote(tx, 9000);
        await decide(tx, quote, "approved", "phone", { member: memberships.member1OfC1.id });
      }),
    ).rejects.toThrow(/approval right/);
  });
});

describe("written decisions", () => {
  const owner1 = memberships.owner1OfC1.id;

  it("have no upper limit, need evidence, and link the evidence to the approval", async () => {
    const result = await as("dispatcherA", async (tx) => {
      const { quote } = await sentQuote(tx, 900_000);
      const evidence = await addEvidence(tx, quote, "image/png");
      const status = await decide(tx, quote, "approved", "written", {
        member: owner1,
        source: "whatsapp",
        at: new Date().toISOString(),
      });
      const [approval] = await approvals(tx, quote);
      const linked = await peek<{ approval_id: string | null }>(
        tx,
        "select approval_id from approval_evidence where id = $1",
        [evidence],
      );
      const approvalId = (
        await peek<{ id: string }>(tx, "select id from approval where quote_id = $1", [quote])
      )[0]!.id;
      return { status, approval, linked: linked[0]!.approval_id === approvalId };
    });
    expect(result.status).toBe("approved");
    expect(result.approval).toMatchObject({
      channel: "written",
      written_source: "whatsapp",
      member_id: owner1,
    });
    expect(result.approval!.message_at).toBeInstanceOf(Date);
    expect(result.linked).toBe(true);
  });

  it("are refused without evidence", async () => {
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000);
        await decide(tx, quote, "approved", "written", {
          member: owner1,
          source: "email",
          at: new Date().toISOString(),
        });
      }),
    ).rejects.toThrow(/evidence/);
  });

  it("need the source and the time of the owner's message, after sending and not in the future", async () => {
    const attempt = (source: string | null, at: (sentAt: Date) => string | null) =>
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000);
        await addEvidence(tx, quote);
        const sentAt = (await quoteRow(tx, quote)).sent_at!;
        await decide(tx, quote, "approved", "written", { member: owner1, source, at: at(sentAt) });
      });
    await expect(attempt(null, () => new Date().toISOString())).rejects.toThrow(/source/);
    await expect(attempt("email", () => null)).rejects.toThrow(/time of the message/);
    await expect(
      attempt("email", (s) => new Date(s.getTime() - 60_000).toISOString()),
    ).rejects.toThrow(/time of the message/);
    await expect(
      attempt("email", (s) => new Date(s.getTime() + 3_600_000).toISOString()),
    ).rejects.toThrow(/time of the message/);
  });

  it("evidence accepts screenshots and PDFs only, under the quote's own path", async () => {
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000);
        await tx.query("select public.add_quote_evidence($1, $2, $3, 'text/html', 10)", [
          quote,
          "00000000-0000-4000-9100-000000000001",
          evidencePath(quote, "00000000-0000-4000-9100-000000000001", "html"),
        ]);
      }),
    ).rejects.toThrow(/type/);
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000);
        const id = "00000000-0000-4000-9100-000000000002";
        await tx.query("select public.add_quote_evidence($1, $2, $3, 'application/pdf', 10)", [
          quote,
          id,
          `${tenantA}/${properties.p2.id}/quotes/${quote}/${id}.pdf`,
        ]);
      }),
    ).rejects.toThrow(/path/);
  });

  it("evidence can be removed until it is linked, never after", async () => {
    const path = await as("dispatcherA", async (tx) => {
      const { quote } = await sentQuote(tx, 9000);
      const id = await addEvidence(tx, quote);
      return (await one<{ p: string }>(tx, "select public.remove_quote_evidence($1) as p", [id])).p;
    });
    expect(path).toMatch(/\/quotes\//);
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000);
        const id = await addEvidence(tx, quote);
        await decide(tx, quote, "approved", "written", {
          member: owner1,
          source: "email",
          at: new Date().toISOString(),
        });
        await tx.query("select public.remove_quote_evidence($1)", [id]);
      }),
    ).rejects.toThrow(/linked to a decision cannot be removed/);
    // Below the function, the table rule keeps linked evidence, even for the table owner.
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000);
        const id = await addEvidence(tx, quote);
        await decide(tx, quote, "approved", "written", {
          member: owner1,
          source: "email",
          at: new Date().toISOString(),
        });
        await peek(tx, "update approval_evidence set deleted_at = now() where id = $1", [id]);
      }),
    ).rejects.toThrow(/linked to a decision cannot be changed/);
  });
});

describe("emergencies", () => {
  it("the office approves alone up to the emergency limit, with a reason", async () => {
    const result = await as("dispatcherA", async (tx) => {
      const { quote } = await sentQuote(tx, 15_000);
      const status = await decide(tx, quote, "approved", "emergency", { reason: "Pukla cijev" });
      return { status, approvals: await approvals(tx, quote) };
    });
    expect(result.status).toBe("approved");
    expect(result.approvals).toMatchObject([
      {
        channel: "emergency",
        member_id: null,
        reason: "Pukla cijev",
        entered_by: people.dispatcherA.id,
      },
    ]);
  });

  it("are refused above the emergency limit, without a reason, as a rejection, and without an active contract", async () => {
    const attempt = (
      cents: number,
      reason: string | null,
      decision: "approved" | "rejected" = "approved",
      wo = wo1,
    ) =>
      as("adminA", async (tx) => {
        const { quote } = await sentQuote(tx, cents, wo);
        await decide(tx, quote, decision, "emergency", { reason });
      });
    await expect(attempt(15_001, "Pukla cijev")).rejects.toThrow(/emergency limit/);
    await expect(attempt(9000, null)).rejects.toThrow(/reason/);
    await expect(attempt(9000, "x", "rejected")).rejects.toThrow(/approval/);
    await expect(attempt(1, "Pukla cijev", "approved", wo2)).rejects.toThrow(/emergency limit/);
  });

  it("only office staff record decisions; the app and auto channels are not theirs", async () => {
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000);
        await decide(tx, quote, "approved", "app", { member: memberships.owner1OfC1.id });
      }),
    ).rejects.toThrow(/channel/);
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000);
        await become(tx, claimsFor("technicianA"));
        await decide(tx, quote, "approved", "emergency", { reason: "x" });
      }),
    ).rejects.toThrow(/not found/);
  });
});

// --- Owners and members in the app ---------------------------------------------------------------

describe("owners decide in the app", () => {
  it("the owner approves at aal1: channel app, the device and the owner recorded; the order is planned again", async () => {
    const result = await as("dispatcherA", async (tx) => {
      const { quote } = await sentQuote(tx, 9000);
      await become(tx, claimsFor("owner1"));
      const status = await ownerDecide(tx, quote, "approved");
      return { status, approvals: await approvals(tx, quote), wo: await workOrderStatus(tx) };
    });
    expect(result.status).toBe("approved");
    expect(result.approvals).toMatchObject([
      {
        channel: "app",
        decision: "approved",
        member_id: memberships.owner1OfC1.id,
        entered_by: people.owner1.id,
        device: "iPhone 15 / app 1.0",
        amount_cents: 9000,
      },
    ]);
    expect(result.wo).toBe("scheduled");
  });

  it("a rejection rejects the work order; repeating the same decision returns the status", async () => {
    const result = await as("dispatcherA", async (tx) => {
      const { quote } = await sentQuote(tx, 9000);
      await become(tx, claimsFor("owner1"));
      const first = await ownerDecide(tx, quote, "rejected", "Sačekaću proljeće");
      const again = await ownerDecide(tx, quote, "rejected");
      return {
        first,
        again,
        n: (await approvals(tx, quote)).length,
        wo: await workOrderStatus(tx),
      };
    });
    expect(result).toEqual({ first: "rejected", again: "rejected", n: 1, wo: "rejected" });
  });

  it("the opposite decision after a decision is refused", async () => {
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000);
        await become(tx, claimsFor("owner1"));
        await ownerDecide(tx, quote, "approved");
        await ownerDecide(tx, quote, "rejected");
      }),
    ).rejects.toThrow(/already decided/);
  });

  it("a member with the approval right decides; one without it cannot", async () => {
    const status = await as("dispatcherA", async (tx) => {
      await peek(tx, "update customer_member set can_approve = true where id = $1", [
        memberships.member1OfC1.id,
      ]);
      const { quote } = await sentQuote(tx, 9000);
      await become(tx, claimsFor("member1"));
      return ownerDecide(tx, quote, "approved");
    });
    expect(status).toBe("approved");
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000);
        await become(tx, claimsFor("member1"));
        await ownerDecide(tx, quote, "approved");
      }),
    ).rejects.toThrow(/approval right/);
  });

  it("owners of other properties, other tenants and staff cannot decide", async () => {
    for (const person of ["owner2", "ownerB", "adminA", "dispatcherA"] as const) {
      await expect(
        as("dispatcherA", async (tx) => {
          const { quote } = await sentQuote(tx, 9000);
          await become(tx, claimsFor(person));
          await ownerDecide(tx, quote, "approved");
        }),
        person,
      ).rejects.toThrow(/not found/);
    }
  });

  it("a draft or withdrawn quote cannot be decided", async () => {
    await expect(
      as("dispatcherA", async (tx) => {
        const quote = await createQuote(tx);
        await saveLine(tx, quote, { unitPriceCents: 9000 });
        await become(tx, claimsFor("owner1"));
        await ownerDecide(tx, quote, "approved");
      }),
    ).rejects.toThrow(/not found/);
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000);
        await tx.query("select public.withdraw_quote($1, 'Greška')", [quote]);
        await become(tx, claimsFor("owner1"));
        await ownerDecide(tx, quote, "approved");
      }),
    ).rejects.toThrow(/no longer open/);
  });
});

// --- Withdrawing, cancelling ----------------------------------------------------------------------

describe("withdrawing", () => {
  it("returns a waiting work order to its plan, and a new quote can follow", async () => {
    const result = await as("dispatcherA", async (tx) => {
      const { quote } = await sentQuote(tx, 9000);
      const status = await one<{ s: string }>(
        tx,
        "select public.withdraw_quote($1, 'Nova ponuda') as s",
        [quote],
      );
      const wo = await workOrderStatus(tx);
      await createQuote(tx);
      return { status: status.s, wo };
    });
    expect(result).toEqual({ status: "withdrawn", wo: "scheduled" });
  });

  it("cancelling a waiting work order withdraws its open quote", async () => {
    const status = await as("dispatcherA", async (tx) => {
      const { quote } = await sentQuote(tx, 9000);
      await tx.query(
        "update work_order set status = 'cancelled', cancel_reason = 'Vlasnik odustao' where id = $1",
        [wo1],
      );
      return (await quoteRow(tx, quote)).status;
    });
    expect(status).toBe("withdrawn");
  });

  it("the office cannot set awaiting approval, rejected or the actual cost directly", async () => {
    for (const set of [
      "status = 'awaiting_approval'",
      "status = 'rejected'",
      "actual_cost_cents = 100",
    ]) {
      await expect(
        as("dispatcherA", (tx) => tx.query(`update work_order set ${set} where id = $1`, [wo1])),
        set,
      ).rejects.toThrow(/not allowed|quote steps/);
    }
  });
});

// --- Actual cost and re-approval -----------------------------------------------------------------

describe("actual cost and re-approval", () => {
  const approvedBy = async (tx: Transaction, cents: number, how: "owner" | "auto") => {
    const { quote } = await sentQuote(tx, cents);
    if (how === "owner") {
      await become(tx, claimsFor("owner1"));
      await ownerDecide(tx, quote, "approved");
      await become(tx, claimsFor("dispatcherA"));
    }
    return quote;
  };
  const actual = async (tx: Transaction, cents: number) =>
    (
      await one<{ r: boolean }>(tx, "select public.set_work_order_actual_cost($1, $2) as r", [
        wo1,
        cents,
      ])
    ).r;

  it("is needed only above +10 % of the owner-approved total", async () => {
    const result = await as("dispatcherA", async (tx) => {
      await approvedBy(tx, 10_000, "owner");
      return [await actual(tx, 11_000), await actual(tx, 11_001), await actual(tx, 9000)];
    });
    expect(result).toEqual([false, true, false]);
  });

  it("an automatically approved quote ending above the limit needs approval even under +10 %", async () => {
    const result = await as("dispatcherA", async (tx) => {
      await approvedBy(tx, 4800, "auto");
      return [await actual(tx, 5000), await actual(tx, 5001)];
    });
    expect(result).toEqual([false, true]);
  });

  it("agrees with the shared rule", async () => {
    const cases: [number, string, number | null, number][] = [
      [10_000, "app", 5000, 11_000],
      [10_000, "app", 5000, 11_001],
      [999, "phone", 5000, 1098],
      [999, "phone", 5000, 1099],
      [4800, "auto", 5000, 5001],
      [4800, "written", 5000, 5001],
    ];
    const db = await asOwner(pg, async (tx) => {
      const result: boolean[] = [];
      for (const [approved, channel, limit, act] of cases) {
        result.push(
          (
            await one<{ r: boolean }>(tx, "select app.reapproval_needed($1, $2, $3, $4) as r", [
              act,
              approved,
              channel,
              limit,
            ])
          ).r,
        );
      }
      return result;
    });
    expect(db).toEqual(
      cases.map(([approved, channel, limit, act]) =>
        needsReapproval({
          actualCents: act,
          approvedTotalCents: approved,
          approvedChannel: channel as "app",
          limitCents: limit,
        }),
      ),
    );
  });

  it("needs an approved quote; is audited", async () => {
    await expect(as("dispatcherA", (tx) => actual(tx, 100))).rejects.toThrow(/approved quote/);
    const audit = await as("dispatcherA", async (tx) => {
      await approvedBy(tx, 4800, "auto");
      await actual(tx, 4900);
      return peek<{ new_values: Record<string, unknown> }>(
        tx,
        "select new_values from audit_log where object_type = 'work_order' and object_id = $1 and action = 'update' and new_values ? 'actual_cost_cents'",
        [wo1],
      );
    });
    expect(audit.map((a) => a.new_values.actual_cost_cents)).toEqual([4900]);
  });

  it("while pending, the completed order cannot be reviewed; an approved replacement clears it", async () => {
    await expect(
      as("dispatcherA", async (tx) => {
        await approvedBy(tx, 10_000, "owner");
        await actual(tx, 12_000);
        await peek(
          tx,
          "update work_order set status = 'completed', started_at = now(), finished_at = now() where id = $1",
          [wo1],
        );
        await tx.query("select public.publish_work_order_report($1)", [wo1]);
      }),
    ).rejects.toThrow(/re-approval/);

    const status = await as("dispatcherA", async (tx) => {
      const approved = await approvedBy(tx, 10_000, "owner");
      await peek(
        tx,
        "update work_order set status = 'in_progress', started_at = now() where id = $1",
        [wo1],
      );
      await actual(tx, 12_000);
      const replacement = await createQuote(tx, wo1, approved);
      await saveLine(tx, replacement, { unitPriceCents: 12_000 });
      const sent = await send(tx, replacement);
      const during = await workOrderStatus(tx);
      await become(tx, claimsFor("owner1"));
      await ownerDecide(tx, replacement, "approved");
      await become(tx, claimsFor("dispatcherA"));
      await peek(
        tx,
        "update work_order set status = 'completed', finished_at = now() where id = $1",
        [wo1],
      );
      const published = (
        await one<{ s: string }>(tx, "select public.publish_work_order_report($1) as s", [wo1])
      ).s;
      return { sent, during, published };
    });
    expect(status).toEqual({ sent: "sent", during: "in_progress", published: "reviewed" });
  });

  it("a replacement is never approved automatically and must replace the latest approved quote", async () => {
    const status = await as("dispatcherA", async (tx) => {
      const approved = await approvedBy(tx, 4800, "auto");
      const replacement = await createQuote(tx, wo1, approved);
      await saveLine(tx, replacement, { unitPriceCents: 100 });
      return send(tx, replacement);
    });
    expect(status).toBe("sent");
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000); // sent, not approved
        await tx.query("select public.withdraw_quote($1, 'x')", [quote]);
        await createQuote(tx, wo1, quote);
      }),
    ).rejects.toThrow(/latest approved/);
  });
});

// --- Permissions, views, audit ---------------------------------------------------------------------

describe("permissions", () => {
  it("only office staff at aal2 of the tenant prepare quotes", async () => {
    for (const [person, aal] of [
      ["technicianA", undefined],
      ["owner1", undefined],
      ["dispatcherA", "aal1"],
      ["adminB", undefined],
    ] as const) {
      await expect(
        as(person, (tx) => createQuote(tx), aal),
        `${person} ${aal ?? ""}`,
      ).rejects.toThrow(/not found/);
    }
  });

  it("office staff read quotes, lines, approvals and evidence of their tenant; nobody else reads the tables", async () => {
    const counts = await as("dispatcherA", async (tx) => {
      const { quote } = await sentQuote(tx, 9000);
      await addEvidence(tx, quote);
      const result: Record<string, number[]> = {};
      for (const person of [
        "dispatcherA",
        "adminA",
        "technicianA",
        "owner1",
        "member1",
        "adminB",
      ] as const) {
        await become(tx, claimsFor(person));
        result[person] = [];
        for (const table of ["quote", "quote_line", "approval", "approval_evidence"]) {
          result[person].push((await rows(tx, `select 1 from ${table}`)).length);
        }
      }
      return result;
    });
    expect(counts.dispatcherA).toEqual([1, 1, 0, 1]);
    expect(counts.adminA).toEqual([1, 1, 0, 1]);
    for (const person of ["technicianA", "owner1", "member1", "adminB"]) {
      expect(counts[person], person).toEqual([0, 0, 0, 0]);
    }
  });

  it("logged-in users cannot write the tables directly", async () => {
    for (const sql of [
      `insert into quote (tenant_id, work_order_id, property_id, currency) values ('${tenantA}', '${wo1}', '${properties.p1.id}', 'EUR')`,
      "update quote set description = 'x'",
      "delete from quote_line",
      "update approval set amount_cents = 1",
    ]) {
      await expect(
        as("adminA", (tx) => tx.query(sql)),
        sql,
      ).rejects.toThrow(/permission denied/);
    }
  });

  it("approvals are append-only, even for the service role and the table owner", async () => {
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 5000);
        await peek(tx, "update approval set amount_cents = 1 where quote_id = $1", [quote]);
      }),
    ).rejects.toThrow(/append-only/);
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 5000);
        await peek(tx, "delete from approval where quote_id = $1", [quote]);
      }),
    ).rejects.toThrow(/append-only/);
  });
});

describe("owner views", () => {
  it("owners and members see sent and decided quotes of their properties, never drafts or the cost price", async () => {
    const seen = await as("dispatcherA", async (tx) => {
      const draft = await createQuote(tx, wo2);
      await saveLine(tx, draft, { unitPriceCents: 100 });
      const quote = await createQuote(tx);
      await saveLine(tx, quote, { unitPriceCents: 9000, costPriceCents: 6000 });
      await send(tx, quote);
      const result: Record<string, unknown> = {};
      for (const person of ["owner1", "member1", "owner2", "ownerB"] as const) {
        await become(tx, claimsFor(person));
        result[person] = {
          quotes: (
            await rows<{ id: string; total_cents: number }>(
              tx,
              "select id, total_cents from owner_quote",
            )
          ).map((q) => q.total_cents),
          lines: await rows(tx, "select * from owner_quote_line"),
        };
      }
      return result;
    });
    expect(seen.owner1).toMatchObject({ quotes: [9000] });
    expect(seen.member1).toMatchObject({ quotes: [9000] });
    const line = (seen.owner1 as { lines: Record<string, unknown>[] }).lines[0]!;
    expect(line).toMatchObject({ unit_price_cents: 9000, line_total_cents: 9000 });
    expect(Object.keys(line)).not.toContain("cost_price_cents");
    expect(seen.owner2).toEqual({ quotes: [], lines: [] });
    expect(seen.ownerB).toEqual({ quotes: [], lines: [] });
  });

  it("owners see the decision history with who decided, and linked evidence only", async () => {
    const seen = await as("dispatcherA", async (tx) => {
      const { quote } = await sentQuote(tx, 900_000);
      await addEvidence(tx, quote);
      await decide(tx, quote, "approved", "written", {
        member: memberships.owner1OfC1.id,
        source: "email",
        at: new Date().toISOString(),
      });
      const other = await sentQuote(tx, 9000, wo2);
      await addEvidence(tx, other.quote, "application/pdf", properties.p2.id); // not linked; p2 belongs to owner2 anyway
      await become(tx, claimsFor("owner1"));
      return {
        approvals: await rows(
          tx,
          "select channel, decision, amount_cents, approver_name, written_source from owner_approval",
        ),
        evidence: (
          await rows<{ approval_id: string | null }>(
            tx,
            "select approval_id from owner_approval_evidence",
          )
        ).length,
      };
    });
    expect(seen.approvals).toEqual([
      {
        channel: "written",
        decision: "approved",
        amount_cents: 900_000,
        approver_name: "owner1",
        written_source: "email",
      },
    ]);
    expect(seen.evidence).toBe(1);
    // Evidence uploaded for a quote of their own property but not yet used for a decision stays hidden.
    const unlinked = await as("dispatcherA", async (tx) => {
      const { quote } = await sentQuote(tx, 900_000);
      await addEvidence(tx, quote);
      await become(tx, claimsFor("owner1"));
      return {
        quotes: (await rows(tx, "select id from owner_quote where id = $1", [quote])).length,
        evidence: (await rows(tx, "select id from owner_approval_evidence")).length,
      };
    });
    expect(unlinked).toEqual({ quotes: 1, evidence: 0 });
  });
});

describe("audit", () => {
  it("records approvals, quote status changes and sent amounts", async () => {
    const audit = await as("dispatcherA", async (tx) => {
      const { quote } = await sentQuote(tx, 9000);
      await become(tx, claimsFor("owner1"));
      await ownerDecide(tx, quote, "approved");
      return peek<{
        object_type: string;
        action: string;
        actor_id: string;
        new_values: Record<string, unknown>;
      }>(
        tx,
        "select object_type, action, actor_id, new_values from audit_log where object_type in ('quote', 'approval') order by created_at, object_type",
      );
    });
    const statuses = audit
      .filter((a) => a.object_type === "quote" && a.new_values.status)
      .map((a) => a.new_values.status);
    expect(statuses).toEqual(expect.arrayContaining(["draft", "sent", "approved"]));
    const approval = audit.find((a) => a.object_type === "approval")!;
    expect(approval).toMatchObject({ action: "insert", actor_id: people.owner1.id });
    expect(approval.new_values).toMatchObject({
      decision: "approved",
      channel: "app",
      amount_cents: 9000,
    });
    const total = audit.find((a) => a.object_type === "quote" && a.new_values.total_cents === 9000);
    expect(total).toBeDefined();
  });
});

describe("tenant isolation", () => {
  it("tenant B's admin cannot see or act on tenant A's quotes", async () => {
    await expect(
      as("dispatcherA", async (tx) => {
        const { quote } = await sentQuote(tx, 9000);
        await become(tx, claimsFor("adminB"));
        expect(await rows(tx, "select 1 from quote")).toEqual([]);
        await tx.query("select public.withdraw_quote($1, 'x')", [quote]);
      }),
    ).rejects.toThrow(/not found/);
    expect(tenantB).not.toBe(tenantA);
  });
});

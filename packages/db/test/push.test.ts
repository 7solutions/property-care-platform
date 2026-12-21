import type { PGlite, Transaction } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  claimsFor,
  people,
  seed,
  seedCatalog,
  seedProperties,
  seedWorkOrders,
  technicians,
  workOrders,
} from "./fixtures";
import { asOwner, asService, asUser, become, becomeService, createTestDb, rows } from "./harness";

// Push notifications (migration 0035, decided 2026-12-17): a trigger on work_order writes the
// outbox push_message by what the technician sees (assigned, rescheduled, unassigned, cancelled;
// never a suggestion), changes within 20 seconds are merged, the sender (Edge Function push-send,
// service role) claims due messages with the user's devices, records tickets and retries, and
// reads Expo's receipts later. Devices are registered by the signed-in user and removed with the
// device's secret.

let pg: PGlite;

beforeAll(async () => {
  pg = await createTestDb();
  await seed(pg);
  await seedProperties(pg);
  await seedCatalog(pg);
  await seedWorkOrders(pg);
  // The seed's own orders (wo1 scheduled for technicianA) wrote messages; the tests start empty.
  await pg.query("delete from push_message");
}, 120_000);

afterAll(async () => {
  await pg?.close();
});

const techA = people.technicianA.id;
const tech2 = technicians.technician2.id;
const wo1 = workOrders.wo1.id;
const wo2 = workOrders.wo2.id;
const tokenA = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]";
const token2 = "ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]";
const hash = "a".repeat(64);
const otherHash = "b".repeat(64);

async function attempt(tx: Transaction, sql: string, params: unknown[] = []): Promise<string> {
  await tx.exec("savepoint attempt");
  try {
    await tx.query(sql, params);
    await tx.exec("release savepoint attempt");
    return "ok";
  } catch (error) {
    await tx.exec("rollback to savepoint attempt");
    return (error as Error).message;
  }
}

type Message = {
  user_id: string;
  work_order_id: string;
  kind: string;
  status: string;
  window_from: string | null;
  due_in: number;
  attempts: number;
};

async function messages(tx: Transaction): Promise<Message[]> {
  await tx.exec("reset role");
  return rows<Message>(
    tx,
    `select user_id, work_order_id, kind::text, status::text, window_from::text,
            extract(epoch from due_at - now())::int as due_in, attempts
       from push_message order by created_at, status = 'pending', kind`,
  );
}

/** As the office (the trigger fires whoever changes the order). */
const office = (tx: Transaction, sql: string, params: unknown[] = []) => tx.query(sql, params);

async function addDevice(
  tx: Transaction,
  user: string,
  installation: string,
  token: string,
  secretHash = hash,
) {
  await tx.exec("reset role");
  await tx.query(
    "insert into push_device (tenant_id, user_id, installation_id, token, platform, secret_hash) select tenant_id, id, $2, $3, 'android', $4 from profiles where id = $1",
    [user, installation, token, secretHash],
  );
}

const later = "now() + interval '21 seconds'";

describe("the outbox: what the technician sees of an order", () => {
  it("an order scheduled for a technician is 'assigned', due in 20 seconds", async () => {
    const result = await asOwner(pg, async (tx) => {
      await office(
        tx,
        "update work_order set technician_id = $1, status = 'scheduled', window_from = '2030-01-09T07:00:00Z', window_to = '2030-01-09T09:00:00Z' where id = $2",
        [techA, wo2],
      );
      return messages(tx);
    });
    expect(result).toEqual([
      expect.objectContaining({
        user_id: techA,
        work_order_id: wo2,
        kind: "assigned",
        status: "pending",
        due_in: 20,
        attempts: 0,
      }),
    ]);
  });

  it("a draft with a technician, a suggestion, description and priority send nothing", async () => {
    const result = await asOwner(pg, async (tx) => {
      await office(tx, "update work_order set technician_id = $1 where id = $2", [techA, wo2]);
      await office(tx, "update work_order set suggested_technician_id = $1 where id = $2", [
        tech2,
        wo2,
      ]);
      await office(
        tx,
        "update work_order set description = 'Nova napomena', priority = 'urgent' where id = $1",
        [wo1],
      );
      return messages(tx);
    });
    expect(result).toEqual([]);
  });

  it("a new time window is 'rescheduled'", async () => {
    const result = await asOwner(pg, async (tx) => {
      await office(
        tx,
        "update work_order set window_from = '2030-01-10T07:00:00Z', window_to = '2030-01-10T09:00:00Z' where id = $1",
        [wo1],
      );
      return messages(tx);
    });
    expect(result).toEqual([
      expect.objectContaining({ user_id: techA, work_order_id: wo1, kind: "rescheduled" }),
    ]);
    expect(result[0]!.window_from).toMatch(/^2030-01-10 07:00:00/);
  });

  it("another technician: 'unassigned' for the first, 'assigned' for the second", async () => {
    const result = await asOwner(pg, async (tx) => {
      await office(tx, "update work_order set technician_id = $1 where id = $2", [tech2, wo1]);
      return messages(tx);
    });
    expect(result.map((m) => [m.user_id, m.kind])).toEqual(
      expect.arrayContaining([
        [techA, "unassigned"],
        [tech2, "assigned"],
      ]),
    );
    expect(result).toHaveLength(2);
  });

  it("back to draft or removed is 'unassigned'; cancelled is 'cancelled'", async () => {
    const kindAfter = (sql: string) =>
      asOwner(pg, async (tx) => {
        await office(tx, sql, [wo1]);
        return (await messages(tx)).map((m) => [m.user_id, m.kind]);
      });
    // The status follows the data (0016): without a window the order is a draft again.
    expect(
      await kindAfter("update work_order set window_from = null, window_to = null where id = $1"),
    ).toEqual([[techA, "unassigned"]]);
    expect(await kindAfter("update work_order set deleted_at = now() where id = $1")).toEqual([
      [techA, "unassigned"],
    ]);
    expect(
      await kindAfter(
        "update work_order set status = 'cancelled', cancel_reason = 'x' where id = $1",
      ),
    ).toEqual([[techA, "cancelled"]]);
  });

  it("the technician's own start and finish send nothing", async () => {
    const result = await asOwner(pg, async (tx) => {
      await office(tx, "update work_order set status = 'in_progress' where id = $1", [wo1]);
      await office(tx, "update work_order set status = 'completed' where id = $1", [wo1]);
      return messages(tx);
    });
    expect(result).toEqual([]);
  });

  it("an order in progress: a new window is 'rescheduled'", async () => {
    const result = await asOwner(pg, async (tx) => {
      await office(tx, "update work_order set status = 'in_progress' where id = $1", [wo1]);
      await office(
        tx,
        "update work_order set window_from = '2030-01-10T07:00:00Z', window_to = '2030-01-10T09:00:00Z' where id = $1",
        [wo1],
      );
      return (await messages(tx)).map((m) => [m.user_id, m.kind]);
    });
    expect(result).toEqual([[techA, "rescheduled"]]);
  });

  it("a new order already scheduled for a technician is 'assigned'", async () => {
    const result = await asOwner(pg, async (tx) => {
      await office(
        tx,
        "insert into work_order (tenant_id, property_id, type, status, technician_id, window_from, window_to) values ($1, $2, 'intervention', 'scheduled', $3, '2030-02-01T07:00:00Z', '2030-02-01T08:00:00Z')",
        [people.technicianA.tenant, workOrders.wo1.property, techA],
      );
      return messages(tx);
    });
    expect(result.map((m) => m.kind)).toEqual(["assigned"]);
  });
});

describe("changes within 20 seconds are merged", () => {
  it("assigned then moved: one 'assigned' with the new window, due 20 s after the last change", async () => {
    const result = await asOwner(pg, async (tx) => {
      await office(
        tx,
        "update work_order set technician_id = $1, status = 'scheduled', window_from = '2030-01-09T07:00:00Z', window_to = '2030-01-09T09:00:00Z' where id = $2",
        [techA, wo2],
      );
      await tx.query("update push_message set due_at = now() + interval '5 seconds'");
      await office(
        tx,
        "update work_order set window_from = '2030-01-11T07:00:00Z', window_to = '2030-01-11T09:00:00Z' where id = $1",
        [wo2],
      );
      return messages(tx);
    });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ kind: "assigned", due_in: 20 });
    expect(result[0]!.window_from).toMatch(/^2030-01-11/);
  });

  it("assigned then taken away before it went: nothing", async () => {
    const result = await asOwner(pg, async (tx) => {
      await office(
        tx,
        "update work_order set technician_id = $1, status = 'scheduled', window_from = '2030-01-09T07:00:00Z', window_to = '2030-01-09T09:00:00Z' where id = $2",
        [techA, wo2],
      );
      await office(tx, "update work_order set window_from = null, window_to = null where id = $1", [
        wo2,
      ]);
      return messages(tx);
    });
    expect(result).toEqual([]);
  });

  it("rescheduled then cancelled: one 'cancelled'", async () => {
    const result = await asOwner(pg, async (tx) => {
      await office(
        tx,
        "update work_order set window_from = '2030-01-10T07:00:00Z', window_to = '2030-01-10T09:00:00Z' where id = $1",
        [wo1],
      );
      await office(
        tx,
        "update work_order set status = 'cancelled', cancel_reason = 'x' where id = $1",
        [wo1],
      );
      return (await messages(tx)).map((m) => m.kind);
    });
    expect(result).toEqual(["cancelled"]);
  });

  it("a message already sent is not changed; a new one is written", async () => {
    const result = await asOwner(pg, async (tx) => {
      await office(
        tx,
        "update work_order set window_from = '2030-01-10T07:00:00Z', window_to = '2030-01-10T09:00:00Z' where id = $1",
        [wo1],
      );
      await tx.query("update push_message set status = 'sent', sent_at = now()");
      await office(
        tx,
        "update work_order set status = 'cancelled', cancel_reason = 'x' where id = $1",
        [wo1],
      );
      return (await messages(tx)).map((m) => [m.kind, m.status]);
    });
    expect(result).toEqual([
      ["rescheduled", "sent"],
      ["cancelled", "pending"],
    ]);
  });
});

type Claimed = {
  message_id: string;
  kind: string;
  work_order_id: string;
  language: string;
  devices: { device_id: string; token: string }[];
};

const claim = async (tx: Transaction, at = later) => {
  await becomeService(tx);
  return rows<Claimed>(
    tx,
    `select message_id, kind::text, work_order_id, language::text, devices from public.push_claim(50, ${at})`,
  );
};

async function rescheduleWo1(tx: Transaction) {
  await tx.exec("reset role");
  await office(
    tx,
    "update work_order set window_from = '2030-01-10T07:00:00Z', window_to = '2030-01-10T09:00:00Z' where id = $1",
    [wo1],
  );
}

describe("the sender claims due messages with the user's devices", () => {
  it("nothing before the 20 seconds; then the message, the devices and the language", async () => {
    const result = await asOwner(pg, async (tx) => {
      await addDevice(tx, techA, "install-a", tokenA);
      await addDevice(tx, tech2, "install-2", token2);
      await rescheduleWo1(tx);
      const early = await claim(tx, "now()");
      const due = await claim(tx);
      const again = await claim(tx);
      const state = await messages(tx);
      return { early, due, again, state };
    });
    expect(result.early).toEqual([]);
    expect(result.due).toEqual([
      expect.objectContaining({ kind: "rescheduled", work_order_id: wo1, language: "bs" }),
    ]);
    expect(result.due[0]!.devices.map((d) => d.token)).toEqual([tokenA]);
    expect(result.again).toEqual([]);
    expect(result.state[0]).toMatchObject({ status: "sending", attempts: 1 });
  });

  it("the app language wins over the profile language", async () => {
    const result = await asOwner(pg, async (tx) => {
      await tx.query("update profiles set app_language = 'de' where id = $1", [techA]);
      await addDevice(tx, techA, "install-a", tokenA);
      await rescheduleWo1(tx);
      return (await claim(tx))[0]?.language;
    });
    expect(result).toBe("de");
  });

  it("notifications off, no device or a removed user: skipped, never sent", async () => {
    const statusWith = (prepare: (tx: Transaction) => Promise<void>) =>
      asOwner(pg, async (tx) => {
        await addDevice(tx, techA, "install-a", tokenA);
        await prepare(tx);
        await rescheduleWo1(tx);
        const claimed = await claim(tx);
        return { claimed: claimed.length, status: (await messages(tx))[0]?.status };
      });
    expect(
      await statusWith((tx) =>
        tx.query("update profiles set push_enabled = false where id = $1", [techA]).then(() => {}),
      ),
    ).toEqual({ claimed: 0, status: "skipped" });
    expect(
      await statusWith((tx) =>
        tx.query("delete from push_device where user_id = $1", [techA]).then(() => {}),
      ),
    ).toEqual({ claimed: 0, status: "skipped" });
    expect(
      await statusWith((tx) =>
        tx.query("update profiles set deleted_at = now() where id = $1", [techA]).then(() => {}),
      ),
    ).toEqual({ claimed: 0, status: "skipped" });
  });

  it("a claim left 'sending' for 5 minutes is claimed again", async () => {
    const result = await asOwner(pg, async (tx) => {
      await addDevice(tx, techA, "install-a", tokenA);
      await rescheduleWo1(tx);
      await claim(tx);
      const soon = await claim(tx, "now() + interval '2 minutes'");
      const stuck = await claim(tx, "now() + interval '6 minutes'");
      return { soon: soon.length, stuck: stuck.length, state: await messages(tx) };
    });
    expect(result).toMatchObject({ soon: 0, stuck: 1 });
    expect(result.state[0]).toMatchObject({ status: "sending", attempts: 2 });
  });
});

async function recordResult(tx: Transaction, results: unknown, at = "now()") {
  await becomeService(tx);
  await tx.query(`select public.push_record($1::jsonb, ${at})`, [JSON.stringify(results)]);
}

describe("results: sent, retried, given up, devices gone", () => {
  it("sent: the tickets are kept for the receipts", async () => {
    const result = await asOwner(pg, async (tx) => {
      await addDevice(tx, techA, "install-a", tokenA);
      await rescheduleWo1(tx);
      const [message] = await claim(tx);
      const device = message!.devices[0]!.device_id;
      await recordResult(tx, [
        {
          message_id: message!.message_id,
          ok: true,
          tickets: [{ device_id: device, ticket_id: "t-1" }],
        },
      ]);
      await tx.exec("reset role");
      return {
        state: await messages(tx),
        tickets: await rows(tx, "select ticket_id, device_id from push_ticket"),
        device,
      };
    });
    expect(result.state[0]).toMatchObject({ status: "sent" });
    expect(result.tickets).toEqual([{ ticket_id: "t-1", device_id: result.device }]);
  });

  it("failed: retried after 1, 2, 5, 15 and 60 minutes, given up after 24 hours", async () => {
    const result = await asOwner(pg, async (tx) => {
      await addDevice(tx, techA, "install-a", tokenA);
      await rescheduleWo1(tx);
      const delays: number[] = [];
      let at = 21;
      for (let i = 0; i < 6; i++) {
        const [message] = await claim(tx, `now() + interval '${at} seconds'`);
        await recordResult(
          tx,
          [{ message_id: message!.message_id, ok: false, error: "Expo unavailable" }],
          `now() + interval '${at} seconds'`,
        );
        await tx.exec("reset role");
        const [row] = await rows<{ wait: number; status: string }>(
          tx,
          `select extract(epoch from due_at - (now() + interval '${at} seconds'))::int as wait, status::text from push_message`,
        );
        delays.push(row!.wait);
        at += row!.wait;
      }
      const [message] = await claim(tx, "now() + interval '25 hours'");
      await recordResult(
        tx,
        [{ message_id: message!.message_id, ok: false, error: "Expo unavailable" }],
        "now() + interval '25 hours'",
      );
      const [final] = await rows<{ status: string; last_error: string }>(
        tx,
        "select status::text, last_error from push_message",
      );
      return { delays, final };
    });
    expect(result.delays).toEqual([60, 120, 300, 900, 3600, 3600]);
    expect(result.final).toEqual({ status: "failed", last_error: "Expo unavailable" });
  });

  it("a device Expo no longer knows is removed at once", async () => {
    const result = await asOwner(pg, async (tx) => {
      await addDevice(tx, techA, "install-a", tokenA);
      await rescheduleWo1(tx);
      const [message] = await claim(tx);
      await recordResult(tx, [
        {
          message_id: message!.message_id,
          ok: true,
          tickets: [],
          unregistered: [message!.devices[0]!.device_id],
        },
      ]);
      await tx.exec("reset role");
      return rows(tx, "select id from push_device");
    });
    expect(result).toEqual([]);
  });

  it("receipts: due after 15 minutes; DeviceNotRegistered removes the device", async () => {
    const result = await asOwner(pg, async (tx) => {
      await addDevice(tx, techA, "install-a", tokenA);
      await addDevice(tx, tech2, "install-2", token2);
      await tx.query(
        "insert into push_message (tenant_id, user_id, work_order_id, kind, status) values ($1, $2, $3, 'assigned', 'sent')",
        [people.technicianA.tenant, techA, wo1],
      );
      await tx.query(
        "insert into push_ticket (tenant_id, message_id, device_id, ticket_id) select m.tenant_id, m.id, d.id, 'ticket-' || d.installation_id from push_message m, push_device d",
      );
      await becomeService(tx);
      const early = await rows(tx, "select * from public.push_receipts_due(100, now())");
      const due = await rows<{ ticket_id: string }>(
        tx,
        "select ticket_id from public.push_receipts_due(100, now() + interval '16 minutes') order by ticket_id",
      );
      await tx.query("select public.push_receipts_record($1::jsonb)", [
        JSON.stringify([
          { ticket_id: "ticket-install-a", unregistered: true },
          { ticket_id: "ticket-install-2", unregistered: false },
        ]),
      ]);
      const after = await rows(
        tx,
        "select ticket_id from public.push_receipts_due(100, now() + interval '16 minutes')",
      );
      await tx.exec("reset role");
      const devices = await rows<{ installation_id: string }>(
        tx,
        "select installation_id from push_device",
      );
      return { early: early.length, due: due.map((t) => t.ticket_id), after, devices };
    });
    expect(result).toEqual({
      early: 0,
      due: ["ticket-install-2", "ticket-install-a"],
      after: [],
      devices: [{ installation_id: "install-2" }],
    });
  });

  it("old messages and tickets are deleted after 7 days", async () => {
    const result = await asOwner(pg, async (tx) => {
      await tx.query(
        "insert into push_message (tenant_id, user_id, work_order_id, kind, status, created_at) values ($1, $2, $3, 'assigned', 'sent', now() - interval '8 days'), ($1, $2, $3, 'assigned', 'sent', now() - interval '2 days')",
        [people.technicianA.tenant, techA, wo1],
      );
      await becomeService(tx);
      await rows(tx, "select * from public.push_receipts_due(100, now())");
      await tx.exec("reset role");
      return (await rows(tx, "select id from push_message")).length;
    });
    expect(result).toBe(1);
  });
});

describe("devices: registered by the user, removed with the device secret", () => {
  const register = (tx: Transaction, installation: string, token: string, secretHash = hash) =>
    tx.query("select public.register_push_device($1, $2, 'android', $3)", [
      installation,
      token,
      secretHash,
    ]);

  async function devices(tx: Transaction) {
    await tx.exec("reset role");
    return rows<{ user_id: string; installation_id: string; token: string }>(
      tx,
      "select user_id, installation_id, token from push_device order by installation_id",
    );
  }

  it("registers, and updates the token of the same installation", async () => {
    const result = await asUser(pg, claimsFor("technicianA"), async (tx) => {
      await register(tx, "install-a", tokenA);
      await register(tx, "install-a", token2);
      return devices(tx);
    });
    expect(result).toEqual([{ user_id: techA, installation_id: "install-a", token: token2 }]);
  });

  it("a phone that changes hands moves to the new user; a token is never kept twice", async () => {
    const result = await asOwner(pg, async (tx) => {
      await addDevice(tx, techA, "install-a", tokenA);
      await addDevice(tx, techA, "install-old", token2);
      await become(tx, claimsFor("dispatcherA"));
      await register(tx, "install-a", "ExponentPushToken[cccccccccccccccccccccc]");
      await register(tx, "install-new", token2);
      return devices(tx);
    });
    expect(result).toEqual([
      {
        user_id: people.dispatcherA.id,
        installation_id: "install-a",
        token: "ExponentPushToken[cccccccccccccccccccccc]",
      },
      { user_id: people.dispatcherA.id, installation_id: "install-new", token: token2 },
    ]);
  });

  it("refuses staff without two-factor login, owners, bad tokens and the service role", async () => {
    const results = await asOwner(pg, async (tx) => {
      await become(tx, claimsFor("technicianA", "aal1"));
      const aal1 = await attempt(tx, "select public.register_push_device('i', $1, 'android', $2)", [
        tokenA,
        hash,
      ]);
      await become(tx, claimsFor("owner1"));
      const owner = await attempt(
        tx,
        "select public.register_push_device('i', $1, 'android', $2)",
        [tokenA, hash],
      );
      await become(tx, claimsFor("technicianA"));
      const badToken = await attempt(
        tx,
        "select public.register_push_device('i', 'not-a-token', 'android', $1)",
        [hash],
      );
      const badPlatform = await attempt(
        tx,
        "select public.register_push_device('i', $1, 'windows', $2)",
        [tokenA, hash],
      );
      const badHash = await attempt(
        tx,
        "select public.register_push_device('i', $1, 'android', 'short')",
        [tokenA],
      );
      await becomeService(tx);
      const service = await attempt(
        tx,
        "select public.register_push_device('i', $1, 'android', $2)",
        [tokenA, hash],
      );
      return { aal1, owner, badToken, badPlatform, badHash, service };
    });
    expect(results).toEqual({
      aal1: "Not allowed",
      owner: "Not allowed",
      badToken: "The push token is not valid",
      badPlatform: "The push token is not valid",
      badHash: "The push token is not valid",
      service: "permission denied for function register_push_device",
    });
  });

  it("unregister needs the device's secret and the service role", async () => {
    const result = await asOwner(pg, async (tx) => {
      await addDevice(tx, techA, "install-a", tokenA, hash);
      await become(tx, claimsFor("technicianA"));
      const asUserResult = await attempt(
        tx,
        "select public.unregister_push_device('install-a', $1)",
        [hash],
      );
      await becomeService(tx);
      const [wrong] = await rows<{ ok: boolean }>(
        tx,
        "select public.unregister_push_device('install-a', $1) as ok",
        [otherHash],
      );
      const kept = (await devices(tx)).length;
      await becomeService(tx);
      const [right] = await rows<{ ok: boolean }>(
        tx,
        "select public.unregister_push_device('install-a', $1) as ok",
        [hash],
      );
      return {
        asUserResult,
        wrong: wrong!.ok,
        kept,
        right: right!.ok,
        left: (await devices(tx)).length,
      };
    });
    expect(result).toEqual({
      asUserResult: "permission denied for function unregister_push_device",
      wrong: false,
      kept: 1,
      right: true,
      left: 0,
    });
  });

  it("users read and write none of the push tables directly", async () => {
    const results = await asOwner(pg, async (tx) => {
      await addDevice(tx, techA, "install-a", tokenA);
      await become(tx, claimsFor("technicianA"));
      const out: Record<string, string> = {};
      for (const table of ["push_device", "push_message", "push_ticket"]) {
        out[table] = await attempt(tx, `select * from ${table}`);
      }
      out.claim = await attempt(tx, "select * from public.push_claim(10, now())");
      return out;
    });
    expect(results).toEqual({
      push_device: "permission denied for table push_device",
      push_message: "permission denied for table push_message",
      push_ticket: "permission denied for table push_ticket",
      claim: "permission denied for function push_claim",
    });
  });

  it("without pg_net or Vault the request to the sender does nothing", async () => {
    const result = await asOwner(pg, (tx) =>
      rows<{ r: string | null }>(tx, "select app.request_push_send('send') as r"),
    );
    expect(result).toEqual([{ r: null }]);
  });
});

void asService;

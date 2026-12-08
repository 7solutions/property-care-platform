import type { PGlite } from "@electric-sql/pglite";
import type { Aal, Claims } from "./harness";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const tenantA = id(1);
export const tenantB = id(2);

export const people = {
  adminA: { id: id(11), tenant: tenantA, role: "admin" },
  dispatcherA: { id: id(12), tenant: tenantA, role: "dispatcher" },
  technicianA: { id: id(13), tenant: tenantA, role: "technician" },
  owner1: { id: id(14), tenant: tenantA, role: null },
  member1: { id: id(15), tenant: tenantA, role: null },
  owner2: { id: id(16), tenant: tenantA, role: null },
  adminB: { id: id(21), tenant: tenantB, role: "admin" },
  ownerB: { id: id(22), tenant: tenantB, role: null },
} as const;

export type Person = keyof typeof people;

export const customers = {
  c1: { id: id(31), tenant: tenantA, name: "Customer One" },
  c2: { id: id(32), tenant: tenantA, name: "Customer Two" },
  cB: { id: id(33), tenant: tenantB, name: "Customer B" },
} as const;

export const memberships = {
  owner1OfC1: {
    id: id(41),
    tenant: tenantA,
    customer: customers.c1.id,
    profile: people.owner1.id,
    role: "owner",
    canApprove: true,
  },
  member1OfC1: {
    id: id(42),
    tenant: tenantA,
    customer: customers.c1.id,
    profile: people.member1.id,
    role: "member",
    canApprove: false,
  },
  owner2OfC2: {
    id: id(43),
    tenant: tenantA,
    customer: customers.c2.id,
    profile: people.owner2.id,
    role: "owner",
    canApprove: true,
  },
  ownerBOfCB: {
    id: id(44),
    tenant: tenantB,
    customer: customers.cB.id,
    profile: people.ownerB.id,
    role: "owner",
    canApprove: true,
  },
} as const;

/**
 * Claims of this person's access token: what the token hook adds, plus the assurance level.
 * By default staff have verified their second factor (aal2) and owners and members have not
 * (the mobile app has no two-factor login yet).
 */
export function claimsFor(person: Person, aal?: Aal): Claims {
  const p = people[person];
  return p.role
    ? { sub: p.id, tenant_id: p.tenant, staff_role: p.role, aal: aal ?? "aal2" }
    : { sub: p.id, tenant_id: p.tenant, aal: aal ?? "aal1" };
}

/** Insert two tenants with staff, customers and memberships (as the migration owner). */
export async function seed(pg: PGlite) {
  for (const [tenant, name] of [
    [tenantA, "Tenant A"],
    [tenantB, "Tenant B"],
  ]) {
    await pg.query("insert into tenant (id, tenant_id, name) values ($1, $1, $2)", [tenant, name]);
  }
  for (const [key, p] of Object.entries(people)) {
    // Everyone has signed in, set a password and a verified TOTP factor (the last-admin rule and
    // the "active" status count only such accounts).
    await pg.query(
      "insert into auth.users (id, email, email_confirmed_at, last_sign_in_at, encrypted_password) values ($1, $2, now(), now(), 'hash')",
      [p.id, `${key}@example.test`],
    );
    await pg.query(
      "insert into auth.mfa_factors (user_id, factor_type, status) values ($1, 'totp', 'verified')",
      [p.id],
    );
    await pg.query(
      "insert into profiles (id, tenant_id, full_name, email, role) values ($1, $2, $3, $4, $5)",
      [p.id, p.tenant, key, `${key}@example.test`, p.role],
    );
  }
  for (const c of Object.values(customers)) {
    await pg.query("insert into customer (id, tenant_id, name) values ($1, $2, $3)", [
      c.id,
      c.tenant,
      c.name,
    ]);
  }
  for (const m of Object.values(memberships)) {
    await pg.query(
      "insert into customer_member (id, tenant_id, customer_id, profile_id, role, can_approve) values ($1, $2, $3, $4, $5, $6)",
      [m.id, m.tenant, m.customer, m.profile, m.role, m.canApprove],
    );
  }
}

export const properties = {
  p1: { id: id(51), tenant: tenantA, customer: customers.c1.id, name: "Kuća Jovanović" },
  p2: { id: id(52), tenant: tenantA, customer: customers.c2.id, name: "Stan Babić" },
  pB: { id: id(53), tenant: tenantB, customer: customers.cB.id, name: "House B" },
} as const;

export const rooms = {
  r1Kitchen: { id: id(61), tenant: tenantA, property: properties.p1.id, name: "Kuhinja", sort: 1 },
  r1Boiler: {
    id: id(62),
    tenant: tenantA,
    property: properties.p1.id,
    name: "Kotlovnica",
    sort: 2,
  },
  r2Living: {
    id: id(63),
    tenant: tenantA,
    property: properties.p2.id,
    name: "Dnevna soba",
    sort: 1,
  },
  rBHall: { id: id(64), tenant: tenantB, property: properties.pB.id, name: "Hall", sort: 1 },
} as const;

export const assets = {
  a1Boiler: { id: id(71), tenant: tenantA, property: properties.p1.id, type: "boiler" },
  aBHeatPump: { id: id(72), tenant: tenantB, property: properties.pB.id, type: "heat_pump" },
} as const;

export const accessRows = {
  p1Access: { id: id(81), tenant: tenantA, property: properties.p1.id, doorCode: "4711" },
  pBAccess: { id: id(82), tenant: tenantB, property: properties.pB.id, doorCode: "1234" },
} as const;

/** Properties with rooms, equipment and access details (on top of seed). */
export async function seedProperties(pg: PGlite) {
  for (const p of Object.values(properties)) {
    await pg.query(
      "insert into property (id, tenant_id, customer_id, name, street, city) values ($1, $2, $3, $4, 'Street 1', 'Gradiška')",
      [p.id, p.tenant, p.customer, p.name],
    );
  }
  for (const r of Object.values(rooms)) {
    await pg.query(
      "insert into room (id, tenant_id, property_id, name, sort_order) values ($1, $2, $3, $4, $5)",
      [r.id, r.tenant, r.property, r.name, r.sort],
    );
  }
  for (const a of Object.values(assets)) {
    await pg.query("insert into asset (id, tenant_id, property_id, type) values ($1, $2, $3, $4)", [
      a.id,
      a.tenant,
      a.property,
      a.type,
    ]);
  }
  for (const a of Object.values(accessRows)) {
    await pg.query(
      "insert into property_access (id, tenant_id, property_id, door_code) values ($1, $2, $3, $4)",
      [a.id, a.tenant, a.property, a.doorCode],
    );
  }
}

export const areas = {
  gradiska: { id: id(101), tenant: tenantA, name: "Gradiška", sort: 1 },
  laktasi: { id: id(102), tenant: tenantA, name: "Laktaši", sort: 2 },
  areaB: { id: id(103), tenant: tenantB, name: "Area B", sort: 1 },
} as const;

export const packages = {
  basic: {
    id: id(111),
    tenant: tenantA,
    name: "Basic",
    visits: 1,
    services: ["Provjetravanje"],
    priceCents: 3900,
    currency: "EUR",
    active: true,
  },
  comfort: {
    id: id(112),
    tenant: tenantA,
    name: "Comfort",
    visits: 2,
    services: ["Provjetravanje", "Pregled nakon nevremena"],
    priceCents: 7900,
    currency: "EUR",
    active: true,
  },
  retired: {
    id: id(113),
    tenant: tenantA,
    name: "Retired",
    visits: 1,
    services: [],
    priceCents: 2500,
    currency: "EUR",
    active: false,
  },
  packageB: {
    id: id(114),
    tenant: tenantB,
    name: "Basic B",
    visits: 1,
    services: [],
    priceCents: 3000,
    currency: "BAM",
    active: true,
  },
} as const;

export const catalogItems = {
  mowing: { id: id(121), tenant: tenantA, name: "Košenje trave", unit: "visit" },
  itemB: { id: id(122), tenant: tenantB, name: "Service B", unit: "hour" },
} as const;

export const servicePrices = {
  mowingGradiska: {
    id: id(131),
    tenant: tenantA,
    item: catalogItems.mowing.id,
    area: areas.gradiska.id,
    priceCents: 4000,
  },
  itemBAreaB: {
    id: id(132),
    tenant: tenantB,
    item: catalogItems.itemB.id,
    area: areas.areaB.id,
    priceCents: 2000,
  },
} as const;

/** Areas, packages and the price list (on top of seed and seedProperties). p1 is in Gradiška. */
export async function seedCatalog(pg: PGlite) {
  for (const a of Object.values(areas)) {
    await pg.query("insert into area (id, tenant_id, name, sort_order) values ($1, $2, $3, $4)", [
      a.id,
      a.tenant,
      a.name,
      a.sort,
    ]);
  }
  await pg.query("update property set area_id = $1 where id = $2", [
    areas.gradiska.id,
    properties.p1.id,
  ]);
  for (const p of Object.values(packages)) {
    await pg.query(
      "insert into package (id, tenant_id, name, visits_per_month, included_services, price_cents, currency, active) values ($1, $2, $3, $4, $5, $6, $7, $8)",
      [p.id, p.tenant, p.name, p.visits, p.services, p.priceCents, p.currency, p.active],
    );
  }
  for (const i of Object.values(catalogItems)) {
    await pg.query(
      "insert into service_catalog_item (id, tenant_id, name, unit) values ($1, $2, $3, $4)",
      [i.id, i.tenant, i.name, i.unit],
    );
  }
  for (const s of Object.values(servicePrices)) {
    await pg.query(
      "insert into service_price (id, tenant_id, item_id, area_id, price_cents, currency) values ($1, $2, $3, $4, $5, 'EUR')",
      [s.id, s.tenant, s.item, s.area, s.priceCents],
    );
  }
}

/** More staff for work orders: a second technician, one in tenant B and a removed one. */
export const technicians = {
  technician2: { id: id(201), tenant: tenantA, name: "technician2" },
  technicianB: { id: id(202), tenant: tenantB, name: "technicianB" },
  retired: { id: id(203), tenant: tenantA, name: "retiredTechnician" },
} as const;

/** Item ids of the checklist templates (answers will refer to them). */
export const itemIds = { ventilate: id(224), basicCheck: id(225) } as const;

export const templates = {
  visitDefault: {
    id: id(221),
    tenant: tenantA,
    name: "Obilazak",
    type: "visit",
    packageId: null,
    items: [{ id: itemIds.ventilate, text: "Provjetriti", photoRequired: false, perRoom: true }],
  },
  visitBasic: {
    id: id(222),
    tenant: tenantA,
    name: "Obilazak Basic",
    type: "visit",
    packageId: packages.basic.id,
    items: [{ id: itemIds.basicCheck, text: "Basic pregled", photoRequired: true, perRoom: false }],
  },
  visitB: {
    id: id(223),
    tenant: tenantB,
    name: "Visit B",
    type: "visit",
    packageId: null,
    items: [],
  },
} as const;

/**
 * Contracts for visit generation (months in 2030, so "this month or later" holds for years):
 * Basic on p1 from 2026-11-01 open-ended; Comfort on p2 from mid-February to mid-March 2030;
 * a draft on p1; tenant B's contract on pB.
 */
export const contracts = {
  basicP1: {
    id: id(211),
    tenant: tenantA,
    customer: customers.c1.id,
    property: properties.p1.id,
    pkg: packages.basic.id,
    start: "2026-11-01",
    end: null,
    status: "active",
  },
  comfortP2: {
    id: id(212),
    tenant: tenantA,
    customer: customers.c2.id,
    property: properties.p2.id,
    pkg: packages.comfort.id,
    start: "2030-02-15",
    end: "2030-03-15",
    status: "active",
  },
  draftP1: {
    id: id(213),
    tenant: tenantA,
    customer: customers.c1.id,
    property: properties.p1.id,
    pkg: packages.comfort.id,
    start: "2031-01-01",
    end: null,
    status: "draft",
  },
  contractB: {
    id: id(214),
    tenant: tenantB,
    customer: customers.cB.id,
    property: properties.pB.id,
    pkg: packages.packageB.id,
    start: "2026-11-01",
    end: null,
    status: "active",
  },
} as const;

/** wo1: p1 visit scheduled for technicianA; wo2: p2 intervention, a draft without technician. */
export const workOrders = {
  wo1: {
    id: id(231),
    tenant: tenantA,
    property: properties.p1.id,
    type: "visit",
    technician: people.technicianA.id,
    from: "2030-01-08T07:00:00Z",
    to: "2030-01-08T09:00:00Z",
  },
  wo2: {
    id: id(232),
    tenant: tenantA,
    property: properties.p2.id,
    type: "intervention",
    technician: null,
    from: null,
    to: null,
  },
} as const;

/** Technicians, templates, contracts and work orders (on top of seed, seedProperties, seedCatalog). */
export async function seedWorkOrders(pg: PGlite) {
  for (const t of Object.values(technicians)) {
    await pg.query("insert into auth.users (id, email) values ($1, $2)", [
      t.id,
      `${t.name}@example.test`,
    ]);
    await pg.query(
      "insert into profiles (id, tenant_id, full_name, email, role, deleted_at) values ($1, $2, $3, $4, 'technician', $5)",
      [
        t.id,
        t.tenant,
        t.name,
        `${t.name}@example.test`,
        t === technicians.retired ? "2026-12-01T00:00:00Z" : null,
      ],
    );
  }
  for (const t of Object.values(templates)) {
    await pg.query(
      "insert into checklist_template (id, tenant_id, name, work_order_type, package_id, items) values ($1, $2, $3, $4, $5, $6)",
      [t.id, t.tenant, t.name, t.type, t.packageId, JSON.stringify(t.items)],
    );
  }
  for (const c of Object.values(contracts)) {
    await pg.query(
      "insert into contract (id, tenant_id, customer_id, property_id, package_id, start_date, end_date, status) values ($1, $2, $3, $4, $5, $6, $7, $8)",
      [c.id, c.tenant, c.customer, c.property, c.pkg, c.start, c.end, c.status],
    );
  }
  for (const w of Object.values(workOrders)) {
    await pg.query(
      "insert into work_order (id, tenant_id, property_id, type, technician_id, window_from, window_to) values ($1, $2, $3, $4, $5, $6, $7)",
      [w.id, w.tenant, w.property, w.type, w.technician, w.from, w.to],
    );
  }
}

// --- Visit reports ---------------------------------------------------------------------------

/** Items of the report template: one asked per room, one that needs a photo. */
export const reportItems = { perRoom: id(226), photo: id(227) } as const;

/** A Comfort visit template with both kinds of item (for wo3). */
export const reportTemplate = {
  id: id(241),
  tenant: tenantA,
  name: "Obilazak Comfort",
  items: [
    { id: reportItems.perRoom, text: "Provjeriti vlagu", photoRequired: false, perRoom: true },
    { id: reportItems.photo, text: "Fotografisati fasadu", photoRequired: true, perRoom: false },
  ],
} as const;

/** Meters: two on p1, one on tenant B's house. */
export const meters = {
  m1Power: {
    id: id(251),
    tenant: tenantA,
    property: properties.p1.id,
    type: "electricity",
    label: "Struja VT",
    unit: "kWh",
  },
  m1Water: {
    id: id(252),
    tenant: tenantA,
    property: properties.p1.id,
    type: "water",
    label: "Voda",
    unit: "m3",
  },
  mBPower: {
    id: id(253),
    tenant: tenantB,
    property: properties.pB.id,
    type: "electricity",
    label: "Power",
    unit: "kWh",
  },
} as const;

/**
 * Earlier published visits of p1 with water readings: 100 m³ on 10 Nov 2029, 110 m³ on
 * 10 Dec 2029 (10 m³ in 30 days). wo3 is the visit whose report the tests enter.
 */
export const reportOrders = {
  pastA: { id: id(261), at: "2029-11-10T08:00:00Z", water: 100 },
  pastB: { id: id(262), at: "2029-12-10T08:00:00Z", water: 110 },
  wo3: {
    id: id(233),
    from: "2030-01-10T07:00:00Z",
    to: "2030-01-10T09:00:00Z",
  },
  woB: { id: id(234) },
} as const;

/** Meters, readings, the report template, wo3 (scheduled, technicianA) and tenant B's visit. */
export async function seedReports(pg: PGlite) {
  await pg.query(
    "insert into checklist_template (id, tenant_id, name, work_order_type, package_id, items) values ($1, $2, $3, 'visit', $4, $5)",
    [
      reportTemplate.id,
      tenantA,
      reportTemplate.name,
      packages.comfort.id,
      JSON.stringify(reportTemplate.items),
    ],
  );
  for (const m of Object.values(meters)) {
    await pg.query(
      "insert into meter (id, tenant_id, property_id, meter_type, label, unit) values ($1, $2, $3, $4, $5, $6)",
      [m.id, m.tenant, m.property, m.type, m.label, m.unit],
    );
  }
  for (const past of [reportOrders.pastA, reportOrders.pastB]) {
    await pg.query(
      "insert into work_order (id, tenant_id, property_id, type, technician_id, window_from, window_to, status, started_at, finished_at, published_at) values ($1, $2, $3, 'visit', $4, $5, $5::timestamptz + interval '1 hour', 'reviewed', $5, $5, $5)",
      [past.id, tenantA, properties.p1.id, people.technicianA.id, past.at],
    );
    await pg.query(
      "insert into meter_reading (tenant_id, property_id, work_order_id, meter_id, value, read_at) values ($1, $2, $3, $4, $5, $6)",
      [tenantA, properties.p1.id, past.id, meters.m1Water.id, past.water, past.at],
    );
  }
  await pg.query(
    "insert into work_order (id, tenant_id, property_id, type, technician_id, window_from, window_to, checklist_template_id, description) values ($1, $2, $3, 'visit', $4, $5, $6, $7, 'Interna napomena: ključ kod komšije')",
    [
      reportOrders.wo3.id,
      tenantA,
      properties.p1.id,
      people.technicianA.id,
      reportOrders.wo3.from,
      reportOrders.wo3.to,
      reportTemplate.id,
    ],
  );
  await pg.query(
    "insert into work_order (id, tenant_id, property_id, type, technician_id, window_from, window_to) values ($1, $2, $3, 'visit', $4, '2030-01-10T07:00:00Z', '2030-01-10T09:00:00Z')",
    [reportOrders.woB.id, tenantB, properties.pB.id, technicians.technicianB.id],
  );
}

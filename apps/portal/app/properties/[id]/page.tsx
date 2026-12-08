import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { AppShell } from "@/components/layout/app-shell";
import { Card, Detail } from "@/components/layout/card";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { StatusPill } from "@/components/layout/status-pill";
import { buttonVariants } from "@/components/ui/button";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { listContractsOf } from "@/lib/contracts/data";
import { listOpenWorkOrdersOf } from "@/lib/work-orders/data";
import { formatDate } from "@/lib/format";
import { format, getMessages } from "@/lib/i18n";
import {
  getAccess,
  getInitialInspection,
  getProperty,
  listAssets,
  listMeters,
  listRooms,
} from "@/lib/properties/data";
import { formatNumber, propertyStatusTone } from "@/lib/properties/display";
import { mapLink } from "@/lib/properties/query";
import { PropertyContractCard } from "../../contracts/contract-card";
import { PropertyWorkOrderCard } from "../../work-orders/work-order-card";
import { AccessDetails } from "./access";
import { Assets } from "./assets";
import { Meters } from "./meters";
import { DeletePropertyControl } from "./delete-control";
import { Rooms } from "./rooms";
import { StartInspection } from "./start-inspection";

const t = getMessages();
const p = t.properties;

export const metadata: Metadata = { title: `${p.title} · ${t.app.name}` };

/** Property detail: location, building, access, rooms, equipment, initial inspection (AP-20–22). */
export default async function PropertyPage(props: PageProps<"/properties/[id]">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;

  const id = z.uuid().safeParse((await props.params).id);
  const property = id.success ? await getProperty(id.data) : null;
  if (!property) notFound();
  const deleted = property.deleted_at !== null;
  const canViewAccess = canAct(session, "property.viewAccess");
  const canViewContracts = canAct(session, "contract.view");
  const canViewWorkOrders = canAct(session, "workOrder.view");
  const [accessRow, rooms, assets, inspection, contracts, workOrders, meters] = await Promise.all([
    canViewAccess ? getAccess(property.id) : Promise.resolve(null),
    listRooms(property.id),
    listAssets(property.id),
    getInitialInspection(property.id),
    canViewContracts ? listContractsOf("property_id", property.id) : Promise.resolve([]),
    canViewWorkOrders ? listOpenWorkOrdersOf(property.id) : Promise.resolve([]),
    listMeters(property.id),
  ]);
  const canEdit = !deleted && canAct(session, "property.update");
  const map = mapLink(property.latitude, property.longitude);
  const notEntered = <span className="text-ink-muted">{t.common.notEntered}</span>;

  const detail = [
    property.customer ? property.customer.name : null,
    p.type[property.type],
    format(p.detail.since, { date: formatDate(property.created_at) }),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={property.name}
          breadcrumb={{ href: "/properties", label: p.title }}
          pill={
            deleted ? (
              <StatusPill tone="danger">{p.deletedPill}</StatusPill>
            ) : (
              <StatusPill tone={propertyStatusTone[property.status]}>
                {p.status[property.status]}
              </StatusPill>
            )
          }
          detail={detail}
          actions={
            canEdit ? (
              <Link
                href={`/properties/${property.id}/edit`}
                className={buttonVariants({ variant: "secondary" })}
              >
                {t.common.edit}
              </Link>
            ) : null
          }
        />

        {deleted ? (
          <p role="status" className="rounded-lg bg-danger-soft p-4 text-body-sm text-danger-ink">
            {format(p.detail.deleted, { date: formatDate(property.deleted_at!) })}
          </p>
        ) : null}

        <div className="grid items-start gap-5 lg:grid-cols-5">
          <div className="flex flex-col gap-5 lg:col-span-3">
            {canViewContracts ? (
              <PropertyContractCard
                propertyId={property.id}
                contracts={contracts}
                canCreate={!deleted && canAct(session, "contract.draft")}
              />
            ) : null}
            {canViewWorkOrders ? (
              <PropertyWorkOrderCard
                propertyId={property.id}
                orders={workOrders}
                canCreate={!deleted && canAct(session, "workOrder.manage")}
              />
            ) : null}
            <Card title={p.inspection.title} description={p.inspection.subtitle}>
              {inspection ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-col gap-1">
                    <span>
                      <StatusPill tone={inspection.status === "completed" ? "brand" : "warning"}>
                        {p.inspection.status[inspection.status]}
                      </StatusPill>
                    </span>
                    {inspection.status === "completed" && inspection.completed_at ? (
                      <span className="text-body-sm text-ink-muted">
                        {format(p.inspection.completed, {
                          date: formatDate(inspection.completed_at),
                          name: inspection.completed_by_profile?.full_name ?? "–",
                        })}
                      </span>
                    ) : null}
                  </div>
                  <Link
                    href={`/properties/${property.id}/inspection`}
                    className={buttonVariants({ variant: "secondary" })}
                  >
                    {inspection.status === "completed" ? p.inspection.view : p.inspection.continue}
                  </Link>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <p className="text-body text-ink-muted">{p.inspection.none}</p>
                  {!deleted && canAct(session, "inspection.edit") ? (
                    <StartInspection propertyId={property.id} />
                  ) : null}
                </div>
              )}
            </Card>

            <Card title={p.rooms.title} description={p.rooms.subtitle}>
              <Rooms propertyId={property.id} rooms={rooms} canEdit={canEdit} />
            </Card>

            <Card title={p.assets.title} description={p.assets.subtitle}>
              <Assets propertyId={property.id} assets={assets} canEdit={canEdit} />
            </Card>

            <Card title={t.meters.title} description={t.meters.subtitle}>
              <Meters
                propertyId={property.id}
                meters={meters}
                canEdit={!deleted && canAct(session, "meter.manage")}
              />
            </Card>
          </div>

          <div className="flex flex-col gap-5 lg:col-span-2">
            <Card title={p.sections.location}>
              <dl className="grid gap-4">
                <Detail label={p.columns.address}>
                  <span className="flex flex-col">
                    <span>{property.street}</span>
                    <span>{[property.postal_code, property.city].filter(Boolean).join(" ")}</span>
                  </span>
                </Detail>
                <Detail label={p.fields.area}>{property.area?.name ?? notEntered}</Detail>
                <Detail label={p.fields.gps}>
                  {map ? (
                    <span className="flex flex-col">
                      <span>
                        {property.latitude}, {property.longitude}
                      </span>
                      <a
                        href={map}
                        target="_blank"
                        rel="noreferrer"
                        className="text-brand hover:text-brand-hover"
                      >
                        {p.detail.map}
                      </a>
                    </span>
                  ) : (
                    <span className="text-ink-muted">{p.detail.noGps}</span>
                  )}
                </Detail>
                <Detail label={p.columns.customer}>
                  {property.customer ? (
                    <Link
                      href={`/customers/${property.customer.id}`}
                      className="text-brand hover:text-brand-hover"
                    >
                      {property.customer.name}
                    </Link>
                  ) : (
                    notEntered
                  )}
                </Detail>
              </dl>
            </Card>

            {canViewAccess ? (
              <Card title={p.access.title} description={p.access.subtitle}>
                <AccessDetails propertyId={property.id} access={accessRow} canEdit={canEdit} />
              </Card>
            ) : null}

            <Card title={p.sections.details}>
              <dl className="grid gap-4 sm:grid-cols-2">
                <Detail label={p.fields.type}>{p.type[property.type]}</Detail>
                <Detail label={p.fields.livingAreaM2}>
                  {property.living_area_m2 !== null
                    ? format(p.detail.area, { value: formatNumber(property.living_area_m2) })
                    : notEntered}
                </Detail>
                <Detail label={p.fields.plotAreaM2}>
                  {property.plot_area_m2 !== null
                    ? format(p.detail.area, { value: formatNumber(property.plot_area_m2) })
                    : notEntered}
                </Detail>
                <div className="sm:col-span-2">
                  <Detail label={p.fields.features}>
                    {property.features.length ? (
                      <span className="flex flex-wrap gap-2">
                        {property.features.map((feature) => (
                          <StatusPill key={feature} tone="neutral">
                            {p.feature[feature]}
                          </StatusPill>
                        ))}
                      </span>
                    ) : (
                      <span className="text-ink-muted">{p.detail.noFeatures}</span>
                    )}
                  </Detail>
                </div>
              </dl>
            </Card>

            <Card title={p.sections.notes}>
              <p className="text-body whitespace-pre-line text-ink">
                {property.notes ?? <span className="text-ink-muted">{p.detail.noNotes}</span>}
              </p>
            </Card>

            {!deleted && canAct(session, "property.delete") ? (
              <DeletePropertyControl id={property.id} name={property.name} />
            ) : null}
          </div>
        </div>
      </main>
    </AppShell>
  );
}

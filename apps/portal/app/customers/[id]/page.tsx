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
import { getCustomer, listMembers } from "@/lib/customers/data";
import { customerStatusTone } from "@/lib/customers/display";
import { countryName, formatDate, languageName } from "@/lib/format";
import { format, getMessages } from "@/lib/i18n";
import { listContractsOf } from "@/lib/contracts/data";
import { listCustomerProperties } from "@/lib/properties/data";
import { propertyStatusTone } from "@/lib/properties/display";
import { CustomerContractsCard } from "../../contracts/contract-card";
import { DeleteCustomerControl } from "./delete-control";
import { Members } from "./members";

const t = getMessages();
const c = t.customers;

export const metadata: Metadata = { title: `${c.title} · ${t.app.name}` };

/** Digits of a phone number for a wa.me link. */
const whatsappLink = (phone: string) => `https://wa.me/${phone.replace(/[^0-9]/g, "")}`;

/** Customer detail with contact data, status and family members (AP-10 to AP-12). */
export default async function CustomerPage(props: PageProps<"/customers/[id]">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;

  const id = z.uuid().safeParse((await props.params).id);
  const customer = id.success ? await getCustomer(id.data) : null;
  if (!customer) notFound();
  const canViewContracts = canAct(session, "contract.view");
  const [members, properties, contracts] = await Promise.all([
    listMembers(customer.id),
    listCustomerProperties(customer.id),
    canViewContracts ? listContractsOf("customer_id", customer.id) : Promise.resolve([]),
  ]);
  const pc = t.properties.customerCard;
  const deleted = customer.deleted_at !== null;
  const address = customer.billing_address;
  const notEntered = <span className="text-ink-muted">{t.common.notEntered}</span>;

  const detail = [
    format(c.detail.since, { date: formatDate(customer.created_at) }),
    customer.country_of_residence ? countryName(customer.country_of_residence) : null,
    languageName(customer.language),
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader
          title={customer.name}
          breadcrumb={{ href: "/customers", label: c.title }}
          pill={
            deleted ? (
              <StatusPill tone="danger">{c.deletedPill}</StatusPill>
            ) : (
              <StatusPill tone={customerStatusTone[customer.status]}>
                {c.status[customer.status]}
              </StatusPill>
            )
          }
          detail={detail}
          actions={
            !deleted && canAct(session, "customer.update") ? (
              <Link
                href={`/customers/${customer.id}/edit`}
                className={buttonVariants({ variant: "secondary" })}
              >
                {t.common.edit}
              </Link>
            ) : null
          }
        />

        {deleted ? (
          <p role="status" className="rounded-lg bg-danger-soft p-4 text-body-sm text-danger-ink">
            {format(c.detail.deleted, { date: formatDate(customer.deleted_at!) })}
          </p>
        ) : null}

        <div className="grid items-start gap-5 lg:grid-cols-5">
          <div className="flex flex-col gap-5 lg:col-span-3">
            <Card
              title={pc.title}
              action={
                !deleted && canAct(session, "property.create") ? (
                  <Link
                    href={`/properties/new?customer=${customer.id}`}
                    className={buttonVariants({ variant: "secondary" })}
                  >
                    {pc.add}
                  </Link>
                ) : null
              }
            >
              {properties.length === 0 ? (
                <p className="text-body text-ink-muted">{pc.empty}</p>
              ) : (
                <ul className="flex flex-col">
                  {properties.map((property) => (
                    <li
                      key={property.id}
                      className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-3 first:border-t-0 first:pt-0"
                    >
                      <div className="flex min-w-0 flex-col gap-1">
                        <Link
                          href={`/properties/${property.id}`}
                          className="text-label text-ink hover:text-brand"
                        >
                          {property.name}
                        </Link>
                        <span className="text-body-sm text-ink-muted">
                          {[property.street, property.city].join(", ")} ·{" "}
                          {t.properties.type[property.type]}
                        </span>
                      </div>
                      <StatusPill tone={propertyStatusTone[property.status]}>
                        {t.properties.status[property.status]}
                      </StatusPill>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            {canViewContracts ? <CustomerContractsCard contracts={contracts} /> : null}
            <Card title={c.members.title} description={c.members.subtitle}>
              <Members
                customerId={customer.id}
                members={members}
                canManage={!deleted && canAct(session, "customer.manageMembers")}
              />
            </Card>
          </div>

          <div className="flex flex-col gap-5 lg:col-span-2">
            <Card title={c.sections.contact}>
              <dl className="grid gap-4">
                <Detail label={c.fields.phone}>
                  {customer.phone ? (
                    <a href={`tel:${customer.phone}`} className="text-brand hover:text-brand-hover">
                      {customer.phone}
                    </a>
                  ) : (
                    notEntered
                  )}
                </Detail>
                <Detail label={c.fields.email}>
                  {customer.email ? (
                    <a
                      href={`mailto:${customer.email}`}
                      className="text-brand hover:text-brand-hover"
                    >
                      {customer.email}
                    </a>
                  ) : (
                    notEntered
                  )}
                </Detail>
                <Detail label={c.fields.whatsapp}>
                  {customer.whatsapp ? (
                    <a
                      href={whatsappLink(customer.whatsapp)}
                      target="_blank"
                      rel="noreferrer"
                      className="text-brand hover:text-brand-hover"
                    >
                      {customer.whatsapp}
                    </a>
                  ) : (
                    notEntered
                  )}
                </Detail>
              </dl>
            </Card>

            <Card title={c.sections.crm}>
              <dl className="grid gap-4 sm:grid-cols-2">
                <Detail label={c.fields.status}>{c.status[customer.status]}</Detail>
                <Detail label={c.fields.source}>
                  {customer.source ? c.source[customer.source] : c.unknownSource}
                </Detail>
              </dl>
            </Card>

            <Card title={c.sections.billing}>
              {address ? (
                <dl className="grid gap-4">
                  <Detail label={c.sections.billing}>
                    <span className="flex flex-col">
                      {address.street ? <span>{address.street}</span> : null}
                      {address.postalCode || address.city ? (
                        <span>{[address.postalCode, address.city].filter(Boolean).join(" ")}</span>
                      ) : null}
                      {address.country ? <span>{countryName(address.country)}</span> : null}
                    </span>
                  </Detail>
                  <Detail label={c.fields.taxNumber}>{customer.tax_number ?? notEntered}</Detail>
                </dl>
              ) : (
                <dl className="grid gap-4">
                  <p className="text-body text-ink-muted">{c.detail.noBilling}</p>
                  {customer.tax_number ? (
                    <Detail label={c.fields.taxNumber}>{customer.tax_number}</Detail>
                  ) : null}
                </dl>
              )}
            </Card>

            <Card title={c.sections.notes}>
              <p className="text-body whitespace-pre-line text-ink">
                {customer.notes ?? <span className="text-ink-muted">{c.detail.noNotes}</span>}
              </p>
            </Card>

            {!deleted && canAct(session, "customer.delete") ? (
              <DeleteCustomerControl id={customer.id} name={customer.name} />
            ) : null}
          </div>
        </div>
      </main>
    </AppShell>
  );
}

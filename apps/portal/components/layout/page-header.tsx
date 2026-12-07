import Link from "next/link";
import type { ReactNode } from "react";
import { getMessages } from "@/lib/i18n";

const t = getMessages();

/**
 * Page header from the mockup: optional breadcrumb, title with a status pill, a line of
 * detail, and the page's actions on the right (at most one primary button per screen).
 */
export function PageHeader({
  title,
  breadcrumb,
  pill,
  detail,
  actions,
}: {
  title: string;
  breadcrumb?: { href: string; label: string };
  pill?: ReactNode;
  detail?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        {breadcrumb ? (
          <nav aria-label={t.common.breadcrumb} className="text-label text-ink-muted">
            <Link href={breadcrumb.href} className="text-brand hover:text-brand-hover">
              {breadcrumb.label}
            </Link>
            <span aria-hidden="true"> / </span>
            <span aria-current="page">{title}</span>
          </nav>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-heading-lg text-ink">{title}</h1>
          {pill}
        </div>
        {detail ? <p className="text-body-sm text-ink-muted">{detail}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-3">{actions}</div> : null}
    </header>
  );
}

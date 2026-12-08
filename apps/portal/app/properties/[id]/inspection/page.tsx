import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { installationKinds, meterTypes } from "@pcp/shared";
import { AppShell } from "@/components/layout/app-shell";
import { Card, Detail } from "@/components/layout/card";
import { NoAccess } from "@/components/layout/no-access";
import { PageHeader } from "@/components/layout/page-header";
import { StatusPill } from "@/components/layout/status-pill";
import { canAct } from "@/lib/auth/access";
import { requirePortalPage } from "@/lib/auth/session";
import { formatDate, formatDateTime } from "@/lib/format";
import { format, getMessages } from "@/lib/i18n";
import {
  getInitialInspection,
  getProperty,
  inspectionFormValues,
  listAddenda,
  listInspectionRooms,
  listPhotos,
  listRooms,
  type InspectionRoomRow,
  type PhotoRow,
} from "@/lib/properties/data";
import { formatNumber, installationStateTone, roomConditionTone } from "@/lib/properties/display";
import { StartInspection } from "../start-inspection";
import {
  AddendumForm,
  CompleteControl,
  DeletePhotoButton,
  GeneralForm,
  RoomEntryForm,
} from "./draft-forms";
import { PhotoUploader } from "./photo-uploader";

const t = getMessages();
const p = t.properties;
const i = p.inspection;

export const metadata: Metadata = { title: `${i.title} · ${t.app.name}` };

type Ids = { propertyId: string; inspectionId: string };

function Photos({ photos, place, ids }: { photos: PhotoRow[]; place: string; ids: Ids | null }) {
  if (photos.length === 0) return <p className="text-body-sm text-ink-muted">{i.photos.none}</p>;
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {photos.map((photo) => (
        <li key={photo.id} className="flex flex-col gap-1">
          {photo.url ? (
            <a href={photo.url} target="_blank" rel="noreferrer">
              {/* Signed links expire after ten minutes, so they bypass image optimisation. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photo.url}
                alt={format(i.photos.alt, { place })}
                loading="lazy"
                className="aspect-square w-full rounded-md bg-surface-sunken object-cover"
              />
            </a>
          ) : (
            <p className="flex aspect-square w-full items-center rounded-md bg-surface-sunken p-2 text-caption text-ink-muted">
              {t.common.photoUnavailable}
            </p>
          )}
          <span className="text-caption text-ink-muted">
            {format(i.photos.taken, { date: formatDateTime(photo.taken_at ?? photo.created_at) })}
          </span>
          {ids ? <DeletePhotoButton ids={ids} photoId={photo.id} /> : null}
        </li>
      ))}
    </ul>
  );
}

const byRoom = (photos: PhotoRow[], roomId: string | null) =>
  photos.filter((photo) => photo.room_id === roomId);

/** The initial inspection (AP-21): a draft to fill in, or the locked record with addenda. */
export default async function InspectionPage(props: PageProps<"/properties/[id]/inspection">) {
  const { access, session } = await requirePortalPage();
  if (access === "denied") return <NoAccess session={session} />;

  const id = z.uuid().safeParse((await props.params).id);
  const property = id.success ? await getProperty(id.data) : null;
  if (!property) notFound();
  const inspection = await getInitialInspection(property.id);
  const breadcrumb = { href: `/properties/${property.id}`, label: property.name };

  if (!inspection) {
    return (
      <AppShell session={session} showNav>
        <main className="flex flex-col gap-6 p-8">
          <PageHeader title={i.title} breadcrumb={breadcrumb} detail={i.subtitle} />
          <Card>
            <p className="text-body text-ink-muted">{i.none}</p>
            {!property.deleted_at && canAct(session, "inspection.edit") ? (
              <StartInspection propertyId={property.id} />
            ) : null}
          </Card>
        </main>
      </AppShell>
    );
  }

  const ids = { propertyId: property.id, inspectionId: inspection.id };
  const [rooms, entries, photos, addenda] = await Promise.all([
    listRooms(property.id),
    listInspectionRooms(inspection.id),
    listPhotos(inspection.id),
    listAddenda(inspection.id),
  ]);
  const completed = inspection.status === "completed";
  const editable = !completed && !property.deleted_at && canAct(session, "inspection.edit");
  const entryFor = new Map(entries.map((entry) => [entry.room_id, entry]));
  const pill = (
    <StatusPill tone={completed ? "brand" : "warning"}>{i.status[inspection.status]}</StatusPill>
  );
  const detail =
    completed && inspection.completed_at
      ? format(i.completed, {
          date: formatDateTime(inspection.completed_at),
          name: inspection.completed_by_profile?.full_name ?? "–",
        })
      : i.subtitle;

  if (!completed) {
    return (
      <AppShell session={session} showNav>
        <main className="flex flex-col gap-6 p-8">
          <PageHeader title={i.title} breadcrumb={breadcrumb} pill={pill} detail={detail} />
          {editable ? (
            <>
              <GeneralForm ids={ids} initial={inspectionFormValues(inspection)} />

              <Card title={i.sections.rooms}>
                {rooms.length === 0 ? (
                  <p className="text-body text-ink-muted">{i.noRooms}</p>
                ) : (
                  <ol className="flex flex-col">
                    {rooms.map((room) => {
                      const entry = entryFor.get(room.id);
                      return (
                        <li
                          key={room.id}
                          className="flex flex-col gap-4 border-t border-line py-5 first:border-t-0 first:pt-0"
                        >
                          <h3 className="text-heading-sm text-ink">{room.name}</h3>
                          <RoomEntryForm
                            ids={ids}
                            roomId={room.id}
                            condition={entry?.condition ?? ""}
                            note={entry?.note ?? ""}
                          />
                          <Photos photos={byRoom(photos, room.id)} place={room.name} ids={ids} />
                          <PhotoUploader {...ids} roomId={room.id} />
                        </li>
                      );
                    })}
                  </ol>
                )}
              </Card>

              <Card title={i.sections.photos} description={i.photos.hint}>
                <Photos photos={byRoom(photos, null)} place={property.name} ids={ids} />
                <PhotoUploader {...ids} roomId={null} />
              </Card>

              {canAct(session, "inspection.complete") ? <CompleteControl ids={ids} /> : null}
            </>
          ) : (
            <Card>
              <p className="text-body text-ink-muted">{p.errors.notAllowed}</p>
            </Card>
          )}
        </main>
      </AppShell>
    );
  }

  // Completed: the rooms as they were copied in at completion, in today's room order.
  const order = new Map(rooms.map((room, index) => [room.id, index]));
  const snapshot = [...entries].sort(
    (a, b) =>
      (order.get(a.room_id) ?? Number.MAX_SAFE_INTEGER) -
        (order.get(b.room_id) ?? Number.MAX_SAFE_INTEGER) ||
      (a.room_name ?? "").localeCompare(b.room_name ?? "", "bs"),
  );
  const roomLabel = (entry: InspectionRoomRow) => {
    const name = entry.room_name ?? "–";
    return order.has(entry.room_id) ? name : format(i.removedRoom, { name });
  };
  const notEntered = <span className="text-ink-muted">{i.notEntered}</span>;

  return (
    <AppShell session={session} showNav>
      <main className="flex flex-col gap-6 p-8">
        <PageHeader title={i.title} breadcrumb={breadcrumb} pill={pill} detail={detail} />
        <p role="status" className="rounded-lg bg-info-soft p-4 text-body-sm text-ink">
          {i.locked}
        </p>

        <div className="grid items-start gap-5 lg:grid-cols-2">
          <Card title={i.sections.installations}>
            <dl className="grid gap-4 sm:grid-cols-2">
              {installationKinds.map((kind) => {
                const value = inspection.installations[kind];
                return (
                  <Detail key={kind} label={i.installation[kind]}>
                    {value?.state ? (
                      <span className="flex flex-col gap-1">
                        <span>
                          <StatusPill tone={installationStateTone[value.state]}>
                            {i.state[value.state]}
                          </StatusPill>
                        </span>
                        {value.note ? <span className="text-body-sm">{value.note}</span> : null}
                      </span>
                    ) : (
                      <span className="text-ink-muted">{i.notRated}</span>
                    )}
                  </Detail>
                );
              })}
            </dl>
          </Card>

          <Card title={i.sections.meters}>
            <dl className="grid gap-4 sm:grid-cols-3">
              {meterTypes.map((type) => {
                const value = inspection.meters[type];
                return (
                  <Detail key={type} label={i.meter[type]}>
                    {value?.reading !== null && value?.reading !== undefined ? (
                      <span className="flex flex-col">
                        <span>{formatNumber(value.reading)}</span>
                        {value.meterNumber ? (
                          <span className="text-body-sm text-ink-muted">{value.meterNumber}</span>
                        ) : null}
                      </span>
                    ) : (
                      notEntered
                    )}
                  </Detail>
                );
              })}
            </dl>
          </Card>
        </div>

        <Card title={i.sections.general}>
          <dl className="grid gap-4 sm:grid-cols-3">
            <Detail label={i.fields.inspectedOn}>
              {inspection.inspected_on ? formatDate(inspection.inspected_on) : notEntered}
            </Detail>
            <Detail label={i.fields.risks}>
              <span className="whitespace-pre-line">{inspection.risks ?? "–"}</span>
            </Detail>
            <Detail label={i.fields.notes}>
              <span className="whitespace-pre-line">{inspection.notes ?? "–"}</span>
            </Detail>
          </dl>
        </Card>

        <Card title={i.sections.rooms}>
          {snapshot.length === 0 ? (
            <p className="text-body text-ink-muted">{i.noRooms}</p>
          ) : (
            <ol className="flex flex-col">
              {snapshot.map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-col gap-3 border-t border-line py-5 first:border-t-0 first:pt-0"
                >
                  <div className="flex flex-wrap items-center gap-3">
                    <h3 className="text-heading-sm text-ink">{roomLabel(entry)}</h3>
                    {entry.condition ? (
                      <StatusPill tone={roomConditionTone[entry.condition]}>
                        {i.condition[entry.condition]}
                      </StatusPill>
                    ) : (
                      <StatusPill tone="neutral">{i.notRated}</StatusPill>
                    )}
                  </div>
                  {entry.note ? <p className="text-body text-ink">{entry.note}</p> : null}
                  <Photos
                    photos={byRoom(photos, entry.room_id)}
                    place={entry.room_name ?? property.name}
                    ids={null}
                  />
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card title={i.sections.photos}>
          <Photos photos={byRoom(photos, null)} place={property.name} ids={null} />
        </Card>

        <Card title={i.addenda.title} description={i.addenda.subtitle}>
          {addenda.length === 0 ? (
            <p className="text-body text-ink-muted">{i.addenda.empty}</p>
          ) : (
            <ol className="flex flex-col">
              {addenda.map((addendum) => (
                <li
                  key={addendum.id}
                  className="flex flex-col gap-1 border-t border-line py-3 first:border-t-0 first:pt-0"
                >
                  <p className="text-body whitespace-pre-line text-ink">{addendum.text}</p>
                  <span className="text-caption text-ink-muted">
                    {format(i.addenda.by, {
                      name: addendum.author?.full_name ?? "–",
                      date: formatDateTime(addendum.created_at),
                    })}
                  </span>
                </li>
              ))}
            </ol>
          )}
          {canAct(session, "inspection.addendum") ? <AddendumForm ids={ids} /> : null}
        </Card>
      </main>
    </AppShell>
  );
}

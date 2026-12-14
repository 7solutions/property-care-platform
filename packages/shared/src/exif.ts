import { PROPERTY_TIME_ZONE } from "./time";

/**
 * Capture time of a JPEG photo from its EXIF data, as an ISO 8601 UTC string, or null.
 * Read in the browser before the photo is resized (the resized copy has no EXIF; FA-22).
 *
 * Cameras store local wall-clock time. When the photo records its UTC offset
 * (OffsetTimeOriginal) that is used; otherwise the time is read in the properties' zone,
 * Europe/Sarajevo (rule 6), where the photos are taken.
 */
export function readExifCaptureTime(
  buffer: ArrayBuffer,
  timeZone: string = PROPERTY_TIME_ZONE,
): string | null {
  try {
    const tags = readExifTags(new DataView(buffer));
    if (!tags) return null;
    const candidates: [string | undefined, string | undefined][] = [
      [tags.dateTimeOriginal, tags.offsetTimeOriginal ?? tags.offsetTime],
      [tags.dateTimeDigitized, tags.offsetTime],
      [tags.dateTime, tags.offsetTime],
    ];
    for (const [value, offset] of candidates) {
      const time = value ? toUtc(value, offset, timeZone) : null;
      if (time) return time.toISOString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * The capture time of a photo the field app took (FA-22): the EXIF tags the camera returned
 * (DateTimeOriginal with its offset, then DateTimeDigitized, then DateTime; without an offset
 * the time is read in the properties' zone), else the moment the app took it.
 */
export function photoCaptureTime(
  tags: Record<string, unknown> | null | undefined,
  takenAt: Date,
  timeZone: string = PROPERTY_TIME_ZONE,
): string {
  const text = (key: string) =>
    typeof tags?.[key] === "string" ? (tags[key] as string) : undefined;
  const candidates: [string | undefined, string | undefined][] = [
    [text("DateTimeOriginal"), text("OffsetTimeOriginal") ?? text("OffsetTime")],
    [text("DateTimeDigitized"), text("OffsetTimeDigitized") ?? text("OffsetTime")],
    [text("DateTime"), text("OffsetTime")],
  ];
  for (const [value, offset] of candidates) {
    const time = value ? toUtc(value, offset, timeZone) : null;
    if (time) return time.toISOString();
  }
  return takenAt.toISOString();
}

type ExifTags = {
  dateTime?: string;
  dateTimeOriginal?: string;
  dateTimeDigitized?: string;
  offsetTime?: string;
  offsetTimeOriginal?: string;
};

const TAG = {
  dateTime: 0x0132,
  exifPointer: 0x8769,
  dateTimeOriginal: 0x9003,
  dateTimeDigitized: 0x9004,
  offsetTime: 0x9010,
  offsetTimeOriginal: 0x9011,
} as const;

function readExifTags(view: DataView): ExifTags | null {
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return null;
  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset);
    if ((marker & 0xff00) !== 0xff00 || marker === 0xffda || marker === 0xffd9) return null;
    const size = view.getUint16(offset + 2);
    if (size < 2) return null;
    if (marker === 0xffe1 && isExifHeader(view, offset + 4)) {
      return readTiff(view, offset + 10, Math.min(offset + 2 + size, view.byteLength));
    }
    offset += 2 + size;
  }
  return null;
}

function isExifHeader(view: DataView, at: number): boolean {
  if (at + 6 > view.byteLength) return false;
  const bytes = [0x45, 0x78, 0x69, 0x66, 0, 0]; // "Exif\0\0"
  return bytes.every((b, i) => view.getUint8(at + i) === b);
}

function readTiff(view: DataView, tiff: number, end: number): ExifTags | null {
  if (tiff + 8 > end) return null;
  const order = view.getUint16(tiff);
  if (order !== 0x4949 && order !== 0x4d4d) return null;
  const le = order === 0x4949;
  if (view.getUint16(tiff + 2, le) !== 42) return null;

  const tags: ExifTags = {};
  const readIfd = (relative: number, onEntry: (tag: number, entry: number) => void) => {
    const start = tiff + relative;
    if (start + 2 > end) return;
    const count = view.getUint16(start, le);
    for (let i = 0; i < count; i++) {
      const entry = start + 2 + i * 12;
      if (entry + 12 > end) return;
      onEntry(view.getUint16(entry, le), entry);
    }
  };
  const ascii = (entry: number): string | undefined => {
    if (view.getUint16(entry + 2, le) !== 2) return undefined;
    const length = view.getUint32(entry + 4, le);
    const at = length <= 4 ? entry + 8 : tiff + view.getUint32(entry + 8, le);
    if (length > 64 || at + length > end) return undefined;
    let text = "";
    for (let i = 0; i < length; i++) {
      const code = view.getUint8(at + i);
      if (code === 0) break;
      text += String.fromCharCode(code);
    }
    return text;
  };

  let exifIfd: number | null = null;
  readIfd(view.getUint32(tiff + 4, le), (tag, entry) => {
    if (tag === TAG.dateTime) tags.dateTime = ascii(entry);
    if (tag === TAG.offsetTime) tags.offsetTime = ascii(entry);
    if (tag === TAG.exifPointer) exifIfd = view.getUint32(entry + 8, le);
  });
  if (exifIfd !== null) {
    readIfd(exifIfd, (tag, entry) => {
      if (tag === TAG.dateTimeOriginal) tags.dateTimeOriginal = ascii(entry);
      if (tag === TAG.dateTimeDigitized) tags.dateTimeDigitized = ascii(entry);
      if (tag === TAG.offsetTime) tags.offsetTime = ascii(entry);
      if (tag === TAG.offsetTimeOriginal) tags.offsetTimeOriginal = ascii(entry);
    });
  }
  return tags;
}

function toUtc(value: string, offset: string | undefined, timeZone: string): Date | null {
  const match = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const check = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    year < 1990 ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute
  ) {
    return null;
  }
  const zone = offset ? /^([+-])(\d{2}):(\d{2})$/.exec(offset) : null;
  if (zone) {
    const minutes = (Number(zone[2]) * 60 + Number(zone[3])) * (zone[1] === "-" ? -1 : 1);
    return new Date(check.getTime() - minutes * 60_000);
  }
  return zonedTimeToUtc(year, month, day, hour, minute, second, timeZone);
}

/** The UTC instant of a wall-clock time in a time zone (DST-aware, via Intl). */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): Date {
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  const offsetAt = (instant: number) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(new Date(instant));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    const local = Date.UTC(
      get("year"),
      get("month") - 1,
      get("day"),
      get("hour"),
      get("minute"),
      get("second"),
    );
    return local - instant;
  };
  // Second pass corrects the guess when the offset differs at the result (DST change).
  const guess = wall - offsetAt(wall);
  return new Date(wall - offsetAt(guess));
}

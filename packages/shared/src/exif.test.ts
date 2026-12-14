import { describe, expect, it } from "vitest";
import { readExifCaptureTime, zonedTimeToUtc, photoCaptureTime } from "./exif";

/** A minimal JPEG with an EXIF (TIFF) block, built byte by byte like a camera would. */
function jpegWithExif({
  littleEndian = true,
  ifd0 = {},
  exif,
}: {
  littleEndian?: boolean;
  ifd0?: Record<number, string>;
  exif?: Record<number, string>;
}): ArrayBuffer {
  const ascii = (s: string) => [...new TextEncoder().encode(s), 0];
  const ifd0Entries = Object.entries(ifd0).map(([tag, value]) => ({
    tag: Number(tag),
    bytes: ascii(value),
  }));
  const exifEntries = exif
    ? Object.entries(exif).map(([tag, value]) => ({ tag: Number(tag), bytes: ascii(value) }))
    : [];
  const ifd0Count = ifd0Entries.length + (exif ? 1 : 0);
  const ifd0Start = 8;
  const exifStart = ifd0Start + 2 + ifd0Count * 12 + 4;
  const dataStart = exif ? exifStart + 2 + exifEntries.length * 12 + 4 : exifStart;
  const dataSize = [...ifd0Entries, ...exifEntries].reduce((sum, e) => sum + e.bytes.length, 0);
  const tiff = new DataView(new ArrayBuffer(dataStart + dataSize));
  const le = littleEndian;
  tiff.setUint16(0, le ? 0x4949 : 0x4d4d);
  tiff.setUint16(2, 42, le);
  tiff.setUint32(4, ifd0Start, le);
  let data = dataStart;
  const writeIfd = (
    start: number,
    entries: { tag: number; bytes: number[] }[],
    pointer?: number,
  ) => {
    const count = entries.length + (pointer !== undefined ? 1 : 0);
    tiff.setUint16(start, count, le);
    let at = start + 2;
    for (const entry of entries) {
      tiff.setUint16(at, entry.tag, le);
      tiff.setUint16(at + 2, 2, le); // ASCII
      tiff.setUint32(at + 4, entry.bytes.length, le);
      tiff.setUint32(at + 8, data, le);
      entry.bytes.forEach((b, i) => tiff.setUint8(data + i, b));
      data += entry.bytes.length;
      at += 12;
    }
    if (pointer !== undefined) {
      tiff.setUint16(at, 0x8769, le);
      tiff.setUint16(at + 2, 4, le); // LONG
      tiff.setUint32(at + 4, 1, le);
      tiff.setUint32(at + 8, pointer, le);
      at += 12;
    }
    tiff.setUint32(at, 0, le);
  };
  writeIfd(ifd0Start, ifd0Entries, exif ? exifStart : undefined);
  if (exif) writeIfd(exifStart, exifEntries);

  const tiffBytes = new Uint8Array(tiff.buffer);
  const header = [0x45, 0x78, 0x69, 0x66, 0, 0]; // "Exif\0\0"
  const segmentLength = 2 + header.length + tiffBytes.length;
  return new Uint8Array([
    0xff,
    0xd8, // SOI
    0xff,
    0xe0,
    0x00,
    0x04,
    0x00,
    0x00, // an empty APP0 before EXIF, as many cameras write
    0xff,
    0xe1,
    segmentLength >> 8,
    segmentLength & 0xff,
    ...header,
    ...tiffBytes,
    0xff,
    0xda,
    0x00,
    0x02, // start of scan
    0xff,
    0xd9,
  ]).buffer;
}

const DATE_TIME = 0x0132;
const DATE_TIME_ORIGINAL = 0x9003;
const DATE_TIME_DIGITIZED = 0x9004;
const OFFSET_TIME_ORIGINAL = 0x9011;

describe("readExifCaptureTime", () => {
  it("reads DateTimeOriginal as local time in Europe/Sarajevo (summer, UTC+2)", () => {
    const jpeg = jpegWithExif({ exif: { [DATE_TIME_ORIGINAL]: "2026:07:15 14:30:00" } });
    expect(readExifCaptureTime(jpeg)).toBe("2026-07-15T12:30:00.000Z");
  });

  it("uses winter time in December (UTC+1)", () => {
    const jpeg = jpegWithExif({ exif: { [DATE_TIME_ORIGINAL]: "2026:12:07 10:15:30" } });
    expect(readExifCaptureTime(jpeg)).toBe("2026-12-07T09:15:30.000Z");
  });

  it("uses the offset the camera recorded, when there is one", () => {
    const jpeg = jpegWithExif({
      exif: { [DATE_TIME_ORIGINAL]: "2026:12:07 10:15:30", [OFFSET_TIME_ORIGINAL]: "+05:30" },
    });
    expect(readExifCaptureTime(jpeg)).toBe("2026-12-07T04:45:30.000Z");
  });

  it("reads big-endian (Motorola) EXIF too", () => {
    const jpeg = jpegWithExif({
      littleEndian: false,
      exif: { [DATE_TIME_ORIGINAL]: "2026:12:07 10:15:30" },
    });
    expect(readExifCaptureTime(jpeg)).toBe("2026-12-07T09:15:30.000Z");
  });

  it("falls back to DateTimeDigitized, then to the image's DateTime", () => {
    expect(
      readExifCaptureTime(jpegWithExif({ exif: { [DATE_TIME_DIGITIZED]: "2026:12:07 08:00:00" } })),
    ).toBe("2026-12-07T07:00:00.000Z");
    expect(
      readExifCaptureTime(jpegWithExif({ ifd0: { [DATE_TIME]: "2026:12:07 08:00:00" } })),
    ).toBe("2026-12-07T07:00:00.000Z");
  });

  it("ignores empty or impossible dates", () => {
    for (const value of ["0000:00:00 00:00:00", "    :  :     :  :  ", "2026:13:40 25:61:00"]) {
      expect(
        readExifCaptureTime(jpegWithExif({ exif: { [DATE_TIME_ORIGINAL]: value } })),
      ).toBeNull();
    }
  });

  it("returns null for images without EXIF, other formats and broken files", () => {
    expect(readExifCaptureTime(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]).buffer)).toBeNull();
    expect(
      readExifCaptureTime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]).buffer),
    ).toBeNull();
    const full = new Uint8Array(
      jpegWithExif({ exif: { [DATE_TIME_ORIGINAL]: "2026:12:07 10:15:30" } }),
    );
    expect(readExifCaptureTime(full.slice(0, 30).buffer)).toBeNull();
    expect(readExifCaptureTime(new ArrayBuffer(0))).toBeNull();
  });
});

describe("zonedTimeToUtc", () => {
  it("converts a wall-clock time in a zone to UTC around the DST changes", () => {
    expect(zonedTimeToUtc(2026, 3, 29, 1, 30, 0, "Europe/Sarajevo").toISOString()).toBe(
      "2026-03-29T00:30:00.000Z",
    );
    expect(zonedTimeToUtc(2026, 3, 29, 3, 30, 0, "Europe/Sarajevo").toISOString()).toBe(
      "2026-03-29T01:30:00.000Z",
    );
    expect(zonedTimeToUtc(2026, 10, 25, 12, 0, 0, "Europe/Sarajevo").toISOString()).toBe(
      "2026-10-25T11:00:00.000Z",
    );
  });
});

describe("photoCaptureTime (the field app: EXIF tags from the camera, else the time it was taken)", () => {
  const takenAt = new Date("2030-01-10T08:05:00Z");

  it("uses the EXIF time with its offset", () => {
    expect(
      photoCaptureTime(
        { DateTimeOriginal: "2030:01:10 09:04:30", OffsetTimeOriginal: "+01:00" },
        takenAt,
      ),
    ).toBe("2030-01-10T08:04:30.000Z");
  });

  it("without an offset, reads the time in Europe/Sarajevo", () => {
    expect(photoCaptureTime({ DateTimeOriginal: "2030:07:10 10:00:00" }, takenAt)).toBe(
      "2030-07-10T08:00:00.000Z",
    );
  });

  it("falls back to the digitized time, then the time the app took the photo", () => {
    expect(photoCaptureTime({ DateTimeDigitized: "2030:01:10 09:00:00" }, takenAt)).toBe(
      "2030-01-10T08:00:00.000Z",
    );
    expect(photoCaptureTime({ DateTimeOriginal: "garbage" }, takenAt)).toBe(takenAt.toISOString());
    expect(photoCaptureTime(null, takenAt)).toBe(takenAt.toISOString());
    expect(photoCaptureTime({ DateTimeOriginal: 42 }, takenAt)).toBe(takenAt.toISOString());
  });
});

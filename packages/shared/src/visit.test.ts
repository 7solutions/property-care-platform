import { describe, expect, it } from "vitest";
import { meterWarning } from "./reports";
import {
  defaultTimeSpentMinutes,
  distanceMeters,
  missingForSubmit,
  photoResize,
  startDistanceWarning,
  startTooFar,
} from "./visit";

describe("distance from the property (FA-11)", () => {
  const gradiska = { latitude: 45.1449, longitude: 17.2546 };

  it("is zero at the same point and symmetric", () => {
    expect(distanceMeters(gradiska, gradiska)).toBe(0);
    const other = { latitude: 45.15, longitude: 17.26 };
    expect(distanceMeters(gradiska, other)).toBeCloseTo(distanceMeters(other, gradiska), 6);
  });

  it("matches known distances within a metre", () => {
    // 0.001° of latitude is about 111.2 m everywhere.
    expect(distanceMeters(gradiska, { ...gradiska, latitude: 45.1459 })).toBeCloseTo(111.2, 0);
    // Gradiška to Banja Luka, about 41 km as the crow flies.
    const banjaLuka = { latitude: 44.7722, longitude: 17.191 };
    expect(distanceMeters(gradiska, banjaLuka) / 1000).toBeCloseTo(41.6, 0);
  });

  it("warns beyond 200 m, not at 200 m; never without both positions", () => {
    expect(startDistanceWarning).toBe(200);
    const at = (meters: number) => ({
      latitude: gradiska.latitude + meters / 111_195,
      longitude: gradiska.longitude,
    });
    expect(startTooFar(gradiska, at(199))).toBe(false);
    expect(startTooFar(gradiska, at(201))).toBe(true);
    expect(startTooFar({ latitude: null, longitude: null }, at(5000))).toBe(false);
    expect(startTooFar(gradiska, null)).toBe(false);
  });
});

describe("what is missing before submitting (same rules as submit_work_order)", () => {
  const kitchen = "r-kitchen";
  const boiler = "r-boiler";
  const checklist = [
    { id: "humidity", perRoom: true, photoRequired: false },
    { id: "facade", perRoom: false, photoRequired: true },
    { id: "roof", perRoom: false, photoRequired: false },
  ];
  const rooms = [{ id: kitchen }, { id: boiler }];
  const allAnswered = [
    { itemId: "humidity", roomId: kitchen, result: "ok" as const },
    { itemId: "humidity", roomId: boiler, result: "ok" as const },
    { itemId: "facade", roomId: null, result: "ok" as const },
    { itemId: "roof", roomId: null, result: "issue" as const },
  ];

  it("nothing when every item is answered in every room and required photos are there", () => {
    expect(
      missingForSubmit(checklist, rooms, allAnswered, [{ itemId: "facade", roomId: null }]),
    ).toEqual({ missingAnswers: [], missingPhotos: [], missingMeterPhotos: [] });
  });

  it("an unanswered item, and a per-room item for each room without an answer", () => {
    const answers = allAnswered.filter((a) => a.roomId !== boiler && a.itemId !== "roof");
    expect(
      missingForSubmit(checklist, rooms, answers, [{ itemId: "facade", roomId: null }]),
    ).toEqual({
      missingAnswers: [
        { itemId: "humidity", roomId: boiler },
        { itemId: "roof", roomId: null },
      ],
      missingPhotos: [],
      missingMeterPhotos: [],
    });
  });

  it("a photo only for items marked photo-required, and not when the item could not be checked (FA-21)", () => {
    expect(missingForSubmit(checklist, rooms, allAnswered, [])).toEqual({
      missingAnswers: [],
      missingPhotos: [{ itemId: "facade", roomId: null }],
      missingMeterPhotos: [],
    });
    const notPossible = allAnswered.map((a) =>
      a.itemId === "facade" ? { ...a, result: "not_possible" as const } : a,
    );
    expect(missingForSubmit(checklist, rooms, notPossible, [])).toEqual({
      missingAnswers: [],
      missingPhotos: [],
      missingMeterPhotos: [],
    });
  });

  it("a photo of another item or room does not count", () => {
    const required = [{ id: "facade", perRoom: true, photoRequired: true }];
    const answers = [
      { itemId: "facade", roomId: kitchen, result: "issue" as const },
      { itemId: "facade", roomId: boiler, result: "ok" as const },
    ];
    expect(
      missingForSubmit(required, rooms, answers, [
        { itemId: "facade", roomId: kitchen },
        { itemId: "humidity", roomId: boiler },
      ]),
    ).toEqual({
      missingAnswers: [],
      missingPhotos: [{ itemId: "facade", roomId: boiler }],
      missingMeterPhotos: [],
    });
  });

  it("every meter reading needs its photo (FA-26); a meter without a reading needs none", () => {
    const photo = [{ itemId: "facade", roomId: null }];
    const readings = [
      { meterId: "water", photoId: "p-water" },
      { meterId: "power", photoId: null },
    ];
    expect(missingForSubmit(checklist, rooms, allAnswered, photo, readings)).toEqual({
      missingAnswers: [],
      missingPhotos: [],
      missingMeterPhotos: [{ meterId: "power" }],
    });
    expect(
      missingForSubmit(checklist, rooms, allAnswered, photo, [readings[0]!]).missingMeterPhotos,
    ).toEqual([]);
  });

  it("a per-room item on a property without rooms asks for nothing (as the database)", () => {
    expect(
      missingForSubmit([{ id: "humidity", perRoom: true, photoRequired: true }], [], [], []),
    ).toEqual({ missingAnswers: [], missingPhotos: [], missingMeterPhotos: [] });
  });
});

describe("time spent (FA-40)", () => {
  const started = "2030-01-10T07:00:00Z";

  it("whole minutes since the start, rounded", () => {
    expect(defaultTimeSpentMinutes(started, new Date("2030-01-10T07:44:29Z"))).toBe(44);
    expect(defaultTimeSpentMinutes(started, new Date("2030-01-10T07:44:30Z"))).toBe(45);
  });

  it("within 0 to 1440 (the server's limits); unknown start is 0", () => {
    expect(defaultTimeSpentMinutes(started, new Date("2030-01-10T06:00:00Z"))).toBe(0);
    expect(defaultTimeSpentMinutes(started, new Date("2030-01-12T07:00:00Z"))).toBe(1440);
    expect(defaultTimeSpentMinutes(null, new Date())).toBe(0);
  });
});

describe("photo size (FA-22: at most 1600 px)", () => {
  it("scales the longer side down to 1600, keeping the aspect ratio", () => {
    expect(photoResize(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(photoResize(3000, 4000)).toEqual({ width: 1200, height: 1600 });
    expect(photoResize(4032, 1816)).toEqual({ width: 1600, height: 721 });
  });

  it("leaves a small enough photo as it is", () => {
    expect(photoResize(1600, 900)).toBeNull();
    expect(photoResize(800, 600)).toBeNull();
  });
});

describe("meter warning (the database rule; parity with app.meter_warning is tested in packages/db)", () => {
  const history = [
    { value: 20, readAt: "2030-01-31T00:00:00Z" },
    { value: 10, readAt: "2030-01-01T00:00:00Z" },
  ];

  it("decreased, unusual or none", () => {
    expect(meterWarning(19, "2030-03-02T00:00:00Z", history)).toBe("decreased");
    expect(meterWarning(60, "2030-03-02T00:00:00Z", history)).toBe("unusual");
    expect(meterWarning(30, "2030-03-02T00:00:00Z", history)).toBeNull();
  });

  it("history may come in any order", () => {
    expect(meterWarning(60, "2030-03-02T00:00:00Z", [...history].reverse())).toBe("unusual");
  });
});

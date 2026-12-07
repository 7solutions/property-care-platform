import { describe, expect, it } from "vitest";
import { isPhotoPathOf, photoPath } from "./photos";

const tenant = "00000000-0000-4000-8000-000000000001";
const property = "00000000-0000-4000-8000-000000000051";
const inspection = "00000000-0000-4000-8000-000000000091";
const photo = "00000000-0000-4000-8000-0000000000a1";

describe("photoPath", () => {
  it("is built by the server from tenant, property, inspection and photo ids", () => {
    expect(
      photoPath({
        tenantId: tenant,
        propertyId: property,
        inspectionId: inspection,
        photoId: photo,
      }),
    ).toBe(`${tenant}/${property}/${inspection}/${photo}.jpg`);
  });

  it("refuses anything that is not a uuid (no path tricks from the browser)", () => {
    expect(() =>
      photoPath({ tenantId: tenant, propertyId: "../x", inspectionId: inspection, photoId: photo }),
    ).toThrow();
    expect(() =>
      photoPath({
        tenantId: tenant,
        propertyId: property,
        inspectionId: inspection,
        photoId: `${photo}/a`,
      }),
    ).toThrow();
  });
});

describe("isPhotoPathOf", () => {
  it("accepts only paths of this tenant and inspection", () => {
    const path = `${tenant}/${property}/${inspection}/${photo}.jpg`;
    expect(
      isPhotoPathOf(path, { tenantId: tenant, propertyId: property, inspectionId: inspection }),
    ).toBe(true);
    expect(
      isPhotoPathOf(path, {
        tenantId: "00000000-0000-4000-8000-000000000002",
        propertyId: property,
        inspectionId: inspection,
      }),
    ).toBe(false);
  });
});

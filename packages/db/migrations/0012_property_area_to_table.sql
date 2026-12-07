-- The free-text property area becomes a row of the area table: each tenant's distinct texts
-- (trimmed, case ignored; the first spelling is kept) become areas, linked to their properties.
INSERT INTO "area" ("tenant_id", "name", "sort_order")
SELECT tenant_id, name, row_number() OVER (PARTITION BY tenant_id ORDER BY name)
FROM (
  SELECT DISTINCT ON (tenant_id, lower(btrim(area))) tenant_id, btrim(area) AS name
  FROM "property"
  WHERE btrim(coalesce(area, '')) <> ''
  ORDER BY tenant_id, lower(btrim(area)), created_at, id
) AS texts;--> statement-breakpoint
UPDATE "property" p SET "area_id" = a.id
FROM "area" a
WHERE a.tenant_id = p.tenant_id AND lower(a.name) = lower(btrim(p.area)) AND a.deleted_at IS NULL;--> statement-breakpoint
ALTER TABLE "property" drop column "search_text";--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "search_text" text GENERATED ALWAYS AS (translate(coalesce(name, '') || ' ' || coalesce(street, '') || ' ' || coalesce(postal_code, '') || ' ' || coalesce(city, ''), 'ČĆŠŽĐčćšžđ', 'CCSZDccszd')) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "property" DROP COLUMN "area";
-- The map module (decided 2026-12-21): the office's location, where the suggested visit order of
-- a technician's day starts (FA-02, AP-42), in the field app and in the portal alike. A tenant
-- setting ("officeLocation": {"latitude", "longitude"}, six decimals) as the office phone
-- (0032): admins set it through public.set_office_location (audited), every staff member of the
-- tenant reads it through public.office_location. Both or neither coordinate; null clears it.
CREATE FUNCTION public.set_office_location(p_latitude numeric, p_longitude numeric) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  previous jsonb;
  location jsonb;
BEGIN
  IF app.staff_role() IS DISTINCT FROM 'admin' OR app.tenant_id() IS NULL THEN
    RAISE EXCEPTION 'Only an admin can change tenant settings' USING ERRCODE = '42501';
  END IF;
  IF (p_latitude IS NULL) <> (p_longitude IS NULL) THEN
    RAISE EXCEPTION 'Latitude and longitude go together' USING ERRCODE = '22023';
  END IF;
  -- NaN is above every number in PostgreSQL, so the ranges refuse it too.
  IF p_latitude IS NOT NULL AND (
       p_latitude NOT BETWEEN -90 AND 90 OR p_longitude NOT BETWEEN -180 AND 180) THEN
    RAISE EXCEPTION 'The location is not valid' USING ERRCODE = '22023';
  END IF;
  location := CASE WHEN p_latitude IS NULL THEN NULL ELSE jsonb_build_object(
    'latitude', trim_scale(round(p_latitude, 6)), 'longitude', trim_scale(round(p_longitude, 6))) END;
  SELECT t.settings -> 'officeLocation' INTO previous
    FROM public.tenant t WHERE t.id = app.tenant_id() FOR UPDATE;
  IF location IS NOT DISTINCT FROM previous THEN
    RETURN location;
  END IF;
  UPDATE public.tenant
     SET settings = CASE WHEN location IS NULL THEN settings - 'officeLocation'
                         ELSE settings || jsonb_build_object('officeLocation', location) END
   WHERE id = app.tenant_id();
  PERFORM app.write_audit(app.tenant_id(), 'tenant', app.tenant_id(), 'update',
    jsonb_build_object('officeLocation', previous), jsonb_build_object('officeLocation', location));
  RETURN location;
END
$$;
--> statement-breakpoint
CREATE FUNCTION public.office_location() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT t.settings -> 'officeLocation' FROM public.tenant t
   WHERE t.id = app.tenant_id() AND app.staff_role() IS NOT NULL
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.set_office_location(numeric, numeric), public.office_location() FROM public, anon, authenticated, service_role;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.set_office_location(numeric, numeric), public.office_location() TO authenticated;

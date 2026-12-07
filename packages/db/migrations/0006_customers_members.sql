ALTER TABLE "customer" ADD COLUMN "search_text" text GENERATED ALWAYS AS (coalesce(name, '') || ' ' || coalesce(email, '') || ' ' || coalesce(phone, '') || ' ' || coalesce(whatsapp, '')) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_member" ADD CONSTRAINT "customer_member_owner_can_approve" CHECK ("customer_member"."role" <> 'owner' or "customer_member"."can_approve");--> statement-breakpoint
ALTER POLICY "customer_member_select" ON "customer_member" TO authenticated USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or (deleted_at is null and app.is_customer_member(customer_id))));
--> statement-breakpoint

-- Soft delete and restore are for admins only (§3: deletion is the administrator's).
-- Generic, so later tables (property) use the same trigger. Trusted server code (service role)
-- and the migration owner are not limited.
CREATE FUNCTION app.guard_soft_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
     AND current_user = 'authenticated'
     AND app.staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an admin can delete or restore a %', TG_TABLE_NAME USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER guard_soft_delete BEFORE UPDATE OF deleted_at ON public.customer FOR EACH ROW EXECUTE FUNCTION app.guard_soft_delete();
--> statement-breakpoint

-- Customer status and deletion are written to the audit log (rule 7); other edits are not.
CREATE FUNCTION app.audit_customer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  old_values jsonb := '{}'::jsonb;
  new_values jsonb := '{}'::jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM app.write_audit(NEW.tenant_id, 'customer', NEW.id, 'insert', NULL,
      jsonb_build_object('status', NEW.status, 'deleted_at', NEW.deleted_at));
    RETURN NULL;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    old_values := old_values || jsonb_build_object('status', OLD.status);
    new_values := new_values || jsonb_build_object('status', NEW.status);
  END IF;
  IF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    old_values := old_values || jsonb_build_object('deleted_at', OLD.deleted_at);
    new_values := new_values || jsonb_build_object('deleted_at', NEW.deleted_at);
  END IF;
  IF old_values <> '{}'::jsonb THEN
    PERFORM app.write_audit(NEW.tenant_id, 'customer', NEW.id, 'update', old_values, new_values);
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.audit_customer() FROM public;
--> statement-breakpoint
CREATE TRIGGER audit_customer AFTER INSERT OR UPDATE OF status, deleted_at ON public.customer FOR EACH ROW EXECUTE FUNCTION app.audit_customer();

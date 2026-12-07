CREATE TYPE "public"."audit_action" AS ENUM('insert', 'update', 'delete');--> statement-breakpoint
CREATE TYPE "public"."currency" AS ENUM('EUR', 'BAM');--> statement-breakpoint
CREATE TYPE "public"."customer_member_role" AS ENUM('owner', 'member');--> statement-breakpoint
CREATE TYPE "public"."customer_source" AS ENUM('facebook', 'referral', 'agency', 'other');--> statement-breakpoint
CREATE TYPE "public"."customer_status" AS ENUM('lead', 'active', 'paused', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."language" AS ENUM('bs', 'de', 'en');--> statement-breakpoint
CREATE TYPE "public"."staff_role" AS ENUM('admin', 'dispatcher', 'technician');--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"actor_id" uuid,
	"object_type" text NOT NULL,
	"object_id" uuid NOT NULL,
	"action" "audit_action" NOT NULL,
	"old_values" jsonb,
	"new_values" jsonb,
	"ip" "inet"
);
--> statement-breakpoint
ALTER TABLE "audit_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "customer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"name" text NOT NULL,
	"country_of_residence" varchar(2),
	"language" "language" DEFAULT 'bs' NOT NULL,
	"phone" text,
	"email" text,
	"whatsapp" text,
	"billing_address" jsonb,
	"tax_number" text,
	"notes" text,
	"status" "customer_status" DEFAULT 'lead' NOT NULL,
	"source" "customer_source",
	"referred_by_customer_id" uuid,
	CONSTRAINT "customer_id_tenant_unique" UNIQUE("id","tenant_id"),
	CONSTRAINT "customer_country_iso" CHECK ("customer"."country_of_residence" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
ALTER TABLE "customer" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "customer_member" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"customer_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"role" "customer_member_role" NOT NULL,
	"can_approve" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customer_member" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "profiles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"full_name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text,
	"language" "language" DEFAULT 'bs' NOT NULL,
	"role" "staff_role",
	CONSTRAINT "profiles_id_tenant_unique" UNIQUE("id","tenant_id")
);
--> statement-breakpoint
ALTER TABLE "profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tenant" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"name" text NOT NULL,
	"tax_number" text,
	"logo_path" text,
	"currency" "currency" DEFAULT 'EUR' NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "tenant_tenant_id_is_id" CHECK ("tenant"."tenant_id" = "tenant"."id")
);
--> statement-breakpoint
ALTER TABLE "tenant" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_referred_by_customer_id_customer_id_fk" FOREIGN KEY ("referred_by_customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_member" ADD CONSTRAINT "customer_member_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_member" ADD CONSTRAINT "customer_member_customer_id_tenant_id_customer_id_tenant_id_fk" FOREIGN KEY ("customer_id","tenant_id") REFERENCES "public"."customer"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_member" ADD CONSTRAINT "customer_member_profile_id_tenant_id_profiles_id_tenant_id_fk" FOREIGN KEY ("profile_id","tenant_id") REFERENCES "public"."profiles"("id","tenant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_id_users_id_fk" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_tenant_created_idx" ON "audit_log" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_log_object_idx" ON "audit_log" USING btree ("object_type","object_id");--> statement-breakpoint
CREATE INDEX "customer_tenant_idx" ON "customer" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_member_active_unique" ON "customer_member" USING btree ("customer_id","profile_id") WHERE "customer_member"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "customer_member_profile_idx" ON "customer_member" USING btree ("profile_id");--> statement-breakpoint
CREATE INDEX "profiles_tenant_idx" ON "profiles" USING btree ("tenant_id");--> statement-breakpoint
CREATE POLICY "audit_log_select" ON "audit_log" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() = 'admin');--> statement-breakpoint
CREATE POLICY "audit_log_no_update" ON "audit_log" AS RESTRICTIVE FOR UPDATE TO public USING (false);--> statement-breakpoint
CREATE POLICY "audit_log_no_delete" ON "audit_log" AS RESTRICTIVE FOR DELETE TO public USING (false);--> statement-breakpoint
CREATE POLICY "customer_select" ON "customer" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or app.is_customer_member(id)));--> statement-breakpoint
CREATE POLICY "customer_insert" ON "customer" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "customer_update" ON "customer" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher')) WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "customer_member_select" ON "customer_member" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and (app.staff_role() in ('admin', 'dispatcher') or app.is_customer_member(customer_id)));--> statement-breakpoint
CREATE POLICY "customer_member_insert" ON "customer_member" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "customer_member_update" ON "customer_member" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher')) WITH CHECK (tenant_id = app.tenant_id() and app.staff_role() in ('admin', 'dispatcher'));--> statement-breakpoint
CREATE POLICY "profiles_select" ON "profiles" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id() and (id = auth.uid() or app.staff_role() in ('admin', 'dispatcher')));--> statement-breakpoint
CREATE POLICY "profiles_update" ON "profiles" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (tenant_id = app.tenant_id() and (id = auth.uid() or app.staff_role() = 'admin')) WITH CHECK (tenant_id = app.tenant_id());--> statement-breakpoint
CREATE POLICY "tenant_select" ON "tenant" AS PERMISSIVE FOR SELECT TO "authenticated" USING (tenant_id = app.tenant_id());
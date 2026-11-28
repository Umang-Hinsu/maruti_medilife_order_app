CREATE TABLE "customer_state" (
	"id" uuid PRIMARY KEY DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"revision" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_state_singleton_id" CHECK ("customer_state"."id" = '00000000-0000-0000-0000-000000000001'::uuid),
	CONSTRAINT "customer_state_nonnegative_revision" CHECK ("customer_state"."revision" >= 0)
);--> statement-breakpoint
INSERT INTO "customer_state" ("updated_at")
SELECT coalesce(max("updated_at"), now()) FROM "customers";

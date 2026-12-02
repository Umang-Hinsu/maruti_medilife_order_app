DROP INDEX "public"."customers_gstin_idx";
--> statement-breakpoint
DROP INDEX "public"."customers_mobile_idx";
--> statement-breakpoint
ALTER TABLE "public"."customers"
  DROP COLUMN "contact_person",
  DROP COLUMN "mobile",
  DROP COLUMN "city",
  DROP COLUMN "gstin";
--> statement-breakpoint
UPDATE "public"."orders"
SET "customer_snapshot" = "customer_snapshot" - ARRAY['contactPerson', 'contact_person', 'mobile', 'city', 'gstin']
WHERE jsonb_typeof("customer_snapshot") = 'object'
  AND "customer_snapshot" ?| ARRAY['contactPerson', 'contact_person', 'mobile', 'city', 'gstin'];
--> statement-breakpoint
UPDATE "public"."customer_state"
SET "revision" = "revision" + 1, "updated_at" = now();

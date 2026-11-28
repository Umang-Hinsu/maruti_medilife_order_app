CREATE TABLE "order_mutations" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"kind" text NOT NULL,
	"payload_hash" text NOT NULL,
	"result" jsonb NOT NULL,
	"audit" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_mutations_order_revision_unique" UNIQUE("order_id","revision")
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "order_number" text DEFAULT ('ORD-' || upper(replace(gen_random_uuid()::text, '-', ''))) NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "customer_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "total_quantity" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "total_amount" numeric(30, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "stock_import_generation" bigint;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "cancellation_reason" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "billing_reconciliation_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "line_total" numeric(24, 2) GENERATED ALWAYS AS ("quantity" * "mrp_snapshot") STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "deduction_generation" bigint;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "deducted_quantity" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "inventory_state" ADD COLUMN "stock_import_generation" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "order_mutations" ADD CONSTRAINT "order_mutations_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_mutations" ADD CONSTRAINT "order_mutations_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orders_created_id_idx" ON "orders" USING btree ("created_at","id");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_order_number_unique" UNIQUE("order_number");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_totals_revision_valid" CHECK ("orders"."total_quantity" >= 0 and "orders"."total_amount" >= 0
    and "orders"."total_amount" <> 'NaN'::numeric and "orders"."revision" > 0);--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_deducted_quantity_valid" CHECK ("order_items"."deducted_quantity" between 0 and "order_items"."quantity");--> statement-breakpoint
ALTER TABLE "inventory_state" ADD CONSTRAINT "inventory_state_import_generation_nonnegative" CHECK ("inventory_state"."stock_import_generation" >= 0);--> statement-breakpoint
UPDATE "inventory_state" SET "stock_import_generation" = (
  SELECT count(*) FROM "stock_imports" WHERE "applied_at" IS NOT NULL
);--> statement-breakpoint
UPDATE "orders" AS target SET "total_quantity" = totals.quantity, "total_amount" = totals.amount
FROM (
  SELECT "order_id", sum("quantity") AS quantity, sum("line_total") AS amount
  FROM "order_items" GROUP BY "order_id"
) AS totals WHERE target."id" = totals."order_id";

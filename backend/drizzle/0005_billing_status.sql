CREATE TABLE "order_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"previous_status" text NOT NULL,
	"new_status" text NOT NULL,
	"changed_by" uuid NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reason" text,
	"billing_reference" jsonb NOT NULL,
	"order_revision" integer NOT NULL,
	CONSTRAINT "order_status_history_order_revision_unique" UNIQUE("order_id","order_revision")
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "billed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "billed_by" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "external_bill_number" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "billing_notes" text;--> statement-breakpoint
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_billed_by_users_id_fk" FOREIGN KEY ("billed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orders_billed_at_idx" ON "orders" USING btree ("billed_at");--> statement-breakpoint
CREATE INDEX "orders_external_bill_number_idx" ON "orders" USING btree (lower("external_bill_number"));--> statement-breakpoint
CREATE INDEX "orders_billing_reconciliation_idx" ON "orders" USING btree ("created_at","id") WHERE "orders"."billing_reconciliation_required" = true;
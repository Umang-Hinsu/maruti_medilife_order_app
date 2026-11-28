CREATE TABLE "companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text GENERATED ALWAYS AS (lower(btrim(regexp_replace("name", '[[:space:]]+', ' ', 'g')))) STORED NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companies_normalized_name_unique" UNIQUE("normalized_name"),
	CONSTRAINT "companies_name_not_blank" CHECK ("companies"."normalized_name" <> '')
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customers_name_not_blank" CHECK (btrim("customers"."name") <> '')
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"username" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_username_unique" UNIQUE("username"),
	CONSTRAINT "users_required_text" CHECK (btrim("users"."username") <> '' and btrim("users"."password_hash") <> '' and btrim("users"."role") <> '')
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"packing" text NOT NULL,
	"normalized_name" text GENERATED ALWAYS AS (lower(btrim(regexp_replace("name", '[[:space:]]+', ' ', 'g')))) STORED NOT NULL,
	"normalized_packing" text GENERATED ALWAYS AS (lower(btrim(regexp_replace("packing", '[[:space:]]+', ' ', 'g')))) STORED NOT NULL,
	"mrp" numeric(12, 2) NOT NULL,
	"reported_closing" integer NOT NULL,
	"stock_quantity" integer NOT NULL,
	"image_path" text,
	"active" boolean DEFAULT true NOT NULL,
	"last_seen_import_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_normalized_identity_unique" UNIQUE("company_id","normalized_name","normalized_packing"),
	CONSTRAINT "products_identity_not_blank" CHECK ("products"."normalized_name" <> '' and "products"."normalized_packing" <> ''),
	CONSTRAINT "products_mrp_valid" CHECK ("products"."mrp" >= 0 and "products"."mrp" <> 'NaN'::numeric),
	CONSTRAINT "products_stock_nonnegative" CHECK ("products"."reported_closing" >= 0 and "products"."stock_quantity" >= 0)
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"status" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "orders_required_text" CHECK (btrim("orders"."status") <> '' and btrim("orders"."idempotency_key") <> '')
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"product_name_snapshot" text NOT NULL,
	"packing_snapshot" text NOT NULL,
	"company_name_snapshot" text NOT NULL,
	"mrp_snapshot" numeric(12, 2) NOT NULL,
	CONSTRAINT "order_items_id_product_unique" UNIQUE("id","product_id"),
	CONSTRAINT "order_items_quantity_positive" CHECK ("order_items"."quantity" > 0),
	CONSTRAINT "order_items_mrp_valid" CHECK ("order_items"."mrp_snapshot" >= 0 and "order_items"."mrp_snapshot" <> 'NaN'::numeric),
	CONSTRAINT "order_items_snapshots_not_blank" CHECK (btrim("order_items"."product_name_snapshot") <> '' and btrim("order_items"."packing_snapshot") <> '' and btrim("order_items"."company_name_snapshot") <> '')
);
--> statement-breakpoint
CREATE TABLE "stock_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"sha256" text NOT NULL,
	"status" text NOT NULL,
	"base_revision" bigint NOT NULL,
	"applied_revision" bigint,
	"report_period_text" text,
	"counts" jsonb,
	"errors" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"applied_at" timestamp with time zone,
	"owner_reconciled_at" timestamp with time zone,
	"idempotency_key" text NOT NULL,
	CONSTRAINT "stock_imports_applied_revision_unique" UNIQUE("applied_revision"),
	CONSTRAINT "stock_imports_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "stock_imports_sha256_format" CHECK ("stock_imports"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "stock_imports_required_text" CHECK (btrim("stock_imports"."file_name") <> '' and btrim("stock_imports"."status") <> '' and btrim("stock_imports"."idempotency_key") <> ''),
	CONSTRAINT "stock_imports_revision_valid" CHECK ("stock_imports"."base_revision" >= 0 and ("stock_imports"."applied_revision" is null or "stock_imports"."applied_revision" > "stock_imports"."base_revision")),
	CONSTRAINT "stock_imports_application_metadata" CHECK (("stock_imports"."applied_revision" is null and "stock_imports"."applied_at" is null) or
    ("stock_imports"."applied_revision" is not null and "stock_imports"."applied_at" is not null and
      "stock_imports"."owner_reconciled_at" is not null and "stock_imports"."owner_reconciled_at" <= "stock_imports"."applied_at"))
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"order_item_id" uuid,
	"import_id" uuid,
	"actor_id" uuid NOT NULL,
	"quantity_delta" integer NOT NULL,
	"movement_type" text NOT NULL,
	"operation_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_movements_operation_key_unique" UNIQUE("operation_key"),
	CONSTRAINT "stock_movements_source_valid" CHECK (num_nonnulls("stock_movements"."order_item_id", "stock_movements"."import_id") = 1),
	CONSTRAINT "stock_movements_delta_nonzero" CHECK ("stock_movements"."quantity_delta" <> 0),
	CONSTRAINT "stock_movements_required_text" CHECK (btrim("stock_movements"."movement_type") <> '' and btrim("stock_movements"."operation_key") <> '')
);
--> statement-breakpoint
CREATE TABLE "inventory_state" (
	"id" uuid PRIMARY KEY DEFAULT '00000000-0000-0000-0000-000000000001' NOT NULL,
	"revision" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_state_singleton_id" CHECK ("inventory_state"."id" = '00000000-0000-0000-0000-000000000001'::uuid),
	CONSTRAINT "inventory_state_revision_nonnegative" CHECK ("inventory_state"."revision" >= 0)
);
--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_last_seen_import_id_stock_imports_id_fk" FOREIGN KEY ("last_seen_import_id") REFERENCES "public"."stock_imports"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_imports" ADD CONSTRAINT "stock_imports_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_import_id_stock_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."stock_imports"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_order_item_product_fk" FOREIGN KEY ("order_item_id","product_id") REFERENCES "public"."order_items"("id","product_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "products_company_active_idx" ON "products" USING btree ("company_id","active");--> statement-breakpoint
CREATE INDEX "products_last_seen_import_idx" ON "products" USING btree ("last_seen_import_id");--> statement-breakpoint
CREATE INDEX "orders_customer_idx" ON "orders" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "orders_status_created_idx" ON "orders" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "orders_creator_created_idx" ON "orders" USING btree ("created_by","created_at");--> statement-breakpoint
CREATE INDEX "order_items_order_idx" ON "order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_items_product_idx" ON "order_items" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "stock_imports_actor_created_idx" ON "stock_imports" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE INDEX "stock_imports_created_idx" ON "stock_imports" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "stock_movements_product_created_idx" ON "stock_movements" USING btree ("product_id","created_at");--> statement-breakpoint
CREATE INDEX "stock_movements_order_item_idx" ON "stock_movements" USING btree ("order_item_id");--> statement-breakpoint
CREATE INDEX "stock_movements_import_idx" ON "stock_movements" USING btree ("import_id");--> statement-breakpoint
CREATE INDEX "stock_movements_actor_idx" ON "stock_movements" USING btree ("actor_id");--> statement-breakpoint
INSERT INTO "inventory_state" DEFAULT VALUES;

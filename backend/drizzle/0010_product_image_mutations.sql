CREATE TABLE "product_image_mutations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"product_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"payload_hash" text NOT NULL,
	"status" text NOT NULL,
	"image_id" uuid,
	"managed_path" text,
	"result" jsonb,
	"failure" jsonb,
	"cleanup_file" jsonb,
	"cleanup_after" timestamp with time zone,
	"lease_until" timestamp with time zone,
	"lease_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "product_image_mutations" ADD CONSTRAINT "product_image_mutations_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_image_mutations" ADD CONSTRAINT "product_image_mutations_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "product_image_mutations_actor_created_idx" ON "product_image_mutations" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE INDEX "product_image_mutations_cleanup_idx" ON "product_image_mutations" USING btree ("cleanup_after");

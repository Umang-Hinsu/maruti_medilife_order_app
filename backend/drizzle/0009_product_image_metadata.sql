ALTER TABLE "products" ADD COLUMN "image_url" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "image_file_id" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "image_version" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "image_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_image_file_id_unique" UNIQUE("image_file_id");--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_image_version_nonnegative" CHECK ("products"."image_version" >= 0);--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_managed_image_complete" CHECK (
    ("products"."image_url" is null and "products"."image_file_id" is null)
    or ("products"."image_url" is not null and "products"."image_url" like 'https://%'
      and "products"."image_file_id" is not null and "products"."image_file_id" ~ '^[a-fA-F0-9]{24}$'
      and "products"."image_path" is null and "products"."image_version" > 0 and "products"."image_updated_at" is not null)
  );

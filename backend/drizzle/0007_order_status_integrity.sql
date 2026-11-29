ALTER TABLE "orders" ADD CONSTRAINT "orders_status_valid" CHECK ("orders"."status" in ('PENDING_BILLING', 'BILLED', 'CANCELLED'));

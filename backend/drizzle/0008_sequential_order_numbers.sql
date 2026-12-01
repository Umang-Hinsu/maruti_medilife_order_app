LOCK TABLE "public"."orders" IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
CREATE SEQUENCE IF NOT EXISTS "public"."order_number_seq"
  AS bigint INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1 NO CYCLE;
--> statement-breakpoint
ALTER TABLE "public"."orders" ALTER COLUMN "order_number"
  SET DEFAULT ('ORD-' || to_char(nextval('public.order_number_seq'::regclass), 'FM9999999999999000000'));
--> statement-breakpoint
DO $$
DECLARE
  highest_existing bigint;
  sequence_value bigint;
  sequence_called boolean;
BEGIN
  -- The legacy generator emitted 32 hexadecimal characters, including rare all-digit UUIDs.
  SELECT max(value)::bigint INTO highest_existing
    FROM (
      SELECT substring(order_number FROM '^ORD-([0-9]{6,19})$')::numeric AS value
      FROM public.orders
    ) AS candidates
    WHERE value BETWEEN 1 AND 9223372036854775807;

  SELECT last_value, is_called INTO sequence_value, sequence_called FROM public.order_number_seq;
  IF highest_existing > sequence_value OR (highest_existing = sequence_value AND NOT sequence_called) THEN
    PERFORM setval('public.order_number_seq'::regclass, highest_existing, true);
  END IF;
END $$;

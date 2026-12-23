CREATE TABLE "pms_homepage_orders" (
	"reservation_id" uuid PRIMARY KEY NOT NULL,
	"checkout_key" uuid DEFAULT gen_random_uuid() NOT NULL,
	"total_cents" bigint NOT NULL,
	"mail" jsonb,
	"mail_attempts" integer DEFAULT 0 NOT NULL,
	"next_mail_at" timestamp with time zone DEFAULT now(),
	"mailed_at" timestamp with time zone,
	"paypal_order" text,
	"paypal_capture" text,
	"capture_started_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pms_homepage_orders_checkout_key_unique" UNIQUE("checkout_key"),
	CONSTRAINT "pms_homepage_orders_paypal_order_unique" UNIQUE("paypal_order"),
	CONSTRAINT "pms_homepage_orders_paypal_capture_unique" UNIQUE("paypal_capture")
);
--> statement-breakpoint
ALTER TABLE "pms_homepage_orders" ADD CONSTRAINT "pms_homepage_orders_reservation_id_pms_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."pms_reservations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pms_homepage_mail_due" ON "pms_homepage_orders" USING btree ("next_mail_at");
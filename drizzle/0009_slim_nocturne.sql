CREATE TABLE "pms_terminal_payment_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"invoice_id" uuid NOT NULL,
	"invoice_number" text NOT NULL,
	"amount" integer NOT NULL,
	"status" text NOT NULL,
	"gateway_reference" text,
	"status_message" text,
	"gateway_payload" jsonb,
	"haben_booked_at" timestamp with time zone,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pms_terminal_attempts_amount" CHECK ("pms_terminal_payment_attempts"."amount" between 1 and 100000000),
	CONSTRAINT "pms_terminal_attempts_status" CHECK ("pms_terminal_payment_attempts"."status" in ('sending', 'awaiting_card', 'processing', 'successful', 'demo_successful', 'cancelled', 'failed', 'unknown'))
);
--> statement-breakpoint
ALTER TABLE "pms_terminal_payment_attempts" ADD CONSTRAINT "pms_terminal_payment_attempts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pms_terminal_attempts_invoice_started" ON "pms_terminal_payment_attempts" USING btree ("invoice_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "pms_terminal_attempts_gateway_reference_unique" ON "pms_terminal_payment_attempts" USING btree ("gateway_reference");
CREATE TABLE "repull_config" (
	"hotel" text PRIMARY KEY NOT NULL,
	"mapping" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"verified" text,
	"enabled_for" text,
	"last_success" timestamp with time zone,
	"import_error" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "repull_events" (
	"event_id" text PRIMARY KEY NOT NULL,
	"hotel" text NOT NULL,
	"kind" text NOT NULL,
	"remote_id" text NOT NULL,
	"received" timestamp with time zone DEFAULT now() NOT NULL,
	"due" timestamp with time zone DEFAULT now(),
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"version" timestamp with time zone,
	"contact" uuid
);
--> statement-breakpoint
CREATE INDEX "repull_due" ON "repull_events" USING btree ("hotel","due");--> statement-breakpoint
CREATE INDEX "repull_booking" ON "repull_events" USING btree ("hotel","remote_id","version");
ALTER TABLE "pms_reservations" ADD COLUMN "source" smallint;--> statement-breakpoint
ALTER TABLE "pms_reservations" ADD CONSTRAINT "pms_reservations_source" CHECK ("pms_reservations"."source" in (1, 2, 3));--> statement-breakpoint
UPDATE pms_reservations
SET source = CASE split_part(external_source, ':', 1)
  WHEN 'booking' THEN 1
  WHEN 'airbnb' THEN 2
  WHEN 'webmail' THEN 3
END
WHERE external_source IS NOT NULL;--> statement-breakpoint
UPDATE pms_reservations
SET note = regexp_replace(note, '^Booking[.]com · ', '')
WHERE source = 1 AND note LIKE 'Booking.com · %';--> statement-breakpoint
UPDATE pms_reservation_items i
SET description = regexp_replace(i.description, '^Booking[.]com · ', '')
FROM pms_reservations r
WHERE r.id = i.reservation_id AND r.source = 1 AND i.description LIKE 'Booking.com · %';

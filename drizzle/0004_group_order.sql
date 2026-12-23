ALTER TABLE "cart_items" ADD COLUMN "for_people" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "carts" ADD COLUMN "group_members" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "for_people" jsonb DEFAULT '{}'::jsonb NOT NULL;
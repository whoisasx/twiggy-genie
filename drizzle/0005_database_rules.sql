-- The unique pair comes first: the foreign key on orders points at it.
ALTER TABLE "confirmations" ADD CONSTRAINT "confirmations_id_user" UNIQUE("id","user_id");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_own_confirmation" FOREIGN KEY ("confirmation_id","user_id") REFERENCES "public"."confirmations"("id","user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "access_tokens_one_mcp" ON "access_tokens" USING btree ("user_id") WHERE "access_tokens"."kind" = 'mcp';--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_lower" ON "users" USING btree (lower("email"));--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_quantity" CHECK ("order_items"."quantity" > 0);--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_unit_price" CHECK ("order_items"."unit_price" > 0);--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_total" CHECK ("orders"."total" > 0);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_city" CHECK ("users"."city" in ('Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'));--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_allergens" CHECK ("users"."allergens" <@ array['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish']::text[]);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_email_has_password" CHECK ("users"."email" is null or "users"."password_hash" is not null);
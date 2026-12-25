import type { MessageParam } from "@anthropic-ai/sdk/resources/messages";
import { sql } from "drizzle-orm";
import {
  boolean, check, doublePrecision, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";
import type { Allergen, City, Diet, VegType } from "../domain/types";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/** A person and their food profile. Test users have no email or password. */
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").unique(),
  passwordHash: text("password_hash"),
  diet: text("diet").$type<Diet>().notNull(),
  allergens: text("allergens").array().$type<Allergen[]>().notNull().default(sql`'{}'::text[]`),
  city: text("city").$type<City>().notNull(),
  address: text("address").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  budget: integer("budget"),
  createdAt: createdAt(),
}, (t) => [
  check("users_diet", sql`${t.diet} in ('veg', 'jain', 'eggetarian', 'nonveg')`),
  check("users_budget", sql`${t.budget} > 0`),
  // The app checks these before writing. The database holds them too, so no other writer can break them.
  check("users_city", sql`${t.city} in ('Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune')`),
  check("users_allergens", sql`${t.allergens} <@ array['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish']::text[]`),
  check("users_email_has_password", sql`${t.email} is null or ${t.passwordHash} is not null`),
  uniqueIndex("users_email_lower").on(sql`lower(${t.email})`),
]);

/** Login sessions and MCP tokens. Only a hash is stored, so a leaked table can't be used to log in. */
export const accessTokens = pgTable("access_tokens", {
  tokenHash: text("token_hash").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"session" | "mcp">().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
}, (t) => [
  index("access_tokens_user").on(t.userId),
  check("access_tokens_kind", sql`${t.kind} in ('session', 'mcp')`),
  // One assistant token per user. replaceMcpToken deletes the old one first.
  uniqueIndex("access_tokens_one_mcp").on(t.userId).where(sql`${t.kind} = 'mcp'`),
]);

/** How often something was tried in the current time window, for example logins for one email. */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  used: integer("used").notNull(),
  resetsAt: timestamp("resets_at", { withTimezone: true }).notNull(),
});

export const restaurants = pgTable("restaurants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  city: text("city").$type<City>().notNull(),
  cuisine: text("cuisine").notNull(),
  /** Untrusted text: may contain prompt injections. Never send it to the AI (see safeDescription). */
  untrustedDescription: text("untrusted_description").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  rating: doublePrecision("rating").notNull(),
  openHours: text("open_hours").notNull(),
  isOpen: boolean("is_open").notNull(),
  priceBand: integer("price_band").notNull(),
}, (t) => [index("restaurants_city_cuisine").on(t.city, t.cuisine)]);

export const dishes = pgTable("dishes", {
  id: text("id").primaryKey(),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  name: text("name").notNull(),
  vegType: text("veg_type").$type<VegType>().notNull(),
  jainFriendly: boolean("jain_friendly").notNull(),
  spiceLevel: integer("spice_level").notNull(),
  allergens: text("allergens").array().$type<Allergen[]>().notNull(),
  /** Whole rupees. */
  price: integer("price").notNull(),
  prepMinutes: integer("prep_minutes").notNull(),
  rating: doublePrecision("rating").notNull(),
}, (t) => [
  index("dishes_restaurant").on(t.restaurantId),
  check("dishes_price", sql`${t.price} > 0`),
]);

/** Someone else a group order is for. Only what the user said about them. */
export interface GroupMember { diet?: Diet; allergens: Allergen[] }

/** One cart per user, from one restaurant at a time. */
export const carts = pgTable("carts", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  /** Group orders: the other people eating, by name. */
  group: jsonb("group_members").$type<Record<string, GroupMember>>().notNull().default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cartItems = pgTable("cart_items", {
  userId: uuid("user_id").notNull().references(() => carts.userId, { onDelete: "cascade" }),
  dishId: text("dish_id").notNull().references(() => dishes.id),
  quantity: integer("quantity").notNull(),
  /** Group orders: how many of these are for each other person. The rest are the user's own. */
  forPeople: jsonb("for_people").$type<Record<string, number>>().notNull().default({}),
}, (t) => [
  primaryKey({ columns: [t.userId, t.dishId] }),
  check("cart_items_quantity", sql`${t.quantity} > 0`),
]);

/** Created by preview_order. place_order can't work without a row from here. */
export const confirmations = pgTable("confirmations", {
  id: text("id").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  fingerprint: text("fingerprint").notNull(),
  total: integer("total").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  /** When place_order first answered APPROVAL_REQUIRED for this preview. Approvals count only after that. */
  approvalAskedAt: timestamp("approval_asked_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [
  index("confirmations_user").on(t.userId),
  // Lets an order point at the confirmation and its owner together.
  unique("confirmations_id_user").on(t.id, t.userId),
]);

/** Status is not stored: it is worked out from these times (see order-status.ts). */
export const orders = pgTable("orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  /** Unique, so the database itself refuses a second order from one confirmation. */
  confirmationId: text("confirmation_id").notNull().unique().references(() => confirmations.id),
  address: text("address").notNull(),
  total: integer("total").notNull(),
  prepMinutes: integer("prep_minutes").notNull(),
  etaMinutes: integer("eta_minutes").notNull(),
  placedAt: timestamp("placed_at", { withTimezone: true }).notNull().defaultNow(),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
}, (t) => [
  index("orders_user_placed").on(t.userId, t.placedAt),
  check("orders_total", sql`${t.total} > 0`),
  // An order can only use a confirmation that belongs to the same user.
  foreignKey({ name: "orders_own_confirmation", columns: [t.confirmationId, t.userId], foreignColumns: [confirmations.id, confirmations.userId] }),
]);

/** Name and price are copied, so old orders stay correct if a menu changes. */
export const orderItems = pgTable("order_items", {
  orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  dishId: text("dish_id").notNull().references(() => dishes.id),
  name: text("name").notNull(),
  unitPrice: integer("unit_price").notNull(),
  quantity: integer("quantity").notNull(),
  forPeople: jsonb("for_people").$type<Record<string, number>>().notNull().default({}),
}, (t) => [
  primaryKey({ columns: [t.orderId, t.dishId] }),
  check("order_items_quantity", sql`${t.quantity} > 0`),
  check("order_items_unit_price", sql`${t.unitPrice} > 0`),
]);

/** One chat with Genie. The newest one is the open chat. */
export const conversations = pgTable("conversations", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** Set while Genie is answering, so two messages can't be answered at once. */
  busyUntil: timestamp("busy_until", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index("conversations_user_created").on(t.userId, t.createdAt)]);

/** Exactly what was sent to and received from Claude. Messages are only ever added, never edited. */
export const chatMessages = pgTable("chat_messages", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  role: text("role").$type<"user" | "assistant">().notNull(),
  content: jsonb("content").$type<MessageParam["content"]>().notNull(),
  createdAt: createdAt(),
}, (t) => [
  index("chat_messages_conversation").on(t.conversationId, t.id),
  check("chat_messages_role", sql`${t.role} in ('user', 'assistant')`),
]);

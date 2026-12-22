import type { MessageParam } from "@anthropic-ai/sdk/resources/messages";
import { and, asc, count, desc, eq, isNull, lte, or } from "drizzle-orm";
import type { Database } from "../db/client";
import { chatMessages, conversations } from "../db/schema";
import { AppError } from "./errors";

/** Longer than any reply may take. If the server dies, the chat unlocks by itself after this. */
const BUSY_SECONDS = 150;
const MAX_MESSAGES = 200;

export async function newConversation(db: Database, userId: string): Promise<string> {
  const [row] = await db.insert(conversations).values({ userId }).returning();
  return row.id;
}

async function openConversation(db: Database, userId: string): Promise<string> {
  const [row] = await db.select().from(conversations).where(eq(conversations.userId, userId))
    .orderBy(desc(conversations.createdAt)).limit(1);
  return row?.id ?? newConversation(db, userId);
}

async function readMessages(db: Database, conversationId: string): Promise<MessageParam[]> {
  return db.select({ role: chatMessages.role, content: chatMessages.content }).from(chatMessages)
    .where(eq(chatMessages.conversationId, conversationId)).orderBy(asc(chatMessages.id));
}

export async function openChat(db: Database, userId: string): Promise<MessageParam[]> {
  return readMessages(db, await openConversation(db, userId));
}

/** Reserves the chat for one reply. A second message at the same time is refused. */
export async function startReply(db: Database, userId: string, now = new Date()) {
  const id = await openConversation(db, userId);
  const [{ n }] = await db.select({ n: count() }).from(chatMessages).where(eq(chatMessages.conversationId, id));
  if (n >= MAX_MESSAGES) throw new AppError("CHAT_FULL", "This chat is very long. Please start a new one. Your cart stays as it is.");
  const claimed = await db.update(conversations).set({ busyUntil: new Date(now.getTime() + BUSY_SECONDS * 1000) })
    .where(and(eq(conversations.id, id), or(isNull(conversations.busyUntil), lte(conversations.busyUntil, now)))).returning();
  if (claimed.length === 0) throw new AppError("CHAT_BUSY", "Genie is still answering your last message.");
  return { id, history: await readMessages(db, id) };
}

/** Saves the whole reply at once, so the saved chat never contains half a reply. */
export async function finishReply(db: Database, conversationId: string, added: MessageParam[]): Promise<void> {
  await db.transaction(async (tx) => {
    if (added.length > 0) {
      await tx.insert(chatMessages).values(added.map((message) => ({
        conversationId, role: message.role as "user" | "assistant", content: message.content,
      })));
    }
    await tx.update(conversations).set({ busyUntil: null }).where(eq(conversations.id, conversationId));
  });
}

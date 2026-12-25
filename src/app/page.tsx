import { cookies } from "next/headers";
import { connection } from "next/server";
import { Suspense } from "react";
import { getDb } from "@/db/client";
import { toChatItems } from "@/genie/history";
import { SESSION_COOKIE } from "@/server/http";
import { publicProfile, userFromToken } from "@/services/accounts";
import { viewCart } from "@/services/cart";
import { cuisinesFor } from "@/services/catalogue";
import { openChat } from "@/services/chat";
import { listOrders } from "@/services/orders";
import { getWeather } from "@/services/weather";
import { GenieApp } from "@/ui/genie-app";
import { Loading } from "@/ui/loading";
import { Welcome } from "@/ui/welcome";

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <Home />
    </Suspense>
  );
}

async function Home() {
  await connection(); // Orders depend on the clock, so nothing here can be prepared ahead of a visit.
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return <Welcome />;
  const db = getDb();
  const user = await userFromToken(db, token, new Date(), "session");
  if (!user) return <Welcome />;
  const [cart, orders, messages, cuisines, weather] = await Promise.all([viewCart(db, user.id), listOrders(db, user.id), openChat(db, user.id), cuisinesFor(db, user), getWeather(user.city)]);
  return <GenieApp profile={publicProfile(user)} cart={cart} orders={orders} items={toChatItems(messages)} cuisines={cuisines} weather={weather} />;
}

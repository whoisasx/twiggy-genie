import { config } from "dotenv";
config({ path: ".env.local", quiet: true });

async function main() {
  const { getDb } = await import("../src/db/client");
  const { seed } = await import("../src/db/seed");
  const counts = await seed(getDb());
  console.log(`Loaded ${counts.restaurants} restaurants and ${counts.dishes} dishes.`);
}

main().then(() => process.exit(0), (error) => {
  console.error(error);
  process.exit(1);
});

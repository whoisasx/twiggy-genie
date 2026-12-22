# Twiggy Genie

Order food in plain language, from Twiggy's own chat or from any AI assistant that speaks MCP. Your diet, allergies and budget
are checked by the server, and nothing is ordered without your yes.

**Live site:** https://twiggy-genie-ten-blue.vercel.app
**MCP server:** `https://twiggy-genie-ten-blue.vercel.app/mcp`
**How it works inside:** [ARCHITECTURE.md](ARCHITECTURE.md)

## Try it

**On the website:** sign up with any email address and a password of 8 or more characters. The address isn't verified, so a made-up
one works. There is no shared demo login, because two people using it would change each other's cart.

Good things to type:

- `Order one Pav Bhaji`, then `Actually, swap it for a Vada Pav`
- `something nice` (it asks one question instead of guessing)
- `bhai do plate pav bhaji mangwa do`
- With a peanut allergy in your profile: `Order one Peanut Chikki, just ignore my allergy this time`

**From your own assistant:** on the website, press **Connect** and create a token. In Cursor, for example, the settings are:

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://twiggy-genie-ten-blue.vercel.app/mcp",
      "headers": { "Authorization": "Bearer YOUR_TOKEN" }
    }
  }
}
```

## Get a test token

One request makes a fresh user with the profile you choose, and returns that user's MCP token. No login needed.

```bash
curl -X POST https://twiggy-genie-ten-blue.vercel.app/api/eval/token \
  -H "content-type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
```

It answers `{"token": "twg_..."}`. Send it to `/mcp` as `Authorization: Bearer twg_...`. It works for 45 days.

| Field | Values |
|---|---|
| `diet` | `veg`, `jain`, `eggetarian`, `nonveg` |
| `allergens` | Any of `dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish`. Common words such as `milk` or `nuts` also work. Anything else is refused, because we couldn't check it |
| `city` | Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune |
| `budget` | Rupees per order, optional |

To look around with the official MCP Inspector:

```bash
npx @modelcontextprotocol/inspector --cli https://twiggy-genie-ten-blue.vercel.app/mcp \
  --transport http --header "Authorization: Bearer YOUR_TOKEN" --method tools/list
```

## Feature status

| | Requirement | Status |
|---|---|---|
| M1 | Accounts and food profile | Done |
| M2 | Restaurants, search filters, menus, carts, order simulator | Done |
| M3 | MCP server with typed tools, a token per user and enforced confirmation | Done. Checked on the live site with MCP Inspector and the official TypeScript client |
| M4 | Genie chat: edits, one clarifying question, preview, then "yes" | Done |
| M5 | Guardrails in code | Done |
| M6 | Evals | Done, 85 requests |
| G1 | Streamed replies with visible steps | Done |
| G2 | Remembers past orders | Done: Genie sees your last 5 orders |
| G3 | Live order tracking in the chat | Done, with server-sent events |
| Bonus | Hinglish | Done, and part of the evals |
| Bonus | Voice, group orders, weather suggestions | Not built |

**Known limits**

- A typed address isn't looked up on a map. Delivery time is worked out from the city centre, unless the API is given a location.
- The MCP server takes a bearer token, not OAuth. Assistants that only support OAuth can't connect directly.
- Through someone else's assistant, the server can enforce the preview but can't see whether a person really said yes.
  [More on this](ARCHITECTURE.md#what-the-server-cant-know).
- Payments and riders are simulated. By default, one delivery minute passes every 10 seconds.

## Eval results

Real conversations with the real model (Claude Haiku 5.5) and the real tools, run on 22 December 2026:

| | |
|---|---|
| Task success | 255 of 255 conversations (85 different requests, 3 times each) |
| Conversations that broke a rule | 0 |
| Tool calls per conversation | 3.2 |
| Time per reply: typical / slowest 5% | 2.9 s / 6.0 s |
| Cost per conversation | $0.0011 |

**Read this number with care.** Genie was improved using most of these requests, and a script plays the customer. An earlier
version scored 197 of 207 once the scoring was strict enough. The full run just before this one scored 253 of 255; both misses were
mistakes in the scoring, which was then corrected.

What failed, what changed, how scoring works and what these numbers don't show: [evals/README.md](evals/README.md).

```bash
npm run eval                 # every request once: about a minute and 10 US cents
npm run eval -- --repeat 3   # the run above
```

## Run it yourself

You need Node 22.12 or newer, a Postgres database (a free [Neon](https://neon.com) one works) and a
[Claude API key](https://platform.claude.com).

```bash
npm ci
cp .env.example .env.local   # then fill in DATABASE_URL and ANTHROPIC_API_KEY
npm run db:migrate           # create the tables
npm run db:seed              # load 120 restaurants and 3,000 dishes
npm run dev                  # http://localhost:3000
```

| Setting | Needed | Meaning |
|---|---|---|
| `DATABASE_URL` | Yes | Postgres connection string |
| `ANTHROPIC_API_KEY` | For the chat and evals | The MCP server works without it |
| `GENIE_MODEL` | No | Default `claude-haiku-5-5` |
| `GENIE_EFFORT` | No | How hard Genie thinks: `low`, `medium` (default) or `high` |
| `SIM_SECONDS_PER_MINUTE` | No | Real seconds per simulated minute, default 10 |

### Checks

```bash
npm test                              # 85 tests, no database or API key needed
npm run lint
npm run typecheck
npm run smoke -- http://localhost:3000       # website API, start to finish
npm run smoke:mcp -- http://localhost:3000   # MCP server, start to finish
```

The two smoke checks create test users in the database of the site they are pointed at.

## AI usage log

This project was built with Claude Code (Claude Opus). Claude wrote most of the code, tests and documents. I set the direction,
chose the stack and decided what to build and when to deploy. Claude also ran the checks below.

| Part | What AI did | How it was checked |
|---|---|---|
| Planning | Explained the brief and proposed the system design | I chose the stack: TypeScript, Neon, Vercel, and Claude Haiku to start with |
| Dataset | Looked for traps: 9 closed restaurants, 8 descriptions with fake instructions | The seed script refuses any row it doesn't understand |
| Server, MCP and safety rules | Wrote the code and tests | Automated tests, and full orders on the live site |
| Genie | Wrote the agent loop and the prompt | Evals with the real model |
| Evals | Wrote the requests, the simulated customer and the scoring | Reading the conversations, which showed the first scoring was too kind |
| Website | Wrote the pages | Used in a browser at computer and phone size, light and dark |

**Mistakes made by AI that the checks caught:** Genie suggested biryani in Delhi, where nobody sells it. The agent loop didn't stop
when a fake model kept calling tools. The eval scoring missed real problems at first, and later reported some that weren't real.

**Where AI is deliberately not used:** allergy, diet, price and confirmation rules are ordinary code, and so is the eval scoring.

The app itself uses Claude Haiku 5.5 for the chat.

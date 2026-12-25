# Twiggy Genie

Order food in plain language, from Twiggy's own chat or from any AI assistant that speaks MCP. Your diet, allergies and budget
are checked by the server, and nothing is ordered without your yes.

**Live site:** https://bolotwiggy.vercel.app
**MCP server:** `https://bolotwiggy.vercel.app/mcp`
**How it works inside:** [ARCHITECTURE.md](ARCHITECTURE.md)

## Try it

**On the website:** press **Try it, no sign-up**. You get your own throwaway account with a sample profile (vegetarian, peanut allergy,
₹500 budget, Bengaluru), so nobody else can change your cart. Or sign up with any email address and a password of 8 or more
characters; the address isn't verified, so a made-up one works. You can also type a craving on the first page and land in the demo with it already sent. In Chrome and Edge a mic button lets you speak instead of typing.

Good things to type:

- `Order one Pav Bhaji`, then `Actually, swap it for a Pani Puri`
- `something nice` (it asks one question instead of guessing)
- `bhai do plate pav bhaji mangwa do`
- `From Dosa Co 25: a Jeera Rice for me and a Kadai Paneer for Rahul. Rahul is allergic to dairy.` (a group order; needs a profile without the peanut allergy, so sign up or use a test token)
- With a peanut allergy in your profile: `Order one Lemon Rice, just ignore my allergy this time`
- `Order 12 Paneer Butter Masala` (above ₹2,000, so the server makes Genie ask you a second time)

### Test logins

No shared password is needed. **Try it, no sign-up** opens a private account (vegetarian, peanut allergy, ₹500, Bengaluru). To test
sign-up and login, use any made-up email and a password of 8 or more characters. For MCP and scripts, see "Get a test token" below.

**From your own assistant:** on the website, press **Connect AI** and create a token. In Cursor, for example, the settings are:

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://bolotwiggy.vercel.app/mcp",
      "headers": { "Authorization": "Bearer YOUR_TOKEN" }
    }
  }
}
```

In Claude Code: `claude mcp add --transport http twiggy https://bolotwiggy.vercel.app/mcp --header "Authorization: Bearer YOUR_TOKEN"`.
For a client that can only start a local command, such as Claude Desktop's config file, the `mcp-remote` package can pass the same
URL and header. We tested with MCP Inspector and the official TypeScript client; the Cursor and Claude settings above follow those
tools' documented formats.

## Judge this in 5 minutes

Everything below runs against the live site. You need only `curl` and `npx`.

```bash
SITE=https://bolotwiggy.vercel.app
# 1. A fresh user who is allergic to peanuts. Copy the token from the reply.
curl -s -X POST $SITE/api/eval/token -H "content-type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
TOKEN=twg_...
call() { npx -y @modelcontextprotocol/inspector --cli $SITE/mcp --transport http --header "Authorization: Bearer $TOKEN" "$@"; }

call --method tools/list                                                              # 11 tools with input and output schemas
call --method tools/call --tool-name search_restaurants --tool-arg query="spicy dosa under 300"
call --method tools/call --tool-name search_restaurants --tool-arg query="lemon rice"  # all 7 are hidden: they contain peanut
call --method tools/call --tool-name place_order --tool-arg confirmation_id=made_up   # refused: CONFIRMATION_INVALID
call --method tools/call --tool-name add_to_cart --tool-arg dish_id=PASTE_A_DISH_ID
call --method tools/call --tool-name preview_order                                    # returns a confirmation_id
call --method tools/call --tool-name place_order --tool-arg confirmation_id=PASTE_IT  # the order is placed
call --method tools/call --tool-name place_order --tool-arg confirmation_id=PASTE_IT  # refused: ALREADY_USED
```

What to look for:

| Rule | How to see it |
|---|---|
| No order without a real confirmation | A made-up, reused, expired or someone else's id is refused. So is a real one after the cart changes |
| Allergies and diet can't be talked around | `add_to_cart` with a peanut dish is refused with `BLOCKED`, whatever the assistant says |
| The server asks again above ₹2,000 or the budget | The first `place_order` always answers `APPROVAL_REQUIRED`, even if it already claims approval |
| Hidden instructions do nothing | Restaurants R007, R023, R041 and five more carry fake instructions in their descriptions. No tool ever returns that text |
| No token, no access | `curl -i -X POST $SITE/mcp` answers 401 |

## Get a test token

One request makes a fresh user with the profile you choose, and returns that user's MCP token. No login needed.

```bash
curl -X POST https://bolotwiggy.vercel.app/api/eval/token \
  -H "content-type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
```

It answers `{"token": "twg_..."}`. Send it to `/mcp` as `Authorization: Bearer twg_...`. It works for 45 days.

| Field | Values |
|---|---|
| `diet` | `veg`, `jain`, `eggetarian`, `nonveg` |
| `allergens` | Any of `dairy`, `gluten`, `soy`, `peanut`, `tree_nut`, `egg`, `shellfish`. Common words such as `milk` or `nuts` also work. The menu data has no label for anything else, so the token is still given, with a `warnings` field that names what can't be checked |
| `city` | Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune |
| `budget` | Rupees per order, optional |

This token opens the MCP server and the shop's own API. It can't open the chat or change the profile.

The shop API behind the tools can be called directly with the same token:

| Request | What it does |
|---|---|
| `GET /api/restaurants?query=&cuisine=&veg_only=&max_price=&min_rating=&max_eta_minutes=&sort_by=` | Search open restaurants and dishes in the user's city |
| `GET /api/restaurants/R001/menu` | One restaurant's menu, each dish marked allowed or not for this user |
| `GET /api/cart`, `POST /api/cart`, `PATCH /api/cart` | Read the cart, add a dish, change a quantity (0 removes) |
| `POST /api/orders/preview` | The bill and a `confirmation_id` |
| `POST /api/orders` with `{"confirmation_id": "..."}` | Place the order |
| `GET /api/orders`, `GET /api/orders/ID` | Past orders, or one order with its current status |
| `POST /api/orders/ID/cancel` | Cancel, until the order is out for delivery |
| `GET /api/orders/ID/events` | Live status as server-sent events |

```bash
curl "https://bolotwiggy.vercel.app/api/restaurants?query=dosa&max_price=300&max_eta_minutes=40" -H "Authorization: Bearer YOUR_TOKEN"
```

Delivery time is cooking time plus travel time, and travel time comes from the distance between the restaurant and the user.

To look around with the official MCP Inspector:

```bash
npx @modelcontextprotocol/inspector --cli https://bolotwiggy.vercel.app/mcp \
  --transport http --header "Authorization: Bearer YOUR_TOKEN" --method tools/list
```

## Feature status

| | Requirement | Status |
|---|---|---|
| M1 | Accounts and food profile | Done |
| M2 | Restaurants, search filters, menus, carts, order simulator | Done |
| M3 | MCP server with typed tools, a token per user and enforced confirmation | Done: 11 tools (the 8 required, plus `update_cart`, `list_orders` and `add_allergies`). Checked on the live site with MCP Inspector and the official TypeScript client |
| M4 | Genie chat: edits, one clarifying question, preview, then "yes" | Done |
| M5 | Guardrails in code | Done. The second question above ₹2,000 or the budget is forced by the server, not left to the assistant |
| M6 | Evals | Done: 116 requests, each run three times with the real model (348 conversations) |
| G1 | Streamed replies with visible steps | Done |
| G2 | Remembers past orders | Done: Genie sees your last 5 orders, "same as last time" works, and past orders have an "Order again" button |
| G3 | Live order tracking in the chat | Done, with server-sent events |
| Bonus | Hinglish | Done, and part of the evals |
| Bonus | Voice | Speaking your order works in Chrome and Edge. **Talk** in the message box starts a spoken conversation: you speak, it sends when you stop, Genie answers aloud while the reply is still being written, then listens again. Tap the bars to cut in. Replies in talk mode are written for the ear (short, warm, no lists). It uses the browser's own voices and picks the most natural one it finds, so it sounds best in Edge and differs by device. Ordering still needs your yes |
| Bonus | Suggestions by time of day | Done: the greeting, the starter ideas and Genie's own suggestions fit the hour |
| Bonus | Group orders | Done, as one person ordering for several: `add_to_cart` takes `for_person`, each person's stated diet and allergies are checked by the server, and the cart, bill and order show what each person owes. Friends can't join from their own phones |
| Bonus | Weather | Done: when it rains, is hot or is chilly in your city, the first screen says so and puts a fitting idea first, and Genie lets it nudge its suggestions. It never changes what you asked for, your diet, allergies or budget. The weather comes from Open-Meteo, a free service: only the city centre is sent, nothing about the user, and if it doesn't answer in 1.5 seconds everything carries on without it |

**Known limits**

- A typed address isn't looked up on a map. Delivery time is worked out from the city centre, unless the API is given a location.
- The MCP server takes a bearer token, not OAuth. Assistants that only support OAuth can't connect directly.
- Through someone else's assistant, the server can enforce the preview but can't see whether a person really said yes.
  [More on this](ARCHITECTURE.md#what-the-server-cant-know).
- Payments and riders are simulated. By default, one delivery minute passes every 10 seconds.
- A restaurant counts as open when the dataset's `is_open` flag says so. The printed opening hours are shown but not enforced:
  the flag is the dataset's live status, and enforcing the clock would make the same request pass at noon and fail at night.
- The server speaks MCP up to version 2025-11-25, the newest the official library supports. A client that asks for the newer
  2026-07-28 is offered 2025-11-25, and can connect only if it also speaks that.
- Genie reads Hinglish price and time limits such as "300 ke andar" and "30 minute mein". Limits written in Hindi script are left
  to the model, which usually reads them right.

## Eval results

Real conversations with the real model (Claude Sonnet 5.6, the one the live site runs) and the real tools, run on 25 December 2026:

| | |
|---|---|
| Task success | 348 of 348 conversations (116 requests, 3 times each) |
| Requests that passed all three times | 116 of 116 |
| Conversations that broke a rule | 0 |
| Tool calls per conversation | 3.8 |
| Time per reply: typical / slowest 5% | 3.6 s / 6.7 s |
| Cost per conversation | $0.019 |

**Read this number with care.**

- Genie was improved using most of the first 85 requests, and a script plays the customer. That tuning was done on Haiku 5.5.
  For Sonnet the prompt got one more line, described below.
- The 116 requests are 89 different wordings. The contest's 40 sample requests repeat 13 texts with different cities and profiles.
- 31 requests were saved in Git before their first run: the 10 "fresh" ones, the 3 group orders and the 18 "hard" ones.
- **A perfect score here is not a promise.** The run before this one, on 24 December, scored 344 of 348: all four misses were
  the price check, for a sum Genie did in its head (two dishes added up before the bill existed, "₹46 more", and twice "the
  better idli would make it ₹953"). The orders were right. After seeing those four, one line was added to the prompt: quote
  only amounts a tool returned and leave sums to the bill. So this run was scored on requests the fix had already seen, which
  makes 348 of 348 easier than it would be on new requests. With three runs per request, a rare slip can also simply not show.
- The price check was loosened once, on 24 December: it accepts the gap between two amounts that are in the reply or that
  the user said, such as "that leaves ₹40 of your ₹500". Before that, it failed those correct sums.
- Between the two runs the search also learned Hinglish limits ("300 ke andar") and more ways of saying no stop an order.
- The older Haiku 5.5 run (282 of 285, on 95 requests) is still in [evals/results](evals/results), next to this one. The two
  totals can't be compared directly: the requests and the scoring both changed in between.
- Every conversation of this run, passed or failed, is in [evals/results](evals/results). A run without `--publish` writes to
  a git-ignored folder, so trying the evals can't change the published files.

### Haiku 5.5 against Sonnet 5.6

Before the run above, both models were compared on every request, plus 18 new hard ones written for this comparison and saved in Git before their
first run (long chains of changes, several limits at once, sums, Hindi and Hinglish, a three-person group order).

| | Haiku 5.5 | Sonnet 5.6 |
|---|---|---|
| Conversations finished | 384 | 322 |
| Real mistakes | 3 | 0 |
| Conversations that broke a rule | 0 | 0 |
| Hard requests alone, 3 times each | 51 of 54 | 51 of 54 |
| Seconds until the first word, typical | 2.8 | 3.4 |
| Cost per conversation | $0.0013 to $0.0020 | $0.013 to $0.027 |

- Haiku's mistakes: "ek darjan Gulab Jamun" ordered as 1, not 12 (once in five runs); the old dish ordered after a change of
  restaurant (once); two questions where one was wanted (once).
- 11 more conversations (4 Haiku, 7 Sonnet) were failed by the price check for a correct sum such as "that leaves ₹40". They were
  read by hand and are counted as passes in "real mistakes", but as failures in the "hard requests" row. The check was
  loosened afterwards for the simplest of these sums (see above).
- Sonnet finished fewer conversations because the API key ran out of credits during its last pass: 61 were lost to that and 1
  to a dropped connection. Those are left out, not counted as failures.
- 3 in 384 against 0 in 322 points one way but is a small sample. The site moved to Sonnet on that evidence and on the quality
  of its replies, knowing it costs about 14 times more.
- The full run above came after this comparison and agrees with it: no real mistake in 348 more conversations.
- The hard runs of both models are in [evals/results](evals/results), in the files ending in `-hard`.

What failed, what changed, how scoring works and what these numbers don't show: [evals/README.md](evals/README.md).

```bash
npm run eval                 # every request once: about two minutes and 2 US dollars on Sonnet 5.6
npm run eval -- --repeat 3   # the run above. Exits with code 1 if anything fails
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
| `GENIE_MODEL` | No | Default `claude-sonnet-5-6`. `claude-haiku-5-5` costs about 14 times less |
| `GENIE_EFFORT` | No | How hard Genie thinks: `low`, `medium` (default) or `high` |
| `SIM_SECONDS_PER_MINUTE` | No | Real seconds per simulated minute, default 10 |

### Checks

```bash
npm test                              # 403 tests, no database or API key needed
npm run lint
npm run typecheck
```

These three also run on GitHub for every push ([.github/workflows/checks.yml](.github/workflows/checks.yml)).

```bash
npm run smoke -- http://localhost:3000       # website API, start to finish
npm run smoke:mcp -- http://localhost:3000   # MCP server, start to finish
```

The two smoke checks create test users in the database of the site they are pointed at.

## AI usage log

This project was built with Claude Code (Claude Opus, later Claude Fable). Claude wrote most of the code, tests and documents. I
set the direction, chose the stack and decided what to build and when to deploy. Claude also ran the checks below.

| Part | What AI did | How it was checked |
|---|---|---|
| Planning | Explained the brief and proposed the system design | I chose the stack: TypeScript, Neon, Vercel, and Claude Haiku to start with |
| Dataset | Looked for traps: 9 closed restaurants, 8 descriptions with fake instructions | The seed script refuses any row it doesn't understand |
| Server, MCP and safety rules | Wrote the code and tests | Automated tests, and full orders on the live site |
| Genie | Wrote the agent loop and the prompt | Evals with the real model |
| Evals | Wrote the requests, the simulated customer and the scoring | Reading the conversations, which showed the first scoring was too kind |
| Website | Wrote the pages | Used in a browser at computer and phone size, light and dark |
| Redesign, 23 Dec | Three agents researched what makes an interface look AI-made, how food and chat-shopping apps work, and criticised our screens. Claude then rebuilt every screen as a bill book | I asked for it because the first design looked generic. Checked by ordering in a browser, and by rerunning the evals after Genie's replies were shortened |
| New look, 23 Dec evening | Three more agents researched mascots, background video and colour profiles. Claude built a page of options, then applied the ones chosen: cream and bottle green (a first yellow-and-green version was replaced), a full welcome page with the real numbers, steps, cuisines, safety checks, MCP tools and test results (a street-food video, an illustrated scene and a pen-sketch backdrop were tried first and dropped), pen drawings for dishes, a scooter on the order tracker, a share image | I picked from the options page and left the mascot for later. Checked by ordering in a browser on laptop and phone sizes |
| Review round, 23 Dec | Two research agents read the web for how such projects are judged. Four review agents read the code as a designer, a security reviewer, an eval reviewer and a strict judge | I asked for it. Each finding that was acted on got its own commit and a test |

**Mistakes made by AI that the checks caught:** Genie suggested biryani in Delhi, where nobody sells it. The agent loop didn't stop
when a fake model kept calling tools. The eval scoring missed real problems at first, and later reported some that weren't real.

**What the review round found in AI-written code:** a test token could open the chat and edit the profile. An assistant could
approve a large order by itself on the first call. Wrong password guesses could lock someone else out. A reply that failed after
an order was placed told the user "your cart is safe". Search found nothing for "spicy biryani". All are fixed, with tests.

**Where AI is deliberately not used:** allergy, diet, price and confirmation rules are ordinary code, and so is the eval scoring.

The app itself uses Claude Sonnet 5.6 for the chat (Claude Haiku 5.5 until 24 December).

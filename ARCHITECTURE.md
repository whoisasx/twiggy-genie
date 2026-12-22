# Architecture

The main idea: **the AI suggests, the server decides.** Every rule that could hurt someone or cost them money is ordinary code
that runs on every request, whichever assistant is asking.

## Overview

```mermaid
flowchart TB
  web["Website<br/>chat, cart, order tracking"]
  other["Other assistants<br/>Cursor, MCP Inspector"]
  subgraph app["One Next.js app on Vercel"]
    api["Web API<br/>/api/*"]
    genie["Genie<br/>agent loop"]
    mcp["MCP server<br/>10 tools"]
    services["Services<br/>accounts, search, cart, orders"]
    rules["Rules<br/>diet, allergens, budget, confirmation"]
  end
  claude["Claude API"]
  db[("Postgres on Neon")]
  web -->|login cookie| api
  api -->|chat messages| genie
  api -->|everything else| services
  other -->|bearer token, /mcp| mcp
  genie <--> claude
  genie -->|MCP, in memory| mcp
  mcp --> services
  services --> rules
  services --> db
```

Genie is an MCP client like any other. It uses the same server and tools as an outside assistant, only without the trip over the
internet. So there is one set of tools and one set of rules, and the two can't drift apart.

| Folder | What is in it |
|---|---|
| `src/domain` | The rules, as plain functions with no database or network |
| `src/services` | What the app can do: accounts, search, cart, orders, chat history, limits |
| `src/mcp` | The tools, their input and output types, and the server |
| `src/genie` | The agent loop, prompt, and the events shown in the chat |
| `src/app` | Pages and web addresses. Each one is thin: check the user, call a service |
| `src/ui` | The website's components |
| `src/db` | Tables and dataset loading |
| `evals` | Test conversations and scoring |

## How an order happens

```mermaid
sequenceDiagram
  actor U as User
  participant G as Genie
  participant S as MCP server
  participant D as Database
  U->>G: Order two Pav Bhaji
  G->>S: search_restaurants, add_to_cart
  S->>S: Check diet, allergens, open, city
  S->>D: Save the cart
  G->>S: preview_order
  S->>D: Save a confirmation id for exactly this cart
  S-->>G: Summary and confirmation id
  G-->>U: Items, total, address, time. Place it?
  U->>G: Yes
  G->>S: place_order with the id
  S->>S: Check the id and every rule again
  S->>D: Save the order and use up the id
  S-->>U: Live status in the chat
```

### Why the confirmation is enforced in code

A prompt is a request, and a model can misread it or be tricked. So `place_order` can't work without a confirmation id that:

- came from `preview_order` and is too long and random to guess
- belongs to this user
- is less than 10 minutes old and is the newest one
- has never been used. The database also refuses a second order for the same id
- matches a fingerprint of the cart: dishes, quantities, prices and address. Any change makes it useless

All of this happens in one database transaction that locks the user's cart, so two requests at the same moment can't order twice.

Genie has one more check. If the model previews and tries to order in the same turn, the code stops it, because the user
hasn't seen that preview yet.

### What the server can't know

An outside assistant could call `preview_order` and `place_order` one after the other without showing the user anything. The server
can't see that conversation. It marks `place_order` as an important action so that the assistant can show its own approval step, and
allergies, diet and the city always hold. The budget and ₹2,000 approvals also depend on the assistant honestly passing on the user's answer.

## Guardrails

| Risk | What the code does |
|---|---|
| Allergen or wrong diet | Hidden from search, refused by `add_to_cart`, checked again at preview and order. Nobody can approve an exception |
| An allergy we have no data for, such as kiwi | Refused with a message. Ignoring it silently would feel safe and not be |
| An allergy mentioned in chat | Saved to the profile by `add_allergies`. This tool can add but never remove |
| Profile changed after the cart was filled | The cart is checked against the current profile each time |
| Closed restaurant or another city | Refused when adding and again when ordering |
| Over budget, or above ₹2,000 | Needs a separate, explicit approval for each |
| Instructions hidden in restaurant descriptions | The AI never receives the original text, only a line made from the cuisine and city |
| The AI changing the delivery address | No tool can do it. The address comes from the profile |
| One user reaching another's data | The user comes from the token, never from tool input. Someone else's order looks like one that doesn't exist |

## Genie

A loop: send the conversation to Claude, run the tools it asks for, return the results, repeat until it answers. It stops after 12
model calls.

- **Asking or acting:** Genie acts when a message gives it something to search for (a dish, cuisine, price, time or diet). It asks
  one short question when there is nothing to search for, or when the message could mean clearly different things. This judgment
  is the model's, guided by the prompt and measured by the evals.
- **Fresh facts with each message:** time, profile, cart, last 5 orders and the cuisines open in the city. The cart can also change on
  screen, so the chat history alone isn't reliable.
- **Low cost:** the fixed instructions come first and history is only added to, so Claude can reuse its cached work.
- **History:** a reply is saved in one go when it is complete. A broken reply leaves no half-finished tool call behind.
- **One reply at a time:** a second message during an answer is refused. The lock expires by itself if the server dies.

## Data model

```mermaid
erDiagram
  users ||--o{ access_tokens : "logs in with"
  users ||--o| carts : has
  users ||--o{ confirmations : previews
  users ||--o{ orders : places
  users ||--o{ conversations : has
  conversations ||--o{ chat_messages : contains
  restaurants ||--o{ dishes : serves
  restaurants |o--o{ carts : "is chosen in"
  restaurants ||--o{ orders : receives
  carts ||--o{ cart_items : contains
  dishes ||--o{ cart_items : "is in"
  confirmations ||--o| orders : "allows one"
  orders ||--o{ order_items : contains
  dishes ||--o{ order_items : "is in"
```

`rate_limits` stands alone and counts recent tries. Details worth knowing:

- **Passwords and tokens** are stored only as hashes (scrypt for passwords, SHA-256 for random tokens).
- **Order items copy the name and price**, so an old order stays correct when a menu changes.
- **Order status isn't stored.** It is worked out from the time the order was placed.
- **Prices are whole rupees**, so there are no rounding errors.
- **Dataset ids are kept** (`R001`, `D0001`), because the contest's tests use them.

## Trade-offs

| Choice | Why | What it costs |
|---|---|---|
| One app for website, API, MCP and agent | One deployment, and shared rules by design | They can't be scaled separately |
| Genie calls the MCP server in memory | Same behaviour as outside clients, no network delay | Doesn't exercise the real connection, so `smoke:mcp` does |
| Order status from the clock, no background job | Always correct after a restart, nothing to keep running | A real kitchen would need stored status events |
| Tracking checks the database every 4 seconds per open order | Simple, works on Vercel | With many users, database notifications would be better |
| Search loads one city's 500 dishes and filters in code | Reuses the tested safety rules, and fast at this size | A much larger menu needs filtering in the database |
| Bearer tokens instead of OAuth | The contest requires them, and they are easy to test | Assistants that only support OAuth can't connect |
| Limits counted in Postgres | Copies of the app don't share memory | One extra write per limited request |
| Restaurant's `is_open` flag decides, not its opening hours | The dataset gives it as the live status | Printed hours can disagree with it |
| Own agent loop, no framework | Short, and every step can be explained and tested | We maintain it |
| Claude Haiku 5.5 | About a tenth of a US cent per conversation and good eval results | Bigger models haven't been compared |

## Limits against abuse

| What | Limit |
|---|---|
| Chat | 150 messages per person per day, 3,000 for the whole site |
| MCP | 300 requests per user per minute |
| Logins | 10 per email and 60 per network address in 15 minutes |
| Sign-ups | 20 per network address per hour |
| Test tokens | 500 per network address per hour |

Requests that use the login cookie are refused when they come from another website. The MCP server ignores cookies completely.

# CYNOVA

Company website for CYNOVA: *Smart Systems. Real Growth.*

## What's inside

| Part | URL | What it does |
|---|---|---|
| Front page | `/` | Landing page with services, process, payment options and the project inquiry form |
| Client portal | `/portal` | Clients sign in with their project reference and access code to chat with the team, see their payment schedule, and send payment notices |
| Admin | `/admin` | Visitor stats, inquiries, messaging, payment plans (full or monthly installments), payment confirmation |

## Run it

Requires **Node.js 22.13+**. Settings are read from a `.env` file in the project folder (not committed).

```bash
npm install
npm start
```

Open http://localhost:3000. The admin side is at http://localhost:3000/admin.

**Default admin login:** `admin@cynova.com` / `Cynova@2026`. Change it under **Admin > Settings** after you sign in.

To use your own credentials on first run, set them before the database is created:

```bash
ADMIN_EMAIL=you@company.com ADMIN_PASSWORD=strong-pass npm start
```

### Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `CURRENCY` | `PHP` | ISO currency code used to display amounts (e.g. `USD`) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | see above | First admin account (used only when no admin exists yet) |
| `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` | not set | Turso database. When not set, a local file `data/cynova.db` is used |
| `COMPANY_ADDRESS`, `COMPANY_EMAIL`, `COMPANY_PHONE`, `COMPANY_WEBSITE`, `COMPANY_TIN` | not set | Business details printed on payment receipts (each line is shown only if set) |
| `TZ_OFFSET_HOURS` | `8` | Business time zone offset from UTC (8 = Philippine time). Used for timestamps, due dates and stats |

## How the flow works

1. A client fills in the contact form and gets a **project reference** (e.g. `CYN-7K2QPM`) and an **access code**.
2. The inquiry shows up in **Admin > Inquiries**, and the client's message starts the conversation.
3. Admin and client chat through **Admin > Messages** and the **client portal**. Both sides refresh every few seconds.
4. When the price is agreed, the admin opens the inquiry and clicks **New plan**:
   - **Full payment**: one payment due on the start date.
   - **Monthly installments**: 2 to 60 months, with an optional down payment. The schedule is generated automatically.
5. Payments are recorded in either of two ways:
   - The admin records a payment they received (cash, bank, GCash and so on). It's confirmed immediately.
   - The client sends a **payment notice** from the portal. It stays *pending* until the admin confirms or rejects it under **Admin > Payments**.
6. Installments are marked paid, partial or overdue automatically, and the client sees every update in their portal.

## Data

With `TURSO_DATABASE_URL` set, everything is stored in that Turso database, and the tables are created automatically on first start. Back it up from the Turso dashboard.

Without it (local development), data goes to `data/cynova.db`. To start fresh locally, delete the `data/` folder.

## Deploying to Vercel

1. Push the project to a GitHub repository and import it on vercel.com. No build settings are needed: Vercel detects the Express app in `server.js`, and `public/` is served from its CDN (`vercel.json` enables clean URLs such as `/portal`).
2. Under **Settings > Environment Variables**, add `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` and optionally `CURRENCY`. Set the admin variables **before the first visit**, because the first admin account is created on the first request.
3. Deploy. HTTPS is automatic, and the admin cookie is marked `Secure`.

## Notes

- The site doesn't move money itself. Payments happen outside it (bank, e-wallet, cash) and are tracked here. An online payment gateway such as PayMongo, Stripe or PayPal can be added later.
- The login lockout after repeated failed attempts is kept in memory, so on Vercel it applies per server instance. Use a strong admin password.

# ReelForge

An AI image and video studio. ReelForge doesn't train models; it runs existing ones through fal.ai, and it is built so that money can't leak: every credit is accounted for before anything is generated.

**Status: Phase 2 of 9, Credit bank.** Accounts and the credit ledger work. Payments and generation come next.

## Run it on your computer

You need Node.js 24 or newer, and Docker Desktop running.

1. Install the packages: `npm install`
2. Start the local database: `npm run db:start` (the first time downloads a few GB)
3. Copy `.env.example` to `.env`
4. Run `npx supabase status` and copy the publishable key into `.env`
5. Start the app: `npm run dev`, then open http://localhost:3000

| Local page | What it's for |
|---|---|
| http://localhost:3000 | The app |
| http://localhost:54324 | Test inbox. Every email the app sends lands here, not in real inboxes |
| http://localhost:54323 | Supabase Studio, for looking inside the database |

Stop the database with `npm run db:stop`. Your local data is kept.

## Check it

| Command | What it checks |
|---|---|
| `npm run lint` | Common mistakes |
| `npm run typecheck` | TypeScript types |
| `npm run test:unit` | Form rules, settings and the credit history |
| `npm run test:db` | Credits, race conditions, database security and email verification (needs the database running) |

GitHub runs all of these on every push.

## How credits stay safe

There is no stored balance. Every credit movement is a row in `credit_ledger`, and a balance is the sum of those rows.

| Event | Rows written | Balance |
|---|---|---|
| Buy 100 | purchase +100 | 100 |
| Start a 30-credit generation | reserve -30 | 70 |
| It succeeds | release +30, charge -30 | 70 |
| or it fails | release +30 | 100 |

- **Append-only:** the database refuses to change or delete ledger rows.
- **No double spending:** each function locks the user's account first, so two requests for one user take turns.
- **No double counting:** each event has a unique key, so a repeated webhook does nothing.
- **Server only:** users can read their own rows, but only the server can move credits.

After pulling new code, run `npx supabase migration up` to update your local database.

## Where things are

| Folder | Contents |
|---|---|
| `src/app` | Pages |
| `src/actions` | Server code that runs when a form is sent |
| `src/lib` | Shared logic: login checks, validation, database client |
| `src/components` | Reusable pieces of the interface |
| `supabase/migrations` | The database, as a series of changes |
| `tests` | Automated tests |

## Before going live

- Supabase's built-in email sends only a couple of messages an hour. Connect a real email provider.
- In the hosted Supabase project, turn on **Confirm email** and **Confirm phone**. Without both, sign-up reveals which emails have accounts.
- Copy the other auth settings from `supabase/config.jsonc` and both email templates.
- Sign-ups reach Supabase from our server, so its per-visitor limits see one address for everyone. Forward the visitor's address and add a CAPTCHA.

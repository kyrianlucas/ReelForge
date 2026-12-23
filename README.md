# ReelForge

An AI image and video studio. ReelForge doesn't train models; it runs existing ones through fal.ai, and it is built so that money can't leak: every credit is accounted for before anything is generated.

**Status: Phase 4 of 9, Safe generation.** Accounts, credits, Stripe payments (test mode) and the generation flow work, using a pretend fal.ai. Spending limits come next, and then the real fal.ai.

## Run it on your computer

You need Node.js 24 or newer, and Docker Desktop running.

1. Install the packages: `npm install`
2. Start the local database: `npm run db:start` (the first time downloads a few GB)
3. Copy `.env.example` to `.env`
4. Run `npx supabase status` and copy the publishable and secret keys into `.env`
5. In `.env`, set `CRON_SECRET` to any random text of 32 characters or more
6. Start the pretend fal.ai in its own terminal: `npm run fal:fake`
7. Start the app: `npm run dev`, then open http://localhost:3000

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
| `npm run test:unit` | Form rules, settings, credit history, checkout and the content filter |
| `npm run test:db` | Credits, payments, generation, race conditions, database security and email verification (needs the database running) |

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

## Payments

The app only accepts Stripe **test** keys for now, so real cards can't be charged.

1. Create a [Stripe](https://stripe.com) account and stay in test mode.
2. Copy the secret key (`sk_test_...`) into `STRIPE_SECRET_KEY` in `.env`.
3. Install the [Stripe CLI](https://docs.stripe.com/stripe-cli) and run `stripe login`.
4. Run `stripe listen --forward-to localhost:3000/api/webhooks/stripe` and leave it open. Copy the `whsec_...` value it prints into `STRIPE_WEBHOOK_SECRET`.
5. Buy a pack with card `4242 4242 4242 4242`, any future date and any CVC.

| What Stripe reports | Credits | Account |
|---|---|---|
| Paid | Added once | |
| Refunded, fully or partly | The same share is removed | Flagged if the balance goes below zero |
| Refund failed | Given back | |
| The bank is asking questions | | Flagged |
| Chargeback opened or lost | Removed | Suspended |
| Chargeback won | Given back | Stays suspended until an admin decides |

Only the webhook adds credits, and only after checking Stripe's signature. Returning to the site after paying adds nothing.

## Generation

1. **Filter:** the prompt is checked before anything else happens.
2. **Price:** fal's cost x markup x exchange rate, worked out in the database. If it differs from the price on the button, nothing happens.
3. **Reserve:** the credits are set aside.
4. **Send:** the job goes to fal once. It is never resent automatically, because a resend could be a second paid job.
5. **Settle:** a signed webhook reports success (charge) or failure (credits returned).

If no webhook arrives within 15 minutes, a timer asks fal what happened, cancels the job if it is still running, and settles it. If our server or fal is down, the database itself returns the credits after an hour.

The pretend fal.ai costs nothing and fails on command. Put one of these in a prompt:

| Word | What happens |
|---|---|
| `[fail]` | The job fails |
| `[refuse]` | The job is refused straight away |
| `[lost]` | The job is accepted, but the answer never reaches us |
| `[busy]` | Server error, no job is created |
| `[silent]` | The job finishes, but no webhook is sent |
| `[stuck]` | The job never finishes |
| `[twice]` | The webhook is sent twice |
| `[empty]` | The webhook arrives without the result |

Run the stuck-job check by hand with `npm run jobs:check`.

## Where things are

| Folder | Contents |
|---|---|
| `src/app` | Pages |
| `src/actions` | Server code that runs when a form is sent |
| `src/lib` | Shared logic: login checks, validation, database client |
| `src/components` | Reusable pieces of the interface |
| `scripts` | The pretend fal.ai, and a manual stuck-job check |
| `supabase/migrations` | The database, as a series of changes |
| `tests` | Automated tests |

## Before going live

- Add a Stripe webhook for `/api/webhooks/stripe` with these events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `charge.dispute.funds_withdrawn` and `charge.dispute.funds_reinstated`.
- Store the site address and `CRON_SECRET` in Supabase Vault as `app_url` and `cron_secret`, so the timer can reach the app.
- Check every price in the `models` table against fal's current prices.
- Supabase's built-in email sends only a couple of messages an hour. Connect a real email provider.
- In the hosted Supabase project, turn on **Confirm email** and **Confirm phone**. Without both, sign-up reveals which emails have accounts.
- Copy the other auth settings from `supabase/config.jsonc` and both email templates.
- Sign-ups reach Supabase from our server, so its per-visitor limits see one address for everyone. Forward the visitor's address and add a CAPTCHA.

# ReelForge

**An AI image and video studio where money can't leak.** Describe a shot or upload a picture, choose a model, see the exact price, and watch it roll.

![The ReelForge home page: a strip of film above the words "Describe the shot. Watch it roll."](docs/screenshots/home.jpg)

<!-- Record a short GIF of making a comparison, save it as docs/screenshots/demo.gif, then remove this comment and the arrows around the next line. -->
<!-- ![Making the same shot with two models](docs/screenshots/demo.gif) -->

## The problem

An app that resells AI has an unusual risk: **every click costs its owner real money.** Webhooks arrive twice, or never. Jobs fail halfway. Someone opens ten tabs and spends the same credits ten times. A stolen card buys credits, burns them in an hour, and the bank takes the money back a month later. A small bug can empty the account overnight.

So ReelForge was built backwards: first the ledger, the limits and the tests, then the creative tools.

## Features

- **Images, videos and animated pictures** from four models, through [fal.ai](https://fal.ai)
- **Side-by-side comparison** of two models, and one-click presets such as "dolly zoom"
- **The exact price before every take**, and automatic refunds when a take fails
- **A credit ledger** that can only be added to, never edited, with prepaid credit packs through Stripe
- **Layers of protection:** a daily spending cap for the whole site, a kill switch, limits per user, limits for new accounts, and automatic action on chargebacks
- **Content checks** on prompts, uploads and finished takes
- **Private storage** with links that expire and files that delete themselves after 30 days
- **An owner's dashboard** with real profit after all fees, behind two-step login
- **Over 380 automated tests**, including 50 requests racing for the same credits

| | |
|---|---|
| ![The studio: a prompt, presets, a choice of models and the price](docs/screenshots/studio.jpg) | ![Two models side by side in the gallery](docs/screenshots/comparison.jpg) |
| The price is on the button before anything is charged | The same shot, made by two models |

![The owner's dashboard with profit, costs and the kill switch](docs/screenshots/admin.jpg)

The pictures show sample data and a pretend AI, so both videos are the same.

## How it works

```mermaid
flowchart LR
  user([Browser])
  subgraph vercel [Next.js on Vercel]
    app[Pages and server actions]
    hooks[Webhooks]
    jobs[Background jobs]
  end
  subgraph supabase [Supabase]
    auth[Login]
    db[(Postgres: ledger, limits, prices)]
    files[(Private files)]
    timer[Timer]
  end
  stripe[Stripe]
  fal[fal.ai]
  check[OpenAI content check]
  alerts[Email to the owner]
  sentry[Sentry]

  user --> app
  app --> auth
  app -->|"1. reserve credits"| db
  app -->|check the prompt| check
  app -->|"2. send the job once"| fal
  fal -->|"3. signed webhook"| hooks
  hooks -->|check the result| check
  hooks -->|"4. save the file"| files
  hooks -->|"5. charge or return credits"| db
  user -->|pays on Stripe's page| stripe
  stripe -->|signed webhook adds credits| hooks
  timer --> jobs
  jobs -->|settle lost jobs| db
  jobs --> alerts
  app -.->|errors| sentry
  sentry -.->|uptime check| app
```

**Why the rules live in the database.** Every limit and every credit movement happens inside one Postgres function that first locks the user's account. Two requests at the same moment take turns, so nobody can spend credits twice, whatever the web server does.

**Built with** Next.js (App Router), TypeScript, Tailwind CSS, Supabase, Stripe, fal.ai, Vitest and GitHub Actions.

## Run it on your computer

You need Node.js 24 or newer, and Docker Desktop running.

1. Install the packages: `npm install`
2. Start the local database: `npm run db:start` (the first time downloads a few GB)
3. Copy `.env.example` to `.env`
4. Run `npx supabase status` and copy the publishable and secret keys into `.env`
5. In `.env`, set `CRON_SECRET` to any random text of 32 characters or more
6. Start the pretend fal.ai and content check in their own terminal: `npm run fal:fake`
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
| `npm run test:unit` | Form rules, settings, credit history, checkout, prompt presets, the content filter and what error reports may contain |
| `npm run test:db` | Credits, payments, generation, limits, content checks, uploads, animated pictures, comparisons, the gallery, file storage, the admin dashboard, two-step login, account deletion, the health check, race conditions, database security and email verification (needs the database running) |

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

On your computer, use Stripe **test** keys. A live key is refused until everything on the [launch checklist](LAUNCH.md) is in place. Test payments are also refused while the real fal is connected, because anyone could "pay" with a public test card.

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

1. **Check:** the limits and the prompt are checked before anything else happens.
2. **Price:** fal's cost x markup x exchange rate, worked out in the database. If it differs from the price on the button, nothing happens.
3. **Reserve:** the credits are set aside.
4. **Send:** the job goes to fal once. It is never resent automatically, because a resend could be a second paid job.
5. **Settle:** a signed webhook reports success (charge) or failure (credits returned). The finished file is checked and saved in our own storage before the credits are charged.

If no webhook arrives within 15 minutes, a timer asks fal what happened, cancels the job if it is still running, and settles it. If our server or fal is down, the database itself returns the credits after an hour.

The pretend fal.ai costs nothing and fails on command. Put one of these in a prompt:

| Word | What happens |
|---|---|
| `[fail]` | The job fails |
| `[refuse]` | The job is refused straight away |
| `[refuse-kling]` | Only Kling refuses the job, to try half a comparison |
| `[lost]` | The job is accepted, but the answer never reaches us |
| `[busy]` | Server error, no job is created |
| `[silent]` | The job finishes, but no webhook is sent |
| `[stuck]` | The job never finishes |
| `[twice]` | The webhook is sent twice |
| `[empty]` | The webhook arrives without the result |
| `[ai-adult]`, `[ai-violence]`, `[ai-minors]` | The AI check blocks the prompt |
| `[broken]` | The finished file is damaged |
| `[unsafe]` | The AI check blocks the finished picture, or a later part of the video |
| `[marked]` | fal's own safety checker blocks the finished picture |
| `[check-later]` | The AI check breaks after approving the prompt. Restart the pretend fal.ai to repair it |

Settle stuck jobs and send waiting alerts by hand with `npm run jobs:run`.

### Try the real fal.ai on your computer

This spends real money. Keep the prepaid balance small and auto top-up off.

1. In `.env`, set `FAL_KEY` and `OPENAI_API_KEY` to your real keys, and use these addresses:

   ```
   FAL_QUEUE_URL=https://queue.fal.run
   FAL_JWKS_URL=https://rest.fal.ai/.well-known/jwks.json
   MODERATION_URL=https://api.openai.com/v1/moderations
   ```

2. Restart the app.
3. Run `npm run fal:collect` in its own terminal and keep it open while you create. fal can't send results to `localhost`, so this asks for them every five seconds.

To go back to the free one, set the values from `.env.example` again.

## Creative tools

- **Animate a picture:** from an upload, or from an image in the gallery. fal gets a private link to it that works for an hour. The price is the same as without a picture, and the video follows the picture's shape.
- **Presets:** each one adds words to the prompt, where the user can see and change them. They live in `src/lib/presets.ts`.
- **Compare side by side:** the same shot with two models. The database reserves the credits for both or for neither. After that they are two normal takes, so if one fails, only its credits come back.
- **Delete:** the files are removed at once. The record stays, because it explains the credits, and because deleting must not make room under the limits. It isn't a refund.

## Protection

Every limit is checked inside the database, in the same step that reserves the credits. The numbers are in the `app_settings` table.

| Limit | Default | What happens |
|---|---|---|
| Daily cap on fal costs, whole site | US$50 | Generation pauses for everyone until midnight (Toronto), and you get an email |
| Kill switch | Off | Generation stops until you turn it off |
| Takes per user | 3 a minute, 50 in 24 hours | The user is asked to wait |
| New accounts | One CA$5 pack in the first 7 days | Bigger packs show when they open |
| Uploaded pictures | 6 a minute, 50 in 24 hours | The user is asked to wait |
| Free take | One FLUX schnell picture | Only after the email address is confirmed |

Running and failed jobs count towards the cap, because fal may bill them. The cap uses our own cost estimates, so also keep only a small prepaid balance at fal, with auto top-up off.

The kill switch, the markup and the cap are on the [admin dashboard](#admin-dashboard).

**Content checks.** A word list runs first, then OpenAI's moderation service. Sexual content, graphic violence, hate, self-harm and named public figures are blocked. If the service can't be reached, nothing is generated. Three blocked attempts in 30 days flag an account. Anything sexual about minors alerts you at once. Blocked attempts are kept for 180 days.

What the checks can't do:

- They only know the public figures listed in `src/lib/public-figures.ts`, and can't recognise a real person's face.
- For videos they look at one picture per second, so something shorter can slip through. Sound isn't checked.

**Uploads** must be real JPEG, PNG or WebP pictures. The browser shrinks them first, and the server accepts up to 4 MB. They are redrawn, which removes hidden data such as GPS location, and then checked. They can be used for 24 hours and are deleted soon after.

## Storage

A finished file goes from fal to our own private Supabase bucket, `takes`.

1. **Download:** up to 50 MB. The real contents decide what it is, not its name.
2. **Check:** pictures, and one frame per second of video, go to the AI check.
3. **Save:** the original, plus a small WebP preview for the gallery.
4. **Charge:** only now. If a step fails, it is tried again; if it never works, the credits come back.

- **Private:** browsers can't reach the bucket. `/media/...` checks who is asking and hands out a link that works for an hour.
- **30 days:** the gallery counts down and warns in the last week. Expired files stop opening at once, and a timer deletes them within about ten minutes. The setting is `keep_files_days` in `app_settings`, and it only affects new takes.
- **Cheap to show:** the gallery loads only previews, and browsers remember them.

## Admin dashboard

`/admin` shows revenue, refunds, Stripe fees, fal costs and profit for today and this month, plus top spenders, accounts to review, blocked content and failed takes. From there you can pause generation, change the markup and the cap, suspend or reactivate a user, refund the credits of a take, and delete an account when its owner asks.

To make yourself the admin, sign up first, then run this in the SQL editor of Supabase Studio with your own address:

```sql
insert into private.admins (user_id)
select id from auth.users where email = 'you@example.com';
```

- **Two-step login:** the first visit asks you to set up an authenticator app. After that, a code opens the dashboard for 12 hours. A stolen password is not enough.
- **Only you:** everyone else gets "not found". The database checks again on every call, so a forgotten check in a page can't open the door.
- **No code can add an admin.** Only the SQL editor can.
- **Everything is recorded:** each change is saved together with a history row that can't be edited or deleted.
- **Fees:** Stripe's exact fee is fetched in the background. Until then it is estimated as 2.9% + 30 cents.
- **fal costs are estimates** from the prices in the `models` table. Compare them with your fal bill.

## Launch and monitoring

- **Legal pages:** `/terms`, `/privacy`, `/refunds` and `/contact` are templates that match what the app really does. A lawyer should read them first. Your business details come from `.env`.
- **Error reports:** set `NEXT_PUBLIC_SENTRY_DSN` to receive them in [Sentry](https://sentry.io). Prompts, email addresses, cookies, IP addresses and secret parts of web addresses are removed before sending.
- **Health check:** `/api/health` answers 200 when all is well. It answers 503 when the database is down, or when takes, alerts or old files wait much longer than they should.
- **Robot check:** set `TURNSTILE_SITE_KEY`, and the secret key in Supabase, to protect the sign-up, login and password forms.
- **Going live:** follow [LAUNCH.md](LAUNCH.md) step by step.
## Where things are

| Folder | Contents |
|---|---|
| `src/app` | Pages |
| `src/actions` | Server code that runs when a form is sent |
| `src/lib` | Shared logic: login checks, validation, database client |
| `src/components` | Reusable pieces of the interface |
| `scripts` | The pretend fal.ai, the collector for the real one, and a way to run background work by hand |
| `supabase/migrations` | The database, as a series of changes |
| `tests` | Automated tests |

## What I'd build next

- **Automatic price checks:** compare the `models` table with fal's prices every day, and pause a model that became more expensive.
- **Sales tax** with Stripe Tax, once the business has to charge it.
- **Exact costs:** read what fal billed for each job instead of using an estimate.
- **Self-service privacy:** let users download their data and delete their account themselves.
- **A test in a real browser** (Playwright) that buys, generates and downloads on every push.
- **Shareable links** for a finished take, with a watermark and a report button.
- **More models,** which is mostly a new row in the `models` table and a small translation of its settings.

# ReelForge

An AI image and video studio. ReelForge doesn't train models; it runs existing ones through fal.ai, and it is built so that money can't leak: every credit is accounted for before anything is generated.

**Status: Phase 8 of 9, Creative tools.** Images, videos, animated pictures, presets, side-by-side comparison, the gallery, credits, Stripe payments (test mode), spending limits, content checks and the owner's dashboard work, using a pretend fal.ai and a pretend content check.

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
| `npm run test:unit` | Form rules, settings, credit history, checkout, prompt presets and the content filter |
| `npm run test:db` | Credits, payments, generation, limits, content checks, uploads, animated pictures, comparisons, the gallery, file storage, the admin dashboard, race conditions, database security and email verification (needs the database running) |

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

`/admin` shows revenue, refunds, Stripe fees, fal costs and profit for today and this month, plus top spenders, accounts to review, blocked content and failed takes. From there you can pause generation, change the markup and the cap, suspend or reactivate a user, and refund the credits of a take.

To make yourself the admin, sign up first, then run this in the SQL editor of Supabase Studio with your own address:

```sql
insert into private.admins (user_id)
select id from auth.users where email = 'you@example.com';
```

- **Only you:** everyone else gets "not found". The database checks again on every call, so a forgotten check in a page can't open the door.
- **No code can add an admin.** Only the SQL editor can.
- **Everything is recorded:** each change is saved together with a history row that can't be edited or deleted.
- **Fees:** Stripe's exact fee is fetched in the background. Until then it is estimated as 2.9% + 30 cents.
- **fal costs are estimates** from the prices in the `models` table. Compare them with your fal bill.

## Where things are

| Folder | Contents |
|---|---|
| `src/app` | Pages |
| `src/actions` | Server code that runs when a form is sent |
| `src/lib` | Shared logic: login checks, validation, database client |
| `src/components` | Reusable pieces of the interface |
| `scripts` | The pretend fal.ai, and a way to run background work by hand |
| `supabase/migrations` | The database, as a series of changes |
| `tests` | Automated tests |

## Before going live

- Add a Stripe webhook for `/api/webhooks/stripe` with these events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `charge.dispute.funds_withdrawn` and `charge.dispute.funds_reinstated`.
- Store the site address and `CRON_SECRET` in Supabase Vault as `app_url` and `cron_secret`, so the timer can reach the app.
- Set the upload limit of the hosted Supabase project to at least 50 MB, and watch its storage and bandwidth use. The free plan has little room for video.
- Make yourself the admin, and use a long password that you use nowhere else.
- Get an OpenAI key and set `OPENAI_API_KEY` and `MODERATION_URL`. The app refuses the real fal without the real content check.
- Set `SMTP_URL`, `ALERT_FROM` and `OWNER_EMAIL`, then check that an alert arrives.
- Check every price in the `models` table against fal's current prices.
- Supabase's built-in email sends only a couple of messages an hour. Connect a real email provider.
- In the hosted Supabase project, turn on **Confirm email** and **Confirm phone**. Without both, sign-up reveals which emails have accounts.
- Copy the other auth settings from `supabase/config.jsonc` and both email templates.
- Sign-ups reach Supabase from our server, so its per-visitor limits see one address for everyone. Forward the visitor's address and add a CAPTCHA.

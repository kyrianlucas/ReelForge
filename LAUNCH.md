# Going live, step by step

Do the parts in order. Each one ends with a check. **Don't continue until the check passes.**

Until part 8 nobody can pay you, and until part 9 nobody else can sign up. So you can take your time.

The app protects you from the worst mistakes. It refuses to open checkout when:

- the real fal is connected but Stripe is in test mode (anyone could "pay" with a public test card and spend your fal money);
- Stripe is live but `LIVE_PAYMENTS` isn't `yes`, the site has no https, fal is pretend, or your business details, robot check or alert email are missing.

## What it costs to run

| Service | Plan you need | Why |
|---|---|---|
| Vercel | Pro (paid) | The free plan is for non-commercial use only |
| Supabase | Pro (paid) | Daily backups, and room for videos |
| fal.ai | Prepaid balance | Start small. What you load is the most you can lose |
| Email service | Often free to start | Supabase's own email sends about 2 messages an hour |
| Domain name | Yearly | Your address, and the sender of your emails |
| OpenAI | Free | The content check costs nothing, but needs an account and a key |
| Sentry, Cloudflare Turnstile | Free | Error reports, uptime check, robot check |
| Stripe | A fee per payment | The dashboard shows the exact amounts |

Look up today's prices before you decide. Add up the monthly plans: that is what you must earn before you make any profit.

## 1. Paperwork

- [ ] Decide the business name, address and support email that customers will see. Don't use your personal email address.
- [ ] Ask a **lawyer** to read `/terms`, `/privacy` and `/refunds`. They are templates that match what the app does, not legal advice. Ask about consumer contracts online, privacy (Quebec has stricter rules), and what you must do if someone tries to make sexual content of minors.
- [ ] Ask an **accountant** when you must register for and charge GST/HST. The app doesn't add tax yet.
- [ ] Read the terms of fal and of each model you offer, and confirm that they allow commercial use.
- [ ] If you change the texts, also change `LEGAL_VERSION` in `src/lib/business.ts`.

## 2. Domain and email

- [ ] Buy a domain. This guide writes `https://your-domain` for it.
- [ ] Open an account at an email service that offers SMTP. Add your domain there, and add the DNS records it asks for (SPF, DKIM, DMARC).
- [ ] Create two senders: one for account emails, and one for alerts to you.

**Check:** a test email from the service reaches your inbox, not the spam folder.

## 3. Supabase (database, login, files)

Make a **new project just for the live site**. Never reuse one where you made test payments: credits bought with pretend money would become real.

- [ ] Create the project and save its database password in a password manager.
- [ ] In a terminal, connect to it and create the tables:

  ```powershell
  npx supabase login
  ```

  ```powershell
  npx supabase link
  ```

  ```powershell
  npx supabase db push
  ```

- [ ] **Authentication settings**
  - Site URL: `https://your-domain`
  - Turn on **Confirm email** and **Confirm phone**. Without both, sign-up reveals which emails have accounts.
  - Password: at least 10 characters, with letters and digits. Turn on **Secure password change**.
  - Multi-factor: allow **authenticator app (TOTP)** to be set up and used.
  - SMTP: the details from part 2.
  - Email templates: paste `supabase/templates/confirmation.html` and `recovery.html`.
- [ ] **Storage:** set the upload limit to at least 50 MB.
- [ ] **Timer:** in the SQL editor, tell the database where your app is. Use a new random text of 32 characters or more as the secret, and keep it for part 6.

  ```sql
  select vault.create_secret('https://your-domain', 'app_url');
  select vault.create_secret('PASTE-YOUR-RANDOM-TEXT', 'cron_secret');
  ```

**Check:** this shows `f`, `2` and `50`: not paused, markup 2, and a daily cap of US$50. For your first weeks, lower the cap on the dashboard, for example to 10.

```sql
select is_paused, markup, daily_cap_usd from app_settings;
```

## 4. Robot check (Cloudflare Turnstile)

Without it, robots could create thousands of accounts and use up the free takes and your daily cap.

- [ ] In Cloudflare, add a Turnstile site for your domain. You get a **site key** and a **secret key**.
- [ ] In Supabase, under Authentication, turn on CAPTCHA protection, choose Turnstile, and paste the **secret key**.
- [ ] Keep the **site key** for part 6.
- [ ] In Supabase, raise the limits "per IP address" for sign-ins and token refreshes. All your users reach Supabase through your server, so it sees them as one address. The robot check now does this job.

## 5. Error reports and uptime (Sentry)

- [ ] Create a Next.js project in Sentry and copy its **DSN**. Skip the setup wizard: the code is already there.
- [ ] Optional: create an auth token for source maps, so that errors show your real code.
- [ ] Create an alert that emails you about every **new issue**.

You'll add the uptime check in part 6, when the site exists.

## 6. Vercel (the website)

- [ ] Import the GitHub repository. Choose the region closest to your Supabase project.
- [ ] Add these settings for **Production only**. Mark the keys as sensitive.

| Setting | Value for now |
|---|---|
| `SITE_URL` | `https://your-domain` |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | From the live Supabase project |
| `CRON_SECRET` | The random text from part 3 |
| `TURNSTILE_SITE_KEY` | From part 4 |
| `NEXT_PUBLIC_SENTRY_DSN` | From part 5 |
| `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` | Optional, for source maps |
| `SMTP_URL`, `ALERT_FROM`, `OWNER_EMAIL` | From part 2, and where alerts should go |
| `BUSINESS_NAME`, `BUSINESS_ADDRESS`, `BUSINESS_PROVINCE`, `SUPPORT_EMAIL` | From part 1 |
| `OPENAI_API_KEY`, `MODERATION_URL` | Your OpenAI key, and `https://api.openai.com/v1/moderations` |
| `FAL_KEY`, `FAL_QUEUE_URL`, `FAL_JWKS_URL` | See part 7 |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Leave out until part 8 |

- [ ] Connect your domain and deploy. After every change of a setting, deploy again.
- [ ] Create your own account on the site, confirm it, and make it the admin in the SQL editor:

  ```sql
  insert into private.admins (user_id) select id from auth.users where email = 'you@your-domain';
  ```

- [ ] Open `/admin` **straight away** and set up two-step login with an authenticator app. Until you do, your password alone protects it.
- [ ] In Supabase, turn **off** new sign-ups. You'll turn them on again in part 9.
- [ ] In Sentry, add an uptime check for `https://your-domain/api/health`: every 5 minutes, with a timeout of 10 seconds. Create an alert that emails you when it fails.

**Check:** `/api/health` shows `"ok":true`, the legal pages have no `[brackets]` left, and this test alert arrives within two minutes (it goes through the timer, your server and your email service):

```sql
insert into owner_alerts (key, subject, body) values ('launch-test', 'Test alert', 'Alerts work.');
```

## 7. fal.ai (real AI, real cost)

- [ ] Open an account and add a **small** prepaid balance, for example US$10. Keep **auto top-up off**. This balance is your last line of defence if everything else fails.
- [ ] Create a key that may only call models (the "API" scope, not "Serverless").
- [ ] In Vercel, set `FAL_KEY`, `FAL_QUEUE_URL` = `https://queue.fal.run` and `FAL_JWKS_URL` = `https://rest.fal.ai/.well-known/jwks.json`. Deploy.
- [ ] Compare each price with fal's website. Images are priced per picture, videos per second, in US dollars:

  ```sql
  select id, kind, fal_endpoint, image_endpoint, cost_usd from models;
  ```

  If a price is wrong, correct it. Too low means you lose money on every take:

  ```sql
  update models set cost_usd = 0.024 where id = 'seedance-fast';
  ```

- [ ] Also check the exchange rate the app uses: `select usd_to_cad from app_settings;`
- [ ] Give yourself some credits:

  ```sql
  select add_credits(id, 'bonus', 500, 'launch-test-1', 'Launch test') from auth.users where email = 'you@your-domain';
  ```

- [ ] Make one image, one 5-second video with each model, one animated picture and one comparison.

**Check:**
- All of them arrive, and your credits match the prices on the buttons.
- "fal costs today" on the dashboard is equal to, or a little higher than, what fal really charged. If it is lower, correct the prices first.
- A prompt that breaks the rules is blocked.
- **Pause all generation** really stops a new take. Resume it afterwards.

## 8. Stripe (real money)

- [ ] Finish activating your Stripe account: identity, bank account, and the name customers see on their card statement.
- [ ] In live mode, create a **restricted key** that may write Checkout Sessions and read Payment Intents, Charges, Balance Transactions and Disputes. Nothing else.
- [ ] In live mode, add a webhook for `https://your-domain/api/webhooks/stripe` with these events:

  `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `charge.dispute.funds_withdrawn`, `charge.dispute.funds_reinstated`

- [ ] Make sure no pretend payments exist. This must show `0`:

  ```sql
  select count(*) from payments;
  ```

- [ ] In Vercel, set `STRIPE_SECRET_KEY` (`rk_live_...`), `STRIPE_WEBHOOK_SECRET` (`whsec_...`) and `LIVE_PAYMENTS` = `yes`. Deploy.
- [ ] Buy one CA$5 pack yourself, then refund it in Stripe.

**Check:**
- The credits appear once after paying, and leave after the refund.
- In Stripe, every webhook delivery says `200`.
- The dashboard shows the sale, the refund and the Stripe fee. (Stripe keeps its fee on a refund.)

## 9. Open the doors

- [ ] In Supabase, turn sign-ups back on.
- [ ] Create a second account with another email address, and take the free picture.
- [ ] Try the site on your phone.
- [ ] Set the daily cap to an amount you can afford to lose in one day.
- [ ] Turn on two-step login for **every** account you used here: Vercel, Supabase, Stripe, fal, GitHub, Cloudflare, Sentry, OpenAI, your email and your domain.
- [ ] Invite a few people you know first. Wait a few days before you advertise.

## Every day in the first weeks

- Open `/admin`: profit, flagged accounts, failed takes.
- Compare "fal costs" with your fal bill.
- Compare "unused credits" with your money: you still owe people those takes.

## When something goes wrong

| Problem | First thing to do |
|---|---|
| Costs rise and you don't know why | Press **Pause all generation**. If you can't open the dashboard, delete the fal key at fal |
| You want to stop selling | Remove `LIVE_PAYMENTS` in Vercel and deploy. Refunds and earlier payments keep working |
| A key leaked | Make a new one at that service, put it in Vercel, deploy, then delete the old one |
| `/api/health` says "unfinished takes" or "unsent alerts" | The timer can't reach the app. Check `app_url` and `cron_secret` in Supabase Vault |
| Someone asks for a refund | Refund the unused part in Stripe. The credits leave by themselves |
| Someone asks to delete their account | Refund unused credits, then use **Delete account** on their admin page |
| You lost the phone with your codes | In the SQL editor, run the line below, then set it up again at once |

```sql
delete from auth.mfa_factors where user_id in (select id from auth.users where email = 'you@your-domain');
```

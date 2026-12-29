import type { Metadata } from "next";
import { LegalPage } from "@/components/legal";
import { getBusiness } from "@/lib/business";

export const metadata: Metadata = { title: "Privacy Policy" };

// Who receives what. Keep this list in step with the services the app really uses.
const services = [
  ["fal.ai", "Runs the AI models", "Your prompt, and the picture you animate"],
  ["OpenAI", "Checks content for safety", "Your prompt, uploaded pictures and finished takes"],
  ["Supabase", "Database, sign-in and file storage", "Your account, credits, prompts and files"],
  ["Vercel", "Runs the website", "Everything that passes through the site, and your IP address"],
  ["Stripe", "Takes payments", "Your email and payment details. We never see your card number"],
  ["Cloudflare", "Keeps robots out when you sign up or log in", "Your IP address and browser details"],
  ["Sentry", "Tells us when something breaks", "Technical error details, without prompts, pictures or emails"],
  ["Our email provider", "Sends account emails", "Your email address"],
] as const;

// A TEMPLATE, not legal advice. Have a lawyer read it before real customers do.
export default function PrivacyPage() {
  const { name, address, province, email } = getBusiness();

  return (
    <LegalPage
      title="Privacy Policy"
      short={
        <p>
          We collect what we need to run ReelForge, and nothing for advertising. We don&rsquo;t sell your data and
          don&rsquo;t train AI on your work. Your takes are private to your account. Prompts and pictures go to the
          companies that run the AI models and the safety check. You can ask us to show, correct or delete your data.
        </p>
      }
      sections={[
        {
          id: "who",
          title: "Who we are",
          body: (
            <p>
              ReelForge is run by {name}, {address}, in {province}, Canada. The person responsible for privacy can be
              reached at <span className="font-medium">{email}</span>.
            </p>
          ),
        },
        {
          id: "what",
          title: "What we collect, and why",
          body: (
            <ul>
              <li>
                <strong>Account:</strong> your email address, your password in a scrambled form we can&rsquo;t read, your
                display name, and the version of the terms you accepted. Needed to sign you in.
              </li>
              <li>
                <strong>Your work:</strong> prompts, settings, uploaded pictures and finished takes. Needed to make them
                and show them to you. Hidden data in pictures, such as where they were taken, is removed.
              </li>
              <li>
                <strong>Payments and credits:</strong> what you bought, spent and got back. Needed to keep your balance
                right and to meet tax rules.
              </li>
              <li>
                <strong>Safety:</strong> which requests were blocked and why. Needed to stop abuse.
              </li>
              <li>
                <strong>Technical data:</strong> IP address and error reports. Needed to keep the site safe and working.
              </li>
            </ul>
          ),
        },
        {
          id: "cookies",
          title: "Cookies",
          body: (
            <p>
              We use only cookies that the site can&rsquo;t work without: they keep you signed in and tell people from
              robots. There are no advertising or tracking cookies.
            </p>
          ),
        },
        {
          id: "sharing",
          title: "Who else handles it",
          body: (
            <>
              <p>
                These companies work for us. They may use your data only to provide their service, under their own terms.
              </p>
              <div className="my-6 border-t border-seam">
                {services.map(([company, job, data]) => (
                  <dl
                    key={company}
                    className="grid gap-x-6 gap-y-1 border-b border-seam py-4 leading-snug sm:grid-cols-[140px_1fr_1.2fr]"
                  >
                    <dt className="font-semibold">{company}</dt>
                    <dd>{job}</dd>
                    <dd className="text-dim">{data}</dd>
                  </dl>
                ))}
              </div>
              <p>
                Many of them are in the United States, so your data leaves Canada (and Quebec) and can be subject to the
                laws there. We also share data if the law requires it, or to report the sexual abuse of children.
              </p>
            </>
          ),
        },
        {
          id: "how-long",
          title: "How long we keep it",
          body: (
            <ul>
              <li>Uploaded pictures: about a day.</li>
              <li>Finished takes: 30 days, or until you delete them.</li>
              <li>Prompts and details of your takes: as long as you have an account, even after you delete a take.</li>
              <li>Blocked requests: 180 days.</li>
              <li>
                Payment and credit records: at least six years after the tax year, because Canadian tax rules ask for
                it. This is also true after your account is deleted.
              </li>
            </ul>
          ),
        },
        {
          id: "rights",
          title: "Your choices and rights",
          body: (
            <>
              <p>
                You can ask for a copy of your data, have it corrected, withdraw your consent, or have your account
                deleted. Write to us from the address you signed up with, and we&rsquo;ll answer within 30 days. When we
                delete an account, we remove your email address, name, prompts and files. Payment and credit records stay
                without your name, and blocked requests stay until their 180 days are over.
              </p>
              <p>
                If you aren&rsquo;t happy with our answer, you can complain to the Office of the Privacy Commissioner of
                Canada, or to the privacy regulator where you live.
              </p>
            </>
          ),
        },
        {
          id: "safety",
          title: "How we protect it",
          body: (
            <>
              <p>
                Connections are encrypted, files are private and open only through short-lived links, and the database
                itself checks that people can read only their own data. No system is perfect. If a leak puts you at real
                risk, we&rsquo;ll tell you and the regulator.
              </p>
              <p>
                Prompts and takes are normally seen by nobody here. We look at them only to answer your question, handle
                a safety problem or follow the law.
              </p>
            </>
          ),
        },
        {
          id: "automatic",
          title: "Automatic decisions",
          body: (
            <p>
              Software decides whether a request is blocked, and repeated blocks mark an account for review. A person
              decides whether an account is suspended for this. A chargeback suspends an account automatically. In every
              case you can ask a person to look at it.
            </p>
          ),
        },
        {
          id: "changes",
          title: "Children and changes",
          body: (
            <>
              <p>
                ReelForge is for people of 18 and older. If you think a child gave us personal data, tell us and
                we&rsquo;ll delete it.
              </p>
              <p>If we change this policy in a way that matters, we&rsquo;ll email you before the change starts.</p>
            </>
          ),
        },
      ]}
    />
  );
}

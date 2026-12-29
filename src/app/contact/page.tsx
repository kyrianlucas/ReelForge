import type { Metadata } from "next";
import { PublicHeader } from "@/components/legal";
import { getBusiness } from "@/lib/business";

export const metadata: Metadata = { title: "Contact" };

const topics = [
  {
    title: "A payment or refund",
    subject: "Payment question",
    include: "The date and amount of the payment. Never send your card number.",
  },
  {
    title: "A take that went wrong",
    subject: "Problem with a take",
    include: "Its prompt, when you made it, and what you expected to see.",
  },
  {
    title: "Your privacy or your account",
    subject: "Privacy request",
    include: "Whether you want a copy of your data, a correction, or your account deleted.",
  },
  {
    title: "Something harmful",
    subject: "Report harmful content",
    include: "Where you saw it. If it shows you, or was made from your work, say so and we’ll look at it first.",
  },
];

export default function ContactPage() {
  const { name, address, email } = getBusiness();
  const isReady = email.includes("@");

  return (
    <>
      <PublicHeader />
      <main className="mx-auto max-w-[1240px] px-5 py-12 sm:px-10 sm:py-20">
        <h1 className="title-wide text-[clamp(2.4rem,6.4vw,5.4rem)]">Talk to a person</h1>
        <p className="mt-6 max-w-[56ch] text-[1.1rem] leading-relaxed text-dim">
          Pick what it&rsquo;s about, and your email app opens with the subject filled in. We answer within three
          business days. Write from the address you signed up with, so we can find your account.
        </p>

        <ul className="film film-x mt-12 flex-col overflow-hidden rounded-[10px] md:flex-row">
          {topics.map(({ title, subject, include }) => (
            <li key={title} className="flex flex-1 flex-col justify-between gap-8 rounded-[5px] bg-seat p-6 md:min-h-[280px]">
              <div>
                <h2 className="text-[1.25rem] leading-snug font-semibold">{title}</h2>
                <p className="mt-3 leading-relaxed text-dim">{include}</p>
              </div>
              {isReady && (
                <a href={`mailto:${email}?subject=${encodeURIComponent(subject)}`} className="button-line self-start">
                  Write an email
                </a>
              )}
            </li>
          ))}
        </ul>

        <dl className="mt-12 grid gap-x-16 gap-y-6 sm:grid-cols-[auto_1fr]">
          <div>
            <dt className="text-dim">Email</dt>
            <dd className="mt-1 text-[1.2rem] font-semibold break-all">{email}</dd>
          </div>
          <div>
            <dt className="text-dim">Mail</dt>
            <dd className="mt-1 text-[1.2rem] font-semibold">
              {name}, {address}
            </dd>
          </div>
        </dl>
      </main>
    </>
  );
}

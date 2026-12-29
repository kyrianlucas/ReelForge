import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { deleteAccount, refundTake, setAccount } from "@/actions/admin";
import { AdminHeader, FlagReason, Row, Section, showEmail, StatusLabel } from "@/components/admin";
import { ConfirmButton } from "@/components/confirm-button";
import { Form } from "@/components/form";
import { LocalDate } from "@/components/local-date";
import { callAdmin, formatMoney, requireAdmin, type AdminUser } from "@/lib/admin";
import { formatCredits } from "@/lib/credits";

export const metadata: Metadata = { title: "User", robots: { index: false } };

const outcomes: Record<string, string> = { queued: "Waiting", running: "Running", succeeded: "Finished", failed: "Failed" };

export default async function AdminUserPage({ params }: PageProps<"/admin/users/[id]">) {
  const admin = await requireAdmin();
  const id = z.uuid().safeParse((await params).id).data;
  const user = id && (await callAdmin<AdminUser | null>("admin_user", admin.id, { p_user_id: id }));
  if (!user) notFound();
  const isSuspended = user.status === "suspended";
  const isDeleted = !user.email.includes("@");

  return (
    <>
      <AdminHeader />
      <main className="mx-auto max-w-[1240px] px-5 py-12 sm:px-10 sm:py-16">
        <h1 className="text-[clamp(1.5rem,4vw,2.4rem)] leading-tight font-semibold break-all">{showEmail(user.email)}</h1>
        <p className="mt-3 text-dim">
          <StatusLabel status={user.status} />, joined <LocalDate iso={user.joined} />
        </p>

        <dl className="mt-8 grid gap-x-10 gap-y-6 border-y border-seam py-6 sm:grid-cols-3">
          <Figure label="Paid" value={formatMoney(user.paid)} />
          <Figure label="Refunded or charged back" value={formatMoney(user.returned)} />
          <Figure label="Credits left" value={formatCredits(user.balance)} />
        </dl>

        <div className="mt-12 grid items-start gap-x-16 gap-y-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)]">
          <Section
            title="Takes"
            note="Refunding gives back the credits of one finished take. To return money, refund the payment in Stripe; its credits are then removed automatically."
            empty="No takes yet."
          >
            {user.takes.map(({ id: takeId, model, prompt, status, credits, at, isRefunded }) => (
              <Row
                key={takeId}
                title={<span className="line-clamp-2">{prompt}</span>}
                detail={
                  <>
                    {model}, {outcomes[status] ?? status}, <LocalDate iso={at} withTime />
                  </>
                }
                side={
                  <div className="flex flex-col items-end gap-2">
                    <span>{formatCredits(credits)} credits</span>
                    {(isRefunded || status === "failed") && <span className="text-dim">Returned</span>}
                    {status === "succeeded" && !isRefunded && credits > 0 && (
                      <ConfirmButton
                        action={refundTake}
                        label="Refund"
                        confirm={`Yes, refund ${formatCredits(credits)}`}
                        hidden={{ takeId }}
                      />
                    )}
                  </div>
                }
              />
            ))}
          </Section>

          <div className="flex min-w-0 flex-col gap-12">
            {!user.isAdmin && !isDeleted && (
              <section className="flex flex-col gap-6 rounded-[10px] bg-seat p-6">
                <div>
                  <h2 className="text-[1.35rem] font-semibold">
                    {isSuspended ? "Reactivate this account" : "Suspend this account"}
                  </h2>
                  <p className="mt-2 leading-relaxed text-dim">
                    {isSuspended
                      ? "They can buy credits and generate again."
                      : "They can't buy credits or generate. They can still sign in and download their takes."}
                  </p>
                </div>
                <Form
                  key={user.status}
                  action={setAccount}
                  submit={isSuspended ? "Reactivate" : "Suspend"}
                  pending="Saving&hellip;"
                  hidden={{ userId: user.id, suspend: String(!isSuspended) }}
                  fields={[{ name: "reason", label: "Reason", maxLength: 300, autoComplete: "off", hint: "Only you see this." }]}
                />
                {user.status === "flagged" && (
                  <div className="border-t border-seam pt-5">
                    <p className="mb-3 leading-relaxed text-dim">Looked into it and all is well?</p>
                    <ConfirmButton
                      action={setAccount}
                      label="Remove the flag"
                      confirm="Yes, remove it"
                      hidden={{ userId: user.id, suspend: "false", reason: "Reviewed, no problem found" }}
                    />
                  </div>
                )}
              </section>
            )}
            {!user.isAdmin && !isDeleted && (
              <section>
                <h2 className="text-[1.35rem] font-semibold">Delete this account</h2>
                <p className="mt-2 mb-4 leading-relaxed text-dim">
                  Only when its owner asks for it. Their login, name, prompts and files are removed for good. Payments and
                  credits stay in your books. Refund unused credits in Stripe first.
                </p>
                <ConfirmButton
                  action={deleteAccount}
                  label="Delete account"
                  confirm="Yes, delete it for good"
                  hidden={{ userId: user.id }}
                />
              </section>
            )}
            <Section title="Status history" empty="Never flagged or suspended.">
              {user.flags.map(({ id: flagId, status, reason, at }) => (
                <Row
                  key={flagId}
                  title={<FlagReason reason={reason} />}
                  detail={<LocalDate iso={at} withTime />}
                  side={<StatusLabel status={status} />}
                />
              ))}
            </Section>
          </div>
        </div>
      </main>
    </>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-dim">{label}</dt>
      <dd className="mt-1 text-[1.6rem] font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

import type { Metadata } from "next";
import { findUser, setLimits, setPaused } from "@/actions/admin";
import { AdminHeader, FlagReason, Row, Section, SpendingMeter, StatusLabel, UserLink } from "@/components/admin";
import { ConfirmButton } from "@/components/confirm-button";
import { Form } from "@/components/form";
import { LocalDate } from "@/components/local-date";
import { callAdmin, formatMoney, requireAdmin, type Money, type Overview } from "@/lib/admin";
import { formatCredits } from "@/lib/credits";

export const metadata: Metadata = { title: "Admin", robots: { index: false } };

const stages: Record<string, string> = { prompt: "Prompt", upload: "Upload", result: "Finished take" };
const categories: Record<string, string> = {
  minors: "sexual content about minors",
  sexual: "sexual content",
  violence: "graphic violence",
  real_people: "a real person",
  hate: "hate or threats",
  self_harm: "self-harm",
};
const failures: Record<string, string> = {
  rejected: "Refused by the model",
  failed: "Failed",
  timed_out: "Ran out of time",
  blocked: "Stopped by the safety check",
};

export default async function AdminPage() {
  const admin = await requireAdmin();
  const data = await callAdmin<Overview>("admin_overview", admin.id);
  const waiting = data.flagged.filter(({ status }) => status === "flagged").length;

  return (
    <>
      <AdminHeader />
      <main className="mx-auto max-w-[1240px] px-5 py-12 sm:px-10 sm:py-16">
        <div className="grid items-start gap-x-16 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)]">
          <div className="min-w-0">
            <h1 className="text-[1.35rem] font-semibold">Profit this month</h1>
            <p className="title-wide mt-3 text-[clamp(2.6rem,7vw,5.6rem)] tabular-nums">{formatMoney(data.month.profit)}</p>
            <Statement today={data.today} month={data.month} />
          </div>
          <Controls data={data} />
        </div>

        <div className="mt-16 grid gap-x-16 gap-y-14 border-t border-seam pt-12 lg:grid-cols-2">
          <Section
            title="Accounts to review"
            note={waiting > 0 ? `${waiting} flagged and waiting for your decision.` : undefined}
            empty="No flagged or suspended accounts."
          >
            {data.flagged.map(({ id, email, status, reason, at }) => (
              <Row
                key={id}
                title={<UserLink id={id} email={email} />}
                detail={
                  <>
                    {reason && <FlagReason reason={reason} />}
                    {at && (
                      <span className="block">
                        <LocalDate iso={at} withTime />
                      </span>
                    )}
                  </>
                }
                side={<StatusLabel status={status} />}
              />
            ))}
          </Section>

          <Section title="Top spenders" empty="Nobody has bought credits yet.">
            {data.spenders.map(({ id, email, status, paid, takes }) => (
              <Row
                key={id}
                title={<UserLink id={id} email={email} />}
                detail={
                  <>
                    {takes} {takes === 1 ? "take" : "takes"}
                    {status !== "active" && (
                      <>
                        , <StatusLabel status={status} />
                      </>
                    )}
                  </>
                }
                side={<span className="text-[1.1rem] font-semibold">{formatMoney(paid)}</span>}
              />
            ))}
          </Section>

          <Section title="Blocked content" empty="Nothing has been blocked.">
            {data.blocked.map(({ id, userId, email, stage, category, prompt, at }) => (
              <Row
                key={id}
                title={`${stages[stage] ?? stage}: ${categories[category] ?? category}`}
                detail={
                  <>
                    <UserLink id={userId} email={email} />, <LocalDate iso={at} withTime />
                  </>
                }
              >
                {prompt && (
                  <details className="mt-2 text-[0.95rem]">
                    <summary className="cursor-pointer text-dim">Show the prompt</summary>
                    <p className="mt-2 leading-relaxed break-words">{prompt}</p>
                  </details>
                )}
              </Row>
            ))}
          </Section>

          <Section title="Failed takes" note="Credits go back to the user every time." empty="No take has failed.">
            {data.failed.map(({ id, userId, email, model, failure, detail, finishedLate, at }) => (
              <Row
                key={id}
                title={`${model}: ${failures[failure] ?? failure}`}
                detail={
                  <>
                    <UserLink id={userId} email={email} />, <LocalDate iso={at} withTime />
                    {finishedLate && ". It finished later, so fal billed us for it."}
                  </>
                }
              >
                {detail && <p className="mt-2 text-[0.95rem] leading-snug break-words text-dim">{detail}</p>}
              </Row>
            ))}
          </Section>
        </div>

        <div className="mt-14 grid gap-x-16 gap-y-14 border-t border-seam pt-12 lg:grid-cols-2">
          <section>
            <h2 className="text-[1.35rem] font-semibold">Find a user</h2>
            <div className="mt-5">
              <Form
                action={findUser}
                submit="Open account"
                pending="Searching&hellip;"
                fields={[{ name: "email", label: "Email address", type: "email", autoComplete: "off" }]}
              />
            </div>
          </section>
          <Section title="What you changed" note="This history can't be edited or deleted." empty="No changes yet.">
            {data.actions.map(({ id, details, userId, email, at }) => (
              <Row
                key={id}
                title={details}
                detail={
                  <>
                    {userId && email && (
                      <>
                        <UserLink id={userId} email={email} />,{" "}
                      </>
                    )}
                    <LocalDate iso={at} withTime />
                  </>
                }
              />
            ))}
          </Section>
        </div>
      </main>
    </>
  );
}

/** Money in, money out, and what is left. */
function Statement({ today, month }: { today: Money; month: Money }) {
  const lines: [label: string, value: (money: Money) => number][] = [
    ["Credit packs sold", (money) => money.revenue],
    ["Refunds and chargebacks", (money) => -money.returned],
    ["Stripe fees", (money) => -money.fees],
    ["fal costs", (money) => -money.fal],
  ];
  const cell = "py-3 pl-3 text-right whitespace-nowrap tabular-nums";

  return (
    <>
      <table className="mt-8 w-full text-[0.95rem] sm:text-base">
        <thead>
          <tr className="text-dim">
            <td />
            <th scope="col" className={`${cell} font-medium`}>
              Today
            </th>
            <th scope="col" className={`${cell} font-medium`}>
              This month
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map(([label, value]) => (
            <tr key={label} className="border-t border-seam">
              <th scope="row" className="py-3 text-left font-normal">
                {label}
              </th>
              {/* "+ 0" turns minus zero into zero. */}
              <td className={cell}>{formatMoney(value(today) + 0)}</td>
              <td className={cell}>{formatMoney(value(month) + 0)}</td>
            </tr>
          ))}
          <tr className="border-t border-edge font-semibold">
            <th scope="row" className="py-3 text-left">
              Profit
            </th>
            <td className={cell}>{formatMoney(today.profit)}</td>
            <td className={cell}>{formatMoney(month.profit)}</td>
          </tr>
          <tr className="text-dim">
            <th scope="row" className="py-3 text-left font-normal">
              Takes started (failed)
            </th>
            {[today, month].map(({ takes, failed }, index) => (
              <td key={index} className={cell}>
                {takes.toLocaleString("en-CA")} ({failed.toLocaleString("en-CA")})
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      <p className="mt-3 max-w-[62ch] text-[0.95rem] leading-relaxed text-dim">
        fal costs are our own estimate; compare them with your fal bill.
        {month.feesEstimated > 0 &&
          ` Stripe's exact fee is still unknown for ${month.feesEstimated} ${month.feesEstimated === 1 ? "payment" : "payments"}, so those are estimated too.`}
      </p>
    </>
  );
}

function Controls({ data }: { data: Overview }) {
  const { isPaused, pausedUntil, spentUsd, capUsd, markup, creditsOwed } = data;
  const isStopped = isPaused || pausedUntil !== null;

  return (
    <aside className="flex min-w-0 flex-col gap-8 rounded-[10px] bg-seat p-6 sm:p-8">
      <div>
        <h2 className="text-[1.35rem] font-semibold">{isStopped ? "Generation is paused" : "Generation is running"}</h2>
        <p className="mt-2 mb-5 leading-relaxed text-dim">
          {isPaused ? (
            "You paused it. Nothing new starts until you resume it."
          ) : pausedUntil ? (
            <>
              The daily cap was reached. It resumes by itself on <LocalDate iso={pausedUntil} withTime />.
            </>
          ) : (
            "Pausing stops new takes for everyone. Takes already running will finish."
          )}
        </p>
        <ConfirmButton
          key={String(isStopped)}
          action={setPaused}
          label={isStopped ? "Resume generation" : "Pause all generation"}
          confirm={isStopped ? "Yes, resume" : "Yes, pause everyone"}
          hidden={{ paused: String(!isStopped) }}
          className="button-primary"
        />
      </div>

      <SpendingMeter spentUsd={spentUsd} capUsd={capUsd} />

      <p className="border-t border-seam pt-6 leading-relaxed text-dim">
        Users hold <span className="font-semibold text-screen">{formatCredits(creditsOwed)} unused credits</span>. Keep
        enough money aside to make those takes.
      </p>

      <div className="border-t border-seam pt-6">
        <Form
          key={`${markup}-${capUsd}`}
          action={setLimits}
          submit="Save numbers"
          pending="Saving&hellip;"
          fields={[
            {
              name: "markup",
              label: "Markup",
              defaultValue: String(markup),
              autoComplete: "off",
              hint: "2 means users pay twice what fal charges us. Between 1.25 and 10.",
            },
            {
              name: "capUsd",
              label: "Daily cap in US dollars",
              defaultValue: String(capUsd),
              autoComplete: "off",
              hint: "New takes stop for the day at this amount. At most 500.",
            },
          ]}
        />
      </div>
    </aside>
  );
}

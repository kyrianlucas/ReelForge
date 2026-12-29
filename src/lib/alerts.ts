import "server-only";
import { createTransport } from "nodemailer";
import { alertsEnv } from "@/lib/env";
import { reportProblem } from "@/lib/report";
import { createAdminClient } from "@/lib/supabase/admin";

type Alert = { id: number; subject: string; body: string };

/**
 * Emails the owner every alert that hasn't been sent yet. If an email fails, the
 * alert stays in the database and the timer tries again.
 */
export async function sendAlerts(): Promise<number> {
  const { SMTP_URL, ALERT_FROM, OWNER_EMAIL } = alertsEnv();
  const database = createAdminClient();
  const { data, error } = await database.rpc("claim_alerts");
  if (error) throw new Error(`claim_alerts: ${error.message}`);
  const alerts = data as Alert[];
  if (alerts.length === 0) return 0;

  const mail = createTransport(SMTP_URL, { from: ALERT_FROM });
  let sent = 0;
  for (const { id, subject, body } of alerts) {
    try {
      await mail.sendMail({ to: OWNER_EMAIL, subject, text: body });
      const marked = await database.rpc("mark_alert_sent", { p_id: id });
      if (marked.error) throw new Error(marked.error.message);
      sent++;
    } catch (cause) {
      reportProblem("An alert was not sent", cause, String(id));
    }
  }
  return sent;
}

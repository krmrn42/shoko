import type { Config } from "@shoko/config";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * D20: Resend behind one function, with a console fallback for local development.
 *
 * Without RESEND_API_KEY outside production the whole message, links included, is logged:
 * that is how a developer (and scripts/e2e-local.sh) reads verification and invitation
 * links. In production nothing of the message is logged (security review H2/I7): no
 * recipient, no body, no link; the email is simply not sent and a warning says why.
 */
export async function sendEmail(config: Config, message: EmailMessage): Promise<void> {
  if (!config.email) {
    if (config.isProduction) {
      console.warn(
        JSON.stringify({
          severity: "WARNING",
          message: "email not sent: RESEND_API_KEY is not set",
          subject: message.subject,
        }),
      );
      return;
    }
    console.info(JSON.stringify({ level: "info", msg: "email (console fallback)", ...message }));
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.email.resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: config.email.from,
      to: [message.to],
      subject: message.subject,
      text: message.text,
    }),
  });
  if (!res.ok) {
    // The response body can quote the recipient; keep it out of errors and logs.
    await res.body?.cancel();
    throw new Error(`Resend rejected the email (${res.status})`);
  }
}

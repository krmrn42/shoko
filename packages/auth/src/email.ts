import type { Config } from "@shoko/config";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * D20: Resend behind one function, with a console fallback. Without RESEND_API_KEY the
 * message (including invitation links) is logged so local dev and pre-launch work.
 */
export async function sendEmail(config: Config, message: EmailMessage): Promise<void> {
  if (!config.email) {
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
    throw new Error(`Resend rejected the email: ${res.status} ${await res.text()}`);
  }
}

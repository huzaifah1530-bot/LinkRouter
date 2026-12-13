import type { Config } from "../config.js";
import { logger } from "../logger.js";

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

export function createMailer(config: Config): Mailer {
  if (config.MAIL_PROVIDER === "resend") {
    return {
      async send(mail) {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${config.RESEND_API_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({ from: config.MAIL_FROM, to: [mail.to], subject: mail.subject, text: mail.text }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) throw new Error(`Mail provider returned ${response.status}`);
      },
    };
  }
  return {
    async send(mail) {
      // Development only: shows the email in the server log instead of sending it.
      logger.info("Email (MAIL_PROVIDER=log)", { to: mail.to, subject: mail.subject, text: mail.text });
    },
  };
}

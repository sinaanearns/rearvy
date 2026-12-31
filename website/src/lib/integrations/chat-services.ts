export const services = {
  gmail: "Gmail",
  google_calendar: "Google Calendar",
  google_drive: "Google Drive",
  github: "GitHub",
  youtube: "YouTube",
  google_analytics: "Google Analytics",
  linkedin: "LinkedIn",
  instagram: "Instagram",
  excel: "Excel",
  slack: "Slack",
  notion: "Notion",
  facebook: "Facebook",
  shopify: "Shopify",
  stripe: "Stripe",
  razorpay: "Razorpay",
} as const;
export type Service = keyof typeof services;
const patterns: Record<Service, RegExp> = {
  gmail:
    /\b(gmail|inbox(?:es)?|(?:my|our|unread|recent|check|read|search) (?:e-?mails?|mail)|mailbox(?:es)?)\b/i,
  google_calendar:
    /\b((?:google|my|our) calendar|calendar (?:events?|availability)|free[ /-]busy|my schedule|am i free|schedule (?:a |the )?(?:meeting|viewing|call|appointment))\b/i,
  google_drive: /\bgoogle drive\b/i,
  github: /\bgithub\b/i,
  youtube: /\byoutube\b/i,
  google_analytics: /\b(google analytics|ga4)\b/i,
  linkedin: /\blinkedin\b/i,
  instagram: /\binstagram\b/i,
  excel: /\bexcel\b/i,
  slack: /\bslack\b/i,
  notion: /\bnotion\b/i,
  shopify: /\bshopify\b/i,
  stripe: /\bstripe\b/i,
  razorpay: /\brazorpay\b/i,
  facebook: /\bfacebook\b/i,
};

export function recommendServices(question: string, response = "") {
  if (/\b(?:do not|don't|never) (?:access|connect|use|check)\b/i.test(question)) return [];
  const blocked =
    /\b(?:unable|cannot|can't|couldn't|unavailable|not connected|no access|don't have access|connect your|reconnect|sign in)\b/i.test(
      response,
    );
  const request =
    /\b(check|read|access|link|integrate|import|view|how many|find|search|fetch|count|list|sync|connect|schedule|book|review|summari[sz]e|show|pull|scan|when|unread|free|availability|upload|send|post|publish)\b/i.test(
      question,
    );
  if (
    !blocked &&
    (!request || /^(?:what is|how (?:do|can) i|explain|write a tutorial)/i.test(question.trim()))
  )
    return [];
  return (Object.keys(services) as Service[]).filter(
    (id) => patterns[id].test(question) || (blocked && patterns[id].test(response)),
  );
}

export const serviceIds = Object.keys(services) as Service[];
export const slug = (service: Service) => service.replaceAll("_", "-");
export const serviceForSlug = (name: string) => serviceIds.find((id) => slug(id) === name);

export const authHosts: Record<Service, string> = {
  gmail: "accounts.google.com",
  google_calendar: "accounts.google.com",
  google_drive: "accounts.google.com",
  google_analytics: "accounts.google.com",
  youtube: "accounts.google.com",
  github: "github.com",
  excel: "login.microsoftonline.com",
  linkedin: "www.linkedin.com",
  instagram: "www.facebook.com",
  facebook: "www.facebook.com",
  notion: "api.notion.com",
  slack: "slack.com",
  stripe: "connect.stripe.com",
  razorpay: "auth.razorpay.com",
  shopify: "myshopify.com",
};

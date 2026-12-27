import { MEMBER_EMAIL_DOMAIN } from "@/lib/business-accounts/ids";

export const SIGNUP_MIN_PASSWORD_LENGTH = 8;
export const SIGNUP_MAX_NAME_LENGTH = 80;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type SignupInput = {
  fullName: string;
  email: string;
  password: string;
};

export type SignupValidationResult =
  | { ok: true; value: SignupInput }
  | { ok: false; error: string };

/** Validates and normalizes self-serve sign-up input before it reaches Firebase. */
export function validateSignupInput(input: {
  fullName: unknown;
  email: unknown;
  password: unknown;
}): SignupValidationResult {
  const fullName = typeof input.fullName === "string" ? input.fullName.trim().replace(/\s+/g, " ") : "";
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const password = typeof input.password === "string" ? input.password : "";

  if (!fullName) return { ok: false, error: "Enter your full name." };
  if (fullName.length > SIGNUP_MAX_NAME_LENGTH) {
    return { ok: false, error: `Full name must be ${SIGNUP_MAX_NAME_LENGTH} characters or fewer.` };
  }
  if (!EMAIL_PATTERN.test(email)) return { ok: false, error: "Enter a valid email address." };
  // Business member sign-ins live on this hidden domain and are only issued through owner invites.
  if (email.endsWith(`@${MEMBER_EMAIL_DOMAIN}`)) {
    return { ok: false, error: "This email domain is reserved for business sign-ins. Use your own email address." };
  }
  if (password.length < SIGNUP_MIN_PASSWORD_LENGTH) {
    return { ok: false, error: `Password must be at least ${SIGNUP_MIN_PASSWORD_LENGTH} characters.` };
  }

  return { ok: true, value: { fullName, email, password } };
}

/** Maps Firebase Auth sign-up error codes to user-facing messages. */
export function getSignupErrorMessage(error: unknown): string {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code)
      : "";

  switch (code) {
    case "auth/email-already-in-use":
      return "An account with this email already exists. Sign in instead.";
    case "auth/invalid-email":
      return "Enter a valid email address.";
    case "auth/weak-password":
    case "auth/password-does-not-meet-requirements":
      return "Choose a stronger password.";
    case "auth/operation-not-allowed":
      return "Email sign-up is not enabled. Contact support.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a moment and try again.";
    case "auth/network-request-failed":
      return "Network error. Check your internet connection and try again.";
    default:
      return "Unable to create your account. Please try again.";
  }
}

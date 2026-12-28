// The caller's platform is part of the policy receipt. It cannot be supplied by a form field.
export interface RegistrationRequest<Source extends "web" | "mobile"> {
  username: string;
  email: string;
  password: string;
  firstName: string;
  lastName?: string;
  phone?: string;
  acceptedTermsVersion: string;
  acceptedPrivacyPolicyVersion: string;
  acceptedLegalAt: string;
  acceptanceSource: Source;
}

export interface EmailVerificationReceipt {
  code: "EMAIL_VERIFICATION_REQUIRED";
}

export function isEmailVerificationReceipt(value: unknown): value is EmailVerificationReceipt {
  return !!value && typeof value === "object" && Object.keys(value).length === 1 &&
    "code" in value && value.code === "EMAIL_VERIFICATION_REQUIRED";
}

// Validate before lowercasing. Some non-ASCII characters fold to ASCII.
export function isMemberId(value: string): boolean {
  return /^[a-zA-Z0-9._-]{3,64}$/.test(value.trim());
}

interface RegistrationFields {
  firstName: string;
  lastName: string;
  email: string;
  username: string;
  phone: string;
  password: string;
  legalAccepted: boolean;
}

// Return keys only. Never interpolate form values or issuer text into an error.
export function registrationProblem(form: RegistrationFields) {
  const firstName = form.firstName.trim();
  if (firstName.length < 2 || firstName.length > 80) return "firstNameError";
  if (form.lastName.trim().length > 80) return "lastNameError";
  const email = form.email.trim();
  const [mailbox, domain, extra] = email.split("@");
  if (email.length > 120 || !mailbox || !domain || extra !== undefined || /\s/.test(email) ||
      mailbox.length > 64 || mailbox.startsWith(".") || mailbox.endsWith(".") || email.includes("..") ||
      domain.split(".").some(label => !label || label.startsWith("-") || label.endsWith("-"))) {
    return "emailError";
  }
  if (!isMemberId(form.username)) return "memberIdError";
  const phone = form.phone.trim();
  if (phone && !/^[+0-9][0-9 -]{7,19}$/.test(phone)) return "phoneError";
  const password = form.password;
  if (password.length < 8 || password.length > 128 || !/[A-Z]/.test(password) ||
      !/[a-z]/.test(password) || !/[0-9]/.test(password) || /[\r\n\u0085\u2028\u2029]/.test(password)) {
    return "passwordError";
  }
  if (form.legalAccepted !== true) return "acceptError";
  return null;
}

export function registrationFailure(status?: number, code?: string) {
  if (code === "REGISTRATION_UNCONFIRMED") return "unconfirmed";
  if (status === 409) return "conflict";
  if (status === 400) return "checkDetails";
  if (status === 429) return "rateLimited";
  // A dropped or delayed response may follow a successful account creation.
  return "unconfirmed";
}

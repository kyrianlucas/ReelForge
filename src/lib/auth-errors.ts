/** Plain-language messages for Supabase error codes. Unknown codes stay generic on purpose. */
export function authErrorMessage(code: string | undefined): string {
  switch (code) {
    case "invalid_credentials":
      return "That email and password don't match. Try again or reset your password.";
    case "over_email_send_rate_limit":
    case "over_request_rate_limit":
      return "Too many tries. Wait a minute, then try again.";
    case "captcha_failed":
      return "We couldn't check that you're a person. Wait for the check to finish, then try again.";
    case "weak_password":
      return "Choose a stronger password: at least 10 characters, with a letter and a number.";
    case "same_password":
      return "That's already your password. Choose a different one.";
    default:
      return "Something went wrong on our side. Try again in a moment.";
  }
}

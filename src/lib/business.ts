import "server-only";

/** Change this date whenever the Terms or the Privacy Policy change. */
export const LEGAL_VERSION = "2026-12-29";

/** Unused credits can be refunded for this many days after buying them. */
export const REFUND_DAYS = 14;

/**
 * Who runs ReelForge, shown on the legal and contact pages. Missing details show as
 * [brackets], and live payments stay off until they are filled in.
 */
export function getBusiness() {
  const { BUSINESS_NAME, BUSINESS_ADDRESS, BUSINESS_PROVINCE, SUPPORT_EMAIL } = process.env;
  return {
    name: BUSINESS_NAME || "[business name]",
    address: BUSINESS_ADDRESS || "[mailing address]",
    province: BUSINESS_PROVINCE || "[province]",
    email: SUPPORT_EMAIL || "[support email]",
  };
}
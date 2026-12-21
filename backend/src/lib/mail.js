"use strict";
/**
 * Mail.
 *
 * Every send is best-effort: a borrower not receiving a receipt must never roll
 * back the payment that generated it. Failures are logged and returned as
 * `emailed: false` so an officer can tell the borrower rather than assume it
 * arrived.
 */
const nodemailer = require("nodemailer");
const { termsText, penaltySentence } = require("./programTerms");   // R10: the terms are stated in the release email

/**
 * nodemailer 9.
 *
 * Pinned to 9.0.3 or later, and the reason is worth recording. Versions at or
 * below 9.0.0 carry eight advisories, several of them CRLF injection into SMTP
 * commands and message headers — meaning a value passed into an address, a
 * transport name or a header could inject additional SMTP commands.
 *
 * This service sends to addresses that came from a loan application form. That
 * is untrusted input reaching a mail transport, which is precisely the shape
 * those advisories describe, so the upgrade is not optional.
 *
 * The API surface used here — createTransport and sendMail — is unchanged
 * across the major version.
 */
let transport = null;
function get() {
  if (transport) return transport;
  if (!process.env.SMTP_HOST) return null;
  transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
  return transport;
}

// A newline in an address or subject is how header injection works. The library
// is patched, but this data originates in a form an applicant fills in, and a
// second check at the boundary costs nothing.
const singleLine = (v) => String(v ?? "").replace(/[\r\n]+/g, " ").trim();

async function send({ to, subject, text, log }) {
  to = singleLine(to);
  subject = singleLine(subject);
  if (!to) return { sent: false, reason: "no address on file" };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) {
    log?.warn({ to }, "refused to send to a malformed address");
    return { sent: false, reason: "address is not valid" };
  }
  const t = get();
  if (!t) {
    log?.warn({ to, subject }, "SMTP not configured — mail skipped");
    return { sent: false, reason: "mail not configured" };
  }
  try {
    await t.sendMail({ from: process.env.MAIL_FROM, to, subject, text });
    return { sent: true };
  } catch (err) {
    log?.error({ err, to, subject }, "mail send failed");
    return { sent: false, reason: err.message };
  }
}

const templates = {
  paymentReceived: ({ name, ref, amount, receipt, method, paidOn, balance, settled }) => ({
    subject: settled ? `Loan ${ref} fully settled` : `Payment received - ${ref}`,
    text: [
      `Dear ${name},`, "",
      `We have received ${amount} on ${paidOn} (${method}).`,
      `Official receipt: ${receipt}`,
      `Reference: ${ref}`,
      settled
        ? "Your loan is now fully settled. Thank you - you are eligible to apply again."
        : `Remaining balance: ${balance}.`,
      "", "Dagdag Puhunan - City of San Pedro, Laguna",
    ].join("\n"),
  }),
  loanReleased: ({ name, ref, amount, term, maturity, firstDue, firstAmount }) => ({
    subject: `Loan released - ${ref}`,
    text: [
      `Dear ${name},`, "",
      `${amount} has been released to you.`,
      `Term: ${term} months. Maturity: ${maturity}`,
      `First instalment: ${firstAmount} due ${firstDue}`,
      "", termsText.chargesLine("en") + ".", penaltySentence("en"),
      "", "Dagdag Puhunan - City of San Pedro, Laguna",
    ].join("\n"),
  }),
  applicationApproved: ({ name, ref, code }) => ({
    subject: "Your Dagdag Puhunan account is ready",
    text: [
      `Dear ${name},`, "",
      `Your loan application ${ref} has been approved.`,
      `Register at the portal using reference number ${code} and your full name`,
      "exactly as recorded by the office.",
      "", "Dagdag Puhunan - City of San Pedro, Laguna",
    ].join("\n"),
  }),
  passwordReset: ({ token, minutes }) => ({
    subject: "Dagdag Puhunan password reset",
    text: [
      `Your reset code is ${token}.`,
      `It expires in ${minutes} minutes and can be used once.`,
      "If you did not request this, no action is needed.",
    ].join("\n"),
  }),
};

// F1 (26 Nov): staff "Forgot your PIN?" — the code, and the notice after a change.
templates.pinReset = ({ code, minutes }) => ({
  subject: "Dagdag Puhunan: your PIN reset code",
  text: [
    `Your code to reset your Dagdag Puhunan sign-in PIN is: ${code}`, "",
    `It works once and expires in ${minutes} minutes.`,
    "If you did not ask for this, ignore this email and tell the System Administrator; your PIN has not changed.",
  ].join("\n"),
});
templates.pinChanged = ({ name, when }) => ({
  subject: "Dagdag Puhunan: your sign-in PIN was changed",
  text: [
    `Dear ${name},`, "",
    `Your Dagdag Puhunan sign-in PIN was reset with an emailed code on ${when}. You were signed out everywhere; sign in again with your password and the new PIN.`,
    "If this was not you, contact the System Administrator right away.",
  ].join("\n"),
});
// True when an email server is set up (SMTP_HOST). F1 says so plainly instead of faking a code.
const configured = () => !!process.env.SMTP_HOST;

module.exports = { send, templates, configured };

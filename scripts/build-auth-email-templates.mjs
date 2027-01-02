#!/usr/bin/env node
/**
 * Writes branded 1B Run Supabase Auth email templates.
 * Templates keep {{ .ConfirmationURL }} / {{ .Token }} and the [[EXPIRY_HUMAN]]
 * placeholder. Apply tooling fills expiry from live production mailer_otp_exp.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'supabase', 'emails');
const LOGO = 'https://1brun.com/images/email/1b-run-logo.png';
const FONT = "Avenir Next, Avenir, Helvetica Neue, Helvetica, Arial, sans-serif";

function button(href, label) {
  return `
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:28px auto 8px auto;">
                <tr>
                  <td align="center" bgcolor="#1a7dff" style="border-radius:12px;background-color:#1a7dff;">
                    <!--[if mso]>
                    <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${href}" style="height:48px;v-text-anchor:middle;width:240px;" arcsize="18%" strokecolor="#1a7dff" fillcolor="#1a7dff">
                      <w:anchorlock/>
                      <center style="color:#ffffff;font-family:Arial,sans-serif;font-size:16px;font-weight:700;">${label}</center>
                    </v:roundrect>
                    <![endif]-->
                    <!--[if !mso]><!-->
                    <a href="${href}" style="display:inline-block;padding:14px 32px;font-family:${FONT};font-size:16px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:12px;background-color:#1a7dff;">${label}</a>
                    <!--<![endif]-->
                  </td>
                </tr>
              </table>
              <p style="margin:16px 0 0 0;font-family:${FONT};font-size:13px;line-height:20px;color:#9bb0d3;text-align:center;">
                If the button does not work, copy and paste this link into your browser:<br>
                <a href="${href}" style="color:#4da3ff;word-break:break-all;">${href}</a>
              </p>`;
}

function layout({ preheader, heading, intro, extraHtml = '', notice }) {
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <meta name="x-apple-disable-message-reformatting">
  <meta name="color-scheme" content="dark">
  <meta name="supported-color-schemes" content="dark">
  <title>${heading}</title>
  <!--[if mso]>
  <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
  </noscript>
  <![endif]-->
</head>
<body style="margin:0;padding:0;background-color:#010814;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${preheader}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#010814" style="background-color:#010814;">
    <tr>
      <td align="center" style="padding:28px 16px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background-color:#03102c;border:1px solid #1a4ea8;border-radius:20px;">
          <tr>
            <td align="center" style="padding:32px 28px 8px 28px;">
              <img src="${LOGO}" width="88" height="88" alt="1B Run" style="display:block;width:88px;height:88px;border:0;border-radius:20px;">
              <p style="margin:14px 0 0 0;font-family:${FONT};font-size:13px;letter-spacing:2px;font-weight:700;color:#4da3ff;">1B RUN</p>
            </td>
          </tr>
          <tr>
            <td style="padding:12px 28px 8px 28px;">
              <h1 style="margin:0;font-family:${FONT};font-size:28px;line-height:34px;font-weight:700;color:#ffffff;text-align:center;">${heading}</h1>
              <p style="margin:16px 0 0 0;font-family:${FONT};font-size:16px;line-height:24px;color:#d6e4ff;text-align:center;">${intro}</p>
              ${extraHtml}
              <p style="margin:24px 0 0 0;font-family:${FONT};font-size:14px;line-height:22px;color:#9bb0d3;text-align:center;">${notice}</p>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:8px 28px 28px 28px;">
              <p style="margin:24px 0 0 0;padding-top:18px;border-top:1px solid #16356f;font-family:${FONT};font-size:12px;line-height:18px;color:#7f93b8;text-align:center;">© 2027 1B Run.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`;
}

const expiryNotice =
  'This link expires in [[EXPIRY_HUMAN]] and can be used only once. If you did not request this email, you can ignore it. Your password will stay the same.';

const templates = {
  'recovery.html': layout({
    preheader: 'Reset your 1B Run password.',
    heading: 'Reset Your Password',
    intro:
      'We received a request to reset the password for your 1B Run account. Use the button below to choose a new password.',
    extraHtml: button('{{ .ConfirmationURL }}', 'Reset Password'),
    notice: expiryNotice,
  }),
  'confirmation.html': layout({
    preheader: 'Confirm your 1B Run email address.',
    heading: 'Confirm Your Email',
    intro:
      'Confirm this email address to finish setting up your 1B Run account.',
    extraHtml: button('{{ .ConfirmationURL }}', 'Confirm Email'),
    notice:
      'This link expires in [[EXPIRY_HUMAN]] and can be used only once. If you did not create a 1B Run account, you can ignore this email.',
  }),
  'magic-link.html': layout({
    preheader: 'Your 1B Run sign-in link.',
    heading: 'Sign In to 1B Run',
    intro: 'Use the button below to sign in to your 1B Run account.',
    extraHtml: button('{{ .ConfirmationURL }}', 'Sign In'),
    notice:
      'This link expires in [[EXPIRY_HUMAN]] and can be used only once. If you did not request a sign-in link, you can ignore this email.',
  }),
  'email-change.html': layout({
    preheader: 'Confirm your new 1B Run email address.',
    heading: 'Confirm Your New Email',
    intro:
      'Confirm {{ .NewEmail }} as the new email address for your 1B Run account.',
    extraHtml: button('{{ .ConfirmationURL }}', 'Confirm New Email'),
    notice:
      'This link expires in [[EXPIRY_HUMAN]] and can be used only once. If you did not request this change, you can ignore this email.',
  }),
  'invite.html': layout({
    preheader: 'You are invited to 1B Run.',
    heading: 'You Are Invited',
    intro: 'You have been invited to create a 1B Run account. Use the button below to accept.',
    extraHtml: button('{{ .ConfirmationURL }}', 'Accept Invitation'),
    notice:
      'This link expires in [[EXPIRY_HUMAN]] and can be used only once. If you were not expecting this invitation, you can ignore this email.',
  }),
  'reauthentication.html': layout({
    preheader: 'Your 1B Run verification code.',
    heading: 'Your Verification Code',
    intro: 'Use this code to verify your identity and continue.',
    extraHtml: `<p style="margin:24px 0 0 0;font-family:${FONT};font-size:32px;line-height:40px;letter-spacing:6px;font-weight:700;color:#ffffff;text-align:center;">{{ .Token }}</p>`,
    notice:
      'This code expires in [[EXPIRY_HUMAN]] and can be used only once. If you did not request it, you can ignore this email.',
  }),
  'password-changed.html': layout({
    preheader: 'Your 1B Run password was changed.',
    heading: 'Your Password Was Changed',
    intro: 'The password for your 1B Run account was recently changed.',
    notice:
      'If you made this change, no further action is needed. If you did not change your password, reset it immediately and contact 1B Run support.',
  }),
  'email-changed.html': layout({
    preheader: 'Your 1B Run email address was changed.',
    heading: 'Your Email Address Was Changed',
    intro: 'The email address for your 1B Run account was changed from {{ .OldEmail }} to {{ .Email }}.',
    notice:
      'If you made this change, no further action is needed. If you did not request it, contact 1B Run support immediately.',
  }),
  'identity-linked.html': layout({
    preheader: 'A sign-in method was linked to your 1B Run account.',
    heading: 'A Sign-In Method Was Linked',
    intro: 'Your {{ .Provider }} account was linked as a sign-in method for your 1B Run account.',
    notice:
      'If you made this change, no further action is needed. If you did not request it, contact 1B Run support immediately.',
  }),
  'identity-unlinked.html': layout({
    preheader: 'A sign-in method was removed from your 1B Run account.',
    heading: 'A Sign-In Method Was Removed',
    intro: 'Your {{ .Provider }} account was removed as a sign-in method for your 1B Run account.',
    notice:
      'If you made this change, no further action is needed. If you did not request it, contact 1B Run support immediately.',
  }),
  'mfa-enrolled.html': layout({
    preheader: 'A verification method was added to your 1B Run account.',
    heading: 'A Verification Method Was Added',
    intro: 'Sign-in verification method {{ .FactorType }} was added to your 1B Run account.',
    notice:
      'If you made this change, no further action is needed. If you did not request it, contact 1B Run support immediately.',
  }),
  'mfa-unenrolled.html': layout({
    preheader: 'A verification method was removed from your 1B Run account.',
    heading: 'A Verification Method Was Removed',
    intro: 'Sign-in verification method {{ .FactorType }} was removed from your 1B Run account.',
    notice:
      'If you made this change, no further action is needed. If you did not request it, contact 1B Run support immediately.',
  }),
  'phone-changed.html': layout({
    preheader: 'Your 1B Run phone number was changed.',
    heading: 'Your Phone Number Was Changed',
    intro: 'The phone number for your 1B Run account was changed from {{ .OldPhone }} to {{ .Phone }}.',
    notice:
      'If you made this change, no further action is needed. If you did not request it, contact 1B Run support immediately.',
  }),
};

fs.mkdirSync(OUT, { recursive: true });
for (const [name, html] of Object.entries(templates)) {
  fs.writeFileSync(path.join(OUT, name), html);
}
console.log(`Wrote ${Object.keys(templates).length} templates to supabase/emails`);

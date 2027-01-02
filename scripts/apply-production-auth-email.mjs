#!/usr/bin/env node
/**
 * Production Auth email branding for 1B Run.
 *
 * Reads secrets from the environment or local ignored env files. Never prints
 * SMTP passwords, API keys, access tokens, or full email addresses.
 *
 *   node scripts/apply-production-auth-email.mjs
 *     Inspect public Auth settings, DNS, and credential presence.
 *
 *   node scripts/apply-production-auth-email.mjs --setup-domain
 *     Create/verify the Resend domain and add missing Vercel DNS records.
 *
 *   APPROVE_PRODUCTION_AUTH_EMAIL=1 node scripts/apply-production-auth-email.mjs --apply
 *     Apply Resend SMTP, branded templates, sender, subjects, Site URL, and
 *     the /reset-password redirect allow-list entry.
 *
 *   APPROVE_PRODUCTION_AUTH_EMAIL=1 node scripts/apply-production-auth-email.mjs --send-test
 *     Send a recovery email to the production developer staff account.
 *
 * Required for live apply:
 *   RESEND_API_KEY
 *   SUPABASE_ACCESS_TOKEN
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { assertProductionDbUrl, loadProductionEnv } from './load-production-env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROD_REF = 'rqogjyjfatnyuoorvyix';
const SITE = 'https://1brun.com';
const RESET_URL = `${SITE}/reset-password`;
const SENDER_NAME = '1B Run';
const SENDER_EMAIL = 'noreply@1brun.com';
const DOMAIN = '1brun.com';

const SUBJECTS = {
  mailer_subjects_recovery: 'Reset Your 1B Run Password',
  mailer_subjects_confirmation: 'Confirm Your 1B Run Email',
  mailer_subjects_magic_link: 'Your 1B Run Sign-In Link',
  mailer_subjects_email_change: 'Confirm Your New 1B Run Email',
  mailer_subjects_invite: 'You Are Invited to 1B Run',
  mailer_subjects_reauthentication: 'Your 1B Run Verification Code',
  mailer_subjects_password_changed_notification: 'Your 1B Run Password Was Changed',
  mailer_subjects_email_changed_notification: 'Your 1B Run Email Address Was Changed',
  mailer_subjects_identity_linked_notification: 'A Sign-In Method Was Linked to 1B Run',
  mailer_subjects_identity_unlinked_notification: 'A Sign-In Method Was Removed from 1B Run',
  mailer_subjects_mfa_factor_enrolled_notification: 'A Verification Method Was Added to 1B Run',
  mailer_subjects_mfa_factor_unenrolled_notification: 'A Verification Method Was Removed from 1B Run',
  mailer_subjects_phone_changed_notification: 'Your 1B Run Phone Number Was Changed',
};

const TEMPLATE_FILES = {
  mailer_templates_recovery_content: 'recovery.html',
  mailer_templates_confirmation_content: 'confirmation.html',
  mailer_templates_magic_link_content: 'magic-link.html',
  mailer_templates_email_change_content: 'email-change.html',
  mailer_templates_invite_content: 'invite.html',
  mailer_templates_reauthentication_content: 'reauthentication.html',
  mailer_templates_password_changed_notification_content: 'password-changed.html',
  mailer_templates_email_changed_notification_content: 'email-changed.html',
  mailer_templates_identity_linked_notification_content: 'identity-linked.html',
  mailer_templates_identity_unlinked_notification_content: 'identity-unlinked.html',
  mailer_templates_mfa_factor_enrolled_notification_content: 'mfa-enrolled.html',
  mailer_templates_mfa_factor_unenrolled_notification_content: 'mfa-unenrolled.html',
  mailer_templates_phone_changed_notification_content: 'phone-changed.html',
};

function readEnvFile(name) {
  const file = path.join(ROOT, name);
  if (!fs.existsSync(file)) return {};
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return out;
}

function loadSecrets() {
  const files = {
    ...readEnvFile('.env.production.local'),
    ...readEnvFile('.env.local'),
    ...readEnvFile('.env.resend.local'),
  };
  const pick = (key) => (process.env[key] || files[key] || '').trim();
  return {
    resendKey: pick('RESEND_API_KEY'),
    supabaseToken: pick('SUPABASE_ACCESS_TOKEN'),
    publicUrl: pick('NEXT_PUBLIC_SUPABASE_URL') || pick('PRODUCTION_SUPABASE_URL'),
    publicKey: pick('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY') || pick('NEXT_PUBLIC_SUPABASE_ANON_KEY'),
  };
}

function maskEmail(email) {
  const value = String(email || '');
  const at = value.indexOf('@');
  if (at < 1) return '(hidden)';
  return `${value[0]}***@${value.slice(at + 1)}`;
}

function humanExpiry(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error('Production mailer_otp_exp is missing or invalid.');
  }
  if (n % 86400 === 0) {
    const days = n / 86400;
    return days === 1 ? '24 hours' : `${days} days`;
  }
  if (n % 3600 === 0) {
    const hours = n / 3600;
    return hours === 1 ? '1 hour' : `${hours} hours`;
  }
  if (n % 60 === 0) {
    const minutes = n / 60;
    return minutes === 1 ? '1 minute' : `${minutes} minutes`;
  }
  return `${n} seconds`;
}

function readTemplate(name, expiryHuman) {
  const html = fs.readFileSync(path.join(ROOT, 'supabase', 'emails', name), 'utf8');
  if (!html.includes('© 2027 1B Run.')) {
    throw new Error(`${name} is missing the 1B Run footer.`);
  }
  if (/supabase/i.test(html.replace(/\{\{[^}]+\}\}/g, ''))) {
    throw new Error(`${name} still contains visible Supabase branding.`);
  }
  return html.replaceAll('[[EXPIRY_HUMAN]]', expiryHuman);
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, options);
  const text = await res.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text.slice(0, 300) };
  }
  return { ok: res.ok, status: res.status, body };
}

function quoteArg(value) {
  const text = String(value);
  if (!/[\s"&<>|^%;]/.test(text)) return text;
  return `"${text.replace(/"/g, '\\"')}"`;
}

function vercel(args) {
  const command = ['npx', 'vercel', ...args.map(quoteArg)].join(' ');
  const result = spawnSync(command, {
    cwd: ROOT,
    encoding: 'utf8',
    shell: true,
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
  };
}

function listDns() {
  const result = vercel(['dns', 'ls', DOMAIN]);
  if (result.status !== 0) {
    throw new Error('Could not list Vercel DNS records for 1brun.com.');
  }
  return `${result.stdout}\n${result.stderr}`;
}

function dnsHas(listing, name, type, value) {
  const hay = listing.toLowerCase();
  return hay.includes(String(name).toLowerCase()) && hay.includes(String(type).toLowerCase()) && hay.includes(String(value).toLowerCase());
}

async function inspectPublicAuth(secrets) {
  if (!secrets.publicUrl.includes(PROD_REF) || !secrets.publicKey) {
    return { error: 'Missing production public Auth URL or publishable key.' };
  }
  const { status, body } = await fetchJson(`${secrets.publicUrl.replace(/\/$/, '')}/auth/v1/settings`, {
    headers: { apikey: secrets.publicKey, Authorization: `Bearer ${secrets.publicKey}` },
  });
  return {
    status,
    disable_signup: body?.disable_signup,
    mailer_autoconfirm: body?.mailer_autoconfirm,
    external_email: body?.external?.email,
  };
}

async function getAuthConfig(token) {
  const { ok, status, body } = await fetchJson(`https://api.supabase.com/v1/projects/${PROD_REF}/config/auth`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!ok) {
    throw new Error(`Could not read production Auth config (${status}).`);
  }
  return body;
}

function summarizeAuth(config) {
  return {
    site_url: config.site_url || null,
    uri_allow_list: config.uri_allow_list || null,
    mailer_otp_exp: config.mailer_otp_exp ?? null,
    expiry_human: config.mailer_otp_exp ? humanExpiry(config.mailer_otp_exp) : null,
    mailer_autoconfirm: config.mailer_autoconfirm ?? null,
    smtp_host: config.smtp_host || null,
    smtp_port: config.smtp_port || null,
    smtp_admin_email: config.smtp_admin_email || null,
    smtp_sender_name: config.smtp_sender_name || null,
    smtp_pass_configured: Boolean(config.smtp_pass),
    recovery_subject: config.mailer_subjects_recovery || null,
    recovery_template_has_1brun: String(config.mailer_templates_recovery_content || '').includes('1B Run'),
    recovery_template_mentions_supabase: /supabase/i.test(String(config.mailer_templates_recovery_content || '')),
    rate_limit_email_sent: config.rate_limit_email_sent ?? null,
    notifications: {
      password_changed: config.mailer_notifications_password_changed_enabled ?? null,
      email_changed: config.mailer_notifications_email_changed_enabled ?? null,
      phone_changed: config.mailer_notifications_phone_changed_enabled ?? null,
      mfa_enrolled: config.mailer_notifications_mfa_factor_enrolled_enabled ?? null,
      mfa_unenrolled: config.mailer_notifications_mfa_factor_unenrolled_enabled ?? null,
      identity_linked: config.mailer_notifications_identity_linked_enabled ?? null,
      identity_unlinked: config.mailer_notifications_identity_unlinked_enabled ?? null,
    },
  };
}

async function resend(pathname, key, options = {}) {
  return fetchJson(`https://api.resend.com${pathname}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
}

function vercelRecordName(name) {
  const value = String(name || '').replace(/\.$/, '');
  if (!value || value === DOMAIN) return '';
  if (value.endsWith(`.${DOMAIN}`)) return value.slice(0, -(DOMAIN.length + 1));
  return value;
}

async function setupDomain(secrets) {
  if (!secrets.resendKey) {
    throw new Error('RESEND_API_KEY is required to set up the Resend domain.');
  }
  const listed = await resend('/domains', secrets.resendKey);
  if (!listed.ok) throw new Error(`Could not list Resend domains (${listed.status}).`);
  let domain = (listed.body?.data || []).find((item) => item.name === DOMAIN);
  if (!domain) {
    const created = await resend('/domains', secrets.resendKey, {
      method: 'POST',
      body: JSON.stringify({
        name: DOMAIN,
        region: 'us-east-1',
      }),
    });
    if (!created.ok) throw new Error(`Could not create Resend domain (${created.status}).`);
    domain = created.body;
  } else {
    const detail = await resend(`/domains/${domain.id}`, secrets.resendKey);
    if (detail.ok) domain = detail.body;
    await resend(`/domains/${domain.id}`, secrets.resendKey, {
      method: 'PATCH',
      body: JSON.stringify({ open_tracking: false, click_tracking: false }),
    });
  }

  const records = Array.isArray(domain.records) ? domain.records : [];
  if (!records.length) {
    throw new Error('Resend did not return DNS records for 1brun.com.');
  }

  const listing = listDns();
  const added = [];
  for (const record of records) {
    if (String(record.record || '').toLowerCase() === 'tracking') continue;
    const type = String(record.type || '').toUpperCase();
    const name = vercelRecordName(record.name) || '@';
    const value = String(record.value || '').replace(/^"|"$/g, '');
    if (!type || !value) continue;
    if (dnsHas(listing, name === '@' ? DOMAIN : name, type, value)) continue;
    const args = ['dns', 'add', DOMAIN, name, type, value];
    if (type === 'MX') args.push(String(record.priority ?? 10));
    const result = vercel(args);
    if (result.status !== 0) {
      throw new Error(`Could not add Vercel DNS ${type} ${name || '@'}.`);
    }
    added.push({ type, name: name || '@', value, priority: record.priority ?? null });
  }

  if (!dnsHas(listDns(), '_dmarc', 'TXT', 'v=DMARC1')) {
    const dmarc = vercel(['dns', 'add', DOMAIN, '_dmarc', 'TXT', 'v=DMARC1; p=none;']);
    if (dmarc.status === 0) {
      added.push({ type: 'TXT', name: '_dmarc', value: 'v=DMARC1; p=none;', priority: null });
    }
  }

  const verified = await resend(`/domains/${domain.id}/verify`, secrets.resendKey, { method: 'POST' });
  const detail = await resend(`/domains/${domain.id}`, secrets.resendKey);
  return {
    domain: DOMAIN,
    status: detail.body?.status || domain.status || null,
    verify_status: verified.status,
    records: records.map((record) => ({
      record: record.record,
      type: record.type,
      name: vercelRecordName(record.name) || '@',
      value: record.value,
      priority: record.priority ?? null,
      status: record.status || null,
    })),
    added,
    dns: listDns(),
  };
}

function mergedAllowList(current) {
  const items = String(current || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  for (const needed of [SITE, `${SITE}/`, RESET_URL, 'https://www.1brun.com', 'https://www.1brun.com/reset-password']) {
    if (!items.includes(needed)) items.push(needed);
  }
  return items.join(',');
}

async function applyAuth(secrets) {
  if (process.env.APPROVE_PRODUCTION_AUTH_EMAIL !== '1') {
    throw new Error('Refusing production Auth apply without APPROVE_PRODUCTION_AUTH_EMAIL=1.');
  }
  if (!secrets.resendKey || !secrets.supabaseToken) {
    throw new Error('RESEND_API_KEY and SUPABASE_ACCESS_TOKEN are required to apply production Auth email.');
  }

  const domainSetup = await setupDomain(secrets);
  if (domainSetup.status !== 'verified') {
    throw new Error(`Resend domain 1brun.com is ${domainSetup.status || 'unverified'}. Finish DNS verification first.`);
  }

  const current = await getAuthConfig(secrets.supabaseToken);
  const expiryHuman = humanExpiry(current.mailer_otp_exp);
  const payload = {
    site_url: SITE,
    uri_allow_list: mergedAllowList(current.uri_allow_list),
    external_email_enabled: true,
    smtp_host: 'smtp.resend.com',
    smtp_port: '465',
    smtp_user: 'resend',
    smtp_pass: secrets.resendKey,
    smtp_admin_email: SENDER_EMAIL,
    smtp_sender_name: SENDER_NAME,
    rate_limit_email_sent: Math.max(Number(current.rate_limit_email_sent) || 0, 30),
    ...SUBJECTS,
  };
  for (const [key, file] of Object.entries(TEMPLATE_FILES)) {
    payload[key] = readTemplate(file, expiryHuman);
  }

  const patched = await fetchJson(`https://api.supabase.com/v1/projects/${PROD_REF}/config/auth`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${secrets.supabaseToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!patched.ok) {
    const message = patched.body?.message || patched.body?.error || patched.body?.msg || `status ${patched.status}`;
    throw new Error(`Production Auth email apply failed: ${message}`);
  }

  const after = await getAuthConfig(secrets.supabaseToken);
  return {
    domain: domainSetup,
    expiry_human: expiryHuman,
    before: summarizeAuth(current),
    after: summarizeAuth(after),
  };
}

async function lookupDeveloperEmail() {
  const env = loadProductionEnv();
  const dbUrl = assertProductionDbUrl(env.PRODUCTION_DATABASE_URL || process.env.PRODUCTION_DATABASE_URL);
  const require = createRequire(path.join(ROOT, 'tmp/pg-client/package.json'));
  const pg = require('pg');
  const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const res = await client.query(`
      SELECT u.email
      FROM public.staff_roles r
      JOIN auth.users u ON u.id = r.user_id
      WHERE r.role = 'developer'
        AND u.email IS NOT NULL
        AND coalesce(u.is_anonymous, false) = false
      ORDER BY u.created_at
    `);
    await client.query('COMMIT');
    return res.rows.map((row) => row.email).filter(Boolean);
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw error;
  } finally {
    await client.end();
  }
}

async function sendTest(secrets) {
  if (process.env.APPROVE_PRODUCTION_AUTH_EMAIL !== '1') {
    throw new Error('Refusing production recovery send without APPROVE_PRODUCTION_AUTH_EMAIL=1.');
  }
  if (!secrets.supabaseToken) {
    throw new Error('SUPABASE_ACCESS_TOKEN is required before sending a branded recovery test.');
  }
  const config = summarizeAuth(await getAuthConfig(secrets.supabaseToken));
  if (config.smtp_host !== 'smtp.resend.com' || config.smtp_admin_email !== SENDER_EMAIL || config.smtp_sender_name !== SENDER_NAME) {
    throw new Error('Production SMTP is not yet branded as 1B Run. Apply Auth email first.');
  }
  if (!secrets.publicUrl.includes(PROD_REF) || !secrets.publicKey) {
    throw new Error('Missing production public Auth URL or publishable key.');
  }
  const emails = await lookupDeveloperEmail();
  if (emails.length !== 1) {
    throw new Error(`Expected one developer staff email, found ${emails.length}.`);
  }
  const email = emails[0];
  const sent = await fetchJson(`${secrets.publicUrl.replace(/\/$/, '')}/auth/v1/recover`, {
    method: 'POST',
    headers: {
      apikey: secrets.publicKey,
      Authorization: `Bearer ${secrets.publicKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, redirect_to: RESET_URL }),
  });
  return {
    recipient: maskEmail(email),
    status: sent.status,
    ok: sent.ok,
    error: sent.ok ? null : sent.body?.msg || sent.body?.error_description || sent.body?.error || 'recover failed',
  };
}

function remainingSteps(secrets) {
  const steps = [];
  if (!secrets.resendKey) {
    steps.push('Create or sign in to Resend, add 1brun.com, and save RESEND_API_KEY in .env.local.');
  }
  if (!secrets.supabaseToken) {
    steps.push('Create a Supabase access token and save SUPABASE_ACCESS_TOKEN in .env.local.');
  }
  return steps;
}

const args = new Set(process.argv.slice(2));
const secrets = loadSecrets();
const report = {
  credentials: {
    resend_api_key: Boolean(secrets.resendKey),
    supabase_access_token: Boolean(secrets.supabaseToken),
  },
  public_auth: await inspectPublicAuth(secrets),
  dns: listDns(),
};

if (secrets.supabaseToken) {
  report.auth_config = summarizeAuth(await getAuthConfig(secrets.supabaseToken));
}

if (args.has('--setup-domain')) {
  report.domain = await setupDomain(secrets);
}
if (args.has('--apply')) {
  report.apply = await applyAuth(secrets);
}
if (args.has('--send-test')) {
  report.send_test = await sendTest(secrets);
}

report.remaining = remainingSteps(secrets);
console.log(JSON.stringify(report, null, 2));
if (report.remaining.length && !args.has('--apply') && !args.has('--setup-domain')) {
  process.exitCode = 0;
}

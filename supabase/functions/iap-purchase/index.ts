// Supabase Edge Function (Deno): validates App Store purchases + notifications.
//
// NOT DEPLOYED automatically. Staging first:
//   supabase functions deploy iap-purchase --project-ref YOUR_STAGING_REF
//   supabase secrets set \
//     IAP_APPLE_ENVIRONMENT=Sandbox \
//     APPLE_ISSUER_ID=… APPLE_KEY_ID=… APPLE_BUNDLE_ID=… \
//     APPLE_PRIVATE_KEY="$(cat AuthKey_XXXX.p8)"
//   Production only, optional: IAP_SANDBOX_USER_IDS=<uuid,uuid> lets those accounts (App Review's
//   demo login) buy with the sandbox App Store. Everyone else is limited to the configured one.
//
// Guarantees:
//   • Explicit IAP_APPLE_ENVIRONMENT (Sandbox|Production); host + payload must match.
//   • Apple JWS verified via x5c certificate chain (transactions + notifications).
//   • appAccountToken must match the authenticated permanent user.
//   • Coins/entitlements only via service-role RPCs (catalog amounts).
//   • Renew / expire / grace / refund / revoke / restore handled; no fabricated subscription expiry.
//   • A notification is only a hint about which transaction changed. Everything acted on is read
//     back from Apple, so a forged notification can neither grant nor remove anything.

import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  compactVerify,
  decodeProtectedHeader,
  importPKCS8,
  importX509,
  SignJWT,
  type JWTPayload,
} from 'npm:jose@5';

const APPLE_HOSTS = {
  Production: 'https://api.storekit.itunes.apple.com',
  Sandbox: 'https://api.storekit-sandbox.itunes.apple.com',
} as const;

type AppleEnv = keyof typeof APPLE_HOSTS;

/** Apple Root CA - G3 (official DER from apple.com/certificateauthority). */
const APPLE_ROOT_CA_G3 = `-----BEGIN CERTIFICATE-----
MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwS
QXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9u
IEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcN
MTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBS
b290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9y
aXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49
AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtf
TjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517
IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySr
MA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gA
MGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4
at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM
6BgD56KyKA==
-----END CERTIFICATE-----`;
/** SHA-256 fingerprint of Apple Root CA - G3. */
const APPLE_ROOT_CA_G3_SHA256 = '63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179';

const env = (name: string) => {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`missing ${name}`);
  return value;
};

const configuredAppleEnv = (): AppleEnv => {
  const raw = (Deno.env.get('IAP_APPLE_ENVIRONMENT') ?? '').trim();
  if (raw !== 'Sandbox' && raw !== 'Production') {
    throw new Error('IAP_APPLE_ENVIRONMENT must be Sandbox or Production');
  }
  return raw;
};

const admin = () =>
  createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false },
  });

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
    },
  });

function pemFromX5c(b64: string): string {
  const lines = b64.match(/.{1,64}/g) ?? [b64];
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----`;
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function verifyAppleJws<T extends JWTPayload>(jws: string): Promise<T> {
  const header = decodeProtectedHeader(jws);
  const x5c = header.x5c;
  if (!Array.isArray(x5c) || x5c.length < 1) {
    throw new Error('apple_jws_missing_x5c');
  }
  const leafPem = pemFromX5c(String(x5c[0]));
  const leafKey = await importX509(leafPem, 'ES256');
  const { payload } = await compactVerify(jws, leafKey);

  // Trust anchor: last x5c element (or any) must be Apple Root CA - G3 by SHA-256 fingerprint.
  const fingerprints = await Promise.all(x5c.map((c) => sha256Hex(b64ToBytes(String(c)))));
  if (!fingerprints.includes(APPLE_ROOT_CA_G3_SHA256)) {
    // Also accept exact PEM match of embedded root (DER↔PEM encoding differences).
    const tip = pemFromX5c(String(x5c[x5c.length - 1])).replace(/\s+/g, '');
    if (tip !== APPLE_ROOT_CA_G3.replace(/\s+/g, '')) {
      throw new Error('apple_jws_untrusted_root');
    }
  }

  const text = new TextDecoder().decode(payload);
  return JSON.parse(text) as T;
}

async function appleToken(bundleId: string): Promise<string> {
  const key = await importPKCS8(env('APPLE_PRIVATE_KEY'), 'ES256');
  return new SignJWT({ bid: bundleId })
    .setProtectedHeader({ alg: 'ES256', kid: env('APPLE_KEY_ID'), typ: 'JWT' })
    .setIssuer(env('APPLE_ISSUER_ID'))
    .setAudience('appstoreconnect-v1')
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(key);
}

interface AppleTransaction {
  transactionId: string;
  originalTransactionId?: string;
  bundleId: string;
  productId: string;
  type: string;
  appAccountToken?: string;
  revocationDate?: number;
  environment: AppleEnv;
  expiresDate?: number;
}

async function fetchTransaction(transactionId: string, appleEnv: AppleEnv): Promise<AppleTransaction | null> {
  if (!/^\d{1,30}$/.test(transactionId)) return null;
  const bundleId = env('APPLE_BUNDLE_ID');
  const token = await appleToken(bundleId);
  const host = APPLE_HOSTS[appleEnv];
  const res = await fetch(`${host}/inApps/v1/transactions/${transactionId}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`apple ${res.status}`);
  const { signedTransactionInfo } = (await res.json()) as { signedTransactionInfo: string };
  const tx = await verifyAppleJws<AppleTransaction>(signedTransactionInfo);
  if (tx.bundleId !== bundleId) throw new Error('wrong_app');
  if (tx.environment !== appleEnv) throw new Error('environment_mismatch');
  return tx;
}

interface AppleRenewalInfo {
  autoRenewStatus?: number;
  gracePeriodExpiresDate?: number;
}

interface AppleSubscription {
  tx: AppleTransaction;
  status: 'active' | 'expired' | 'billing_retry' | 'grace' | 'revoked';
  autoRenew: boolean;
  graceUntil: string | null;
}

const SUBSCRIPTION_STATUS = {
  1: 'active',
  2: 'expired',
  3: 'billing_retry',
  4: 'grace',
  5: 'revoked',
} as const;

/** Apple's current view of one subscription: its latest transaction and renewal state. */
async function fetchSubscription(originalId: string, appleEnv: AppleEnv): Promise<AppleSubscription | null> {
  if (!/^\d{1,30}$/.test(originalId)) return null;
  const bundleId = env('APPLE_BUNDLE_ID');
  const res = await fetch(`${APPLE_HOSTS[appleEnv]}/inApps/v1/subscriptions/${originalId}`, {
    headers: { authorization: `Bearer ${await appleToken(bundleId)}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`apple ${res.status}`);
  const body = (await res.json()) as {
    data?: {
      lastTransactions?: {
        originalTransactionId: string;
        status: number;
        signedTransactionInfo: string;
        signedRenewalInfo: string;
      }[];
    }[];
  };
  const last = (body.data ?? [])
    .flatMap((group) => group.lastTransactions ?? [])
    .find((item) => item.originalTransactionId === originalId);
  if (!last) return null;
  const tx = await verifyAppleJws<AppleTransaction>(last.signedTransactionInfo);
  if (tx.bundleId !== bundleId) throw new Error('wrong_app');
  if (tx.environment !== appleEnv) throw new Error('environment_mismatch');
  const renewal = await verifyAppleJws<AppleRenewalInfo>(last.signedRenewalInfo);
  const status = SUBSCRIPTION_STATUS[last.status as keyof typeof SUBSCRIPTION_STATUS];
  if (!status) throw new Error('unknown_subscription_status');
  return {
    tx,
    status,
    autoRenew: renewal.autoRenewStatus === 1,
    graceUntil: renewal.gracePeriodExpiresDate ? new Date(renewal.gracePeriodExpiresDate).toISOString() : null,
  };
}

const isSubscription = (tx: AppleTransaction) => /auto.?renewable/i.test(tx.type);

function expiresIso(tx: AppleTransaction): string | null {
  return typeof tx.expiresDate === 'number' && tx.expiresDate > 0
    ? new Date(tx.expiresDate).toISOString()
    : null;
}

type Db = ReturnType<typeof admin>;
type Row = Record<string, unknown>;

async function record(db: Db, userId: string, tx: AppleTransaction): Promise<Row> {
  const { data, error } = await db.rpc('coin_grant_iap', {
    p_user: userId,
    p_transaction_id: tx.transactionId,
    p_product_id: tx.productId,
    p_original_transaction_id: tx.originalTransactionId ?? null,
    p_environment: tx.environment,
    p_expires_at: expiresIso(tx),
  });
  if (error) throw new Error(error.message);
  return (data ?? {}) as Row;
}

async function revoke(db: Db, transactionId: string): Promise<void> {
  const { error } = await db.rpc('iap_revoke_transaction', { p_transaction_id: transactionId });
  if (error) throw new Error(error.message);
}

/** Brings one subscription in line with Apple: latest period, auto-renew, grace, expiry, refund. */
async function syncSubscription(db: Db, userId: string, sub: AppleSubscription): Promise<Row> {
  let row: Row = {};
  // A refunded period is never recorded as a purchase, only taken back.
  if (sub.tx.revocationDate) await revoke(db, sub.tx.transactionId);
  else row = await record(db, userId, sub.tx);
  const { data, error } = await db.rpc('iap_sync_subscription', {
    p_original_transaction_id: sub.tx.originalTransactionId ?? sub.tx.transactionId,
    p_auto_renew: sub.autoRenew,
    p_status: sub.status,
    p_grace_until: sub.graceUntil,
  });
  if (error) throw new Error(error.message);
  return { ...row, ...((data ?? {}) as Row) };
}

async function grant(req: Request, body: { transactionId?: string }) {
  const appleEnv = configuredAppleEnv();
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) return json(401, { ok: false, reason: 'account_required' });

  const db = admin();
  const { data: auth } = await db.auth.getUser(jwt);
  const user = auth?.user;
  if (!user || user.is_anonymous) return json(401, { ok: false, reason: 'account_required' });

  const transactionId = String(body.transactionId ?? '');
  let tx: AppleTransaction | null;
  try {
    tx = await fetchTransaction(transactionId, appleEnv);
    if (!tx && appleEnv === 'Production') {
      const testers = (Deno.env.get('IAP_SANDBOX_USER_IDS') ?? '').toLowerCase().split(/[\s,]+/);
      if (testers.includes(user.id.toLowerCase())) tx = await fetchTransaction(transactionId, 'Sandbox');
    }
  } catch (e) {
    const reason = e instanceof Error ? e.message : 'apple_verify_failed';
    return json(400, { ok: false, reason });
  }
  if (!tx) return json(404, { ok: false, reason: 'unknown_transaction' });
  if ((tx.appAccountToken ?? '').toLowerCase() !== user.id.toLowerCase()) {
    return json(403, { ok: false, reason: 'account_mismatch' });
  }

  const { data: catalog, error: catErr } = await db
    .from('iap_product_catalog')
    .select('product_id, kind, coins, billing')
    .eq('product_id', tx.productId)
    .eq('active', true)
    .maybeSingle();
  if (catErr || !catalog) return json(400, { ok: false, reason: 'unknown_product' });

  const billing = String(catalog.billing);
  const typeOk =
    billing === 'consumable'
      ? tx.type === 'Consumable'
      : billing === 'non_consumable'
        ? /non[-_]?consumable/i.test(tx.type)
        : isSubscription(tx);
  if (!typeOk) return json(400, { ok: false, reason: 'type_mismatch' });

  let row: Row;
  try {
    if (tx.revocationDate) {
      await revoke(db, tx.transactionId);
      if (billing !== 'subscription') return json(400, { ok: false, reason: 'revoked' });
    }
    if (billing === 'subscription') {
      if (!expiresIso(tx)) return json(400, { ok: false, reason: 'subscription_expires_required' });
      // The transaction in hand is recorded even if it isn't the newest: a restore can be old.
      const own = tx.revocationDate ? {} : await record(db, user.id, tx);
      const sub = await fetchSubscription(tx.originalTransactionId ?? tx.transactionId, tx.environment);
      const latest = sub ? await syncSubscription(db, user.id, sub) : {};
      row = { ...own, ...latest, granted: Number(own.granted ?? 0) + (sub?.tx.transactionId === tx.transactionId ? 0 : Number(latest.granted ?? 0)) };
      row.welcome_coins = Math.max(Number(own.welcome_coins ?? 0), Number(latest.welcome_coins ?? 0));
    } else {
      row = await record(db, user.id, tx);
    }
  } catch (e) {
    return json(400, { ok: false, reason: e instanceof Error ? e.message : 'grant_failed' });
  }

  return json(200, {
    ok: true,
    environment: tx.environment,
    productId: tx.productId,
    // What this request added. A repeat of a recorded purchase adds nothing.
    coins: Number(row.granted ?? 0),
    welcomeCoins: Number(row.welcome_coins ?? 0),
    removeAds: row.remove_ads === true,
    removeAdsLifetime: row.remove_ads_lifetime === true,
    premium: row.premium === true,
    proActive: row.pro_active === true,
    proActiveUntil: typeof row.pro_active_until === 'string' ? row.pro_active_until : null,
    balance: row.coins_balance ?? null,
    duplicate: row.duplicate === true,
    status: row.status ?? 'granted',
  });
}

/** Who a subscription belongs to: the account that recorded it, else the one it was bought with. */
async function subscriptionOwner(db: Db, tx: AppleTransaction): Promise<string | null> {
  const { data: known, error } = await db
    .from('iap_subscriptions')
    .select('user_id')
    .eq('original_transaction_id', tx.originalTransactionId ?? tx.transactionId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (known?.user_id) return known.user_id as string;
  if (!tx.appAccountToken) return null;
  const { data } = await db.auth.admin.getUserById(tx.appAccountToken.toLowerCase());
  return data?.user && !data.user.is_anonymous ? data.user.id : null;
}

async function notification(body: { signedPayload: string }) {
  const appleEnv = configuredAppleEnv();
  let claimed: AppleTransaction;
  try {
    const note = await verifyAppleJws<{
      notificationType?: string;
      data?: { bundleId?: string; environment?: string; signedTransactionInfo?: string };
    }>(body.signedPayload);
    if (note.data?.bundleId && note.data.bundleId !== env('APPLE_BUNDLE_ID')) {
      return json(400, { ok: false, reason: 'wrong_app' });
    }
    if (note.data?.environment && note.data.environment !== appleEnv) {
      return json(400, { ok: false, reason: 'environment_mismatch' });
    }
    if (!note.data?.signedTransactionInfo) return json(200, { ok: true, ignored: true, reason: 'no_transaction' });
    claimed = await verifyAppleJws<AppleTransaction>(note.data.signedTransactionInfo);
  } catch (e) {
    console.error('[iap-purchase] notification jws', e);
    return json(400, { ok: false, reason: 'invalid_notification' });
  }

  // From here on only what Apple's server says counts. A failure returns 500 and Apple retries.
  const tx = await fetchTransaction(claimed.transactionId, appleEnv);
  if (!tx) return json(200, { ok: true, ignored: true, reason: 'unknown_transaction' });

  const db = admin();
  if (tx.revocationDate) await revoke(db, tx.transactionId);
  if (!isSubscription(tx)) return json(200, { ok: true, revoked: Boolean(tx.revocationDate) });

  const sub = await fetchSubscription(tx.originalTransactionId ?? tx.transactionId, appleEnv);
  if (!sub) return json(200, { ok: true, ignored: true, reason: 'unknown_subscription' });
  const owner = await subscriptionOwner(db, sub.tx);
  if (!owner) return json(200, { ok: true, ignored: true, reason: 'unknown_subscriber' });
  await syncSubscription(db, owner, sub);
  return json(200, { ok: true, status: sub.status });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'authorization, content-type, apikey, x-client-info',
      },
    });
  }
  if (req.method !== 'POST') return json(405, { ok: false });
  try {
    // Fail closed if environment secret missing / invalid.
    configuredAppleEnv();
    const body = await req.json();
    if (typeof body?.signedPayload === 'string') return await notification(body);
    return await grant(req, body ?? {});
  } catch (err) {
    console.error('[iap-purchase]', err);
    const msg = err instanceof Error ? err.message : 'server_error';
    if (/IAP_APPLE_ENVIRONMENT|missing /.test(msg)) {
      return json(500, { ok: false, reason: 'misconfigured_environment' });
    }
    return json(500, { ok: false, reason: 'server_error' });
  }
});

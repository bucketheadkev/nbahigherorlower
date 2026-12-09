/**
 * Load bundled sound files for Web Audio decode.
 *
 * Capacitor iOS WKWebView often answers `fetch('capacitor://localhost/...')` with
 * `status === 0` and `ok === false` even when the body is the real asset. Rejecting
 * `!res.ok` made every palette WAV fail on device while the wheel still played through
 * HTMLAudioElement. We only keep a status-0 body after container sniff + (caller) decode.
 */

export type AudioContainerKind = 'wav' | 'mp3' | 'ogg' | 'flac';

export type BundledSoundBytesResult = {
  url: string;
  status: number | null;
  method: 'fetch' | 'xhr' | 'none';
  byteLength: number;
  bytes: ArrayBuffer | null;
  signature: AudioContainerKind | null;
  /** True only when bytes look like a real audio container. */
  usable: boolean;
  error: string | null;
};

/** True when a Response status may still carry a usable Capacitor local body. */
export function shouldReadBundledSoundBody(status: number, ok: boolean): boolean {
  if (ok) return true;
  // Custom-scheme quirk: status 0 with a body. Never treat 4xx/5xx as success.
  return status === 0;
}

/** Sniff common audio containers from the first bytes (no decode). */
export function sniffAudioContainer(bytes: ArrayBuffer): AudioContainerKind | null {
  if (bytes.byteLength < 12) return null;
  const u8 = new Uint8Array(bytes);
  // RIFF....WAVE
  if (
    u8[0] === 0x52 &&
    u8[1] === 0x49 &&
    u8[2] === 0x46 &&
    u8[3] === 0x46 &&
    u8[8] === 0x57 &&
    u8[9] === 0x41 &&
    u8[10] === 0x56 &&
    u8[11] === 0x45
  ) {
    return 'wav';
  }
  // OggS
  if (u8[0] === 0x4f && u8[1] === 0x67 && u8[2] === 0x67 && u8[3] === 0x53) return 'ogg';
  // fLaC
  if (u8[0] === 0x66 && u8[1] === 0x4c && u8[2] === 0x61 && u8[3] === 0x43) return 'flac';
  // ID3 tag or MPEG frame sync
  if (u8[0] === 0x49 && u8[1] === 0x44 && u8[2] === 0x33) return 'mp3';
  if (u8[0] === 0xff && (u8[1]! & 0xe0) === 0xe0) return 'mp3';
  return null;
}

export function isUsableBundledSoundBytes(bytes: ArrayBuffer | null | undefined): boolean {
  if (!bytes || bytes.byteLength < 12) return false;
  return sniffAudioContainer(bytes) != null;
}

function emptyResult(url: string, error: string, status: number | null = null): BundledSoundBytesResult {
  return {
    url,
    status,
    method: 'none',
    byteLength: 0,
    bytes: null,
    signature: null,
    usable: false,
    error,
  };
}

function fromBytes(
  url: string,
  status: number | null,
  method: 'fetch' | 'xhr',
  bytes: ArrayBuffer,
  rejectReason: string,
): BundledSoundBytesResult {
  const signature = sniffAudioContainer(bytes);
  if (!signature) {
    return {
      url,
      status,
      method,
      byteLength: bytes.byteLength,
      bytes: null,
      signature: null,
      usable: false,
      error: bytes.byteLength === 0 ? 'empty_body' : rejectReason,
    };
  }
  return {
    url,
    status,
    method,
    byteLength: bytes.byteLength,
    bytes,
    signature,
    usable: true,
    error: null,
  };
}

function xhrArrayBuffer(url: string): Promise<{ status: number; buffer: ArrayBuffer }> {
  return new Promise((resolve, reject) => {
    try {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', url, true);
      xhr.responseType = 'arraybuffer';
      xhr.onload = () => {
        const buffer = xhr.response instanceof ArrayBuffer ? xhr.response : new ArrayBuffer(0);
        resolve({ status: xhr.status, buffer });
      };
      xhr.onerror = () => reject(new Error('xhr_network_error'));
      xhr.send();
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

/**
 * Fetch a bundled sound URL for decodeAudioData. Accepts Capacitor status-0 only when the
 * body sniffs as audio. Falls back to XHR when fetch fails or returns an unusable body.
 */
export async function loadBundledSoundBytes(
  url: string,
  init?: RequestInit,
): Promise<BundledSoundBytesResult> {
  if (typeof window === 'undefined') return emptyResult(url, 'ssr');

  let fetchStatus: number | null = null;
  let fetchError: string | null = null;

  try {
    const res = await fetch(url, init);
    fetchStatus = res.status;
    if (shouldReadBundledSoundBody(res.status, res.ok)) {
      const bytes = await res.arrayBuffer();
      const parsed = fromBytes(
        url,
        res.status,
        'fetch',
        bytes,
        res.ok ? 'unrecognized_audio_bytes' : 'status_0_unrecognized_audio_bytes',
      );
      if (parsed.usable) return parsed;
      fetchError = parsed.error;
    } else {
      fetchError = `http_${res.status}`;
    }
  } catch (err) {
    fetchError = err instanceof Error ? err.message : String(err);
  }

  // XHR often returns 200 for the same capacitor:// asset when fetch reports 0.
  try {
    const { status, buffer } = await xhrArrayBuffer(url);
    if (shouldReadBundledSoundBody(status, status >= 200 && status < 300)) {
      const parsed = fromBytes(
        url,
        status,
        'xhr',
        buffer,
        status === 0 ? 'status_0_unrecognized_audio_bytes' : 'unrecognized_audio_bytes',
      );
      if (parsed.usable) return parsed;
      return {
        ...parsed,
        error: parsed.error ?? fetchError ?? 'unusable_body',
      };
    }
    return emptyResult(url, `xhr_http_${status}`, status);
  } catch (err) {
    const xhrError = err instanceof Error ? err.message : String(err);
    return emptyResult(
      url,
      fetchError ? `${fetchError}; xhr:${xhrError}` : xhrError,
      fetchStatus,
    );
  }
}

// Web Push de verdade, só com WebCrypto e sem dependências:
//  - VAPID (RFC 8292): identifica o servidor com um JWT ES256
//  - aes128gcm (RFC 8188 e 8291): só o aparelho consegue ler o conteúdo
export interface Device { id: string; endpoint: string; p256dh: string; auth: string }
export interface Vapid { publicKey: string; privateKey: string; subject: string }
export type PushResult = "ok" | "expired" | "retry" | "failed";

type Bytes = Uint8Array<ArrayBuffer>;
const utf8 = (s: string): Bytes => new TextEncoder().encode(s) as Bytes;
export const decode = (s: string): Bytes => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
export const encode = (b: ArrayBuffer | Bytes): string => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const concat = (...parts: Bytes[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
async function hkdf(salt: Bytes, secret: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

export async function encrypt(payload: string, device: Pick<Device, "p256dh" | "auth">): Promise<Bytes> {
  const curve = { name: "ECDH", namedCurve: "P-256" };
  const clientPublic = decode(device.p256dh);
  const clientKey = await crypto.subtle.importKey("raw", clientPublic, curve, false, []);
  const server = await crypto.subtle.generateKey(curve, true, ["deriveBits"]) as CryptoKeyPair;
  const serverPublic = new Uint8Array(await crypto.subtle.exportKey("raw", server.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: clientKey }, server.privateKey, 256));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const ikm = await hkdf(decode(device.auth), shared, concat(utf8("WebPush: info\0"), clientPublic, serverPublic), 32);
  const key = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(utf8(payload), new Uint8Array([2]))));
  const header = new Uint8Array(21); // sal (16) + tamanho do registro (4) + tamanho da chave (1)
  header.set(salt);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = serverPublic.length;
  return concat(header, serverPublic, body);
}

export async function vapidHeader(endpoint: string, vapid: Vapid): Promise<string> {
  const pub = decode(vapid.publicKey);
  const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: encode(pub.slice(1, 33)), y: encode(pub.slice(33, 65)), d: vapid.privateKey }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: vapid.subject };
  const unsigned = `${encode(utf8('{"typ":"JWT","alg":"ES256"}'))}.${encode(utf8(JSON.stringify(claims)))}`;
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(unsigned));
  return `vapid t=${unsigned}.${encode(signature)}, k=${vapid.publicKey}`;
}

// O endereço vem do navegador do usuário: só aceita serviços de push conhecidos,
// para a função não ser usada para acessar outros servidores.
const SERVICES = /(^|\.)(googleapis\.com|google\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;
export const trustedEndpoint = (endpoint: string): boolean => {
  try { const u = new URL(endpoint); return u.protocol === "https:" && SERVICES.test(u.hostname); } catch { return false; }
};

export async function sendPush(device: Device, payload: unknown, vapid: Vapid): Promise<{ result: PushResult; detail?: string }> {
  // Exceção só para os testes automáticos do projeto. Nunca defina em produção.
  if (!trustedEndpoint(device.endpoint) && Deno.env.get("PUSH_TEST_ORIGIN") !== new URL(device.endpoint).origin) return { result: "expired", detail: "serviço de push desconhecido" };
  try {
    const response = await fetch(device.endpoint, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
      headers: { Authorization: await vapidHeader(device.endpoint, vapid), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "86400", Urgency: "high" },
      body: await encrypt(JSON.stringify(payload), device),
    });
    const text = await response.text();
    if (response.ok) return { result: "ok" };
    if (response.status === 404 || response.status === 410) return { result: "expired" };
    return { result: response.status === 429 || response.status >= 500 ? "retry" : "failed", detail: `${response.status} ${text.slice(0, 200)}` };
  } catch (error) {
    return { result: "retry", detail: String(error) };
  }
}

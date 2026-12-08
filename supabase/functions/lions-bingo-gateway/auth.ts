import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

export type Role = "SUPER_ADMIN" | "HOST" | "STAFF" | "PLAYER";

export interface Actor {
  id: string;
  displayName: string;
  avatarUrl: string;
  role: Role;
  authType: "line" | "pin";
}

interface TokenPayload {
  sub: string;
  name: string;
  picture: string;
  role: Role;
  authType: "line" | "pin";
  exp: number;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function base64UrlEncode(bytes: Uint8Array): string {
  let str = "";
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function getHmacKey(): Promise<CryptoKey> {
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!secret) throw new Error("SERVER_MISCONFIGURED");
  return await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function signGatewayToken(
  actor: Actor,
  ttlSeconds = 8 * 3600,
): Promise<string> {
  const payload: TokenPayload = {
    sub: actor.id,
    name: actor.displayName,
    picture: actor.avatarUrl,
    role: actor.role,
    authType: actor.authType,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = base64UrlEncode(enc.encode(JSON.stringify(payload)));
  const key = await getHmacKey();
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, enc.encode(body)),
  );
  return `${body}.${base64UrlEncode(sig)}`;
}

export async function verifyGatewayToken(
  token: string,
): Promise<TokenPayload | null> {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sigStr] = parts;
  try {
    const key = await getHmacKey();
    const ok = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlDecode(sigStr),
      enc.encode(body),
    );
    if (!ok) return null;
    const payload = JSON.parse(dec.decode(base64UrlDecode(body))) as TokenPayload;
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function constantTimeEquals(a: string, b: string): boolean {
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

export async function verifyLineIdToken(idToken: string): Promise<{
  lineUserId: string;
  name: string;
  picture: string;
}> {
  const channelId = Deno.env.get("LINE_LOGIN_CHANNEL_ID")?.trim();
  if (!channelId) {
    throw new HttpError(500, "尚未設定 LINE_LOGIN_CHANNEL_ID Secret");
  }
  if (!idToken) {
    throw new HttpError(401, "缺少 LINE 身分憑證 (id_token)");
  }

  const form = new URLSearchParams();
  form.set("id_token", idToken);
  form.set("client_id", channelId);

  const resp = await fetch("https://api.line.me/oauth2/v2.1/verify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });

  if (!resp.ok) {
    throw new HttpError(401, "LINE 身分驗證失敗或已過期，請重新開啟頁面");
  }

  const data = await resp.json();
  if (!data?.sub) {
    throw new HttpError(401, "LINE 身分資料不完整");
  }

  return {
    lineUserId: String(data.sub),
    name: String(data.name || "獅友"),
    picture: String(data.picture || ""),
  };
}

export async function resolveLineRole(
  supabase: SupabaseClient,
  lineUserId: string,
  name: string,
  picture: string,
): Promise<{ role: Role; adminStatus: string | null; requestedRole: string | null }> {
  const superAdminId = Deno.env.get("SUPER_ADMIN_LINE_ID")?.trim();
  if (superAdminId && constantTimeEquals(lineUserId, superAdminId)) {
    await supabase.from("lions_bingo_admins").upsert(
      {
        line_user_id: lineUserId,
        display_name: name,
        avatar_url: picture,
        role: "SUPER_ADMIN",
        status: "approved",
        approved_by: "SYSTEM_SECRET",
      },
      { onConflict: "line_user_id" },
    );
    return { role: "SUPER_ADMIN", adminStatus: "approved", requestedRole: null };
  }

  const { data } = await supabase
    .from("lions_bingo_admins")
    .select("role, status, requested_role")
    .eq("line_user_id", lineUserId)
    .maybeSingle();

  if (!data) {
    return { role: "PLAYER", adminStatus: null, requestedRole: null };
  }

  if (data.status === "approved" && ["SUPER_ADMIN", "HOST", "STAFF"].includes(data.role)) {
    return {
      role: data.role as Role,
      adminStatus: data.status,
      requestedRole: data.requested_role,
    };
  }

  return {
    role: "PLAYER",
    adminStatus: data.status,
    requestedRole: data.requested_role,
  };
}

export async function resolveAdminActor(
  req: Request,
  supabase: SupabaseClient,
): Promise<Actor> {
  const gatewayToken = req.headers.get("x-gateway-token")?.trim();
  if (gatewayToken) {
    const payload = await verifyGatewayToken(gatewayToken);
    if (!payload) {
      throw new HttpError(401, "管理員登入已逾時，請重新登入");
    }
    if (payload.authType === "line") {
      const resolved = await resolveLineRole(
        supabase,
        payload.sub,
        payload.name,
        payload.picture,
      );
      return {
        id: payload.sub,
        displayName: payload.name,
        avatarUrl: payload.picture,
        role: resolved.role,
        authType: "line",
      };
    }
    return {
      id: payload.sub,
      displayName: payload.name,
      avatarUrl: payload.picture,
      role: payload.role,
      authType: "pin",
    };
  }

  const idToken = req.headers.get("x-line-id-token")?.trim();
  if (idToken) {
    const profile = await verifyLineIdToken(idToken);
    const resolved = await resolveLineRole(
      supabase,
      profile.lineUserId,
      profile.name,
      profile.picture,
    );
    return {
      id: profile.lineUserId,
      displayName: profile.name,
      avatarUrl: profile.picture,
      role: resolved.role,
      authType: "line",
    };
  }

  throw new HttpError(401, "請先登入工作人員帳號或輸入 PIN 碼");
}

export function requireRole(actor: Actor, allowed: Role[]): void {
  if (!allowed.includes(actor.role)) {
    throw new HttpError(403, `權限不足：目前身分為 ${actor.role}`);
  }
}

export async function writeAuditLog(
  supabase: SupabaseClient,
  params: {
    roundId?: string | null;
    actorId: string;
    actorName: string;
    actorRole: string;
    action: string;
    target?: string;
    details?: Record<string, unknown>;
  },
): Promise<void> {
  await supabase.from("lions_bingo_audit_logs").insert({
    round_id: params.roundId ?? null,
    actor_id: params.actorId,
    actor_name: params.actorName,
    actor_role: params.actorRole,
    action: params.action,
    target: params.target ?? "",
    details: params.details ?? {},
  });
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

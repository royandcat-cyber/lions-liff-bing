import { isMockMode } from "./bingo-utils.js";
import {
  mockCallGateway,
  mockGetPublicRound,
  subscribeMockChanges,
} from "./mock-engine.js";

const cfg = window.LIONS_BINGO_CONFIG || {};
const GATEWAY_TOKEN_KEY = "lions_bingo_gateway_token";

export function getStoredGatewayToken() {
  return sessionStorage.getItem(GATEWAY_TOKEN_KEY) || "";
}

export function setStoredGatewayToken(token) {
  if (token) sessionStorage.setItem(GATEWAY_TOKEN_KEY, token);
  else sessionStorage.removeItem(GATEWAY_TOKEN_KEY);
}

export function getLiffEntryUrl() {
  if (cfg.LIFF_ID && cfg.LIFF_ID !== "YOUR_LIFF_ID") {
    return `https://liff.line.me/${cfg.LIFF_ID}`;
  }
  return window.location.href.split("?")[0];
}

export async function callGateway(action, body = {}, opts = {}) {
  if (isMockMode()) {
    return await mockCallGateway(action, body);
  }

  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) {
    throw new Error("尚未設定 config.js 中的 SUPABASE_URL 或 SUPABASE_ANON_KEY");
  }

  const headers = {
    "Content-Type": "application/json",
    "apikey": cfg.SUPABASE_ANON_KEY,
    "Authorization": `Bearer ${cfg.SUPABASE_ANON_KEY}`,
  };

  if (opts.idToken) headers["x-line-id-token"] = opts.idToken;
  const gwToken = opts.gatewayToken || getStoredGatewayToken();
  if (gwToken) headers["x-gateway-token"] = gwToken;

  const url = `${cfg.SUPABASE_URL.replace(/\/+$/, "")}/functions/v1/lions-bingo-gateway`;
  const resp = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ action, ...body }),
  });

  const json = await resp.json().catch(() => null);
  if (!resp.ok || !json?.ok) {
    throw new Error(json?.error || `連線失敗 (HTTP ${resp.status})`);
  }
  return json.data;
}

/**
 * 輕量輪詢專用：直接讀取公開局次表（500 人每 3 秒一次，不佔 Realtime 連線數）
 */
export async function fetchPublicCurrentRound() {
  if (isMockMode()) {
    return mockGetPublicRound();
  }
  const select = [
    "id",
    "round_no",
    "title",
    "status",
    "required_lines",
    "max_winners",
    "drawn_numbers",
    "last_drawn_number",
    "last_drawn_at",
    "sponsors",
    "show_qr",
    "block_staff_cards",
    "total_cards",
    "locked_cards",
    "listening_count",
    "winners_feed",
  ].join(",");

  const base = cfg.SUPABASE_URL.replace(/\/+$/, "");
  const url = `${base}/rest/v1/lions_bingo_rounds?is_current=eq.true&select=${select}&limit=1`;
  const resp = await fetch(url, {
    headers: {
      "apikey": cfg.SUPABASE_ANON_KEY,
      "Authorization": `Bearer ${cfg.SUPABASE_ANON_KEY}`,
    },
  });
  if (!resp.ok) throw new Error("讀取目前局次失敗");
  const rows = await resp.json();
  return rows[0] || null;
}

/**
 * 大螢幕與後台專用：Supabase Realtime 監聽 lions_bingo_rounds 異動
 */
export function subscribeRoundRealtime(onRoundChange) {
  if (isMockMode()) {
    return subscribeMockChanges(onRoundChange);
  }

  if (!window.supabase?.createClient) {
    // 備援降級輪詢
    const timer = setInterval(async () => {
      try {
        const r = await fetchPublicCurrentRound();
        if (r) onRoundChange(r);
      } catch {
        // ignore
      }
    }, 2500);
    return () => clearInterval(timer);
  }

  const client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  const channel = client
    .channel("lions-bingo-round-live")
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "lions_bingo_rounds" },
      (payload) => {
        if (payload?.new && payload.new.is_current) {
          onRoundChange(payload.new);
        }
      },
    )
    .subscribe();

  return () => {
    client.removeChannel(channel);
  };
}

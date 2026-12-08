import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { buildCorsHeaders, isOriginAllowed } from "./cors.ts";
import { HttpError } from "./auth.ts";
import { handlePlayerAction } from "./handlers/player.ts";
import { handleAdminAction } from "./handlers/admin.ts";

const PLAYER_ACTIONS = new Set([
  "player_status",
  "claim_card",
  "lock_card",
  "apply_staff",
]);
const ADMIN_ACTIONS = new Set([
  "pin_login",
  "line_admin_login",
  "admin_state",
  "draw_ball",
  "manual_ball",
  "toggle_qr",
  "redeem_claim",
  "list_admins",
  "review_admin",
  "update_settings",
  "get_audit_logs",
  "start_new_round",
  "reset_test_data",
]);

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (!isOriginAllowed(origin)) {
    return new Response(
      JSON.stringify({ ok: false, error: "ORIGIN_NOT_ALLOWED" }),
      {
        status: 403,
        headers: { "Content-Type": "application/json", "Vary": "Origin" },
      },
    );
  }

  const corsHeaders = buildCorsHeaders(origin);

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ ok: false, error: "僅支援 POST 請求" }),
      {
        status: 405,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "").trim();
    if (!action) {
      throw new HttpError(400, "缺少 action 參數");
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !serviceRoleKey) {
      throw new HttpError(500, "Supabase 伺服器環境變數異常");
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    let data: unknown;
    if (PLAYER_ACTIONS.has(action)) {
      data = await handlePlayerAction(action, body, req, supabaseAdmin);
    } else if (ADMIN_ACTIONS.has(action)) {
      data = await handleAdminAction(action, body, req, supabaseAdmin);
    } else {
      throw new HttpError(400, `不支援的 action: ${action}`);
    }

    return new Response(JSON.stringify({ ok: true, data }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    const message = err instanceof Error ? err.message : "伺服器內部錯誤";
    return new Response(JSON.stringify({ ok: false, error: message }), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

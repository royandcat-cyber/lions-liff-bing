import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import {
  Actor,
  constantTimeEquals,
  HttpError,
  requireRole,
  resolveAdminActor,
  resolveLineRole,
  signGatewayToken,
  verifyLineIdToken,
  writeAuditLog,
} from "../auth.ts";
import { notifyWinnersSilently } from "../linePush.ts";

async function getCurrentRound(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from("lions_bingo_rounds")
    .select("*")
    .eq("is_current", true)
    .maybeSingle();

  if (error || !data) {
    throw new HttpError(404, "目前尚無進行中的賓果局次");
  }
  return data;
}

export async function handleAdminAction(
  action: string,
  body: Record<string, unknown>,
  req: Request,
  supabase: SupabaseClient,
) {
  // 1. 登入類 Action（不需先有管理權限）
  if (action === "pin_login") {
    const pin = String(body.pin || "").trim();
    const operatorName = String(body.operator_name || "").trim().slice(0, 30);
    if (!pin) throw new HttpError(400, "請輸入 PIN 碼");

    const superPin = Deno.env.get("SUPER_ADMIN_PIN")?.trim() || "";
    const hostPin = Deno.env.get("HOST_PIN")?.trim() || "";

    if (!superPin && !hostPin) {
      throw new HttpError(500, "系統尚未設定 SUPER_ADMIN_PIN 或 HOST_PIN");
    }

    let role: "SUPER_ADMIN" | "HOST" | null = null;
    if (superPin && constantTimeEquals(pin, superPin)) {
      role = "SUPER_ADMIN";
    } else if (hostPin && constantTimeEquals(pin, hostPin)) {
      role = "HOST";
    }

    if (!role) {
      await writeAuditLog(supabase, {
        actorId: "pin:unknown",
        actorName: operatorName || "未具名音控",
        actorRole: "GUEST",
        action: "PIN_LOGIN_FAILED",
      });
      throw new HttpError(401, "PIN 碼錯誤");
    }

    const actor: Actor = {
      id: `pin:${role.toLowerCase()}`,
      displayName: operatorName || (role === "SUPER_ADMIN" ? "總控筆電" : "音控主持人"),
      avatarUrl: "",
      role,
      authType: "pin",
    };

    const token = await signGatewayToken(actor);
    await writeAuditLog(supabase, {
      actorId: actor.id,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: "PIN_LOGIN",
    });

    return { token, actor };
  }

  if (action === "line_admin_login") {
    const idToken = req.headers.get("x-line-id-token")?.trim() ||
      String(body.id_token || "").trim();
    const profile = await verifyLineIdToken(idToken);
    const resolved = await resolveLineRole(
      supabase,
      profile.lineUserId,
      profile.name,
      profile.picture,
    );

    const actor: Actor = {
      id: profile.lineUserId,
      displayName: profile.name,
      avatarUrl: profile.picture,
      role: resolved.role,
      authType: "line",
    };

    const token = resolved.role === "PLAYER" ? null : await signGatewayToken(actor);

    if (resolved.role !== "PLAYER") {
      await writeAuditLog(supabase, {
        actorId: actor.id,
        actorName: actor.displayName,
        actorRole: actor.role,
        action: "ADMIN_LINE_LOGIN",
      });
    }

    return {
      token,
      actor,
      adminStatus: resolved.adminStatus,
      requestedRole: resolved.requestedRole,
    };
  }

  // 2. 以下皆須已認證之工作人員身分
  const actor = await resolveAdminActor(req, supabase);
  const round = await getCurrentRound(supabase);

  if (action === "admin_state") {
    requireRole(actor, ["SUPER_ADMIN", "HOST", "STAFF"]);
    const [{ data: cards }, { data: winners }] = await Promise.all([
      supabase
        .from("lions_bingo_cards")
        .select("id, display_name, club_name, table_no, avatar_url, is_locked, lines_completed, is_listening, is_winner, created_at")
        .eq("round_id", round.id)
        .order("is_locked", { ascending: false })
        .order("lines_completed", { ascending: false })
        .order("created_at", { ascending: true }),
      supabase
        .from("lions_bingo_winners")
        .select("id, display_name, club_name, table_no, avatar_url, winning_ball, lines_completed, claim_code, claim_status, claimed_at, claimed_by, won_at")
        .eq("round_id", round.id)
        .order("won_at", { ascending: false }),
    ]);

    const maskedWinners = (winners || []).map((w) => ({
      ...w,
      claim_code: actor.role === "HOST" ? "****" : w.claim_code,
    }));

    return { actor, round, cards: cards || [], winners: maskedWinners };
  }

  // ---- L1 / L2：控場抽球 ----
  if (action === "draw_ball" || action === "manual_ball") {
    requireRole(actor, ["SUPER_ADMIN", "HOST"]);
    const pBall = action === "manual_ball" ? Number(body.ball) : null;
    if (action === "manual_ball" && (!Number.isInteger(pBall) || pBall! < 1 || pBall! > 50)) {
      throw new HttpError(400, "補號數字必須為 1 到 50 的整數");
    }

    const { data: result, error } = await supabase.rpc("lions_bingo_process_draw", {
      p_round_id: round.id,
      p_ball: pBall,
    });

    if (error) {
      const msg = error.message || "";
      if (msg.includes("ALL_BALLS_DRAWN")) throw new HttpError(400, "1–50 號球已全部抽完");
      if (msg.includes("DUPLICATE_BALL")) throw new HttpError(400, `球號 ${pBall} 已經開出過了`);
      if (msg.includes("ROUND_FINISHED") || msg.includes("ROUND_ENDED")) {
        throw new HttpError(400, "本輪已開出足夠得獎者，遊戲已結束，請先開啟新一輪");
      }
      throw new HttpError(500, `抽球處理失敗：${msg}`);
    }

    await writeAuditLog(supabase, {
      roundId: round.id,
      actorId: actor.id,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: action === "draw_ball" ? "DRAW_BALL" : "MANUAL_BALL",
      target: String(result.ball),
      details: { new_winners_count: (result.new_winners || []).length },
    });

    const pushStatus = await notifyWinnersSilently(result.new_winners || []);

    return {
      ball: result.ball,
      round: result.round,
      new_winners: result.new_winners || [],
      pushStatus,
    };
  }

  if (action === "toggle_qr") {
    requireRole(actor, ["SUPER_ADMIN", "HOST"]);
    const showQr = Boolean(body.show_qr);
    const { data: updated, error } = await supabase
      .from("lions_bingo_rounds")
      .update({ show_qr: showQr })
      .eq("id", round.id)
      .select()
      .single();

    if (error) throw new HttpError(500, "更新大螢幕 QR 狀態失敗");

    await writeAuditLog(supabase, {
      roundId: round.id,
      actorId: actor.id,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: "TOGGLE_QR",
      target: showQr ? "顯示" : "隱藏",
    });

    return { round: updated };
  }

  // ---- L1 / L3：領獎核銷 ----
  if (action === "redeem_claim") {
    requireRole(actor, ["SUPER_ADMIN", "STAFF"]);
    const rawCode = String(body.claim_code || "").trim().toUpperCase();
    if (!rawCode) throw new HttpError(400, "請輸入領獎核銷碼");

    const { data: winner } = await supabase
      .from("lions_bingo_winners")
      .select("*")
      .eq("round_id", round.id)
      .eq("claim_code", rawCode)
      .maybeSingle();

    if (!winner) {
      throw new HttpError(404, `查無核銷碼：${rawCode}`);
    }
    if (winner.claim_status === "claimed") {
      throw new HttpError(400, `核銷碼 ${rawCode} 已於先前核銷完成（${winner.display_name}）`);
    }

    const { data: updatedWinner, error } = await supabase
      .from("lions_bingo_winners")
      .update({
        claim_status: "claimed",
        claimed_at: new Date().toISOString(),
        claimed_by: actor.displayName,
      })
      .eq("id", winner.id)
      .select()
      .single();

    if (error) throw new HttpError(500, "核銷更新失敗");

    const { data: feed } = await supabase.rpc("lions_bingo_sync_winners_feed", {
      p_round_id: round.id,
    });
    if (feed) {
      await supabase
        .from("lions_bingo_rounds")
        .update({ winners_feed: feed })
        .eq("id", round.id);
    }

    await writeAuditLog(supabase, {
      roundId: round.id,
      actorId: actor.id,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: "REDEEM_CLAIM",
      target: `${winner.display_name} (${rawCode})`,
    });

    return { winner: updatedWinner };
  }

  // ---- 僅 L1：總控管理 ----
  if (action === "list_admins") {
    requireRole(actor, ["SUPER_ADMIN"]);
    const { data, error } = await supabase
      .from("lions_bingo_admins")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw new HttpError(500, "讀取人員名單失敗");
    return { admins: data || [] };
  }

  if (action === "review_admin") {
    requireRole(actor, ["SUPER_ADMIN"]);
    const targetId = String(body.admin_id || "").trim();
    const decision = String(body.decision || "").trim(); // 'approve' | 'revoke'
    const assignRole = String(body.role || "STAFF").trim();

    if (!targetId) throw new HttpError(400, "缺少人員識別碼");

    const { data: target } = await supabase
      .from("lions_bingo_admins")
      .select("*")
      .eq("id", targetId)
      .maybeSingle();

    if (!target) throw new HttpError(404, "找不到該人員紀錄");

    const superId = Deno.env.get("SUPER_ADMIN_LINE_ID")?.trim();
    if (superId && constantTimeEquals(target.line_user_id, superId) && decision === "revoke") {
      throw new HttpError(400, "無法撤銷系統預設總控 (SUPER_ADMIN_LINE_ID)");
    }

    if (decision === "approve") {
      if (!["SUPER_ADMIN", "HOST", "STAFF"].includes(assignRole)) {
        throw new HttpError(400, "無效的指派角色");
      }
      const { data: updated, error } = await supabase
        .from("lions_bingo_admins")
        .update({
          role: assignRole,
          status: "approved",
          approved_by: actor.displayName,
        })
        .eq("id", targetId)
        .select()
        .single();
      if (error) throw new HttpError(500, "核准失敗");

      await writeAuditLog(supabase, {
        roundId: round.id,
        actorId: actor.id,
        actorName: actor.displayName,
        actorRole: actor.role,
        action: "APPROVE_ADMIN",
        target: `${target.display_name} -> ${assignRole}`,
      });
      return { admin: updated };
    }

    if (decision === "revoke") {
      const { data: updated, error } = await supabase
        .from("lions_bingo_admins")
        .update({
          role: "PLAYER",
          status: "revoked",
          approved_by: actor.displayName,
        })
        .eq("id", targetId)
        .select()
        .single();
      if (error) throw new HttpError(500, "撤銷失敗");

      await writeAuditLog(supabase, {
        roundId: round.id,
        actorId: actor.id,
        actorName: actor.displayName,
        actorRole: actor.role,
        action: "REVOKE_ADMIN",
        target: target.display_name,
      });
      return { admin: updated };
    }

    throw new HttpError(400, "無效的審核動作");
  }

  if (action === "update_settings") {
    requireRole(actor, ["SUPER_ADMIN"]);
    const requiredLines = Number(body.required_lines);
    const maxWinners = body.max_winners !== undefined ? Number(body.max_winners) : (round.max_winners || 2);
    const blockStaffCards = Boolean(body.block_staff_cards);
    const title = String(body.title || round.title).trim().slice(0, 50) || round.title;
    const rawSponsors = Array.isArray(body.sponsors) ? body.sponsors : [];
    const sponsors = rawSponsors.map((s) => String(s || "").trim().slice(0, 30)).filter(Boolean);

    if (!Number.isInteger(requiredLines) || requiredLines < 1 || requiredLines > 12) {
      throw new HttpError(400, "連線數必須為 1 到 12 的整數");
    }
    if (!Number.isInteger(maxWinners) || maxWinners < 1 || maxWinners > 50) {
      throw new HttpError(400, "得獎名額上限必須為 1 到 50 的整數");
    }
    if (sponsors.length !== 5) {
      throw new HttpError(400, "必須填寫剛好 5 組贊助商名稱");
    }

    const { error } = await supabase
      .from("lions_bingo_rounds")
      .update({
        required_lines: requiredLines,
        max_winners: maxWinners,
        sponsors,
        block_staff_cards: blockStaffCards,
        title,
      })
      .eq("id", round.id);

    if (error) throw new HttpError(500, "更新設定失敗");

    const { data: reevalRound, error: reevalErr } = await supabase.rpc(
      "lions_bingo_reeval_round",
      { p_round_id: round.id },
    );
    if (reevalErr) throw new HttpError(500, "重新算獎失敗");

    await writeAuditLog(supabase, {
      roundId: round.id,
      actorId: actor.id,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: "UPDATE_SETTINGS",
      details: { requiredLines, maxWinners, blockStaffCards, sponsors },
    });

    return { round: reevalRound };
  }

  if (action === "get_audit_logs") {
    requireRole(actor, ["SUPER_ADMIN"]);
    const { data, error } = await supabase
      .from("lions_bingo_audit_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new HttpError(500, "讀取稽核紀錄失敗");
    return { logs: data || [] };
  }

  if (action === "start_new_round") {
    requireRole(actor, ["SUPER_ADMIN"]);
    const confirmCode = String(body.confirm_code || "").trim();
    if (confirmCode !== "NEW-ROUND") {
      throw new HttpError(400, "二次確認碼錯誤，請輸入 NEW-ROUND");
    }

    await supabase
      .from("lions_bingo_rounds")
      .update({ is_current: false, status: "FINISHED" })
      .eq("id", round.id);

    const { data: newRound, error } = await supabase
      .from("lions_bingo_rounds")
      .insert({
        round_no: round.round_no + 1,
        title: round.title,
        status: "waiting",
        required_lines: round.required_lines,
        max_winners: round.max_winners ?? 2,
        sponsors: round.sponsors,
        show_qr: true,
        block_staff_cards: round.block_staff_cards,
        total_cards: 0,
        locked_cards: 0,
        is_current: true,
      })
      .select()
      .single();

    if (error || !newRound) {
      throw new HttpError(500, "建立新輪次失敗");
    }

    await writeAuditLog(supabase, {
      roundId: newRound.id,
      actorId: actor.id,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: "START_NEW_ROUND",
      target: `第 ${newRound.round_no} 輪`,
    });

    return { round: newRound };
  }

  if (action === "reset_test_data") {
    requireRole(actor, ["SUPER_ADMIN"]);
    const confirmCode = String(body.confirm_code || "").trim();
    if (confirmCode !== "RESET-TEST") {
      throw new HttpError(400, "二次確認碼錯誤，請輸入 RESET-TEST");
    }

    await supabase.from("lions_bingo_winners").delete().eq("round_id", round.id);
    await supabase.from("lions_bingo_cards").delete().eq("round_id", round.id);

    const { data: resetRound, error } = await supabase
      .from("lions_bingo_rounds")
      .update({
        status: "waiting",
        drawn_numbers: [],
        last_drawn_number: null,
        last_drawn_at: null,
        total_cards: 0,
        locked_cards: 0,
        listening_count: 0,
        winners_feed: [],
      })
      .eq("id", round.id)
      .select()
      .single();

    if (error) throw new HttpError(500, "清空測試資料失敗");

    await writeAuditLog(supabase, {
      roundId: round.id,
      actorId: actor.id,
      actorName: actor.displayName,
      actorRole: actor.role,
      action: "RESET_TEST_DATA",
      target: `第 ${round.round_no} 輪`,
    });

    return { round: resetRound };
  }

  throw new HttpError(400, `未知的管理操作: ${action}`);
}

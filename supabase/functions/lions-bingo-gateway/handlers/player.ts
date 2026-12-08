import { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import {
  HttpError,
  resolveLineRole,
  verifyLineIdToken,
  writeAuditLog,
} from "../auth.ts";

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    const j = buf[0] % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function generateCardData(sponsors: string[]) {
  const pool = Array.from({ length: 50 }, (_, i) => i + 1);
  const picked = shuffleArray(pool).slice(0, 24);
  const grid: number[] = [];
  let pIdx = 0;
  for (let i = 0; i < 25; i++) {
    if (i === 12) {
      grid.push(0); // 中央格 FREE
    } else {
      grid.push(picked[pIdx++]);
    }
  }

  const nonCenterIndices = shuffleArray(
    Array.from({ length: 25 }, (_, i) => i).filter((i) => i !== 12),
  ).slice(0, 5);

  const safeSponsors = Array.isArray(sponsors) && sponsors.length >= 5
    ? sponsors.slice(0, 5)
    : ["金獅榮譽贊助", "福爾摩沙分會", "仁愛獅子會", "光明企業贊助", "博愛公益基金"];

  const sponsorCells = nonCenterIndices.map((idx, i) => ({
    index: idx,
    sponsor: String(safeSponsors[i] || `贊助商 ${i + 1}`),
  }));

  return { grid, sponsorCells };
}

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

export async function handlePlayerAction(
  action: string,
  body: Record<string, unknown>,
  req: Request,
  supabase: SupabaseClient,
) {
  const idToken = req.headers.get("x-line-id-token")?.trim() ||
    String(body.id_token || "").trim();
  const profile = await verifyLineIdToken(idToken);
  const roleInfo = await resolveLineRole(
    supabase,
    profile.lineUserId,
    profile.name,
    profile.picture,
  );
  const round = await getCurrentRound(supabase);

  if (action === "player_status") {
    const { data: card } = await supabase
      .from("lions_bingo_cards")
      .select("*")
      .eq("round_id", round.id)
      .eq("line_user_id", profile.lineUserId)
      .maybeSingle();

    let winner = null;
    if (card?.is_winner) {
      const { data: w } = await supabase
        .from("lions_bingo_winners")
        .select("id, claim_code, claim_status, winning_ball, lines_completed, claimed_at")
        .eq("round_id", round.id)
        .eq("card_id", card.id)
        .maybeSingle();
      winner = w;
    }

    const staffBlocked = Boolean(round.block_staff_cards) &&
      ["SUPER_ADMIN", "HOST", "STAFF"].includes(roleInfo.role);

    return {
      profile,
      role: roleInfo.role,
      round,
      card,
      winner,
      staffBlocked,
    };
  }

  if (action === "claim_card") {
    if (round.status === "ended") {
      throw new HttpError(400, "本局已結束，請等候下一局開始");
    }

    const isStaff = ["SUPER_ADMIN", "HOST", "STAFF"].includes(roleInfo.role);
    if (round.block_staff_cards && isStaff) {
      throw new HttpError(
        403,
        "本輪已開啟「禁止工作人員領卡」，工作人員無法領取賓果卡",
      );
    }

    // 若已領過卡，直接回傳原卡（UNIQUE(round_id, line_user_id) 防重整洗牌）
    const { data: existing } = await supabase
      .from("lions_bingo_cards")
      .select("*")
      .eq("round_id", round.id)
      .eq("line_user_id", profile.lineUserId)
      .maybeSingle();

    if (existing) {
      return { round, card: existing, alreadyClaimed: true };
    }

    const clubName = String(body.club_name || "").trim();
    const displayName = String(body.display_name || profile.name || "").trim();
    const tableNo = String(body.table_no || "").trim();

    if (!clubName || !displayName || !tableNo) {
      throw new HttpError(400, "請完整填寫分會、姓名與桌號");
    }
    if (clubName.length > 40 || displayName.length > 40 || tableNo.length > 20) {
      throw new HttpError(400, "欄位長度超過限制");
    }

    const { grid, sponsorCells } = generateCardData(round.sponsors);

    const { error: insertErr } = await supabase
      .from("lions_bingo_cards")
      .insert({
        round_id: round.id,
        line_user_id: profile.lineUserId,
        display_name: displayName,
        club_name: clubName,
        table_no: tableNo,
        avatar_url: profile.picture,
        grid,
        sponsor_cells: sponsorCells,
      });

    if (insertErr && insertErr.code !== "23505") {
      throw new HttpError(500, "領卡失敗，請稍後再試");
    }

    const { data: savedCard } = await supabase
      .from("lions_bingo_cards")
      .select("*")
      .eq("round_id", round.id)
      .eq("line_user_id", profile.lineUserId)
      .single();

    const { count } = await supabase
      .from("lions_bingo_cards")
      .select("*", { count: "exact", head: true })
      .eq("round_id", round.id);

    await supabase
      .from("lions_bingo_rounds")
      .update({ total_cards: count ?? round.total_cards + 1 })
      .eq("id", round.id);

    await writeAuditLog(supabase, {
      roundId: round.id,
      actorId: profile.lineUserId,
      actorName: displayName,
      actorRole: roleInfo.role,
      action: "CLAIM_CARD",
      target: `${clubName} / ${tableNo}桌`,
    });

    return { round, card: savedCard, alreadyClaimed: false };
  }

  if (action === "apply_staff") {
    const requestedRole = String(body.requested_role || "").trim();
    const clubName = String(body.club_name || "").trim();
    const displayName = String(body.display_name || profile.name || "").trim();
    const note = String(body.note || "").trim().slice(0, 120);

    if (!["HOST", "STAFF"].includes(requestedRole)) {
      throw new HttpError(400, "請選擇申請角色（控場主持人或核銷員）");
    }
    if (!displayName) {
      throw new HttpError(400, "請填寫申請人姓名");
    }

    const { data: current } = await supabase
      .from("lions_bingo_admins")
      .select("status, role")
      .eq("line_user_id", profile.lineUserId)
      .maybeSingle();

    if (current?.status === "approved") {
      throw new HttpError(400, `您已是核准的 ${current.role} 工作人員`);
    }

    const { data: saved, error } = await supabase
      .from("lions_bingo_admins")
      .upsert(
        {
          line_user_id: profile.lineUserId,
          display_name: displayName,
          club_name: clubName,
          avatar_url: profile.picture,
          role: "PLAYER",
          requested_role: requestedRole,
          status: "pending",
          note,
        },
        { onConflict: "line_user_id" },
      )
      .select()
      .single();

    if (error) {
      throw new HttpError(500, "提交申請失敗");
    }

    await writeAuditLog(supabase, {
      roundId: round.id,
      actorId: profile.lineUserId,
      actorName: displayName,
      actorRole: "PLAYER",
      action: "APPLY_STAFF",
      target: requestedRole,
      details: { club_name: clubName, note },
    });

    return { application: saved };
  }

  throw new HttpError(400, `未知的賓客操作: ${action}`);
}

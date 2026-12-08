import { evaluateGrid } from "./bingo-utils.js";

const STORAGE_KEY = "lions_bingo_mock_v2";
const ROLE_KEY = "lions_bingo_mock_role_v1";
const PLAYER_KEY = "lions_bingo_mock_player_v1";
const CHANNEL_NAME = "lions_bingo_mock_channel";

const MOCK_AVATAR_SVG = (label, bg) =>
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">` +
      `<rect width="96" height="96" rx="48" fill="${bg}"/>` +
      `<text x="48" y="58" text-anchor="middle" font-size="38" font-weight="bold" fill="#ffe99e" font-family="sans-serif">${label}</text>` +
      `</svg>`,
  );

function makeSeedGrid25(firstTen) {
  const used = new Set(firstTen);
  const rest = [];
  for (let n = 1; n <= 50; n++) {
    if (!used.has(n)) rest.push(n);
  }
  return [...firstTen, ...rest.slice(0, 15)];
}

function createInitialState() {
  const roundId = "mock-round-1";
  const sponsors = [
    "金獅榮譽贊助",
    "福爾摩沙分會",
    "仁愛獅子會",
    "光明企業贊助",
    "博愛公益基金",
  ];

  // 25 格無 FREE：
  // 種子卡 1：前兩排為 1..10 -> 抽滿 1..10 即達 2 條線（第 1 位中獎）
  // 種子卡 2：前兩排為 1..9 與 11 -> 抽到 11 達 2 條線（第 2 位中獎，觸發 FINISHED）
  const card1Grid = makeSeedGrid25([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const card2Grid = makeSeedGrid25([1, 2, 3, 4, 5, 6, 7, 8, 9, 11]);

  return {
    round: {
      id: roundId,
      round_no: 1,
      title: "台北市梅花之友會",
      status: "waiting",
      required_lines: 2,
      max_winners: 2,
      drawn_numbers: [],
      last_drawn_number: null,
      last_drawn_at: null,
      sponsors,
      show_qr: true,
      block_staff_cards: false,
      total_cards: 2,
      locked_cards: 2,
      listening_count: 0,
      winners_feed: [],
      is_current: true,
    },
    cards: [
      {
        id: "mock-card-seed-1",
        round_id: roundId,
        line_user_id: "mock-user-seed-1",
        display_name: "陳金獅",
        club_name: "台北第一分會",
        table_no: "VIP-1",
        avatar_url: MOCK_AVATAR_SVG("陳", "#1e3a8a"),
        grid: card1Grid,
        is_locked: true,
        locked_at: new Date().toISOString(),
        sponsor_cells: [
          { index: 1, sponsor: sponsors[0] },
          { index: 7, sponsor: sponsors[1] },
          { index: 12, sponsor: sponsors[2] },
          { index: 17, sponsor: sponsors[3] },
          { index: 22, sponsor: sponsors[4] },
        ],
        lines_completed: 0,
        is_listening: false,
        is_winner: false,
        created_at: new Date().toISOString(),
      },
      {
        id: "mock-card-seed-2",
        round_id: roundId,
        line_user_id: "mock-user-seed-2",
        display_name: "林榮耀",
        club_name: "忠孝分會",
        table_no: "A3",
        avatar_url: MOCK_AVATAR_SVG("林", "#7c2d12"),
        grid: card2Grid,
        is_locked: true,
        locked_at: new Date().toISOString(),
        sponsor_cells: [
          { index: 2, sponsor: sponsors[0] },
          { index: 6, sponsor: sponsors[1] },
          { index: 14, sponsor: sponsors[2] },
          { index: 18, sponsor: sponsors[3] },
          { index: 24, sponsor: sponsors[4] },
        ],
        lines_completed: 0,
        is_listening: false,
        is_winner: false,
        created_at: new Date().toISOString(),
      },
    ],
    winners: [],
    admins: [
      {
        id: "mock-admin-1",
        line_user_id: "mock-super-line",
        display_name: "張總監（預設總控）",
        club_name: "台北市梅花之友會",
        avatar_url: MOCK_AVATAR_SVG("張", "#14532d"),
        role: "SUPER_ADMIN",
        requested_role: null,
        status: "approved",
        note: "系統預設總控",
        approved_by: "SYSTEM_SECRET",
        created_at: new Date().toISOString(),
      },
      {
        id: "mock-admin-2",
        line_user_id: "mock-staff-pending",
        display_name: "王志工",
        club_name: "仁愛分會",
        avatar_url: MOCK_AVATAR_SVG("王", "#4c1d95"),
        role: "PLAYER",
        requested_role: "STAFF",
        status: "pending",
        note: "報到核銷台支援",
        approved_by: null,
        created_at: new Date().toISOString(),
      },
    ],
    auditLogs: [
      {
        id: 1,
        round_id: roundId,
        actor_id: "system",
        actor_name: "模擬系統",
        actor_role: "SYSTEM",
        action: "MOCK_INIT",
        target: "第 1 輪",
        details: {},
        created_at: new Date().toISOString(),
      },
    ],
  };
}

const bc = typeof BroadcastChannel !== "undefined"
  ? new BroadcastChannel(CHANNEL_NAME)
  : null;

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  const init = createInitialState();
  saveState(init);
  return init;
}

function saveState(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  if (bc) bc.postMessage({ type: "STATE_UPDATED", at: Date.now() });
}

export function subscribeMockChanges(cb) {
  const onMsg = () => cb(loadState().round);
  const onStorage = (e) => {
    if (e.key === STORAGE_KEY) cb(loadState().round);
  };
  if (bc) bc.addEventListener("message", onMsg);
  window.addEventListener("storage", onStorage);
  return () => {
    if (bc) bc.removeEventListener("message", onMsg);
    window.removeEventListener("storage", onStorage);
  };
}

export function getMockRole() {
  return localStorage.getItem(ROLE_KEY) || "SUPER_ADMIN";
}

export function setMockRole(role) {
  localStorage.setItem(ROLE_KEY, role);
}

export function getMockPlayerProfile() {
  try {
    const raw = localStorage.getItem(PLAYER_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return {
    lineUserId: "mock-player-me",
    name: "李測試賓客",
    picture: MOCK_AVATAR_SVG("李", "#0f4c81"),
  };
}

function getMockActor() {
  const role = getMockRole();
  const profile = getMockPlayerProfile();
  return {
    id: role === "PLAYER" ? profile.lineUserId : `mock-${role.toLowerCase()}`,
    displayName: role === "SUPER_ADMIN"
      ? "張總監（L1模擬）"
      : role === "HOST"
      ? "林主持（L2模擬）"
      : role === "STAFF"
      ? "陳核銷（L3模擬）"
      : profile.name,
    avatarUrl: profile.picture,
    role,
    authType: "mock",
  };
}

function appendLog(state, actor, action, target = "", details = {}) {
  const nextId = (state.auditLogs[0]?.id || 0) + 1;
  state.auditLogs.unshift({
    id: nextId,
    round_id: state.round.id,
    actor_id: actor.id,
    actor_name: actor.displayName,
    actor_role: actor.role,
    action,
    target,
    details,
    created_at: new Date().toISOString(),
  });
}

function generateSponsorCells(sponsors) {
  const all = Array.from({ length: 25 }, (_, i) => i);
  for (let i = all.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  return all.slice(0, 5).map((idx, i) => ({
    index: idx,
    sponsor: sponsors[i] || `贊助商 ${i + 1}`,
  }));
}

function reevalMockRound(state, ballForNewWinners) {
  const drawnSet = new Set(state.round.drawn_numbers);
  let listeningCount = 0;
  let lockedCount = 0;
  const newWinners = [];

  for (const card of state.cards) {
    if (!card.is_locked || !Array.isArray(card.grid) || card.grid.length !== 25) {
      continue;
    }
    lockedCount += 1;
    const ev = evaluateGrid(card.grid, drawnSet, state.round.required_lines);
    card.lines_completed = ev.linesCompleted;
    card.is_listening = ev.isListening && !ev.isWinner;

    if (card.is_listening) listeningCount += 1;

    if (ev.isWinner && !card.is_winner) {
      card.is_winner = true;
      const code = `LION-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
      const winnerObj = {
        id: `mock-win-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        round_id: state.round.id,
        card_id: card.id,
        line_user_id: card.line_user_id,
        display_name: card.display_name,
        club_name: card.club_name,
        table_no: card.table_no,
        avatar_url: card.avatar_url,
        winning_ball: ballForNewWinners ?? state.round.last_drawn_number ?? 0,
        lines_completed: ev.linesCompleted,
        claim_code: code,
        claim_status: "unclaimed",
        claimed_at: null,
        claimed_by: null,
        won_at: new Date().toISOString(),
      };
      state.winners.unshift(winnerObj);
      newWinners.push(winnerObj);
    } else if (ev.isWinner) {
      card.is_winner = true;
    }
  }

  state.round.total_cards = state.cards.length;
  state.round.locked_cards = lockedCount;
  state.round.listening_count = listeningCount;

  const maxWinners = state.round.max_winners || 2;
  if (state.winners.length >= maxWinners) {
    state.round.status = "FINISHED";
  } else if (state.round.drawn_numbers.length > 0) {
    state.round.status = "active";
  }

  state.round.winners_feed = state.winners.map((w) => ({
    id: w.id,
    display_name: w.display_name,
    club_name: w.club_name,
    table_no: w.table_no,
    avatar_url: w.avatar_url,
    winning_ball: w.winning_ball,
    lines_completed: w.lines_completed,
    claim_status: w.claim_status,
    won_at: w.won_at,
  }));
  return newWinners;
}

function requireMockRole(actor, allowed) {
  if (!allowed.includes(actor.role)) {
    throw new Error(`權限不足：目前身分為 ${actor.role}`);
  }
}

export function mockGetPublicRound() {
  return loadState().round;
}

export async function mockCallGateway(action, body = {}) {
  const state = loadState();
  const playerProfile = getMockPlayerProfile();
  const actor = getMockActor();

  if (action === "player_status") {
    const myRole = getMockRole();
    const card = state.cards.find((c) => c.line_user_id === playerProfile.lineUserId) || null;
    const winner = card
      ? state.winners.find((w) => w.card_id === card.id) || null
      : null;
    const staffBlocked = Boolean(state.round.block_staff_cards) &&
      ["SUPER_ADMIN", "HOST", "STAFF"].includes(myRole);
    return {
      profile: playerProfile,
      role: myRole,
      round: state.round,
      card,
      winner,
      staffBlocked,
    };
  }

  if (action === "claim_card") {
    if (state.round.status === "FINISHED" || state.round.status === "ended") {
      throw new Error("本輪遊戲已圓滿結束，請等候下一輪開始");
    }
    const myRole = getMockRole();
    if (state.round.block_staff_cards && ["SUPER_ADMIN", "HOST", "STAFF"].includes(myRole)) {
      throw new Error("本輪已開啟「禁止工作人員領卡」，工作人員無法參與抽獎");
    }
    const existing = state.cards.find((c) => c.line_user_id === playerProfile.lineUserId);
    if (existing) return { round: state.round, card: existing, alreadyClaimed: true };

    if (state.round.drawn_numbers.length > 0) {
      throw new Error("本輪已開始抽球，無法再新領卡選號");
    }

    const clubName = String(body.club_name || "").trim();
    const displayName = String(body.display_name || "").trim();
    const tableNo = String(body.table_no || "").trim();
    if (!clubName || !displayName || !tableNo) {
      throw new Error("請完整填寫分會、姓名與桌號");
    }

    const card = {
      id: `mock-card-${Date.now()}`,
      round_id: state.round.id,
      line_user_id: playerProfile.lineUserId,
      display_name: displayName,
      club_name: clubName,
      table_no: tableNo,
      avatar_url: playerProfile.picture,
      grid: [],
      is_locked: false,
      locked_at: null,
      sponsor_cells: generateSponsorCells(state.round.sponsors),
      lines_completed: 0,
      is_listening: false,
      is_winner: false,
      created_at: new Date().toISOString(),
    };
    state.cards.push(card);
    state.round.total_cards = state.cards.length;
    appendLog(state, { ...actor, displayName }, "CLAIM_CARD", `${clubName} / ${tableNo}桌`);
    saveState(state);
    return { round: state.round, card, alreadyClaimed: false };
  }

  if (action === "lock_card") {
    if (state.round.status === "FINISHED" || state.round.status === "ended") {
      throw new Error("本輪遊戲已圓滿結束，無法修改或鎖定號碼");
    }
    if (state.round.drawn_numbers.length > 0) {
      throw new Error("本輪已開始抽球，嚴禁再修改或鎖定號碼");
    }
    if (!body.confirmed) {
      throw new Error("請勾選「我已確認選號完成（鎖定後不可更改）」");
    }
    const card = state.cards.find((c) => c.line_user_id === playerProfile.lineUserId);
    if (!card) throw new Error("尚未完成報到領卡");
    if (card.is_locked) throw new Error("您的選號已完成鎖定，不可再更改");

    const grid = Array.isArray(body.grid) ? body.grid.map(Number) : [];
    if (grid.length !== 25 || new Set(grid).size !== 25 || grid.some((n) => !Number.isInteger(n) || n < 1 || n > 50)) {
      throw new Error("必須選滿 25 個 1–50 不重複整數");
    }

    card.grid = grid;
    card.is_locked = true;
    card.locked_at = new Date().toISOString();
    reevalMockRound(state, state.round.last_drawn_number);
    appendLog(state, { ...actor, displayName: card.display_name }, "LOCK_CARD", `${card.club_name} / ${card.table_no}桌`);
    saveState(state);
    return { round: state.round, card };
  }

  if (action === "apply_staff") {
    const requestedRole = String(body.requested_role || "").trim();
    const clubName = String(body.club_name || "").trim();
    const displayName = String(body.display_name || playerProfile.name).trim();
    const note = String(body.note || "").trim();
    if (!["HOST", "STAFF"].includes(requestedRole)) {
      throw new Error("請選擇申請角色");
    }
    const existingIdx = state.admins.findIndex((a) => a.line_user_id === playerProfile.lineUserId);
    const rec = {
      id: existingIdx >= 0 ? state.admins[existingIdx].id : `mock-adm-${Date.now()}`,
      line_user_id: playerProfile.lineUserId,
      display_name: displayName,
      club_name: clubName,
      avatar_url: playerProfile.picture,
      role: "PLAYER",
      requested_role: requestedRole,
      status: "pending",
      note,
      approved_by: null,
      created_at: new Date().toISOString(),
    };
    if (existingIdx >= 0) state.admins[existingIdx] = rec;
    else state.admins.unshift(rec);
    appendLog(state, actor, "APPLY_STAFF", requestedRole, { clubName, note });
    saveState(state);
    return { application: rec };
  }

  if (action === "pin_login") {
    const pin = String(body.pin || "").trim();
    if (pin === "9999") {
      setMockRole("SUPER_ADMIN");
      return { token: "mock-token-super", actor: getMockActor() };
    }
    if (pin === "1234") {
      setMockRole("HOST");
      return { token: "mock-token-host", actor: getMockActor() };
    }
    throw new Error("模擬 PIN 碼錯誤（提示：總控 9999 / 音控 1234）");
  }

  if (action === "line_admin_login") {
    const myAdmin = state.admins.find((a) => a.line_user_id === playerProfile.lineUserId);
    return {
      token: actor.role === "PLAYER" ? null : `mock-token-${actor.role}`,
      actor,
      adminStatus: myAdmin?.status || null,
      requestedRole: myAdmin?.requested_role || null,
    };
  }

  if (action === "admin_state") {
    requireMockRole(actor, ["SUPER_ADMIN", "HOST", "STAFF"]);
    return {
      actor,
      round: state.round,
      cards: state.cards,
      winners: state.winners.map((w) => ({
        ...w,
        claim_code: actor.role === "HOST" ? "****" : w.claim_code,
      })),
    };
  }

  if (action === "draw_ball" || action === "manual_ball") {
    requireMockRole(actor, ["SUPER_ADMIN", "HOST"]);
    if (state.round.status === "FINISHED" || state.round.status === "ended") {
      throw new Error("本輪已開出足夠得獎者，遊戲已結束，請先開啟新一輪");
    }

    let ball;
    if (action === "manual_ball") {
      ball = Number(body.ball);
      if (!Number.isInteger(ball) || ball < 1 || ball > 50) {
        throw new Error("補號數字必須為 1 到 50 的整數");
      }
      if (state.round.drawn_numbers.includes(ball)) {
        throw new Error(`球號 ${ball} 已經開出過了`);
      }
    } else {
      const remaining = [];
      for (let i = 1; i <= 50; i++) {
        if (!state.round.drawn_numbers.includes(i)) remaining.push(i);
      }
      if (remaining.length === 0) throw new Error("1–50 號球已全部抽完");
      ball = remaining[Math.floor(Math.random() * remaining.length)];
    }

    state.round.status = "active";
    state.round.drawn_numbers.push(ball);
    state.round.last_drawn_number = ball;
    state.round.last_drawn_at = new Date().toISOString();

    const newWinners = reevalMockRound(state, ball);
    appendLog(state, actor, action === "draw_ball" ? "DRAW_BALL" : "MANUAL_BALL", String(ball), {
      new_winners_count: newWinners.length,
      round_status: state.round.status,
    });
    saveState(state);
    return { ball, round: state.round, new_winners: newWinners, pushStatus: { skipped: true, sent: 0 } };
  }

  if (action === "toggle_qr") {
    requireMockRole(actor, ["SUPER_ADMIN", "HOST"]);
    state.round.show_qr = Boolean(body.show_qr);
    appendLog(state, actor, "TOGGLE_QR", state.round.show_qr ? "顯示" : "隱藏");
    saveState(state);
    return { round: state.round };
  }

  if (action === "redeem_claim") {
    requireMockRole(actor, ["SUPER_ADMIN", "STAFF"]);
    const code = String(body.claim_code || "").trim().toUpperCase();
    const winner = state.winners.find((w) => w.claim_code === code);
    if (!winner) throw new Error(`查無核銷碼：${code}`);
    if (winner.claim_status === "claimed") {
      throw new Error(`核銷碼 ${code} 已於先前核銷完成（${winner.display_name}）`);
    }
    winner.claim_status = "claimed";
    winner.claimed_at = new Date().toISOString();
    winner.claimed_by = actor.displayName;
    reevalMockRound(state, state.round.last_drawn_number);
    appendLog(state, actor, "REDEEM_CLAIM", `${winner.display_name} (${code})`);
    saveState(state);
    return { winner };
  }

  if (action === "list_admins") {
    requireMockRole(actor, ["SUPER_ADMIN"]);
    return { admins: state.admins };
  }

  if (action === "review_admin") {
    requireMockRole(actor, ["SUPER_ADMIN"]);
    const adm = state.admins.find((a) => a.id === body.admin_id);
    if (!adm) throw new Error("找不到該人員紀錄");
    if (body.decision === "approve") {
      adm.role = body.role || "STAFF";
      adm.status = "approved";
      adm.approved_by = actor.displayName;
      appendLog(state, actor, "APPROVE_ADMIN", `${adm.display_name} -> ${adm.role}`);
    } else if (body.decision === "revoke") {
      adm.role = "PLAYER";
      adm.status = "revoked";
      adm.approved_by = actor.displayName;
      appendLog(state, actor, "REVOKE_ADMIN", adm.display_name);
    }
    saveState(state);
    return { admin: adm };
  }

  if (action === "update_settings") {
    requireMockRole(actor, ["SUPER_ADMIN"]);
    const lines = Number(body.required_lines);
    const maxWinners = body.max_winners !== undefined ? Number(body.max_winners) : (state.round.max_winners || 2);
    const sponsors = (body.sponsors || []).map((s) => String(s || "").trim()).filter(Boolean);
    if (!Number.isInteger(lines) || lines < 1 || lines > 12) {
      throw new Error("連線數必須為 1 到 12");
    }
    if (!Number.isInteger(maxWinners) || maxWinners < 1 || maxWinners > 50) {
      throw new Error("得獎名額上限必須為 1 到 50");
    }
    if (sponsors.length !== 5) {
      throw new Error("必須填寫剛好 5 組贊助商名稱");
    }
    state.round.required_lines = lines;
    state.round.max_winners = maxWinners;
    state.round.sponsors = sponsors;
    state.round.block_staff_cards = Boolean(body.block_staff_cards);
    state.round.title = String(body.title || state.round.title).trim() || state.round.title;
    reevalMockRound(state, state.round.last_drawn_number);
    appendLog(state, actor, "UPDATE_SETTINGS", `連線=${lines}/名額=${maxWinners}`, {
      block_staff_cards: state.round.block_staff_cards,
    });
    saveState(state);
    return { round: state.round };
  }

  if (action === "get_audit_logs") {
    requireMockRole(actor, ["SUPER_ADMIN"]);
    return { logs: state.auditLogs };
  }

  if (action === "start_new_round") {
    requireMockRole(actor, ["SUPER_ADMIN"]);
    if (String(body.confirm_code || "").trim() !== "NEW-ROUND") {
      throw new Error("二次確認碼錯誤，請輸入 NEW-ROUND");
    }
    state.round = {
      ...state.round,
      id: `mock-round-${state.round.round_no + 1}`,
      round_no: state.round.round_no + 1,
      status: "waiting",
      drawn_numbers: [],
      last_drawn_number: null,
      last_drawn_at: null,
      show_qr: true,
      total_cards: 0,
      locked_cards: 0,
      listening_count: 0,
      winners_feed: [],
    };
    state.cards = [];
    state.winners = [];
    appendLog(state, actor, "START_NEW_ROUND", `第 ${state.round.round_no} 輪`);
    saveState(state);
    return { round: state.round };
  }

  if (action === "reset_test_data") {
    requireMockRole(actor, ["SUPER_ADMIN"]);
    if (String(body.confirm_code || "").trim() !== "RESET-TEST") {
      throw new Error("二次確認碼錯誤，請輸入 RESET-TEST");
    }
    const fresh = createInitialState();
    fresh.auditLogs = [
      {
        id: (state.auditLogs[0]?.id || 0) + 1,
        round_id: fresh.round.id,
        actor_id: actor.id,
        actor_name: actor.displayName,
        actor_role: actor.role,
        action: "RESET_TEST_DATA",
        target: `第 ${state.round.round_no} 輪`,
        details: {},
        created_at: new Date().toISOString(),
      },
      ...state.auditLogs,
    ];
    saveState(fresh);
    return { round: fresh.round };
  }

  throw new Error(`未知操作: ${action}`);
}

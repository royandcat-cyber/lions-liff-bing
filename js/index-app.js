import {
  el,
  evaluateGrid,
  isMockMode,
  roleLabel,
  safeAvatarNode,
  showToast,
} from "./bingo-utils.js";
import {
  callGateway,
  fetchPublicCurrentRound,
  getLiffEntryUrl,
} from "./api.js";
import {
  getMockPlayerProfile,
  getMockRole,
  setMockRole,
  subscribeMockChanges,
} from "./mock-engine.js";

const cfg = window.LIONS_BINGO_CONFIG || {};
const state = {
  idToken: "",
  profile: null,
  role: "PLAYER",
  round: null,
  card: null,
  winner: null,
  staffBlocked: false,
  autoLight: true,
  manualLitSet: new Set(),
  wasListening: false,
  lastDrawnCount: -1,
  pollTimer: null,
};

const els = {
  mockBar: document.getElementById("mock-bar"),
  mockRoleSelect: document.getElementById("mock-role-select"),
  avatarSlot: document.getElementById("avatar-slot"),
  userName: document.getElementById("user-name"),
  roundMeta: document.getElementById("round-meta"),
  roleBadge: document.getElementById("role-badge"),
  lineGuideCard: document.getElementById("line-guide-card"),
  openInLineBtn: document.getElementById("open-in-line-btn"),
  lineWebLoginBtn: document.getElementById("line-web-login-btn"),
  staffBlockedCard: document.getElementById("staff-blocked-card"),
  claimSection: document.getElementById("claim-section"),
  claimForm: document.getElementById("claim-form"),
  inputClub: document.getElementById("input-club"),
  inputName: document.getElementById("input-name"),
  inputTable: document.getElementById("input-table"),
  claimSubmitBtn: document.getElementById("claim-submit-btn"),
  cardSection: document.getElementById("card-section"),
  listeningBanner: document.getElementById("listening-banner"),
  winnerBanner: document.getElementById("winner-banner"),
  claimCodeText: document.getElementById("claim-code-text"),
  claimStatusText: document.getElementById("claim-status-text"),
  latestBall: document.getElementById("latest-ball"),
  cardOwnerTag: document.getElementById("card-owner-tag"),
  linesProgress: document.getElementById("lines-progress"),
  toggleLightMode: document.getElementById("toggle-light-mode"),
  bingoGrid: document.getElementById("bingo-grid"),
  drawnCountText: document.getElementById("drawn-count-text"),
  drawnHistory: document.getElementById("drawn-history"),
};

function manualStorageKey() {
  return state.card ? `lions_bingo_manual_${state.card.round_id}_${state.card.id}` : "";
}

function loadManualLit() {
  state.manualLitSet.clear();
  const key = manualStorageKey();
  if (!key) return;
  try {
    const arr = JSON.parse(localStorage.getItem(key) || "[]");
    if (Array.isArray(arr)) arr.forEach((n) => state.manualLitSet.add(Number(n)));
  } catch {
    // ignore
  }
}

function saveManualLit() {
  const key = manualStorageKey();
  if (!key) return;
  localStorage.setItem(key, JSON.stringify([...state.manualLitSet]));
}

function renderProfile() {
  if (!state.profile) return;
  const avatar = safeAvatarNode(state.profile.picture, state.profile.name);
  els.avatarSlot.replaceWith(avatar);
  avatar.id = "avatar-slot";
  els.avatarSlot = avatar;

  els.userName.textContent = state.profile.name || "獅友";
  els.roleBadge.textContent = roleLabel(state.role);
  if (state.round) {
    els.roundMeta.textContent = `第 ${state.round.round_no} 輪｜目標 ${state.round.required_lines} 條線`;
  }
}

function renderMainView() {
  renderProfile();

  els.staffBlockedCard.classList.add("hidden");
  els.claimSection.classList.add("hidden");
  els.cardSection.classList.add("hidden");

  if (!state.card) {
    if (state.staffBlocked) {
      els.staffBlockedCard.classList.remove("hidden");
      return;
    }
    els.claimSection.classList.remove("hidden");
    if (!els.inputName.value && state.profile?.name) {
      els.inputName.value = state.profile.name;
    }
    return;
  }

  els.cardSection.classList.remove("hidden");
  const round = state.round;
  const drawn = Array.isArray(round?.drawn_numbers) ? round.drawn_numbers : [];
  const drawnSet = new Set(drawn);
  const officialEval = evaluateGrid(state.card.grid, drawnSet, round?.required_lines || 1);

  const activeLitSet = state.autoLight ? drawnSet : state.manualLitSet;
  const sponsorMap = new Map(
    (state.card.sponsor_cells || []).map((s) => [Number(s.index), String(s.sponsor)]),
  );

  els.latestBall.textContent = round?.last_drawn_number ?? "--";
  els.cardOwnerTag.textContent = `${state.card.club_name} · ${state.card.table_no}桌`;
  els.linesProgress.textContent = `目前連線：${officialEval.linesCompleted} / ${round?.required_lines || 1}`;
  els.drawnCountText.textContent = `已開出 ${drawn.length} / 50 球`;
  els.toggleLightMode.textContent = state.autoLight ? "模式：自動亮燈" : "模式：手動亮燈";

  // 聽牌提示與震動
  if (officialEval.isListening && !officialEval.isWinner) {
    els.listeningBanner.classList.remove("hidden");
    if (!state.wasListening && navigator.vibrate) {
      navigator.vibrate([120, 60, 120]);
    }
    state.wasListening = true;
  } else {
    els.listeningBanner.classList.add("hidden");
    state.wasListening = false;
  }

  // 中獎核銷碼橫幅
  if (officialEval.isWinner && state.winner) {
    els.winnerBanner.classList.remove("hidden");
    els.claimCodeText.textContent = state.winner.claim_code || "產生中...";
    els.claimStatusText.textContent = state.winner.claim_status === "claimed"
      ? "✅ 已完成領獎核銷"
      : "⏳ 尚未核銷，請至領獎台兌換";
  } else {
    els.winnerBanner.classList.add("hidden");
  }

  // 5x5 賓果格渲染（純 DOM 操作防 XSS）
  const frag = document.createDocumentFragment();
  state.card.grid.forEach((num, idx) => {
    const isFree = num === 0;
    const isLit = isFree || activeLitSet.has(num);
    const isLatest = !isFree && num === round?.last_drawn_number;
    const isLineWin = officialEval.winningCells.has(idx) && isLit;
    const sponsorName = sponsorMap.get(idx);

    const classes = ["bingo-cell"];
    if (isFree) classes.push("is-free");
    if (isLit) classes.push("is-lit");
    if (isLatest) classes.push("is-latest");
    if (isLineWin) classes.push("is-line-win");
    if (sponsorName) classes.push("is-sponsor");

    const cell = el("button", {
      type: "button",
      class: classes.join(" "),
      "aria-label": isFree ? "中央免費格 FREE" : `號碼 ${num}${sponsorName ? ` 贊助商 ${sponsorName}` : ""}`,
      onClick: () => {
        if (isFree || state.autoLight) return;
        if (state.manualLitSet.has(num)) state.manualLitSet.delete(num);
        else state.manualLitSet.add(num);
        saveManualLit();
        renderMainView();
      },
    });

    cell.appendChild(el("span", { class: "cell-num", text: isFree ? "FREE" : String(num) }));
    if (sponsorName) {
      cell.appendChild(el("span", { class: "sponsor-tag", text: sponsorName }));
    }
    frag.appendChild(cell);
  });
  els.bingoGrid.replaceChildren(frag);

  // 已開球紀錄
  if (drawn.length === 0) {
    els.drawnHistory.textContent = "尚無開球";
  } else {
    const hFrag = document.createDocumentFragment();
    drawn.forEach((n) => {
      hFrag.appendChild(
        el("span", {
          class: "badge",
          style: n === round?.last_drawn_number ? "border-color:#fff; background:var(--gold-500); color:#181000;" : "",
          text: String(n),
        }),
      );
    });
    els.drawnHistory.replaceChildren(hFrag);
  }
}

async function syncPlayerFullStatus() {
  const res = await callGateway("player_status", {}, { idToken: state.idToken });
  state.profile = res.profile;
  state.role = res.role;
  state.round = res.round;
  const prevCardId = state.card?.id;
  state.card = res.card;
  state.winner = res.winner;
  state.staffBlocked = res.staffBlocked;
  state.lastDrawnCount = (res.round?.drawn_numbers || []).length;
  if (state.card && state.card.id !== prevCardId) {
    loadManualLit();
  }
  renderMainView();
}

async function pollRoundLightly() {
  if (document.hidden) return;
  try {
    const publicRound = await fetchPublicCurrentRound();
    if (!publicRound) return;

    const roundChanged = !state.round || publicRound.id !== state.round.id;
    const newCount = (publicRound.drawn_numbers || []).length;
    const drawnChanged = newCount !== state.lastDrawnCount;
    const settingsChanged = state.round && (
      publicRound.required_lines !== state.round.required_lines ||
      publicRound.block_staff_cards !== state.round.block_staff_cards ||
      publicRound.status !== state.round.status
    );

    state.round = publicRound;
    state.lastDrawnCount = newCount;

    if (roundChanged || settingsChanged) {
      await syncPlayerFullStatus();
      return;
    }

    if (state.card && drawnChanged) {
      const ev = evaluateGrid(
        state.card.grid,
        new Set(publicRound.drawn_numbers || []),
        publicRound.required_lines,
      );
      if (ev.isWinner && !state.winner) {
        await syncPlayerFullStatus();
        return;
      }
    }

    if (state.card && state.winner && state.winner.claim_status === "unclaimed") {
      const myFeed = (publicRound.winners_feed || []).find((w) => w.id === state.winner.id);
      if (myFeed && myFeed.claim_status === "claimed") {
        state.winner.claim_status = "claimed";
      }
    }

    renderMainView();
  } catch {
    // 輪詢偶發網路波動靜默重試
  }
}

async function initApp() {
  if (isMockMode()) {
    els.mockBar.classList.remove("hidden");
    els.mockRoleSelect.value = getMockRole();
    els.mockRoleSelect.addEventListener("change", async () => {
      setMockRole(els.mockRoleSelect.value);
      await syncPlayerFullStatus();
    });
    state.profile = getMockPlayerProfile();
    await syncPlayerFullStatus();
    subscribeMockChanges(() => pollRoundLightly());
  } else {
    if (!cfg.LIFF_ID || cfg.LIFF_ID === "YOUR_LIFF_ID") {
      els.userName.textContent = "尚未設定 LIFF_ID";
      els.roundMeta.textContent = "請先於 config.js 填入 LIFF_ID";
      showToast("請於 config.js 填入有效的 LIFF_ID（或加 ?mock=1 單機測試）", "error");
      return;
    }

    try {
      await window.liff.init({ liffId: cfg.LIFF_ID });
      if (!window.liff.isLoggedIn()) {
        els.lineGuideCard.classList.remove("hidden");
        els.openInLineBtn.href = getLiffEntryUrl();
        els.lineWebLoginBtn.addEventListener("click", () => window.liff.login());
        els.userName.textContent = "尚未登入 LINE";
        els.roundMeta.textContent = "請點擊下方按鈕開啟";
        return;
      }
      state.idToken = window.liff.getIDToken() || "";
      await syncPlayerFullStatus();
    } catch (err) {
      showToast(err.message || "LIFF 初始化失敗", "error");
      els.lineGuideCard.classList.remove("hidden");
      els.openInLineBtn.href = getLiffEntryUrl();
      return;
    }
  }

  const intervalMs = Number(cfg.POLL_INTERVAL_MS) || 3000;
  state.pollTimer = setInterval(pollRoundLightly, intervalMs);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) pollRoundLightly();
  });
}

els.claimForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  els.claimSubmitBtn.disabled = true;
  try {
    const res = await callGateway(
      "claim_card",
      {
        club_name: els.inputClub.value.trim(),
        display_name: els.inputName.value.trim(),
        table_no: els.inputTable.value.trim(),
      },
      { idToken: state.idToken },
    );
    state.round = res.round;
    state.card = res.card;
    loadManualLit();
    renderMainView();
    showToast(res.alreadyClaimed ? "已載入您本輪的賓果卡" : "領卡成功！祝您賓果連連！", "success");
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    els.claimSubmitBtn.disabled = false;
  }
});

els.toggleLightMode.addEventListener("click", () => {
  state.autoLight = !state.autoLight;
  renderMainView();
});

initApp();

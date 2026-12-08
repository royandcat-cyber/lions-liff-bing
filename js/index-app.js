import {
  BINGO_LINES,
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
  draftNumbers: [],
  wasListening: false,
  lastDrawnCount: -1,
  pollTimer: null,
};

const els = {
  mockBar: document.getElementById("mock-bar"),
  mockRoleSelect: document.getElementById("mock-role-select"),
  eventBrandTitle: document.getElementById("event-brand-title"),
  avatarSlot: document.getElementById("avatar-slot"),
  userName: document.getElementById("user-name"),
  roundMeta: document.getElementById("round-meta"),
  roleBadge: document.getElementById("role-badge"),
  lineGuideCard: document.getElementById("line-guide-card"),
  openInLineBtn: document.getElementById("open-in-line-btn"),
  lineWebLoginBtn: document.getElementById("line-web-login-btn"),
  staffBlockedCard: document.getElementById("staff-blocked-card"),
  roundClosedCard: document.getElementById("round-closed-card"),
  roundClosedBanner: document.getElementById("round-closed-banner"),
  roundClosedWinners: document.getElementById("round-closed-winners"),
  claimSection: document.getElementById("claim-section"),
  claimForm: document.getElementById("claim-form"),
  inputClub: document.getElementById("input-club"),
  inputName: document.getElementById("input-name"),
  inputTable: document.getElementById("input-table"),
  claimSubmitBtn: document.getElementById("claim-submit-btn"),
  pickSection: document.getElementById("pick-section"),
  pickProgressText: document.getElementById("pick-progress-text"),
  autoPickBtn: document.getElementById("auto-pick-btn"),
  clearPickBtn: document.getElementById("clear-pick-btn"),
  pickPreviewGrid: document.getElementById("pick-preview-grid"),
  picker50: document.getElementById("picker-50"),
  confirmLockCheckbox: document.getElementById("confirm-lock-checkbox"),
  lockCardBtn: document.getElementById("lock-card-btn"),
  cardSection: document.getElementById("card-section"),
  cardFinishedBanner: document.getElementById("card-finished-banner"),
  cardFinishedWinners: document.getElementById("card-finished-winners"),
  listeningBanner: document.getElementById("listening-banner"),
  winnerBanner: document.getElementById("winner-banner"),
  claimCodeText: document.getElementById("claim-code-text"),
  claimStatusText: document.getElementById("claim-status-text"),
  latestBall: document.getElementById("latest-ball"),
  cardOwnerTag: document.getElementById("card-owner-tag"),
  linesProgress: document.getElementById("lines-progress"),
  bingoGrid: document.getElementById("bingo-grid"),
  bingoLinesSvg: document.getElementById("bingo-lines-svg"),
  drawnCountText: document.getElementById("drawn-count-text"),
  drawnHistory: document.getElementById("drawn-history"),
};

function draftStorageKey() {
  return state.card ? `lions_bingo_draft_${state.card.round_id}_${state.card.id}` : "";
}

function loadDraftNumbers() {
  const key = draftStorageKey();
  if (!key) {
    state.draftNumbers = [];
    return;
  }
  try {
    const arr = JSON.parse(localStorage.getItem(key) || "[]");
    if (Array.isArray(arr)) {
      const unique = [];
      const seen = new Set();
      for (const x of arr) {
        const n = Number(x);
        if (Number.isInteger(n) && n >= 1 && n <= 50 && !seen.has(n)) {
          seen.add(n);
          unique.push(n);
        }
      }
      state.draftNumbers = unique.slice(0, 25);
      return;
    }
  } catch {
    // ignore
  }
  state.draftNumbers = [];
}

function saveDraftNumbers() {
  const key = draftStorageKey();
  if (!key) return;
  localStorage.setItem(key, JSON.stringify(state.draftNumbers));
}

function isRoundFinished(round) {
  return round?.status === "FINISHED" || round?.status === "ended";
}

function renderProfile() {
  const brand = state.round?.title || cfg.EVENT_TITLE || "台北市梅花之友會";
  els.eventBrandTitle.textContent = brand;
  document.title = `${brand}｜數位桌次賓果`;

  if (!state.profile) return;
  const avatar = safeAvatarNode(state.profile.picture, state.profile.name);
  els.avatarSlot.replaceWith(avatar);
  avatar.id = "avatar-slot";
  els.avatarSlot = avatar;

  els.userName.textContent = state.profile.name || "貴賓";
  els.roleBadge.textContent = roleLabel(state.role);
  if (state.round) {
    els.roundMeta.textContent =
      `第 ${state.round.round_no} 輪｜目標 ${state.round.required_lines} 條線｜名額 ${state.round.max_winners || 2} 位`;
  }
}

function renderPickStage() {
  els.pickSection.classList.remove("hidden");
  const count = state.draftNumbers.length;
  els.pickProgressText.textContent = `已選 ${count} / 25 格（點擊預覽格或下方號碼可取消）`;

  const sponsorMap = new Map(
    (state.card?.sponsor_cells || []).map((s) => [Number(s.index), String(s.sponsor)]),
  );

  // 5x5 選號預覽格
  const prevFrag = document.createDocumentFragment();
  for (let i = 0; i < 25; i++) {
    const val = state.draftNumbers[i];
    const sponsorName = sponsorMap.get(i);
    const cls = ["bingo-cell", "is-pickable"];
    if (!val) cls.push("is-empty-slot");
    else cls.push("is-lit");
    if (sponsorName) cls.push("is-sponsor");

    const cell = el("button", {
      type: "button",
      class: cls.join(" "),
      "aria-label": val ? `第${i + 1}格號碼${val}，點擊取消` : `第${i + 1}格尚未選號`,
      onClick: () => {
        if (!val) return;
        state.draftNumbers = state.draftNumbers.filter((n) => n !== val);
        saveDraftNumbers();
        renderPickStage();
      },
    });

    cell.appendChild(
      el("span", {
        class: "cell-num",
        style: val ? "" : "font-size:0.95rem; color:var(--text-muted);",
        text: val ? String(val) : `#${i + 1}`,
      }),
    );
    if (sponsorName) {
      cell.appendChild(el("span", { class: "sponsor-tag", text: sponsorName }));
    }
    prevFrag.appendChild(cell);
  }
  els.pickPreviewGrid.replaceChildren(prevFrag);

  // 1-50 選號盤
  const pickedSet = new Set(state.draftNumbers);
  const pFrag = document.createDocumentFragment();
  for (let n = 1; n <= 50; n++) {
    const isPicked = pickedSet.has(n);
    const btn = el("button", {
      type: "button",
      class: `picker-num${isPicked ? " is-picked" : ""}`,
      text: String(n),
      onClick: () => {
        if (isPicked) {
          state.draftNumbers = state.draftNumbers.filter((x) => x !== n);
        } else {
          if (state.draftNumbers.length >= 25) {
            showToast("已選滿 25 格！請先取消任一號碼或直接勾選鎖定", "error");
            return;
          }
          state.draftNumbers = [...state.draftNumbers, n];
        }
        saveDraftNumbers();
        renderPickStage();
      },
    });
    pFrag.appendChild(btn);
  }
  els.picker50.replaceChildren(pFrag);

  // 勾選確認鎖定按鈕狀態
  if (count < 25) {
    els.confirmLockCheckbox.checked = false;
  }
  els.confirmLockCheckbox.disabled = count !== 25;
  els.lockCardBtn.disabled = !(count === 25 && els.confirmLockCheckbox.checked);
}

function renderWinningLinesSvg(completedLines) {
  const svgNS = "http://www.w3.org/2000/svg";
  const frag = document.createDocumentFragment();
  for (const lineIdx of completedLines) {
    const line = BINGO_LINES[lineIdx];
    if (!line) continue;
    const startIdx = line[0];
    const endIdx = line[4];
    const x1 = (startIdx % 5) * 100 + 50;
    const y1 = Math.floor(startIdx / 5) * 100 + 50;
    const x2 = (endIdx % 5) * 100 + 50;
    const y2 = Math.floor(endIdx / 5) * 100 + 50;

    const glow = document.createElementNS(svgNS, "line");
    glow.setAttribute("x1", String(x1));
    glow.setAttribute("y1", String(y1));
    glow.setAttribute("x2", String(x2));
    glow.setAttribute("y2", String(y2));
    glow.setAttribute("stroke", "#fde047");
    glow.setAttribute("stroke-width", "12");
    glow.setAttribute("stroke-linecap", "round");
    glow.setAttribute("opacity", "0.85");
    frag.appendChild(glow);

    const core = document.createElementNS(svgNS, "line");
    core.setAttribute("x1", String(x1));
    core.setAttribute("y1", String(y1));
    core.setAttribute("x2", String(x2));
    core.setAttribute("y2", String(y2));
    core.setAttribute("stroke", "#ffffff");
    core.setAttribute("stroke-width", "4");
    core.setAttribute("stroke-linecap", "round");
    core.setAttribute("opacity", "0.95");
    frag.appendChild(core);
  }
  els.bingoLinesSvg.replaceChildren(frag);
}

function renderWinnersSummaryInto(container, round) {
  const feed = Array.isArray(round?.winners_feed) ? round.winners_feed : [];
  if (feed.length === 0) {
    container.replaceChildren();
    return;
  }
  const frag = document.createDocumentFragment();
  feed.forEach((w, idx) => {
    frag.appendChild(
      el("div", {
        class: "badge",
        style: "justify-content:center; width:100%; padding:6px 10px;",
        text: `🏆 第 ${idx + 1} 位得獎：${w.display_name}（${w.club_name} · ${w.table_no}桌）`,
      }),
    );
  });
  container.replaceChildren(frag);
}

function renderMainView() {
  renderProfile();

  els.staffBlockedCard.classList.add("hidden");
  els.roundClosedCard.classList.add("hidden");
  els.claimSection.classList.add("hidden");
  els.pickSection.classList.add("hidden");
  els.cardSection.classList.add("hidden");

  const round = state.round;
  const finished = isRoundFinished(round);
  const drawn = Array.isArray(round?.drawn_numbers) ? round.drawn_numbers : [];

  // 尚未領卡
  if (!state.card) {
    if (state.staffBlocked) {
      els.staffBlockedCard.classList.remove("hidden");
      return;
    }
    if (finished) {
      els.roundClosedCard.classList.remove("hidden");
      els.roundClosedBanner.textContent =
        `🏆 本輪已開出 ${(round?.winners_feed || []).length} 位得獎者，遊戲已圓滿結束！`;
      renderWinnersSummaryInto(els.roundClosedWinners, round);
      return;
    }
    if (drawn.length > 0) {
      els.roundClosedCard.classList.remove("hidden");
      els.roundClosedBanner.textContent = "🎱 本輪已開始抽球，無法再新領卡選號，請等候下一輪。";
      els.roundClosedWinners.replaceChildren();
      return;
    }
    els.claimSection.classList.remove("hidden");
    if (!els.inputName.value && state.profile?.name) {
      els.inputName.value = state.profile.name;
    }
    return;
  }

  // 已報到但尚未勾選鎖定 25 格
  if (!state.card.is_locked) {
    if (finished || drawn.length > 0) {
      els.roundClosedCard.classList.remove("hidden");
      els.roundClosedBanner.textContent = finished
        ? "🏆 本輪遊戲已圓滿結束（您的卡片未於開球前完成鎖定）。"
        : "🎱 本輪已開始抽球，未鎖定之號碼無法再修改或參與本輪對獎。";
      renderWinnersSummaryInto(els.roundClosedWinners, round);
      return;
    }
    renderPickStage();
    return;
  }

  // 已鎖定：開獎自動亮燈＋自動畫出連線
  els.cardSection.classList.remove("hidden");
  const drawnSet = new Set(drawn);
  const reqLines = round?.required_lines || 2;
  const officialEval = evaluateGrid(state.card.grid, drawnSet, reqLines);

  const sponsorMap = new Map(
    (state.card.sponsor_cells || []).map((s) => [Number(s.index), String(s.sponsor)]),
  );

  els.latestBall.textContent = round?.last_drawn_number ?? "--";
  els.cardOwnerTag.textContent = `${state.card.club_name} · ${state.card.table_no}桌`;
  els.linesProgress.textContent = `目前連線：${officialEval.linesCompleted} / ${reqLines}`;
  els.drawnCountText.textContent = `已開出 ${drawn.length} / 50 球`;

  if (finished) {
    els.cardFinishedBanner.classList.remove("hidden");
    const winCount = (round?.winners_feed || []).length;
    els.cardFinishedBanner.firstElementChild.textContent =
      `🏆 本輪已開出 ${winCount} 位得獎者，遊戲已圓滿結束！`;
    renderWinnersSummaryInto(els.cardFinishedWinners, round);
  } else {
    els.cardFinishedBanner.classList.add("hidden");
  }

  if (!finished && officialEval.isListening && !officialEval.isWinner) {
    els.listeningBanner.classList.remove("hidden");
    if (!state.wasListening && navigator.vibrate) {
      navigator.vibrate([120, 60, 120]);
    }
    state.wasListening = true;
  } else {
    els.listeningBanner.classList.add("hidden");
    state.wasListening = false;
  }

  if (officialEval.isWinner && state.winner) {
    els.winnerBanner.classList.remove("hidden");
    els.claimCodeText.textContent = state.winner.claim_code || "產生中...";
    els.claimStatusText.textContent = state.winner.claim_status === "claimed"
      ? "✅ 已完成領獎核銷"
      : "⏳ 尚未核銷，請至領獎台兌換";
  } else {
    els.winnerBanner.classList.add("hidden");
  }

  // 25 格全自動亮燈渲染（無 FREE 格，字體 >= 22px）
  const frag = document.createDocumentFragment();
  state.card.grid.forEach((num, idx) => {
    const isLit = drawnSet.has(num);
    const isLatest = num === round?.last_drawn_number;
    const isLineWin = officialEval.winningCells.has(idx) && isLit;
    const sponsorName = sponsorMap.get(idx);

    const classes = ["bingo-cell"];
    if (isLit) classes.push("is-lit");
    if (isLatest) classes.push("is-latest");
    if (isLineWin) classes.push("is-line-win");
    if (sponsorName) classes.push("is-sponsor");

    const cell = el("div", {
      class: classes.join(" "),
      "aria-label": `號碼 ${num}${isLit ? " 已開出" : ""}${sponsorName ? ` 贊助商 ${sponsorName}` : ""}`,
    });
    cell.appendChild(el("span", { class: "cell-num", text: String(num) }));
    if (sponsorName) {
      cell.appendChild(el("span", { class: "sponsor-tag", text: sponsorName }));
    }
    frag.appendChild(cell);
  });
  els.bingoGrid.replaceChildren(frag);
  renderWinningLinesSvg(officialEval.completedLines);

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
  if (state.card && !state.card.is_locked && state.card.id !== prevCardId) {
    loadDraftNumbers();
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
      publicRound.max_winners !== state.round.max_winners ||
      publicRound.block_staff_cards !== state.round.block_staff_cards ||
      publicRound.status !== state.round.status
    );

    state.round = publicRound;
    state.lastDrawnCount = newCount;

    if (roundChanged || settingsChanged) {
      await syncPlayerFullStatus();
      return;
    }

    if (state.card?.is_locked && drawnChanged) {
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
    if (!state.card.is_locked) loadDraftNumbers();
    renderMainView();
    showToast(res.alreadyClaimed ? "已載入您的賓果卡" : "報到完成！請自選或電腦選取 25 個號碼", "success");
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    els.claimSubmitBtn.disabled = false;
  }
});

els.autoPickBtn.addEventListener("click", () => {
  const pool = Array.from({ length: 50 }, (_, i) => i + 1);
  // 若已選滿 25 格則重抽整副 25 格；若未滿則自動補滿剩餘格數
  const base = state.draftNumbers.length >= 25 ? [] : [...state.draftNumbers];
  const used = new Set(base);
  const avail = pool.filter((n) => !used.has(n));
  for (let i = avail.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [avail[i], avail[j]] = [avail[j], avail[i]];
  }
  const need = 25 - base.length;
  state.draftNumbers = [...base, ...avail.slice(0, need)];
  saveDraftNumbers();
  renderPickStage();
});

els.clearPickBtn.addEventListener("click", () => {
  state.draftNumbers = [];
  els.confirmLockCheckbox.checked = false;
  saveDraftNumbers();
  renderPickStage();
});

els.confirmLockCheckbox.addEventListener("change", () => {
  els.lockCardBtn.disabled = !(
    state.draftNumbers.length === 25 && els.confirmLockCheckbox.checked
  );
});

els.lockCardBtn.addEventListener("click", async () => {
  if (state.draftNumbers.length !== 25 || !els.confirmLockCheckbox.checked) {
    showToast("請選滿 25 格並勾選確認鎖定", "error");
    return;
  }
  els.lockCardBtn.disabled = true;
  try {
    const res = await callGateway(
      "lock_card",
      {
        grid: state.draftNumbers,
        confirmed: true,
      },
      { idToken: state.idToken },
    );
    state.round = res.round;
    state.card = res.card;
    localStorage.removeItem(draftStorageKey());
    renderMainView();
    showToast("選號已鎖定！準備迎接開獎！", "success");
  } catch (err) {
    showToast(err.message, "error");
    els.lockCardBtn.disabled = false;
  }
});

initApp();

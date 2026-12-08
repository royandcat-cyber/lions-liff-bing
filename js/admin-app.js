import { el, isMockMode, roleLabel, showToast } from "./bingo-utils.js";
import {
  callGateway,
  getStoredGatewayToken,
  setStoredGatewayToken,
  subscribeRoundRealtime,
} from "./api.js";
import {
  getMockRole,
  setMockRole,
} from "./mock-engine.js";

const cfg = window.LIONS_BINGO_CONFIG || {};

const state = {
  actor: null,
  round: null,
  cards: [],
  winners: [],
  admins: [],
  logs: [],
  adminStatus: null,
  requestedRole: null,
  activeTab: "host",
  pendingDangerAction: null,
  idToken: "",
};

const els = {
  mockAdminBar: document.getElementById("mock-admin-bar"),
  adminBrandTitle: document.getElementById("admin-brand-title"),
  adminRoundInfo: document.getElementById("admin-round-info"),
  adminActorName: document.getElementById("admin-actor-name"),
  adminRoleBadge: document.getElementById("admin-role-badge"),
  logoutBtn: document.getElementById("logout-btn"),
  loginSection: document.getElementById("login-section"),
  pinLoginForm: document.getElementById("pin-login-form"),
  pinOperatorName: document.getElementById("pin-operator-name"),
  pinInput: document.getElementById("pin-input"),
  lineAdminLoginBtn: document.getElementById("line-admin-login-btn"),
  applyStaffSection: document.getElementById("apply-staff-section"),
  applyStatusBanner: document.getElementById("apply-status-banner"),
  applyStaffForm: document.getElementById("apply-staff-form"),
  applyName: document.getElementById("apply-name"),
  applyClub: document.getElementById("apply-club"),
  applyRole: document.getElementById("apply-role"),
  applyNote: document.getElementById("apply-note"),
  adminWorkspace: document.getElementById("admin-workspace"),
  tabBtnHost: document.getElementById("tab-btn-host"),
  tabBtnStaff: document.getElementById("tab-btn-staff"),
  tabBtnSuper: document.getElementById("tab-btn-super"),
  tabPanelHost: document.getElementById("tab-panel-host"),
  tabPanelStaff: document.getElementById("tab-panel-staff"),
  tabPanelSuper: document.getElementById("tab-panel-super"),
  hostFinishedBanner: document.getElementById("host-finished-banner"),
  hostLatestBall: document.getElementById("host-latest-ball"),
  hostStatCards: document.getElementById("host-stat-cards"),
  hostStatLocked: document.getElementById("host-stat-locked"),
  hostStatListen: document.getElementById("host-stat-listen"),
  hostStatWin: document.getElementById("host-stat-win"),
  drawBallBtn: document.getElementById("draw-ball-btn"),
  manualBallForm: document.getElementById("manual-ball-form"),
  manualBallInput: document.getElementById("manual-ball-input"),
  manualBallSubmitBtn: document.getElementById("manual-ball-submit-btn"),
  toggleQrBtn: document.getElementById("toggle-qr-btn"),
  hostDrawnList: document.getElementById("host-drawn-list"),
  hostCardsTbody: document.getElementById("host-cards-tbody"),
  redeemForm: document.getElementById("redeem-form"),
  redeemCodeInput: document.getElementById("redeem-code-input"),
  staffWinnersTbody: document.getElementById("staff-winners-tbody"),
  settingsForm: document.getElementById("settings-form"),
  setTitle: document.getElementById("set-title"),
  setLines: document.getElementById("set-lines"),
  setMaxWinners: document.getElementById("set-max-winners"),
  setBlockStaff: document.getElementById("set-block-staff"),
  sponsorInputs: [...document.querySelectorAll(".sponsor-input")],
  openNewRoundDialogBtn: document.getElementById("open-new-round-dialog-btn"),
  openResetDialogBtn: document.getElementById("open-reset-dialog-btn"),
  refreshAdminsBtn: document.getElementById("refresh-admins-btn"),
  superAdminsTbody: document.getElementById("super-admins-tbody"),
  refreshLogsBtn: document.getElementById("refresh-logs-btn"),
  superLogsTbody: document.getElementById("super-logs-tbody"),
  dangerDialog: document.getElementById("confirm-danger-dialog"),
  dangerDialogTitle: document.getElementById("danger-dialog-title"),
  dangerDialogDesc: document.getElementById("danger-dialog-desc"),
  dangerDialogForm: document.getElementById("danger-dialog-form"),
  dangerConfirmInput: document.getElementById("danger-confirm-input"),
  dangerCancelBtn: document.getElementById("danger-cancel-btn"),
};

function allowedTabsForRole(role) {
  if (role === "SUPER_ADMIN") return ["host", "staff", "super"];
  if (role === "HOST") return ["host"];
  if (role === "STAFF") return ["staff"];
  return [];
}

function switchTab(tab) {
  const role = state.actor?.role || "PLAYER";
  const allowed = allowedTabsForRole(role);
  if (!allowed.includes(tab)) {
    state.activeTab = allowed[0] || "host";
  } else {
    state.activeTab = tab;
  }

  const map = [
    ["host", els.tabBtnHost, els.tabPanelHost],
    ["staff", els.tabBtnStaff, els.tabPanelStaff],
    ["super", els.tabBtnSuper, els.tabPanelSuper],
  ];

  map.forEach(([key, btn, panel]) => {
    const canUse = allowed.includes(key);
    btn.disabled = !canUse;
    btn.classList.toggle("hidden", !canUse);
    btn.classList.toggle("active", canUse && state.activeTab === key);
    panel.classList.toggle("hidden", !(canUse && state.activeTab === key));
  });
}

function renderHostTab() {
  const r = state.round;
  if (!r) return;
  const drawn = Array.isArray(r.drawn_numbers) ? r.drawn_numbers : [];
  const finished = r.status === "FINISHED" || r.status === "ended";
  const maxWinners = r.max_winners || 2;
  const winCount = (r.winners_feed || []).length;

  els.hostLatestBall.textContent = r.last_drawn_number ?? "--";
  els.hostStatCards.textContent = `參與人數 ${r.total_cards || 0}`;
  els.hostStatLocked.textContent = `選號完成人數 ${r.locked_cards || 0}`;
  els.hostStatListen.textContent = `聽牌 ${r.listening_count || 0}`;
  els.hostStatWin.textContent = `中獎 ${winCount}/${maxWinners}`;

  els.hostFinishedBanner.classList.toggle("hidden", !finished);
  els.drawBallBtn.disabled = finished;
  els.manualBallInput.disabled = finished;
  els.manualBallSubmitBtn.disabled = finished;
  els.drawBallBtn.textContent = finished
    ? "🔒 本輪已滿額結束（抽球已鎖定）"
    : "🎱 抽出下一顆金球（1–50）";

  els.toggleQrBtn.textContent = r.show_qr
    ? "大螢幕 QR：顯示中（點擊隱藏）"
    : "大螢幕 QR：已隱藏（點擊顯示）";

  if (drawn.length === 0) {
    els.hostDrawnList.textContent = "尚無開球";
  } else {
    const frag = document.createDocumentFragment();
    drawn.forEach((n) => {
      frag.appendChild(el("span", { class: "badge", text: String(n) }));
    });
    els.hostDrawnList.replaceChildren(frag);
  }

  const tFrag = document.createDocumentFragment();
  if (state.cards.length === 0) {
    tFrag.appendChild(
      el("tr", {}, el("td", { colspan: "6", style: "color:var(--text-muted);", text: "尚無賓客報到" })),
    );
  } else {
    state.cards.forEach((c) => {
      const lockBadge = c.is_locked
        ? el("span", { class: "badge badge-success", text: "✅ 已鎖定" })
        : el("span", { class: "badge", text: "⏳ 選號中" });
      const statusBadge = c.is_winner
        ? el("span", { class: "badge badge-success", text: "🏆 已中獎" })
        : c.is_listening
        ? el("span", { class: "badge", text: "🔥 聽牌中" })
        : el("span", { style: "color:var(--text-muted);", text: c.is_locked ? "對獎中" : "未參與算獎" });
      tFrag.appendChild(
        el("tr", {}, [
          el("td", { text: c.display_name }),
          el("td", { text: c.club_name }),
          el("td", { text: c.table_no }),
          el("td", {}, lockBadge),
          el("td", { text: String(c.lines_completed || 0) }),
          el("td", {}, statusBadge),
        ]),
      );
    });
  }
  els.hostCardsTbody.replaceChildren(tFrag);
}

function renderStaffTab() {
  const frag = document.createDocumentFragment();
  if (state.winners.length === 0) {
    frag.appendChild(
      el("tr", {}, el("td", { colspan: "6", style: "color:var(--text-muted);", text: "本輪尚無中獎紀錄" })),
    );
  } else {
    state.winners.forEach((w) => {
      const isClaimed = w.claim_status === "claimed";
      const statusNode = isClaimed
        ? el("span", { class: "badge badge-success", text: `已領獎 (${w.claimed_by || ""})` })
        : el("span", { class: "badge", text: "未領獎" });
      const actionBtn = isClaimed
        ? el("span", { style: "color:var(--text-muted);", text: "已完成" })
        : el("button", {
            type: "button",
            class: "btn btn-gold btn-sm",
            text: "代入核銷",
            onClick: () => {
              els.redeemCodeInput.value = w.claim_code;
              els.redeemCodeInput.focus();
            },
          });
      frag.appendChild(
        el("tr", {}, [
          el("td", { text: w.display_name }),
          el("td", { text: `${w.club_name} / ${w.table_no}桌` }),
          el("td", { text: String(w.winning_ball) }),
          el("td", { style: "font-weight:900; letter-spacing:0.06em;", text: w.claim_code }),
          el("td", {}, statusNode),
          el("td", {}, actionBtn),
        ]),
      );
    });
  }
  els.staffWinnersTbody.replaceChildren(frag);
}

function renderSuperTab() {
  if (state.actor?.role !== "SUPER_ADMIN" || !state.round) return;
  const r = state.round;
  els.setTitle.value = r.title || cfg.EVENT_TITLE || "台北市梅花之友會";
  els.setLines.value = String(r.required_lines || 2);
  els.setMaxWinners.value = String(r.max_winners || 2);
  els.setBlockStaff.checked = Boolean(r.block_staff_cards);
  const sponsors = Array.isArray(r.sponsors) ? r.sponsors : [];
  els.sponsorInputs.forEach((inp, i) => {
    inp.value = sponsors[i] || "";
  });

  const aFrag = document.createDocumentFragment();
  if (state.admins.length === 0) {
    aFrag.appendChild(
      el("tr", {}, el("td", { colspan: "5", style: "color:var(--text-muted);", text: "尚無工作人員或申請紀錄" })),
    );
  } else {
    state.admins.forEach((adm) => {
      const actions = [];
      if (adm.status === "pending" || adm.status === "revoked") {
        actions.push(
          el("button", {
            type: "button",
            class: "btn btn-gold btn-sm",
            text: "核准 L2 控場",
            onClick: () => reviewAdmin(adm.id, "approve", "HOST"),
          }),
        );
        actions.push(
          el("button", {
            type: "button",
            class: "btn btn-navy btn-sm",
            text: "核准 L3 核銷",
            onClick: () => reviewAdmin(adm.id, "approve", "STAFF"),
          }),
        );
      } else if (adm.status === "approved") {
        actions.push(
          el("button", {
            type: "button",
            class: "btn btn-danger btn-sm",
            text: "撤銷權限",
            onClick: () => reviewAdmin(adm.id, "revoke", "PLAYER"),
          }),
        );
      }

      aFrag.appendChild(
        el("tr", {}, [
          el("td", { text: `${adm.display_name}${adm.club_name ? ` (${adm.club_name})` : ""}` }),
          el("td", { text: roleLabel(adm.role) }),
          el("td", { text: `${adm.requested_role || "-"} ${adm.note ? `/ ${adm.note}` : ""}` }),
          el("td", {
            text: adm.status === "approved" ? "✅ 已核准" : adm.status === "pending" ? "⏳ 待審核" : "🚫 已撤銷",
          }),
          el("td", { style: "display:flex; gap:6px; flex-wrap:wrap;" }, actions),
        ]),
      );
    });
  }
  els.superAdminsTbody.replaceChildren(aFrag);

  const lFrag = document.createDocumentFragment();
  if (state.logs.length === 0) {
    lFrag.appendChild(
      el("tr", {}, el("td", { colspan: "5", style: "color:var(--text-muted);", text: "尚無紀錄" })),
    );
  } else {
    state.logs.forEach((log) => {
      const timeStr = log.created_at ? new Date(log.created_at).toLocaleTimeString("zh-TW", { hour12: false }) : "";
      lFrag.appendChild(
        el("tr", {}, [
          el("td", { text: timeStr }),
          el("td", { text: log.actor_name }),
          el("td", { text: log.actor_role }),
          el("td", { text: log.action }),
          el("td", { text: log.target || "-" }),
        ]),
      );
    });
  }
  els.superLogsTbody.replaceChildren(lFrag);
}

function renderShell() {
  const brand = state.round?.title || cfg.EVENT_TITLE || "台北市梅花之友會";
  document.title = `${brand}｜四級控場管理後台`;
  els.adminBrandTitle.textContent = `${brand} 賓果控場台`;

  const actor = state.actor;
  if (!actor) {
    els.adminActorName.textContent = "未登入";
    els.adminRoleBadge.textContent = "訪客";
    els.logoutBtn.classList.add("hidden");
    els.loginSection.classList.remove("hidden");
    els.applyStaffSection.classList.add("hidden");
    els.adminWorkspace.classList.add("hidden");
    return;
  }

  els.adminActorName.textContent = actor.displayName || "使用者";
  els.adminRoleBadge.textContent = roleLabel(actor.role);
  els.logoutBtn.classList.toggle("hidden", isMockMode());
  els.loginSection.classList.add("hidden");

  if (actor.role === "PLAYER") {
    els.adminRoundInfo.textContent = "目前身分：L4 賓客（尚未開通工作人員權限）";
    els.adminWorkspace.classList.add("hidden");
    els.applyStaffSection.classList.remove("hidden");
    if (!els.applyName.value) els.applyName.value = actor.displayName || "";
    if (state.adminStatus === "pending") {
      els.applyStatusBanner.textContent = `⏳ 您的申請（${state.requestedRole}）正在等待 L1 總控審核中，可於此更新申請資料。`;
    } else if (state.adminStatus === "revoked") {
      els.applyStatusBanner.textContent = "🚫 您的權限已被撤銷，若有需要請重新送出申請。";
    } else {
      els.applyStatusBanner.textContent = "您目前為 L4 賓客身分，送出申請後將由 L1 總控一鍵審核開通權限。";
    }
    return;
  }

  if (state.round) {
    const statusText = state.round.status === "FINISHED" ? "已圓滿結束" : state.round.status === "active" ? "開獎中" : "報到選號中";
    els.adminRoundInfo.textContent =
      `第 ${state.round.round_no} 輪｜${statusText}｜目標 ${state.round.required_lines} 條線｜名額 ${state.round.max_winners || 2} 位`;
  }

  els.applyStaffSection.classList.add("hidden");
  els.adminWorkspace.classList.remove("hidden");
  switchTab(state.activeTab);
  renderHostTab();
  renderStaffTab();
  renderSuperTab();
}

async function refreshAdminState() {
  if (!state.actor || state.actor.role === "PLAYER") {
    renderShell();
    return;
  }
  const res = await callGateway("admin_state", {}, { idToken: state.idToken });
  state.actor = res.actor;
  state.round = res.round;
  state.cards = res.cards || [];
  state.winners = res.winners || [];

  if (state.actor.role === "SUPER_ADMIN") {
    const [admRes, logRes] = await Promise.all([
      callGateway("list_admins", {}, { idToken: state.idToken }),
      callGateway("get_audit_logs", {}, { idToken: state.idToken }),
    ]);
    state.admins = admRes.admins || [];
    state.logs = logRes.logs || [];
  }
  renderShell();
}

async function reviewAdmin(adminId, decision, role) {
  try {
    await callGateway("review_admin", { admin_id: adminId, decision, role }, { idToken: state.idToken });
    showToast(decision === "approve" ? "已核准權限" : "已撤銷權限", "success");
    await refreshAdminState();
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function performLineLogin() {
  if (isMockMode()) {
    const res = await callGateway("line_admin_login");
    state.actor = res.actor;
    state.adminStatus = res.adminStatus;
    state.requestedRole = res.requestedRole;
    await refreshAdminState();
    return;
  }
  if (!cfg.LIFF_ID || cfg.LIFF_ID === "YOUR_LIFF_ID") {
    showToast("尚未設定 config.js 中的 LIFF_ID，請改用 PIN 登入或 ?mock=1 測試", "error");
    return;
  }
  await window.liff.init({ liffId: cfg.LIFF_ID });
  if (!window.liff.isLoggedIn()) {
    window.liff.login({ redirectUri: window.location.href });
    return;
  }
  state.idToken = window.liff.getIDToken() || "";
  const res = await callGateway("line_admin_login", {}, { idToken: state.idToken });
  if (res.token) setStoredGatewayToken(res.token);
  state.actor = res.actor;
  state.adminStatus = res.adminStatus;
  state.requestedRole = res.requestedRole;
  await refreshAdminState();
}

els.pinLoginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const res = await callGateway("pin_login", {
      pin: els.pinInput.value.trim(),
      operator_name: els.pinOperatorName.value.trim(),
    });
    setStoredGatewayToken(res.token);
    state.actor = res.actor;
    els.pinInput.value = "";
    showToast(`登入成功：${roleLabel(res.actor.role)}`, "success");
    await refreshAdminState();
  } catch (err) {
    showToast(err.message, "error");
  }
});

els.lineAdminLoginBtn.addEventListener("click", async () => {
  try {
    await performLineLogin();
  } catch (err) {
    showToast(err.message, "error");
  }
});

els.logoutBtn.addEventListener("click", () => {
  setStoredGatewayToken("");
  state.actor = null;
  renderShell();
});

els.applyStaffForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await callGateway(
      "apply_staff",
      {
        display_name: els.applyName.value.trim(),
        club_name: els.applyClub.value.trim(),
        requested_role: els.applyRole.value,
        note: els.applyNote.value.trim(),
      },
      { idToken: state.idToken },
    );
    state.adminStatus = "pending";
    state.requestedRole = els.applyRole.value;
    showToast("已送出工作人員申請，請通知 L1 總控審核", "success");
    renderShell();
  } catch (err) {
    showToast(err.message, "error");
  }
});

[els.tabBtnHost, els.tabBtnStaff, els.tabBtnSuper].forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

els.drawBallBtn.addEventListener("click", async () => {
  els.drawBallBtn.disabled = true;
  try {
    const res = await callGateway("draw_ball", {}, { idToken: state.idToken });
    const winMsg = (res.new_winners || []).length > 0
      ? `（本球開出 ${res.new_winners.length} 位得獎者！）`
      : "";
    showToast(`開出球號：${res.ball} ${winMsg}`, "success");
    await refreshAdminState();
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    renderHostTab();
  }
});

els.manualBallForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const ball = Number(els.manualBallInput.value);
    const res = await callGateway("manual_ball", { ball }, { idToken: state.idToken });
    els.manualBallInput.value = "";
    const finishedMsg = res.round?.status === "FINISHED" ? "｜已滿額自動結束！" : "";
    showToast(`手動補號完成：${res.ball}${finishedMsg}`, "success");
    await refreshAdminState();
  } catch (err) {
    showToast(err.message, "error");
  }
});

els.toggleQrBtn.addEventListener("click", async () => {
  try {
    await callGateway("toggle_qr", { show_qr: !state.round?.show_qr }, { idToken: state.idToken });
    await refreshAdminState();
  } catch (err) {
    showToast(err.message, "error");
  }
});

els.redeemForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const res = await callGateway(
      "redeem_claim",
      { claim_code: els.redeemCodeInput.value.trim().toUpperCase() },
      { idToken: state.idToken },
    );
    els.redeemCodeInput.value = "";
    showToast(`核銷成功！${res.winner.display_name} 已標記為「已領獎」`, "success");
    await refreshAdminState();
  } catch (err) {
    showToast(err.message, "error");
  }
});

els.settingsForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    const sponsors = els.sponsorInputs.map((i) => i.value.trim());
    await callGateway(
      "update_settings",
      {
        title: els.setTitle.value.trim(),
        required_lines: Number(els.setLines.value),
        max_winners: Number(els.setMaxWinners.value),
        sponsors,
        block_staff_cards: els.setBlockStaff.checked,
      },
      { idToken: state.idToken },
    );
    showToast("局次與贊助商設定已儲存並即時同步", "success");
    await refreshAdminState();
  } catch (err) {
    showToast(err.message, "error");
  }
});

els.refreshAdminsBtn.addEventListener("click", refreshAdminState);
els.refreshLogsBtn.addEventListener("click", refreshAdminState);

els.openNewRoundDialogBtn.addEventListener("click", () => {
  state.pendingDangerAction = "start_new_round";
  els.dangerDialogTitle.textContent = "開啟新輪次（二次確認）";
  els.dangerDialogDesc.textContent = "將結束目前局次並開啟下一輪空白局次。請輸入確認碼：NEW-ROUND";
  els.dangerConfirmInput.value = "";
  els.dangerConfirmInput.placeholder = "NEW-ROUND";
  els.dangerDialog.showModal();
});

els.openResetDialogBtn.addEventListener("click", () => {
  state.pendingDangerAction = "reset_test_data";
  els.dangerDialogTitle.textContent = "清空本輪測試資料（二次確認）";
  els.dangerDialogDesc.textContent = "將清空本輪所有賓果卡、得獎名單與已開球號（稽核紀錄保留）。請輸入確認碼：RESET-TEST";
  els.dangerConfirmInput.value = "";
  els.dangerConfirmInput.placeholder = "RESET-TEST";
  els.dangerDialog.showModal();
});

els.dangerCancelBtn.addEventListener("click", () => els.dangerDialog.close());

els.dangerDialogForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const action = state.pendingDangerAction;
  if (!action) return;
  try {
    await callGateway(
      action,
      { confirm_code: els.dangerConfirmInput.value.trim() },
      { idToken: state.idToken },
    );
    els.dangerDialog.close();
    showToast(action === "start_new_round" ? "已開啟全新輪次！" : "已清空本輪測試資料！", "success");
    await refreshAdminState();
  } catch (err) {
    showToast(err.message, "error");
  }
});

async function initAdmin() {
  if (isMockMode()) {
    els.mockAdminBar.classList.remove("hidden");
    const roleBtns = [...document.querySelectorAll(".mock-role-btn")];
    const syncRoleBtns = () => {
      const cur = getMockRole();
      roleBtns.forEach((b) => {
        b.classList.toggle("btn-gold", b.dataset.role === cur);
        b.classList.toggle("btn-navy", b.dataset.role !== cur);
      });
    };
    roleBtns.forEach((b) => {
      b.addEventListener("click", async () => {
        setMockRole(b.dataset.role);
        syncRoleBtns();
        await performLineLogin();
      });
    });
    syncRoleBtns();
    await performLineLogin();
    subscribeRoundRealtime(() => {
      if (state.actor && state.actor.role !== "PLAYER") {
        refreshAdminState().catch(() => {});
      }
    });
    return;
  }

  if (getStoredGatewayToken()) {
    try {
      const res = await callGateway("admin_state");
      state.actor = res.actor;
      state.round = res.round;
      state.cards = res.cards || [];
      state.winners = res.winners || [];
      await refreshAdminState();
    } catch {
      setStoredGatewayToken("");
      renderShell();
    }
  } else if (cfg.LIFF_ID && cfg.LIFF_ID !== "YOUR_LIFF_ID" && window.liff) {
    try {
      await window.liff.init({ liffId: cfg.LIFF_ID });
      if (window.liff.isLoggedIn()) {
        await performLineLogin();
      } else {
        renderShell();
      }
    } catch {
      renderShell();
    }
  } else {
    renderShell();
  }

  subscribeRoundRealtime(() => {
    if (state.actor && state.actor.role !== "PLAYER") {
      refreshAdminState().catch(() => {});
    }
  });
}

initAdmin();

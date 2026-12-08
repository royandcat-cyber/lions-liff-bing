import { el, isMockMode, safeAvatarNode } from "./bingo-utils.js";
import {
  fetchPublicCurrentRound,
  getLiffEntryUrl,
  subscribeRoundRealtime,
} from "./api.js";
import { renderQrSvg } from "./qr.js";

const cfg = window.LIONS_BINGO_CONFIG || {};

const state = {
  round: null,
  lastBallShown: null,
  seenWinnerIds: new Set(),
  initializedWinners: false,
  wasFinished: false,
  autoCloseTimer: null,
};

const els = {
  screenTitle: document.getElementById("screen-title"),
  screenRoundBadge: document.getElementById("screen-round-badge"),
  screenMockBadge: document.getElementById("screen-mock-badge"),
  screenFinishedBanner: document.getElementById("screen-finished-banner"),
  statPlayers: document.getElementById("stat-players"),
  statLocked: document.getElementById("stat-locked"),
  statListening: document.getElementById("stat-listening"),
  statDrawn: document.getElementById("stat-drawn"),
  statWinners: document.getElementById("stat-winners"),
  openWinnersBtn: document.getElementById("open-winners-btn"),
  goldBall: document.getElementById("gold-ball"),
  ballSubStatus: document.getElementById("ball-sub-status"),
  qrContainer: document.getElementById("qr-container"),
  qrSvgSlot: document.getElementById("qr-svg-slot"),
  board50: document.getElementById("board-50"),
  marqueeTrack: document.getElementById("marquee-track"),
  winnerOverlay: document.getElementById("winner-overlay"),
  winnerOverlayTitle: document.getElementById("winner-overlay-title"),
  winnerOverlaySub: document.getElementById("winner-overlay-sub"),
  winnerCardsGrid: document.getElementById("winner-cards-grid"),
  closeWinnerOverlay: document.getElementById("close-winner-overlay"),
};

function renderQr() {
  const entryUrl = isMockMode()
    ? `${window.location.origin}/index.html?mock=1`
    : getLiffEntryUrl();
  els.qrSvgSlot.replaceChildren(renderQrSvg(entryUrl));
}

function showWinnerOverlay(winners, titleText, subtitle) {
  if (!winners || winners.length === 0) return;
  els.winnerOverlayTitle.textContent = titleText;
  els.winnerOverlaySub.textContent = subtitle;
  const frag = document.createDocumentFragment();
  winners.forEach((w) => {
    const avatar = safeAvatarNode(w.avatar_url, w.display_name, "avatar-fallback");
    const card = el("div", { class: "winner-spotlight-card" }, [
      avatar,
      el("div", { style: "font-size:1.45rem; font-weight:900;", text: w.display_name }),
      el("div", { style: "font-size:1rem; font-weight:800;", text: `${w.club_name} · ${w.table_no}桌` }),
      el("div", {
        class: "badge",
        style: "background:#0e2240; color:#ffe99e; border-color:#0e2240;",
        text: `中獎球號 ${w.winning_ball}｜${w.lines_completed} 條線`,
      }),
    ]);
    frag.appendChild(card);
  });
  els.winnerCardsGrid.replaceChildren(frag);
  els.winnerOverlay.classList.remove("hidden");

  if (state.autoCloseTimer) clearTimeout(state.autoCloseTimer);
}

function hideWinnerOverlay() {
  els.winnerOverlay.classList.add("hidden");
  if (state.autoCloseTimer) {
    clearTimeout(state.autoCloseTimer);
    state.autoCloseTimer = null;
  }
}

function renderRound(round) {
  if (!round) return;
  const prevRoundId = state.round?.id;
  state.round = round;

  if (prevRoundId && prevRoundId !== round.id) {
    state.seenWinnerIds.clear();
    state.lastBallShown = null;
    state.wasFinished = false;
    hideWinnerOverlay();
  }

  const brand = round.title || cfg.EVENT_TITLE || "台北市梅花之友會";
  const maxWinners = round.max_winners || 2;
  const finished = round.status === "FINISHED" || round.status === "ended";

  document.title = `${brand}｜16:9 投影大螢幕`;
  els.screenTitle.textContent = brand;
  els.screenRoundBadge.textContent =
    `第 ${round.round_no} 輪｜目標 ${round.required_lines} 條線｜名額 ${maxWinners} 位`;

  els.statPlayers.textContent = String(round.total_cards || 0);
  els.statLocked.textContent = String(round.locked_cards || 0);
  els.statListening.textContent = String(round.listening_count || 0);

  const drawn = Array.isArray(round.drawn_numbers) ? round.drawn_numbers : [];
  const drawnSet = new Set(drawn);
  const winnersFeed = Array.isArray(round.winners_feed) ? round.winners_feed : [];

  els.statDrawn.textContent = `${drawn.length}/50`;
  els.statWinners.textContent = `${winnersFeed.length}/${maxWinners}`;

  if (finished) {
    els.screenFinishedBanner.classList.remove("hidden");
    els.screenFinishedBanner.textContent =
      `🏆 本輪已開出 ${winnersFeed.length} 位得獎者，遊戲已圓滿結束！`;
  } else {
    els.screenFinishedBanner.classList.add("hidden");
  }

  // 金球動畫
  if (round.last_drawn_number) {
    els.goldBall.textContent = String(round.last_drawn_number);
    els.ballSubStatus.textContent = finished
      ? `第 ${drawn.length} 球開出後遊戲圓滿結束`
      : `第 ${drawn.length} 球已開出`;
    if (state.lastBallShown !== round.last_drawn_number) {
      els.goldBall.classList.remove("animate-draw");
      void els.goldBall.offsetWidth;
      els.goldBall.classList.add("animate-draw");
      state.lastBallShown = round.last_drawn_number;
    }
  } else {
    els.goldBall.textContent = "?";
    els.ballSubStatus.textContent = "等待主持人開球";
    state.lastBallShown = null;
  }

  // QR 顯示與否
  if (round.show_qr && !finished) {
    els.qrContainer.classList.remove("hidden");
  } else {
    els.qrContainer.classList.add("hidden");
  }

  // 1-50 號碼盤
  const boardFrag = document.createDocumentFragment();
  for (let n = 1; n <= 50; n++) {
    const isDrawn = drawnSet.has(n);
    const isLast = round.last_drawn_number === n;
    const cls = ["board-num"];
    if (isDrawn) cls.push("is-drawn");
    if (isLast) cls.push("is-last");
    boardFrag.appendChild(el("div", { class: cls.join(" "), text: String(n) }));
  }
  els.board50.replaceChildren(boardFrag);

  // 5 組贊助商跑馬燈
  const sponsors = Array.isArray(round.sponsors) && round.sponsors.length > 0
    ? round.sponsors
    : ["金獅榮譽贊助"];
  const mFrag = document.createDocumentFragment();
  for (let rep = 0; rep < 2; rep++) {
    sponsors.forEach((sp) => {
      mFrag.appendChild(el("span", { text: `🌸 榮耀贊助：${sp}` }));
    });
  }
  els.marqueeTrack.replaceChildren(mFrag);

  // 偵測新得獎者或滿額結束時自動彈出金色得獎榮耀榜
  if (!state.initializedWinners) {
    winnersFeed.forEach((w) => state.seenWinnerIds.add(w.id));
    state.initializedWinners = true;
    state.wasFinished = finished;
  } else {
    const newlyWon = winnersFeed.filter((w) => !state.seenWinnerIds.has(w.id));
    if (newlyWon.length > 0) {
      newlyWon.forEach((w) => state.seenWinnerIds.add(w.id));
      const ballNum = newlyWon[0].winning_ball;
      if (finished) {
        showWinnerOverlay(
          winnersFeed,
          `🏆 ${brand}｜本輪遊戲圓滿結束 🏆`,
          `已開出最終 ${winnersFeed.length} 位得獎榮耀名單！（最後開出第 ${ballNum} 球）`,
        );
      } else {
        showWinnerOverlay(
          newlyWon,
          `🎉 ${brand}｜得獎榮耀榜 🎉`,
          newlyWon.length > 1
            ? `第 ${ballNum} 球同時開出 ${newlyWon.length} 位幸運得獎貴賓！`
            : `第 ${ballNum} 球恭喜得獎！`,
        );
      }
    } else if (finished && !state.wasFinished && winnersFeed.length > 0) {
      showWinnerOverlay(
        winnersFeed,
        `🏆 ${brand}｜本輪遊戲圓滿結束 🏆`,
        `已開出最終 ${winnersFeed.length} 位得獎榮耀名單！`,
      );
    }
    state.wasFinished = finished;
  }
}

els.closeWinnerOverlay.addEventListener("click", hideWinnerOverlay);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") hideWinnerOverlay();
});

els.openWinnersBtn.addEventListener("click", () => {
  const feed = state.round?.winners_feed || [];
  if (feed.length === 0) return;
  const brand = state.round?.title || cfg.EVENT_TITLE || "台北市梅花之友會";
  const finished = state.round?.status === "FINISHED" || state.round?.status === "ended";
  showWinnerOverlay(
    feed,
    finished ? `🏆 ${brand}｜本輪最終得獎榮耀榜 🏆` : `🎉 ${brand}｜得獎榮耀榜 🎉`,
    `本輪累計共 ${feed.length} 位得獎貴賓`,
  );
});

async function initScreen() {
  if (isMockMode()) {
    els.screenMockBadge.classList.remove("hidden");
  }
  renderQr();
  try {
    const initial = await fetchPublicCurrentRound();
    renderRound(initial);
  } catch {
    // 等待 Realtime 同步
  }
  subscribeRoundRealtime((updatedRound) => {
    renderRound(updatedRound);
  });
}

initScreen();

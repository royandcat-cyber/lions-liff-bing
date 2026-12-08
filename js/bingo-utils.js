export const BINGO_LINES = [
  [0, 1, 2, 3, 4],
  [5, 6, 7, 8, 9],
  [10, 11, 12, 13, 14],
  [15, 16, 17, 18, 19],
  [20, 21, 22, 23, 24],
  [0, 5, 10, 15, 20],
  [1, 6, 11, 16, 21],
  [2, 7, 12, 17, 22],
  [3, 8, 13, 18, 23],
  [4, 9, 14, 19, 24],
  [0, 6, 12, 18, 24],
  [4, 8, 12, 16, 20],
];

export function evaluateGrid(grid, litNumbersSet, requiredLines = 2) {
  if (!Array.isArray(grid) || grid.length !== 25) {
    return {
      linesCompleted: 0,
      completedLines: [],
      isListening: false,
      isWinner: false,
      winningCells: new Set(),
    };
  }

  let linesCompleted = 0;
  const completedLines = [];
  const winningCells = new Set();
  const missingByFour = [];

  BINGO_LINES.forEach((line, lineIdx) => {
    let lit = 0;
    let missingVal = null;
    for (const idx of line) {
      const val = Number(grid[idx]);
      if (val > 0 && litNumbersSet.has(val)) {
        lit += 1;
      } else {
        missingVal = val;
      }
    }
    if (lit === 5) {
      linesCompleted += 1;
      completedLines.push(lineIdx);
      for (const idx of line) winningCells.add(idx);
    } else if (lit === 4 && missingVal > 0) {
      missingByFour.push(missingVal);
    }
  });

  let isListening = false;
  if (linesCompleted < requiredLines && missingByFour.length > 0) {
    const counts = new Map();
    for (const m of missingByFour) counts.set(m, (counts.get(m) || 0) + 1);
    for (const c of counts.values()) {
      if (linesCompleted + c >= requiredLines) {
        isListening = true;
        break;
      }
    }
  }

  return {
    linesCompleted,
    completedLines,
    isListening,
    isWinner: linesCompleted >= requiredLines,
    winningCells,
  };
}

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue;
    if (k === "class") node.className = String(v);
    else if (k === "text") node.textContent = String(v);
    else if (k.startsWith("on") && typeof v === "function") {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (k === "disabled" || k === "checked" || k === "selected") {
      node[k] = Boolean(v);
    } else {
      node.setAttribute(k, String(v));
    }
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === null || child === undefined) continue;
    if (typeof child === "string" || typeof child === "number") {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

export function safeAvatarNode(url, name, className = "avatar-circle") {
  const initial = (String(name || "梅").trim()[0] || "梅").toUpperCase();
  const isSafeUrl = typeof url === "string" &&
    (url.startsWith("https://") || url.startsWith("data:image/"));

  if (!isSafeUrl) {
    return el("div", { class: className, text: initial });
  }

  const img = el("img", { class: className, src: url, alt: `${name || "賓客"}頭像` });
  img.addEventListener("error", () => {
    const fallback = el("div", { class: className, text: initial });
    img.replaceWith(fallback);
  });
  return img;
}

export function showToast(message, type = "info") {
  let box = document.getElementById("toast-box");
  if (!box) {
    box = el("div", { id: "toast-box", class: "toast-box" });
    document.body.appendChild(box);
  }
  const t = el("div", {
    class: `toast ${type === "error" ? "toast-error" : type === "success" ? "toast-success" : ""}`,
    text: message,
  });
  box.appendChild(t);
  setTimeout(() => t.remove(), 3600);
}

export function isMockMode() {
  return new URLSearchParams(window.location.search).get("mock") === "1";
}

export function roleLabel(role) {
  switch (role) {
    case "SUPER_ADMIN":
      return "L1 總控 (SUPER_ADMIN)";
    case "HOST":
      return "L2 控場 (HOST)";
    case "STAFF":
      return "L3 核銷 (STAFF)";
    default:
      return "L4 賓客 (PLAYER)";
  }
}

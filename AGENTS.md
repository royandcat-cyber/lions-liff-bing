# AGENTS.md — 獅子會年會 LINE LIFF 數位桌次賓果系統

本專案與其他系統共用同一 Supabase Project，開發與維運必須嚴格遵守以下隔離與資安規範：

## 1. 資料庫與函式命名隔離（強制）
- 所有 PostgreSQL 資料表、索引、檢視表、Trigger 與 RPC 函式，**強制加上 `lions_bingo_` 前綴**。
- 所有 Supabase Edge Functions **強制加上 `lions-bingo-` 前綴**（主閘道器為 `lions-bingo-gateway`）。
- **嚴禁**查詢、修改、刪除或關聯任何非 `lions_bingo_` 前綴的資料表或函式（例如 `zks_*`、`hlf_*`、`stores`、`acct_*` 等）。

## 2. Row-Level Security (RLS) 與存取控制
- 全部五張資料表（`lions_bingo_rounds`、`lions_bingo_cards`、`lions_bingo_winners`、`lions_bingo_admins`、`lions_bingo_audit_logs`）**必須全面啟用 RLS**。
- 含個人資料或核銷機密之資料表（`cards`、`winners`、`admins`、`audit_logs`）不得開放 `anon` / `authenticated` 直接讀寫，僅能透過 Edge Function 驗證身份後以 `service_role` 存取。
- `lions_bingo_audit_logs` 為不可竄改（Append-only），透過 Trigger 與 RLS 禁止任何 `UPDATE` 與 `DELETE`。

## 3. 零金鑰與 CORS 安全邊界
- 前端與 GitHub 儲存庫**嚴禁存放任何秘密金鑰**（如 `SERVICE_ROLE_KEY`、`LINE_CHANNEL_ACCESS_TOKEN`、`SUPER_ADMIN_PIN`、`HOST_PIN`）。
- `.gitignore` 必須排除 `.env`、`.env.*`、金鑰檔與暫存目錄。
- 前端僅能於 `config.js` 放置公開參數：`LIFF_ID`、`SUPABASE_URL`、`SUPABASE_ANON_KEY`。
- Edge Function `lions-bingo-gateway` 的 CORS 必須鎖定 GitHub Pages 網域（`https://royandcat-cyber.github.io`，或由 Secrets `ALLOWED_ORIGIN` 指定），禁止使用 `*`。

## 4. 前後端雙重權限驗證
- 權限分四級：`L1 SUPER_ADMIN`、`L2 HOST`、`L3 STAFF`、`L4 PLAYER`。
- 前端依角色隱藏/鎖定介面分頁，後端 Edge Function 對每個 Action 皆須重新驗證 JWT / `id_token` / PIN 簽章與角色權限。
- 測試期間若 Secrets 未設定 `LINE_CHANNEL_ACCESS_TOKEN`，推播模組必須靜默略過，絕不阻斷抽球與算獎流程。

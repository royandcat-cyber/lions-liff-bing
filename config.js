/**
 * 公開前端設定檔（僅放公開參數，嚴禁放入任何 Secret 或 Service Role Key）
 */
window.LIONS_BINGO_CONFIG = {
  // 活動主辦單位主標題
  EVENT_TITLE: "台北市梅花之友會",

  // LINE Developers Console 取得的 LIFF ID
  LIFF_ID: "2013000376-307OKKxz",

  // Supabase 專案公開網址與 Anon Public Key
  SUPABASE_URL: "https://srewaplmqapyakbxqcvd.supabase.co",
  SUPABASE_ANON_KEY:
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNyZXdhcGxtcWFweWFrYnhxY3ZkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxODE3NjgsImV4cCI6MjExMTc1Nzc2OH0.R7pllf8YrDZf2nxOAuyNbf0e_E0DiqT4YiJdBKiNtd4",

  // 賓客端輪詢間隔（毫秒），預設 3000ms 支援 500 人同時在線不塞車
  POLL_INTERVAL_MS: 3000,
};

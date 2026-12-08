export interface WinnerPushTarget {
  line_user_id: string;
  display_name: string;
  club_name: string;
  table_no: string;
  winning_ball: number;
  claim_code: string;
}

/**
 * 測試期零干擾：若未設定 LINE_CHANNEL_ACCESS_TOKEN，靜默略過推播且絕不報錯
 */
export async function notifyWinnersSilently(
  winners: WinnerPushTarget[],
): Promise<{ skipped: boolean; sent: number }> {
  const token = Deno.env.get("LINE_CHANNEL_ACCESS_TOKEN")?.trim();
  if (!token || !Array.isArray(winners) || winners.length === 0) {
    return { skipped: true, sent: 0 };
  }

  let sent = 0;
  for (const w of winners) {
    if (!w.line_user_id || w.line_user_id.startsWith("pin:")) continue;
    try {
      const resp = await fetch("https://api.line.me/v2/bot/message/push", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`,
        },
        body: JSON.stringify({
          to: w.line_user_id,
          messages: [
            {
              type: "text",
              text:
                `🎉 恭喜 ${w.display_name}（${w.club_name} ${w.table_no}桌）賓果連線成功！\n` +
                `中獎球號：${w.winning_ball}\n` +
                `您的領獎核銷碼：${w.claim_code}\n` +
                `請至領獎處出示核銷碼領取獎項！`,
            },
          ],
        }),
      });
      if (resp.ok) sent += 1;
    } catch {
      // 推播失敗絕不影響主抽球流程
    }
  }
  return { skipped: false, sent };
}

-- ============================================================================
-- 獅子會年會 LINE LIFF 數位桌次賓果系統 — 初始化資料庫結構與毫秒級算獎 RPC
-- 嚴格遵守 AGENTS.md：所有物件強制加 lions_bingo_ 前綴，全表啟用 RLS
-- ============================================================================

-- 1. 局次與設定表：lions_bingo_rounds
CREATE TABLE IF NOT EXISTS public.lions_bingo_rounds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_no integer NOT NULL DEFAULT 1,
  title text NOT NULL DEFAULT '獅子會年會榮耀賓果',
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'active', 'ended')),
  required_lines integer NOT NULL DEFAULT 1 CHECK (required_lines BETWEEN 1 AND 12),
  drawn_numbers integer[] NOT NULL DEFAULT '{}',
  last_drawn_number integer,
  last_drawn_at timestamptz,
  sponsors jsonb NOT NULL DEFAULT '["金獅榮譽贊助","福爾摩沙分會","仁愛獅子會","光明企業贊助","博愛公益基金"]'::jsonb,
  show_qr boolean NOT NULL DEFAULT true,
  block_staff_cards boolean NOT NULL DEFAULT false,
  total_cards integer NOT NULL DEFAULT 0,
  listening_count integer NOT NULL DEFAULT 0,
  winners_feed jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_current boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS lions_bingo_rounds_one_current_idx
  ON public.lions_bingo_rounds (is_current)
  WHERE is_current = true;

-- 2. 賓果卡表：lions_bingo_cards (UNIQUE(round_id, line_user_id) 防重整洗牌)
CREATE TABLE IF NOT EXISTS public.lions_bingo_cards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL REFERENCES public.lions_bingo_rounds(id) ON DELETE CASCADE,
  line_user_id text NOT NULL,
  display_name text NOT NULL,
  club_name text NOT NULL,
  table_no text NOT NULL,
  avatar_url text NOT NULL DEFAULT '',
  grid integer[] NOT NULL CHECK (cardinality(grid) = 25),
  sponsor_cells jsonb NOT NULL DEFAULT '[]'::jsonb,
  lines_completed integer NOT NULL DEFAULT 0,
  is_listening boolean NOT NULL DEFAULT false,
  is_winner boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lions_bingo_cards_unique_user_round UNIQUE (round_id, line_user_id)
);

CREATE INDEX IF NOT EXISTS lions_bingo_cards_round_idx
  ON public.lions_bingo_cards (round_id, is_winner, is_listening);

-- 3. 得獎名單與核銷表：lions_bingo_winners
CREATE TABLE IF NOT EXISTS public.lions_bingo_winners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL REFERENCES public.lions_bingo_rounds(id) ON DELETE CASCADE,
  card_id uuid NOT NULL REFERENCES public.lions_bingo_cards(id) ON DELETE CASCADE,
  line_user_id text NOT NULL,
  display_name text NOT NULL,
  club_name text NOT NULL,
  table_no text NOT NULL,
  avatar_url text NOT NULL DEFAULT '',
  winning_ball integer NOT NULL,
  lines_completed integer NOT NULL,
  claim_code text NOT NULL,
  claim_status text NOT NULL DEFAULT 'unclaimed' CHECK (claim_status IN ('unclaimed', 'claimed')),
  claimed_at timestamptz,
  claimed_by text,
  won_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lions_bingo_winners_unique_card UNIQUE (round_id, card_id),
  CONSTRAINT lions_bingo_winners_unique_claim UNIQUE (round_id, claim_code)
);

CREATE INDEX IF NOT EXISTS lions_bingo_winners_round_won_idx
  ON public.lions_bingo_winners (round_id, won_at DESC);

-- 4. 四級權限名單表：lions_bingo_admins
CREATE TABLE IF NOT EXISTS public.lions_bingo_admins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_user_id text NOT NULL UNIQUE,
  display_name text NOT NULL,
  club_name text NOT NULL DEFAULT '',
  avatar_url text NOT NULL DEFAULT '',
  role text NOT NULL DEFAULT 'PLAYER' CHECK (role IN ('SUPER_ADMIN', 'HOST', 'STAFF', 'PLAYER')),
  requested_role text CHECK (requested_role IN ('HOST', 'STAFF')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'revoked')),
  note text NOT NULL DEFAULT '',
  approved_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 5. 不可竄改稽核紀錄表：lions_bingo_audit_logs (Append-only)
CREATE TABLE IF NOT EXISTS public.lions_bingo_audit_logs (
  id bigserial PRIMARY KEY,
  round_id uuid,
  actor_id text NOT NULL,
  actor_name text NOT NULL,
  actor_role text NOT NULL,
  action text NOT NULL,
  target text NOT NULL DEFAULT '',
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS lions_bingo_audit_logs_created_idx
  ON public.lions_bingo_audit_logs (created_at DESC);

-- ============================================================================
-- Triggers: updated_at 與 Audit Log 不可竄改防護
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lions_bingo_touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS lions_bingo_rounds_touch_trg ON public.lions_bingo_rounds;
CREATE TRIGGER lions_bingo_rounds_touch_trg
  BEFORE UPDATE ON public.lions_bingo_rounds
  FOR EACH ROW EXECUTE FUNCTION public.lions_bingo_touch_updated_at();

DROP TRIGGER IF EXISTS lions_bingo_admins_touch_trg ON public.lions_bingo_admins;
CREATE TRIGGER lions_bingo_admins_touch_trg
  BEFORE UPDATE ON public.lions_bingo_admins
  FOR EACH ROW EXECUTE FUNCTION public.lions_bingo_touch_updated_at();

CREATE OR REPLACE FUNCTION public.lions_bingo_prevent_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'lions_bingo_audit_logs is append-only; UPDATE and DELETE are forbidden';
END;
$$;

DROP TRIGGER IF EXISTS lions_bingo_audit_no_update_trg ON public.lions_bingo_audit_logs;
CREATE TRIGGER lions_bingo_audit_no_update_trg
  BEFORE UPDATE OR DELETE ON public.lions_bingo_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.lions_bingo_prevent_audit_mutation();

-- ============================================================================
-- RLS 全面啟用與最小權限隔離
-- ============================================================================
ALTER TABLE public.lions_bingo_rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lions_bingo_cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lions_bingo_winners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lions_bingo_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lions_bingo_audit_logs ENABLE ROW LEVEL SECURITY;

-- 僅 lions_bingo_rounds 開放公開讀取（僅含公開局次狀態與去識別化 winners_feed）
REVOKE ALL ON TABLE public.lions_bingo_rounds FROM PUBLIC;
GRANT SELECT ON TABLE public.lions_bingo_rounds TO anon, authenticated;

DROP POLICY IF EXISTS lions_bingo_rounds_public_select ON public.lions_bingo_rounds;
CREATE POLICY lions_bingo_rounds_public_select
  ON public.lions_bingo_rounds
  FOR SELECT
  TO anon, authenticated
  USING (true);

-- 敏感資料表完全不開放 anon / authenticated 直接存取（僅 Edge Function 使用 service_role 存取）
REVOKE ALL ON TABLE public.lions_bingo_cards FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.lions_bingo_winners FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.lions_bingo_admins FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.lions_bingo_audit_logs FROM PUBLIC, anon, authenticated;

-- 啟用 Realtime（僅針對公開局次表）
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'lions_bingo_rounds'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.lions_bingo_rounds;
  END IF;
END;
$$;

-- ============================================================================
-- 單卡算獎核心函式：lions_bingo_eval_card
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lions_bingo_eval_card(
  p_grid integer[],
  p_drawn integer[],
  p_required_lines integer
)
RETURNS TABLE(lines_completed integer, is_listening boolean)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lines CONSTANT integer[][] := ARRAY[
    ARRAY[1,2,3,4,5],
    ARRAY[6,7,8,9,10],
    ARRAY[11,12,13,14,15],
    ARRAY[16,17,18,19,20],
    ARRAY[21,22,23,24,25],
    ARRAY[1,6,11,16,21],
    ARRAY[2,7,12,17,22],
    ARRAY[3,8,13,18,23],
    ARRAY[4,9,14,19,24],
    ARRAY[5,10,15,20,25],
    ARRAY[1,7,13,19,25],
    ARRAY[5,9,13,17,21]
  ];
  i integer;
  j integer;
  v_idx integer;
  v_val integer;
  v_lit integer;
  v_missing integer;
  v_missing_arr integer[] := '{}';
  v_completed integer := 0;
  v_cand integer;
  v_gain integer;
  v_listen boolean := false;
BEGIN
  FOR i IN 1..12 LOOP
    v_lit := 0;
    v_missing := NULL;
    FOR j IN 1..5 LOOP
      v_idx := v_lines[i][j];
      v_val := p_grid[v_idx];
      IF v_val = 0 OR v_val = ANY(p_drawn) THEN
        v_lit := v_lit + 1;
      ELSE
        v_missing := v_val;
      END IF;
    END LOOP;

    IF v_lit = 5 THEN
      v_completed := v_completed + 1;
    ELSIF v_lit = 4 AND v_missing IS NOT NULL THEN
      v_missing_arr := array_append(v_missing_arr, v_missing);
    END IF;
  END LOOP;

  IF v_completed < p_required_lines AND cardinality(v_missing_arr) > 0 THEN
    FOREACH v_cand IN ARRAY v_missing_arr LOOP
      SELECT count(*) INTO v_gain FROM unnest(v_missing_arr) AS x WHERE x = v_cand;
      IF v_completed + v_gain >= p_required_lines THEN
        v_listen := true;
        EXIT;
      END IF;
    END LOOP;
  END IF;

  RETURN QUERY SELECT v_completed, v_listen;
END;
$$;

-- ============================================================================
-- 同步公開得獎牆 JSONB（去識別化：絕不含 claim_code 與 line_user_id）
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lions_bingo_sync_winners_feed(p_round_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', w.id,
        'display_name', w.display_name,
        'club_name', w.club_name,
        'table_no', w.table_no,
        'avatar_url', w.avatar_url,
        'winning_ball', w.winning_ball,
        'lines_completed', w.lines_completed,
        'claim_status', w.claim_status,
        'won_at', w.won_at
      )
      ORDER BY w.won_at DESC, w.display_name ASC
    ),
    '[]'::jsonb
  )
  FROM public.lions_bingo_winners w
  WHERE w.round_id = p_round_id;
$$;

-- ============================================================================
-- 抽球與全場毫秒算獎 RPC：lions_bingo_process_draw
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lions_bingo_process_draw(
  p_round_id uuid,
  p_ball integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_round public.lions_bingo_rounds%ROWTYPE;
  v_ball integer;
  v_drawn integer[];
  v_card record;
  v_eval record;
  v_claim_code text;
  v_new_winners jsonb := '[]'::jsonb;
  v_total_cards integer := 0;
  v_listening_count integer := 0;
  v_feed jsonb;
  v_inserted_id uuid;
BEGIN
  SELECT * INTO v_round
  FROM public.lions_bingo_rounds
  WHERE id = p_round_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ROUND_NOT_FOUND';
  END IF;

  IF v_round.status = 'ended' THEN
    RAISE EXCEPTION 'ROUND_ENDED';
  END IF;

  IF p_ball IS NULL THEN
    SELECT num INTO v_ball
    FROM generate_series(1, 50) AS num
    WHERE NOT (num = ANY(v_round.drawn_numbers))
    ORDER BY random()
    LIMIT 1;

    IF v_ball IS NULL THEN
      RAISE EXCEPTION 'ALL_BALLS_DRAWN';
    END IF;
  ELSE
    IF p_ball < 1 OR p_ball > 50 THEN
      RAISE EXCEPTION 'BALL_OUT_OF_RANGE';
    END IF;
    IF p_ball = ANY(v_round.drawn_numbers) THEN
      RAISE EXCEPTION 'DUPLICATE_BALL';
    END IF;
    v_ball := p_ball;
  END IF;

  v_drawn := array_append(v_round.drawn_numbers, v_ball);

  FOR v_card IN
    SELECT * FROM public.lions_bingo_cards
    WHERE round_id = p_round_id
    ORDER BY created_at ASC
  LOOP
    v_total_cards := v_total_cards + 1;

    SELECT * INTO v_eval
    FROM public.lions_bingo_eval_card(v_card.grid, v_drawn, v_round.required_lines);

    IF v_eval.is_listening AND v_eval.lines_completed < v_round.required_lines THEN
      v_listening_count := v_listening_count + 1;
    END IF;

    UPDATE public.lions_bingo_cards
    SET
      lines_completed = v_eval.lines_completed,
      is_listening = (v_eval.is_listening AND v_eval.lines_completed < v_round.required_lines),
      is_winner = (v_eval.lines_completed >= v_round.required_lines)
    WHERE id = v_card.id;

    IF v_eval.lines_completed >= v_round.required_lines AND NOT v_card.is_winner THEN
      v_claim_code := 'LION-' || UPPER(SUBSTR(REPLACE(gen_random_uuid()::text, '-', ''), 1, 5));

      INSERT INTO public.lions_bingo_winners (
        round_id, card_id, line_user_id, display_name, club_name, table_no,
        avatar_url, winning_ball, lines_completed, claim_code
      ) VALUES (
        p_round_id, v_card.id, v_card.line_user_id, v_card.display_name,
        v_card.club_name, v_card.table_no, v_card.avatar_url,
        v_ball, v_eval.lines_completed, v_claim_code
      )
      ON CONFLICT (round_id, card_id) DO NOTHING
      RETURNING id INTO v_inserted_id;

      IF v_inserted_id IS NOT NULL THEN
        v_new_winners := v_new_winners || jsonb_build_array(
          jsonb_build_object(
            'id', v_inserted_id,
            'line_user_id', v_card.line_user_id,
            'display_name', v_card.display_name,
            'club_name', v_card.club_name,
            'table_no', v_card.table_no,
            'avatar_url', v_card.avatar_url,
            'winning_ball', v_ball,
            'lines_completed', v_eval.lines_completed,
            'claim_code', v_claim_code
          )
        );
      END IF;
    END IF;
  END LOOP;

  v_feed := public.lions_bingo_sync_winners_feed(p_round_id);

  UPDATE public.lions_bingo_rounds
  SET
    status = 'active',
    drawn_numbers = v_drawn,
    last_drawn_number = v_ball,
    last_drawn_at = now(),
    total_cards = v_total_cards,
    listening_count = v_listening_count,
    winners_feed = v_feed
  WHERE id = p_round_id
  RETURNING * INTO v_round;

  RETURN jsonb_build_object(
    'ball', v_ball,
    'round', to_jsonb(v_round),
    'new_winners', v_new_winners
  );
END;
$$;

-- ============================================================================
-- 重新計算當局聽牌與連線數 RPC（供更改連線數後立即同步）
-- ============================================================================
CREATE OR REPLACE FUNCTION public.lions_bingo_reeval_round(p_round_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_round public.lions_bingo_rounds%ROWTYPE;
  v_card record;
  v_eval record;
  v_claim_code text;
  v_total_cards integer := 0;
  v_listening_count integer := 0;
  v_feed jsonb;
  v_inserted_id uuid;
  v_ball integer;
BEGIN
  SELECT * INTO v_round
  FROM public.lions_bingo_rounds
  WHERE id = p_round_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ROUND_NOT_FOUND';
  END IF;

  v_ball := COALESCE(v_round.last_drawn_number, 0);

  FOR v_card IN
    SELECT * FROM public.lions_bingo_cards WHERE round_id = p_round_id
  LOOP
    v_total_cards := v_total_cards + 1;
    SELECT * INTO v_eval
    FROM public.lions_bingo_eval_card(v_card.grid, v_round.drawn_numbers, v_round.required_lines);

    IF v_eval.is_listening AND v_eval.lines_completed < v_round.required_lines THEN
      v_listening_count := v_listening_count + 1;
    END IF;

    UPDATE public.lions_bingo_cards
    SET
      lines_completed = v_eval.lines_completed,
      is_listening = (v_eval.is_listening AND v_eval.lines_completed < v_round.required_lines),
      is_winner = (v_eval.lines_completed >= v_round.required_lines)
    WHERE id = v_card.id;

    IF v_eval.lines_completed >= v_round.required_lines AND NOT v_card.is_winner THEN
      v_claim_code := 'LION-' || UPPER(SUBSTR(REPLACE(gen_random_uuid()::text, '-', ''), 1, 5));
      INSERT INTO public.lions_bingo_winners (
        round_id, card_id, line_user_id, display_name, club_name, table_no,
        avatar_url, winning_ball, lines_completed, claim_code
      ) VALUES (
        p_round_id, v_card.id, v_card.line_user_id, v_card.display_name,
        v_card.club_name, v_card.table_no, v_card.avatar_url,
        v_ball, v_eval.lines_completed, v_claim_code
      )
      ON CONFLICT (round_id, card_id) DO NOTHING
      RETURNING id INTO v_inserted_id;
    END IF;
  END LOOP;

  v_feed := public.lions_bingo_sync_winners_feed(p_round_id);

  UPDATE public.lions_bingo_rounds
  SET
    total_cards = v_total_cards,
    listening_count = v_listening_count,
    winners_feed = v_feed
  WHERE id = p_round_id
  RETURNING * INTO v_round;

  RETURN to_jsonb(v_round);
END;
$$;

-- 嚴格限制 RPC 僅能由 Edge Function (service_role) 執行
REVOKE ALL ON FUNCTION public.lions_bingo_eval_card(integer[], integer[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lions_bingo_eval_card(integer[], integer[], integer) TO service_role;

REVOKE ALL ON FUNCTION public.lions_bingo_sync_winners_feed(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lions_bingo_sync_winners_feed(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.lions_bingo_process_draw(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lions_bingo_process_draw(uuid, integer) TO service_role;

REVOKE ALL ON FUNCTION public.lions_bingo_reeval_round(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lions_bingo_reeval_round(uuid) TO service_role;

-- 建立預設第一局（若尚無 current round）
INSERT INTO public.lions_bingo_rounds (round_no, title, status, required_lines, is_current)
SELECT 1, '獅子會年會榮耀賓果', 'waiting', 1, true
WHERE NOT EXISTS (
  SELECT 1 FROM public.lions_bingo_rounds WHERE is_current = true
);

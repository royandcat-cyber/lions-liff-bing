-- ============================================================================
-- 台北市梅花之友會 賓果系統 v2 升級：
-- 1. 品牌標題預設改為「台北市梅花之友會」
-- 2. 取消 FREE 格，改為 25 格自選＋鎖定（is_locked, locked_cards）
-- 3. 預設 2 條線、開出 max_winners（預設 2 位）自動切換狀態為 FINISHED
-- ============================================================================

-- 1. 調整 lions_bingo_rounds 欄位與狀態約束
ALTER TABLE public.lions_bingo_rounds
  ADD COLUMN IF NOT EXISTS locked_cards integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_winners integer NOT NULL DEFAULT 2;

ALTER TABLE public.lions_bingo_rounds
  DROP CONSTRAINT IF EXISTS lions_bingo_rounds_status_check;

ALTER TABLE public.lions_bingo_rounds
  ADD CONSTRAINT lions_bingo_rounds_status_check
  CHECK (status IN ('waiting', 'active', 'FINISHED', 'ended'));

ALTER TABLE public.lions_bingo_rounds
  DROP CONSTRAINT IF EXISTS lions_bingo_rounds_max_winners_check;

ALTER TABLE public.lions_bingo_rounds
  ADD CONSTRAINT lions_bingo_rounds_max_winners_check
  CHECK (max_winners BETWEEN 1 AND 50);

ALTER TABLE public.lions_bingo_rounds
  ALTER COLUMN title SET DEFAULT '台北市梅花之友會',
  ALTER COLUMN required_lines SET DEFAULT 2;

-- 將目前尚未開球的局次標題與預設規則同步升級
UPDATE public.lions_bingo_rounds
SET
  title = '台北市梅花之友會',
  required_lines = 2,
  max_winners = 2
WHERE is_current = true
  AND status = 'waiting'
  AND cardinality(drawn_numbers) = 0;

-- 若目前局次已經測試過但仍在進行，也統一更新品牌標題與 max_winners
UPDATE public.lions_bingo_rounds
SET
  title = '台北市梅花之友會',
  max_winners = COALESCE(max_winners, 2)
WHERE is_current = true;

-- 2. 調整 lions_bingo_cards：支援報到後先建未鎖定空卡，選滿 25 格勾選鎖定
ALTER TABLE public.lions_bingo_cards
  ADD COLUMN IF NOT EXISTS is_locked boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS locked_at timestamptz;

ALTER TABLE public.lions_bingo_cards
  DROP CONSTRAINT IF EXISTS lions_bingo_cards_grid_check;

ALTER TABLE public.lions_bingo_cards
  ALTER COLUMN grid SET DEFAULT '{}';

ALTER TABLE public.lions_bingo_cards
  ADD CONSTRAINT lions_bingo_cards_grid_locked_check
  CHECK (NOT is_locked OR cardinality(grid) = 25);

CREATE INDEX IF NOT EXISTS lions_bingo_cards_locked_idx
  ON public.lions_bingo_cards (round_id, is_locked);

-- 3. 更新算獎函式：取消 FREE 格（0 不再自動亮燈，僅對中實抽號碼才亮燈）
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
  IF cardinality(p_grid) <> 25 THEN
    RETURN QUERY SELECT 0, false;
    RETURN;
  END IF;

  FOR i IN 1..12 LOOP
    v_lit := 0;
    v_missing := NULL;
    FOR j IN 1..5 LOOP
      v_idx := v_lines[i][j];
      v_val := p_grid[v_idx];
      IF v_val > 0 AND v_val = ANY(p_drawn) THEN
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

-- 4. 更新抽球與全場算獎 RPC：
--    僅對 is_locked = true 的卡片算獎；累計得獎 >= max_winners 自動切為 FINISHED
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
  v_locked_cards integer := 0;
  v_listening_count integer := 0;
  v_winner_count integer := 0;
  v_next_status text;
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

  IF v_round.status IN ('FINISHED', 'ended') THEN
    RAISE EXCEPTION 'ROUND_FINISHED';
  END IF;

  SELECT count(*) INTO v_winner_count
  FROM public.lions_bingo_winners
  WHERE round_id = p_round_id;

  IF v_winner_count >= v_round.max_winners THEN
    UPDATE public.lions_bingo_rounds SET status = 'FINISHED' WHERE id = p_round_id;
    RAISE EXCEPTION 'ROUND_FINISHED';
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

  SELECT count(*), count(*) FILTER (WHERE is_locked = true)
  INTO v_total_cards, v_locked_cards
  FROM public.lions_bingo_cards
  WHERE round_id = p_round_id;

  FOR v_card IN
    SELECT * FROM public.lions_bingo_cards
    WHERE round_id = p_round_id
      AND is_locked = true
      AND cardinality(grid) = 25
    ORDER BY created_at ASC
  LOOP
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
      v_claim_code := 'LION-' || UPPER(SUBSTR(REPLACE(gen_random_uuid()::text, '-', ''), 1, 6));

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

  SELECT count(*) INTO v_winner_count
  FROM public.lions_bingo_winners
  WHERE round_id = p_round_id;

  v_next_status := CASE
    WHEN v_winner_count >= v_round.max_winners THEN 'FINISHED'
    ELSE 'active'
  END;

  v_feed := public.lions_bingo_sync_winners_feed(p_round_id);

  UPDATE public.lions_bingo_rounds
  SET
    status = v_next_status,
    drawn_numbers = v_drawn,
    last_drawn_number = v_ball,
    last_drawn_at = now(),
    total_cards = v_total_cards,
    locked_cards = v_locked_cards,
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

-- 5. 更新重新算獎 RPC（同步統計 total_cards, locked_cards, max_winners）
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
  v_locked_cards integer := 0;
  v_listening_count integer := 0;
  v_winner_count integer := 0;
  v_next_status text;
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

  SELECT count(*), count(*) FILTER (WHERE is_locked = true)
  INTO v_total_cards, v_locked_cards
  FROM public.lions_bingo_cards
  WHERE round_id = p_round_id;

  FOR v_card IN
    SELECT * FROM public.lions_bingo_cards
    WHERE round_id = p_round_id
      AND is_locked = true
      AND cardinality(grid) = 25
  LOOP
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
      v_claim_code := 'LION-' || UPPER(SUBSTR(REPLACE(gen_random_uuid()::text, '-', ''), 1, 6));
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

  SELECT count(*) INTO v_winner_count
  FROM public.lions_bingo_winners
  WHERE round_id = p_round_id;

  v_next_status := CASE
    WHEN v_winner_count >= v_round.max_winners THEN 'FINISHED'
    WHEN cardinality(v_round.drawn_numbers) > 0 THEN 'active'
    ELSE 'waiting'
  END;

  v_feed := public.lions_bingo_sync_winners_feed(p_round_id);

  UPDATE public.lions_bingo_rounds
  SET
    status = v_next_status,
    total_cards = v_total_cards,
    locked_cards = v_locked_cards,
    listening_count = v_listening_count,
    winners_feed = v_feed
  WHERE id = p_round_id
  RETURNING * INTO v_round;

  RETURN to_jsonb(v_round);
END;
$$;

REVOKE ALL ON FUNCTION public.lions_bingo_eval_card(integer[], integer[], integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lions_bingo_eval_card(integer[], integer[], integer) TO service_role;

REVOKE ALL ON FUNCTION public.lions_bingo_process_draw(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lions_bingo_process_draw(uuid, integer) TO service_role;

REVOKE ALL ON FUNCTION public.lions_bingo_reeval_round(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lions_bingo_reeval_round(uuid) TO service_role;

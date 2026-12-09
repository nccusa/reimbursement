-- 2026-12-10 加開報帳日：管理員在後台「設定」自己加報帳的日子（時段、登記截止日、誰可以登記）
create table if not exists public.rb_extra_dates (
  day date primary key,
  start_time time not null,
  end_time time not null,
  cutoff_date date not null,
  open_to text not null default 'all' check (open_to in ('all', 'special')),
  reason text not null default '' check (char_length(reason) <= 40 and reason !~ '[<>]'),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (start_time < end_time),
  check (cutoff_date <= day)
);
alter table public.rb_extra_dates enable row level security;
drop policy if exists rb_extra_read on public.rb_extra_dates;
drop policy if exists rb_extra_admin_insert on public.rb_extra_dates;
drop policy if exists rb_extra_admin_delete on public.rb_extra_dates;
create policy rb_extra_read on public.rb_extra_dates for select using (true);
create policy rb_extra_admin_insert on public.rb_extra_dates for insert to authenticated with check ((select public.rb_is_admin()));
create policy rb_extra_admin_delete on public.rb_extra_dates for delete to authenticated using ((select public.rb_is_admin()));
revoke all on public.rb_extra_dates from anon, authenticated;
grant select on public.rb_extra_dates to anon, authenticated;
grant insert, delete on public.rb_extra_dates to authenticated;

-- 新增、刪除都記在操作紀錄
create or replace function public.rb_tg_extra_dates_audit()
 returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'INSERT' then
    perform public.rb_log_action('extra_date_add', 'rb_extra_dates', new.day::text, to_jsonb(new));
    return new;
  end if;
  perform public.rb_log_action('extra_date_remove', 'rb_extra_dates', old.day::text, to_jsonb(old));
  return old;
end
$$;
drop trigger if exists rb_extra_dates_audit on public.rb_extra_dates;
create trigger rb_extra_dates_audit after insert or delete on public.rb_extra_dates
  for each row execute function public.rb_tg_extra_dates_audit();

-- 某個報帳日的登記截止日：加開的日子用自己設定的，其他照「報帳日前一個週日」
create or replace function public.rb_day_cutoff(p_date date)
 returns date language sql stable security definer set search_path to '' as $$
  select coalesce((select e.cutoff_date from public.rb_extra_dates e where e.day = p_date), public.rb_cutoff_date(p_date))
$$;

-- 檢查報帳日和到達時間：加開的日子優先（暫停日還是不能選）
create or replace function public.rb_check_slot(p_prof public.rb_profiles, p_date date, p_time time without time zone, p_staff boolean)
 returns void language plpgsql stable security definer set search_path to '' as $function$
declare
  s public.rb_settings;
  v_now timestamp := now() at time zone 'Asia/Taipei';
  v_dow int := extract(dow from p_date)::int;
  v_start time;
  v_end time;
  v_cutoff date;
  v_paused text;
  e public.rb_extra_dates;
begin
  select * into s from public.rb_settings where id = 1;
  if p_date is null or p_date < s.start_date or p_date > s.end_date then
    raise exception '報帳日期不在本學期（%～%）範圍內', s.start_date, s.end_date;
  end if;
  if p_time is null then raise exception '請選擇到達時間'; end if;
  if p_staff then return; end if;
  select reason into v_paused from public.rb_paused_dates where day = p_date;
  if v_paused is not null then
    raise exception '% 暫停報帳（%），請選擇其他日期', p_date, v_paused;
  end if;
  select * into e from public.rb_extra_dates where day = p_date;
  if e.day is not null and (e.open_to = 'all' or p_prof.can_special) then
    v_start := e.start_time; v_end := e.end_time; v_cutoff := e.cutoff_date;
  elsif v_dow = s.regular_day then
    v_start := s.regular_start; v_end := s.regular_end; v_cutoff := public.rb_day_cutoff(p_date);
  elsif p_prof.can_special and v_dow = s.special_day then
    v_start := s.special_start; v_end := s.special_end; v_cutoff := public.rb_day_cutoff(p_date);
  else
    raise exception '這一天不是你可以登記的報帳日，請重新整理頁面後再選';
  end if;
  if v_now::date > v_cutoff then
    raise exception '這個報帳日已超過登記截止時間（% 23:59），請選擇更後面的報帳日', v_cutoff;
  end if;
  if p_time < v_start or p_time > v_end then
    raise exception '到達時間必須介於 % 至 % 之間', to_char(v_start, 'HH24:MI'), to_char(v_end, 'HH24:MI');
  end if;
end
$function$;

-- 成員自己登記：確認信的截止日改用 rb_day_cutoff（加開的日子用自己的截止日）
create or replace function public.rb_submit_records(p_date date, p_time time without time zone, p_payee text, p_department text, p_items jsonb, p_note text default null::text)
 returns setof public.rb_records language plpgsql security definer set search_path to '' as $function$
declare
  v_prof public.rb_profiles := public.rb_require_active();
  v_payee text := public.rb_clean_text(p_payee);
  v_note text := nullif(left(public.rb_clean_text(p_note), 200), '');
  v_batch uuid := gen_random_uuid();
  v_item jsonb;
  v_clean jsonb := '[]'::jsonb;
  c jsonb;
  v_ids text[] := array[]::text[];
  v_id text;
  v_total int := 0;
  v_first public.rb_records;
begin
  perform public.rb_check_slot(v_prof, p_date, p_time, false);
  if char_length(v_payee) not between 1 and 30 or v_payee ~ '[<>[:cntrl:]]' then
    raise exception '實際領錢人姓名格式不正確（1～30 字，不能包含 < 或 >）';
  end if;
  if p_department is null or not (p_department = any (array['會長', '副會長', '研學會', '秘書部', '財務部', '公關部', '權益部', '活動部', '學術部', '社團部', '國際事務部', '會計單位', '選委會', '學生議會', '評委會'])) then
    raise exception '部門別不正確';
  end if;
  if v_note ~ '[<>[:cntrl:]]' then raise exception '備註不能包含 < 或 >'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 10 then
    raise exception '一次可以登記 1～10 筆';
  end if;
  if (select count(*) from public.rb_records where submitter_id = v_prof.id and reimbursement_date = p_date
        and status not in ('cancelled', 'void')) + jsonb_array_length(p_items) > 20 then
    raise exception '同一個報帳日最多登記 20 筆，如有需要請聯繫財務部';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_clean := v_clean || jsonb_build_array(public.rb_clean_item(v_item, p_department));
  end loop;
  perform public.rb_admin_fee_check(v_prof, v_clean, null);

  for c in select * from jsonb_array_elements(v_clean) loop
    v_id := public.rb_new_record_id();
    insert into public.rb_records (
      id, batch_id, submitter_id, submitter_name, submitter_position, submitter_email, submitter_department,
      reimbursement_date, arrival_time, payee, department, kind, income_channel, budget_item_id,
      category_code, account_name, amount, note
    ) values (
      v_id, v_batch, v_prof.id, v_prof.full_name, v_prof.position, v_prof.email, v_prof.department,
      p_date, p_time, v_payee, p_department, c->>'kind', c->>'income_channel', (c->>'budget_item_id')::bigint,
      c->>'category_code', c->>'account_name', (c->>'amount')::int, v_note
    );
    v_ids := v_ids || v_id;
    v_total := v_total + (c->>'amount')::int;
  end loop;

  select * into v_first from public.rb_records where id = v_ids[1];
  perform public.rb_enqueue_email('batch_submitted', v_prof.email,
    public.rb_record_vars(v_first) || jsonb_build_object(
      '筆數', array_length(v_ids, 1)::text,
      '明細', public.rb_items_text(v_ids),
      '合計', to_char(v_total, 'FM999,999,999,990'),
      '攜帶清單', public.rb_carry_text(v_ids),
      '截止日', to_char(public.rb_day_cutoff(p_date), 'YYYY-MM-DD')),
    v_ids[1], 3);
  perform public.rb_log_action('record_submit', 'rb_records', v_batch::text,
    jsonb_build_object('ids', to_jsonb(v_ids), 'date', p_date, 'total', v_total));
  return query select * from public.rb_records where batch_id = v_batch order by id;
end
$function$;

-- 成員自己修改：截止時間改用 rb_day_cutoff
create or replace function public.rb_update_record(p_id text, p_date date, p_time time without time zone, p_payee text, p_department text, p_item jsonb)
 returns public.rb_records language plpgsql security definer set search_path to '' as $function$
declare
  v_prof public.rb_profiles := public.rb_require_active();
  r public.rb_records;
  c jsonb;
  v_payee text := public.rb_clean_text(p_payee);
  v_row public.rb_records;
  v_now timestamp := now() at time zone 'Asia/Taipei';
begin
  select * into r from public.rb_records where id = p_id and submitter_id = v_prof.id for update;
  if r.id is null then raise exception '找不到這筆報帳單'; end if;
  if r.status = 'submitted' then
    if v_now::date > public.rb_day_cutoff(r.reimbursement_date) then
      raise exception '已超過登記截止時間，不能再修改；如需更正請聯繫財務部';
    end if;
  elsif r.status <> 'returned' then
    raise exception '這筆報帳單目前不能修改（已審核、已完成或已取消）';
  end if;
  perform public.rb_check_slot(v_prof, p_date, p_time, false);
  if char_length(v_payee) not between 1 and 30 or v_payee ~ '[<>[:cntrl:]]' then
    raise exception '實際領錢人姓名格式不正確（1～30 字，不能包含 < 或 >）';
  end if;
  if p_department is null or not (p_department = any (array['會長', '副會長', '研學會', '秘書部', '財務部', '公關部', '權益部', '活動部', '學術部', '社團部', '國際事務部', '會計單位', '選委會', '學生議會', '評委會'])) then
    raise exception '部門別不正確';
  end if;
  c := public.rb_clean_item(p_item, p_department);
  perform public.rb_admin_fee_check(v_prof, jsonb_build_array(c), p_id);
  update public.rb_records set
    reimbursement_date = p_date, arrival_time = p_time, payee = v_payee, department = p_department,
    kind = c->>'kind', income_channel = c->>'income_channel', budget_item_id = (c->>'budget_item_id')::bigint,
    category_code = c->>'category_code', account_name = c->>'account_name', amount = (c->>'amount')::int,
    status = 'submitted', reviewed_by = null, reviewed_at = null
  where id = p_id returning * into v_row;
  perform public.rb_log_action('record_edit', 'rb_records', p_id, jsonb_build_object('before', to_jsonb(r), 'after', to_jsonb(v_row)));
  return v_row;
end
$function$;

-- 內部用的函式不開放給前端直接呼叫（另外以 rb_extra_dates_revoke 套用）
revoke execute on function public.rb_day_cutoff(date) from public, anon, authenticated;
revoke execute on function public.rb_tg_extra_dates_audit() from public, anon, authenticated;

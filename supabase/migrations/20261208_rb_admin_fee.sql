-- 2026-12-08 行政費個人額度、學生議會加秘書長、評委會改主委／副主委
-- 行政費（預算書類 5）每個部門都可以報，錢記到各自的行政費科目；額度依登記人的職位：
--   幹事會（會長、副會長、各部）→ 5-1-1-1 幹事會行政費：會長、副會長、部長 1,000，次長 500
--   學生議會 → 5-1-2-1：議長、副議長、秘書長 1,000
--   評委會   → 5-1-3-1：主委、副主委 1,000
-- 研學會、會計單位、選委會沒有行政費。一學期＝目前的預算期別。

-- 1. 職位
create or replace function public.rb_valid_positions(p_department text)
 returns text[] language sql immutable set search_path to '' as $$
  select case
    when p_department = '會長' then array['會長']
    when p_department = '副會長' then array['副會長']
    when p_department = '學生議會' then array['議長', '副議長', '秘書長', '議員', '秘書處']
    when p_department = '評委會' then array['主委', '副主委', '委員']
    when p_department = '選委會' then array['主委', '副主委', '委員']
    when p_department in ('研學會', '秘書部', '財務部', '公關部', '權益部', '活動部', '學術部', '社團部', '國際事務部', '會計單位') then array['部長', '次長', '部員']
    else array[]::text[]
  end
$$;

create or replace function public.rb_position_limit(p_department text, p_position text)
 returns integer language sql immutable set search_path to '' as $$
  select case
    when p_department = '副會長' and p_position = '副會長' then 2
    when p_position = '次長' then 4
    when p_position in ('會長', '部長', '主委', '副主委', '議長', '副議長', '秘書長', '主席', '副主席') then 1
    else null
  end
$$;

-- 2. 行政費規則（之後要調整額度或職位，改這張表就好）
create table if not exists public.rb_admin_fee_rules (
  department text not null,
  position text not null,
  category_code text not null,
  quota integer not null check (quota between 0 and 1000000),
  primary key (department, position)
);
alter table public.rb_admin_fee_rules enable row level security;
drop policy if exists rb_admin_fee_rules_read on public.rb_admin_fee_rules;
create policy rb_admin_fee_rules_read on public.rb_admin_fee_rules for select to authenticated using (public.rb_is_active());
revoke all on public.rb_admin_fee_rules from anon;
grant select on public.rb_admin_fee_rules to authenticated;

insert into public.rb_admin_fee_rules (department, position, category_code, quota)
select d, p, '5-1-1-1', case when p = '次長' then 500 else 1000 end
from unnest(array['秘書部', '財務部', '公關部', '權益部', '活動部', '學術部', '社團部', '國際事務部']) d,
     unnest(array['部長', '次長']) p
union all values
  ('會長', '會長', '5-1-1-1', 1000),
  ('副會長', '副會長', '5-1-1-1', 1000),
  ('學生議會', '議長', '5-1-2-1', 1000),
  ('學生議會', '副議長', '5-1-2-1', 1000),
  ('學生議會', '秘書長', '5-1-2-1', 1000),
  ('評委會', '主委', '5-1-3-1', 1000),
  ('評委會', '副主委', '5-1-3-1', 1000)
on conflict (department, position) do update set category_code = excluded.category_code, quota = excluded.quota;

-- 3. 某人這學期已用掉的行政費（待審核、待撥款照申請金額，已完成照實際撥出金額；取消、作廢、退件不算）
create or replace function public.rb_admin_fee_used(p_user uuid, p_code text, p_exclude text default null)
 returns numeric language sql stable security definer set search_path to '' as $$
  select coalesce(sum(case when r.status = 'done' then coalesce(r.actual_amount, r.amount) else r.amount end), 0)
  from public.rb_records r
  cross join (select budget_period, start_date from public.rb_settings where id = 1) s
  left join public.rb_budget_items b on b.id = r.budget_item_id
  where r.submitter_id = p_user
    and r.category_code = p_code
    and r.status in ('submitted', 'approved', 'done')
    and (p_exclude is null or r.id <> p_exclude)
    and (b.period = s.budget_period or (r.budget_item_id is null and r.reimbursement_date >= s.start_date))
$$;
revoke all on function public.rb_admin_fee_used(uuid, text, text) from public, anon, authenticated;

-- 4. 給網頁看的額度（自己；有後台權限的人可以查別人，代為登記用）
create or replace function public.rb_admin_fee_status(p_user uuid default null)
 returns table(category_code text, budget_item_id bigint, item_name text, quota integer, used numeric, remaining numeric)
 language plpgsql stable security definer set search_path to '' as $$
declare
  v_me public.rb_profiles := public.rb_require_active();
  v_uid uuid := coalesce(p_user, v_me.id);
  v_who public.rb_profiles;
  v_rule public.rb_admin_fee_rules;
  v_period text;
  v_used numeric;
begin
  if v_uid <> v_me.id and not public.rb_has_perm('onsite') then
    raise exception '沒有權限查看其他人的行政費額度';
  end if;
  select * into v_who from public.rb_profiles x where x.id = v_uid;
  if v_who.id is null then return; end if;
  select * into v_rule from public.rb_admin_fee_rules x where x.department = v_who.department and x.position = v_who.position;
  if v_rule.department is null then return; end if;
  select x.budget_period into v_period from public.rb_settings x where x.id = 1;
  v_used := public.rb_admin_fee_used(v_uid, v_rule.category_code, null);
  return query
    select v_rule.category_code, b.id, b.name, v_rule.quota, v_used, v_rule.quota - v_used
    from (select 1) one
    left join public.rb_budget_items b on b.category_code = v_rule.category_code and b.period = v_period and b.active;
end
$$;
revoke all on function public.rb_admin_fee_status(uuid) from public, anon;
grant execute on function public.rb_admin_fee_status(uuid) to authenticated;

-- 5. 成員自己登記、修改時檢查（代為登記、後台更正不擋，由會計單位和財務部決定）
create or replace function public.rb_admin_fee_check(p_prof public.rb_profiles, p_items jsonb, p_exclude text default null)
 returns void language plpgsql stable security definer set search_path to '' as $$
declare
  v_rule public.rb_admin_fee_rules;
  v_bad text;
  v_add integer;
  v_used numeric;
  v_name text;
begin
  if not exists (select 1 from jsonb_array_elements(p_items) c
                 where c->>'category_code' in (select x.category_code from public.rb_admin_fee_rules x)) then
    return;
  end if;
  select * into v_rule from public.rb_admin_fee_rules x where x.department = p_prof.department and x.position = p_prof.position;
  if v_rule.department is null or v_rule.quota <= 0 then
    raise exception '你的職位（%｜%）沒有行政費額度：行政費只有一級幹部和次長可以報，如有需要請聯繫財務部', p_prof.department, p_prof.position;
  end if;
  select c->>'category_code' into v_bad from jsonb_array_elements(p_items) c
  where c->>'category_code' in (select x.category_code from public.rb_admin_fee_rules x) and c->>'category_code' <> v_rule.category_code
  limit 1;
  if v_bad is not null then
    select split_part(b.name, '｜', 1) into v_name from public.rb_budget_items b
    join public.rb_settings s on s.id = 1 and b.period = s.budget_period
    where b.category_code = v_rule.category_code limit 1;
    raise exception '你的行政費要報在 %（%），不能報到 %', coalesce(v_name, '行政費'), v_rule.category_code, v_bad;
  end if;
  select coalesce(sum((c->>'amount')::int), 0) into v_add from jsonb_array_elements(p_items) c where c->>'category_code' = v_rule.category_code;
  v_used := public.rb_admin_fee_used(p_prof.id, v_rule.category_code, p_exclude);
  if v_used + v_add > v_rule.quota then
    raise exception '超過行政費額度：你這學期最多可以報 NT$%，已經登記 NT$%，還可以報 NT$%',
      to_char(v_rule.quota, 'FM999,999,990'), to_char(v_used, 'FM999,999,990'), to_char(greatest(v_rule.quota - v_used, 0), 'FM999,999,990');
  end if;
end
$$;
revoke all on function public.rb_admin_fee_check(public.rb_profiles, jsonb, text) from public, anon, authenticated;

-- 6. 成員自己登記：先整理全部明細、檢查行政費，再寫入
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
      '截止日', to_char(public.rb_cutoff_date(p_date), 'YYYY-MM-DD')),
    v_ids[1], 3);
  perform public.rb_log_action('record_submit', 'rb_records', v_batch::text,
    jsonb_build_object('ids', to_jsonb(v_ids), 'date', p_date, 'total', v_total));
  return query select * from public.rb_records where batch_id = v_batch order by id;
end
$function$;

-- 7. 成員自己修改：同樣檢查行政費（扣掉這筆原本的金額）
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
    if v_now::date > public.rb_cutoff_date(r.reimbursement_date) then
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

-- 2026-12-24 預算變動明細：部門的期初預算、每一筆入帳（系統報帳、對帳 Excel、手動補登）和餘額
-- 1. 手動補登支出或收入（rb_budget_ledger source = 'manual'），有 budget 權限的人才能新增、刪除
-- 2. rb_dept_activity：一個部門這個預算期的科目、報帳和入帳紀錄；後台的人和那個部門的部長可以看
-- 3. 對帳 Excel 和系統報帳同一天、同科目、同金額時不重複算，只套用在對帳 Excel，手動補登一律算
-- 4. rb_budget_ledger 改成只有後台的人能直接讀（部長透過 rb_dept_activity 看自己部門）

-- 部門的主管：部長、會長、副會長、議長、主委，只能看自己部門
create or replace function public.rb_is_dept_head(p_department text)
 returns boolean language sql stable security definer set search_path to '' as $$
  select exists (
    select 1 from public.rb_profiles p
    where p.id = auth.uid() and p.status = 'active' and p.department = p_department
      and p.position in ('部長', '會長', '副會長', '議長', '主委'))
$$;

create or replace function public.rb_budget_overview()
 returns table(id bigint, department text, category_code text, name text, budget_amount numeric, used numeric, pending numeric, remaining numeric, is_income boolean, used_before numeric)
 language sql stable security definer set search_path to '' as $function$
  with p as (select budget_period as period from public.rb_settings where id = 1),
  rec as (
    select r.budget_item_id,
      sum(case when r.status = 'done' then coalesce(r.actual_amount, r.amount) else 0 end) as done_amt,
      sum(case when r.status in ('submitted', 'approved') then r.amount else 0 end) as pend_amt
    from public.rb_records r
    where r.budget_item_id is not null
    group by r.budget_item_id
  ),
  led as (
    select l.category_code, sum(l.amount) as amt
    from public.rb_budget_ledger l, p
    where l.period = p.period and l.source = 'xlsx'
      and not exists (
        select 1 from public.rb_records r
        where r.status = 'done' and r.category_code = l.category_code
          and r.reimbursement_date = l.entry_date and coalesce(r.actual_amount, r.amount) = l.amount)
    group by l.category_code
  ),
  man as (
    select l.category_code, sum(l.amount) as amt
    from public.rb_budget_ledger l, p
    where l.period = p.period and l.source = 'manual'
    group by l.category_code
  )
  select b.id, b.department, b.category_code, b.name, b.budget_amount,
    coalesce(rec.done_amt, 0) + coalesce(led.amt, 0) + coalesce(man.amt, 0) as used,
    coalesce(rec.pend_amt, 0) as pending,
    b.budget_amount - coalesce(rec.done_amt, 0) - coalesce(led.amt, 0) - coalesce(man.amt, 0) - coalesce(rec.pend_amt, 0) as remaining,
    b.is_income,
    coalesce(led.amt, 0) as used_before
  from public.rb_budget_items b
  cross join p
  left join rec on rec.budget_item_id = b.id
  left join led on led.category_code = b.category_code
  left join man on man.category_code = b.category_code
  where public.rb_is_active() and b.active and b.period = p.period
  order by b.sort, b.category_code
$function$;

-- 一個部門的變動明細（科目的數字用 rb_budget_overview，這裡給每一筆紀錄）
create or replace function public.rb_dept_activity(p_department text)
 returns json language plpgsql stable security definer set search_path to '' as $function$
declare
  v_period text;
  v_staff boolean := public.rb_has_perm('view');
  v_out json;
begin
  perform public.rb_require_active();
  if p_department is null or length(p_department) > 40 then raise exception '部門不正確'; end if;
  if not (v_staff or public.rb_is_dept_head(p_department)) then
    raise exception '只能看自己部門的預算' using errcode = '42501';
  end if;
  select budget_period into v_period from public.rb_settings where id = 1;
  select json_build_object(
    'department', p_department,
    'period', v_period,
    'records', coalesce((select json_agg(json_build_object(
        'id', r.id, 'date', r.reimbursement_date, 'code', b.category_code, 'name', b.name, 'item_id', b.id, 'is_income', b.is_income,
        'kind', r.kind, 'status', r.status, 'amount', r.amount, 'actual', r.actual_amount,
        'submitter', r.submitter_name, 'payee', r.payee, 'paid_at', r.paid_at)
        order by r.reimbursement_date, r.arrival_time, r.id)
      from public.rb_records r join public.rb_budget_items b on b.id = r.budget_item_id
      where b.department = p_department and b.period = v_period and r.status in ('submitted', 'approved', 'done')), '[]'::json),
    'ledger', coalesce((select json_agg(json_build_object(
        'id', l.id, 'date', l.entry_date, 'code', b.category_code, 'name', b.name, 'item_id', b.id, 'is_income', b.is_income,
        'amount', l.amount, 'note', l.note, 'source', l.source,
        'by', case when l.source = 'manual' then (select p.full_name from public.rb_profiles p where p.id = l.created_by) end,
        'at', l.created_at,
        -- 對帳 Excel 和系統裡已核銷的報帳是同一筆時，不重複算
        'dup', l.source = 'xlsx' and exists (
          select 1 from public.rb_records r where r.status = 'done' and r.category_code = l.category_code
            and r.reimbursement_date = l.entry_date and coalesce(r.actual_amount, r.amount) = l.amount))
        order by l.entry_date, l.id)
      from public.rb_budget_ledger l join public.rb_budget_items b on b.category_code = l.category_code and b.period = l.period and b.active
      where b.department = p_department and l.period = v_period), '[]'::json)
  ) into v_out;
  return v_out;
end
$function$;

-- 手動補登一筆支出或收入（沒走報帳系統的入帳）；退回的錢填負數
create or replace function public.rb_ledger_add(p_code text, p_date date, p_amount integer, p_note text)
 returns bigint language plpgsql security definer set search_path to '' as $function$
declare
  v_period text;
  v_item public.rb_budget_items;
  v_note text := left(public.rb_clean_text(p_note), 100);
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_id bigint;
begin
  perform public.rb_require_active();
  if not public.rb_has_perm('budget') then raise exception '沒有權限補登' using errcode = '42501'; end if;
  select budget_period into v_period from public.rb_settings where id = 1;
  select * into v_item from public.rb_budget_items where period = v_period and category_code = p_code and active limit 1;
  if v_item.id is null then raise exception '找不到這個科目（預算期 %）', v_period; end if;
  if p_date is null then raise exception '請填入帳日期'; end if;
  if p_date > v_today then raise exception '入帳日期不能是未來的日子'; end if;
  if p_date < v_today - 400 then raise exception '入帳日期太早了，請確認年份'; end if;
  if p_amount is null or p_amount = 0 or abs(p_amount) > 10000000 then raise exception '金額要是 1～10,000,000 的整數（退回的錢填負數）'; end if;
  if v_note is null or char_length(v_note) < 1 then raise exception '請寫說明，例如：匯款付場地費'; end if;
  if v_note ~ '[<>]' then raise exception '說明不能包含 < 或 >'; end if;
  insert into public.rb_budget_ledger (period, category_code, entry_date, amount, note, source, created_by)
  values (v_period, p_code, p_date, p_amount, v_note, 'manual', auth.uid())
  returning id into v_id;
  perform public.rb_log_action('ledger_add', 'rb_budget_ledger', v_id::text,
    jsonb_build_object('period', v_period, 'code', p_code, 'name', v_item.name, 'department', v_item.department, 'date', p_date, 'amount', p_amount, 'note', v_note));
  return v_id;
end
$function$;

-- 刪掉一筆手動補登（對帳 Excel 的紀錄要用「更新對帳金額」整批換掉）
create or replace function public.rb_ledger_delete(p_id bigint)
 returns void language plpgsql security definer set search_path to '' as $function$
declare
  v public.rb_budget_ledger;
begin
  perform public.rb_require_active();
  if not public.rb_has_perm('budget') then raise exception '沒有權限刪除' using errcode = '42501'; end if;
  select * into v from public.rb_budget_ledger where id = p_id for update;
  if v.id is null then raise exception '找不到這筆紀錄'; end if;
  if v.source <> 'manual' then raise exception '只能刪除手動補登的紀錄；對帳 Excel 的紀錄請用「更新對帳金額」'; end if;
  delete from public.rb_budget_ledger where id = p_id;
  perform public.rb_log_action('ledger_remove', 'rb_budget_ledger', p_id::text, to_jsonb(v));
end
$function$;

-- 權限
revoke execute on function public.rb_is_dept_head(text) from public, anon, authenticated;
revoke execute on function public.rb_dept_activity(text) from public, anon;
revoke execute on function public.rb_ledger_add(text, date, integer, text) from public, anon;
revoke execute on function public.rb_ledger_delete(bigint) from public, anon;
grant execute on function public.rb_dept_activity(text) to authenticated;
grant execute on function public.rb_ledger_add(text, date, integer, text) to authenticated;
grant execute on function public.rb_ledger_delete(bigint) to authenticated;

-- 對帳和補登紀錄只給後台的人直接讀
drop policy if exists rb_ledger_read on public.rb_budget_ledger;
create policy rb_ledger_read on public.rb_budget_ledger for select to authenticated using ((select public.rb_has_perm('view')));

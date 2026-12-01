# 2026-12-02 對帳紀錄（rb_budget_ledger）

已套用到 Supabase（migration 名稱 rb_budget_ledger）：

- 新表 `rb_budget_ledger`：期別、類款代碼、報帳日、金額、備註、來源（xlsx／manual）。登入且啟用的人可以讀，寫入只能透過 RPC。
- RPC `rb_replace_ledger(p_period, p_rows)`：有「預算」權限的人才能用，整批取代該期別 source='xlsx' 的紀錄，並寫入操作紀錄。
- `rb_budget_overview()`：已核銷 = 系統核銷 + 對帳紀錄；多一欄 `used_before`（對帳紀錄金額）。系統裡同一天、同科目、同金額已核銷的報帳，對應的對帳紀錄不重複算。
- 2026-12-02 匯入 27-1 對帳 Excel：83 筆，合計 607,465（支出 535,274、收入 72,191）。

# 2026-12-04 後台代為登記、後台更正（已套用到 Supabase，migration 名稱 rb_staff_register_and_correct）

- rb_records 新增 corrected_by、corrected_at（最後一次後台更正的人和時間）。
- 信件範本：staff_created（財務部代為登記通知）、record_corrected（報帳資料更正通知）。
- rb_record_diff(a, b)：兩筆報帳單之間改了什麼，一行一項（報帳時間、實際領錢人、部門別、類型、科目、申請金額）。
- rb_onsite_create 多一個參數 p_notify（預設 true）：只能幫「已核准」的成員登記；寄 staff_created 給申請人。
- rb_staff_update_record(p_id, p_date, p_time, p_payee, p_department, p_item, p_reason, p_notify)：財務部、會計單位、管理員可用；待審核、待撥款、退件的單可以更正，退件的改完回到待審核；寄 record_corrected（列出改了什麼）。
- rb_review_record：「更正內容後再通過」有改到東西時，也寄 record_corrected。

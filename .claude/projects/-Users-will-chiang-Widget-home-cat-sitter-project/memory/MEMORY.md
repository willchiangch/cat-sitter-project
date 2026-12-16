# Memory Index

- [UAT DB Spec](project_uat_db_spec.md) — UAT Cloud SQL 規格為 db-f1-micro，Hikari pool ≤ 2
- [E2E & Cloud Run 坑](project_e2e_infra.md) — gitignore/storage、btn-role-toggle testid、plan card globalIdx、isAuthLoading 移除
- [下一步](project_next_steps.md) — 舊排程已過時；現況看全面重建 memo 與 docs/HANDOFF.md
- [PRD 稽核 2026-07](project_prd_audit_2026_07.md) — 72項落差已修復完畢（PRD-011除外，刻意跳過），舊排程已過時
- [訂單議价架構決策](project_order_negotiation_architecture.md) — 保留議价機制+保留原價快速通道，兩者收斂到同一快照邏輯
- [文件需與程式碼連動](feedback_docs_sync_with_code.md) — 改code時PRD/SD文件要同步更新，不能只改code留文件過時
- [5條E2E Journey全完成](project_e2e_journeys.md) — A~E全部CI綠燈，過程修復多個真實bug（含BOLA、併發競爭）
- [Resend寄信狀態](project_resend_email.md) — 金鑰已修好但帳號仍測試模式，只能寄給（擁有者本人信箱）
- [E2E 證據與 agent 分工](project_e2e_evidence_agents.md) — evidence.ts 截圖規範 + runner/triage/fixer/acceptance 4 agent、/e2e-cycle
- [不做容量控管](project_no_capacity_control.md) — dailyCapacity 移除，接單由保母判斷；只保留單張訂單併發保護
- [不處理同人多裝置競爭](feedback_no_same_user_multi_device_race.md) — 同一使用者自我併發不修，只處理跨角色或資料錯誤
- [全面重建 2026-11](project_rebuild_2026_11.md) — 未上線、逐層重審；最新：feature/sd-notify 暫停中，剩對象名稱修正、trace、e2e-write（2026-12-16）
- [Agent token 節制](feedback_agent_token_budget.md) — 同時最多 2 個背景 agent，能合併就合併

/** `/admin/*` 導覽項目（SD-ORDER §9.1；PRD-020 §4.1 表、AC-1.1 字面與順序） */
export const ADMIN_NAV_ITEMS: readonly {
  testId: string;
  label: string;
  to: string;
  /** 另外視為作用中的路徑前綴（過渡轉址目標） */
  activePrefixes?: readonly string[];
}[] = [
  { testId: 'admin-nav-tasks', label: '待辦', to: '/admin/tasks' },
  { testId: 'admin-nav-kyc', label: '實名認證審核', to: '/admin/kyc' },
  { testId: 'admin-nav-forbidden-keywords', label: '敏感詞庫', to: '/admin/forbidden-keywords' },
  { testId: 'admin-nav-subscription', label: '訂閱開通', to: '/admin/subscription' },
  // `/admin/sitters` 過渡轉址至 `/admin/trust-scores`（SD-ORDER M35、CQ-57），落地頁也標作用中
  {
    testId: 'admin-nav-sitters',
    label: '保母管理',
    to: '/admin/sitters',
    activePrefixes: ['/admin/trust-scores']
  }
];

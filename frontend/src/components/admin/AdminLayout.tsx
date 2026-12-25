import React from 'react';
import { Outlet } from 'react-router-dom';
import AdminNav from './AdminNav';

/**
 * `/admin/*` 共用版面（SD-ORDER §9.1）：導覽 + 頁面。以 Fragment 輸出，導覽左右內距同頁面容器
 * （`app-page-outlet` 第一個子元素仍為 48px 內縮，SD-FRONTEND-SPEC §2.4 N17）。
 */
const AdminLayout: React.FC = () => (
  <>
    <AdminNav />
    <Outlet />
  </>
);

export default AdminLayout;

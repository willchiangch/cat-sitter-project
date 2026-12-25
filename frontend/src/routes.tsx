import {
  Routes,
  Route,
  Navigate,
  useParams,
  useSearchParams,
  createRoutesFromElements,
  type RouteObject
} from 'react-router-dom';
import App from './App';
import RequireAuth from './components/auth/RequireAuth';
import RequireRole from './components/auth/RequireRole';
import RoleRouteGuard from './components/auth/RoleRouteGuard';
import AdminLayout from './components/admin/AdminLayout';
import PublicPageShell from './components/layout/PublicPageShell';
import LoginPage from './pages/auth/LoginPage';
import RegisterPage from './pages/auth/RegisterPage';
import ForgotPasswordPage from './pages/auth/ForgotPasswordPage';
import ResetPasswordPage from './pages/auth/ResetPasswordPage';
import DemoHome from './pages/DemoHome';

import SitterOrders from './pages/sitter/SitterOrders';
import SitterLedger from './pages/sitter/SitterLedger';
import SitterOrderDetail from './pages/sitter/SitterOrderDetail';
import PublicBookingPage from './pages/client/PublicBookingPage';
import CareNoteManager from './pages/sitter/CareNoteManager';
import CareNoteView from './pages/client/CareNoteView';
import VisitPanel from './pages/sitter/VisitPanel';
import SitterVisitsDashboard from './pages/sitter/SitterVisitsDashboard';
import OwnerVisitsToday from './pages/client/OwnerVisitsToday';
import CareLogViewPage from './pages/shared/CareLogViewPage';
import LegacyVisitLinkPage from './pages/shared/LegacyVisitLinkPage';
import OwnerOrders from './pages/client/OwnerOrders';
import FavoriteSitters from './pages/client/FavoriteSitters';
import OwnerOrderDetail from './pages/client/OwnerOrderDetail';
import AdminOrderPage from './pages/admin/AdminOrderPage';
import AdminTasksPage from './pages/admin/AdminTasksPage';
import OrderModificationWizard from './pages/client/OrderModificationWizard';
import ModificationDetailPage from './pages/shared/ModificationDetailPage';
import SitterPlans from './pages/sitter/SitterPlans';
import SitterQuestionManager from './pages/sitter/SitterQuestionManager';
import SitterTrustCircle from './pages/sitter/SitterTrustCircle';
import SitterReferral from './pages/sitter/SitterReferral';
import PetManager from './pages/client/PetManager';
import { GatekeeperSettings } from './pages/sitter/GatekeeperSettings';
import SitterPaymentInfoSettings from './pages/sitter/SitterPaymentInfoSettings';
import SitterKycSubmit from './pages/sitter/SitterKycSubmit';
import AdminKycList from './pages/admin/AdminKycList';
import AdminTrustScores from './pages/admin/AdminTrustScores';
import AdminKycDetail from './pages/admin/AdminKycDetail';
import SitterProfileSettings from './pages/sitter/SitterProfileSettings';
import AdminForbiddenKeywords from './pages/admin/AdminForbiddenKeywords';
import AdminSubscriptionPage from './pages/admin/AdminSubscriptionPage';
import { NotificationGroupsPage } from './pages/shared/NotificationGroupsPage';
import { NotificationDetailPage } from './pages/shared/NotificationDetailPage';
import { useRole } from './contexts/useRole';
import { roleHomePath } from './contexts/roleHome';
import { isValidSubjectKey } from './api/notificationApi';
import { notificationsHomeOf } from './components/notifications/notificationRoutes';
import { PreferencesPage } from './pages/shared/PreferencesPage';
import AccountSettings from './pages/shared/AccountSettings';

// 以下頁面需要從網址取得目標資源 id (取代原本 App.tsx 的 mockParams 寫死值)

function BookingRoute() {
  const { sitterId } = useParams<{ sitterId: string }>();
  // key：換保母時重新掛載，暫存草稿依 sitterId 還原（PRD-005 EX-1）
  return <PublicBookingPage key={sitterId} sitterId={sitterId} />;
}

function CareNoteManagerRoute() {
  const { sitterId, ownerId } = useParams<{ sitterId: string; ownerId: string }>();
  return <CareNoteManager sitterId={sitterId!} ownerId={ownerId!} />;
}

function CareNoteViewRoute() {
  const { sitterId, ownerId } = useParams<{ sitterId: string; ownerId: string }>();
  return <CareNoteView sitterId={sitterId!} ownerId={ownerId!} />;
}

function VisitPanelRoute() {
  const { orderId, visitId } = useParams<{ orderId: string; visitId: string }>();
  // key：換行程時重新掛載，未暫存的日誌文字不會帶到下一筆行程
  return <VisitPanel key={visitId} orderId={orderId!} visitId={visitId!} />;
}

function CareLogViewRoute() {
  const { orderId, visitId } = useParams<{ orderId: string; visitId: string }>();
  return <CareLogViewPage key={visitId} orderId={orderId!} visitId={visitId!} />;
}

function OwnerOrderDetailRoute() {
  const { orderId } = useParams<{ orderId: string }>();
  return <OwnerOrderDetail key={orderId} orderId={orderId!} />;
}

function AdminOrderRoute() {
  const { orderId } = useParams<{ orderId: string }>();
  return <AdminOrderPage key={orderId} orderId={orderId!} />;
}

/** 舊路由轉址（SD-ORDER §9.1：`/sitter/eval/:orderId`、`/admin/resolve/:orderId` 等改到新路由） */
function RedirectWithOrderId({ to }: { to: (orderId: string) => string }) {
  const { orderId } = useParams<{ orderId: string }>();
  return <Navigate to={to(orderId!)} replace />;
}

function OrderModificationWizardRoute() {
  const { orderId } = useParams<{ orderId: string }>();
  return <OrderModificationWizard orderId={orderId!} />;
}

function SitterOrderDetailRoute() {
  const { orderId } = useParams<{ orderId: string }>();
  return <SitterOrderDetail key={orderId} orderId={orderId!} />;
}

function ModificationDetailRoute() {
  const { orderId, modificationId } = useParams<{ orderId: string; modificationId: string }>();
  return (
    <ModificationDetailPage
      key={modificationId}
      orderId={orderId!}
      modificationId={modificationId!}
    />
  );
}

/** 婉拒後轉介帶 `?orderId=`（PRD-027 BR-3，SitterOrderDetail 婉拒對話框）；無 orderId 為非訂單關聯轉介 */
function SitterReferralRoute() {
  const { ownerId } = useParams<{ ownerId: string }>();
  const [searchParams] = useSearchParams();
  const orderId = searchParams.get('orderId') || undefined;
  return (
    <SitterReferral key={`${ownerId}|${orderId ?? ''}`} ownerId={ownerId!} orderId={orderId} />
  );
}

function AdminKycDetailRoute() {
  const { sitterId } = useParams<{ sitterId: string }>();
  return <AdminKycDetail key={sitterId} sitterId={sitterId!} />;
}

/** 舊公開檔案頁轉址（SD-SUPPLY §9.1，使用者 2026-12-07 決定：只保留 `/booking/{sitterId}`） */
function LegacySitterProfileRedirect() {
  const { sitterId } = useParams<{ sitterId: string }>();
  return <Navigate to={`/booking/${encodeURIComponent(sitterId!)}`} replace />;
}

/** `/`：已登入 ADMIN → `/admin/tasks`，其餘 → `/demo`（SD-FRONTEND-SPEC §2.13） */
function RootRedirect() {
  const { currentRole } = useRole();
  return <Navigate to={roleHomePath(currentRole)} replace />;
}

/** 舊通知中心路由 `/notifications` → `/{目前角色}/notifications`；ADMIN → `/demo`（SD-NOTIFY §9.1） */
function LegacyNotificationsRedirect() {
  const { currentRole } = useRole();
  return <Navigate to={notificationsHomeOf(currentRole)} replace />;
}

/** 第二層 `:subjectKey` 非 UUID 且非 `platform` → 直接導回第一層（SD-NOTIFY §9.1） */
function NotificationDetailRoute() {
  const { subjectKey } = useParams<{ subjectKey: string }>();
  const { currentRole } = useRole();
  if (!isValidSubjectKey(subjectKey)) {
    return <Navigate to={notificationsHomeOf(currentRole)} replace />;
  }
  return (
    <NotificationDetailPage
      key={subjectKey}
      subjectKey={subjectKey}
      knownRoutes={getKnownRoutes()}
    />
  );
}

/*
 * 全站路由表。另以 createRoutesFromElements 轉成 RouteObject，供通知連結以 matchRoutes 比對已知路由
 * （SD-NOTIFY §9.2 (3)、SD-FRONTEND-SPEC §2.5 / SD-NOTIFY §13.2 F-5）。
 * RoleRouteGuard（BR-25，SD-NOTIFY §9.4）包在 RequireAuth 內、各 RequireRole 外，依 pathname 只判定
 * `/owner/*`、`/sitter/*`；公開別名 `/sitter/:sitterId/profile` 在 RequireAuth 外，不經過守衛（CQ-8）。
 */
const appRouteElements = (
  <>
    <Route path="/login" element={<LoginPage />} />
    <Route path="/register" element={<RegisterPage />} />
    <Route path="/forgot-password" element={<ForgotPasswordPage />} />
    <Route path="/reset-password" element={<ResetPasswordPage />} />
    <Route path="/sitter/:sitterId/profile" element={<LegacySitterProfileRedirect />} />

    {/* 公開預約頁：匿名 / 任一角色可瀏覽，送出才要求登入且為飼主（PRD-005 AC-1.1、EX-1；SD-ORDER §9.1） */}
    <Route element={<PublicPageShell />}>
      <Route path="/booking" element={<BookingRoute />} />
      <Route path="/booking/:sitterId" element={<BookingRoute />} />
    </Route>

    <Route element={<RequireAuth />}>
      <Route element={<App />}>
        <Route element={<RoleRouteGuard />}>
          <Route path="/" element={<RootRedirect />} />
          <Route path="/demo" element={<DemoHome />} />

          <Route element={<RequireRole roles={['sitter']} />}>
            <Route path="/sitter/orders" element={<SitterOrders />} />
            <Route path="/sitter/ledger" element={<SitterLedger />} />
            <Route path="/sitter/orders/:orderId" element={<SitterOrderDetailRoute />} />
            <Route
              path="/sitter/eval/:orderId"
              element={<RedirectWithOrderId to={(id) => `/sitter/orders/${id}`} />}
            />
            <Route path="/sitter/plans" element={<SitterPlans />} />
            <Route path="/sitter/questions" element={<SitterQuestionManager />} />
            <Route path="/sitter/trust-circle" element={<SitterTrustCircle />} />
            <Route path="/sitter/referral/:ownerId" element={<SitterReferralRoute />} />
            <Route path="/sitter/gatekeeper" element={<GatekeeperSettings />} />
            <Route path="/sitter/payment-settings" element={<SitterPaymentInfoSettings />} />
            <Route path="/sitter/kyc" element={<SitterKycSubmit />} />
            <Route path="/sitter/profile-settings" element={<SitterProfileSettings />} />
            <Route
              path="/sitter/orders/:orderId/quote"
              element={<RedirectWithOrderId to={(id) => `/sitter/orders/${id}`} />}
            />
            <Route
              path="/care-notes/manage/:sitterId/:ownerId"
              element={<CareNoteManagerRoute />}
            />
            <Route path="/sitter/visits" element={<SitterVisitsDashboard />} />
            <Route path="/sitter/orders/:orderId/visits/:visitId" element={<VisitPanelRoute />} />
            <Route path="/visit-reports/manage/:visitId" element={<LegacyVisitLinkPage />} />
            <Route path="/sitter/notifications" element={<NotificationGroupsPage />} />
            <Route path="/sitter/notifications/:subjectKey" element={<NotificationDetailRoute />} />
          </Route>

          <Route element={<RequireRole roles={['client']} />}>
            <Route path="/pets" element={<PetManager />} />
            <Route path="/owner/orders" element={<OwnerOrders />} />
            <Route path="/owner/favorites" element={<FavoriteSitters />} />
            <Route path="/owner/orders/:orderId" element={<OwnerOrderDetailRoute />} />
            <Route
              path="/owner/orders/:orderId/modification-confirm"
              element={<RedirectWithOrderId to={(id) => `/owner/orders/${id}`} />}
            />
            <Route path="/care-notes/view/:sitterId/:ownerId" element={<CareNoteViewRoute />} />
            <Route path="/owner/visits" element={<OwnerVisitsToday />} />
            <Route path="/visit-reports/view/:visitId" element={<LegacyVisitLinkPage />} />
            <Route path="/owner/notifications" element={<NotificationGroupsPage />} />
            <Route path="/owner/notifications/:subjectKey" element={<NotificationDetailRoute />} />
          </Route>

          {/* 變更精靈與協商頁飼主 / 保母共用（SD-ORDER §9.1）；訂單詳情改為各角色各自路由 */}
          <Route element={<RequireRole roles={['client', 'sitter']} />}>
            <Route path="/orders/:orderId/modify" element={<OrderModificationWizardRoute />} />
            <Route
              path="/orders/:orderId/modifications/:modificationId"
              element={<ModificationDetailRoute />}
            />
            {/* 通知偏好：OWNER / SITTER（ADMIN 由 RequireRole 導回，SD-NOTIFY §9.1） */}
            <Route path="/preferences" element={<PreferencesPage />} />
          </Route>

          {/* 照護日誌檢視：飼主與可讀範圍 ADMIN（F13，SD-FULFILL §9.1） */}
          <Route element={<RequireRole roles={['client', 'admin']} />}>
            <Route
              path="/orders/:orderId/visits/:visitId/care-log"
              element={<CareLogViewRoute />}
            />
          </Route>

          {/*
           * `/admin/*` 一律 RequireRole（OWNER / SITTER 導回 `/demo`，SD-ORDER CQ-53）+ 共用導覽 `admin-nav-*`
           * （SD-ORDER §9.1）。`/admin/sitters` 過渡轉址至 `/admin/trust-scores`（SD-ORDER M35、CQ-57；
           * SD-TRUST P29-6 上線時反轉，SD-FRONTEND-SPEC §2.13）
           */}
          <Route element={<RequireRole roles={['admin']} />}>
            <Route element={<AdminLayout />}>
              <Route path="/admin/orders/:orderId" element={<AdminOrderRoute />} />
              <Route path="/admin/tasks" element={<AdminTasksPage />} />
              <Route
                path="/admin/resolve/:orderId"
                element={<RedirectWithOrderId to={(id) => `/admin/orders/${id}`} />}
              />
              <Route path="/admin/kyc" element={<AdminKycList />} />
              <Route path="/admin/trust-scores" element={<AdminTrustScores />} />
              <Route
                path="/admin/sitters"
                element={<Navigate to="/admin/trust-scores" replace />}
              />
              <Route path="/admin/kyc/sitters/:sitterId" element={<AdminKycDetailRoute />} />
              <Route path="/admin/forbidden-keywords" element={<AdminForbiddenKeywords />} />
              <Route path="/admin/subscription" element={<AdminSubscriptionPage />} />
            </Route>
          </Route>

          <Route path="/notifications" element={<LegacyNotificationsRedirect />} />
          <Route path="/account-settings" element={<AccountSettings />} />
        </Route>
      </Route>
    </Route>
  </>
);

let knownRoutes: RouteObject[] | null = null;
// eslint-disable-next-line react-refresh/only-export-components -- 測試需以實際路由表驗證通知連結比對
export function getKnownRoutes(): RouteObject[] {
  knownRoutes ??= createRoutesFromElements(appRouteElements);
  return knownRoutes;
}

function AppRoutes() {
  return <Routes>{appRouteElements}</Routes>;
}

export default AppRoutes;

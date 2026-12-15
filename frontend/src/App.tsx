import { Outlet } from 'react-router-dom';
import AppShell from './components/layout/AppShell';
import AppHeader from './components/layout/AppHeader';
import BottomNav from './components/layout/BottomNav';

function App() {
  return (
    <AppShell footer={<BottomNav />}>
      <AppHeader />
      <div data-testid="app-page-outlet" style={{ flex: 1, padding: '1rem 0' }}>
        <Outlet />
      </div>
    </AppShell>
  );
}

export default App;

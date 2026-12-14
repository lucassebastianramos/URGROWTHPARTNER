import React, { useState, useEffect } from 'react';
import { VisitorPage } from './pages/VisitorPage.js';
import { ResidentPage } from './pages/ResidentPage.js';
import { HomePage } from './pages/HomePage.js';
import { DoorbellRouterPage } from './pages/DoorbellRouterPage.js';
import { ActivatePage } from './pages/ActivatePage.js';
import { LoginPage } from './pages/LoginPage.js';
import { OwnerDashboardPage } from './pages/OwnerDashboardPage.js';
import { AdminDashboardPage } from './pages/AdminDashboardPage.js';
import { TopNavbar } from './components/TopNavbar.js';
import { IncomingCallListener } from './components/IncomingCallListener.js';
import { AuthProvider } from './context/AuthContext.js';

const AppRoutes: React.FC = () => {
  const [currentPath, setCurrentPath] = useState<string>(() => {
    return typeof window !== 'undefined' ? window.location.pathname : '/';
  });

  useEffect(() => {
    const handlePopState = () => {
      setCurrentPath(window.location.pathname);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  const isIntercomRoute =
    currentPath.startsWith('/d/') ||
    currentPath.startsWith('/v/') ||
    currentPath.startsWith('/call/');

  const renderPage = () => {
    if (currentPath === '/login') {
      return <LoginPage initialMode="login" />;
    }

    if (currentPath === '/registro') {
      return <LoginPage initialMode="register" />;
    }

    if (currentPath === '/panel') {
      return <OwnerDashboardPage />;
    }

    if (currentPath === '/admin') {
      return <AdminDashboardPage />;
    }

    // Match /d/:serial (Hardware serialized plate QR entrypoint)
    if (currentPath.startsWith('/d/')) {
      const serial = currentPath.substring(3).split('/')[0].split('?')[0];
      return <DoorbellRouterPage serial={serial} />;
    }

    // Match /activar (Hardware activation portal)
    if (currentPath === '/activar' || currentPath.startsWith('/activar/')) {
      const optionalSerial = currentPath.replace('/activar', '').replace(/^\//, '').split('?')[0];
      return <ActivatePage initialSerial={optionalSerial || undefined} />;
    }

    // Match /v/:slug (Visitor view direct slug)
    if (currentPath.startsWith('/v/')) {
      const slug = currentPath.substring(3).split('/')[0].split('?')[0];
      return <VisitorPage slug={slug} />;
    }

    // Match /call/:callId (Resident intercom view)
    if (currentPath.startsWith('/call/')) {
      const callId = currentPath.substring(6).split('/')[0].split('?')[0];
      return <ResidentPage callId={callId} />;
    }

    // Default: Home Page
    return <HomePage />;
  };

  return (
    <div className="flex-1 flex flex-col min-h-screen">
      {!isIntercomRoute && <TopNavbar currentPath={currentPath} />}
      <IncomingCallListener currentPath={currentPath} />
      <div className="flex-1 flex flex-col">{renderPage()}</div>
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <AuthProvider>
      <AppRoutes />
    </AuthProvider>
  );
};

export default App;

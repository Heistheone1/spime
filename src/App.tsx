import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from './context/ThemeContext';
import { PreferencesProvider } from './context/PreferencesContext';
import { ToastProvider } from './components/ui/Toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import { RealtimeProvider } from './context/RealtimeContext';
import { LoadingState } from './components/ui/StateViews';
import { registerSW } from './serviceWorker';
import WelcomePage from './pages/auth/WelcomePage';
import LoginPage from './pages/auth/LoginPage';
import RegisterPage from './pages/auth/RegisterPage';
import { ForgotPasswordPage, ResetPasswordPage } from './pages/auth/RecoveryPages';
import VerifyEmailPage from './pages/auth/VerifyEmailPage';
import { AppShell } from './components/layout/AppShell';
import ChatsPage from './pages/app/ChatsPage';
import ContactsPage from './pages/app/ContactsPage';
import CallsPage from './pages/app/CallsPage';
import SavedMessagesPage from './pages/app/SavedMessagesPage';
import MediaLibraryPage from './pages/app/MediaLibraryPage';
import NotificationsPage from './pages/app/NotificationsPage';
import ProfilePage from './pages/app/ProfilePage';
import SettingsPage from './pages/app/SettingsPage';
import SpacesPage from './pages/app/SpacesPage';
import AdminOverview from './pages/admin/AdminOverview';
import AdminUsers from './pages/admin/AdminUsers';
import AdminSupport from './pages/admin/AdminSupport';
import AdminAnalytics from './pages/admin/AdminAnalytics';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 10_000,
    },
  },
});

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F6FA] dark:bg-[#09090D]">
        <LoadingState label="Restoring SPIME session..." />
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  // Verification policy: unverified accounts are held on the verification page.
  if (!user.email_verified) {
    return <Navigate to="/verify-email" replace />;
  }
  return <>{children}</>;
}

function RootRedirect() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F6FA] dark:bg-[#09090D]">
        <LoadingState label="Loading SPIME..." />
      </div>
    );
  }
  if (user && !user.email_verified) {
    return <Navigate to="/verify-email" replace />;
  }
  return <Navigate to={user ? '/app/chats' : '/welcome'} replace />;
}

export default function App() {
  React.useEffect(() => {
    void registerSW();
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <PreferencesProvider>
          <ToastProvider>
            <AuthProvider>
              <RealtimeProvider>
                <BrowserRouter>
                  <Routes>
                    <Route path="/" element={<RootRedirect />} />
                    <Route path="/welcome" element={<WelcomePage />} />
                    <Route path="/register" element={<RegisterPage />} />
                    <Route path="/login" element={<LoginPage />} />
                    <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                    <Route path="/reset-password" element={<ResetPasswordPage />} />
                    <Route path="/verify-email" element={<VerifyEmailPage />} />

                    <Route
                      path="/app"
                      element={
                        <ProtectedRoute>
                          <AppShell />
                        </ProtectedRoute>
                      }
                    >
                      <Route index element={<Navigate to="/app/chats" replace />} />
                      <Route path="chats" element={<ChatsPage mode="chats" />} />
                      <Route path="chats/:conversationId" element={<ChatsPage mode="chats" />} />
                      <Route path="groups" element={<ChatsPage mode="groups" />} />
                      <Route path="groups/:conversationId" element={<ChatsPage mode="groups" />} />
                      <Route path="archived" element={<ChatsPage mode="archived" />} />
                      <Route path="archived/:conversationId" element={<ChatsPage mode="archived" />} />
                      <Route path="contacts" element={<ContactsPage defaultTab="contacts" />} />
                      <Route path="calls" element={<CallsPage />} />
                      <Route path="saved" element={<SavedMessagesPage />} />
                      <Route path="media" element={<MediaLibraryPage />} />
                      <Route path="notifications" element={<NotificationsPage />} />
                      <Route path="profile/:username" element={<ProfilePage defaultTab="overview" />} />
                      <Route path="profile/:username/followers" element={<ProfilePage defaultTab="followers" />} />
                      <Route path="profile/:username/following" element={<ProfilePage defaultTab="following" />} />
                      <Route path="settings" element={<SettingsPage />} />
                      <Route path="settings/account" element={<SettingsPage />} />
                      <Route path="settings/privacy" element={<SettingsPage />} />
                      <Route path="settings/security" element={<SettingsPage />} />
                      <Route path="settings/notifications" element={<SettingsPage />} />
                      <Route path="settings/appearance" element={<SettingsPage />} />
                      <Route path="settings/storage" element={<SettingsPage />} />
                      <Route path="settings/moderation" element={<SettingsPage />} />
                      <Route path="spaces" element={<SpacesPage />} />
                      <Route path="spaces/:spaceId" element={<SpacesPage />} />
                      <Route path="spaces/:spaceId/:channelId" element={<SpacesPage />} />
                      <Route path="admin/overview" element={<AdminOverview />} />
                      <Route path="admin/users" element={<AdminUsers />} />
                      <Route path="admin/support" element={<AdminSupport />} />
                      <Route path="admin/analytics" element={<AdminAnalytics />} />
                    </Route>

                    <Route path="*" element={<Navigate to="/welcome" replace />} />
                  </Routes>
                </BrowserRouter>
              </RealtimeProvider>
            </AuthProvider>
          </ToastProvider>
        </PreferencesProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router';
import { AuthProvider } from './auth/AuthProvider';
import { AuthShell } from './components/AuthShell';
import { ConfirmProvider } from './components/ConfirmProvider';
import { RequireAuth } from './components/RequireAuth';
import { RequireRole } from './components/RequireRole';
import { ForgotPasswordPage, ResetPasswordPage, VerifyEmailPage } from './pages/AccountEmailPages';
import { AccountDetailPage } from './pages/AccountDetailPage';
import { AccountsPage } from './pages/AccountsPage';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { InsightsPage } from './pages/InsightsPage';
import { JobsPage } from './pages/JobsPage';
import { PortalPage } from './pages/PortalPage';
import { ImportPage } from './pages/ImportPage';
import { QuotesPage } from './pages/QuotesPage';
import { SchedulePage } from './pages/SchedulePage';
import LandingPage from './pages/LandingPage';
import { ServicesPage } from './pages/ServicesPage';
import { TeamPage } from './pages/TeamPage';
import { TryLyraPage } from './pages/TryLyraPage';
import { WelcomePage } from './pages/WelcomePage';
import { BillingPage } from './pages/BillingPage';
import './App.css';

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ConfirmProvider>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<AuthPage key="login" mode="login" />} />
            <Route path="/signup" element={<AuthPage key="signup" mode="signup" />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/verify-email" element={<VerifyEmailPage />} />
            <Route path="/try" element={<TryLyraPage />} />
            <Route element={<RequireAuth />}>
              <Route path="/try/welcome" element={<WelcomePage />} />
              <Route element={<RequireRole roles={['manager', 'associate', 'technician']} />}>
                <Route path="/dashboard" element={<DashboardPage />} />
                <Route path="/customers" element={<Navigate to="/dashboard" replace />} />
                <Route path="/accounts" element={<AccountsPage />} />
                <Route path="/accounts/:id" element={<AccountDetailPage />} />
                <Route path="/services" element={<ServicesPage />} />
                <Route path="/jobs" element={<JobsPage />} />
                <Route path="/schedule" element={<SchedulePage />} />
              </Route>
              <Route element={<RequireRole roles={['manager', 'associate']} />}>
                <Route path="/quotes" element={<QuotesPage />} />
                <Route path="/import" element={<ImportPage />} />
              </Route>
              <Route element={<RequireRole roles={['customer']} />}>
                <Route path="/portal" element={<PortalPage />} />
              </Route>
              <Route element={<RequireRole roles={['manager', 'technician']} />}>
                <Route path="/insights" element={<InsightsPage />} />
              </Route>
              <Route element={<RequireRole roles={['manager']} />}>
                <Route path="/team" element={<TeamPage />} />
                <Route path="/billing" element={<BillingPage />} />
              </Route>
            </Route>
            <Route
              path="*"
              element={
                <AuthShell title="Page not found">
                  <title>Page not found | Lyra</title>
                  <p>This page doesn’t exist.</p>
                  <Link className="auth-button" to="/">
                    Return home
                  </Link>
                </AuthShell>
              }
            />
          </Routes>
        </ConfirmProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;

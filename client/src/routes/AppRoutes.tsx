// client/src/routes/AppRoutes.tsx
import { Navigate, Route, Routes } from 'react-router-dom';
import { App } from '../App';
import { InvitePage } from '../pages/InvitePage';
import { JoinInvitePage } from '../pages/JoinInvitePage';
import { LoginPage } from '../pages/LoginPage';
import { RegisterPage } from '../pages/RegisterPage';
import { ProtectedRoute } from './ProtectedRoute';

/**
 * /login, /register e /invite/:code são públicas (o convite mostra o servidor antes do login). /app (e /app/:serverId/:channelId) exige
 * login: o App é o layout principal e lê servidor e canal da própria URL.
 */
export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/invite/:code" element={<InvitePage />} />
      <Route path="/entrar" element={<JoinInvitePage />} />
      <Route element={<ProtectedRoute />}>
        <Route path="/app/*" element={<App />} />
      </Route>
      <Route path="*" element={<Navigate to="/app" replace />} />
    </Routes>
  );
}

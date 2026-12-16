import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ThemeProvider } from '@shared/context/ThemeContext';
import { LanguageProvider } from '@shared/context/LanguageContext';
import { UserProvider } from './context/UserContext.tsx';
import { AuthProvider } from './context/AuthContext.tsx';
import ResetPasswordPage from '@shared/components/ResetPasswordPage';
import './index.css';
import { installLiquidGlass } from '@shared/liquidGlass';

installLiquidGlass();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <LanguageProvider>
        <AuthProvider>
          <UserProvider>
            {location.pathname === '/reset-password' ? <ResetPasswordPage /> : <App />}
          </UserProvider>
        </AuthProvider>
      </LanguageProvider>
    </ThemeProvider>
  </StrictMode>,
);




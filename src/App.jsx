import React, { useState, useEffect, useCallback } from 'react';
import { Loader2 } from 'lucide-react';
import LandingPage from './pages/LandingPage';
import AuthPage from './pages/AuthPage';
import DashboardPage from './pages/DashboardPage';
import { fetchCurrentUser, logoutUser } from './services/authApi';
import { supabase } from './lib/supabaseClient';

function normalizePath(pathname) {
  const clean = (pathname || '/').replace(/\/+$/, '') || '/';
  return clean.toLowerCase();
}

export default function App() {
  const [path, setPath] = useState(() => normalizePath(window.location.pathname));
  const [user, setUser] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);

  const navigate = useCallback((nextPath, { replace = false } = {}) => {
    const target = normalizePath(nextPath);
    if (replace) {
      window.history.replaceState({}, '', target);
    } else if (normalizePath(window.location.pathname) !== target) {
      window.history.pushState({}, '', target);
    }
    setPath(target);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  // Verify existing Supabase session on load and listen for auth state / confirmation redirects
  useEffect(() => {
    let mounted = true;
    const hadAuthCallback =
      typeof window !== 'undefined' &&
      (window.location.hash.includes('access_token=') ||
        window.location.search.includes('code=') ||
        window.location.search.includes('token_hash='));

    fetchCurrentUser()
      .then((currentUser) => {
        if (!mounted) return;
        setUser(currentUser);
        setAuthChecked(true);
        if (currentUser && hadAuthCallback) {
          navigate('/dashboard', { replace: true });
        }
      })
      .catch(() => {
        if (!mounted) return;
        setUser(null);
        setAuthChecked(true);
      });

    const subscription = supabase?.auth?.onAuthStateChange(async (event) => {
      if (!mounted) return;
      if (event === 'SIGNED_OUT') {
        setUser(null);
        return;
      }
      if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        const currentUser = await fetchCurrentUser().catch(() => null);
        if (mounted && currentUser) {
          setUser(currentUser);
          setAuthChecked(true);
        }
      }
    });

    return () => {
      mounted = false;
      subscription?.data?.subscription?.unsubscribe?.();
    };
  }, [navigate]);

  // Keep browser Back / Forward navigation synchronized
  useEffect(() => {
    const onPopState = () => {
      setPath(normalizePath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Enforce route protection after session check completes
  useEffect(() => {
    if (!authChecked) return;

    if (path === '/dashboard' && !user) {
      navigate('/auth', { replace: true });
    } else if ((path === '/auth' || path === '/login' || path === '/signup') && user) {
      navigate('/dashboard', { replace: true });
    }
  }, [authChecked, path, user, navigate]);

  const handleLaunchPlatform = () => {
    if (user) {
      navigate('/dashboard');
    } else {
      navigate('/auth');
    }
  };

  const handleAuthSuccess = (authenticatedUser) => {
    setUser(authenticatedUser);
    navigate('/dashboard', { replace: true });
  };

  const handleLogout = async () => {
    try {
      await logoutUser();
    } catch {
      // Clear local session state and redirect home even if cookie is already expired
    } finally {
      setUser(null);
      navigate('/', { replace: true });
    }
  };

  const isAuthRoute = path === '/auth' || path === '/login' || path === '/signup';
  const isDashboardRoute = path === '/dashboard';

  if (!authChecked && (isDashboardRoute || isAuthRoute)) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: 'var(--bg-primary)',
          color: '#60a5fa',
        }}
      >
        <Loader2 size={28} className="spin" />
      </div>
    );
  }

  if (isDashboardRoute) {
    if (!user) return null;
    return <DashboardPage user={user} onLogout={handleLogout} />;
  }

  if (isAuthRoute) {
    return (
      <AuthPage
        initialTab={path === '/signup' ? 'signup' : 'login'}
        onAuthSuccess={handleAuthSuccess}
        onBackHome={() => navigate('/')}
      />
    );
  }

  return <LandingPage onLaunchPlatform={handleLaunchPlatform} />;
}

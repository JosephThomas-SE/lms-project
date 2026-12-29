import { ROLE_LABELS_EN, ROLE_LABELS_ML } from '@sslms/shared';
import {
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  ClipboardList,
  Globe,
  Home,
  LogOut,
  Moon,
  QrCode,
  Repeat,
  Sun,
  UserCheck,
  Users,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { setAppLocale } from '../i18n';

export function Layout() {
  const { t, i18n } = useTranslation();
  const { session, logout } = useAuth();
  const navigate = useNavigate();
  const [dark, setDark] = useState(() => localStorage.getItem('sslms_theme') === 'dark');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('sslms_theme', dark ? 'dark' : 'light');
  }, [dark]);

  const roleLabels = i18n.language === 'ml' ? ROLE_LABELS_ML : ROLE_LABELS_EN;
  const hasChurchScope = (session?.effectiveScopes.churchIds.length ?? 0) > 0;
  const canViewAudit = Boolean(session?.effectiveScopes.isSuperAdmin);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const navItems = [
    { to: '/', label: t('nav.dashboard'), icon: Home },
    { to: '/catalog', label: t('nav.catalog'), icon: BookOpen },
    ...(hasChurchScope
      ? [
          { to: '/scan', label: t('nav.scan'), icon: QrCode },
          { to: '/members', label: t('nav.members'), icon: UserCheck },
          { to: '/loans', label: t('nav.loans'), icon: Repeat },
        ]
      : []),
    { to: '/requests', label: t('nav.requests'), icon: Repeat },
    { to: '/reports', label: t('nav.reports'), icon: BarChart3 },
    { to: '/notifications', label: t('nav.notifications'), icon: Bell },
    { to: '/hierarchy', label: t('nav.hierarchy'), icon: Building2 },
    { to: '/roles', label: t('nav.roles'), icon: Users },
    ...(canViewAudit ? [{ to: '/audit', label: t('nav.audit'), icon: ClipboardList }] : []),
  ];

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: 'var(--bg-canvas)' }}>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 btn-primary"
      >
        {t('skipToContent')}
      </a>

      <header
        className="sticky top-0 z-30 border-b"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
      >
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
              style={{ backgroundColor: 'var(--accent-primary)', color: '#fff' }}
            >
              <BookOpen className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="font-semibold text-sm sm:text-base truncate">{t('appName')}</div>
              {session?.primaryRole && (
                <div className="text-xs truncate" style={{ color: 'var(--text-secondary)' }}>
                  {roleLabels[session.primaryRole]}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn-secondary text-xs sm:text-sm px-2.5"
              onClick={() => setAppLocale(i18n.language === 'ml' ? 'en' : 'ml')}
              aria-label="Switch language"
            >
              <Globe className="w-4 h-4" aria-hidden="true" />
              <span>{i18n.language === 'ml' ? 'EN' : 'മലയാളം'}</span>
            </button>

            <button
              type="button"
              className="btn-secondary p-0"
              onClick={() => setDark((d) => !d)}
              aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {dark ? (
                <Sun className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              className="btn-secondary text-xs sm:text-sm px-2.5"
              onClick={() => void handleLogout()}
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">{t('nav.logout')}</span>
            </button>
          </div>
        </div>

        <nav
          aria-label="Main navigation"
          className="border-t"
          style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-subtle)' }}
        >
          <div className="max-w-6xl mx-auto px-2 sm:px-4 flex gap-1 overflow-x-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) =>
                    `inline-flex items-center gap-2 px-3 min-h-[44px] text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
                      isActive ? 'font-semibold' : 'border-transparent'
                    }`
                  }
                  style={({ isActive }) => ({
                    borderBottomColor: isActive ? 'var(--accent-primary)' : 'transparent',
                    color: isActive ? 'var(--accent-primary)' : 'var(--text-secondary)',
                  })}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </div>
        </nav>
      </header>

      <main id="main-content" className="flex-1 max-w-6xl w-full mx-auto px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}

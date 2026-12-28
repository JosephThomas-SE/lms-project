import { BookOpen, Globe } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ApiClientError } from '../api';
import { useAuth } from '../auth';
import { setAppLocale } from '../i18n';

export function LoginPage() {
  const { t, i18n } = useTranslation();
  const { login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email, password);
      navigate('/', { replace: true });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.status === 401 ? t('auth.invalid') : err.message);
      } else {
        setError(t('auth.invalid'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="min-h-screen flex flex-col items-center justify-center px-4 py-10"
      style={{ backgroundColor: 'var(--bg-canvas)' }}
    >
      <div className="w-full max-w-md card p-6 sm:p-8 shadow-sm">
        <div className="flex justify-end mb-4">
          <button
            type="button"
            className="btn-secondary text-xs px-3"
            onClick={() => setAppLocale(i18n.language === 'ml' ? 'en' : 'ml')}
          >
            <Globe className="w-4 h-4" aria-hidden="true" />
            <span>{i18n.language === 'ml' ? 'English' : 'മലയാളം'}</span>
          </button>
        </div>

        <div className="flex flex-col items-center text-center mb-6">
          <div
            className="w-12 h-12 rounded-xl flex items-center justify-center mb-3"
            style={{ backgroundColor: 'var(--accent-primary)', color: '#fff' }}
          >
            <BookOpen className="w-6 h-6" aria-hidden="true" />
          </div>
          <h1 className="text-xl sm:text-2xl font-bold">{t('appName')}</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
            {t('auth.signInTitle')}
          </p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-lg px-3.5 py-2.5 text-sm font-medium"
              style={{
                backgroundColor: 'var(--status-overdue-bg)',
                color: 'var(--status-overdue-fg)',
              }}
            >
              {error}
            </div>
          )}

          <div>
            <label htmlFor="email" className="block text-sm font-medium mb-1">
              {t('auth.email')}
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              className="field-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-sm font-medium mb-1">
              {t('auth.password')}
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              className="field-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          <button type="submit" disabled={submitting} className="btn-primary w-full">
            {submitting ? t('auth.signingIn') : t('auth.signIn')}
          </button>
        </form>

        <p className="text-xs text-center mt-5" style={{ color: 'var(--text-secondary)' }}>
          {t('auth.forgotNote')}
        </p>
      </div>
    </div>
  );
}

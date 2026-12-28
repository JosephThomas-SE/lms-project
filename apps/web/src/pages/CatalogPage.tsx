import { DEFAULT_AGE_GROUPS, DEFAULT_CATEGORIES } from '@sslms/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus, Search, Upload } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { apiFetch } from '../api';
import { useAuth } from '../auth';

interface CatalogItem {
  titleId: string;
  title: string;
  author: string;
  language: string;
  category: string;
  ageGroup: string;
  churchName: string;
  foraneName: string;
  totalCopies: number;
  availableCopies: number;
  isOwnScope: boolean;
}

export function CatalogPage() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const qc = useQueryClient();

  const [q, setQ] = useState('');
  const [scope, setScope] = useState<'own' | 'forane' | 'diocese'>('own');
  const [language, setLanguage] = useState('');
  const [category, setCategory] = useState('');
  const [ageGroup, setAgeGroup] = useState('');
  const [availableOnly, setAvailableOnly] = useState(false);

  const [showAdd, setShowAdd] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newAuthor, setNewAuthor] = useState('');
  const [newLanguage, setNewLanguage] = useState('ml');
  const [newCategory, setNewCategory] = useState<string>(DEFAULT_CATEGORIES[0]);
  const [newAgeGroup, setNewAgeGroup] = useState<string>(DEFAULT_AGE_GROUPS[0]);
  const [newAccession, setNewAccession] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [formMsg, setFormMsg] = useState<string | null>(null);

  const canManage = (session?.effectiveScopes.churchIds.length ?? 0) > 0;

  const queryParams = new URLSearchParams();
  if (q.trim()) queryParams.set('q', q.trim());
  queryParams.set('scope', scope);
  if (language) queryParams.set('language', language);
  if (category) queryParams.set('category', category);
  if (ageGroup) queryParams.set('ageGroup', ageGroup);
  if (availableOnly) queryParams.set('availableOnly', 'true');

  const query = useQuery({
    queryKey: ['catalog', q, scope, language, category, ageGroup, availableOnly],
    queryFn: () => apiFetch<{ data: CatalogItem[] }>(`/catalog/search?${queryParams.toString()}`),
  });

  const addMutation = useMutation({
    mutationFn: () =>
      apiFetch('/titles', {
        method: 'POST',
        body: JSON.stringify({
          title: newTitle.trim(),
          author: newAuthor.trim(),
          language: newLanguage,
          category: newCategory,
          ageGroup: newAgeGroup,
          initialCopies: newAccession.trim()
            ? [
                {
                  accessionCode: newAccession.trim(),
                  condition: 'good',
                  replacementPriceInr: newPrice ? Number(newPrice) : null,
                },
              ]
            : [],
        }),
      }),
    onSuccess: () => {
      setNewTitle('');
      setNewAuthor('');
      setNewAccession('');
      setNewPrice('');
      setShowAdd(false);
      setFormMsg(t('catalog.addedSuccess'));
      void qc.invalidateQueries({ queryKey: ['catalog'] });
    },
    onError: (err) => {
      setFormMsg(err instanceof Error ? err.message : t('dashboard.error'));
    },
  });

  const handleAddSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormMsg(null);
    addMutation.mutate();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{t('catalog.title')}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <a href="/api/v1/catalog/export" className="btn-secondary text-sm">
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>{t('catalog.export')}</span>
          </a>
          {canManage && (
            <>
              <Link to="/import" className="btn-secondary text-sm">
                <Upload className="w-4 h-4" aria-hidden="true" />
                <span>{t('catalog.import')}</span>
              </Link>
              <button
                type="button"
                className="btn-primary text-sm"
                onClick={() => setShowAdd((s) => !s)}
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>{t('catalog.addTitle')}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {formMsg && (
        <div
          role="status"
          className="card px-4 py-3 text-sm font-medium"
          style={{
            backgroundColor: 'var(--status-available-bg)',
            color: 'var(--status-available-fg)',
          }}
        >
          {formMsg}
        </div>
      )}

      {showAdd && canManage && (
        <form onSubmit={handleAddSubmit} className="card p-5 space-y-4">
          <h2 className="text-lg font-semibold">{t('catalog.addTitle')}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="new-title" className="block text-sm font-medium mb-1">
                {t('catalog.bookTitle')}
              </label>
              <input
                id="new-title"
                required
                className="field-input"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="new-author" className="block text-sm font-medium mb-1">
                {t('catalog.author')}
              </label>
              <input
                id="new-author"
                className="field-input"
                value={newAuthor}
                onChange={(e) => setNewAuthor(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="new-lang" className="block text-sm font-medium mb-1">
                {t('catalog.language')}
              </label>
              <select
                id="new-lang"
                className="field-input"
                value={newLanguage}
                onChange={(e) => setNewLanguage(e.target.value)}
              >
                <option value="ml">മലയാളം (ml)</option>
                <option value="en">English (en)</option>
              </select>
            </div>
            <div>
              <label htmlFor="new-cat" className="block text-sm font-medium mb-1">
                {t('catalog.category')}
              </label>
              <select
                id="new-cat"
                className="field-input"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
              >
                {DEFAULT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="new-age" className="block text-sm font-medium mb-1">
                {t('catalog.ageGroup')}
              </label>
              <select
                id="new-age"
                className="field-input"
                value={newAgeGroup}
                onChange={(e) => setNewAgeGroup(e.target.value)}
              >
                {DEFAULT_AGE_GROUPS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="new-acc" className="block text-sm font-medium mb-1">
                {t('catalog.accessionCode')}
              </label>
              <input
                id="new-acc"
                placeholder="SSLMS-0001"
                className="field-input"
                value={newAccession}
                onChange={(e) => setNewAccession(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="new-price" className="block text-sm font-medium mb-1">
                {t('catalog.priceInr')}
              </label>
              <input
                id="new-price"
                type="number"
                min="0"
                step="0.5"
                className="field-input"
                value={newPrice}
                onChange={(e) => setNewPrice(e.target.value)}
              />
            </div>
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={addMutation.isPending} className="btn-primary">
              {addMutation.isPending ? t('catalog.saving') : t('catalog.save')}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setShowAdd(false)}>
              {t('catalog.cancel')}
            </button>
          </div>
        </form>
      )}

      {/* Search & Filters */}
      <div className="card p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search
              className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--text-secondary)' }}
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label={t('catalog.searchPlaceholder')}
              placeholder={t('catalog.searchPlaceholder')}
              className="field-input pl-9"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <select
            aria-label={t('catalog.scope')}
            className="field-input sm:w-48"
            value={scope}
            onChange={(e) => setScope(e.target.value as 'own' | 'forane' | 'diocese')}
          >
            <option value="own">{t('catalog.scopeOwn')}</option>
            <option value="forane">{t('catalog.scopeForane')}</option>
            <option value="diocese">{t('catalog.scopeDiocese')}</option>
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-center">
          <select
            aria-label={t('catalog.language')}
            className="field-input text-sm"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
          >
            <option value="">{t('catalog.allLanguages')}</option>
            <option value="ml">മലയാളം</option>
            <option value="en">English</option>
          </select>
          <select
            aria-label={t('catalog.category')}
            className="field-input text-sm"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">{t('catalog.allCategories')}</option>
            {DEFAULT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            aria-label={t('catalog.ageGroup')}
            className="field-input text-sm"
            value={ageGroup}
            onChange={(e) => setAgeGroup(e.target.value)}
          >
            <option value="">{t('catalog.allAges')}</option>
            {DEFAULT_AGE_GROUPS.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
          <label className="inline-flex items-center gap-2 text-sm px-2 min-h-[44px] cursor-pointer">
            <input
              type="checkbox"
              checked={availableOnly}
              onChange={(e) => setAvailableOnly(e.target.checked)}
            />
            <span>{t('catalog.availableOnly')}</span>
          </label>
        </div>
      </div>

      {/* Results */}
      {query.isLoading ? (
        <div className="card p-6 text-sm" style={{ color: 'var(--text-secondary)' }}>
          {t('dashboard.loading')}
        </div>
      ) : query.isError ? (
        <div
          role="alert"
          className="card p-6 flex items-center justify-between gap-4"
          style={{
            backgroundColor: 'var(--status-overdue-bg)',
            color: 'var(--status-overdue-fg)',
          }}
        >
          <span className="text-sm">{t('dashboard.error')}</span>
          <button type="button" className="btn-secondary" onClick={() => void query.refetch()}>
            {t('dashboard.retry')}
          </button>
        </div>
      ) : !query.data?.data.length ? (
        <div className="card p-6 text-sm" style={{ color: 'var(--text-secondary)' }}>
          {t('catalog.empty')}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {query.data.data.map((item) => (
            <article key={item.titleId} className="card p-4 flex flex-col justify-between gap-2">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-semibold text-base">{item.title}</h2>
                  <span
                    className="shrink-0 inline-flex px-2 py-0.5 rounded-full text-xs font-semibold"
                    style={{
                      backgroundColor:
                        item.availableCopies > 0
                          ? 'var(--status-available-bg)'
                          : 'var(--status-reserved-bg)',
                      color:
                        item.availableCopies > 0
                          ? 'var(--status-available-fg)'
                          : 'var(--status-reserved-fg)',
                    }}
                  >
                    {item.availableCopies}/{item.totalCopies} {t('catalog.available')}
                  </span>
                </div>
                <p className="text-sm mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                  {item.author || '—'}
                </p>
              </div>
              <div
                className="flex flex-wrap items-center gap-2 text-xs pt-2 border-t"
                style={{ borderColor: 'var(--border-default)', color: 'var(--text-secondary)' }}
              >
                <span>{item.category}</span>
                <span>·</span>
                <span>{item.ageGroup}</span>
                <span>·</span>
                <span>{item.churchName}</span>
                {!item.isOwnScope && (
                  <span
                    className="ml-auto px-2 py-0.5 rounded-full font-medium"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {t('catalog.availabilityOnly')}
                  </span>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

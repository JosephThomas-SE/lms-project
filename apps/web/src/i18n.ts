import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

const resources = {
  en: {
    translation: {
      appName: 'Sunday School Library',
      tagline: 'Diocese, Forane & Parish Library Management',
      skipToContent: 'Skip to main content',
      nav: {
        dashboard: 'Dashboard',
        hierarchy: 'Churches & Foranes',
        roles: 'Postings & Roles',
        audit: 'Audit Log',
        logout: 'Sign out',
      },
      auth: {
        signInTitle: 'Sign in to your library',
        email: 'Email address',
        password: 'Password',
        signIn: 'Sign in',
        signingIn: 'Signing in…',
        forgotNote: 'Forgot your password? Ask your vicar or diocese administrator for a reset link.',
        invalid: 'Invalid email or password.',
      },
      dashboard: {
        welcome: 'Welcome',
        activeScope: 'Your active postings',
        noPostings: 'No active postings assigned to your account.',
        churchesInScope: 'Churches in your scope',
        foranesInScope: 'Foranes in your scope',
        diocesesInScope: 'Dioceses in your scope',
        loading: 'Loading your library workspace…',
        error: 'Could not load data. Please retry.',
        retry: 'Retry',
      },
      hierarchy: {
        title: 'Churches & Foranes',
        empty: 'No churches are visible in your current scope.',
        seatBadge: 'Forane Seat',
        active: 'Active',
        suspended: 'Suspended',
        code: 'Code',
        forane: 'Forane',
        place: 'Place',
        status: 'Status',
      },
      roles: {
        title: 'Postings & Role History',
        empty: 'No role postings found in your scope.',
        user: 'Person',
        role: 'Role',
        scope: 'Scope',
        dates: 'Dates',
        active: 'Active',
        ended: 'Ended / Revoked',
        systemWide: 'System-wide',
      },
      audit: {
        title: 'Audit Log',
        forbidden: 'Audit logs are visible only to super admin and diocese approvers.',
        empty: 'No audit events recorded yet.',
        time: 'Time',
        actor: 'Actor',
        action: 'Action',
        resource: 'Resource',
        override: 'Override',
        reason: 'Reason',
      },
    },
  },
  ml: {
    translation: {
      appName: 'സൺഡേ സ്കൂൾ ലൈബ്രറി',
      tagline: 'രൂപത, ഫൊറോന, ഇടവക ലൈബ്രറി സംവിധാനം',
      skipToContent: 'പ്രധാന ഉള്ളടക്കത്തിലേക്ക് പോകുക',
      nav: {
        dashboard: 'ഡാഷ്ബോർഡ്',
        hierarchy: 'ഇടവകകളും ഫൊറോനകളും',
        roles: 'നിയമനങ്ങളും റോളുകളും',
        audit: 'ഓഡിറ്റ് ലോഗ്',
        logout: 'പുറത്തിറങ്ങുക',
      },
      auth: {
        signInTitle: 'നിങ്ങളുടെ ലൈബ്രറിയിൽ പ്രവേശിക്കുക',
        email: 'ഇമെയിൽ വിലാസം',
        password: 'പാസ്‌വേഡ്',
        signIn: 'പ്രവേശിക്കുക',
        signingIn: 'പ്രവേശിക്കുന്നു…',
        forgotNote: 'പാസ്‌വേഡ് മറന്നോ? റീസെറ്റ് ലിങ്കിനായി വികാരിയെയോ രൂപത അഡ്മിനിസ്ട്രേറ്ററെയോ സമീപിക്കുക.',
        invalid: 'ഇമെയിലോ പാസ്‌വേഡോ തെറ്റാണ്.',
      },
      dashboard: {
        welcome: 'സ്വാഗതം',
        activeScope: 'നിങ്ങളുടെ നിലവിലെ നിയമനങ്ങൾ',
        noPostings: 'നിലവിൽ സജീവമായ നിയമനങ്ങൾ ഒന്നുമില്ല.',
        churchesInScope: 'പരിധിയിലുള്ള ഇടവകകൾ',
        foranesInScope: 'പരിധിയിലുള്ള ഫൊറോനകൾ',
        diocesesInScope: 'പരിധിയിലുള്ള രൂപതകൾ',
        loading: 'വിവരങ്ങൾ ലോഡ് ചെയ്യുന്നു…',
        error: 'വിവരങ്ങൾ ലഭിച്ചില്ല. വീണ്ടും ശ്രമിക്കുക.',
        retry: 'വീണ്ടും ശ്രമിക്കുക',
      },
      hierarchy: {
        title: 'ഇടവകകളും ഫൊറോനകളും',
        empty: 'നിങ്ങളുടെ പരിധിയിൽ ഇടവകകൾ ഒന്നുമില്ല.',
        seatBadge: 'ഫൊറോന ആസ്ഥാനം',
        active: 'സജീവം',
        suspended: 'താൽക്കാലികമായി നിർത്തി',
        code: 'കോഡ്',
        forane: 'ഫൊറോന',
        place: 'സ്ഥലം',
        status: 'നില',
      },
      roles: {
        title: 'നിയമനങ്ങളും ചരിത്രവും',
        empty: 'നിയമന വിവരങ്ങൾ ഒന്നുമില്ല.',
        user: 'വ്യക്തി',
        role: 'റോൾ',
        scope: 'പരിധി',
        dates: 'തീയതികൾ',
        active: 'സജീവം',
        ended: 'അവസാനിച്ചു / റദ്ദാക്കി',
        systemWide: 'മുഴുവൻ സംവിധാനവും',
      },
      audit: {
        title: 'ഓഡിറ്റ് ലോഗ്',
        forbidden: 'സൂപ്പർ അഡ്മിനും രൂപത അംഗീകാരിക്കും മാത്രമാണ് ഓഡിറ്റ് ലോഗ് കാണാൻ കഴിയുക.',
        empty: 'ഓഡിറ്റ് രേഖകൾ ഒന്നുമില്ല.',
        time: 'സമയം',
        actor: 'വ്യക്തി',
        action: 'പ്രവൃത്തി',
        resource: 'വിഭാഗം',
        override: 'ഓവർറൈഡ്',
        reason: 'കാരണം',
      },
    },
  },
};

const savedLocale = localStorage.getItem('sslms_locale') === 'ml' ? 'ml' : 'en';

i18n.use(initReactI18next).init({
  resources,
  lng: savedLocale,
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

document.documentElement.lang = savedLocale;

export function setAppLocale(locale: 'en' | 'ml'): void {
  localStorage.setItem('sslms_locale', locale);
  document.documentElement.lang = locale;
  void i18n.changeLanguage(locale);
}

export default i18n;

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useAuth } from './AuthContext';
import {
  CUSTOMER_MESSAGES,
  type CustomerMessageKey,
} from '../i18n/customer';
import {
  DASHBOARD_MESSAGES,
  type DashboardMessageKey,
} from '../i18n/dashboard';
import {
  formatMessage,
  getDashboardLocale,
  type MessageVars,
} from '../i18n/translate';
import type {
  CustomerLanguage,
  DashboardLanguage,
  LanguageScope,
} from '../i18n/types';

function readCustomerLangFromStorage(userId: string | null): CustomerLanguage {
  if (typeof window === 'undefined') return 'en';
  try {
    const key = `somplay_lang_customer_v1:${userId ?? 'visitor'}`;
    const stored = window.localStorage.getItem(key);
    if (stored === 'en' || stored === 'so') return stored;
    // If signed-in user has no specific key yet, inherit visitor selection if present
    if (userId) {
      const visitorStored = window.localStorage.getItem(
        'somplay_lang_customer_v1:visitor'
      );
      if (visitorStored === 'en' || visitorStored === 'so') {
        return visitorStored;
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return 'en';
}

function readDashboardLangFromStorage(
  scope: 'admin' | 'employee',
  userId: string | null
): DashboardLanguage {
  if (typeof window === 'undefined') return 'en';
  try {
    const key = `somplay_lang_${scope}_v1:${userId ?? 'guest'}`;
    const stored = window.localStorage.getItem(key);
    if (stored === 'en' || stored === 'ar' || stored === 'so') {
      return stored;
    }
  } catch {
    // Ignore storage read errors
  }
  return 'en';
}

interface LanguageContextValue {
  activeScope: LanguageScope;
  setActiveScope: (scope: LanguageScope) => void;
  customerLang: CustomerLanguage;
  setCustomerLang: (lang: CustomerLanguage) => void;
  adminLang: DashboardLanguage;
  setAdminLang: (lang: DashboardLanguage) => void;
  employeeLang: DashboardLanguage;
  setEmployeeLang: (lang: DashboardLanguage) => void;
  activeDashboardLang: DashboardLanguage;
  isRtl: boolean;
  tc: (key: CustomerMessageKey, vars?: MessageVars) => string;
  td: (
    key: DashboardMessageKey,
    vars?: MessageVars,
    scopeOverride?: 'admin' | 'employee'
  ) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;

  const [activeScope, setActiveScope] = useState<LanguageScope>('customer');
  const [customerLang, setCustomerLangState] = useState<CustomerLanguage>(() =>
    readCustomerLangFromStorage(userId)
  );
  const [adminLang, setAdminLangState] = useState<DashboardLanguage>(() =>
    readDashboardLangFromStorage('admin', userId)
  );
  const [employeeLang, setEmployeeLangState] = useState<DashboardLanguage>(
    () => readDashboardLangFromStorage('employee', userId)
  );

  // Reload per-user preferences when authenticated account changes
  useEffect(() => {
    setCustomerLangState(readCustomerLangFromStorage(userId));
    setAdminLangState(readDashboardLangFromStorage('admin', userId));
    setEmployeeLangState(readDashboardLangFromStorage('employee', userId));
  }, [userId]);

  const setCustomerLang = useCallback(
    (lang: CustomerLanguage) => {
      setCustomerLangState(lang);
      if (typeof window === 'undefined') return;
      try {
        window.localStorage.setItem(
          `somplay_lang_customer_v1:${userId ?? 'visitor'}`,
          lang
        );
      } catch {
        // Ignore storage write errors
      }
    },
    [userId]
  );

  const setAdminLang = useCallback(
    (lang: DashboardLanguage) => {
      setAdminLangState(lang);
      if (typeof window === 'undefined') return;
      try {
        window.localStorage.setItem(
          `somplay_lang_admin_v1:${userId ?? 'guest'}`,
          lang
        );
      } catch {
        // Ignore storage write errors
      }
    },
    [userId]
  );

  const setEmployeeLang = useCallback(
    (lang: DashboardLanguage) => {
      setEmployeeLangState(lang);
      if (typeof window === 'undefined') return;
      try {
        window.localStorage.setItem(
          `somplay_lang_employee_v1:${userId ?? 'guest'}`,
          lang
        );
      } catch {
        // Ignore storage write errors
      }
    },
    [userId]
  );

  const activeDashboardLang: DashboardLanguage =
    activeScope === 'admin'
      ? adminLang
      : activeScope === 'employee'
        ? employeeLang
        : 'en';

  const isRtl =
    (activeScope === 'admin' || activeScope === 'employee') &&
    activeDashboardLang === 'ar';

  const activeHtmlLang: 'en' | 'so' | 'ar' =
    activeScope === 'customer' ? customerLang : activeDashboardLang;

  // Keep <html lang> and <html dir> strictly synchronized with the active route scope
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = activeHtmlLang;
    document.documentElement.dir = isRtl ? 'rtl' : 'ltr';
  }, [activeHtmlLang, isRtl]);

  const tc = useCallback(
    (key: CustomerMessageKey, vars?: MessageVars) => {
      const dict = CUSTOMER_MESSAGES[customerLang] ?? CUSTOMER_MESSAGES.en;
      const template = dict[key] ?? CUSTOMER_MESSAGES.en[key];
      return formatMessage(template, vars);
    },
    [customerLang]
  );

  const td = useCallback(
    (
      key: DashboardMessageKey,
      vars?: MessageVars,
      scopeOverride?: 'admin' | 'employee'
    ) => {
      const targetScope =
        scopeOverride ?? (activeScope === 'admin' ? 'admin' : 'employee');
      const targetLang = targetScope === 'admin' ? adminLang : employeeLang;
      const dict = DASHBOARD_MESSAGES[targetLang] ?? DASHBOARD_MESSAGES.en;
      const template = dict[key] ?? DASHBOARD_MESSAGES.en[key];
      return formatMessage(template, vars);
    },
    [activeScope, adminLang, employeeLang]
  );

  const value = useMemo<LanguageContextValue>(
    () => ({
      activeScope,
      setActiveScope,
      customerLang,
      setCustomerLang,
      adminLang,
      setAdminLang,
      employeeLang,
      setEmployeeLang,
      activeDashboardLang,
      isRtl,
      tc,
      td,
    }),
    [
      activeScope,
      customerLang,
      setCustomerLang,
      adminLang,
      setAdminLang,
      employeeLang,
      setEmployeeLang,
      activeDashboardLang,
      isRtl,
      tc,
      td,
    ]
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return ctx;
}

export function useCustomerI18n() {
  const { customerLang, setCustomerLang, tc } = useLanguage();
  return {
    lang: customerLang,
    setLang: setCustomerLang,
    tc,
    t: tc,
  };
}

export function useDashboardI18n(scopeOverride?: 'admin' | 'employee') {
  const {
    activeScope,
    adminLang,
    setAdminLang,
    employeeLang,
    setEmployeeLang,
    td,
  } = useLanguage();

  const effectiveScope: 'admin' | 'employee' =
    scopeOverride ?? (activeScope === 'admin' ? 'admin' : 'employee');
  const lang = effectiveScope === 'admin' ? adminLang : employeeLang;
  const setLang = effectiveScope === 'admin' ? setAdminLang : setEmployeeLang;
  const isRtl = lang === 'ar';
  const dir: 'ltr' | 'rtl' = isRtl ? 'rtl' : 'ltr';
  const locale = getDashboardLocale(lang);

  const scopedTd = useCallback(
    (key: DashboardMessageKey, vars?: MessageVars) =>
      td(key, vars, effectiveScope),
    [td, effectiveScope]
  );

  return {
    scope: effectiveScope,
    lang,
    setLang,
    isRtl,
    dir,
    locale,
    td: scopedTd,
  };
}

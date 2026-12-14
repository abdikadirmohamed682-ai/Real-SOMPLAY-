export type CustomerLanguage = 'en' | 'so';
export type DashboardLanguage = 'en' | 'ar' | 'so';
export type LanguageScope = 'customer' | 'admin' | 'employee';

export interface LanguageOption<T extends string> {
  value: T;
  nativeLabel: string;
  englishName: string;
  dir: 'ltr' | 'rtl';
}

export const CUSTOMER_LANGUAGE_OPTIONS: ReadonlyArray<
  LanguageOption<CustomerLanguage>
> = [
  {
    value: 'en',
    nativeLabel: 'English',
    englishName: 'English',
    dir: 'ltr',
  },
  {
    value: 'so',
    nativeLabel: 'Soomaali',
    englishName: 'Somali',
    dir: 'ltr',
  },
];

export const DASHBOARD_LANGUAGE_OPTIONS: ReadonlyArray<
  LanguageOption<DashboardLanguage>
> = [
  {
    value: 'en',
    nativeLabel: 'English',
    englishName: 'English',
    dir: 'ltr',
  },
  {
    value: 'ar',
    nativeLabel: 'العربية',
    englishName: 'Arabic',
    dir: 'rtl',
  },
  {
    value: 'so',
    nativeLabel: 'Soomaali',
    englishName: 'Somali',
    dir: 'ltr',
  },
];

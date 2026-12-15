// Language codes
export type LanguageCode = 
  | 'en' 
  | 'ar' 
  | 'zh' 
  | 'fr' 
  | 'de' 
  | 'ja' 
  | 'ko' 
  | 'ru' 
  | 'es' 
  | 'pt' 
  | 'it' 
  | 'nl' 
  | 'vi' 
  | 'tr' 
  | 'pl' 
  | 'th';

// Default language
export const DEFAULT_LANGUAGE: LanguageCode = 'en';

// Available languages
export const AVAILABLE_LANGUAGES: LanguageCode[] = [
  'en', 'ar', 'zh', 'fr', 'de', 'ja', 'ko', 'ru', 'es', 'pt', 'it', 'nl', 'vi', 'tr', 'pl', 'th'
];

// Translation resources (placeholder - will be filled with actual translation files)
export type TranslationResource = Record<string, string>;

export const translationResources: Record<LanguageCode, TranslationResource> = {
  // English as the base language
  en: {
    // Core interface text
    appName: 'SPIME',
    welcome: 'Welcome to SPIME',
    logout: 'Logout',
    login: 'Login',
    register: 'Register',
    
    // Common actions
    send: 'Send',
    cancel: 'Cancel',
    save: 'Save',
    delete: 'Delete',
    edit: 'Edit',
    reply: 'Reply',
    quote: 'Quote',
    
    // Messaging
    newMessage: 'New message',
    noMessages: 'No messages',
    typing: 'Typing...',
    online: 'Online',
    offline: 'Offline',
    
    // Settings
    settings: 'Settings',
    theme: 'Theme',
    notifications: 'Notifications',
    privacy: 'Privacy',
    appearance: 'Appearance',
    
    // Errors
    error: 'Error',
    somethingWentWrong: 'Something went wrong',
    tryAgain: 'Try again',
    
    // Empty states
    noConversations: 'No conversations',
    noMessagesFound: 'No messages found',
    noUsersFound: 'No users found',
  },
  
  // Arabic (placeholder - right-to-left support)
  ar: {
    appName: 'SPIME',
    welcome: 'أهلاً بك في SPIME',
    logout: 'تسجيل الخروج',
    login: 'تسجيل الدخول',
    register: 'تسجيل حساب جديد',
  },
  
  // Chinese (simplified)
  zh: {
    appName: 'SPIME',
    welcome: '欢迎使用 SPIME',
    logout: '登出',
    login: '登录',
    register: '注册',
  },
  
  // French
  fr: {
    appName: 'SPIME',
    welcome: 'Bienvenue sur SPIME',
    logout: 'Déconnexion',
    login: 'Connexion',
    register: 'Inscription',
  },
  
  // German
  de: {
    appName: 'SPIME',
    welcome: 'Willkommen bei SPIME',
    logout: 'Abmelden',
    login: 'Anmeldung',
    register: 'Registrierung',
  },
  
  // Japanese
  ja: {
    appName: 'SPIME',
    welcome: 'SPIMEへようこそ',
    logout: 'ログアウト',
    login: 'ログイン',
    register: '登録',
  },
  
  // Korean
  ko: {
    appName: 'SPIME',
    welcome: 'SPIME에 오신 것을 환영합니다',
    logout: '로그아웃',
    login: '로그인',
    register: '등록',
  },
  
  // Russian
  ru: {
    appName: 'SPIME',
    welcome: 'Добро пожаловать в SPIME',
    logout: 'Выйти',
    login: 'Войти',
    register: 'Регистрация',
  },
  
  // Spanish
  es: {
    appName: 'SPIME',
    welcome: 'Bienvenido a SPIME',
    logout: 'Cerrar sesión',
    login: 'Iniciar sesión',
    register: 'Registro',
  },
  
  // Portuguese
  pt: {
    appName: 'SPIME',
    welcome: 'Seja bem-vindo ao SPIME',
    logout: 'Sair',
    login: 'Login',
    register: 'Registro',
  },
  
  // Italian
  it: {
    appName: 'SPIME',
    welcome: 'Benvenuto su SPIME',
    logout: 'Disconnetti',
    login: 'Login',
    register: 'Registrazione',
  },
  
  // Dutch
  nl: {
    appName: 'SPIME',
    welcome: 'Welkom bij SPIME',
    logout: 'Uitmelden',
    login: 'Inloggen',
    register: 'Registreren',
  },
  
  // Vietnamese
  vi: {
    appName: 'SPIME',
    welcome: 'Chào bạn đến với SPIME',
    logout: 'Thoát',
    login: 'Đăng nhập',
    register: 'Đăng ký',
  },
  
  // Turkish
  tr: {
    appName: 'SPIME',
    welcome: 'SPIME\'e hoş geldiniz',
    logout: 'Çıkış',
    login: 'Giriş',
    register: 'Kayıt',
  },
  
  // Polish
  pl: {
    appName: 'SPIME',
    welcome: 'Witaj w SPIME',
    logout: 'Wyloguj się',
    login: 'Zaloguj się',
    register: 'Rejestracja',
  },
  
  // Thai
  th: {
    appName: 'SPIME',
    welcome: 'ยินดีต้อนรับสู่ SPIME',
    logout: 'ออกจากระบบ',
    login: 'เข้าสู่ระบบ',
    register: 'ลงทะเบียน',
  },
};

// Get user's current language from localStorage preference, falling back to browser language
export function getCurrentLanguage(): LanguageCode {
  try {
    const stored = localStorage.getItem('spime_language');
    if (stored && AVAILABLE_LANGUAGES.includes(stored as LanguageCode)) {
      return stored as LanguageCode;
    }
  } catch {
    // Ignore errors
  }
  // Fall back to browser language
  const browserLang = navigator.language?.split('-')[0] as LanguageCode | undefined;
  if (AVAILABLE_LANGUAGES.includes(browserLang ?? 'en')) {
    return browserLang ?? 'en';
  }
  return DEFAULT_LANGUAGE;
}

// Set user's language preference (persisted to storage)
export function setPreferredLanguage(languageCode: LanguageCode): void {
  // In a real implementation, this would persist to AsyncStorage or localStorage
  console.log(`Language preference set to: ${languageCode}`);
}

// Format date for the given language
export function formatDate(date: Date, languageCode: LanguageCode = DEFAULT_LANGUAGE): string {
  // In a real implementation, use Intl.DateTimeFormat with the language locale
  const options: Intl.DateTimeFormatOptions = {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  };
  return new Intl.DateTimeFormat(languageCode === 'en' ? 'en-US' : languageCode, options).format(date);
}

// Format number for the given language
export function formatNumber(
  number: number, 
  languageCode: LanguageCode = DEFAULT_LANGUAGE
): string {
  return new Intl.NumberFormat(languageCode === 'en' ? 'en-US' : languageCode).format(number);
}

// Format currency for the given language
export function formatCurrency(
  amount: number, 
  currencyCode: string = 'USD',
  languageCode: LanguageCode = DEFAULT_LANGUAGE
): string {
  return new Intl.NumberFormat(languageCode === 'en' ? 'en-US' : languageCode, {
    style: 'currency',
    currency: currencyCode,
  }).format(amount);
}

// Pluralize based on count and language
export function pluralize(
  count: number,
  singular: string,
  plural: string,
  languageCode: LanguageCode = DEFAULT_LANGUAGE
): string {
  // English plural rules
  if (languageCode === 'en') {
    return count === 1 ? singular : plural;
  }
  
  // For other languages, use the singular form as default
  // In a real implementation, use proper plural rules per language
  return count === 1 ? singular : plural;
}

// Direction support - check if language is right-to-left
export function isRtlLanguage(languageCode: LanguageCode): boolean {
  const rtlLanguages = ['ar', 'he', 'fa', 'ur'];
  return rtlLanguages.includes(languageCode);
}
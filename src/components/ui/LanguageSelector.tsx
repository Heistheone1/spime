import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { LanguageCode, getCurrentLanguage, setPreferredLanguage, isRtlLanguage, pluralize, formatDate, formatNumber } from '../../lib/i18n';

export const AVAILABLE_LANGUAGES: LanguageCode[] = [
  'en', 'ar', 'zh', 'fr', 'de', 'ja', 'ko', 'ru', 'es', 'pt', 'it', 'nl', 'vi', 'tr', 'pl', 'th'
];

// Language names for display
const languageNames: Record<LanguageCode, string> = {
  en: 'English',
  ar: 'العربية',
  zh: '中文',
  fr: 'Français',
  de: 'Deutsch',
  ja: '日本語',
  ko: '한국어',
  ru: 'Русский',
  es: 'Español',
  pt: 'Português',
  it: 'Italiano',
  nl: 'Nederlands',
  vi: 'Tiếng Việt',
  tr: 'Türkçe',
  pl: 'Polski',
  th: 'ไทย'
};

export const LanguageSelector: React.FC<{initialLanguage?: LanguageCode}> = ({
  initialLanguage,
}) => {
  const { user } = useAuth();
  const [language, setLanguage] = useState<LanguageCode>(() => {
    // Check stored preference first, then fall back to browser language
    const stored = localStorage.getItem('spime_language');
    if (stored && AVAILABLE_LANGUAGES.includes(stored as LanguageCode)) {
      return stored as LanguageCode;
    }
    return getCurrentLanguage();
  });

  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    setPreferredLanguage(language);
  }, [language]);

  const handleLanguageClick = () => {
    setShowModal(true);
  };

  return (
    <div style={styles.container}>
      <div style={styles.header}>
        <span style={styles.headerTitle}>{languageNames[language] || 'English'}</span>
        <span style={styles.languageArrow} onClick={handleLanguageClick}>▼</span>
      </div>

      {/* Language selection modal */}
      <div style={styles.modalBackground}>
        <div style={styles.modalContent}>
          <div style={styles.modalHeader}>
            <span style={styles.modalHeaderTitle}>{languageNames[language] || 'English'}</span>
            <span style={styles.closeButton} onClick={() => setShowModal(false)}>&times;</span>
          </div>

          <div style={styles.modalBody}>
            {AVAILABLE_LANGUAGES.map((lang) => (
              <div
                key={lang}
                style={styles.languageItem}
                onClick={() => {
                  setLanguage(lang);
                  setShowModal(false);
                }}
              >
                <span style={styles.languageItemLeft}>
                  {isRtlLanguage(lang) ? (
                    <span style={styles.languageItemTextRtl}>{languageNames[lang]}</span>
                  ) : (
                    <span style={styles.languageItemText}>{languageNames[lang]}</span>
                  )}
                </span>
                <span style={styles.languageItemRight}>
                  {language === lang ? (
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M5 3h14v2H5V3zm7 4h5v14H12V7zm7 11h2v5H19v-5z"/>
                    </svg>
                  ) : null}
                </span>
              </div>
            ))}
          </div>

          <div style={styles.modalFooter}>
            <span style={styles.cancelButton} onClick={() => setShowModal(false)}>
              {languageNames['en'] === language ? 'Cancel' : 'Cancel'}
            </span>
            <span
              onClick={() => {
                setPreferredLanguage(language);
                setShowModal(false);
              }}
              style={styles.applyButton}
            >
              {languageNames['en'] === language ? 'Apply' : 'Apply'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

const styles = {
  container: {
    backgroundColor: '#F6F6FA',
  },
  header: {
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E5E5',
    backgroundColor: '#FFFFFF',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#1A1A2E',
  },
  languageArrow: {
    marginLeft: 8,
    cursor: 'pointer',
  },
  modalBackground: {
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  modalContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    marginTop: -150,
    paddingBottom: 20,
  },
  modalHeader: {
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E5E5',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  modalHeaderTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#1A1A2E',
  },
  closeButton: {
    padding: 8,
  },
  modalBody: {
    padding: 20,
  },
  languageItem: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F0F0F5',
  },
  languageItemLeft: {
    flex: 1,
  },
  languageItemText: {
    fontSize: 16,
    color: '#1A1A2E',
  },
  languageItemTextRtl: {
    fontSize: 16,
    color: '#1A1A2E',
    direction: 'rtl' as const,
    textAlign: 'right' as const,
  },
  languageItemRight: {
    width: 30,
    flexShrink: 1,
  },
  modalFooter: {
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: '#E5E5E5',
    display: 'flex',
    justifyContent: 'flex-end',
  },
  cancelButton: {
    padding: 8,
    marginRight: 10,
  },
  cancelText: {
    color: '#6B728B',
    fontSize: 14,
  },
  applyButton: {
    padding: 8,
    marginLeft: 10,
    backgroundColor: '#8B5CF6',
    borderRadius: 6,
  },
  applyText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '500',
  },
};
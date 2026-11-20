import { useCallback } from 'react';
import { useAppStore } from '../stores/appStore';
import { translate, type MessageKey, type TranslateVars } from './core';

/** Translator bound to the current UI locale; re-renders the caller on locale change. */
export function useT(): (key: MessageKey, vars?: TranslateVars) => string {
  const locale = useAppStore((s) => s.locale);
  return useCallback((key: MessageKey, vars?: TranslateVars) => translate(locale, key, vars), [locale]);
}

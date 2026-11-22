import { describe, expect, it } from 'vitest';
import { en } from '../i18n/locales/en';
import { es } from '../i18n/locales/es';
import { fr } from '../i18n/locales/fr';
import { ja } from '../i18n/locales/ja';
import { zhCN } from '../i18n/locales/zh-CN';
import { zhTW } from '../i18n/locales/zh-TW';
import { normalizeLocale, translate } from '../i18n/core';

const placeholders = (value: string) =>
  [...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('i18n dictionaries', () => {
  const others = { es, fr, ja, zhCN, zhTW };

  it('cover every English key and keep the same placeholders', () => {
    for (const [name, dict] of Object.entries(others)) {
      for (const key of Object.keys(en) as Array<keyof typeof en>) {
        const value = dict[key];
        expect(value, `${name} is missing ${key}`).toBeTruthy();
        expect(placeholders(value), `${name} placeholders differ for ${key}`).toEqual(
          placeholders(en[key]),
        );
      }
    }
  });

  it('translates the queue and interrupt controls', () => {
    expect(en['composer.queueSend']).toBeTruthy();
    expect(en['composer.interruptSend']).toBeTruthy();
    expect(en['composer.queueTray']).toBeTruthy();
    expect(en['composer.queueClear']).toBeTruthy();
    expect(en['composer.queueRemove']).toBeTruthy();
    expect(en['chat.interrupted']).toBeTruthy();
  });

  it('invites a correction while an approval is pending', () => {
    expect(en['composer.placeholderPermission']).toMatch(/correction/i);
    expect(en['composer.placeholderPermission']).toMatch(/interrupt/i);
  });

  it('normalizes browser language tags', () => {
    expect(normalizeLocale('zh-TW')).toBe('zh-TW');
    expect(normalizeLocale('zh-Hant-HK')).toBe('zh-TW');
    expect(normalizeLocale('zh-Hans-CN')).toBe('zh-CN');
    expect(normalizeLocale('es-MX')).toBe('es');
    expect(normalizeLocale('ja-JP')).toBe('ja');
    expect(normalizeLocale('fr-CA')).toBe('fr');
    expect(normalizeLocale('de-DE')).toBeNull();
  });

  it('interpolates variables and falls back to English', () => {
    expect(translate('ja', 'chat.activityTools', { count: 3 })).toBe('ツール呼び出し 3 件');
    expect(translate('fr', 'sidebar.dirsCount', { count: 2 })).toBe('+2 dossiers');
  });
});

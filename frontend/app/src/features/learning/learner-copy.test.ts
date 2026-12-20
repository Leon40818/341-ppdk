import { describe, expect, it } from 'vitest';
import { learnerCopy, resolveBundleLocale, resolveLearnerLocale } from './learner-copy';

describe('learner-copy (lazy LearnerArea dictionary)', () => {
  it('defaults unknown and English locales to en without altering English copy', () => {
    expect(resolveLearnerLocale(undefined)).toBe('en');
    expect(resolveLearnerLocale('en')).toBe('en');
    expect(resolveLearnerLocale('fr')).toBe('en');
    expect(resolveBundleLocale({ settings: {} }, undefined)).toBe('en');
    expect(resolveBundleLocale({ settings: { language: 'ms' } }, 'en')).toBe('ms');
    expect(resolveBundleLocale({ settings: { language: 'en' } }, 'ms')).toBe('en');

    const en = learnerCopy('en');
    expect(en.lang).toBeUndefined();
    expect(en.stage.correct).toBe("That's right");
    expect(en.attempt.tryAgain).toBe('Try again');
    expect(en.attempt.continueLabel).toBe('Continue');
    expect(en.supports.help).toBe('Help');
  });

  it('switches to Bahasa Melayu copy and lang="ms" when activity.locale === "ms"', () => {
    expect(resolveLearnerLocale('ms')).toBe('ms');

    const ms = learnerCopy('ms');
    expect(ms.lang).toBe('ms');
    expect(ms.stage.correct).toBe('Betul!');
    expect(ms.attempt.tryAgain).toBe('Cuba lagi');
    expect(ms.attempt.continueLabel).toBe('Teruskan');
    expect(ms.supports.help).toBe('Minta bantuan');
    expect(ms.attempt.questionProgress(2, 4)).toBe('Soalan 2 daripada 4');
    expect(ms.stage.hintBody('Minum air')).toBe('Cari Minum air.');
  });
});

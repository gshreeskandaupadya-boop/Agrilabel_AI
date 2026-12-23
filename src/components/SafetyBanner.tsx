import React from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage, MANDATORY_SAFETY_BANNER } from '../../shared/types';

interface SafetyBannerProps {
  languageCode: DisplayLanguage;
}

export const SafetyBanner: React.FC<SafetyBannerProps> = ({ languageCode }) => {
  const suffix =
    languageCode !== 'en' ? ` | ${getPhrase('mandatory_safety_warning', languageCode)}` : '';

  return (
    <div className="agri-safety-sticky" role="alert">
      ⚠️ SAFETY FIRST — {MANDATORY_SAFETY_BANNER}
      {suffix}
    </div>
  );
};

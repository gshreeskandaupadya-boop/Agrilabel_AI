import React from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage } from '../../shared/types';
import { HazardIcon } from './Icons';

interface SafetyBannerProps {
  languageCode: DisplayLanguage;
}

/**
 * The English safety line is always shown verbatim on every screen.
 * When Hindi or Kannada is selected, that language's line is shown in
 * addition (never instead). Both lines come from the existing
 * `mandatory_safety_warning` phrase — there is no separate
 * `safety_banner` phrase key, and no screen may ever render a raw
 * phrase key.
 */
export const SafetyBanner: React.FC<SafetyBannerProps> = ({ languageCode }) => {
  return (
    <div className="safety-banner" role="alert" aria-live="polite">
      <HazardIcon size={18} />
      <span style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem', textAlign: 'center' }}>
        <span>{getPhrase('mandatory_safety_warning', 'en')}</span>
        {languageCode !== 'en' && (
          <span>{getPhrase('mandatory_safety_warning', languageCode)}</span>
        )}
      </span>
    </div>
  );
};

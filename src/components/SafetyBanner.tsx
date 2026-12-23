import React from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage } from '../../shared/types';
import { HazardIcon } from './Icons';

interface SafetyBannerProps {
  languageCode: DisplayLanguage;
}

export const SafetyBanner: React.FC<SafetyBannerProps> = ({ languageCode }) => {
  return (
    <div className="safety-banner" role="alert" aria-live="polite">
      <HazardIcon size={18} />
      <span>{getPhrase('safety_banner', languageCode)}</span>
    </div>
  );
};

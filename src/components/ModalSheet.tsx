import React, { useEffect } from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage } from '../../shared/types';
import { CloseIcon } from './Icons';

interface ModalSheetProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  ariaLabel?: string;
  languageCode?: DisplayLanguage;
}

/**
 * Centered dialog on desktop (>700px), bottom sheet on mobile (<=700px).
 * Closes on Escape key, backdrop click, or the 44px Close button.
 */
export const ModalSheet: React.FC<ModalSheetProps> = ({
  title,
  onClose,
  children,
  ariaLabel,
  languageCode = 'en',
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel || title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card modal-card-fixed">
        <div className="modal-fixed-head">
        <div className="modal-head">
          <h2>{title}</h2>
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label={getPhrase('common_close', languageCode)}
          >
            <CloseIcon size={19} />
          </button>
        </div>
        </div>
        <div className="modal-scroll-body">{children}</div>
      </div>
    </div>
  );
};

import React from 'react';
import { FieldStatus } from '../../shared/types';
import { friendlyStatus, statusChipClass } from '../utils/resultPresentation';
import { CheckCircleIcon, HazardIcon, MinusCircleIcon, XCircleIcon } from './Icons';

interface StatusChipProps {
  status: FieldStatus;
  labelOverride?: string;
}

/** Always pairs an icon with plain words. Never uses green. */
export const StatusChip: React.FC<StatusChipProps> = ({ status, labelOverride }) => {
  if (status === FieldStatus.NOT_APPLICABLE) return null;

  let icon: React.ReactNode;
  switch (status) {
    case FieldStatus.CONFLICT:
    case FieldStatus.AMBIGUOUS:
      icon = <HazardIcon size={14} />;
      break;
    case FieldStatus.UNREADABLE:
      icon = <XCircleIcon size={14} />;
      break;
    case FieldStatus.READ_OK:
      icon = <CheckCircleIcon size={14} />;
      break;
    case FieldStatus.NOT_DETECTED:
    default:
      icon = <MinusCircleIcon size={14} />;
      break;
  }

  return (
    <span className={statusChipClass(status)}>
      {icon}
      <span>{labelOverride || friendlyStatus(status)}</span>
    </span>
  );
};

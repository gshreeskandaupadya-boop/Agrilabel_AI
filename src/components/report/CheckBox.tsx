import React from 'react';
import { getPhrase } from '../../../shared/phrases';
import { DisplayLanguage, ExtractedField, FieldStatus } from '../../../shared/types';
import { FieldCardData } from '../../utils/fieldCards';
import { friendlyStatus } from '../../utils/resultPresentation';
import { HazardIcon } from '../Icons';
import { StatusChip } from '../StatusChip';

interface CheckBoxProps {
  checkFields: ExtractedField[];
  cardsByName: Map<string, FieldCardData>;
  languageCode: DisplayLanguage;
  onConflictCard: (card: FieldCardData) => void;
}

/** "Check these on the bottle" attention box at the top of the report. */
export const CheckBox: React.FC<CheckBoxProps> = ({
  checkFields,
  cardsByName,
  languageCode,
  onConflictCard,
}) => {
  const p = (k: string) => getPhrase(k, languageCode);
  const fill = (k: string, vars: Record<string, string>) => {
    let out = p(k);
    for (const [kk, vv] of Object.entries(vars)) out = out.replace(`{${kk}}`, vv);
    return out;
  };

  if (!checkFields.length) return null;

  return (
    <div className="check-box">
      <div className="check-box-title">
        <HazardIcon size={18} />
        <span>
          {fill(
            checkFields.length === 1 ? 'report_check_things_one_template' : 'report_check_things_many_template',
            { count: String(checkFields.length) }
          )}
        </span>
      </div>
      {checkFields.map((f) => {
        const titleText =
          cardsByName.get(f.field_name)?.title ||
          f.field_name.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
        const statusText =
          p(`status_${f.status}`) === `status_${f.status}` ? friendlyStatus(f.status) : p(`status_${f.status}`);
        return (
          <button
            key={f.field_name}
            type="button"
            className="check-item"
            onClick={() => {
              if (f.status === FieldStatus.CONFLICT) {
                const c = cardsByName.get(f.field_name);
                if (c) onConflictCard(c);
              } else {
                document.getElementById(`field-${f.field_name}`)?.scrollIntoView({ behavior: 'smooth' });
              }
            }}
          >
            <span>
              <strong>{titleText}:</strong> {statusText}
            </span>
            <StatusChip status={f.status} languageCode={languageCode} />
          </button>
        );
      })}
    </div>
  );
};

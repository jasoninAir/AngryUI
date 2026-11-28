import { useT } from '../../i18n';
import { OutlineTree } from './OutlineTree';

/** Content of the inspector's "Outline" tab. */
export function OutlinePanel() {
  const t = useT();
  return (
    <div className="flex h-full flex-col">
      <div className="px-1 pb-2 text-title-small font-medium text-on-surface">
        {t('outline.label')}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <OutlineTree variant="panel" followActive />
      </div>
    </div>
  );
}

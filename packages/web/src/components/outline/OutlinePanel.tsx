import { useT } from '../../i18n';
import { useAutoHideScrollbar } from '../../lib/useAutoHideScrollbar';
import { OutlineTree } from './OutlineTree';

/** Content of the inspector's "Outline" tab. */
export function OutlinePanel() {
  const t = useT();
  const treeScroll = useAutoHideScrollbar<HTMLDivElement>();
  return (
    <div className="flex h-full flex-col">
      <div className="kicker px-1 pb-1">{t('outline.label')}</div>
      <div
        className="min-h-0 flex-1 overflow-y-auto"
        data-autohide-scrollbar=""
        ref={treeScroll.ref}
        onScroll={treeScroll.onScroll}
      >
        <OutlineTree variant="panel" followActive />
      </div>
    </div>
  );
}

import { useState } from "react";
import { Eye, RefreshCw } from "lucide-react";
import type { Tag } from "../api";
import TagFilterBar from "../components/TagFilterBar";
import { IconButton } from "../components/ui";
import { useI18n } from "../i18n";

export function useFeedFilters(tags: Tag[], onChange?: () => void) {
  const [selectedTags, setSelectedTags] = useState<number[]>(() => {
    try {
      const ids = JSON.parse(sessionStorage.getItem("feedTags") ?? "[]");
      return Array.isArray(ids) ? ids.filter(Number.isInteger) : [];
    } catch { return []; }
  });
  const [showAll, setShowAll] = useState(() => sessionStorage.getItem("feedShowAll") === "1");

  const select = (next: number[]) => {
    onChange?.();
    setSelectedTags(next);
    if (next.length) sessionStorage.setItem("feedTags", JSON.stringify(next));
    else sessionStorage.removeItem("feedTags");
  };
  const toggleShowAll = () => {
    setShowAll(!showAll);
    if (!showAll) {
      onChange?.();
      sessionStorage.setItem("feedShowAll", "1");
    } else {
      sessionStorage.removeItem("feedShowAll");
      // Don't leave an invisible filter active when hiding tags again.
      const hidden = new Set(tags.filter(tag => tag.hidden_from_filters).map(tag => tag.id));
      select(selectedTags.filter(id => !hidden.has(id)));
    }
  };
  const toggleTag = (id: number) => select(selectedTags.includes(id) ? selectedTags.filter(t => t !== id) : [...selectedTags, id]);
  return { tags: showAll ? tags : tags.filter(t => !t.hidden_from_filters), selectedTags, showAll, toggleTag, clearTags: () => select([]), toggleShowAll };
}

export function FeedToolbar({ filters, refresh, refreshing, label }: {
  filters: ReturnType<typeof useFeedFilters>; refresh: () => void; refreshing: boolean; label?: string;
}) {
  const { t } = useI18n();
  const { tags, selectedTags, toggleTag, clearTags, toggleShowAll, showAll } = filters;
  return <div className="toolbar">
    <TagFilterBar tags={tags} selected={selectedTags} onToggle={toggleTag} onClearAll={clearTags} suffix={
      <button className={`chip${showAll ? " active" : ""}`} onClick={toggleShowAll} title={t("showAll")} aria-pressed={showAll}>
        <Eye size={13} />{t("showAll")}
      </button>
    } />
    <div className="toolbar-right">
      <IconButton label={label ?? t("checkForUploads")} icon={<RefreshCw className={refreshing ? "spin" : undefined} />} onClick={refresh} disabled={refreshing} />
    </div>
  </div>;
}
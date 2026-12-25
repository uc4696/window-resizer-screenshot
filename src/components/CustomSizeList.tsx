import { Icon } from "~components/Icon"
import { useI18n } from "~lib/i18n/useI18n"
import { formatOffset } from "~lib/offset"
import { exceedsDisplay } from "~lib/placement"
import type { CustomSize, DisplayBounds, SizeMode } from "~lib/types"

/** 閉じているときに見せる件数。これより多い分は「ほか N 件を表示」で開く。 */
const COLLAPSED_COUNT = 4

interface CustomSizeListProps {
  mode: SizeMode
  customSizes: CustomSize[]
  /** 今の基準での実際のサイズ。同じサイズの行を強調する。 */
  currentSize: DisplayBounds
  /** ディスプレイのサイズ。別のモニターや同期で登録した、超えるサイズは押せない。 */
  display: DisplayBounds
  frame: DisplayBounds
  editingId: string | null
  formOpen: boolean
  /** 各サイズに編集・削除のボタンを出しているか（見出しの鉛筆で切り替える）。 */
  managing: boolean
  /** 5 件目からも見せているか。 */
  expanded: boolean
  onToggleForm: () => void
  onToggleManaging: () => void
  onToggleExpanded: () => void
  onApply: (size: CustomSize) => void
  onEdit: (size: CustomSize) => void
  onRemove: (id: string) => void
}

/**
 * カスタムサイズの見出しと一覧（適用・編集・削除）。
 * 見出しの右の ＋ で追加のフォームを開閉するので、登録が0件でも見出しは出す。
 * 2 列で名前だけを出し、サイズとオフセットはツールチップに出す。
 */
export function CustomSizeList({
  mode,
  customSizes,
  currentSize,
  display,
  frame,
  editingId,
  formOpen,
  managing,
  expanded,
  onToggleForm,
  onToggleManaging,
  onToggleExpanded,
  onApply,
  onEdit,
  onRemove
}: CustomSizeListProps) {
  const { t } = useI18n()
  const filtered = customSizes.filter((s) => s.mode === mode)
  const hiddenCount = filtered.length - COLLAPSED_COUNT
  const visible = expanded ? filtered : filtered.slice(0, COLLAPSED_COUNT)
  const manageLabel = managing ? t("customManageClose") : t("customManageOpen")
  const toggleLabel = formOpen ? t("customToggleClose") : t("customToggleOpen")

  return (
    <div className="custom-size-section">
      <div className="section-header">
        <p className="section-title">
          <Icon name="adjustments-horizontal" size={14} />
          <span>{t("customSizes")}</span>
        </p>
        <div className="custom-size-tools">
          {filtered.length > 0 && (
            <button
              type="button"
              className={`custom-size-toggle custom-size-manage ${managing ? "active" : ""}`}
              title={manageLabel}
              aria-label={manageLabel}
              aria-pressed={managing}
              onClick={onToggleManaging}
            >
              <Icon name="pencil" size={14} />
            </button>
          )}
          <button
            type="button"
            className="custom-size-toggle custom-size-add"
            title={toggleLabel}
            aria-label={toggleLabel}
            aria-expanded={formOpen}
            onClick={onToggleForm}
          >
            <Icon name={formOpen ? "x" : "plus"} size={14} />
          </button>
        </div>
      </div>
      {filtered.length > 0 && (
        <div className="custom-size-list">
          {visible.map((size) => {
            const offW = size.offsetWidth ?? 0
            const offH = size.offsetHeight ?? 0
            const hasOffset =
              size.mode === "window" &&
              (size.offsetWidth !== undefined || size.offsetHeight !== undefined)
            const isCurrent =
              size.width + offW === currentSize.width &&
              size.height + offH === currentSize.height
            const isViewport = mode === "viewport"
            const over = exceedsDisplay(size, display, isViewport ? frame : undefined)
            const title = [
              `${size.label} (${size.width} x ${size.height})`,
              hasOffset ? `${t("offsetBadge")}: ${formatOffset(offW, offH)}` : null,
              over
                ? t(isViewport ? "viewportOverDisplay" : "sizeOverDisplay", {
                    ...display
                  })
                : null
            ]
              .filter(Boolean)
              .join("\n")
            return (
              <div
                className={`custom-size-row ${editingId === size.id ? "is-editing" : ""}`}
                key={size.id}
              >
                <button
                  className={`custom-size-apply ${isCurrent ? "is-current" : ""}`}
                  aria-current={isCurrent ? "true" : undefined}
                  disabled={over}
                  onClick={() => onApply(size)}
                  title={title}
                >
                  {size.label}
                </button>
                {managing && (
                  <>
                    <button
                      className="custom-size-edit"
                      aria-label={t("edit")}
                      title={t("edit")}
                      onClick={() => onEdit(size)}
                    >
                      <Icon name="pencil" size={13} />
                    </button>
                    <button
                      className="custom-size-remove"
                      aria-label={t("delete")}
                      title={t("delete")}
                      onClick={() => onRemove(size.id)}
                    >
                      <Icon name="x" size={13} />
                    </button>
                  </>
                )}
              </div>
            )
          })}
        </div>
      )}
      {hiddenCount > 0 && (
        <button
          type="button"
          className="custom-size-more"
          aria-expanded={expanded}
          onClick={onToggleExpanded}
        >
          {expanded ? t("customShowLess") : t("customShowMore", { n: hiddenCount })}
        </button>
      )}
    </div>
  )
}

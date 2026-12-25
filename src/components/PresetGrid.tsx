import { useI18n } from "~lib/i18n/useI18n"
import { formatOffset } from "~lib/offset"
import { exceedsDisplay } from "~lib/placement"
import type {
  DisplayBounds,
  PresetGroup,
  PresetModeOffsets,
  SizeMode,
  SizePreset
} from "~lib/types"

interface PresetGridProps {
  groups: PresetGroup[]
  offsets: Record<string, PresetModeOffsets>
  /** 現在選択中のモード。このモード用のオフセットだけをバッジ表示する。 */
  mode: SizeMode
  /** 今の基準での実際のサイズ。同じサイズのプリセットを強調する。 */
  currentSize: DisplayBounds
  /** ディスプレイのサイズ。超えるプリセットは押せない。 */
  display: DisplayBounds
  frame: DisplayBounds
  onSelect: (preset: SizePreset) => void
  disabled?: boolean
}

/** プリセットのアイコン。どの比率も同じ大きさの面に、短い名前（720p など）を書く。 */
function PresetScreen({ text }: { text: string }) {
  return (
    <svg className="preset-screen" width="100%" height={28} aria-hidden="true">
      <rect width="100%" height="100%" />
      <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central">
        {text}
      </text>
    </svg>
  )
}

export function PresetGrid({
  groups,
  offsets,
  mode,
  currentSize,
  display,
  frame,
  onSelect,
  disabled
}: PresetGridProps) {
  const { t } = useI18n()
  return (
    <div className="preset-groups">
      {groups.map((group) => {
        return (
          <div
            key={group.id}
            className="preset-group"
            role="group"
            aria-label={t(group.labelKey)}
          >
            <span className="preset-group-label" title={t(group.labelKey)}>
              {group.short}
            </span>
            <div className="preset-grid">
              {group.presets.map((preset) => {
                const offset = offsets[preset.id]?.[mode]
                const offsetText =
                  offset &&
                  `${t("offsetBadge")}: ${formatOffset(offset.offsetWidth, offset.offsetHeight)}`
                const isCurrent =
                  preset.width + (offset?.offsetWidth ?? 0) === currentSize.width &&
                  preset.height + (offset?.offsetHeight ?? 0) === currentSize.height
                const isViewport = mode === "viewport"
                const over = exceedsDisplay(
                  preset,
                  display,
                  isViewport ? frame : undefined
                )
                const title = [
                  preset.label,
                  offsetText,
                  over
                    ? t(isViewport ? "viewportOverDisplay" : "sizeOverDisplay", {
                        ...display
                      })
                    : null
                ]
                  .filter(Boolean)
                  .join("\n")
                return (
                  <button
                    key={preset.id}
                    className={`preset-button ${isCurrent ? "is-current" : ""}`}
                    aria-current={isCurrent ? "true" : undefined}
                    data-size={`${preset.width}x${preset.height}`}
                    disabled={disabled || over}
                    onClick={() => onSelect(preset)}
                    title={title}
                    aria-label={title}
                  >
                    <PresetScreen text={preset.short ?? preset.label} />
                    {/* 補正の値はツールチップに出し、ここでは補正があることだけを示す */}
                    {offset && <span className="preset-offset-badge" />}
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

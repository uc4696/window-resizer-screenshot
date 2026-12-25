import { useEffect, useState } from "react"

import { CaptureSection } from "~components/CaptureSection"
import { CustomSizeList } from "~components/CustomSizeList"
import { CustomSizeManager } from "~components/CustomSizeManager"
import { Icon } from "~components/Icon"
import { PresetGrid } from "~components/PresetGrid"
import { ReviewPrompt } from "~components/ReviewPrompt"
import { ShareMenu } from "~components/ShareButton"
import { SupportBanner } from "~components/SupportLink"
import { PRESET_GROUPS } from "~lib/constants"
import { I18nProvider, useI18n } from "~lib/i18n/useI18n"
import { resolveCurrentSize } from "~lib/placement"
import {
  getCurrentDisplayBounds,
  getCurrentViewportSize,
  getCurrentWindowSize,
  getCurrentWindowState,
  getWindowFrame,
  resizeViewport,
  resizeWindow
} from "~lib/resize"
import { markReviewPromptOnUse } from "~lib/review-prompt"
import { initTheme } from "~lib/theme"
import {
  addCustomSize,
  getCustomSizes,
  getPresetOffsets,
  getSizeMode,
  removeCustomSize,
  setSizeMode
} from "~lib/storage"
import type {
  CustomSize,
  DisplayBounds,
  PresetModeOffsets,
  SizeMode,
  SizePreset
} from "~lib/types"

import "./style.css"

initTheme()

/** 今のサイズの数字。× だけ細く小さくして、数字を読みやすくする。 */
function SizeValue({ size }: { size: DisplayBounds }) {
  // 読み取れないときは 0 になるので、壊れて見えないように — を出す
  if (size.width === 0) {
    return (
      <span className="size-value">
        —<span className="size-times">×</span>—
      </span>
    )
  }
  return (
    <span className="size-value">
      {size.width}
      <span className="size-times">×</span>
      {size.height}
    </span>
  )
}

/** 基準のボタンのツールチップ。見た目では省いている今のサイズの説明も入れる。 */
function modeTitle(description: string, sizeLabel: string, size: DisplayBounds): string {
  if (size.width === 0) return description
  return `${description}\n${sizeLabel}: ${size.width} x ${size.height}`
}

function PopupContent() {
  const { t } = useI18n()
  const [mode, setMode] = useState<SizeMode>("window")
  const [windowSize, setWindowSize] = useState<DisplayBounds>({ width: 0, height: 0 })
  const [viewportSize, setViewportSize] = useState<DisplayBounds>({ width: 0, height: 0 })
  const [display, setDisplay] = useState<DisplayBounds>({ width: 0, height: 0 })
  const [frame, setFrame] = useState<DisplayBounds>({ width: 0, height: 0 })
  const [windowState, setWindowState] = useState<string | undefined>(undefined)
  const [customSizes, setCustomSizes] = useState<CustomSize[]>([])
  const [presetOffsets, setPresetOffsets] = useState<Record<string, PresetModeOffsets>>(
    {}
  )
  const [status, setStatusText] = useState<string | null>(null)
  /** 見せずに読み上げだけにするメッセージか（リサイズの成功）。 */
  const [statusQuiet, setStatusQuiet] = useState(false)
  const [busy, setBusy] = useState(false)
  const [customSizeOpen, setCustomSizeOpen] = useState(false)
  /** カスタムサイズの編集・削除のボタンを出しているか。 */
  const [managingCustomSizes, setManagingCustomSizes] = useState(false)
  /** カスタムサイズの 5 件目からも見せているか。 */
  const [customSizesExpanded, setCustomSizesExpanded] = useState(false)
  const [editingCustomSizeId, setEditingCustomSizeId] = useState<string | null>(null)

  function setStatus(text: string | null, quiet = false) {
    setStatusText(text)
    setStatusQuiet(quiet)
  }

  async function refreshSizes() {
    const [w, v, state] = await Promise.all([
      getCurrentWindowSize(),
      getCurrentViewportSize(),
      getCurrentWindowState()
    ])
    setWindowSize(w)
    setViewportSize(v)
    setWindowState(state)
  }

  useEffect(() => {
    Promise.all([
      getCurrentWindowSize(),
      getCurrentViewportSize(),
      getCurrentWindowState()
    ]).then(([w, v, state]) => {
      setWindowSize(w)
      setViewportSize(v)
      setWindowState(state)
    })
    getCurrentDisplayBounds().then(setDisplay)
    getWindowFrame().then(setFrame)
    getCustomSizes().then(setCustomSizes)
    getPresetOffsets().then(setPresetOffsets)
    // 最後に選択したサイズ基準を復元する
    getSizeMode().then(setMode)
  }, [])

  /** サイズ基準を切り替え、次回のポップアップ表示でも復元できるよう保存する。 */
  function changeMode(next: SizeMode) {
    setMode(next)
    setEditingCustomSizeId(null)
    setManagingCustomSizes(false)
    void setSizeMode(next)
  }

  async function applySize(preset: SizePreset | CustomSize) {
    setBusy(true)
    setStatus(null)
    try {
      const custom = "mode" in preset ? (preset as CustomSize) : undefined
      const presetOffset = !custom ? presetOffsets[preset.id]?.[mode] : undefined
      const offW = custom?.offsetWidth ?? presetOffset?.offsetWidth ?? 0
      const offH = custom?.offsetHeight ?? presetOffset?.offsetHeight ?? 0

      if (mode === "window") {
        await resizeWindow(preset.width, preset.height, offW, offH)
      } else {
        await resizeViewport(preset.width + offW, preset.height + offH)
      }
      await refreshSizes()
      setStatus(t("statusResized", { width: preset.width, height: preset.height }), true)
      // 評価のお願いは、インストールから日がたってからの成功のときに印を付ける（次に開いたときに出す）
      void markReviewPromptOnUse().catch((error) =>
        console.warn("[review-prompt]", error)
      )
    } catch (e) {
      setStatus(t("statusError", { message: e instanceof Error ? e.message : String(e) }))
    } finally {
      setBusy(false)
    }
  }

  async function handleAddCustomSize(size: CustomSize) {
    // 足したサイズが「ほか N 件」に隠れないように開く
    if (!customSizes.some((s) => s.id === size.id)) setCustomSizesExpanded(true)
    const list = await addCustomSize(size)
    setCustomSizes(list)
    setEditingCustomSizeId(null)
  }

  async function handleRemoveCustomSize(id: string) {
    if (editingCustomSizeId === id) {
      setEditingCustomSizeId(null)
    }
    const list = await removeCustomSize(id)
    setCustomSizes(list)
    // 全部消したら終える（次に足したときに、編集・削除のボタンが出たままにならないように）
    if (!list.some((s) => s.mode === mode)) setManagingCustomSizes(false)
  }

  /** ペンアイコン押下時：カスタムサイズ設定のアコーディオンを開いてから編集状態にする。 */
  function handleEditCustomSize(size: CustomSize) {
    setCustomSizeOpen(true)
    setEditingCustomSizeId(size.id)
  }

  /** ラベルの右の ＋ でフォームを開閉する。閉じるときは編集も取りやめる。 */
  function toggleCustomForm() {
    if (customSizeOpen) setEditingCustomSizeId(null)
    setCustomSizeOpen(!customSizeOpen)
  }

  /** 見出しの鉛筆で編集・削除のボタンを出し入れする。しまうときは編集中のフォームも閉じる。 */
  function toggleManaging() {
    if (managingCustomSizes && editingCustomSizeId !== null) {
      setEditingCustomSizeId(null)
      setCustomSizeOpen(false)
    }
    setManagingCustomSizes(!managingCustomSizes)
  }

  function handleCancelEditCustomSize() {
    setEditingCustomSizeId(null)
  }

  /** 今の基準での実際のサイズ（同じサイズのボタンの強調と、フォームの入力に使う）。 */
  const currentSize = resolveCurrentSize(
    mode,
    { window: windowSize, viewport: viewportSize, display },
    windowState
  )

  return (
    <main className="popup-root">
      <h1 className="popup-title">Window &amp; Viewport Resizer</h1>

      <ReviewPrompt />

      {/* 白い枠 1: リサイズ */}
      <section className="popup-box resize-section">
        <div className="mode-toggle">
          <button
            type="button"
            className={`mode-button ${mode === "window" ? "active" : ""}`}
            aria-label={t("modeWindow")}
            aria-pressed={mode === "window"}
            title={modeTitle(t("modeWindowTitle"), t("currentWindowSize"), windowSize)}
            onClick={() => changeMode("window")}
          >
            <span className="mode-name">
              <Icon name="app-window" size={14} />
              <span>{t("modeWindowShort")}</span>
            </span>
            <SizeValue size={windowSize} />
          </button>
          <button
            type="button"
            className={`mode-button ${mode === "viewport" ? "active" : ""}`}
            aria-label={t("modeViewport")}
            aria-pressed={mode === "viewport"}
            title={modeTitle(
              t("modeViewportTitle"),
              t("currentViewportSize"),
              viewportSize
            )}
            onClick={() => changeMode("viewport")}
          >
            <span className="mode-name">
              <Icon name="viewport-wide" size={14} />
              <span>{t("modeViewportShort")}</span>
            </span>
            <SizeValue size={viewportSize} />
          </button>
        </div>

        <PresetGrid
          groups={PRESET_GROUPS}
          offsets={presetOffsets}
          mode={mode}
          currentSize={currentSize}
          display={display}
          frame={frame}
          onSelect={applySize}
          disabled={busy}
        />

        <CustomSizeList
          mode={mode}
          customSizes={customSizes}
          currentSize={currentSize}
          display={display}
          frame={frame}
          editingId={editingCustomSizeId}
          formOpen={customSizeOpen}
          managing={managingCustomSizes}
          expanded={customSizesExpanded}
          onToggleForm={toggleCustomForm}
          onToggleManaging={toggleManaging}
          onToggleExpanded={() => setCustomSizesExpanded(!customSizesExpanded)}
          onApply={applySize}
          onEdit={handleEditCustomSize}
          onRemove={handleRemoveCustomSize}
        />

        <CustomSizeManager
          mode={mode}
          display={display}
          currentSize={currentSize}
          customSizes={customSizes}
          open={customSizeOpen}
          editingSize={customSizes.find((s) => s.id === editingCustomSizeId) ?? null}
          onAdd={handleAddCustomSize}
          onCancelEdit={handleCancelEditCustomSize}
        />
      </section>

      {/* 白い枠 2: 撮影 */}
      <CaptureSection busy={busy} onBusyChange={setBusy} onStatus={setStatus} />

      {/* 空のときは場所を取らない（エラーや撮影中のときだけ出る） */}
      <p
        className={`status-text ${statusQuiet ? "is-quiet" : ""}`}
        role="status"
        title={status ?? undefined}
      >
        {status}
      </p>

      {/* 左に寄付、右に共有と設定 */}
      <div className="popup-footer-row">
        <SupportBanner />
        <div className="footer-links">
          <ShareMenu />
          <button
            type="button"
            className="footer-icon-button options-link"
            title={t("openSettings")}
            aria-label={t("openSettings")}
            onClick={() => chrome.runtime.openOptionsPage()}
          >
            <Icon name="settings" size={16} />
          </button>
        </div>
      </div>
    </main>
  )
}

function IndexPopup() {
  return (
    <I18nProvider>
      <PopupContent />
    </I18nProvider>
  )
}

export default IndexPopup

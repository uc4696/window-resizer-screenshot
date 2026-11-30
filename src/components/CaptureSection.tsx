import { useEffect, useRef, useState } from "react"

import { Icon } from "~components/Icon"
import { DELAY_SECONDS } from "~lib/commands"
import { useI18n } from "~lib/i18n/useI18n"
import type { CaptureAction, CaptureMode, CaptureResponse } from "~lib/messages"
import {
  canPickElement,
  elementPickerStrings,
  startElementPicker
} from "~lib/element-picker"
import { countPickCandidates, startPicker } from "~lib/picker"
import { getCaptureDelay, setCaptureDelay } from "~lib/storage"

/** コピー成功後、check アイコンを見せてから popup を閉じるまでの時間（ms）。 */
export const CLOSE_AFTER_COPY_MS = 800

interface Props {
  busy: boolean
  onBusyChange: (busy: boolean) => void
  onStatus: (status: string | null) => void
}

function dataUrlToPngBlob(dataUrl: string): Blob {
  const base64 = dataUrl.split(",")[1] ?? ""
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: "image/png" })
}

/** background に撮影を依頼する。 */
function requestCapture(
  mode: CaptureMode,
  action: CaptureAction,
  delaySeconds = 0
): Promise<CaptureResponse> {
  return chrome.runtime.sendMessage({
    type: "capture-screenshot",
    mode,
    action,
    delaySeconds
  })
}

/**
 * スクリーンショット欄。「表示部分」「ページ全体」の2行で、
 * 左に範囲アイコン、右にダウンロード／コピーのアイコンボタンを並べる。
 * 「ページ全体」の行には、スクロール範囲を選んで撮る［選択］ボタンも置く
 * （選べる範囲があるページでだけ押せる）。
 * その下の「ページの一部」の行は、任意の要素を選んで撮る［選択］だけを置く。
 */
export function CaptureSection({ busy, onBusyChange, onStatus }: Props) {
  const { t } = useI18n()
  const [copiedMode, setCopiedMode] = useState<CaptureMode | null>(null)
  const [pickTabId, setPickTabId] = useState<number | null>(null)
  /** ページの一部（要素）を選べるタブ（スクリプトを注入できないページでは null）。 */
  const [elementTabId, setElementTabId] = useState<number | null>(null)
  /** 遅延撮影の秒数（0 はなし）。撮影後も選んだままにする。 */
  const [delaySeconds, setDelaySeconds] = useState(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  useEffect(() => {
    getCaptureDelay().then(setDelaySeconds)
  }, [])

  function changeDelay(seconds: number) {
    setDelaySeconds(seconds)
    void setCaptureDelay(seconds)
  }

  // 対象タブに選べるスクロール範囲があるか調べ、あれば［選択］を有効にする
  useEffect(() => {
    let cancelled = false
    chrome.tabs
      .query({ active: true, currentWindow: true })
      .then(async ([tab]) => {
        if (tab?.id === undefined) return
        const [count, canPick] = await Promise.all([
          countPickCandidates(tab.id),
          canPickElement(tab.id)
        ])
        if (cancelled) return
        if (count > 0) setPickTabId(tab.id)
        if (canPick) setElementTabId(tab.id)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  /** ページ上で範囲を選ぶ UI を開始し、popup を閉じる（以降はページ側で保存／コピーを選ぶ）。 */
  async function handlePick() {
    if (pickTabId === null) return
    try {
      await startPicker(pickTabId, {
        banner: t("pickerBanner"),
        content: t("pickerContent"),
        save: t("pickerSave"),
        copy: t("pickerCopy"),
        cancel: t("pickerCancel")
      })
      window.close()
    } catch (e) {
      onStatus(t("statusError", { message: e instanceof Error ? e.message : String(e) }))
    }
  }

  /** ページ上で要素を選ぶ UI を開始し、popup を閉じる（以降はページ側で保存／コピーを選ぶ）。 */
  async function handlePickElement() {
    if (elementTabId === null) return
    try {
      await startElementPicker(elementTabId, elementPickerStrings(t))
      window.close()
    } catch (e) {
      onStatus(t("statusError", { message: e instanceof Error ? e.message : String(e) }))
    }
  }

  const rows: {
    mode: CaptureMode
    icon: "screenshot" | "viewport-tall"
    label: string
    downloadLabel: string
    copyLabel: string
  }[] = [
    {
      mode: "visible",
      icon: "screenshot",
      label: t("captureVisibleLabel"),
      downloadLabel: t("captureVisibleDownload"),
      copyLabel: t("captureVisibleCopy")
    },
    {
      mode: "full-page",
      icon: "viewport-tall",
      label: t("captureFullPageLabel"),
      downloadLabel: t("captureFullPageDownload"),
      copyLabel: t("captureFullPageCopy")
    }
  ]

  function statusWhileCapturing(mode: CaptureMode): string {
    return mode === "full-page" ? t("statusCapturingFullPage") : t("statusCapturing")
  }

  /**
   * 保存は background に任せ、受け付けられたら popup を閉じる。
   * 撮影・保存の結果はツールバーアイコンのバッジ（OK / !）で知らせる。
   */
  async function handleDownload(mode: CaptureMode) {
    onBusyChange(true)
    onStatus(statusWhileCapturing(mode))
    try {
      const response = await requestCapture(mode, "download", delaySeconds)
      if (response?.ok) {
        window.close()
        return
      }
      onStatus(t("statusError", { message: response?.error ?? t("errCaptureFailed") }))
    } catch (e) {
      onStatus(t("statusError", { message: e instanceof Error ? e.message : String(e) }))
    }
    onBusyChange(false)
  }

  /**
   * クリップボードへ PNG をコピーする。
   * ClipboardItem に Promise を渡すことで、撮影に時間がかかる場合（ページ全体）でも
   * クリック直後に書き込みを開始でき、ユーザー操作の有効期限切れを避けられる。
   */
  async function handleCopy(mode: CaptureMode) {
    onBusyChange(true)
    onStatus(statusWhileCapturing(mode))
    try {
      const blobPromise = requestCapture(mode, "copy").then((response) => {
        if (!response?.ok || !response.dataUrl) {
          throw new Error(response?.error ?? t("errCaptureFailed"))
        }
        return dataUrlToPngBlob(response.dataUrl)
      })
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blobPromise })])

      // 完了を check アイコンで少し見せてから popup を閉じる
      onStatus(t("statusCopied"))
      setCopiedMode(mode)
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => window.close(), CLOSE_AFTER_COPY_MS)
    } catch (e) {
      const message = e instanceof Error ? e.message : t("errClipboard")
      onStatus(t("statusError", { message }))
    } finally {
      onBusyChange(false)
    }
  }

  return (
    <section className="capture-section">
      <p className="section-title">
        <Icon name="camera" size={14} />
        <span>{t("screenshotTitle")}</span>
      </p>
      {rows.map((row) => (
        <div key={row.mode} className="capture-row" data-capture-mode={row.mode}>
          <span className="capture-scope" title={row.label}>
            <Icon name={row.icon} />
            <span className="capture-scope-label">{row.label}</span>
          </span>
          <div className="capture-actions">
            <button
              type="button"
              className="icon-button"
              title={row.downloadLabel}
              aria-label={row.downloadLabel}
              disabled={busy}
              onClick={() => handleDownload(row.mode)}
            >
              <Icon name="download" />
            </button>
            <button
              type="button"
              className={`icon-button ${copiedMode === row.mode ? "copied" : ""}`}
              title={delaySeconds > 0 ? t("captureNoCopyWithDelay") : row.copyLabel}
              aria-label={row.copyLabel}
              disabled={busy || delaySeconds > 0}
              onClick={() => handleCopy(row.mode)}
            >
              <Icon name={copiedMode === row.mode ? "check" : "copy"} />
            </button>
            {row.mode === "full-page" && (
              <button
                type="button"
                className="icon-button"
                title={
                  delaySeconds > 0
                    ? t("captureNoCopyWithDelay")
                    : pickTabId !== null
                      ? t("capturePick")
                      : t("capturePickUnavailable")
                }
                aria-label={t("capturePick")}
                disabled={busy || pickTabId === null || delaySeconds > 0}
                onClick={handlePick}
              >
                <Icon name="click" />
              </button>
            )}
            {/* ページ全体の行と同じ位置にダウンロード／コピーが並ぶよう、［選択］の分を空けておく */}
            {row.mode !== "full-page" && (
              <span className="icon-button-spacer" aria-hidden="true" />
            )}
          </div>
        </div>
      ))}
      {/* ページの一部（要素）: 保存／コピーはページ側で選ぶので、［選択］だけを他の行の［選択］の列に置く */}
      <div className="capture-row" data-capture-mode="element">
        <span className="capture-scope" title={t("captureElementPick")}>
          <Icon name="element" />
          <span className="capture-scope-label">{t("captureElementLabel")}</span>
        </span>
        <div className="capture-actions">
          <span className="icon-button-spacer" aria-hidden="true" />
          <span className="icon-button-spacer" aria-hidden="true" />
          <button
            type="button"
            className="icon-button"
            title={
              delaySeconds > 0
                ? t("captureNoCopyWithDelay")
                : elementTabId !== null
                  ? t("captureElementPick")
                  : t("captureElementUnavailable")
            }
            aria-label={t("captureElementPick")}
            disabled={busy || elementTabId === null || delaySeconds > 0}
            onClick={handlePickElement}
          >
            <Icon name="click" />
          </button>
        </div>
      </div>
      <div className="capture-timer-row capture-row" title={t("captureDelayLabel")}>
        <span className="capture-scope">
          <Icon name="clock" />
          <span className="capture-scope-label">{t("captureDelayTitle")}</span>
        </span>
        <div
          className="capture-delay"
          role="radiogroup"
          aria-label={t("captureDelayLabel")}
        >
          {[0, ...DELAY_SECONDS].map((seconds) => (
            <button
              key={seconds}
              type="button"
              role="radio"
              aria-checked={delaySeconds === seconds}
              className={`delay-option ${delaySeconds === seconds ? "active" : ""}`}
              disabled={busy}
              onClick={() => changeDelay(seconds)}
            >
              {seconds === 0
                ? t("captureDelayNone")
                : t("captureDelaySeconds", { seconds })}
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}

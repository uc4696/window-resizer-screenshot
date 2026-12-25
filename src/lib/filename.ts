import { IMAGE_EXTENSIONS } from "./constants"
import type { ImageFormat } from "./types"

/**
 * "screenshot_YYYYMMDD_HHMISS.png" 形式のファイル名を生成する（拡張子は形式に応じて png / webp / jpg / pdf）。
 */
export function buildScreenshotFilename(
  date: Date = new Date(),
  format: ImageFormat = "png"
): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  const y = date.getFullYear()
  const m = pad(date.getMonth() + 1)
  const d = pad(date.getDate())
  const hh = pad(date.getHours())
  const mm = pad(date.getMinutes())
  const ss = pad(date.getSeconds())
  return `screenshot_${y}${m}${d}_${hh}${mm}${ss}.${IMAGE_EXTENSIONS[format]}`
}

/** 設定の書き出しのファイル名（window-viewport-resizer-settings_YYYYMMDD.json）。 */
export function buildSettingsFilename(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
  return `window-viewport-resizer-settings_${day}.json`
}

/**
 * ダウンロード先パスを組み立てる（Captures/screenshot_....png 形式）。
 * chrome.downloads.download の filename はダウンロードディレクトリからの相対パス。
 */
export function buildDownloadPath(captureDirName: string, filename: string): string {
  const safeDir = captureDirName.trim() || "Captures"
  return `${safeDir}/${filename}`
}

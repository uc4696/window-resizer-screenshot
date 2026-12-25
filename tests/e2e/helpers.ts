import { readFileSync } from "node:fs"
import { inflateSync } from "node:zlib"

import { expect, type Locator, type Page, type Worker } from "@playwright/test"

/** プリセットボタン（title が「幅 x 高さ」）を取得する。 */
export function presetButton(popup: Page, width: number, height: number) {
  return popup.locator(`button.preset-button[data-size="${width}x${height}"]`)
}

/** ウィンドウ全体（外寸）のサイズを取得する。 */
export async function getWindowSize(
  serviceWorker: Worker,
  target: Page
): Promise<{ width: number; height: number }> {
  return serviceWorker.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url })
    const win = await chrome.windows.get(tab.windowId)
    return { width: win.width ?? 0, height: win.height ?? 0 }
  }, target.url())
}

/** 対象ページのビューポート（innerWidth/innerHeight）を取得する。 */
export async function getViewportSize(
  target: Page
): Promise<{ width: number; height: number }> {
  return target.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight
  }))
}

/** popup のステータス表示が成功/失敗のいずれかの最終状態になるまで待ち、その文言を返す。 */
export async function waitForFinalStatus(popup: Page, timeout = 30_000): Promise<string> {
  const status = popup.locator(".status-text")
  await expect(status).toHaveText(/^(Saved|Resized|Error)/, { timeout })
  return status.innerText()
}

/**
 * 押すとすぐ popup が閉じるボタン（保存・［選択］など）を押す。
 * 拡張は押されてから十数 ms で window.close() するため、Playwright がクリック完了の応答を
 * 受け取る前にページが閉じると「Target page, context or browser has been closed」で落ちる。
 * ページが閉じたことによる失敗だけを成功として扱い、それ以外の失敗はそのまま投げる。
 */
export async function clickClosingPopup(button: Locator): Promise<void> {
  const page = button.page()
  try {
    await button.click()
  } catch (e) {
    if (!page.isClosed()) throw e
  }
}

/**
 * popup が閉じるのを待つ。操作の直後に閉じると close イベントはもう来ないため、
 * 閉じていれば待たない（isClosed の確認と待ちの開始の間に割り込まれることはない）。
 */
export async function waitForPopupClosed(popup: Page, timeout = 5_000): Promise<void> {
  if (!popup.isClosed()) await popup.waitForEvent("close", { timeout })
}

/**
 * 保存ボタン押下後の流れを待つ: popup が閉じ、対象タブのバッジが撮影結果（OK / !）になる。
 * 結果のバッジ文言を返す（数秒で消えるため、出た時点の値を返す）。
 */
export async function waitForCaptureBadge(
  serviceWorker: Worker,
  popup: Page,
  target: Page,
  timeout = 30_000
): Promise<string> {
  if (!popup.isClosed()) await popup.waitForEvent("close")
  let badge = ""
  await expect
    .poll(
      async () => {
        badge = await serviceWorker.evaluate(async (url) => {
          const [tab] = await chrome.tabs.query({ url })
          return chrome.action.getBadgeText({ tabId: tab.id })
        }, target.url())
        return badge
      },
      { timeout, intervals: [100] }
    )
    .toMatch(/^(OK|!)$/)
  return badge
}

/**
 * 拡張機能が chrome.downloads.download に渡した filename（保存先の相対パス）を記録し始める。
 *
 * Playwright はダウンロードを横取りして一時フォルダへ保存するため、chrome.downloads が返す
 * 最終パスでは「Captures/screenshot_*.png」という保存先指定を検証できない。
 * そのため Service Worker 内で download() 呼び出しの引数を記録して検証する。
 * （撮影を行う前に呼び出すこと）
 */
export async function recordDownloadRequests(serviceWorker: Worker): Promise<void> {
  await serviceWorker.evaluate(() => {
    const g = globalThis as unknown as { __downloadRequests?: string[] }
    g.__downloadRequests = []
    const original = chrome.downloads.download.bind(chrome.downloads)
    chrome.downloads.download = ((options: chrome.downloads.DownloadOptions) => {
      g.__downloadRequests?.push(options.filename ?? "")
      return original(options)
    }) as typeof chrome.downloads.download
  })
}

/** recordDownloadRequests で記録した filename の一覧を返す。 */
export async function getDownloadRequests(serviceWorker: Worker): Promise<string[]> {
  return serviceWorker.evaluate(
    () =>
      (globalThis as unknown as { __downloadRequests?: string[] }).__downloadRequests ??
      []
  )
}

/** ダウンロードが完了するまで待ち、保存されたファイルのパスを返す。 */
export async function waitForCompletedDownload(serviceWorker: Worker): Promise<string> {
  await expect
    .poll(
      async () =>
        serviceWorker.evaluate(async () => {
          const items = await chrome.downloads.search({ state: "complete" })
          return items.length
        }),
      { timeout: 15_000 }
    )
    .toBeGreaterThan(0)
  return serviceWorker.evaluate(async () => {
    const items = await chrome.downloads.search({
      state: "complete",
      orderBy: ["-startTime"]
    })
    return items[0].filename
  })
}

/** JPEG ファイルのヘッダーを検証し、画像サイズ（px）を返す。JPEG でなければ例外を投げる。 */
export function readJpegSize(filePath: string): {
  width: number
  height: number
} {
  const buf = readFileSync(filePath)
  if (buf[0] !== 0xff || buf[1] !== 0xd8) {
    throw new Error("JPEG ファイルではありません（SOI マーカーがありません）")
  }
  let offset = 2
  while (offset < buf.length) {
    if (buf[offset] !== 0xff) {
      offset++
      continue
    }
    const marker = buf[offset + 1]
    // SOF0〜SOF15（DHT=C4, JPG=C8, DAC=CC を除く）にサイズ情報が入っている
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return {
        height: buf.readUInt16BE(offset + 5),
        width: buf.readUInt16BE(offset + 7)
      }
    }
    offset += 2 + buf.readUInt16BE(offset + 2)
  }
  throw new Error("JPEG のサイズ情報（SOF マーカー）が見つかりません")
}

/** PNG ファイルのシグネチャを検証し、画像サイズ（px）を返す。PNG でなければ例外を投げる。 */
export function readPngSize(filePath: string): { width: number; height: number } {
  const buf = readFileSync(filePath)
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (!signature.every((byte, i) => buf[i] === byte)) {
    throw new Error("PNG ファイルではありません（シグネチャが一致しません）")
  }
  // IHDR チャンク: 幅(offset 16) / 高さ(offset 20)
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }
}

/** WebP ファイル（RIFF/WEBP, VP8/VP8L/VP8X）を検証し、画像サイズ（px）を返す。 */
export function readWebpSize(filePath: string): { width: number; height: number } {
  const buf = readFileSync(filePath)
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WEBP") {
    throw new Error("WebP ファイルではありません（RIFF/WEBP ヘッダーがありません）")
  }
  const chunk = buf.toString("ascii", 12, 16)
  if (chunk === "VP8X") {
    return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 }
  }
  if (chunk === "VP8L") {
    const bits = buf.readUInt32LE(21)
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
  }
  if (chunk === "VP8 ") {
    return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff }
  }
  throw new Error(`未対応の WebP チャンクです: ${chunk}`)
}

/**
 * 拡張が作った PDF を読み、ページごとの大きさ（pt）と画像（px と RGB の画素）を返す。
 * 相互参照表（xref）の位置からオブジェクトをたどるので、位置がずれていれば失敗する。
 */
export function readPdf(filePath: string) {
  const buf = readFileSync(filePath)
  const text = buf.toString("latin1")
  if (!text.startsWith("%PDF-1.") || !text.endsWith("%%EOF\n")) {
    throw new Error("PDF ファイルではありません")
  }
  const xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)?.[1])
  const table = /^xref\n0 (\d+)\n/.exec(text.slice(xref))
  if (!table) throw new Error("xref の位置が違います")
  const entries = xref + table[0].length
  const objectAt = (n: number) => {
    const start = Number(text.slice(entries + n * 20, entries + n * 20 + 10))
    if (!text.startsWith(`${n} 0 obj\n`, start))
      throw new Error(`${n} 番の位置が違います`)
    const end = text.indexOf("\n", start + `${n} 0 obj\n`.length)
    return { dict: text.slice(start, end), streamStart: end + "\nstream\n".length }
  }
  const kids = /\/Kids \[([^\]]*)\]/.exec(objectAt(2).dict)![1].match(/\d+(?= 0 R)/g)!
  return kids.map((kid) => {
    const page = objectAt(Number(kid)).dict
    const [, ptWidth, ptHeight] = /\/MediaBox \[0 0 (\S+) (\S+)\]/.exec(page)!
    const image = objectAt(Number(/\/Im0 (\d+)/.exec(page)![1]))
    const value = (key: string) =>
      Number(new RegExp(`/${key} (\\d+)`).exec(image.dict)![1])
    const width = value("Width")
    const height = value("Height")
    const rgb = inflateSync(
      buf.subarray(image.streamStart, image.streamStart + value("Length"))
    )
    if (rgb.length !== width * height * 3) throw new Error("画素の数が合いません")
    return {
      ptWidth: Number(ptWidth),
      ptHeight: Number(ptHeight),
      width,
      height,
      colorAt: (x: number, y: number) =>
        Array.from(rgb.subarray((y * width + x) * 3, (y * width + x) * 3 + 3))
    }
  })
}

/** 設定画面で画像形式を選択する（選択時点で保存される）。 */
export async function selectImageFormat(
  options: Page,
  format: "PNG" | "WebP" | "JPEG" | "PDF"
): Promise<void> {
  await options.getByRole("radio", { name: format, exact: true }).check()
  await expect(options.getByText("Settings saved.")).toBeVisible()
}

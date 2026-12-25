import { IMAGE_MIME_TYPES } from "./constants"
import {
  nextScrollDelta,
  padRect,
  toDevice,
  visibleSlice,
  type Rect
} from "./element-geometry"
import { t } from "./i18n"
import { buildPdf, splitPages, type PdfPage } from "./pdf"
import { getDrawingArea } from "./resize"
import type { ImageFormat } from "./types"

/** JPEG 出力時の品質（0〜100）。 */
const JPEG_QUALITY = 90
/** WebP 出力時の品質（0〜1）。 */
const WEBP_QUALITY = 0.9

/** タイルの撮影は常に PNG（劣化なし）で行い、最終出力時にのみ指定形式へエンコードする。 */
async function captureTilePng(windowId: number): Promise<string> {
  return chrome.tabs.captureVisibleTab(windowId, { format: "png" })
}

/** PDF に入れる画素を、一度に何行ずつ読むか（大きな画像でメモリーを使いすぎないように分ける）。 */
const PDF_STRIP_ROWS = 256

/** キャンバスの top から height 行分を、RGB の zlib 圧縮（劣化なし）にする。 */
async function deflateRgb(
  ctx: OffscreenCanvasRenderingContext2D,
  top: number,
  height: number
): Promise<Uint8Array> {
  const width = ctx.canvas.width
  const { readable, writable } = new CompressionStream("deflate")
  const compressed = new Response(readable).arrayBuffer()
  const writer = writable.getWriter()
  for (let y = top; y < top + height; y += PDF_STRIP_ROWS) {
    const rows = Math.min(PDF_STRIP_ROWS, top + height - y)
    const rgba = ctx.getImageData(0, y, width, rows).data
    const rgb = new Uint8Array(width * rows * 3)
    for (let from = 0, to = 0; from < rgba.length; from += 4, to += 3) {
      rgb[to] = rgba[from]
      rgb[to + 1] = rgba[from + 1]
      rgb[to + 2] = rgba[from + 2]
    }
    await writer.write(rgb)
  }
  await writer.close()
  return new Uint8Array(await compressed)
}

/**
 * キャンバスを PDF にする。画像は劣化なしで入れる（文字の多いページは JPEG や PNG より小さくなる）。
 * Chrome の PNG は常に透明度つき（RGBA）で、そのままでは PDF に入れられないので、画素から圧縮し直す。
 */
async function encodePdf(canvas: OffscreenCanvas): Promise<Blob> {
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error(t("errCanvas"))
  const pages: PdfPage[] = []
  for (const { top, height } of splitPages(canvas.width, canvas.height)) {
    const data = await deflateRgb(ctx, top, height)
    pages.push({ width: canvas.width, height, data })
  }
  return new Blob([buildPdf(pages) as BlobPart], { type: IMAGE_MIME_TYPES.pdf })
}

/** キャンバスを指定形式の Blob にエンコードする。 */
async function encodeCanvas(canvas: OffscreenCanvas, format: ImageFormat): Promise<Blob> {
  if (format === "jpeg") {
    return canvas.convertToBlob({
      type: IMAGE_MIME_TYPES.jpeg,
      quality: JPEG_QUALITY / 100
    })
  }
  if (format === "webp") {
    return canvas.convertToBlob({ type: IMAGE_MIME_TYPES.webp, quality: WEBP_QUALITY })
  }
  if (format === "pdf") return encodePdf(canvas)
  return canvas.convertToBlob({ type: IMAGE_MIME_TYPES.png })
}

/**
 * 画像の指定の範囲を、指定のサイズのキャンバスに描く。撮影した画像は表示スケールの分だけ大きいので、
 * 縮小して描画エリアのサイズに揃える（文字がつぶれないよう、滑らかさは最高にする）。
 */
function drawScaled(
  source: ImageBitmap | OffscreenCanvas,
  sourceSize: { width: number; height: number },
  size: { width: number; height: number }
): OffscreenCanvas {
  const canvas = new OffscreenCanvas(size.width, size.height)
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error(t("errCanvas"))
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(
    source,
    0,
    0,
    sourceSize.width,
    sourceSize.height,
    0,
    0,
    size.width,
    size.height
  )
  return canvas
}

/**
 * 現在の表示部分（Visible Tab）のスクリーンショットを撮影する。
 * 画像は描画エリアのサイズ（ビューポート基準で指定したサイズ）になる。
 * 端数の表示スケールで描画エリアが指定より 1〜2px 大きいときは、右と下を切り詰めて揃える。
 * @param format 出力形式（既定は PNG）
 * @returns 指定形式のdata URL
 */
export async function captureVisibleTab(
  tabId: number,
  windowId: number,
  format: ImageFormat = "png"
): Promise<string> {
  const pngDataUrl = await captureTilePng(windowId)
  const area = await getDrawingArea(await chrome.tabs.get(tabId))
  const bitmap = await createImageBitmap(dataUrlToBlob(pngDataUrl))
  try {
    const size = area?.target ?? { width: bitmap.width, height: bitmap.height }
    const isSameSize = size.width === bitmap.width && size.height === bitmap.height
    if (format === "png" && isSameSize) return pngDataUrl
    const canvas = drawScaled(
      bitmap,
      {
        width: area ? (bitmap.width * size.width) / area.actual.width : bitmap.width,
        height: area ? (bitmap.height * size.height) / area.actual.height : bitmap.height
      },
      size
    )
    return await blobToDataUrl(await encodeCanvas(canvas, format))
  } finally {
    bitmap.close()
  }
}

/**
 * 撮影した画像から描画エリアへの縮小の倍率（CSS px / 実ピクセル）を求める。
 * tab.width は整数に丸められていて（803 / 1.25 = 642.4 が 642）、その比をページ全体の高さに掛けると
 * 2〜3px 足りなくなるので、拡大率と devicePixelRatio から正確に求める。
 * 値が画像と合わないとき（DevTools のデバイス表示など）と拡大率を読めないときは、タブのサイズとの比を使う。
 */
function getDrawingAreaScale(
  zoom: number | null,
  dpr: number,
  tileWidth: number,
  areaWidth: number
): number {
  const scale = zoom ? zoom / dpr : 0
  return Math.abs(tileWidth * scale - areaWidth) <= 1 ? scale : areaWidth / tileWidth
}

/**
 * つなぎ合わせた画像を、描画エリアのサイズを基準に縮小する（幅は描画エリア、高さは同じ倍率）。
 * 1 画面に収まるページは表示部分と同じく、高さも描画エリアに揃える。
 */
function fitToDrawingArea(
  canvas: OffscreenCanvas,
  target: { width: number; height: number },
  isOneScreen: boolean,
  scale: number
): OffscreenCanvas {
  const size = {
    width: Math.min(Math.round(canvas.width * scale), target.width),
    height: isOneScreen ? target.height : Math.round(canvas.height * scale)
  }
  if (size.width === canvas.width && size.height === canvas.height) return canvas
  return drawScaled(
    canvas,
    {
      width: size.width / scale,
      height: isOneScreen ? size.height / scale : canvas.height
    },
    size
  )
}

/**
 * 内側のスクロール要素の表示領域（CSS px、ビューポート基準）。
 * ページ自体はスクロールせず、`height: 100vh; overflow: auto` の div などが
 * 本文をスクロールさせているレイアウトで使う。
 */
interface ScrollerRegion {
  left: number
  top: number
  width: number
  height: number
  scrollHeight: number
  scrollTop: number
}

interface PageMetrics {
  scrollWidth: number
  scrollHeight: number
  viewportWidth: number
  /** ビューポートの幅（小数まで）。拡大中の innerWidth は丸められるので、倍率はこちらで求める。 */
  exactViewportWidth: number
  viewportHeight: number
  dpr: number
  scrollX: number
  scrollY: number
  backgroundColor: string
  /** ページ自体がスクロールしない場合に、代わりにスクロールする要素。なければ null。 */
  scroller: ScrollerRegion | null
}

/** captureVisibleTab のレート制限（Chromeは概ね2回/秒程度に制限）に配慮するための待機時間 */
const CAPTURE_INTERVAL_MS = 550
/** スクロール後、レイアウト安定・遅延読み込み画像の描画を待つ時間 */
const SCROLL_SETTLE_MS = 220
/** 固定要素を隠した後、スタイルが描画に反映されるのを待つ時間 */
const HIDE_SETTLE_MS = 120
/** 撮影タイル数の上限（無限スクロールページで撮影が終わらなくなるのを防ぐ） */
const MAX_TILES = 40
/** Canvas / 画像の実用上限（ブラウザ実装依存の巨大画像エラーを避けるための保守的な値） */
const MAX_CANVAS_DIMENSION = 32000
const MAX_CANVAS_AREA = 268435456 // 16384 * 16384 相当

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

const FIXED_ELEMENTS_STYLE_ID = "__wvr_full_page_capture_style__"
const HIDDEN_ATTR = "data-wvr-hidden-fixed"
/** 内側のスクロール要素に付ける目印。撮影中のスクロール・復元の対象を特定する。 */
export const SCROLLER_ATTR = "data-wvr-scroll-target"
/** 自動でスクロール範囲を撮る条件（ビューポートの面積に占める割合の下限）。 */
const MAIN_SCROLLER_MIN_RATIO = 0.7

/**
 * ページの計測を行う（サイズ、DPI、現在のスクロール位置、背景色）。
 * scrollHeight は documentElement / body / scrollingElement のいずれで取得しても
 * 抜け漏れがないよう、複数の経路を比較した最大値を採用する。
 *
 * スクロール範囲（scroller）の決め方:
 * - usePicked: ユーザーが選んで目印を付けた要素を使う（画面外にはみ出していれば見える位置へスクロールする）
 * - それ以外: ページ自体がスクロールしない場合だけ、表示面積が最大のスクロール要素を探し、
 *   ビューポートの MAIN_SCROLLER_MIN_RATIO 以上を占めるときに目印を付けて使う
 */
async function measurePage(tabId: number, usePicked: boolean): Promise<PageMetrics> {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (scrollerAttr: string, picked: boolean, minRatio: number) => {
      const doc = document.documentElement
      const scrollingHeight = document.scrollingElement?.scrollHeight ?? 0
      const scrollingWidth = document.scrollingElement?.scrollWidth ?? 0
      const scrollHeight = Math.max(doc.scrollHeight, scrollingHeight, window.innerHeight)
      // 選んだ範囲を見える位置へスクロールする前の位置（撮影後にここへ戻す）
      const scrollX = window.scrollX
      const scrollY = window.scrollY

      /** スクロールバー・枠線を除いた中身の表示領域を、ビューポート内に切り詰めて返す。 */
      const regionOf = (el: HTMLElement): ScrollerRegion => {
        const rect = el.getBoundingClientRect()
        const innerLeft = rect.left + el.clientLeft
        const innerTop = rect.top + el.clientTop
        const left = Math.max(0, innerLeft)
        const top = Math.max(0, innerTop)
        const right = Math.min(window.innerWidth, innerLeft + el.clientWidth)
        const bottom = Math.min(window.innerHeight, innerTop + el.clientHeight)
        return {
          left,
          top,
          width: right - left,
          height: bottom - top,
          scrollHeight: el.scrollHeight,
          scrollTop: el.scrollTop
        }
      }

      let scroller: ScrollerRegion | null = null
      if (picked) {
        const el = document.querySelector<HTMLElement>(`[${scrollerAttr}]`)
        if (el) {
          const rect = el.getBoundingClientRect()
          if (rect.top < 0 || rect.bottom > window.innerHeight) {
            el.scrollIntoView({ block: "start", behavior: "instant" })
          }
          scroller = regionOf(el)
        }
      } else {
        document.querySelectorAll(`[${scrollerAttr}]`).forEach((el) => {
          el.removeAttribute(scrollerAttr)
        })
        if (scrollHeight <= window.innerHeight + 1) {
          let best: HTMLElement | null = null
          let bestArea = 0
          for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
            if (el.scrollHeight <= el.clientHeight + 1) continue
            if (!/(auto|scroll|overlay)/.test(window.getComputedStyle(el).overflowY))
              continue
            const area = el.clientWidth * el.clientHeight
            if (area > bestArea) {
              best = el
              bestArea = area
            }
          }
          if (best) {
            const region = regionOf(best)
            // 主要な領域（ビューポートの大半を占める）だけを自動で対象にする
            if (
              region.width * region.height >=
              window.innerWidth * window.innerHeight * minRatio
            ) {
              best.setAttribute(scrollerAttr, "1")
              scroller = region
            }
          }
        }
      }

      // メディアクエリの判定は丸められないので、二分探索で小数まで測る
      let low = 0
      let high = window.innerWidth + 2
      for (let i = 0; i < 24; i++) {
        const middle = (low + high) / 2
        if (window.matchMedia(`(min-width: ${middle}px)`).matches) low = middle
        else high = middle
      }

      return {
        scrollWidth: Math.max(doc.scrollWidth, scrollingWidth, window.innerWidth),
        scrollHeight,
        viewportWidth: window.innerWidth,
        exactViewportWidth: low,
        viewportHeight: window.innerHeight,
        dpr: window.devicePixelRatio || 1,
        scrollX,
        scrollY,
        backgroundColor: window.getComputedStyle(document.body).backgroundColor,
        scroller
      }
    },
    args: [SCROLLER_ATTR, usePicked, MAIN_SCROLLER_MIN_RATIO]
  })
  if (!result) {
    throw new Error(t("errPageSize"))
  }
  if (usePicked && !result.scroller) {
    throw new Error(t("errPickedAreaMissing"))
  }
  return result
}

/** 撮影用スタイル（スムーススクロール無効化・非表示属性のCSSルール）を一度だけ注入する。 */
async function injectCaptureStyle(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (styleId: string, attr: string, scrollerAttr: string) => {
      if (document.getElementById(styleId)) return
      const style = document.createElement("style")
      style.id = styleId
      style.textContent = `
        html, [${scrollerAttr}] { scroll-behavior: auto !important; }
        *[${attr}] {
          opacity: 0 !important;
          visibility: hidden !important;
          transition: none !important;
          animation: none !important;
        }
      `
      document.head.appendChild(style)
    },
    args: [FIXED_ELEMENTS_STYLE_ID, HIDDEN_ATTR, SCROLLER_ATTR]
  })
}

/**
 * 固定/追従表示（position: fixed / sticky）の要素を一時的に隠す（複数タイルへの多重写り込み防止）。
 * ページによっては「スクロールした後にJSで動的に追従要素が生成・切り替わる」ケースがあるため、
 * 撮影タイルごとに毎回タグを解除→再走査して最新のDOM状態に追従する。
 * 最初のタイル（ページ最上部）はそのままの見た目を残すため、呼び出し側で hide=false を渡す。
 * 内側のスクロール要素を含む要素（それ自体や fixed の親）は、隠すと本文ごと消えるので対象外にする。
 */
async function updateStickyHiding(tabId: number, hide: boolean): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (attr: string, scrollerAttr: string, shouldHide: boolean) => {
      document.querySelectorAll<HTMLElement>(`[${attr}]`).forEach((el) => {
        el.removeAttribute(attr)
      })
      if (!shouldHide) return
      const scroller = document.querySelector(`[${scrollerAttr}]`)
      document.querySelectorAll<HTMLElement>("*").forEach((el) => {
        if (scroller && el.contains(scroller)) return
        const position = window.getComputedStyle(el).position
        if (position === "fixed" || position === "sticky") {
          el.setAttribute(attr, "1")
        }
      })
    },
    args: [HIDDEN_ATTR, SCROLLER_ATTR, hide]
  })
}

/** injectCaptureStyle / updateStickyHiding / measurePage で行った変更を元に戻す。 */
async function restoreAfterCapture(
  tabId: number,
  original: { scrollX: number; scrollY: number; scrollerTop: number }
): Promise<void> {
  await chrome.scripting
    .executeScript({
      target: { tabId },
      func: (
        styleId: string,
        attr: string,
        scrollerAttr: string,
        x: number,
        y: number,
        scrollerTop: number
      ) => {
        document.querySelectorAll<HTMLElement>(`[${attr}]`).forEach((el) => {
          el.removeAttribute(attr)
        })
        document.querySelectorAll<HTMLElement>(`[${scrollerAttr}]`).forEach((el) => {
          el.scrollTo({ top: scrollerTop, behavior: "instant" })
          el.removeAttribute(scrollerAttr)
        })
        window.scrollTo({ left: x, top: y, behavior: "instant" })
        document.getElementById(styleId)?.remove()
      },
      args: [
        FIXED_ELEMENTS_STYLE_ID,
        HIDDEN_ATTR,
        SCROLLER_ATTR,
        original.scrollX,
        original.scrollY,
        original.scrollerTop
      ]
    })
    .catch(() => undefined)
}

/**
 * 指定位置までスクロールし、実際に反映されたスクロール位置と、その時点の最新の
 * viewportHeight を返す（末尾はクランプされる／ウィンドウサイズが変わる場合に備えて
 * スクロールごとに再計測する）。useScroller の場合は内側のスクロール要素をスクロールする
 * （viewportHeight は 0 を返し、呼び出し側は計測時の表示領域の高さを使う）。
 */
async function scrollAndMeasure(
  tabId: number,
  y: number,
  useScroller: boolean
): Promise<{ appliedY: number; viewportHeight: number }> {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (targetY: number, scrollerAttr: string | null) => {
      const scroller = scrollerAttr
        ? document.querySelector<HTMLElement>(`[${scrollerAttr}]`)
        : null
      if (scroller) {
        scroller.scrollTo({ top: targetY, behavior: "instant" })
        return { appliedY: scroller.scrollTop, viewportHeight: 0 }
      }
      window.scrollTo({ left: 0, top: targetY, behavior: "instant" })
      // 次の撮影までの送り幅。innerHeight は拡大中に切り上がることがあり（110% で 654.55 が 655）、
      // 横スクロールバーの分も含むので、すき間が出ないよう本文の高さを切り捨てて使う
      const height = window.visualViewport?.height ?? window.innerHeight
      return { appliedY: window.scrollY, viewportHeight: Math.floor(height) }
    },
    args: [y, useScroller ? SCROLLER_ATTR : null]
  })
  return result ?? { appliedY: y, viewportHeight: 0 }
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [meta, base64] = dataUrl.split(",")
  const mimeMatch = /data:(.*?);base64/.exec(meta)
  const mime = mimeMatch?.[1] ?? "image/png"
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new Blob([bytes], { type: mime })
}

/** Service Worker には FileReader / URL.createObjectURL が使えないため、Blob を手動で data URL 化する。 */
async function blobToDataUrl(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  let binary = ""
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  const base64 = btoa(binary)
  return `data:${blob.type};base64,${base64}`
}

export interface FullPageOptions {
  /** ユーザーが選んで目印を付けたスクロール範囲を撮る。 */
  picked?: boolean
  /** スクロール範囲を撮るとき、最初の1画面の外枠を残し、範囲の下の部分を最後に付け足す。 */
  includeFrame?: boolean
  /**
   * 選んだスクロール範囲（picked、area のとき）の周りに広げる幅（CSS px）。画面の端で止まる。
   * 左右は各タイルから写し（枠線や影が下までつながる）、上は最初のタイル、下は最初のタイルの範囲の下から取って最後に付け足す。
   */
  padding?: number
}

/**
 * ページの最上部から最下部まで自動スクロールしながら可視領域を分割撮影し、
 * OffscreenCanvas 上で結合してページ全体（非表示領域含む）の1枚の画像を生成する。
 *
 * - 撮影開始時のページ高さで撮影範囲を固定する（YouTube等の無限スクロールで撮影が終わらなくなるのを防止）
 * - タイル数（MAX_TILES）とキャンバス上限で撮影範囲を制限する（超えた場合はそこまでを1枚にして出力）
 * - fixed/sticky要素の隠蔽は、スクロール後にJSが追従要素を切り替える時間を待ってからタイルごとに再走査する
 *   （最上部タイルのみ隠蔽しない）
 * - 実際のタイル画像から実DPR（devicePixelRatioの申告値とズレる場合がある）を算出する
 * - 最終的な描画済み高さでキャンバスをクロップする（末尾の余白防止）
 *
 * スクロール範囲（measurePage の scroller）があるときは、window ではなくその要素をスクロールする。
 * - 既定（area）: 各タイルから範囲の表示領域だけを切り出し、範囲の中身だけの画像にする
 * - includeFrame（framed）: 最初のタイルの範囲より上と左右（外枠）を残し、範囲の中身を縦に伸ばして、
 *   最後に最初のタイルの範囲より下の部分を付け足す（左右の外枠は最初の1画面分だけが写り、その下は背景色）
 * @param format 出力形式（既定は PNG）。タイルの撮影自体は常に PNG で行う
 * @returns 指定形式のdata URL
 */
export async function captureFullPage(
  tabId: number,
  windowId: number,
  format: ImageFormat = "png",
  options: FullPageOptions = {}
): Promise<string> {
  const metrics = await measurePage(tabId, options.picked ?? false)
  const {
    scrollWidth,
    exactViewportWidth,
    dpr,
    scrollX,
    scrollY,
    backgroundColor,
    scroller
  } = metrics
  const layout: "page" | "area" | "framed" = !scroller
    ? "page"
    : options.includeFrame
      ? "framed"
      : "area"
  // 選んだ範囲（area）の周りの余白（CSS px）。画面の端で止める
  const padding = options.picked && layout === "area" ? (options.padding ?? 0) : 0
  const pad = scroller
    ? {
        left: Math.min(padding, scroller.left),
        right: Math.min(
          padding,
          metrics.viewportWidth - (scroller.left + scroller.width)
        ),
        top: Math.min(padding, scroller.top),
        bottom: Math.min(
          padding,
          metrics.viewportHeight - (scroller.top + scroller.height)
        )
      }
    : { left: 0, right: 0, top: 0, bottom: 0 }
  // 範囲の上・下に付ける部分の高さ（CSS px）。framed は外枠、area は余白
  const frameTop = !scroller ? 0 : layout === "framed" ? scroller.top : pad.top
  const frameBottom = !scroller
    ? 0
    : layout === "framed"
      ? metrics.viewportHeight - (scroller.top + scroller.height)
      : pad.bottom
  // 1回のスクロール量（ページなら viewport の高さ、スクロール範囲ならその表示領域の高さ）
  let step = scroller ? scroller.height : metrics.viewportHeight
  const scrollLength = scroller ? scroller.scrollHeight : metrics.scrollHeight
  const outputWidth =
    scroller && layout === "area" ? scroller.width + pad.left + pad.right : scrollWidth
  const outputHeight = frameTop + scrollLength + frameBottom

  // 概算値（実DPR判明前）での幅チェック。高さは上限まで切り詰めて撮影する。
  const roughWidth = Math.round(outputWidth * dpr)
  if (roughWidth <= 0 || roughWidth > MAX_CANVAS_DIMENSION) {
    throw new Error(t("errPageTooLarge", { width: outputWidth, height: outputHeight }))
  }

  // 撮影開始時の高さで固定（撮影中に伸びた分は追わない）。キャンバス上限も考慮して切り詰める。
  const maxCanvasHeightRough = Math.min(
    MAX_CANVAS_DIMENSION,
    Math.floor(MAX_CANVAS_AREA / roughWidth)
  )
  // スクロールして撮る範囲の終端（スクロール位置の座標系、CSS px）
  const scrollEnd = Math.min(
    scrollLength,
    Math.floor(maxCanvasHeightRough / dpr) - frameTop - frameBottom
  )

  await injectCaptureStyle(tabId)

  try {
    // 最上部タイル：追従要素はまだ非表示にしない（自然な見た目のヘッダーを残す）
    await updateStickyHiding(tabId, false)
    const first = await scrollAndMeasure(tabId, 0, !!scroller)
    if (!scroller && first.viewportHeight > 0) step = first.viewportHeight
    await wait(SCROLL_SETTLE_MS)

    const firstTileDataUrl = await captureTilePng(windowId)
    const firstBitmap = await createImageBitmap(dataUrlToBlob(firstTileDataUrl))
    const tileSize = { width: firstBitmap.width, height: firstBitmap.height }

    // 実際に撮影された画像から実DPRを算出（申告値とズレる場合があるため）
    const realDpr = firstBitmap.width / exactViewportWidth || dpr
    // スクロール範囲の高さは整数に丸められているので、拡大中は 1px 重ねてすき間を防ぐ
    if (scroller && !Number.isInteger(realDpr)) step = Math.max(1, step - 1)
    // スクロール範囲の表示領域（実ピクセル）。各タイルからここを切り出す。
    // area の余白は左右だけ切り出しに含める（上下は最初のタイルから別に取る）
    const cropLeft = scroller ? scroller.left - pad.left : 0
    const cropRight = scroller ? scroller.left + scroller.width + pad.right : 0
    const crop = scroller
      ? {
          x: Math.round(cropLeft * realDpr),
          y: Math.round(scroller.top * realDpr),
          width: Math.round(cropRight * realDpr) - Math.round(cropLeft * realDpr),
          height: Math.round(scroller.height * realDpr)
        }
      : null
    // area の上下の余白（実ピクセル）
    const padTop = crop ? crop.y - Math.round((scroller!.top - pad.top) * realDpr) : 0
    const padBottom = crop
      ? Math.round((scroller!.top + scroller!.height + pad.bottom) * realDpr) -
        (crop.y + crop.height)
      : 0

    const canvasWidth = crop && layout === "area" ? crop.width : firstBitmap.width
    const maxCanvasHeight = Math.min(
      MAX_CANVAS_DIMENSION,
      Math.floor(MAX_CANVAS_AREA / canvasWidth)
    )
    // 最初のタイルで描く高さ（ページなら全体、area なら範囲、framed なら範囲の下端まで）
    const firstDrawHeight = !crop
      ? firstBitmap.height
      : layout === "area"
        ? padTop + crop.height
        : crop.y + crop.height

    if (canvasWidth > MAX_CANVAS_DIMENSION || firstDrawHeight > maxCanvasHeight) {
      firstBitmap.close()
      throw new Error(t("errPageTooLarge", { width: outputWidth, height: outputHeight }))
    }

    const canvasHeight = Math.max(
      Math.min(
        Math.round((frameTop + scrollEnd + frameBottom) * realDpr),
        maxCanvasHeight
      ),
      firstDrawHeight
    )

    let canvas = new OffscreenCanvas(canvasWidth, canvasHeight)
    const ctx = canvas.getContext("2d")
    if (!ctx) {
      firstBitmap.close()
      throw new Error(t("errCanvas"))
    }
    ctx.fillStyle = backgroundColor || "#ffffff"
    ctx.fillRect(0, 0, canvasWidth, canvasHeight)

    if (crop && layout === "area") {
      ctx.drawImage(
        firstBitmap,
        crop.x,
        crop.y - padTop,
        crop.width,
        padTop + crop.height,
        0,
        0,
        crop.width,
        padTop + crop.height
      )
    } else {
      ctx.drawImage(
        firstBitmap,
        0,
        0,
        firstBitmap.width,
        firstDrawHeight,
        0,
        0,
        firstBitmap.width,
        firstDrawHeight
      )
    }
    let maxBottom = Math.min(firstDrawHeight, canvasHeight)

    // framed: 範囲より下の部分（フッター等）は最後に付け足すため、ここで取っておく
    let below: OffscreenCanvas | null = null
    const belowHeight = firstBitmap.height - firstDrawHeight
    if (crop && layout === "area" && padBottom > 0) {
      // area: 範囲の下の余白を、同じ横幅で取っておく
      below = new OffscreenCanvas(crop.width, padBottom)
      below
        .getContext("2d")
        ?.drawImage(
          firstBitmap,
          crop.x,
          crop.y + crop.height,
          crop.width,
          padBottom,
          0,
          0,
          crop.width,
          padBottom
        )
    } else if (crop && layout === "framed" && belowHeight > 0) {
      below = new OffscreenCanvas(firstBitmap.width, belowHeight)
      below
        .getContext("2d")
        ?.drawImage(
          firstBitmap,
          0,
          firstDrawHeight,
          firstBitmap.width,
          belowHeight,
          0,
          0,
          firstBitmap.width,
          belowHeight
        )
    }
    firstBitmap.close()

    // スクロール位置 0 の内容がキャンバス上のどこに来るか（実ピクセル）
    const originY = crop && layout === "framed" ? crop.y : padTop
    const destX = crop && layout === "framed" ? crop.x : 0

    await wait(CAPTURE_INTERVAL_MS)

    let lastAppliedY = 0
    let currentY = step
    let tileCount = 1

    while (currentY < scrollEnd && tileCount < MAX_TILES) {
      // 1. 次の撮影位置へスクロールする
      const { appliedY, viewportHeight: latestViewportHeight } = await scrollAndMeasure(
        tabId,
        currentY,
        !!scroller
      )
      if (appliedY === lastAppliedY) {
        break // これ以上スクロールできない（下端に到達）
      }
      lastAppliedY = appliedY
      if (!scroller && latestViewportHeight > 0) step = latestViewportHeight

      // 2. スクロールに反応してJSが追従ヘッダー等を切り替える時間を待つ
      await wait(SCROLL_SETTLE_MS)

      // 3. 切り替わり後の最新DOMから固定/追従要素を走査して隠し、スタイル反映を待つ
      await updateStickyHiding(tabId, true)
      await wait(HIDE_SETTLE_MS)

      // 4. 固定要素が消えた状態で撮影する
      const tileDataUrl = await captureTilePng(windowId)
      const tileBitmap = await createImageBitmap(dataUrlToBlob(tileDataUrl))
      tileCount++

      const destY = originY + Math.round(appliedY * realDpr)
      if (destY >= canvas.height) {
        tileBitmap.close()
        break
      }
      // キャンバス外にはみ出す部分は描画時に自動でクリップされる
      if (crop) {
        ctx.drawImage(
          tileBitmap,
          crop.x,
          crop.y,
          crop.width,
          crop.height,
          destX,
          destY,
          crop.width,
          crop.height
        )
        maxBottom = Math.max(maxBottom, Math.min(destY + crop.height, canvas.height))
      } else {
        ctx.drawImage(tileBitmap, 0, destY)
        maxBottom = Math.max(
          maxBottom,
          Math.min(destY + tileBitmap.height, canvas.height)
        )
      }
      tileBitmap.close()

      // レート制限の待機
      await wait(CAPTURE_INTERVAL_MS)

      if (appliedY + step >= scrollEnd) {
        break
      }
      currentY = appliedY + step
    }

    // framed: 範囲の中身の直後に、範囲より下の部分を付け足す（area は下の余白）
    if (below) {
      ctx.drawImage(below, 0, maxBottom)
      maxBottom = Math.min(maxBottom + below.height, canvas.height)
    }

    // 撮影範囲より手前で終了した場合等、末尾の余白を除去する
    if (maxBottom < canvas.height) {
      const cropped = new OffscreenCanvas(canvas.width, maxBottom)
      const croppedCtx = cropped.getContext("2d")
      if (croppedCtx) {
        croppedCtx.drawImage(canvas, 0, 0)
        canvas = cropped
      }
    }

    const area = await getDrawingArea(await chrome.tabs.get(tabId))
    const zoom = await chrome.tabs.getZoom(tabId).catch(() => null)
    const output = area
      ? fitToDrawingArea(
          canvas,
          area.target,
          canvas.height === tileSize.height,
          getDrawingAreaScale(zoom, dpr, tileSize.width, area.actual.width)
        )
      : canvas
    return await blobToDataUrl(await encodeCanvas(output, format))
  } finally {
    await restoreAfterCapture(tabId, {
      scrollX,
      scrollY,
      scrollerTop: scroller?.scrollTop ?? 0
    })
  }
}

/** ユーザーが選んだ要素に付ける目印。撮影の対象を特定する。 */
export const ELEMENT_ATTR = "data-wvr-element-target"

interface ElementMetrics {
  dpr: number
  exactViewportWidth: number
  scrollX: number
  scrollY: number
  /** 要素の大きさ（CSS px）。 */
  width: number
  height: number
  /** 要素か祖先が position: fixed で、window をスクロールしても動かない。 */
  inFixed: boolean
}

interface ElementView extends Rect {
  viewWidth: number
  viewHeight: number
}

/**
 * 目印の付いた要素を測る。あわせて、要素を見せるためにスクロールする前の位置を
 * isolated world の window に控える（祖先のスクロール要素も含め、撮影後に戻すため）。
 */
async function measureElement(tabId: number): Promise<ElementMetrics | null> {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (elementAttr: string) => {
      const el = document.querySelector(`[${elementAttr}]`)
      if (!el) return null
      const saved: [Element, number, number][] = []
      let inFixed = false
      for (let node: Element | null = el; node; node = node.parentElement) {
        if (node.scrollTop !== 0 || node.scrollLeft !== 0) {
          saved.push([node, node.scrollTop, node.scrollLeft])
        }
        if (window.getComputedStyle(node).position === "fixed") inFixed = true
      }
      const state = window as unknown as { __wvrElementScroll?: unknown }
      state.__wvrElementScroll = saved

      // メディアクエリの判定は丸められないので、二分探索で小数まで測る
      let low = 0
      let high = window.innerWidth + 2
      for (let i = 0; i < 24; i++) {
        const middle = (low + high) / 2
        if (window.matchMedia(`(min-width: ${middle}px)`).matches) low = middle
        else high = middle
      }
      const rect = el.getBoundingClientRect()
      return {
        dpr: window.devicePixelRatio || 1,
        exactViewportWidth: low,
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        width: rect.width,
        height: rect.height,
        inFixed
      }
    },
    args: [ELEMENT_ATTR]
  })
  return result ?? null
}

/**
 * 要素の外にある fixed / sticky を隠す（ヘッダーやバナーが要素に重ならないよう、1 枚目から）。
 * 要素を含む祖先は隠さない。要素の中の sticky（表の見出しなど）は hideInside のときだけ隠す
 * （1 枚目にだけ写し、つないだ画像に何度も出ないようにする）。
 */
async function hideAroundElement(tabId: number, hideInside: boolean): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (attr: string, elementAttr: string, inside: boolean) => {
      document.querySelectorAll<HTMLElement>(`[${attr}]`).forEach((el) => {
        el.removeAttribute(attr)
      })
      const target = document.querySelector(`[${elementAttr}]`)
      document.querySelectorAll<HTMLElement>("*").forEach((el) => {
        if (target && el.contains(target)) return
        if (target && target.contains(el) && !inside) return
        const position = window.getComputedStyle(el).position
        if (position === "fixed" || position === "sticky") el.setAttribute(attr, "1")
      })
    },
    args: [HIDDEN_ATTR, ELEMENT_ATTR, hideInside]
  })
}

/**
 * 要素を撮る位置へスクロールし、その時点の要素の矩形とビューポートの大きさを返す。
 * - 1 枚目（delta が null）: 要素が全部見えていればそのまま。見えていなければ scrollIntoView で見せる
 *   （祖先のスクロール要素も動く）
 * - 2 枚目から: window を scrollBy(delta) で送る
 */
async function positionElement(
  tabId: number,
  delta: number | null,
  padding: number
): Promise<ElementView | null> {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (elementAttr: string, scrollDelta: number | null, pad: number) => {
      const el = document.querySelector(`[${elementAttr}]`)
      if (!el) return null
      // 送り幅と同じく、innerHeight は切り上がることがあり横スクロールバーも含むので、本文の高さを切り捨てる
      const viewHeight = () =>
        Math.floor(window.visualViewport?.height ?? window.innerHeight)
      const viewWidth = () =>
        Math.min(document.documentElement.clientWidth, window.innerWidth)
      const docTop = () => -window.scrollY
      const docBottom = () =>
        Math.max(
          document.documentElement.scrollHeight,
          document.scrollingElement?.scrollHeight ?? 0
        ) - window.scrollY
      if (scrollDelta === null) {
        // 余白を含めた範囲が全部見えていればそのまま。見えていなければ要素を見せ（祖先のスクロール要素も動く）、
        // 余白の分を window で合わせる
        const padded = () => {
          const rect = el.getBoundingClientRect()
          return {
            top: Math.max(docTop(), rect.top - pad),
            bottom: Math.min(docBottom(), rect.bottom + pad),
            left: rect.left - pad,
            right: rect.right + pad
          }
        }
        let area = padded()
        const visible =
          area.top >= 0 &&
          area.left >= 0 &&
          area.bottom <= viewHeight() &&
          area.right <= viewWidth()
        if (!visible) {
          el.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" })
          area = padded()
          const fits = area.bottom - area.top <= viewHeight()
          const shift =
            !fits || area.top < 0
              ? area.top
              : area.bottom > viewHeight()
                ? area.bottom - viewHeight()
                : 0
          if (shift !== 0) window.scrollBy({ left: 0, top: shift, behavior: "instant" })
        }
      } else {
        window.scrollBy({ left: 0, top: scrollDelta, behavior: "instant" })
      }
      const rect = el.getBoundingClientRect()
      return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        viewWidth: viewWidth(),
        viewHeight: viewHeight(),
        bounds: {
          left: -window.scrollX,
          top: docTop(),
          right:
            Math.max(
              document.documentElement.scrollWidth,
              document.scrollingElement?.scrollWidth ?? 0
            ) - window.scrollX,
          bottom: docBottom()
        }
      }
    },
    args: [ELEMENT_ATTR, delta, padding]
  })
  if (!result) return null
  // 余白を足した範囲を、撮る対象の矩形として返す
  const { bounds, viewWidth, viewHeight, ...rect } = result
  return { ...padRect(rect, padding, bounds), viewWidth, viewHeight }
}

/** captureElement で行った変更（目印・非表示・スクロール位置）を元に戻す。 */
async function restoreAfterElementCapture(
  tabId: number,
  original: { scrollX: number; scrollY: number }
): Promise<void> {
  await chrome.scripting
    .executeScript({
      target: { tabId },
      func: (
        styleId: string,
        attr: string,
        elementAttr: string,
        x: number,
        y: number
      ) => {
        document.querySelectorAll<HTMLElement>(`[${attr}]`).forEach((el) => {
          el.removeAttribute(attr)
        })
        const state = window as unknown as {
          __wvrElementScroll?: [Element, number, number][]
        }
        const saved = state.__wvrElementScroll ?? []
        document.querySelectorAll(`[${elementAttr}]`).forEach((el) => {
          // scrollIntoView で動いた祖先のスクロール要素を、撮影前の位置に戻す
          for (let node = el.parentElement; node; node = node.parentElement) {
            if (node === document.documentElement || node === document.body) break
            const entry = saved.find(([s]) => s === node)
            node.scrollTo({
              top: entry?.[1] ?? 0,
              left: entry?.[2] ?? 0,
              behavior: "instant"
            })
          }
          el.removeAttribute(elementAttr)
        })
        delete state.__wvrElementScroll
        window.scrollTo({ left: x, top: y, behavior: "instant" })
        document.getElementById(styleId)?.remove()
      },
      args: [
        FIXED_ELEMENTS_STYLE_ID,
        HIDDEN_ATTR,
        ELEMENT_ATTR,
        original.scrollX,
        original.scrollY
      ]
    })
    .catch(() => undefined)
}

/**
 * ユーザーが選んだ要素（目印 ELEMENT_ATTR）だけを撮る。
 *
 * - 画面に収まる要素は 1 枚撮って、要素の矩形で切り抜く
 * - 縦に長い要素は window をスクロールして、各タイルの「要素とビューポートの重なり」をつなぐ
 *   （横にはみ出す部分は撮らない。ページ全体と同じく、横スクロールは見ない）
 * - 要素が fixed の中にあるときはスクロールしても動かないので、見えている部分だけを撮る
 * - 要素の外の fixed / sticky は 1 枚目から隠し、要素の中の sticky は 1 枚目だけ写す
 * - 画像は最後に要素の CSS px の大きさへ縮小する（表示部分・ページ全体と同じ、描画エリアの倍率）
 * @returns 指定形式の data URL
 */
export async function captureElement(
  tabId: number,
  windowId: number,
  format: ImageFormat = "png",
  padding = 0
): Promise<string> {
  const metrics = await measureElement(tabId)
  if (!metrics) throw new Error(t("errPickedAreaMissing"))
  const { dpr, exactViewportWidth, scrollX, scrollY, inFixed } = metrics
  if (metrics.width < 1 || metrics.height < 1) throw new Error(t("errElementEmpty"))

  await injectCaptureStyle(tabId)
  try {
    await hideAroundElement(tabId, false)
    let canvas: OffscreenCanvas | null = null
    let ctx: OffscreenCanvasRenderingContext2D | null = null
    let realDpr = dpr
    let tileWidth = 0
    let elementHeight = metrics.height
    /** 横の切り出し位置（実ピクセル）。縦にしかスクロールしないので 1 枚目で決まる。 */
    let crop = { start: 0, length: 0 }
    /** 撮り終えた高さ（要素の上端からの CSS px）。 */
    let covered = 0
    /** 直前のタイルでの要素の上端（ビューポート基準の CSS px）。 */
    let lastTop = 0

    for (let tile = 0; tile < MAX_TILES; tile++) {
      const overlap = Number.isInteger(realDpr) ? 0 : 1
      const view = await positionElement(
        tabId,
        tile === 0 ? null : nextScrollDelta(lastTop, covered, overlap),
        padding
      )
      if (!view) throw new Error(t("errPickedAreaMissing"))
      await wait(SCROLL_SETTLE_MS)
      if (tile === 1) {
        await hideAroundElement(tabId, true)
        await wait(HIDE_SETTLE_MS)
      }

      const bitmap = await createImageBitmap(
        dataUrlToBlob(await captureTilePng(windowId))
      )
      try {
        const slice = visibleSlice(view, {
          width: view.viewWidth,
          height: view.viewHeight
        })
        if (!slice) {
          if (tile === 0) throw new Error(t("errElementNotVisible"))
          break
        }
        if (!canvas) {
          tileWidth = bitmap.width
          realDpr = bitmap.width / exactViewportWidth || dpr
          elementHeight = view.height
          crop = toDevice(slice.left, slice.width, realDpr)
          if (crop.length > MAX_CANVAS_DIMENSION) {
            throw new Error(
              t("errPageTooLarge", {
                width: Math.round(view.width),
                height: Math.round(view.height)
              })
            )
          }
          const maxHeight = Math.min(
            MAX_CANVAS_DIMENSION,
            Math.floor(MAX_CANVAS_AREA / Math.max(1, crop.length))
          )
          const fullHeight = Math.round(
            (inFixed ? slice.height : elementHeight) * realDpr
          )
          canvas = new OffscreenCanvas(
            crop.length,
            Math.max(1, Math.min(fullHeight, maxHeight))
          )
          ctx = canvas.getContext("2d")
          if (!ctx) throw new Error(t("errCanvas"))
        } else if (slice.localTop + slice.height <= covered) {
          break // これ以上進まない（ページの下端に着いた）
        }
        const source = toDevice(slice.top, slice.height, realDpr)
        const destY = inFixed ? 0 : Math.round(slice.localTop * realDpr)
        ctx?.drawImage(
          bitmap,
          crop.start,
          source.start,
          crop.length,
          source.length,
          0,
          destY,
          crop.length,
          source.length
        )
        covered = slice.localTop + slice.height
        lastTop = view.top
      } finally {
        bitmap.close()
      }
      if (inFixed || covered >= elementHeight - 0.5) break
      if (covered * realDpr >= canvas.height) break // キャンバスの上限に着いた
      await wait(CAPTURE_INTERVAL_MS)
    }
    if (!canvas) throw new Error(t("errCaptureFailed"))

    // 撮り終えた高さで切り詰める（ページの下端やタイル数の上限で止まった場合）
    const drawnHeight = inFixed
      ? canvas.height
      : Math.min(canvas.height, Math.round(covered * realDpr))
    let output: OffscreenCanvas = canvas
    if (drawnHeight > 0 && drawnHeight < canvas.height) {
      output = new OffscreenCanvas(canvas.width, drawnHeight)
      output.getContext("2d")?.drawImage(canvas, 0, 0)
    }

    const area = await getDrawingArea(await chrome.tabs.get(tabId))
    if (area) {
      const zoom = await chrome.tabs.getZoom(tabId).catch(() => null)
      const scale = getDrawingAreaScale(zoom, dpr, tileWidth, area.actual.width)
      const size = {
        width: Math.max(1, Math.round(output.width * scale)),
        height: Math.max(1, Math.round(output.height * scale))
      }
      if (size.width !== output.width || size.height !== output.height) {
        output = drawScaled(output, { width: output.width, height: output.height }, size)
      }
    }
    return await blobToDataUrl(await encodeCanvas(output, format))
  } finally {
    await restoreAfterElementCapture(tabId, { scrollX, scrollY })
  }
}

/**
 * ドラッグで囲んだ範囲（ビューポート基準の CSS px）を、画面に見えているとおりに撮る。
 * スクロールはせず、固定ヘッダーなども隠さない。大きさは「範囲の CSS px × 拡大率」で、
 * 選択中に表示した大きさ（element-picker の describeArea）と同じになる。
 * @returns 指定形式の data URL
 */
export async function captureRegion(
  tabId: number,
  windowId: number,
  region: Rect,
  format: ImageFormat = "png"
): Promise<string> {
  const [{ result: view }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      // メディアクエリの判定は丸められないので、二分探索で小数まで測る
      let low = 0
      let high = window.innerWidth + 2
      for (let i = 0; i < 24; i++) {
        const middle = (low + high) / 2
        if (window.matchMedia(`(min-width: ${middle}px)`).matches) low = middle
        else high = middle
      }
      return { dpr: window.devicePixelRatio || 1, exactViewportWidth: low }
    }
  })
  if (!view) throw new Error(t("errPageSize"))
  // 選択 UI が消えた画面が描かれるのを待つ
  await wait(SCROLL_SETTLE_MS)
  const bitmap = await createImageBitmap(dataUrlToBlob(await captureTilePng(windowId)))
  try {
    const realDpr = bitmap.width / view.exactViewportWidth || view.dpr
    const area = await getDrawingArea(await chrome.tabs.get(tabId))
    const zoom = await chrome.tabs.getZoom(tabId).catch(() => null)
    /** 実ピクセルから画像への縮小の倍率。 */
    const scale = area
      ? getDrawingAreaScale(zoom, view.dpr, bitmap.width, area.actual.width)
      : 1
    /** CSS px から画像への倍率。ふだんは拡大率そのもの（画像の幅から求めると、丸めの分だけずれる）。 */
    const cssToImage =
      zoom && Math.abs(scale - zoom / view.dpr) < 1e-9 ? zoom : realDpr * scale
    const size = {
      width: Math.max(1, Math.round(region.width * cssToImage + 1e-4)),
      height: Math.max(1, Math.round(region.height * cssToImage + 1e-4))
    }
    // 切り出す大きさは画像の大きさから逆算する（等倍のときに 1px の伸び縮みでぼけないように）
    const source = { width: size.width / scale, height: size.height / scale }
    const canvas = new OffscreenCanvas(size.width, size.height)
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error(t("errCanvas"))
    ctx.imageSmoothingQuality = "high"
    ctx.drawImage(
      bitmap,
      Math.max(
        0,
        Math.min(Math.round(region.left * realDpr), bitmap.width - source.width)
      ),
      Math.max(
        0,
        Math.min(Math.round(region.top * realDpr), bitmap.height - source.height)
      ),
      source.width,
      source.height,
      0,
      0,
      size.width,
      size.height
    )
    return await blobToDataUrl(await encodeCanvas(canvas, format))
  } finally {
    bitmap.close()
  }
}

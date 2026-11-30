/**
 * 要素の撮影で、各タイルから切り出す位置を求める計算。
 *
 * 単体テスト（node）から読み込むので、このファイルでは `~lib` などの別名を import しない。
 */

export interface Rect {
  left: number
  top: number
  width: number
  height: number
}

/** 要素のうち、ビューポートに見えている部分（CSS px）。 */
export interface VisibleSlice extends Rect {
  /** 見えている部分の上端が、要素の上端から何 px 下か。 */
  localTop: number
}

/**
 * 要素の矩形（ビューポート基準）とビューポートの重なりを返す。重ならなければ null。
 * view はスクロールバーを除いた表示領域の大きさ。
 */
export function visibleSlice(
  rect: Rect,
  view: { width: number; height: number }
): VisibleSlice | null {
  const left = Math.max(0, rect.left)
  const top = Math.max(0, rect.top)
  const right = Math.min(view.width, rect.left + rect.width)
  const bottom = Math.min(view.height, rect.top + rect.height)
  if (right - left <= 0 || bottom - top <= 0) return null
  return {
    left,
    top,
    width: right - left,
    height: bottom - top,
    localTop: top - rect.top
  }
}

/**
 * CSS px の範囲を実ピクセルにする。始点と終点を別々に丸めるので、隣り合う範囲の間にすき間ができない。
 */
export function toDevice(
  start: number,
  length: number,
  dpr: number
): { start: number; length: number } {
  const from = Math.round(start * dpr)
  return { start: from, length: Math.round((start + length) * dpr) - from }
}

/**
 * 次のタイルのために window をどれだけスクロールするか（CSS px）。
 * 撮り終えた位置（covered）がビューポートの上端に来るようにし、端数の拡大では overlap だけ重ねる。
 */
export function nextScrollDelta(
  rectTop: number,
  covered: number,
  overlap: number
): number {
  return rectTop + Math.max(0, covered - overlap)
}

/**
 * 要素の矩形を上下左右に padding（CSS px）だけ広げ、ページの範囲（bounds、ビューポート基準）で切る。
 * ページの上端や左端より外には広げない（何も描かれていない部分を画像に入れないため）。
 */
export function padRect(
  rect: Rect,
  padding: number,
  bounds: { left: number; top: number; right: number; bottom: number }
): Rect {
  const left = Math.max(bounds.left, rect.left - padding)
  const top = Math.max(bounds.top, rect.top - padding)
  const right = Math.min(bounds.right, rect.left + rect.width + padding)
  const bottom = Math.min(bounds.bottom, rect.top + rect.height + padding)
  return {
    left,
    top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top)
  }
}

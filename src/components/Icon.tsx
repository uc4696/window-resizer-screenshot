import adjustmentsHorizontal from "data-text:../../icons/adjustments-horizontal.svg"
import appWindow from "data-text:../../icons/app-window.svg"
import brandBluesky from "data-text:../../icons/brand-bluesky.svg"
import brandFacebook from "data-text:../../icons/brand-facebook.svg"
import brandLine from "data-text:../../icons/brand-line.svg"
import brandLinkedin from "data-text:../../icons/brand-linkedin.svg"
import brandReddit from "data-text:../../icons/brand-reddit.svg"
import brandThreads from "data-text:../../icons/brand-threads.svg"
import brandX from "data-text:../../icons/brand-x.svg"
import camera from "data-text:../../icons/camera.svg"
import check from "data-text:../../icons/check.svg"
import click from "data-text:../../icons/click.svg"
import clock from "data-text:../../icons/clock.svg"
import copy from "data-text:../../icons/copy.svg"
import crop from "data-text:../../icons/crop.svg"
import download from "data-text:../../icons/download.svg"
import element from "data-text:../../icons/element.svg"
import pencil from "data-text:../../icons/pencil.svg"
import plus from "data-text:../../icons/plus.svg"
import screenshot from "data-text:../../icons/screenshot.svg"
import settings from "data-text:../../icons/settings.svg"
import share from "data-text:../../icons/share.svg"
import star from "data-text:../../icons/star.svg"
import viewportTall from "data-text:../../icons/viewport-tall.svg"
import viewportWide from "data-text:../../icons/viewport-wide.svg"
import xMark from "data-text:../../icons/x.svg"

/**
 * Tabler Icons（MIT License）。SVG は同梱ファイルをインライン展開する。
 * SVG 内の class="icon ..." はラッパー（.ui-icon）のスタイルと衝突して
 * サイズ崩れ・見切れの原因になるため、読み込み時に除去する。
 */
const stripClass = (svg: string): string => svg.replace(/\sclass="[^"]*"/, "")

const ICONS = {
  screenshot: stripClass(screenshot),
  "viewport-tall": stripClass(viewportTall),
  download: stripClass(download),
  copy: stripClass(copy),
  check: stripClass(check),
  click: stripClass(click),
  crop: stripClass(crop),
  element: stripClass(element),
  clock: stripClass(clock),
  "brand-x": stripClass(brandX),
  "brand-facebook": stripClass(brandFacebook),
  "brand-line": stripClass(brandLine),
  "brand-threads": stripClass(brandThreads),
  "brand-bluesky": stripClass(brandBluesky),
  "brand-linkedin": stripClass(brandLinkedin),
  "brand-reddit": stripClass(brandReddit),
  "adjustments-horizontal": stripClass(adjustmentsHorizontal),
  settings: stripClass(settings),
  star: stripClass(star),
  "app-window": stripClass(appWindow),
  camera: stripClass(camera),
  pencil: stripClass(pencil),
  plus: stripClass(plus),
  share: stripClass(share),
  x: stripClass(xMark),
  "viewport-wide": stripClass(viewportWide)
} as const

export type IconName = keyof typeof ICONS

/**
 * SVG をインライン展開して表示する。色は currentColor のため CSS の color で指定する。
 * 装飾用のため、読み上げ・フォーカス対象外（ラベルは親ボタンの title / aria-label で付与する）。
 */
export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  // Plasmo のビルド（SVG 最適化）で viewBox が除去されるため、ここで 24x24 の viewBox を補う。
  // viewBox がないと width / height を変えても縮小されず、枠からはみ出して一部しか見えなくなる。
  const html = ICONS[name]
    .replace(/\swidth="[^"]*"/, ` width="${size}"`)
    .replace(/\sheight="[^"]*"/, ` height="${size}"`)
    .replace(/<svg(?![^>]*\sviewBox=)/, '<svg viewBox="0 0 24 24"')
  return (
    <span
      className="ui-icon"
      aria-hidden="true"
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

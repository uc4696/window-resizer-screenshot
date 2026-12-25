import type { ImageFormat, PresetGroup, SizePreset, ThemeSetting } from "./types"

/** 選択可能なスクリーンショット形式（表示順）。 */
export const IMAGE_FORMATS: ImageFormat[] = ["png", "webp", "jpeg", "pdf"]

/** 形式ごとの MIME タイプ。 */
export const IMAGE_MIME_TYPES: Record<ImageFormat, string> = {
  png: "image/png",
  webp: "image/webp",
  jpeg: "image/jpeg",
  pdf: "application/pdf"
}

/** 形式ごとのファイル拡張子。 */
export const IMAGE_EXTENSIONS: Record<ImageFormat, string> = {
  png: "png",
  webp: "webp",
  jpeg: "jpg",
  pdf: "pdf"
}

/** Chrome ウェブストアの拡張機能ページ（X共有の投稿に使用）。 */
export const STORE_URL =
  "https://chromewebstore.google.com/detail/kaikockbajglbkgoeepfbamdknadhiji"

/** ストアのレビューのページ（評価のお願いの［ストアで評価する］で開く）。 */
export const STORE_REVIEW_URL = `${STORE_URL}/reviews`

/**
 * 解像度テンプレート（プリセット）。アスペクト比ごとにグループ化されている。
 * ウィンドウ基準の場合はウィンドウサイズに、
 * ビューポート基準の場合はビューポートサイズにそのまま適用される
 * （個別に設定されたオフセットがある場合はそれを加算する）。
 */
export const PRESET_GROUPS: PresetGroup[] = [
  {
    id: "16-9",
    labelKey: "presetGroup169",
    short: "16:9",
    presets: [
      { id: "hd", short: "720p", label: "HD (1280×720)", width: 1280, height: 720 },
      { id: "wxga", short: "768p", label: "WXGA (1366×768)", width: 1366, height: 768 },
      { id: "hdplus", short: "900p", label: "HD+ (1600×900)", width: 1600, height: 900 },
      { id: "fhd", short: "1080p", label: "FHD (1920×1080)", width: 1920, height: 1080 }
    ]
  },
  {
    id: "4-3",
    labelKey: "presetGroup43",
    short: "4:3",
    presets: [
      { id: "vga", short: "VGA", label: "VGA (640×480)", width: 640, height: 480 },
      { id: "svga", short: "SVGA", label: "SVGA (800×600)", width: 800, height: 600 },
      { id: "xga", short: "XGA", label: "XGA (1024×768)", width: 1024, height: 768 },
      { id: "uxga", short: "UXGA", label: "UXGA (1600×1200)", width: 1600, height: 1200 }
    ]
  }
]

/** すべてのプリセットをフラットな配列で取得する。 */
export const SIZE_PRESETS: SizePreset[] = PRESET_GROUPS.flatMap((g) => g.presets)

/** カスタムサイズの現実的な最小値・最大値（px） */
export const MIN_SIZE = 200
export const MAX_SIZE_FALLBACK = 4096

/** ストレージキー */
export const STORAGE_KEYS = {
  customSizes: "custom-sizes",
  settings: "settings",
  presetOffsets: "preset-offsets",
  sizeMode: "size-mode",
  captureDelay: "capture-delay"
} as const

/** 選んだ部分の周りの余白の上限（CSS px）。 */
export const MAX_PICK_PADDING = 50

/** 既定の設定値 */
export const DEFAULT_SETTINGS = {
  captureDirName: "Captures",
  storageArea: "local" as "local" | "sync",
  language: "auto" as "auto" | "ja" | "en",
  theme: "auto" as ThemeSetting,
  imageFormat: "png" as ImageFormat,
  /** スクロール領域を撮るとき、外枠（最初の1画面）と領域の下の部分も含めるか。 */
  scrollAreaIncludeFrame: false,
  /** ページの一部・スクロール付きの部分を選んで撮るとき、周りに広げる幅（CSS px）。 */
  pickPadding: 0,
  /** リサイズで画面からはみ出すときに、位置をずらして画面内に収めるか。 */
  keepWindowOnScreen: true,
  /** ショートカットの枠に割り当てたカスタムサイズの id（空き枠は ""）。 */
  customSizeSlots: [] as string[]
}

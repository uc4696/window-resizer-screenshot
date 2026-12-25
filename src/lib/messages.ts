/**
 * picked: ページ上でユーザーが選んだスクロール範囲（目印付きの要素）を、中身を伸ばして撮る。
 * element: ページ上でユーザーが選んだ要素（目印付き）の矩形を撮る。
 * region: ページ上でユーザーがドラッグで囲んだ範囲（CaptureRequest.region）を、見えているとおりに撮る。
 */
export type CaptureMode = "visible" | "full-page" | "picked" | "element" | "region"

/**
 * download: 設定の形式で保存（受け付けた時点で応答し、結果はツールバーのバッジで知らせる）
 * copy: クリップボード用に PNG の data URL を返す。
 */
export type CaptureAction = "download" | "copy"

/** ドラッグで囲んだ範囲（ビューポート基準の CSS px）。 */
export interface CaptureRegion {
  left: number
  top: number
  width: number
  height: number
}

export interface CaptureRequest {
  type: "capture-screenshot"
  mode: CaptureMode
  /** 省略時は download。 */
  action?: CaptureAction
  /** mode が region のときの範囲。 */
  region?: CaptureRegion
  /** 撮影までに待つ秒数（download のみ）。カウントダウンはツールバーのバッジに出す。 */
  delaySeconds?: number
}

export interface CaptureResponse {
  ok: boolean
  error?: string
  downloadId?: number
  filename?: string
  /** action が copy の場合のみ。PNG の data URL。 */
  dataUrl?: string
}

export type BadgeKind = "busy" | "ok" | "error"

/** 送信元タブのツールバーアイコンにバッジを出す（範囲選択からのコピー結果の通知に使う）。 */
export interface BadgeRequest {
  type: "capture-badge"
  kind: BadgeKind
}

export type ExtensionMessage = CaptureRequest | BadgeRequest

// ストアと LP の撮影・書き出しのスクリプトが共通で使う部品。
// ブラウザは画面に出さない（ヘッドレス）ので、撮影中も PC の作業を止めない。
const path = require("path")
const fs = require("fs")
const os = require("os")
const http = require("http")

const ROOT = path.resolve(__dirname, "..")
const { chromium } = require(path.join(ROOT, "node_modules/@playwright/test"))

/** Chrome for Testing の場所。CHROME_PATH → executable-path.txt → 取得済みの中で一番新しいもの、の順に探す。 */
function chromePath() {
  const dir = path.join(ROOT, ".chrome-for-testing")
  const recorded = path.join(dir, "executable-path.txt")
  const installed = fs.existsSync(path.join(dir, "chrome"))
    ? fs
        .readdirSync(path.join(dir, "chrome"))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
        .map((name) => path.join(dir, "chrome", name, "chrome-win64/chrome.exe"))
    : []
  const found = [
    process.env.CHROME_PATH,
    fs.existsSync(recorded) && fs.readFileSync(recorded, "utf8").trim(),
    ...installed
  ].find((p) => p && fs.existsSync(p))
  if (!found) throw new Error("Chrome for Testing がありません。npm run test:install-browser を実行してください。")
  return found
}

const launchBrowser = () => chromium.launch({ executablePath: chromePath() })

// 撮影する PC の画面に左右されないよう、広い画面として押せるプリセットを揃える
const fakeScreen = () => {
  const v = { width: 2560, height: 1440, availWidth: 2560, availHeight: 1392 }
  for (const k of Object.keys(v)) Object.defineProperty(screen, k, { get: () => v[k] })
}

// 今のサイズの数字を差し替え、同じサイズのプリセットだけを強調する
// （size-value は 数字・×・数字 の並びで、ウィンドウ → ビューポートの順）
const setSizes = ([win, vp]) => {
  document.querySelectorAll(".size-value").forEach((el, i) => {
    const [w, h] = (i === 0 ? win : vp).split("x")
    el.firstChild.textContent = w
    el.lastChild.textContent = h
  })
  document.querySelectorAll("[data-size]").forEach((el) => {
    el.classList.toggle("is-current", el.dataset.size === vp)
  })
}

/**
 * デモページ（store/screenshots/demo-page.html）を開いた状態の拡張機能を用意する。
 * E2E と同じく、本番ビルドの複製に host_permissions だけを足して読み込む（配布物は変更しない）。
 */
async function openExtension({ lang, deviceScaleFactor, viewport = { width: 1100, height: 680 } }) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "wvr-shoot-"))
  const ext = path.join(work, "extension")
  fs.cpSync(path.join(ROOT, "build/chrome-mv3-prod"), ext, { recursive: true })
  const manifestPath = path.join(ext, "manifest.json")
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"))
  manifest.host_permissions = ["<all_urls>"]
  fs.writeFileSync(manifestPath, JSON.stringify(manifest))

  const html = fs.readFileSync(path.join(__dirname, "screenshots/demo-page.html"))
  const server = http.createServer((_, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
    res.end(html)
  })
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok))

  const ctx = await chromium.launchPersistentContext(path.join(work, "profile"), {
    executablePath: chromePath(),
    headless: true,
    // Playwright の既定では拡張機能が無効になる
    ignoreDefaultArgs: ["--disable-extensions"],
    viewport,
    deviceScaleFactor,
    colorScheme: "light",
    args: [
      `--disable-extensions-except=${ext}`,
      `--load-extension=${ext}`,
      `--lang=${lang === "ja" ? "ja" : "en-US"}`,
      "--no-first-run"
    ]
  })
  await ctx.addInitScript(fakeScreen)
  const [running] = ctx.serviceWorkers()
  const sw = running ?? (await ctx.waitForEvent("serviceworker"))
  const id = new URL(sw.url()).host

  const target = await ctx.newPage()
  await target.goto(`http://127.0.0.1:${server.address().port}/?lang=${lang}`)
  await target.waitForTimeout(500)

  return {
    ctx,
    target,
    /** popup の「アクティブタブ」をデモページに差し替えて開く（tests/e2e/fixtures.ts と同じ方法）。 */
    async openPopup({ colorScheme = "light" } = {}) {
      await target.bringToFront()
      const info = await sw.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
        return { tabId: tab.id, windowId: tab.windowId }
      })
      const popup = await ctx.newPage()
      await popup.emulateMedia({ colorScheme })
      await popup.setViewportSize({ width: 300, height: 640 })
      await popup.addInitScript(({ tabId, windowId }) => {
        const orig = chrome.tabs.query.bind(chrome.tabs)
        chrome.tabs.query = (q) =>
          q?.active && q?.currentWindow ? chrome.tabs.get(tabId).then((t) => [t]) : orig(q)
        chrome.windows.getCurrent = () => chrome.windows.get(windowId)
      }, info)
      await popup.goto(`chrome-extension://${id}/popup.html`)
      // ［選んで撮る］が押せるようになるまで待つ（薄い色のまま撮らないように）
      await popup.locator(".pick-button:enabled").waitFor()
      await popup.waitForTimeout(500)
      return popup
    },
    async openOptions() {
      const options = await ctx.newPage()
      await options.setViewportSize({ width: 900, height: 1400 })
      await options.goto(`chrome-extension://${id}/options.html`)
      await options.locator(".options-section").first().waitFor()
      await options.waitForTimeout(500)
      return options
    },
    async close() {
      await ctx.close()
      server.close()
      fs.rmSync(work, { recursive: true, force: true })
    }
  }
}

/** 言語ごとに同時に走らせる。 */
const eachLang = (run) => Promise.all(["ja", "en"].map(run))

const main = (run) =>
  run().catch((e) => {
    console.error(e)
    process.exit(1)
  })

module.exports = { ROOT, launchBrowser, openExtension, setSizes, eachLang, main }

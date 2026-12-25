// LP 用のポップアップ画像と、ステップ画像の背景に使うデモページを撮る（本番ビルド、ja/en × 状態ごとに3倍）。
// 使い方: node store/lp/shoot-lp.cjs <出力フォルダ>
// 出力: popup-<lang>-<state>.png / page-<lang>.png（1920×993 のビューポートで見たデモページ）と、
//       合成で注釈を置く位置の boxes.json（CSS px、.popup-root 基準）
const path = require("path")
const fs = require("fs")
const { openExtension, setSizes, eachLang, main } = require("../shoot-common.cjs")
const [OUT] = process.argv.slice(2)

// state: [表示するウィンドウ値, ビューポート値, FHD のボタンをホバーするか]
const STATES = {
  hero: ["1936x1175", "1920x1080", false],
  step2: ["1936x1096", "1920x993", true],
  step3: ["1936x1096", "1920x993", false]
}

main(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const boxes = {}
  await eachLang(async (lang) => {
    const app = await openExtension({ lang, deviceScaleFactor: 3 })
    for (const [state, [win, vp, hover]] of Object.entries(STATES)) {
      const p = await app.openPopup()
      await p.locator(".mode-button").nth(1).click()
      await p.waitForTimeout(300)
      await p.evaluate(setSizes, [win, vp])
      const root = p.locator(".popup-root")
      const rb = await root.boundingBox()
      const rel = async (loc) => {
        const b = await loc.boundingBox()
        return { x: b.x - rb.x, y: b.y - rb.y, w: b.width, h: b.height }
      }
      const fhd = p.locator('[data-size="1920x1080"]')
      boxes[`${lang}-${state}`] = {
        root: { w: rb.width, h: rb.height },
        fhd: await rel(fhd),
        fhdTitle: await fhd.getAttribute("title"),
        visibleDownload: await rel(p.locator(".icon-button").first())
      }
      if (hover) await fhd.hover()
      else await p.mouse.move(0, 0)
      await p.waitForTimeout(300)
      await root.screenshot({ path: path.join(OUT, `popup-${lang}-${state}.png`) })
      await p.close()
    }
    await app.target.setViewportSize({ width: 1920, height: 993 })
    await app.target.waitForTimeout(300)
    await app.target.screenshot({ path: path.join(OUT, `page-${lang}.png`), scale: "css" })
    await app.close()
  })
  fs.writeFileSync(path.join(OUT, "boxes.json"), JSON.stringify(boxes, null, 2))
})

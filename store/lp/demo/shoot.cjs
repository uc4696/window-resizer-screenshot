// LP のデモ動画の素材を撮る。本番ビルドのポップアップを、状態ごとに 3 倍で撮影する（ja / en）。
// 使い方: node store/lp/demo/shoot.cjs <作業フォルダ>
// 出力: popup-<lang>-<a|b|c>.png と、カーソルの行き先の boxes-<lang>.json（CSS px、.popup-root 基準）
const path = require("path")
const fs = require("fs")
const { openExtension, setSizes, eachLang, main } = require("../../shoot-common.cjs")
const [OUT] = process.argv.slice(2)

main(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  await eachLang(async (lang) => {
    const app = await openExtension({ lang, deviceScaleFactor: 3 })
    const p = await app.openPopup()
    const root = p.locator(".popup-root")
    const shot = async (state, mode, sizes) => {
      await p.locator(".mode-button").nth(mode).click()
      await p.mouse.move(0, 0)
      await p.waitForTimeout(300)
      await p.evaluate(setSizes, sizes)
      await p.waitForTimeout(250)
      await root.screenshot({ path: path.join(OUT, `popup-${lang}-${state}.png`) })
    }
    await shot("a", 0, ["1416x735", "1400x640"])
    await shot("b", 1, ["1416x735", "1400x640"])
    await shot("c", 1, ["1296x815", "1280x720"])

    const rb = await root.boundingBox()
    const center = async (loc) => {
      const b = await loc.boundingBox()
      return { x: b.x - rb.x + b.width / 2, y: b.y - rb.y + b.height / 2 }
    }
    const download = (mode) => p.locator(`[data-capture-mode="${mode}"] .icon-button`).first()
    const boxes = {
      root: { w: rb.width, h: rb.height },
      viewport: await center(p.locator(".mode-button").nth(1)),
      p720: await center(p.locator('[data-size="1280x720"]')),
      visibleDownload: await center(download("visible")),
      fullDownload: await center(download("full-page"))
    }
    fs.writeFileSync(path.join(OUT, `boxes-${lang}.json`), JSON.stringify(boxes, null, 2))
    await app.close()
  })
})

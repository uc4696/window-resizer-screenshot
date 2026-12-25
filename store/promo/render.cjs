// プロモタイル（440×280）を書き出す。<作業フォルダ> には shoot.cjs の出力を置いておく。
// 使い方: node store/promo/render.cjs <作業フォルダ> <出力フォルダ>
// 出力: promo-tile-440x280.<lang>.png（確認用の @2x は <作業フォルダ> に出す）
const path = require("path")
const fs = require("fs")
const { pathToFileURL } = require("url")
const { ROOT, launchBrowser, eachLang, main } = require("../shoot-common.cjs")
const [WORK, OUT] = process.argv.slice(2)

main(async () => {
  fs.copyFileSync(path.join(__dirname, "tile.html"), path.join(WORK, "tile.html"))
  fs.copyFileSync(path.join(ROOT, "assets/icon128.png"), path.join(WORK, "icon128.png"))
  const b = await launchBrowser()
  await eachLang(async (lang) => {
    for (const dsf of [1, 2]) {
      const p = await b.newPage({ viewport: { width: 440, height: 280 }, deviceScaleFactor: dsf })
      await p.goto(pathToFileURL(path.join(WORK, "tile.html")).href + "?lang=" + lang)
      await p.waitForTimeout(500)
      const name = `promo-tile-440x280.${lang}${dsf === 2 ? "@2x" : ""}.png`
      await p.screenshot({ path: path.join(dsf === 1 ? OUT : WORK, name) })
      await p.close()
    }
  })
  await b.close()
})

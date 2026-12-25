# プライバシーへの取り組み（ダッシュボード入力用）

ダッシュボードの「プライバシーへの取り組み」タブは言語別の入力欄がないため、英語の文面を貼り付ける。日本語は確認用の訳。

## 単一用途の説明（Single purpose）

```text
Resize the browser window or viewport to a specified size and capture screenshots of the current page (visible area, full page, or a selected scrollable area, part or dragged area of the page) at that size.
```

（訳）ブラウザのウィンドウ／ビューポートを指定サイズに変更し、そのサイズで現在のページのスクリーンショット（表示部分・ページ全体・選んだスクロール範囲、ページの一部、ドラッグで囲んだ範囲）を撮影する。

## 権限の用途（Permission justification）

### activeTab

```text
Used only when the user clicks the toolbar icon or presses a keyboard shortcut they assigned, to work on the current tab: capture screenshots with chrome.tabs.captureVisibleTab, and run scripts on that page. No other tabs are accessed.
```

（訳）ユーザーがツールバーアイコンか、自分で割り当てたショートカットのキーを押したときだけ、現在のタブを対象に使う。スクリーンショット撮影、そのページでのスクリプト実行。他のタブにはアクセスしない。

### scripting

```text
Injects scripts into the current tab (granted via activeTab) to: read the display scale and display size when resizing with a keyboard shortcut; scroll the page or an inner scrollable area and temporarily hide fixed/sticky elements for full-page screenshots, then restore them; detect scrollable areas on the page; show an on-page selection UI that lets the user click a scrollable area to download or copy a screenshot of it; and show an on-page selection UI that lets the user click a part of the page (an element) or drag over an area to download or copy a screenshot of just that part, scrolling the page to capture parts taller than the screen and restoring the scroll position afterwards. The scripts run only after a user action and do not collect or send any page content.
```

（訳）activeTab で許可された現在のタブにスクリプトを注入し、次を行う。ショートカットでリサイズするときの表示スケールとディスプレイのサイズの読み取り、ページ全体撮影のためのページ／内側のスクロール範囲のスクロールと fixed・sticky 要素の一時的な非表示（撮影後に元へ戻す）、ページ上のスクロール範囲の検出、スクロール範囲をクリックで選んでダウンロード／コピーするための選択 UI の表示、ページの一部（要素）をクリックで選ぶか、範囲をドラッグで囲んで、その部分だけをダウンロード／コピーするための選択 UI の表示（画面より長い部分はページをスクロールして撮り、撮影後にスクロール位置を戻す）。ユーザー操作の後にだけ実行し、ページの内容を収集・送信しない。

### storage

```text
Stores the user's settings locally: preset offsets, save folder name, file format, language, theme, the last selected size mode, the capture timer, the custom sizes assigned to shortcut slots, and capture options. Custom sizes are also stored locally by default; only if the user chooses sync, they are stored in chrome.storage.sync and synced through the user's Google Account. The user can export these settings to a file on their computer and import such a file; the file is created and read locally. Also stores locally the installation date and whether the store rating request was answered, and keeps the last requested viewport size for each window in chrome.storage.session until the browser is closed. Screenshots are never stored here, and nothing is sent to the developer or any other server.
```

（訳）ユーザーの設定（プリセットのオフセット、保存先フォルダ名、保存形式、言語、テーマ、最後に選んだサイズ基準、タイマーの秒数、ショートカットの枠に割り当てたカスタムサイズ、撮影のオプション）をローカルに保存する。カスタムサイズも既定ではローカルに保存し、ユーザーが同期を選んだときだけ chrome.storage.sync に保存して、ユーザーの Google アカウントで同期する。ユーザーはこの設定を PC のファイルに書き出し、読み込める（ファイルの作成と読み取りは PC の中だけで行う）。あわせて、インストール日時とストアの評価のお願いへの回答をローカルに保存し、ウィンドウごとに最後に指定したビューポートのサイズをブラウザを閉じるまで chrome.storage.session に持つ。スクリーンショットはここに保存しない。開発者やほかのサーバーへは何も送信しない。

### downloads

```text
Saves the captured screenshot as an image file (PNG / WebP / JPEG) or a PDF file into the user's Downloads folder, in the subfolder name the user specified.
```

（訳）撮影したスクリーンショットを画像ファイル（PNG / WebP / JPEG）か PDF ファイルとして、ユーザーが指定したサブフォルダ名でダウンロードフォルダに保存する。

## リモートコード

使用していない（「いいえ、リモートコードを使用していません」）。

## データの使用

収集するユーザーデータはなし。3 つの宣言（承認された用途以外で第三者に販売しない／中心機能と無関係な目的で使用・転送しない／信用力の判断や融資目的で使用・転送しない）にすべてチェック。

# TMS 舞蹈工作室網站

前台：https://dark-sky-6458.tmscrew2025.workers.dev
後台：https://dark-sky-6458.tmscrew2025.workers.dev/admin

整個網站是一支 Cloudflare Worker（`dark-sky-6458`）。**推上 `main` 分支後，Cloudflare 會自動部署**，約 1 分鐘內上線。

## 什麼東西放在哪裡

| 內容 | 放在哪 | 怎麼改 |
|---|---|---|
| 文字、圖片、課表、老師、方案、表單連結 | Cloudflare KV | 在後台改，按「發布」 |
| 帳號、學員資料、上傳的圖片 | Cloudflare KV | 後台 |
| 網站的程式與版面 | 這個 GitHub 儲存庫 | 改程式碼後推上 `main` |
| 帳號設定碼 `SETUP_CODE` | Cloudflare Secrets | Cloudflare 後台 → Worker → 設定 → 變數與機密 |

所以只改內容的話不用碰 GitHub；GitHub 是給版面、功能的修改用的。

## 檔案

```
src/worker.js              伺服器端：路由、登入、內容 API、圖片、表單送出、學員資料
src/default.json           KV 沒有內容時用的預設內容
src/client/front.html      前台頁面（已壓縮）
src/client/admin.html      後台頁面（已壓縮）
src/client/forms.client.js 網站內的表單填寫視窗（/forms.js）
wrangler.toml              Cloudflare 部署設定（Worker 名稱、KV 綁定）
```

`front.html` 裡的 `"__TMS_CONTENT__"` 會在每次載入時被換成 KV 裡的內容，不要刪掉。

## 本機測試

```bash
npm install
npm run dev          # http://localhost:8787 ，用本機的假 KV，不會動到正式資料
```

本機第一次建立後台帳號需要設定碼：在專案根目錄建立 `.dev.vars`，寫一行 `SETUP_CODE=任意測試碼`（這個檔案不會被上傳）。

## 手動部署（通常不需要）

```bash
npx wrangler login
npm run deploy
```

## 表單

預約、購課、會員卡三份 Google 表單在後台「表單」分頁設定。改了表單的題目或選項，要回後台按「同步」再發布。學員在網站內填寫，伺服器會代為送到 Google 表單，資料進回應試算表。Google 表單不能開啟「限制只能回覆 1 次」或「收集已驗證的電子郵件」，否則會被 Google 擋下（401）。

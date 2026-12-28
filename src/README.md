# 網站程式

| 檔案 | 內容 |
|---|---|
| `worker.js` | 伺服器：網址路由、登入與帳號、內容讀寫、圖片、Google 表單解析與代送、學員資料 |
| `default.json` | KV 還沒有內容時用的預設內容 |
| `client/front.html` | 前台頁面（已壓縮）。裡面的 `"__TMS_CONTENT__"` 每次載入時會換成 KV 的內容，不要刪掉 |
| `client/admin.html` | 後台頁面（已壓縮） |
| `client/forms.client.js` | 網站內的表單填寫視窗，網址是 `/forms.js` |

`client/` 裡的檔案由 `wrangler.toml` 的 `[[rules]]` 以文字匯入 `worker.js`，部署時打包成一支 Worker。

## 網址

| 網址 | 說明 | 要登入 |
|---|---|---|
| `/` | 前台 | |
| `/admin` | 後台 | |
| `/forms.js` | 網站內表單的程式 | |
| `/img/<名稱>` | 後台上傳的圖片 | |
| `POST /api/submit` | 學員送出表單，伺服器檢查後代送到 Google 表單 | |
| `/api/setup`、`/api/login`、`/api/logout`、`/api/password` | 建立帳號（要設定碼）、登入、登出、改密碼 | 部分 |
| `/api/state`、`/api/content`、`/api/undo` | 讀取內容、發布、復原上一版 | ✓ |
| `/api/upload`、`/api/images` | 上傳、列出、刪除圖片 | ✓ |
| `POST /api/form/parse` | 讀取 Google 表單的題目、場次和分支 | ✓ |
| `/api/students`、`/api/students/<手機>` | 學員清單、單一學員的報名紀錄、刪除 | ✓ |

## KV 的資料

| 鍵 | 內容 |
|---|---|
| `content`、`content:prev`、`content:meta` | 網站內容、上一版（給「復原」用）、最後發布的人與時間 |
| `users`、`sess:*`、`fail:*` | 後台帳號、登入狀態（14 天）、登入失敗次數 |
| `img:*` | 上傳的圖片（每張最大 8 MB） |
| `stu:<手機>`、`sub:<手機>:<時間>` | 學員資料、每一筆報名內容 |
| `rl:*` | 表單送出次數限制（每個 IP 10 分鐘 20 次） |

## 安全

- 後台的寫入都要 `x-tms: 1` 標頭並檢查來源網域，防止別的網站冒用登入狀態。
- 登入 cookie 是 `HttpOnly; Secure; SameSite=Strict`。
- 學員送出的答案會先對照表單的題目與選項檢查，選項不符就要求重新整理。

## 網站背景

前台背景是兩層：上層是格紋圖樣，下層是固定在畫面上的漸層色（蜜桃橘 → 奶油黃 → 薄荷綠 → 水藍）。後台「主視覺」→「網站背景」可以選內建格紋、上傳圖樣重複拼貼、上傳整張圖鋪滿，或只留漸層。

內建的不規則格紋由 `tools/make-bg-grid.js` 產生（樣本：`docs/images/bg-grid.svg`）：把規則格子用週期剛好等於格子寬的位移場扭曲，扭曲點平均分散在 16 區，所以上下左右一定能無縫拼接，也不會有一邊特別規律。要換一種扭曲，改種子或參數重新產生，再換掉 `front.html` 裡 `--bgpat` 的預設值：

```bash
node tools/make-bg-grid.js 33 '{"T":720,"n":16,"waves":8,"wa":6,"bumps":16,"ba":[18,42],"br":[60,115],"sw":2}' grid.svg
```

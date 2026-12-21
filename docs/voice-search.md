# 語音搜尋

> CLAUDE.md 只留摘要與地雷；這份是現行完整設計。改語音相關程式（`script.js` 的語音區塊、`voice-search.js`、`/transcribeVoice`、首頁語音報表）之前先讀。對所有人開放，沒有開關、沒有偏好設定。

## 入口

- 篩選頁**完全沒勾選任何篩選**時（`hasAnyFilterSelected()`，跟 `#resetFiltersBtn` 的灰色條件同一個，故意比 `isSearchValid()` 更嚴格），查詢鈕的圖示從放大鏡換成麥克風（`.coral-btn`，紅色用 `--coral` 變數，不要寫死 hex）。有勾選任何篩選、瀏覽器不支援語音（`isVoiceSupported()` 為假，例如 Firefox）或麥克風權限被拒，一律維持放大鏡。網站會還原上次勾選的條件，所以回訪的使用者多半有勾選、看到的是放大鏡，要按重置才看得到麥克風。
- **沒有確認畫面**：比對出分店／老師／課程／星期／時段／教室後直接勾選並送出查詢。聖誕樹彩蛋只取代放大鏡、不影響麥克風：沒選任何篩選時照常是麥克風，選了篩選才是樹。
- **`#filterForm` 裡的文字輸入按 Enter 會觸發表單送出，沒勾篩選時就等於按下麥克風**：搜尋老師框是裡面唯一的文字輸入，它的 `keydown` 在 `micEligible()` 時攔下 Enter、只收起鍵盤（輸入法組字中的 Enter 不攔）；已經有勾選時維持 Enter 就查詢。表單裡新增任何文字輸入都要照辦。
- `#resetFiltersBtn`（清除所有篩選）也會呼叫 `cancelVoiceSearch()`，沒有語音在跑時呼叫也安全。

## 雙軌

桌面／Android 用瀏覽器原生 `SpeechRecognition`；**iOS／iPadOS 完全不走 SpeechRecognition**，改成錄音上傳 Worker、用 Workers AI 轉文字。原因：iOS 第二次之後 `onstart`／`onaudiostart` 照樣觸發、底層音訊卻送不到辨識引擎，是 iOS `AVAudioSession` 狀態管理的平台問題（WebKit Bug #317741 已修但還沒進穩定版，相關的 #321436 未修），JS 層面繞不過。

- 分流點是 `useRecorderVoice()`（`isIOS()` 且有 `MediaRecorder` 與 `getUserMedia`）；`isVoiceSupported()`＝兩條路徑擇一支援，`micEligible()` 與麥克風 Permissions API 查詢都看它。
- `isIOS()` 定義在語音區塊開頭（不要靠函式提升），含 `navigator.maxTouchPoints > 1` 辨識偽裝成 MacIntel 的 iPadOS，下載圖片的預覽視窗也用它。
- 兩條路徑的比對流程完全共用（`runVoiceProcessing()`）。

## 狀態機

`voiceRecognitionState` 單一四態字串：`"idle"`／`"starting"`（已按下、等權限視窗或 `onstart`）／`"listening"`／`"processing"`（收到結果、比對中；iOS 還包含上傳辨識）。

- `startVoiceSearch()` 一開始就設 `"starting"` 並鎖住（`setVoiceRecordingLock()`）：`#resetFiltersBtn`／`#notifyBtn` 變淡並 disabled（`.voice-dimmed`）、**六組篩選 checkbox 也一起 disable**、最愛晶片與分店區的距離／全選鈕也鎖住——不然聆聽或比對期間手動勾選會被語音結果的整組取代悄悄蓋掉，點最愛會直接進結果頁又被語音查詢蓋掉。**之後新增任何會改篩選或直接查詢的控制項，都要加進這個鎖。**
- `filterForm` 的 submit 監聽器：`"starting"`／`"processing"` 再點一律 return（所有平台，否則會落到 `performSearch("manual")` 跳出誤導的「請先選擇一些分店或老師」），`"listening"` 時是提前結束。
- **`starting`／`processing` 期間的每一個等待都要有上限**（等麥克風、上傳含讀回應內容、載入比對引擎），不然一卡住就停在這個狀態、篩選全被鎖住，只能重新整理。新增等待步驟比照辦理。
- 任何出口都要走 `resetVoiceUI()`，iOS 錄音的麥克風也靠它放開。
- 開了「減少動態效果」的使用者：SpeechRecognition 路徑保留靜態麥克風，不要只靠動畫表示聆聽中（圖示被藏起來又沒動畫會變成空的紅圓）；iOS 錄音路徑保留停止方塊與進度環（進度環是資訊），只拿掉脈動光暈與音量條。

## 提示文字與畫面

- **準備中／麥克風啟動中**：按下麥克風到真的開始收音之間（`"starting"`，兩條路徑都有）`#submitTooltip` 顯示單行「準備中」（`showVoicePreparingTooltip()`），進入 `"listening"` 時換成「聆聽中」，字一換就是「現在可以講了」的信號。等超過 `VOICE_STARTING_SLOW_MS`（750ms）還沒開始，才換成「麥克風啟動中」讓人知道為什麼比較久；暖啟動時只會看到「準備中」一閃。失敗、逾時、取消都經過 `resetVoiceUI()` → `hideVoiceTooltip()`，不會留著；權限視窗還沒按時會一直顯示到逾時或按完。
  - **純看實際等了多久，不預測冷暖**：沒有 API 能事先知道系統暖了沒（Permissions API 的 `prompt`／`granted` 也不能用，Chrome iOS 暖的時候照樣回報 `prompt`）。750ms 的門檻夾在 iPhone 實測的暖啟動（`getUserMedia` 約 0.4 秒以內）與冷啟動（約 1.2 秒以上）中間。我們自己的程式碼只佔不到 50ms，其餘全在 `getUserMedia` 內部（iOS 開麥克風），JS 動不了。
  - **不要在頁面載入時先偷開麥克風暖機、或用完不放開麥克風**：會在使用者沒操作時亮橘點、可能打斷正在播的音樂，Chrome 還會在載入時直接跳權限視窗。降噪與自動增益不要動（健身房很吵，可能影響辨識準確度）。
- **聆聽中的畫面**：查詢鈕維持紅色，兩條路徑樣式不同、class 互斥（`refreshSubmitIcon()` 一次推導）：
  - 桌面／Android（`.voice-listening`）：外圍兩圈脈衝環＋鈕內等化器短條取代麥克風圖示（只在 `prefers-reduced-motion:no-preference` 時換成等化器）。
  - iOS 錄音（`.voice-recording`）：變成**停止鈕**——中間實心方塊、左右各三根音量條，外圍進度環從滿圈勻速縮到空，環的長度就是剩餘錄音時間；`aria-label` 是「停止錄音」。進度環是 `index.html` 的靜態 `<svg class="voice-ring">`，只在 `.voice-recording` 顯示（每次重新顯示動畫自然從頭跑）；動畫時間是 JS 設的 `--voice-max`（來自 `VOICE_RECORD_MAX_MS`，跟自動停止的計時器同一個常數，不要各寫各的），倒數全靠 CSS 動畫，不用 `setInterval`。`stroke-dasharray`／`dashoffset` 用實際圓周 282.743（2π×45），不用 `pathLength` 換算（iOS Safari 對 `<circle>` 沒驗證過）；改 `r` 要一起改 CSS 與 `index.html`。**音量條是模擬的起伏（`setRecordingVisuals()` 的 rAF 迴圈），不是真的音量**：用 `AudioContext`／`AnalyserNode` 接同一條 stream 會動到 iOS 的音訊 session，不要為了做成真的音量而冒險；代價是麥克風被靜音時音量條照樣會動。
  - `#submitTooltip`：桌面是「聆聽中・請說話」加「再點一下或停頓即可結束」兩行；iOS 只有「聆聽中」三個字、提示框縮到剛好包住文字（不顯示秒數，不讓使用者看到平台差異與實作）。
- processing 時查詢鈕換成跟「查詢中」同一個轉圈圈（`computeSubmitIconClass()` 決定，`aria-label`「辨識中」），辨識完直接送出查詢時 `.busy` 的轉圈圈無縫接上。

## 共用比對流程 `runVoiceProcessing(getTranscript)`

切 processing → 取得文字（桌面同步、iOS 是上傳轉錄）→ `loadVoiceSearch()` → `WGVoiceSearch.applyTranscript(transcript, isCurrent, onMatched)` 套用或送出 → `finally` 一定 `resetVoiceUI()`（任何一步丟例外都保證收尾，不會卡在 processing）。

- `voiceRunId`／`isCurrent`：取消會 `voiceRunId++`，這一輪若在載入比對引擎或 `await buildVocabulary()` 之後已過期，回 `"cancelled"`、什麼都不套用不送出。`cancelVoiceSearch()` 也會 abort 進行中的上傳（`activeTranscribeController`，**要排在 `voiceRunId++` 之後**，上傳失敗時那一輪才看得出已過期、不跳錯誤）。
- 失敗用 `VoiceFailure(reason, message)` 帶 GA reason 與使用者訊息。
- `applyTranscript` 回傳：`"no-match"`（完全沒聽懂任何類別，什麼都不碰，只顯示提示）、`"insufficient"`（聽懂一些但沒有分店或老師，跟 `isSearchValid()` 同一條規則，套用但不送出）、`"submitted"`（套用並送出）、`"cancelled"`。
- 載入比對引擎有上限 `VOICE_ENGINE_LOAD_TIMEOUT_MS`（10 秒，`withTimeout`）。

## SpeechRecognition 路徑（桌面／Android）

- 每次 `startVoiceSearch()` 都 `new` 全新物件。停止聆聽三種方式：`continuous=false`（偵測停頓自動結束）、再點一次用 `recognition.stop()`（仍會觸發一次 `onresult`）、6 秒強制逾時（`VOICE_RECOGNITION_TIMEOUT_MS`）。**逾時計時從點下麥克風那一刻開始**，不是等 `onstart`：權限視窗沒回應時 SpeechRecognition 既不觸發 `onstart` 也不觸發 `onerror`，畫面會卡住。
- **點擊到 `recognition.start()` 之間不能有任何 `await`／`.then()`**：`start()` 必須留在使用者點擊的同步呼叫鏈裡，否則 iOS Safari 可能整個收音悄悄失效且沒有任何錯誤訊息。所以用同步旗標 `recognitionReady` 擋重入：預設 true，建立新 session 設 false，該 session 的 `onend` 過 `RECOGNITION_COOLDOWN_MS`（400ms，`setTimeout` 放在 `onend` 這一側，不影響點擊當下的同步性）才設回 true，`start()` 丟例外則立即設回；太快再點會顯示「請稍候一下再試一次」並放棄這次點擊。
- **已拿到結果的 session 不要手動 `abort()`／`stop()`**：`onresult` 只 `clearRecognitionSession()`（清計時器與提示），讓瀏覽器照 `continuous=false` 自己結束；手動中止會讓整個分頁的音訊狀態卡住、之後叫不動麥克風。逾時與取消（`handleVoiceTimeout()`／`cancelVoiceSearch()`）沒有結果可拿，仍用 `abortActiveRecognition()`。
- 聆聽中切到背景（`document.visibilitychange`，狀態是 `"starting"`／`"listening"`）只呼叫 `resetVoiceUI()` 解鎖畫面、不碰底層物件（不含 `"processing"`，那時 recognition 已不歸我們管）。代價是回來時可能看到遲到的訊息。
- 收尾一律先 `detachRecognitionHandlers()` 拔掉事件處理器再 abort／stop（`abort()` 之後瀏覽器仍會非同步觸發 `onerror("aborted")`／`onend`，不拔會重複處理、彈出矛盾的第二則「沒聽到聲音」並多送一次 `voice_search_failed`）。每個 session 的「使用者可見結果處理過了沒」是 `startVoiceSearch()` 閉包裡的 `settled`，物件上另掛 `recognition._markSettled` 給構不到閉包的收尾函式。
- `onerror` 的 `no-speech` 要另外處理（提示「沒聽到聲音」、reason `no-speech`），不要當一般錯誤：使用者按了麥克風卻沒講話，Android 的辨識服務會比我們的 6 秒逾時更早用 error 事件回報。
- `onaudiostart` 偵測：`onstart` 不保證 `onaudiostart`（真的收到音訊，對應手機橘點）會來；`onstart` 後 `AUDIO_START_CHECK_MS`（2500ms）內沒收到、session 也還沒被處理，就顯示「麥克風目前無法使用，請重新整理頁面再試」（`reportVoiceFailure("mic-silent", …)`），刻意不說「再試一次」，因為這個情境已知再點沒用。

## iOS 錄音路徑

- **流程**：點麥克風 → `"starting"` → `getUserMedia({audio:true})`（第一個 await，之前只有同步的狀態設定）→ `MediaRecorder`（`pickRecorderMimeType()` 優先 `audio/mp4`）→ `"listening"` → 再點一下或滿 `VOICE_RECORD_MAX_MS`（**6 秒**）→ `recorder.stop()`（`stopRecorderSession()` 在這一刻設 `session.stopping` 並立刻 `refreshSubmitIcon()`，畫面馬上換成轉圈圈與「辨識中」，不等 `onstop`） → `onstop` 放開麥克風（**每條 track 都要 `stop()`，狀態列橘點才會消失**）→ `"processing"` → `transcribeVoiceBlob()` 上傳 → 走 `runVoiceProcessing()`。沒有靜音自動停止（要自己再點一下，不然等滿 6 秒；進度環讓使用者看得到還剩多久）。
- 6 秒同時是成本與上傳量天花板（Worker 的 256KB 上限是照預設位元率估的）、也是沒再點時要等的時間，要放寬先看後台的 `too_large` 次數。若想進一步縮小上傳，可以替 `MediaRecorder` 設 `audioBitsPerSecond`（目前沒設），但會改變錄音品質，要用 iPhone 實機比對辨識準確度再決定。
- `cancelRecorderSession()`（停錄音、放麥克風、清 `activeRecorderSession`）**由 `resetVoiceUI()` 第一行呼叫**，取消、切到背景、失敗、逾時、兜底 `.catch` 每個出口都一併收乾淨，呼叫端不用各自記得（漏一處麥克風就一直開著、橘點一直亮）。「這個 session 已被取消／結束」就是 `activeRecorderSession !== session`，不另存旗標，`onstop`／`onerror`／`getUserMedia` 晚到的結果都靠它判斷（等權限期間被取消，晚到的 stream 會立刻放開）。
- 逾時：點下到拿到麥克風 `VOICE_RECORD_START_TIMEOUT_MS`（10 秒，共用 `handleVoiceTimeout()`）、上傳加轉錄 `VOICE_TRANSCRIBE_TIMEOUT_MS`（15 秒）。**讀回應內容（`res.json()`）也要在逾時保護裡**（abort 會中止它），不然回應標頭來了、body 卻一直讀不完時，狀態會一直停在「辨識中」。錄音開始時順便預熱 `getQueryToken()`，讓換發跟錄音重疊。

## Worker 端點 `POST /transcribeVoice`

`worker/src/index.js` 的 `handleTranscribeVoice`，`limit: 10`（每 IP 每分鐘）：

- 要帶 `/issueToken` 的 `X-Query-Token`（`queryToken: true`，沒帶對 401）；`Content-Type` 必須是 `audio/*` 或 `video/*`（iOS 的 mp4 有時被標成 video/mp4）。
- 大小在 200 byte～`VOICE_MAX_BYTES`（**256KB**）：有 `Content-Length` 且過大直接 413，沒有（chunked）由 `readBodyCapped()` 邊讀邊算、超過就中止回 413，不會把整個 body 讀進記憶體。**上限不要放寬**：成本是照「音訊秒數」算而 Worker 只量得到位元組（低位元率的 1MB 能塞十幾分鐘）。
- 格式與大小都通過後才扣**全站每日額度** `VOICE_DAILY_LIMIT`（2000 次，KV `voice-daily:<台灣日期>`，`takeKvQuota()` 非原子只求大致準確，超過回 429、前端顯示「操作太頻繁」，使用者仍可手動查詢；格式不對或太小的請求不耗額度）。每日額度是全站共用，被耗光時所有 iPhone 使用者的語音都會被擋到隔天（沒有通知，只有後台看得到）；用完回的也是 429，分不出兩種 429。
- 用 `env.AI.run("@cf/openai/whisper-large-v3-turbo", { audio: base64, language: "zh", vad_filter: true, initial_prompt })`（直接用 Workers AI binding，`wrangler.toml` 的 `[ai] binding = "AI"`；音檔讀取與 base64 用 `Buffer`，`nodejs_compat` 已開）。`vad_filter` 讓純靜音回空字串。
- **音檔只存在這次請求的記憶體，不寫 D1／KV、不進 log。** 海外爬蟲不放行（不在 `crawlers.js` 的唯讀白名單）。`wrangler dev` 本來就是 `--remote`，本機測試會消耗極少量正式帳號的 Workers AI 額度。
- **`initial_prompt`**（`VOICE_PROMPT_PHRASE`：「以下是繁體中文的語音搜尋，內容是健身房的課程、老師和分店」）用繁體寫（Whisper 預設中文常輸出簡體，比對引擎詞彙全是繁體），**但刻意不放任何具體的分店／星期／課程**：Whisper 遇到太短、太吵的音訊常把提示語原句吐回來，而語音比對到完整條件會不經確認直接送出，提示語若是個有效查詢，被複誦就會讓使用者莫名其妙看到一組沒講過的結果。再保險一層：`stripPromptEcho()` 把回傳文字裡的整句提示語拿掉（純複誦變空字串，前端顯示「沒聽清楚」）。**調整提示語要用真人在 iPhone 上錄的音檔驗證**（桌面的語音合成偶爾有同音錯字，拼音容錯能接住）。
- **成本**：whisper-large-v3-turbo 約 46.63 Neurons／音訊分鐘；每次最多 6 秒（約 4.7 Neurons），全站每日 2000 次的上限就是花費天花板。惡意上傳的最壞情況靠三道一起擋（token＋每 IP 每分鐘 10 次、256KB 大小上限、全站每日 2000 次）。超過內含額度依用量計費、不會停掉，可在 Dashboard 設用量通知。
- 沒有「每 IP 每天上限」：localStorage 版本擋不到直接打 Worker 的人，不是安全控制；伺服器端每 IP 每天約 200 次是備案，要先觀察 Workers AI 用量與 GA `start_voice_search`（`engine:recorder`）有沒有 IP 在刷。全站每日額度照常擋。

## 隱私

`index.html` 的 `#privacyModal` 寫了「iPhone／iPad 語音搜尋會送至 Cloudflare AI 轉文字且不保存錄音，其餘裝置交由瀏覽器內建語音服務處理。」這句是「語音會離開使用者裝置」的揭露，不是操作說明，不要為了精簡整句刪掉；**改變音檔處理方式（例如開始留存）時要同步改這句。**

## 首頁「語音」報表

`script.js` 的語音 render（`setupPublicTrendCard` 那組）讀 `GET /publicVoiceStats`（公開、5 分鐘快取，回近 30 天 `voice_daily` 的原始列，加總、補 0 的日期、成功率、平均值都在前端算）。放在三個點頁面老師排行下面，後台沒有這份報表。

- 顯示今日／近 7 天請求數、近 7 天成功率、平均音檔大小與耗時（近 30 天，只算真的送進 Workers AI 的 `ok`／`empty`／`ai_error`）、今日額度（這三種就是計入額度的）、近 30 天每日折線圖、依結果分類的表格。標題只有圖示、沒有連結（Workers AI 的實際花費要到 Cloudflare 後台看，Worker 量不到秒數）。**今日額度與出錯次數是刻意公開的**，別人看得到每日上限。
- `recordVoiceOutcome()` 在 `handleTranscribeVoice` 各出口寫一筆：`ok`／`empty`／`ai_error`／`too_large`（有與沒有 `Content-Length` 兩種都記，後者位元組記 0）／`too_small`／`daily_limit`；token 錯誤（401）、格式不對（415）、每 IP 限流在進 handler 前就被擋，不計入（不記每 IP 的呼叫；要看的話在 `ROUTES` 加 `logAccess: true`）。
- 寫入放 `ctx.waitUntil` 且整段 try/catch，**D1 寫入失敗只記 log、絕不影響轉錄結果**。`voice_daily` 由 `migrations/022_voice_daily.sql` 建立。`common.js` 的 `monthTickLabel` 也認 `"YYYY-MM-DD"`（只顯示「月/日」）給每日折線圖用；`createLineChart()` 遇到每日資料（超過 12 筆且日期格式）時 x 軸不旋轉、`maxTicksLimit:7` 抽樣，30 天才不會擠成一團。
- **只涵蓋 iOS／iPadOS**；桌面與 Android 的原生辨識不經過 Worker，沒有任何成功率或使用量數據，只能看 GA（`start_voice_search` 在錄音路徑帶 `engine:"recorder"`、`voice_search_failed` 的 reason 見 `GA_EVENTS.md`）。

## 麥克風權限

`micEligible()` 看 `voiceMicPermission`——單一狀態值（`"unknown"`／`"prompt"`／`"granted"`／`"denied"`）。

- 支援 Permissions API 且瀏覽器支援語音時，用真正的權限狀態直接覆寫（`status.onchange` 連使用者事後去瀏覽器設定重新允許都會自動反映）。
- **只有它還是 `"unknown"`（查不到 Permissions API，例如較舊的 Safari）時，`onerror` 收到 `not-allowed`／`service-not-allowed` 才退回去設成 `"denied"`**，因為使用者很可能只是把權限視窗按掉，真正狀態通常還是 `"prompt"`；查得到時 `onerror` 不能亂設。
- `_headers` 的 `Permissions-Policy` 是 `microphone=(self)`，**只在首頁生效**（空白名單 `microphone=()` 會連頁面自己的 JS 都擋掉，`SpeechRecognition` 起不來、連原生權限請求都不跳）；`/admin`、`/admin.html`、`/403`、`/404` 沒有語音程式碼，用 `! Permissions-Policy` 拔掉繼承值、重設回 `microphone=()`（見 `docs/static-assets-and-csp.md`）。

## 比對引擎（`voice-search.js`）

第一次點麥克風才動態載入（不計入一般頁面載入體積，沿用 `createVendorScriptLoader`；它的 `onload` 會再檢查 `checkLoaded()`，沒通過就當失敗、清掉快取的 promise，不會因為腳本中途丟例外而永久卡住）。**純字串比對，不是 AI／LLM。**詞彙取自現場 DOM（分店寫死在 `index.html`；課程、老師要等 `filterOptionsSettledPromise` resolve 才讀）與既有常數（`WEEKDAY_LABEL`／`TIME_OPTIONS`／`ROOM_URL_CODE`），加上口語別名表。

- **全部詞彙跨類別依長度由長到短、用 `indexOf` 掃描，字元一旦被較長的詞佔用，較短的詞就不能用同一段文字**（所以「台南西門」先佔走、不會再被「西門」命中；「土城海山」與「土城」、「北新莊」與「新莊」同理）；長度相同才用類別優先權當 tie-break。
- **`WEEKDAY_LABEL` 的「一」~「日」裸數字不收進詞彙**（`dayBaseTerms()` 只取 `today`／`tomorrow`），星期幾只靠 `DAY_ALIASES` 有字首的形式（「星期一」「週一」「禮拜一」），否則隨口一句「一下」會誤判成星期一。
- **`TIME_OPTIONS` 不能拿掉或簡化**：`voice-search.js`（詞彙表）與 `worker/scripts/test-voice.mjs`（用正規表示式從 `script.js` 抽出來執行）都在用。

### 同音字容錯（拼音）

精確比對之後再把整句與詞彙轉拼音（`vendor/pinyin-pro.min.js`，`traditional:true`，準確優先，由 `voice-search.js` 另外非同步載入；還沒載入完就跳過、退回純精確比對，不報錯）比一次，兩次結果取聯集。一整串防誤判規則：

- 拼音詞彙至少 `MIN_PINYIN_TERM_LEN`（4 個字母）才收，太短的拼音太容易誤判。
- **純英文／數字的詞（老師 Bang、課程 BODYPUMP、別名 pump…）完全不參加拼音比對**：它們的「拼音」就是自己，只會跟句子裡的中文音節撞到巧合（例如「請**幫**我找…」的 bang 會誤中老師 Bang）；真的講英文名字時精確比對本來就比得到。夾有中文的名字（小Ben、翔翔H）仍照轉，所以「小本」→ 小Ben 照常運作。
- **只有一個字的中文名字也不參加拼音比對**（`MIN_PINYIN_SYLLABLES`，純中文的詞至少 2 個字）：4 個字母的門檻擋不住單音節的長拼音，老師「炫」「軒」(xuan) 會被任何念 xuan 的常用字誤中（「我想**選**課」）；真的講「炫」，精確比對照樣比得到。
- **純中文的詞還要核對自己的音節切法**（`scanTerms` 的 `inner`）：句子裡的拼音切點必須跟詞完全一致，不然兩個音節接起來剛好等於另一個字的單一音節時會撞到——分店「吉安」(ji|an) 的拼音 jian 會被任何念 jian 的字（「我想**健**身」「什麼時**間**有課」「再**見**」）誤中；「雞安」(ji|an) 這種切法一致的同音字仍然有效。夾英文的詞不核對切點（英文字母在逐字拼音裡每個字母各算一個元素，跟中文音節對不上）。
- **拼音比對必須對齊字的邊界**（`scanTerms` 的 `boundaries`）：只能從一個字的開頭比到一個字的結尾，否則「板橋」banqiao 會從 ban|qiao 中間切進去誤中老師「安起」anqi。範圍用 pinyin-pro 的逐字陣列換回字的位置，所以同音錯字（「戰前」→站前、「雄大」→熊大）也標得出來；表情符號會讓逐字拼音長度和句子不一致，程式要檢查長度相同才換算標色範圍。
- 不同的字剛好同音時（好豪／浩浩／皓皓／豪豪）：同音的拼音詞只有排最前面的那一個佔得到那段字，所以講其中一位，會是「講的那位＋清單裡排最前面的另一位」，不是全部同音者一起選到。
- **已知限制**：真正同音的詞會被同音字容錯誤中，例如「太難」(tai|nan) → 台南整區、「大家」(da|jia) → 大甲，是同音字容錯本來就有的代價（音節切法一致，核對切點擋不掉）。`COURSE_ALIASES` 裡 `bc`、`bp`、`bb` 這類兩個字母的英文別名會比到英文單字的內部（「abc」會選到 BODYCOMBAT）：比對前會把空白全部拿掉，已分不出英文字的邊界；Whisper 轉出來的內容幾乎都是中文，機率很低。

### 別名

`DAY_ALIASES`、`TIME_ALIASES`、`ROOM_ALIASES`、`COURSE_ALIASES`、`TEACHER_ALIASES`。詞彙的 `value` 可以是陣列（一個詞對應多個項目：「週末」＝六＋日、「瑜珈」「瑜伽」＝BODYBALANCE＋CENTERGY、老師綽號「破音」＝黑黑＋Shawn、「鐵板燒」＝Zac Wu）。課程與老師別名只收目前清單裡真的有的、全都沒有就整個別名不生效；名稱要跟 checkbox 的 value 一致。老師別名「瘋子豪」刻意沒有，不要補回。

### 整組詞（`group: true`）

講一個詞就選起一整批分店，來源三種，優先順序 **按鈕詞 > 縣市 > 同前綴**，已經在 `terms` 裡的詞不再加（`addGroup()` 用 `taken` 集合判斷，不靠排列順序）：

1. 各地區裡「xx全選」按鈕（`#branchGrid` 內，見 [`filter-page-ui.md`](filter-page-ui.md)）的 `data-select-all-city`／`data-select-all-zone`（台北、新北是單一縣市；台中區含彰化南投雲林、台南區含嘉義、高屏區含高雄屏東；範圍跟按鈕完全一致，不另外手寫）；
2. 每間分店 `data-city` 的縣市（高雄、屏東、嘉義、桃園、新竹、彰化、南投、雲林、苗栗、宜蘭、花蓮、基隆…，由頁面決定，不手寫清單），所以「台南」「台中」仍是整個分區、「高雄」只選高雄 9 間不含屏東（要含屏東講「高屏」）；
3. 同前綴分店：前 2 個字相同、至少 2 間共用（例如「板橋」「鳳山」），前綴本身若是某間分店的名稱（「永和」「土城」）就不算。

**整組詞只有同一句話沒講到該組任何單一分店時才生效**：「台北大安分店」「台北的大安」裡的「台北」只是修飾，「台南西門」只選那一間；「台北和新北三重」則是台北全選加三重。只講「台北」會選起 22 間，結果可能超過 250 筆（跟手動按全選一樣，顯示「結果太多」）。整區詞彼此的處理順序不影響結果（整區詞長度都一樣，詞彙表先放分區按鈕詞、再放縣市詞）。

### 教室

沒講教室、但講了課程或老師時，教室兩種都選（課名與老師名稱已夠精準，不用維護「哪些課只開在飛輪」的清單）；只講分店、星期、時段就維持目前勾選的（預設團體教室）。

### 出口：`window.applyVoiceFilters(state, named)`／`window.submitVoiceSearch(state, named)`

`script.js` 開的出口，分別是「套用但不送出」跟「套用並直接呼叫共用的 `performSearch("voice")`」。比對引擎不直接呼叫 `applyFilterState`／`runSearchAndShowResults`，這樣才會經過既有的查詢中轉圈圈、連續查詢提醒 modal、`trigger_source` 記錄。**`performSearch(triggerSource)` 是手動、最愛、語音、結果頁點老師共用的函式，用明確參數傳 triggerSource，不透過 `requestSubmit()` 重新進入表單監聽器**（重入時固定的第一行 `searchTriggerSource = "manual"` 會蓋掉，而 `requestSubmit()` 觸發的 submit 事件 `isTrusted` 也是 true，分不出來）。`shared_url` 仍直接呼叫 `runSearchAndShowResults()`。

## 語音勾起來的項目也要累加常用排序

手動點 checkbox 會替分店／課程／老師各加一次 `wg_branch_clicks`／`wg_course_clicks`／`wg_teacher_clicks`（`change` 事件裡），語音是程式直接設 `checked`、不會觸發 `change`，所以 `matchTranscript()` 另外回傳 `named`（明確講到的單一分店／課程／老師，**還沒併入整組詞**），由 `script.js` 的 `applyVoiceFilters` 用 `incrementClickCounts(key, values)`（一次讀寫整份次數表）加一。

- **整組詞不加**（手動按「xx全選」也不加）；別名對應到的每個項目都加；同一句話講幾次就加幾次，沒有去重；拼音命中的也加（偶爾誤加跟手動點錯一樣不會扣回，影響只是排序）。
- **「30 分鐘內重複查只算一次」是公開排行榜的查詢統計（`makeSearchCountFilter`），跟這個 localStorage 常用排序是兩件事。**
- 排序的生效時機是返回篩選頁：`showFilterView()` 呼叫 `reorderFilterGrids()`（分店各分區、課程、老師；分店重排集中在 `reorderBranchGrids()`，與載入時的 `initBranchGrid()` 共用，次數表只解析一次傳給 `reorderPillsByClicks(container, key, counts)`），趁 `mainFormSheet` 還是 `display:none` 時排完避免 CLS。加一只是讓它排在「次數比它多的」後面，常用老師很多的人，新講到的仍可能在折疊區。

## 返回篩選頁時課程／老師已展開的區塊會收合（`collapseFilterSections()`）

展開區塊有兩條實作（摘要見 CLAUDE.md「前端功能地雷」）。不支援 `calc-size()` 的瀏覽器：展開時寫在 `.collapsible` 上的 inline `max-height` 是當下 `scrollHeight` 的快照，返回時重排 pill 後換行位置改變、總高度可能多一列，快照過期會把最後一列切掉；收合會清掉 inline 值、回到 CSS 的 160px。支援的瀏覽器（Chrome／Edge 129+）：`style.css` 的 `@supports` 區塊用 `calc-size()` 直接在內容高度與收合上限之間做動畫，不寫 inline 值，沒有快照過期的問題。

- 展開／收合的四件事（inline `max-height`、wrap 與按鈕的 `expanded` class、`aria-expanded`）統一由 `setSectionExpanded(wrap, btn, expanding)` 設定，搜尋框輸入、點「展開」、返回時收合三處共用；支援 `calc-size()` 時不寫 inline `max-height`（`COLLAPSIBLE_USES_CSS_SIZE`，條件要跟 CSS 的 `@supports` 一致）。
- **搜尋框有字時例外**：維持展開（搜尋會自動展開），只清掉 inline 快照改用 `.expanded` 的 CSS（舊路徑是 `max-height:3000px`，`#courseWrap` 要另外寫 `#courseWrap.expanded` 才蓋得過它自己的 240px），過濾後的清單遠比這短；老師展開後超過 3000px，所以不能只清 inline 值，非收合不可。分店各分區不是用這種高度展開，不受影響。

## 結果頁的語音原句標籤

語音查詢（`performSearch("voice")`）的結果頁，篩選標籤列（`#activeFiltersBox`）最前面多一顆灰底標籤，麥克風圖示加轉出來的原句（尾端標點拿掉，高度 28px 跟其他標籤一樣，太長用「…」截斷，只有真的被截斷才綁點一下看全文的 `bindTagTooltip()`）。

- 流向：`runVoiceProcessing` 比對前存進 `pendingVoiceTranscript` → `performSearch` 依 `triggerSource === "voice"` 決定 `resultVoiceTranscript`（其他任何查詢都清成 `null`）→ `renderActiveFilters` 畫標籤。標籤帶 `data-export-exclude`，不會出現在下載的圖片裡。
- **聽懂的關鍵字標紅**（`.voice-hit`，`--coral`）：`applyTranscript` 在送出之前把聽懂的範圍 `[[start, end], …]`（原句字元位置，已合併；`normalizeWithMap()` 把拿掉標點空白後的位置換回原句）交給 `onMatched`，`renderActiveFilters` 照範圍切字；整組詞即使因講了單一分店而沒全選，詞本身也標色。
- 標籤顯示的是辨識出來的原文（例如「戰前」），不是更正後的字，因為標籤代表「系統聽到的」。

## 比對引擎的回歸測試

```bash
cd worker && npm run test:voice
```

測 `voice-search.js` 的 `applyTranscript()`——一句話 → 選到哪些分店／課程／老師／星期／時段／教室、回傳 `submitted`／`insufficient`／`no-match`、`named`（常用排序要加次數的項目）、`hit`（標紅的片段）。**不測** `script.js` 的狀態機、錄音、Worker 的 `/transcribeVoice`（那些要真的麥克風或網路）。**改了 `voice-search.js`、別名表、或 `index.html` 的分店 pill 之後、commit 前要跑。**

- **怎麼跑的**：`worker/scripts/test-voice.mjs` 用 devDependency `jsdom` 載入**真正的 `index.html`**（不執行頁面腳本），所以分店、縣市、分區與「xx全選」按鈕永遠跟正式頁面同步，新增分店若讓某個案例的結果改變，這裡會先抓到。課程與老師是執行時才從 API 載入，改填 `scripts/voice-fixtures.json` 的凍結快照（不會自動更新，所以結果是確定的、不受線上資料影響）。`FILTER_GROUPS`／`TIME_OPTIONS`／`ROOM_URL_CODE`／`WEEKDAY_LABEL`／`checkedValues` 用正規表示式從 `script.js` 原始碼抽出來執行，不複製一份（抽不到會直接報錯，代表 `script.js` 改了這幾個的寫法，要來調整正規表示式）；載入真正的 `vendor/pinyin-pro.min.js`，同音字行為跟正式站一致。`index.html` 的教室 checkbox 預設兩個都沒勾（「團體教室」預設勾選是 `script.js` 執行時才加的），測試手動勾上；`submitVoiceSearch`／`applyVoiceFilters` 換成記錄參數的假函式。`jsdom` 鎖在 26（`engines: node>=18`）：31 要求 Node `^22.22.2 || ^24.15.0`，而 Workers Builds 用的 Node 版本沒查證過，不要隨手升上去。
- **案例**在 `scripts/voice-cases.mjs`（欄位說明在檔頭）。**沒寫的欄位一律當作「預期為空」**，所以多選到東西也會失敗；分店寫畫面上的名稱，或 `@city:高雄`／`@zone:台南區`／`@prefix:板橋` 這種整組簡寫（縣市多一間分店時案例不用改）。
- `npm run test:voice -- --say="句子|句子"` 不跑案例、直接印出這幾句話的比對結果（想知道某句話會怎樣、或要新增案例時用）；`--only=關鍵字` 只跑部分案例；`--verbose` 印出每個案例的實際結果。
- 有案例失敗時先判斷是該改程式還是該改案例：規則是故意改的就更新案例（案例就是規則的文件），不是故意的就是抓到 bug 了。
- **已知問題**用案例的 `todo` 欄位記錄：其他欄位寫「應該有的行為」、`todo` 寫目前沒做到的原因，不通過時只提醒、不算失敗；哪天修好了反而算失敗，逼你把 `todo` 拿掉。

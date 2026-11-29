# 洗衣與學號繡製客戶管理

以 Google Apps Script 製作的收件管理網站，使用 Firestore 儲存資料。

## 功能

- 新增、搜尋、編輯及刪除收件紀錄
- 記錄客戶姓名、電話和 Email
- 每筆收件可重複新增多個衣物品項，逐件記錄服務、衣物種類、件數、金額與客製需求
- 支援洗衣、電腦繡學號、改衣服，以及洗衣／繡學號搭配改衣的服務
- 記錄學校、學生姓名、學號、每件繡字內容及整筆備註
- 每件衣物可各自上傳繡字參考圖片、PDF 或 Word 文件（每檔最多 4 MB，每筆收件最多 5 個）
- 儲存前產生合計明細，下載客戶留存 HTML 明細後才可確認寫入資料庫
- 記錄付款狀態
- 每筆收件紀錄會自動保存建立及更新時間
- 依台灣日期查詢單日、日期區間或全部收件紀錄，並依日分組顯示
- 依指定日期統計週、月、年收件筆數、客戶數、件數、應收、已收及未收金額
- 顯示已載入文件大小相對於 Firestore 免費儲存額度的粗略估算

每次客人送件建立一筆收件紀錄，資料儲存在 Firestore 的 `customers` 集合。
上傳的附件存放在部署者 Google 帳戶的私人 Google Drive 資料夾中，Firestore 僅保存檔案資訊。請使用有權存取該 Drive 的 Google 帳戶登入後開啟附件；附件不會自動設為公開。
下載的收件明細為 HTML 檔，可用瀏覽器開啟，並使用瀏覽器列印功能另存為 PDF。

## 設定與部署

1. 在 Apps Script 專案的「專案設定」中新增以下指令碼屬性：
   - `FIREBASE_EMAIL`：Firebase 服務帳戶 Email
   - `FIREBASE_KEY`：Firebase 服務帳戶私密金鑰
   - `FIREBASE_PROJECT_ID`：Firebase 專案 ID
2. 確認專案已加入 `appsscript.json` 中設定的 `FirestoreApp` 程式庫。
3. 部署為網頁應用程式，完成授權後使用部署網址。

首次使用附件上傳功能時，請重新授權 Apps Script 存取 Google Drive。附件資料夾會自動建立，資料夾 ID 儲存在 `CUSTOMER_UPLOAD_FOLDER_ID` 指令碼屬性。

Firebase 憑證應存放於指令碼屬性，不要寫入前端 HTML 或提交到版本控制。

## 客戶填單與後台權限分離

目前這個 Apps Script 專案同時包含客戶資料列表、新增、編輯及刪除 API。後台部署存取權已設為 `MYSELF`（僅部署者本人）；重新部署後才會套用。不要把目前部署網址當成公開客戶填單網址。

正式分離時建議使用不同 Apps Script 專案與部署：

1. **客戶填單專案**：只提供填單頁及新增待處理申請的 API，不放 `getCustomers`、編輯、刪除或附件列舉等管理功能；伺服器端驗證欄位、檔案、請求頻率及垃圾資料。
2. **店家後台專案**：只給店主或店員使用。個人管理使用 `MYSELF`；若必須給同一 Workspace 的店員，改為 `DOMAIN`；不要設為 `ANYONE`／`ANYONE_ANONYMOUS`。後台再查看及確認待處理申請。
3. 不要把 Firebase 私密金鑰放在瀏覽器或客戶填單頁。若兩個專案需共用資料，採用只供伺服器端使用且權限最小化的後端介面；公開填單服務不可提供讀取或管理整份客戶資料的端點。

這項拆分需要另建客戶填單 Apps Script 專案並分別部署；單純以 URL 參數或隱藏按鈕分頁不構成存取控制。

## Firestore 容量與清理

`FirestoreApp` 是 Apps Script 程式庫，不是提供容量的「免費版」。依 Firebase 官方 Firestore 免費額度，Spark 方案每個專案的免費用量包括 1 GiB 儲存空間、每日 50,000 次文件讀取、20,000 次寫入及 20,000 次刪除。儲存計算也包含索引與中繼資料；Google Drive 附件則使用 Drive 儲存空間，不計入 Firestore 文件估算。

本頁容量數值只估算已載入的客戶文件 JSON，並以 1 GiB 作參考門檻：估算達 80% 顯示提醒，達 95% 顯示高優先警示。它不會查詢 Firestore 的實際計費用量；請以 [Firebase Console Firestore Usage](https://console.firebase.google.com/project/_/firestore/usage) 與 [Firestore 官方價格／免費額度](https://firebase.google.com/docs/firestore/pricing) 為準。

自動封存清理預設關閉。管理者在後台按「啟用每日封存清理」並確認後，才會建立每日約凌晨 3 時執行的觸發器。文件估算達 80% 時，程式只會挑選收件日早於兩年保留期限的最舊紀錄；每次最多處理 20 筆，並嘗試將估算降到 70% 以下。沒有逾期紀錄時不刪除較新的資料。

清理前會把完整 Firestore 紀錄及附件副本存到部署者 Google Drive 的 `洗衣與學號繡製客戶封存備份` 資料夾，再刪除 Firestore 文件並將原附件移至 Drive 垃圾桶。備份檔和附件副本會繼續佔用 Drive 空間，請定期檢查封存資料夾；觸發器需先完成 Apps Script 權限授權。任何清理錯誤都會記錄在後台狀態和 Apps Script 執行記錄中。可在後台停用排程。

這個清理觸發器使用本平台文件大小估算，而非 Firestore 的實際用量，因此可能無法反映索引或其他集合，也可能提前或延後清理。請另外在 Firebase Console 設定計費預算／用量監控；封存不是跨服務交易，遇到 Drive 或 Firestore 錯誤時應檢查後台最近一次清理狀態及執行記錄。

# 班級考試成績

從班級聯絡簿同步已填行事曆日期的「考試」事項，也可獨立新增考試。兩種來源都使用科目、考試類型和自訂項目。每場考試可登記 1～30 號的分數與訂正狀態。分數接受 0～100 分，最多兩位小數，按 Enter 儲存並跳到下一個可輸入的座號，清空欄位可取消分數。

「未交改已交」只更新未交的訂正，保留已交、遲交及缺考。平均和每 10 分一組的分數分布會排除缺考和空白分數。0 分會計入，100 分屬於最後一組。

封存會保存當時的日期、分數與訂正狀態。若還原時聯絡簿的原始考試已改類或取消日期，會以封存內容還原為獨立考試。「學生考試紀錄」以小考、大考、段考分組，組內按國、英、數、歷、地、公、自、其他的順序排列。同科目依項目名稱排列。舊紀錄若沒有完整分類，會放在「未分類」。

## 本機預覽

```sh
python3 -m http.server 43273 --bind 127.0.0.1 --directory public
```

開啟 [本機預覽](http://127.0.0.1:43273/)。預覽使用範例資料，變更保存在目前瀏覽器。

## Firebase 同步與部署

與 `class_contact`、`class_homework` 共用 Firebase 專案 `class-contact-zoe-20261206`。使用原班級聯絡簿教師帳號登入。聯絡簿的科目、類型、項目、日期和備註以 `entries` 為準，分數與訂正以同一文件 ID 存在 `scoreContactProgress`。取消日期或改類會將考試移出進行中清單，重新符合條件時會帶回原登記資料。若在聯絡簿確認刪除來源，會一併刪除直接連動的考試及作業紀錄，包含其封存資料。手動考試存在 `scoreManualItems`，可編輯基本資料並保留分數及訂正狀態。封存資料存在 `scoreArchives`。成績集合僅開放具有教師權限的帳號。

首次部署前，請在共用專案建立 `class-score-zoe-20261206` Hosting 網站，或把 `.firebaserc` 的 `score` 目標改成實際的網站 ID。

```sh
firebase deploy --only hosting:score
```

三個網站共用的正式 Firestore 規則及索引由本專案管理。只更新規則時，在此專案執行：

```sh
firebase deploy --only firestore:rules
```

首次部署作業系統的學期功能時，在本專案執行 `firebase deploy --only firestore:rules,firestore:indexes`。等封存查詢索引建置完成後，再部署作業 Hosting。

`class_contact` 與 `class_homework` 更新網站時，各自在對應專案部署 Hosting。

## 模擬器

```sh
firebase emulators:start --only auth,firestore --project demo-class-score
```

開啟 [成績簿模擬器](http://127.0.0.1:43273/?firebase=emulator) 和 [聯絡簿模擬器](http://127.0.0.1:43271/?firebase=emulator) 可測試兩站同步。在 Auth 模擬器建立帳號，並在 Firestore 模擬器以相同 UID 建立 `members/{uid}`，將 `role` 設為 `teacher`。

# haneda-board

羽田空港のフライト到着・出発案内を、PCのブラウザで全画面表示する個人用ボード（非公式）。

- データ: 公共交通オープンデータセンター（ODPT）の `odpt:FlightInformationArrival` / `odpt:FlightInformationDeparture`
- 初回は S キーで ODPT のアクセストークンを入力（ブラウザ内にのみ保存）
- F: 全画面 / ← →: 画面切替 / R: 今すぐ更新
- URL指定例: `?views=T1-arr,T1-dep&rotate=20&scale=1.2`
- 見た目の確認だけなら `?demo=1`

実際の運航情報は空港・航空会社の公式案内で確認してください。

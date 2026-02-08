/**
 * CSV → Firestore 一括インポートスクリプト
 *
 * 使用例:
 * node import.js --file ../data/restaurants.csv --collection restaurants
 * node import.js --file ../data/mosques.csv --collection mosques
 * node import.js --file ../data/activities.csv --collection activities
 */

const admin = require("firebase-admin");
const fs = require("fs");
const Papa = require("papaparse");
const ngeohash = require("ngeohash");

// Firebase Admin SDK初期化（サービスアカウントキーを使用）
const serviceAccount = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (serviceAccount) {
  admin.initializeApp({
    credential: admin.credential.cert(require(serviceAccount)),
  });
} else {
  // エミュレータ使用時
  admin.initializeApp();
}

const db = admin.firestore();

// コマンドライン引数のパース
function parseArgs() {
  const args = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace("--", "");
    args[key] = argv[i + 1];
  }
  return args;
}

// 各コレクションの必須フィールド定義
const REQUIRED_FIELDS = {
  restaurants: ["name", "area", "latitude", "longitude", "cuisine", "halal_label"],
  mosques: ["name", "address", "latitude", "longitude", "area"],
  activities: ["name", "area", "latitude", "longitude", "category"],
};

// データバリデーション
function validateRow(row, collection, rowIndex) {
  const errors = [];
  const required = REQUIRED_FIELDS[collection];

  if (!required) {
    return [`行 ${rowIndex}: 不明なコレクション「${collection}」`];
  }

  // 必須フィールドチェック
  for (const field of required) {
    if (!row[field] || row[field].toString().trim() === "") {
      errors.push(`行 ${rowIndex}: 必須フィールド「${field}」が空です`);
    }
  }

  // 緯度・経度の型チェック
  if (row.latitude && isNaN(parseFloat(row.latitude))) {
    errors.push(`行 ${rowIndex}: 緯度「${row.latitude}」が数値ではありません`);
  }
  if (row.longitude && isNaN(parseFloat(row.longitude))) {
    errors.push(`行 ${rowIndex}: 経度「${row.longitude}」が数値ではありません`);
  }

  // ハラルラベルの値チェック（レストランのみ）
  if (collection === "restaurants" && row.halal_label) {
    const validLabels = ["Certified", "Muslim-friendly", "Pork-free"];
    if (!validLabels.includes(row.halal_label)) {
      errors.push(`行 ${rowIndex}: halal_label「${row.halal_label}」は無効です（${validLabels.join("/")}）`);
    }
  }

  return errors;
}

// 行データをFirestoreドキュメント形式に変換
function transformRow(row, collection) {
  const lat = parseFloat(row.latitude);
  const lng = parseFloat(row.longitude);

  // Geohashを計算（位置情報検索用、精度9桁）
  const geohash = ngeohash.encode(lat, lng, 9);

  // 基本フィールド
  const doc = {
    ...row,
    latitude: lat,
    longitude: lng,
    geohash: geohash,
    location: new admin.firestore.GeoPoint(lat, lng),
    created_at: admin.firestore.FieldValue.serverTimestamp(),
    updated_at: admin.firestore.FieldValue.serverTimestamp(),
  };

  // コレクション固有の変換
  if (collection === "restaurants") {
    // tagsをカンマ区切りから配列に変換
    if (doc.tags) {
      doc.tags = doc.tags.split(",").map((t) => t.trim());
    } else {
      doc.tags = [];
    }
    // 評価の初期値
    doc.rating_avg = 0;
    doc.review_count = 0;
  }

  if (collection === "mosques") {
    // boolean型に変換
    doc.has_wudu = doc.has_wudu === "true";
    doc.has_women_section = doc.has_women_section === "true";
    doc.friday_prayer = doc.friday_prayer === "true";
    // 収容人数を数値に変換
    if (doc.capacity) {
      doc.capacity = parseInt(doc.capacity, 10);
    }
  }

  if (collection === "activities") {
    // 所要時間を数値に変換
    if (doc.duration_minutes) {
      doc.duration_minutes = parseInt(doc.duration_minutes, 10);
    }
  }

  return doc;
}

// メイン処理
async function main() {
  const args = parseArgs();

  if (!args.file || !args.collection) {
    console.error("使用法: node import.js --file <CSVファイルパス> --collection <コレクション名>");
    console.error("例: node import.js --file ../data/restaurants.csv --collection restaurants");
    process.exit(1);
  }

  const { file, collection } = args;

  // CSVファイルの読み込み
  if (!fs.existsSync(file)) {
    console.error(`エラー: ファイル「${file}」が見つかりません`);
    process.exit(1);
  }

  const csvContent = fs.readFileSync(file, "utf-8");

  // コメント行（#始まり）を除去
  const cleanedCsv = csvContent
    .split("\n")
    .filter((line) => !line.startsWith("#"))
    .join("\n");

  // CSVパース
  const { data, errors: parseErrors } = Papa.parse(cleanedCsv, {
    header: true,
    skipEmptyLines: true,
    trimHeaders: true,
  });

  if (parseErrors.length > 0) {
    console.warn("CSVパース警告:");
    parseErrors.forEach((e) => console.warn(`  - 行 ${e.row}: ${e.message}`));
  }

  console.log(`\n📄 ファイル: ${file}`);
  console.log(`📦 コレクション: ${collection}`);
  console.log(`📊 データ行数: ${data.length}\n`);

  // バリデーションとインポート
  let successCount = 0;
  let skipCount = 0;
  const skippedRows = [];

  // 500件ずつバッチ書き込み
  const BATCH_SIZE = 500;

  for (let i = 0; i < data.length; i += BATCH_SIZE) {
    const batch = db.batch();
    const chunk = data.slice(i, i + BATCH_SIZE);
    let batchCount = 0;

    for (let j = 0; j < chunk.length; j++) {
      const row = chunk[j];
      const rowIndex = i + j + 2; // ヘッダー行 + 0-indexed → 1-indexed

      // バリデーション
      const validationErrors = validateRow(row, collection, rowIndex);
      if (validationErrors.length > 0) {
        skipCount++;
        skippedRows.push({ row: rowIndex, errors: validationErrors });
        continue;
      }

      // データ変換
      const doc = transformRow(row, collection);

      // ドキュメントIDを自動生成してバッチに追加
      const docRef = db.collection(collection).doc();
      batch.set(docRef, doc);
      batchCount++;
    }

    // バッチコミット
    if (batchCount > 0) {
      await batch.commit();
      successCount += batchCount;
      console.log(`  ✅ バッチ ${Math.floor(i / BATCH_SIZE) + 1}: ${batchCount}件インポート完了`);
    }
  }

  // サマリー表示
  console.log("\n" + "=".repeat(50));
  console.log("📊 インポート結果サマリー");
  console.log("=".repeat(50));
  console.log(`  ✅ 成功: ${successCount}件`);
  console.log(`  ⏭️  スキップ: ${skipCount}件`);
  console.log(`  📊 合計: ${data.length}件`);

  if (skippedRows.length > 0) {
    console.log("\n⚠️  スキップされた行の詳細:");
    skippedRows.forEach(({ row, errors }) => {
      errors.forEach((e) => console.log(`  - ${e}`));
    });
  }

  console.log("\n完了しました。");
  process.exit(0);
}

main().catch((error) => {
  console.error("致命的エラー:", error);
  process.exit(1);
});

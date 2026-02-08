/**
 * レビュー機能 Cloud Functions
 *
 * レストランのレビュー投稿・取得・編集・削除を処理する。
 * 画像アップロード、平均評価の自動更新、重複投稿防止を含む。
 */

const functions = require("firebase-functions");
const admin = require("firebase-admin");
const cors = require("cors")({ origin: true });

const db = admin.firestore();
const storage = admin.storage();

// テンプレートコメント定義
const TEMPLATE_COMMENTS = {
  clean: "The restaurant was very clean",
  accurate_halal: "Halal information was accurate",
  kind_staff: "Staff was kind and helpful",
  good_taste: "Food was delicious",
  prayer_space: "Prayer space available nearby",
  english_menu: "English menu available",
  family_friendly: "Family-friendly atmosphere",
};

// Firebase Authentication認証ヘルパー
async function verifyAuth(req) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  try {
    const token = authHeader.split("Bearer ")[1];
    return await admin.auth().verifyIdToken(token);
  } catch (error) {
    return null;
  }
}

// Base64画像をCloud Storageにアップロード
async function uploadImage(base64Data, userId, reviewId, index) {
  const bucket = storage.bucket();
  const fileName = `reviews/${userId}/${reviewId}_${index}.jpg`;
  const file = bucket.file(fileName);

  // Base64デコード
  const buffer = Buffer.from(base64Data, "base64");

  // 5MB上限チェック
  if (buffer.length > 5 * 1024 * 1024) {
    throw new Error(`画像${index + 1}が5MBを超えています`);
  }

  await file.save(buffer, {
    metadata: {
      contentType: "image/jpeg",
    },
  });

  // 公開URLを取得
  await file.makePublic();
  return `https://storage.googleapis.com/${bucket.name}/${fileName}`;
}

// レビュー投稿
exports.createReview = functions.region("asia-northeast1").https.onRequest((req, res) => {
  cors(req, res, async () => {
    try {
      if (req.method !== "POST") {
        return res.status(405).json({ error: "Method not allowed" });
      }

      // 認証チェック
      const user = await verifyAuth(req);
      if (!user) {
        return res.status(401).json({ error: "認証が必要です" });
      }

      const { restaurant_id, rating, comment, template_ids, photos } = req.body;

      // バリデーション
      if (!restaurant_id) {
        return res.status(400).json({ error: "restaurant_idは必須です" });
      }
      if (!rating || rating < 1 || rating > 5) {
        return res.status(400).json({ error: "ratingは1〜5の間で指定してください" });
      }

      // レストランの存在確認
      const restaurantRef = db.collection("restaurants").doc(restaurant_id);
      const restaurantDoc = await restaurantRef.get();
      if (!restaurantDoc.exists) {
        return res.status(404).json({ error: "レストランが見つかりません" });
      }

      // 重複レビューチェック（同一ユーザー・同一店舗）
      const existingReview = await db.collection("reviews")
        .where("user_id", "==", user.uid)
        .where("restaurant_id", "==", restaurant_id)
        .limit(1)
        .get();

      if (!existingReview.empty) {
        return res.status(409).json({ error: "この店舗には既にレビューを投稿済みです" });
      }

      // テンプレートコメントを展開
      const templateTexts = (template_ids || [])
        .filter((id) => TEMPLATE_COMMENTS[id])
        .map((id) => TEMPLATE_COMMENTS[id]);

      // レビュードキュメントIDを先に生成
      const reviewRef = db.collection("reviews").doc();
      const reviewId = reviewRef.id;

      // 画像アップロード（最大3枚）
      const photoUrls = [];
      if (photos && photos.length > 0) {
        const photosToUpload = photos.slice(0, 3);
        for (let i = 0; i < photosToUpload.length; i++) {
          const url = await uploadImage(photosToUpload[i], user.uid, reviewId, i);
          photoUrls.push(url);
        }
      }

      // レビューデータ作成
      const reviewData = {
        restaurant_id,
        user_id: user.uid,
        rating: parseFloat(rating),
        comment: comment || "",
        template_ids: template_ids || [],
        template_texts: templateTexts,
        photos: photoUrls,
        created_at: admin.firestore.FieldValue.serverTimestamp(),
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
      };

      // トランザクションでレビュー保存 + 平均評価更新
      await db.runTransaction(async (transaction) => {
        const restaurantSnap = await transaction.get(restaurantRef);
        const restaurantData = restaurantSnap.data();

        const currentCount = restaurantData.review_count || 0;
        const currentAvg = restaurantData.rating_avg || 0;

        // 新しい平均評価を計算
        const newCount = currentCount + 1;
        const newAvg = (currentAvg * currentCount + parseFloat(rating)) / newCount;

        // レビューを保存
        transaction.set(reviewRef, reviewData);

        // レストランの評価を更新
        transaction.update(restaurantRef, {
          rating_avg: Math.round(newAvg * 100) / 100,
          review_count: newCount,
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
        });
      });

      return res.status(201).json({
        id: reviewId,
        ...reviewData,
        created_at: new Date().toISOString(),
      });
    } catch (error) {
      console.error("レビュー投稿エラー:", error);
      return res.status(500).json({ error: "レビューの投稿中にエラーが発生しました" });
    }
  });
});

// レビュー取得
exports.getReviews = functions.region("asia-northeast1").https.onRequest((req, res) => {
  cors(req, res, async () => {
    try {
      if (req.method !== "GET") {
        return res.status(405).json({ error: "Method not allowed" });
      }

      const { restaurant_id, limit: limitStr, offset: offsetStr } = req.query;

      if (!restaurant_id) {
        return res.status(400).json({ error: "restaurant_idは必須です" });
      }

      const limit = parseInt(limitStr) || 20;
      const offset = parseInt(offsetStr) || 0;

      // レビューを取得（作成日時の降順）
      let query = db.collection("reviews")
        .where("restaurant_id", "==", restaurant_id)
        .orderBy("created_at", "desc")
        .limit(limit);

      // オフセット対応（カーソルベース）
      if (offset > 0) {
        const allDocs = await db.collection("reviews")
          .where("restaurant_id", "==", restaurant_id)
          .orderBy("created_at", "desc")
          .limit(offset)
          .get();

        if (!allDocs.empty) {
          const lastDoc = allDocs.docs[allDocs.docs.length - 1];
          query = query.startAfter(lastDoc);
        }
      }

      const snapshot = await query.get();
      const reviews = snapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
        created_at: doc.data().created_at?.toDate?.()?.toISOString() || null,
        updated_at: doc.data().updated_at?.toDate?.()?.toISOString() || null,
      }));

      return res.status(200).json({
        restaurant_id,
        reviews,
        count: reviews.length,
        offset,
        limit,
      });
    } catch (error) {
      console.error("レビュー取得エラー:", error);
      return res.status(500).json({ error: "レビューの取得中にエラーが発生しました" });
    }
  });
});

// レビュー編集（自分のレビューのみ）
exports.updateReview = functions.region("asia-northeast1").https.onRequest((req, res) => {
  cors(req, res, async () => {
    try {
      if (req.method !== "PUT") {
        return res.status(405).json({ error: "Method not allowed" });
      }

      // 認証チェック
      const user = await verifyAuth(req);
      if (!user) {
        return res.status(401).json({ error: "認証が必要です" });
      }

      // URLからreviewIdを取得
      const pathParts = req.path.split("/");
      const reviewId = pathParts[pathParts.length - 1];

      if (!reviewId) {
        return res.status(400).json({ error: "reviewIdは必須です" });
      }

      // レビューの存在確認と所有者チェック
      const reviewRef = db.collection("reviews").doc(reviewId);
      const reviewDoc = await reviewRef.get();

      if (!reviewDoc.exists) {
        return res.status(404).json({ error: "レビューが見つかりません" });
      }

      if (reviewDoc.data().user_id !== user.uid) {
        return res.status(403).json({ error: "自分のレビューのみ編集できます" });
      }

      const { rating, comment, template_ids } = req.body;
      const updateData = {
        updated_at: admin.firestore.FieldValue.serverTimestamp(),
      };

      if (rating !== undefined) {
        if (rating < 1 || rating > 5) {
          return res.status(400).json({ error: "ratingは1〜5の間で指定してください" });
        }
        updateData.rating = parseFloat(rating);
      }
      if (comment !== undefined) updateData.comment = comment;
      if (template_ids !== undefined) {
        updateData.template_ids = template_ids;
        updateData.template_texts = template_ids
          .filter((id) => TEMPLATE_COMMENTS[id])
          .map((id) => TEMPLATE_COMMENTS[id]);
      }

      // トランザクションで更新（評価が変わった場合は平均も再計算）
      if (updateData.rating) {
        const oldRating = reviewDoc.data().rating;
        const restaurantRef = db.collection("restaurants").doc(reviewDoc.data().restaurant_id);

        await db.runTransaction(async (transaction) => {
          const restaurantSnap = await transaction.get(restaurantRef);
          const restaurantData = restaurantSnap.data();

          const count = restaurantData.review_count || 1;
          const currentAvg = restaurantData.rating_avg || 0;

          // 平均評価を再計算（旧評価を除去して新評価を追加）
          const newAvg = (currentAvg * count - oldRating + updateData.rating) / count;

          transaction.update(reviewRef, updateData);
          transaction.update(restaurantRef, {
            rating_avg: Math.round(newAvg * 100) / 100,
            updated_at: admin.firestore.FieldValue.serverTimestamp(),
          });
        });
      } else {
        await reviewRef.update(updateData);
      }

      return res.status(200).json({ id: reviewId, message: "レビューを更新しました" });
    } catch (error) {
      console.error("レビュー更新エラー:", error);
      return res.status(500).json({ error: "レビューの更新中にエラーが発生しました" });
    }
  });
});

// レビュー削除（自分のレビューのみ）
exports.deleteReview = functions.region("asia-northeast1").https.onRequest((req, res) => {
  cors(req, res, async () => {
    try {
      if (req.method !== "DELETE") {
        return res.status(405).json({ error: "Method not allowed" });
      }

      // 認証チェック
      const user = await verifyAuth(req);
      if (!user) {
        return res.status(401).json({ error: "認証が必要です" });
      }

      // URLからreviewIdを取得
      const pathParts = req.path.split("/");
      const reviewId = pathParts[pathParts.length - 1];

      if (!reviewId) {
        return res.status(400).json({ error: "reviewIdは必須です" });
      }

      // レビューの存在確認と所有者チェック
      const reviewRef = db.collection("reviews").doc(reviewId);
      const reviewDoc = await reviewRef.get();

      if (!reviewDoc.exists) {
        return res.status(404).json({ error: "レビューが見つかりません" });
      }

      if (reviewDoc.data().user_id !== user.uid) {
        return res.status(403).json({ error: "自分のレビューのみ削除できます" });
      }

      const reviewData = reviewDoc.data();
      const restaurantRef = db.collection("restaurants").doc(reviewData.restaurant_id);

      // トランザクションで削除 + 平均評価更新
      await db.runTransaction(async (transaction) => {
        const restaurantSnap = await transaction.get(restaurantRef);
        const restaurantData = restaurantSnap.data();

        const currentCount = restaurantData.review_count || 1;
        const currentAvg = restaurantData.rating_avg || 0;

        // 平均評価を再計算
        const newCount = currentCount - 1;
        const newAvg = newCount > 0 ? (currentAvg * currentCount - reviewData.rating) / newCount : 0;

        transaction.delete(reviewRef);
        transaction.update(restaurantRef, {
          rating_avg: Math.round(newAvg * 100) / 100,
          review_count: newCount,
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
        });
      });

      // 画像も削除
      if (reviewData.photos && reviewData.photos.length > 0) {
        const bucket = storage.bucket();
        for (const photoUrl of reviewData.photos) {
          try {
            const fileName = photoUrl.split(`${bucket.name}/`)[1];
            if (fileName) {
              await bucket.file(fileName).delete();
            }
          } catch (deleteError) {
            console.warn("画像削除警告:", deleteError.message);
          }
        }
      }

      return res.status(200).json({ id: reviewId, message: "レビューを削除しました" });
    } catch (error) {
      console.error("レビュー削除エラー:", error);
      return res.status(500).json({ error: "レビューの削除中にエラーが発生しました" });
    }
  });
});

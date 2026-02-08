/**
 * AI旅程プランナー Cloud Function
 *
 * OpenAI API（gpt-4o-mini）を使用して、礼拝時間とハラル対応レストランを
 * 組み込んだ最適な旅程を生成する。
 */

const functions = require("firebase-functions");
const admin = require("firebase-admin");
const { OpenAI } = require("openai");
const adhan = require("adhan");
const cors = require("cors")({ origin: true });

const db = admin.firestore();

// レート制限: 1ユーザーあたり1分に3回まで
const RATE_LIMIT_MAX = 3;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;

// レート制限チェック
async function checkRateLimit(userId) {
  const now = Date.now();
  const ref = db.collection("rateLimits").doc(`itinerary_${userId}`);
  const doc = await ref.get();

  if (doc.exists) {
    const data = doc.data();
    const windowStart = now - RATE_LIMIT_WINDOW_MS;
    // ウィンドウ内のリクエストをフィルタ
    const recentRequests = (data.requests || []).filter((t) => t > windowStart);

    if (recentRequests.length >= RATE_LIMIT_MAX) {
      return false;
    }

    // 新しいリクエストを追加
    recentRequests.push(now);
    await ref.set({ requests: recentRequests });
  } else {
    await ref.set({ requests: [now] });
  }
  return true;
}

// 礼拝時間を計算（adhanライブラリ使用）
function calculatePrayerTimes(date, latitude, longitude) {
  const coordinates = new adhan.Coordinates(latitude, longitude);
  const params = adhan.CalculationMethod.MuslimWorldLeague();
  const prayerTimes = new adhan.PrayerTimes(coordinates, date, params);

  const formatTime = (dateObj) => {
    const hours = dateObj.getHours().toString().padStart(2, "0");
    const minutes = dateObj.getMinutes().toString().padStart(2, "0");
    return `${hours}:${minutes}`;
  };

  return {
    fajr: formatTime(prayerTimes.fajr),
    sunrise: formatTime(prayerTimes.sunrise),
    dhuhr: formatTime(prayerTimes.dhuhr),
    asr: formatTime(prayerTimes.asr),
    maghrib: formatTime(prayerTimes.maghrib),
    isha: formatTime(prayerTimes.isha),
  };
}

// Firestoreからデータを取得
async function fetchData(dietary, interests, baseArea) {
  // レストランを取得（食事制限に基づくフィルタ）
  let restaurantsQuery = db.collection("restaurants");
  if (dietary === "Halal") {
    restaurantsQuery = restaurantsQuery.where("halal_label", "in", ["Certified", "Muslim-friendly"]);
  }
  const restaurantsSnap = await restaurantsQuery.limit(50).get();
  const restaurants = restaurantsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  // モスクを取得
  const mosquesSnap = await db.collection("mosques").limit(20).get();
  const mosques = mosquesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  // アクティビティを取得（興味に基づくフィルタ）
  let activitiesQuery = db.collection("activities");
  if (interests && interests.length > 0) {
    activitiesQuery = activitiesQuery.where("category", "in", interests.slice(0, 10));
  }
  const activitiesSnap = await activitiesQuery.limit(50).get();
  const activities = activitiesSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  return { restaurants, mosques, activities };
}

// OpenAI APIのシステムプロンプト
function buildSystemPrompt(prayerTimesMap, restaurants, mosques, activities, language) {
  const langInstructions = {
    en: "Respond in English.",
    ja: "Respond in Japanese.",
    id: "Respond in Indonesian (Bahasa Indonesia).",
    ms: "Respond in Malay (Bahasa Melayu).",
  };

  return `You are a travel itinerary planner for Muslim travelers visiting Tokyo, Japan.
You work for the ICHIGO ICHIE app.

${langInstructions[language] || langInstructions.en}

IMPORTANT RULES:
1. Include ALL 5 daily prayer times (Fajr, Dhuhr, Asr, Maghrib, Isha) in each day's schedule.
2. Plan 3 meals per day, all from the provided restaurant list that match the user's dietary requirements.
3. Include the restaurant_id field for each meal recommendation.
4. Consider realistic travel times between locations.
5. Select activities based on user interests.
6. Use the exact prayer times provided below.

PRAYER TIMES BY DATE:
${JSON.stringify(prayerTimesMap, null, 2)}

AVAILABLE RESTAURANTS (use these for meal recommendations):
${JSON.stringify(restaurants.map((r) => ({
    id: r.id, name: r.name, area: r.area, cuisine: r.cuisine,
    halal_label: r.halal_label, price_range: r.price_range,
  })), null, 2)}

AVAILABLE MOSQUES:
${JSON.stringify(mosques.map((m) => ({
    id: m.id, name: m.name, area: m.area,
  })), null, 2)}

AVAILABLE ACTIVITIES:
${JSON.stringify(activities.map((a) => ({
    id: a.id, name: a.name, area: a.area, category: a.category,
    duration_minutes: a.duration_minutes,
  })), null, 2)}

OUTPUT FORMAT:
Return ONLY valid JSON matching this structure (no markdown, no explanation):
{
  "plan": [
    {
      "day": 1,
      "date": "YYYY-MM-DD",
      "title": "Area name / theme",
      "items": [
        {
          "time": "HH:MM",
          "type": "prayer|activity|meal|travel",
          "name": "Item name",
          "location": "Location/area",
          "duration_minutes": 60,
          "notes": "Additional info",
          "restaurant_id": "only for meals",
          "halal_label": "only for meals"
        }
      ]
    }
  ]
}`;
}

// メインのCloud Function
exports.generateItinerary = functions.region("asia-northeast1").https.onRequest((req, res) => {
  cors(req, res, async () => {
    try {
      // POSTメソッドのみ許可
      if (req.method !== "POST") {
        return res.status(405).json({ error: "Method not allowed" });
      }

      // Firebase Authentication認証チェック
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.status(401).json({ error: "認証が必要です" });
      }

      let userId;
      try {
        const token = authHeader.split("Bearer ")[1];
        const decodedToken = await admin.auth().verifyIdToken(token);
        userId = decodedToken.uid;
      } catch (authError) {
        return res.status(401).json({ error: "無効な認証トークンです" });
      }

      // レート制限チェック
      const allowed = await checkRateLimit(userId);
      if (!allowed) {
        return res.status(429).json({ error: "リクエスト制限を超えました。1分後に再試行してください。" });
      }

      // リクエストボディのバリデーション
      const { days, dietary, interests, startDate, baseArea, language } = req.body;

      if (!days || days < 1 || days > 7) {
        return res.status(400).json({ error: "daysは1〜7の間で指定してください" });
      }
      if (!dietary) {
        return res.status(400).json({ error: "dietaryは必須です" });
      }
      if (!startDate) {
        return res.status(400).json({ error: "startDateは必須です" });
      }

      // 東京の座標（デフォルト）
      const latitude = 35.6762;
      const longitude = 139.6503;

      // 各日の礼拝時間を計算
      const prayerTimesMap = {};
      for (let i = 0; i < days; i++) {
        const date = new Date(startDate);
        date.setDate(date.getDate() + i);
        const dateStr = date.toISOString().split("T")[0];
        prayerTimesMap[dateStr] = calculatePrayerTimes(date, latitude, longitude);
      }

      // Firestoreからデータを取得
      const { restaurants, mosques, activities } = await fetchData(dietary, interests, baseArea);

      // OpenAI APIクライアント初期化
      const openai = new OpenAI({
        apiKey: functions.config().openai?.key || process.env.OPENAI_API_KEY,
      });

      // システムプロンプトを構築
      const systemPrompt = buildSystemPrompt(
        prayerTimesMap, restaurants, mosques, activities, language || "en",
      );

      // ユーザープロンプト
      const userPrompt = `Please create a ${days}-day travel itinerary for Tokyo starting from ${startDate}.
Base area: ${baseArea || "Asakusa"}
Dietary requirement: ${dietary}
Interests: ${(interests || []).join(", ")}
Language preference: ${language || "en"}`;

      // OpenAI APIリクエスト
      const completion = await openai.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        max_tokens: 4000,
        temperature: 0.7,
      });

      // レスポンスをパース
      const responseText = completion.choices[0].message.content;
      let plan;
      try {
        plan = JSON.parse(responseText);
      } catch (parseError) {
        // JSONブロックを抽出して再パース
        const jsonMatch = responseText.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          plan = JSON.parse(jsonMatch[0]);
        } else {
          throw new Error("AIの応答をパースできませんでした");
        }
      }

      // 礼拝時間情報をレスポンスに追加
      const response = {
        ...plan,
        prayer_times: prayerTimesMap,
      };

      // Firestoreに保存
      await db.collection("savedPlans").add({
        user_id: userId,
        plan: response,
        request: { days, dietary, interests, startDate, baseArea, language },
        created_at: admin.firestore.FieldValue.serverTimestamp(),
      });

      return res.status(200).json(response);
    } catch (error) {
      console.error("旅程生成エラー:", error);

      if (error.code === "rate_limit_exceeded") {
        return res.status(429).json({ error: "OpenAI APIのレート制限に達しました。しばらくお待ちください。" });
      }

      return res.status(500).json({ error: "旅程の生成中にエラーが発生しました" });
    }
  });
});

/**
 * ICHIGO ICHIE - Cloud Functions エントリーポイント
 *
 * 訪日ムスリム観光客向けアプリのバックエンドAPI
 * - AI旅程プランナー（OpenAI API連携）
 * - 礼拝時間計算
 * - レビュー機能
 */

const admin = require("firebase-admin");

// Firebase Admin SDK初期化
admin.initializeApp();

// 各モジュールのエクスポート
const itinerary = require("./itinerary");
const prayerTimes = require("./prayerTimes");
const reviews = require("./reviews");

// AI旅程プランナー
exports.generateItinerary = itinerary.generateItinerary;

// 礼拝時間計算
exports.prayerTimes = prayerTimes.getPrayerTimes;

// レビュー機能
exports.createReview = reviews.createReview;
exports.getReviews = reviews.getReviews;
exports.updateReview = reviews.updateReview;
exports.deleteReview = reviews.deleteReview;

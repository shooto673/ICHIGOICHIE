// FlutterFlow Custom Action: getNearbyRestaurants
// 近くのレストランをGeohash範囲クエリで取得し、距離順にソートする

import 'dart:math';
import 'package:cloud_firestore/cloud_firestore.dart';

Future<List<Map<String, dynamic>>> getNearbyRestaurants(
  double latitude,
  double longitude,
  double radiusKm,
  String? halalLabel,
  String? cuisine,
) async {
  // Geohashの精度をラジアスに基づいて決定
  final int precision = radiusKm <= 1 ? 7 : radiusKm <= 5 ? 6 : 5;

  // Geohashの範囲を計算（簡易版）
  final String centerHash = _encodeGeohash(latitude, longitude, precision);
  final List<String> neighbors = _getGeohashNeighbors(centerHash);
  final List<String> searchHashes = [centerHash, ...neighbors];

  // Firestoreクエリ
  List<Map<String, dynamic>> results = [];

  for (final hash in searchHashes) {
    Query query = FirebaseFirestore.instance
        .collection('restaurants')
        .where('geohash', isGreaterThanOrEqualTo: hash)
        .where('geohash', isLessThan: hash + '\uf8ff');

    final snapshot = await query.get();

    for (final doc in snapshot.docs) {
      final data = doc.data() as Map<String, dynamic>;

      // ハラルラベルでフィルタ
      if (halalLabel != null &&
          halalLabel.isNotEmpty &&
          data['halal_label'] != halalLabel) {
        continue;
      }

      // 料理ジャンルでフィルタ
      if (cuisine != null &&
          cuisine.isNotEmpty &&
          data['cuisine'] != cuisine) {
        continue;
      }

      // 距離を計算
      final double distance = calculateDistance(
        latitude,
        longitude,
        (data['latitude'] as num).toDouble(),
        (data['longitude'] as num).toDouble(),
      );

      // 指定半径内のみ
      if (distance <= radiusKm) {
        results.add({
          ...data,
          'id': doc.id,
          'distance_km': double.parse(distance.toStringAsFixed(2)),
        });
      }
    }
  }

  // 距離順にソート
  results.sort((a, b) =>
      (a['distance_km'] as double).compareTo(b['distance_km'] as double));

  return results;
}

// Geohashエンコード（簡易実装）
String _encodeGeohash(double lat, double lng, int precision) {
  const base32 = '0123456789bcdefghjkmnpqrstuvwxyz';
  double minLat = -90, maxLat = 90;
  double minLng = -180, maxLng = 180;
  bool isLng = true;
  int bit = 0;
  int ch = 0;
  String hash = '';

  while (hash.length < precision) {
    if (isLng) {
      final mid = (minLng + maxLng) / 2;
      if (lng > mid) {
        ch |= (1 << (4 - bit));
        minLng = mid;
      } else {
        maxLng = mid;
      }
    } else {
      final mid = (minLat + maxLat) / 2;
      if (lat > mid) {
        ch |= (1 << (4 - bit));
        minLat = mid;
      } else {
        maxLat = mid;
      }
    }
    isLng = !isLng;
    bit++;
    if (bit == 5) {
      hash += base32[ch];
      bit = 0;
      ch = 0;
    }
  }
  return hash;
}

// Geohash隣接ハッシュ取得（簡易版 - 8方向）
List<String> _getGeohashNeighbors(String hash) {
  // 簡易実装: プレフィックスベースの近傍探索
  if (hash.isEmpty) return [];
  final prefix = hash.substring(0, hash.length - 1);
  const base32 = '0123456789bcdefghjkmnpqrstuvwxyz';
  final lastChar = hash[hash.length - 1];
  final idx = base32.indexOf(lastChar);

  List<String> neighbors = [];
  for (int i = max(0, idx - 1); i <= min(base32.length - 1, idx + 1); i++) {
    if (i != idx) {
      neighbors.add(prefix + base32[i]);
    }
  }
  return neighbors;
}

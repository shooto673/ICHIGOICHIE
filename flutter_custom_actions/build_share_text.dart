// FlutterFlow Custom Action: buildShareText
// SNSシェア用テキストを生成する（日本語/英語対応）

String buildShareText(
  String restaurantName,
  String halalLabel,
  double rating,
  String area,
) {
  // 星評価を絵文字で表現
  final int fullStars = rating.floor();
  final bool hasHalf = (rating - fullStars) >= 0.5;
  String stars = '';
  for (int i = 0; i < fullStars; i++) {
    stars += '\u2B50'; // 星マーク
  }
  if (hasHalf) stars += '\u2B50';

  // ハラルラベルの絵文字表現
  String labelEmoji;
  switch (halalLabel) {
    case 'Certified':
      labelEmoji = '\u2705 Halal Certified'; // チェックマーク
      break;
    case 'Muslim-friendly':
      labelEmoji = '\uD83D\uDFE2 Muslim-friendly'; // 緑丸
      break;
    case 'Pork-free':
      labelEmoji = '\uD83D\uDD36 Pork-free'; // オレンジ菱形
      break;
    default:
      labelEmoji = halalLabel;
  }

  // 英語版シェアテキスト
  final String text = '''Found a great halal spot in Tokyo! \uD83C\uDDEF\uD83C\uDDF5

\uD83C\uDF7D $restaurantName
\uD83D\uDCCD $area, Tokyo
$labelEmoji
$stars ${rating.toStringAsFixed(1)}/5.0

Discovered on ICHIGO ICHIE - Halal Travel App for Japan
#ICHIGOICHIE #HalalJapan #MuslimTravel #Tokyo''';

  return text;
}

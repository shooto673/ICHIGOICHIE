# Firebase Authentication 設定手順

## 認証プロバイダの有効化

Firebase Consoleで以下のプロバイダを有効にしてください。

### 1. メール/パスワード認証
1. Firebase Console → Authentication → Sign-in method
2. 「メール/パスワード」を選択
3. 「有効にする」をON
4. 保存

### 2. Google認証
1. Firebase Console → Authentication → Sign-in method
2. 「Google」を選択
3. 「有効にする」をON
4. プロジェクトのサポートメールを設定
5. 保存

### 3. Apple認証
1. Apple Developer Programでアプリを登録
2. Services IDを作成し、Sign in with Appleを有効化
3. Firebase Console → Authentication → Sign-in method
4. 「Apple」を選択
5. 「有効にする」をON
6. Services IDとOAuth code flow configを設定
7. 保存

## Firebase CLI コマンド一式

```bash
# Firebase CLIのインストール
npm install -g firebase-tools

# ログイン
firebase login

# プロジェクト初期化（既にファイルが作成済みのため不要）
# firebase init firestore functions storage

# エミュレータ起動（開発用）
firebase emulators:start

# Cloud Functionsのデプロイ
firebase deploy --only functions

# Firestoreルールのデプロイ
firebase deploy --only firestore:rules

# Firestoreインデックスのデプロイ
firebase deploy --only firestore:indexes

# Storageルールのデプロイ
firebase deploy --only storage

# 全体デプロイ
firebase deploy

# OpenAI APIキーの設定
firebase functions:config:set openai.key="YOUR_OPENAI_API_KEY"
```

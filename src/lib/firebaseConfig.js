// ---------------------------------------------------------------------------
// Firebase proje ayarları
// ---------------------------------------------------------------------------
// Bu değerleri Firebase Console'dan alacaksın:
//   Project Settings (⚙) > "Your apps" > Web app (</>) > firebaseConfig
//
// NOT: Bu değerler tarayıcı (client) içindir; GİZLİ DEĞİLDİR ve herkese açık
// repoda durabilir. Güvenlik, Firestore güvenlik kuralları + Authentication ile
// sağlanır. Değerler boş kaldığı sürece uygulama "yerel mod"da çalışır
// (veriler yalnızca o cihazda tutulur, cihazlar arası paylaşım olmaz).
// ---------------------------------------------------------------------------
// GEÇİCİ — YEREL MOD: Firebase Authentication proje tarafında geçersiz/devre dışı
// (API_KEY_INVALID) olduğu için giriş çalışmıyordu. apiKey + projectId boşaltıldı
// → FIREBASE_ENABLED=false → uygulama yerel modda açılır (giriş kod hesaplarıyla,
// veriler cihazda tutulur). Firebase düzelince geri açmak için eski değerler:
//   apiKey:    'AIzaSyAKcFtOSwyTftvU7wz5HOt5BeCSSIwYBeo'
//   projectId: 'oscar-spa-71823'
export const firebaseConfig = {
  apiKey: '',
  authDomain: 'oscar-spa-71823.firebaseapp.com',
  projectId: '',
  storageBucket: 'oscar-spa-71823.firebasestorage.app',
  messagingSenderId: '261608365338',
  appId: '1:261608365338:web:ec51a723787db92834a0a3',
}

// Girişte kullanıcı adını e-postaya çeviren sabit alan adı (Firebase Auth
// e-posta ister; kullanıcı yine sadece "dita" yazıp girer).
export const AUTH_EMAIL_SUFFIX = '@oscarspa.app'

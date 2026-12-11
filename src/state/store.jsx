import { createContext, useContext, useMemo, useState, useCallback, useEffect, useRef } from 'react'
import * as mock from '../data/mock.js'
import { notifyAssignment } from '../lib/notify.js'
import { sendTemplate, WA_TPL, WA_ENABLED } from '../lib/wa.js'
import { postSpaElektra } from '../lib/elektra.js'
// Firebase KALDIRILDI — giriş + veri artık kendi sunucumuzda (/spa/api.php; bkz. public/api.php).
const FIREBASE_ENABLED = true // "sunucu modu": eski Firebase dallanmaları sunucu yolunu kullanır.

const StoreCtx = createContext(null)
export const useStore = () => useContext(StoreCtx)

const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m }
const overlap = (aS, aE, bS, bE) => toMin(aS) < toMin(bE) && toMin(bS) < toMin(aE)
const uid = () => 'x' + Math.random().toString(36).slice(2, 8)
const ymd = (d = new Date()) => { const x = new Date(d); const z = (n) => String(n).padStart(2, '0'); return `${x.getFullYear()}-${z(x.getMonth() + 1)}-${z(x.getDate())}` }
const apptDay = (a) => (a.date || ymd(new Date(a.createdAt || Date.now())))
// WhatsApp şablonları için tarih etiketi (ör. "Pazartesi, 13 Ekim")
const waDate = (d) => new Date((d || ymd()) + 'T00:00:00').toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' })
// Firestore undefined kabul etmez — undefined alanları at
const clean = (o) => { const r = {}; for (const k in o) if (o[k] !== undefined) r[k] = o[k]; return r }

// --- Sunucu arka ucu (kendi PHP'miz; aynı origin /spa/api.php) --------------
const API = 'api.php'
let TOKEN = ''
try { TOKEN = localStorage.getItem('oscarspa.token') || '' } catch { /* no-op */ }
const setToken = (t) => { TOKEN = t || ''; try { if (t) localStorage.setItem('oscarspa.token', t); else localStorage.removeItem('oscarspa.token') } catch { /* no-op */ } }
const POST = (b) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) })
const srv = async (fn, opts = {}) => {
  const o = { ...opts }; o.headers = { ...(o.headers || {}), 'X-Spa-Token': TOKEN }
  const r = await fetch(API + '?fn=' + fn, o); return r.json()
}
// Koleksiyon -> React setter (bileşen doldurur); iyimser (anında) UI güncellemesi için.
const COLL_SETTERS = {}
const optimUpsert = (coll, d) => { const set = COLL_SETTERS[coll]; if (set) set((l) => { const i = l.findIndex((x) => x.id === d.id); if (i >= 0) { const n = l.slice(); n[i] = { ...n[i], ...d }; return n } return [d, ...l] }) }
const optimDelete = (coll, id) => { const set = COLL_SETTERS[coll]; if (set) set((l) => l.filter((x) => x.id !== id)) }
// Firestore imzalarıyla aynı — çağrı yerleri değişmeden sunucuya yazar + UI'ı anında günceller.
const fsSet = (coll, id, data) => { const d = clean({ ...data, id }); optimUpsert(coll, d); return srv('set', POST({ coll, id, doc: d })) }
const fsUpdate = (coll, id, patch) => { const p = clean(patch); optimUpsert(coll, { id, ...p }); return srv('merge', POST({ coll, id, patch: p })) }
const fsSetMerge = fsUpdate
const fsDelete = (coll, id) => { optimDelete(coll, id); return srv('del', POST({ coll, id })) }

const loadUser = () => {
  try { return JSON.parse(localStorage.getItem('oscarspa.user') || 'null') } catch { return null }
}
const persistUser = (u) => { try { localStorage.setItem('oscarspa.user', JSON.stringify(u)) } catch { /* no-op */ } }

const buildUser = (acc) => {
  const role = mock.ROLES.find((r) => r.id === acc.role) || mock.ROLES[0]
  const initials = acc.name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()
  return { name: acc.name, username: acc.username, role: acc.role, roleName: role.name, initials, therapistId: acc.therapistId || null }
}
const findAcc = (uname) =>
  mock.ACCOUNTS.find((a) => a.username.toLowerCase() === String(uname || '').trim().toLowerCase())

// Giriş artık sunucudan doğrulanıyor; hesap bilgisi login yanıtında gelir.

export function StoreProvider({ children }) {
  const [user, setUser] = useState(loadUser)      // oturum kalıcı
  const [authUid, setAuthUid] = useState(null)    // Firebase Auth hazır olunca dolar
  // Firebase modda veriler snapshot ile dolar; yerel modda mock ilk değerdir
  const [appointments, setAppointments] = useState(FIREBASE_ENABLED ? [] : mock.appointments)
  const [services, setServices] = useState(mock.services)  // menü (fiyat listesi) kod tabanlı
  const [packages, setPackages] = useState(FIREBASE_ENABLED ? [] : mock.packages)
  const [guests, setGuests] = useState(FIREBASE_ENABLED ? [] : mock.guests)
  const [sales, setSales] = useState([])            // kapatılan adisyonlar (arşiv)
  const [commissions, setCommissions] = useState([]) // ödeme anında yazılan primler
  const [appUsers, setAppUsers] = useState([])       // Firestore 'appusers' roster (kullanıcı yönetimi)
  const [therapistMeta, setTherapistMeta] = useState([]) // Firestore 'therapistmeta' (WhatsApp telefonu vb.)
  const [toasts, setToasts] = useState([])
  const [sidebarOpen, setSidebarOpen] = useState(false)

  const toast = useCallback((msg, kind = 'ok') => {
    const id = uid()
    setToasts((t) => [...t, { id, msg, kind }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3200)
  }, [])

  // Terapistler — kod (mock) + Firestore meta (WhatsApp telefonu) birleşimi.
  // addAppointment içinde canlı telefonu okuyabilmek için ref'te de tutulur.
  const therapists = useMemo(() => mock.therapists.map((t) => {
    const m = therapistMeta.find((x) => String(x.id || '') === t.id)
    return m ? { ...t, phone: (m.phone != null ? m.phone : t.phone) } : t
  }), [therapistMeta])
  const therapistsRef = useRef(mock.therapists)
  useEffect(() => { therapistsRef.current = therapists }, [therapists])

  const setTherapistPhone = useCallback(async (id, phone) => {
    try {
      await fsSetMerge('therapistmeta', String(id), { id: String(id), phone: String(phone || '').trim() })
      toast('WhatsApp numarası kaydedildi ✓')
      return { ok: true }
    } catch { toast('Numara kaydedilemedi', 'warn'); return { ok: false } }
  }, [toast])

  // --- Giriş (kullanıcı adı + şifre; kendi sunucumuz doğrular) ---------------
  const login = useCallback(async (username, password) => {
    const uname = String(username || '').trim().toLowerCase()
    try {
      const d = await fetch(API + '?fn=login', POST({ u: uname, p: password })).then((r) => r.json()).catch(() => null)
      if (!d || !d.ok || !d.token || !d.user) return false
      setToken(d.token)
      const u = buildUser(d.user); setUser(u); persistUser(u); setAuthUid(d.user.username || uname)
      return true
    } catch { return false }
  }, [])

  const logout = useCallback(() => {
    setUser(null); setAuthUid(null); setToken('')
    try { localStorage.removeItem('oscarspa.user') } catch { /* no-op */ }
  }, [])

  // Şifre değiştir (ilk giriş zorunlu değişimi dahil) — sunucuda.
  const changePassword = useCallback(async (newPassword) => {
    const np = String(newPassword || '')
    if (np.length < 4) return { ok: false, error: 'Şifre en az 4 karakter olmalı' }
    try {
      const d = await srv('setpass', POST({ pass: np }))
      if (!d || !d.ok) return { ok: false, error: 'Şifre değiştirilemedi' }
      setUser((u) => { if (!u) return u; const nu = { ...u, needPwChange: false }; persistUser(nu); return nu })
      toast('Şifre güncellendi ✓')
      return { ok: true }
    } catch { return { ok: false, error: 'Hata' } }
  }, [toast])

  // Firebase oturumunu geri yükle / dinle
  useEffect(() => {
    const su = loadUser()
    if (su && TOKEN) { setUser(su); setAuthUid(su.username || '1') }
  }, [])

  // İyimser (anında) UI güncellemesi için koleksiyon setter'larını kaydet
  useEffect(() => {
    COLL_SETTERS.guests = setGuests
    COLL_SETTERS.appointments = setAppointments
    COLL_SETTERS.packages = setPackages
    COLL_SETTERS.sales = setSales
    COLL_SETTERS.commissions = setCommissions
    COLL_SETTERS.therapistmeta = setTherapistMeta
  }, [])

  // Sunucudan tüm veriyi çek + 8 sn'de bir / odakta yenile (cihazlar arası ortak veri)
  useEffect(() => {
    if (!authUid) return
    let alive = true
    const byTime = (a, b) => String(a.time || '').localeCompare(String(b.time || ''))
    const byNewest = (a, b) => (b.createdAt || 0) - (a.createdAt || 0)
    const apply = (data) => {
      if (!data) return
      setAppointments((data.appointments || []).slice().sort(byTime))
      setGuests((data.guests || []).slice().sort(byNewest))
      setPackages((data.packages || []).slice().sort(byNewest))
      setSales((data.sales || []).slice().sort(byNewest))
      setCommissions((data.commissions || []).slice().sort(byNewest))
      setAppUsers(data.appusers || [])
      setTherapistMeta(data.therapistmeta || [])
    }
    const pull = async () => {
      try {
        const d = await srv('pull')
        if (!alive) return
        if (d && d.ok) apply(d.data)
        else if (d && d.error === 'unauthorized') { setToken(''); setAuthUid(null); setUser(null); try { localStorage.removeItem('oscarspa.user') } catch { /* no-op */ } }
      } catch { /* sessiz: ağ hatası */ }
    }
    pull()
    const id = setInterval(pull, 8000)
    const onVis = () => { if (document.visibilityState === 'visible') pull() }
    document.addEventListener('visibilitychange', onVis)
    return () => { alive = false; clearInterval(id); document.removeEventListener('visibilitychange', onVis) }
  }, [authUid])

  // Merkez yönetim panosuna bugünkü SPA cirosunu gönder (oscar-spa kendi verisinden hesaplar; aynı origin /menu)
  const salesRef = useRef(sales)
  useEffect(() => { salesRef.current = sales }, [sales])
  const pushSpaDay = useCallback(() => {
    const today = ymd()
    const todays = (salesRef.current || []).filter((s) => (s.date || '') === today)
    const total = todays.reduce((a, s) => a + (Number(s.amount) || 0), 0)
    const pm = {}
    todays.forEach((s) => { const k = s.payType || 'other'; pm[k] = (pm[k] || 0) + (Number(s.amount) || 0) })
    try {
      fetch('/menu/api.php?fn=spaday', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ total, count: todays.length, pm }),
      }).catch(() => {})
    } catch { /* yoksay */ }
  }, [])
  // Açılışta, odak/görünürlükte ve her 60 sn'de bir senkronla (uygulama açıkken güncel kalır)
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'visible') pushSpaDay() }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('focus', pushSpaDay)
    const id = setInterval(pushSpaDay, 60000)
    return () => { document.removeEventListener('visibilitychange', onVis); window.removeEventListener('focus', pushSpaDay); clearInterval(id) }
  }, [pushSpaDay])
  // Satış değişince kısa gecikmeyle gönder
  useEffect(() => { const id = setTimeout(pushSpaDay, 1000); return () => clearTimeout(id) }, [sales, pushSpaDay])

  const canAccess = useCallback((key) => {
    if (!user) return false
    const a = mock.ROLE_ACCESS[user.role]
    return a === '*' || a.includes(key)
  }, [user])

  // --- Çakışma kontrolü: aynı terapist aynı saatte olamaz -------------------
  const findConflict = useCallback((draft, ignoreId = null) => {
    if (!draft.therapistId) return null
    for (const a of appointments) {
      if (a.id === ignoreId || a.status === 'done' || a.status === 'paid' || a.hidden) continue
      if (!overlap(draft.time, draft.end, a.time, a.end)) continue
      if (a.therapistId === draft.therapistId) return { type: 'therapist', name: a.therapist, with: a }
    }
    return null
  }, [appointments])

  // --- Misafir (CRM) yardımcıları ------------------------------------------
  const normPhone = (p) => String(p || '').replace(/\D/g, '')
  const findOrCreateGuest = useCallback(({ name, phone }) => {
    const nm = String(name || '').trim()
    if (!nm) return null
    const ph = normPhone(phone)
    const existing = guests.find((g) => (ph && normPhone(g.phone) === ph) || g.name.toLowerCase() === nm.toLowerCase())
    if (existing) return existing
    const g = {
      id: 'g_' + uid(), name: nm, phone: String(phone || '').trim(),
      initials: nm.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase(),
      vip: false, notes: '', prefs: [], createdAt: Date.now(),
    }
    if (FIREBASE_ENABLED) fsSet('guests', g.id, g).catch(() => {})
    else setGuests((l) => [g, ...l])
    return g
  }, [guests])

  const addGuest = useCallback((data) => {
    const nm = String(data.name || '').trim()
    if (!nm) return null
    const g = {
      id: 'g_' + uid(), name: nm, phone: String(data.phone || '').trim(),
      initials: nm.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase(),
      vip: !!data.vip, notes: data.notes || '', prefs: data.prefs || [], createdAt: Date.now(),
    }
    if (FIREBASE_ENABLED) fsSet('guests', g.id, g).then(() => toast('Misafir kaydedildi: ' + nm)).catch(() => toast('Kayıt yapılamadı', 'warn'))
    else { setGuests((l) => [g, ...l]); toast('Misafir kaydedildi: ' + nm) }
    return g
  }, [toast])

  const addAppointment = useCallback((draft) => {
    const conflict = findConflict(draft)
    if (conflict) toast(`Not: ${conflict.name} bu saatte dolu — yine de randevu alındı`, 'warn')
    const g = draft.guest ? findOrCreateGuest({ name: draft.guest, phone: draft.phone }) : null
    const appt = { ...draft, id: uid(), guestId: draft.guestId || g?.id || null, hidden: false, createdAt: Date.now() }
    if (FIREBASE_ENABLED) fsSet('appointments', appt.id, appt).catch(() => toast('Randevu kaydedilemedi', 'warn'))
    else setAppointments((list) => [...list, appt])
    toast('Randevu oluşturuldu')
    // WhatsApp OTOMATİK bildirim (Meta Cloud API, sunucu üzerinden — token gizli).
    // Besteffort: config/şablon hazır değilse sessizce geçer, uygulamayı bloklamaz.
    if (WA_ENABLED) {
      try {
        const dl = waDate(appt.date)
        if (appt.phone) sendTemplate(appt.phone, WA_TPL.guest, [appt.guest || '', dl, appt.time || '', appt.service || ''])
        const t = appt.therapistId ? therapistsRef.current.find((x) => x.id === appt.therapistId) : null
        if (t && t.phone) sendTemplate(t.phone, WA_TPL.therapist, [t.name, dl, appt.time || '', appt.service || '', appt.guest || ''])
      } catch { /* no-op */ }
    }
    return true
  }, [findConflict, toast, findOrCreateGuest])

  const cancelAppointment = useCallback((id) => {
    if (FIREBASE_ENABLED) fsDelete('appointments', id).catch(() => {})
    else setAppointments((l) => l.filter((a) => a.id !== id))
    toast('Randevu iptal edildi')
  }, [toast])

  // --- Randevu güncelleme (düzenleme + sürükle-bırak) -----------------------
  const updateAppointment = useCallback((id, patch, opts = {}) => {
    const cur = appointments.find((a) => a.id === id)
    if (!cur) return false
    const draft = { ...cur, ...patch }
    const conflict = findConflict({ time: draft.time, end: draft.end, therapistId: draft.therapistId }, id)
    if (conflict) toast(`Not: ${conflict.name} bu saatte dolu — yine de taşındı`, 'warn')
    let finalPatch = patch
    if (patch.guest) {
      const g = findOrCreateGuest({ name: patch.guest, phone: patch.phone ?? cur.phone })
      if (g) finalPatch = { ...patch, guestId: patch.guestId || g.id }
    }
    if (FIREBASE_ENABLED) fsUpdate('appointments', id, finalPatch).catch(() => toast('Güncellenemedi', 'warn'))
    else setAppointments((l) => l.map((a) => (a.id === id ? { ...a, ...finalPatch } : a)))

    // ÖDEME ALINIP ADİSYON KAPANDIKTAN SONRA bile terapist değişirse, primi (ve
    // adisyondaki terapisti) İLK kaydolana değil, YENİ terapiste taşı.
    const newTid = patch.therapistId
    if (newTid && newTid !== cur.therapistId && (cur.status === 'paid' || cur.status === 'done')) {
      const newT = mock.therapists.find((t) => t.id === newTid)
      const newName = newT?.name || patch.therapist || null
      let moved = false
      sales.filter((s) => s.apptId === id && (s.therapistId != null || s.therapist)).forEach((s) => {
        const sp = { therapistId: newTid, therapist: newName }
        if (FIREBASE_ENABLED) fsUpdate('sales', s.id, sp).catch(() => {})
        else setSales((l) => l.map((x) => (x.id === s.id ? { ...x, ...sp } : x)))
        commissions.filter((c) => c.saleId === s.id).forEach((c) => {
          const cp = { therapistId: newTid, therapist: newName }
          if (FIREBASE_ENABLED) fsUpdate('commissions', c.id, cp).catch(() => {})
          else setCommissions((l) => l.map((x) => (x.id === c.id ? { ...x, ...cp } : x)))
          moved = true
        })
      })
      if (moved && !opts.silent) toast(`Prim ${newName}'e taşındı`)
    }

    if (!opts.silent) toast('Randevu güncellendi')
    // Terapist değişiminde bildirim, ilgili terapistin cihazında canlı veriden tetiklenir
    return true
  }, [appointments, sales, commissions, findConflict, toast, findOrCreateGuest])

  // --- Paket yardımcıları ---------------------------------------------------
  const activePackageFor = useCallback(
    (guestId) => packages.find((p) => p.guestId === guestId && p.used < p.total),
    [packages]
  )
  const usePackageSession = useCallback((pkgId) => {
    const p = packages.find((x) => x.id === pkgId)
    if (!p) return
    const used = Math.min(p.total, p.used + 1)
    if (FIREBASE_ENABLED) fsUpdate('packages', pkgId, { used }).catch(() => {})
    else setPackages((l) => l.map((x) => (x.id === pkgId ? { ...x, used } : x)))
  }, [packages])

  // --- Adisyon kapatma: prim ödeme anındaki terapiste yazılır ---------------
  const closeTicket = useCallback((appt, { therapistId, payType, hideAfter, override, packageId, roomNo }) => {
    const service = mock.services.find((s) => s.id === appt.serviceId)
    const effType = override?.commissionType ?? appt.commissionType ?? service?.commissionType
    const isFree = appt.freeHammam || effType === 'none'
    const fromPackage = payType === 'package'
    const amount = fromPackage ? 0 : (override?.price ?? appt.price)
    const serviceName = (override?.serviceName ?? appt.service) + (fromPackage ? ' (Paketten)' : '')
    const therapist = mock.therapists.find((t) => t.id === therapistId)
    const commissionUsd = isFree ? 0 : mock.commissionFor(effType)

    // Bu satış Elektra'ya gitmeli mi? (Sadece peşin Nakit/Kredi/Havale, tutar>0, pakete/ücretsiz değil)
    const needsElk = !fromPackage && !isFree && payType !== 'folio' && amount > 0 && ['cash', 'card', 'transfer'].includes(payType)

    const sale = {
      id: uid(), no: 'SP-' + Math.floor(1000 + Math.random() * 9000),
      apptId: appt.id, guest: appt.guest, roomNo: roomNo || '',
      service: serviceName, amount,
      therapist: isFree ? '—' : (therapist?.name || appt.therapist || '—'),
      therapistId: isFree ? null : therapistId,
      payType, commissionUsd, date: ymd(), archived: true, createdAt: Date.now(),
      // Elektra gönderim durumu: beklemede olanlar "tekrar gönder" ile kurtarılabilir.
      elektra: needsElk ? { ok: false, pending: true } : { ok: true, skip: true },
    }
    const commission = (!isFree && commissionUsd > 0)
      ? { id: uid(), saleId: sale.id, therapistId, therapist: therapist?.name || '', type: effType, usd: commissionUsd, paid: false, date: ymd(), createdAt: Date.now() }
      : null
    // Ödeme tamamlanınca randevu TAKVİMDE KALIR ("Ödeme alındı" olarak) ve Adisyonlar arşivine de düşer.
    const apptPatch = {
      status: 'paid', pay: payType, service: serviceName, price: amount, paid: true, paidAt: Date.now(), hidden: false,
      therapistId: isFree ? null : therapistId, therapist: isFree ? null : (therapist?.name || appt.therapist || null),
    }

    // Başarı mesajı (prim bilgisi dahil) — ödeme GERÇEKTEN işlendiğinde gösterilir.
    const okMsg = isFree
      ? 'Ücretsiz işlem tamamlandı — prim yazılmadı'
      : fromPackage
        ? `Paketten 1 seans düşüldü — prim ${therapist?.name}'e yazıldı (${mock.fmtUSD(commissionUsd)})`
        : `Ödeme alındı — prim ${therapist?.name}'e yazıldı (${mock.fmtUSD(commissionUsd)})`

    if (FIREBASE_ENABLED) {
      fsSet('sales', sale.id, sale).catch(() => toast('Adisyon kaydedilemedi', 'warn'))
      if (commission) fsSet('commissions', commission.id, commission).catch(() => {})
      // Randevuyu "Ödeme alındı" olarak işaretle. KRİTİK: hata ARTIK yutulmuyor.
      // 1) Anlık yerel güncelleme → rozet ("✓ Ödeme alındı") hemen görünür, buluta
      //    gidip gelmeyi beklemez. 2) merge-set yarış durumuna dayanıklı. 3) Yazım
      //    başarısız olursa güncelleme geri alınır ve kullanıcı net uyarılır; asla
      //    sahte "ödeme alındı" gösterilmez.
      setAppointments((l) => l.map((a) => (a.id === appt.id ? { ...a, ...apptPatch } : a)))
      fsSetMerge('appointments', appt.id, apptPatch)
        .then(() => toast(okMsg))
        .catch(() => {
          setAppointments((l) => l.map((a) => (a.id === appt.id
            ? { ...a, status: appt.status, pay: appt.pay, paid: !!appt.paid, hidden: !!appt.hidden } : a)))
          toast('⚠️ Ödeme kaydedilemedi — bağlantıyı kontrol edip tekrar deneyin. Randevu açık bırakıldı.', 'warn')
        })
    } else {
      setSales((s) => [sale, ...s])
      if (commission) setCommissions((c) => [commission, ...c])
      setAppointments((l) => l.map((a) => (a.id === appt.id ? { ...a, ...apptPatch } : a)))
      toast(okMsg)
    }
    if (fromPackage && packageId) usePackageSession(packageId)

    // Elektra: peşin spa satışını Oscar Spa folyosuna işle — SONUÇ satışa kaydedilir
    // (başarısızsa "pending" kalır, Ayarlar'dan "tekrar gönder" ile kurtarılır → ödeme kaybolmaz).
    if (needsElk) {
      toast('Elektra: Oscar Spa folyosuna gönderiliyor…')
      postSpaElektra({ amount, service: serviceName, pm: payType, guest: appt.guest })
        .then((r) => {
          if (r && r.ok) {
            toast('✅ Elektra: Oscar Spa folyosuna gönderildi')
            if (FIREBASE_ENABLED) fsUpdate('sales', sale.id, { elektra: { ok: true, at: Date.now() } }).catch(() => {})
          } else {
            const err = (r && (r.error || r.detail)) || 'bağlantı'
            toast('⚠️ Elektra: gönderilemedi — ' + err + ' (Ayarlar’dan tekrar gönderebilirsiniz)', 'warn')
            if (FIREBASE_ENABLED) fsUpdate('sales', sale.id, { elektra: { ok: false, pending: true, error: String(err), at: Date.now() } }).catch(() => {})
          }
        })
        .catch(() => {
          toast('⚠️ Elektra: bağlantı hatası (Ayarlar’dan tekrar gönderebilirsiniz)', 'warn')
          if (FIREBASE_ENABLED) fsUpdate('sales', sale.id, { elektra: { ok: false, pending: true, error: 'network', at: Date.now() } }).catch(() => {})
        })
    }

    // Başarı/başarısızlık bildirimi yukarıda (yazımın gerçek sonucuna göre) verildi.
    return sale
  }, [toast, usePackageSession])

  // Elektra'ya gidememiş (pending) peşin satışları yeniden gönder — tek tuş kurtarma.
  // Elektra o an yavaş/kapalı olduysa ödemeler kaybolmaz; sonradan buradan gönderilir.
  const spaResendElektra = useCallback(async () => {
    const PM = { cash: 1, card: 1, transfer: 1 }
    // SADECE açıkça başarısız olmuş (pending=true) yeni satışlar — eski/kurtarılan
    // satışlar (elektra alanı yok) ASLA tekrar gönderilmez (Elektra'da mükerrer olmasın).
    const pend = (salesRef.current || []).filter((s) =>
      s && Number(s.amount) > 0 && PM[s.payType] && s.elektra && s.elektra.pending === true && s.elektra.ok !== true)
    if (!pend.length) { toast('Elektra: bekleyen satış yok — hepsi gönderilmiş ✅'); return { total: 0, sent: 0 } }
    toast(`Elektra: ${pend.length} bekleyen satış gönderiliyor…`)
    let sent = 0
    for (const s of pend) {
      try {
        const r = await postSpaElektra({ amount: s.amount, service: s.service || 'Spa', pm: s.payType, guest: s.guest || '' })
        if (r && r.ok) { sent++; if (FIREBASE_ENABLED) await fsUpdate('sales', s.id, { elektra: { ok: true, at: Date.now(), resent: true } }).catch(() => {}) }
        else if (FIREBASE_ENABLED) await fsUpdate('sales', s.id, { elektra: { ok: false, pending: true, error: String((r && (r.error || r.detail)) || 'bağlantı'), at: Date.now() } }).catch(() => {})
      } catch { /* bir sonrakine geç */ }
    }
    toast(sent === pend.length ? `✅ Elektra: ${sent} satış gönderildi` : `Elektra: ${sent}/${pend.length} gönderildi — kalanlar tekrar denenebilir`, sent === pend.length ? 'ok' : 'warn')
    return { total: pend.length, sent }
  }, [toast])

  // --- Hizmet & paket ekleme -----------------------------------------------
  const addService = useCallback((data) => {
    // Menü kod tabanlı; eklenen hizmet bu cihazda görünür (ileride paylaşımlı yapılabilir)
    setServices((l) => [...l, { ...data, id: 'svc_' + uid() }])
    toast(`Hizmet eklendi: ${data.name}`)
  }, [toast])

  const addPackage = useCallback((data) => {
    const pkg = { ...data, id: 'pkg_' + uid(), used: 0, createdAt: Date.now() }
    if (FIREBASE_ENABLED) fsSet('packages', pkg.id, pkg).then(() => toast(`Paket satıldı: ${data.name}`)).catch(() => toast('Paket kaydedilemedi', 'warn'))
    else { setPackages((l) => [pkg, ...l]); toast(`Paket satıldı: ${data.name}`) }
    return pkg
  }, [toast])

  const visibleAppointments = useMemo(
    () => appointments.filter((a) => !a.hidden),
    [appointments]
  )

  // --- Yedekleme: tüm verileri JSON olarak indir / geri yükle ---------------
  const exportBackup = useCallback(() => {
    const data = {
      _app: 'oscarspa', _version: 1, _exportedAt: new Date().toISOString(),
      counts: { guests: guests.length, appointments: appointments.length, packages: packages.length, sales: sales.length, commissions: commissions.length },
      guests, packages, appointments, sales, commissions,
    }
    try {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const z = (n) => String(n).padStart(2, '0'); const d = new Date()
      const a = document.createElement('a')
      a.href = url
      a.download = `oscarspa-yedek-${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}.json`
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      toast('Yedek indirildi')
    } catch { toast('Yedek alınamadı', 'warn') }
  }, [guests, packages, appointments, sales, commissions, toast])

  const importBackup = useCallback(async (obj) => {
    if (!obj || obj._app !== 'oscarspa' || typeof obj !== 'object') { toast('Geçersiz yedek dosyası', 'warn'); return false }
    if (!FIREBASE_ENABLED) { toast('Bulut kapalı; geri yükleme yapılamaz', 'warn'); return false }
    const colls = ['guests', 'packages', 'appointments', 'sales', 'commissions']
    let n = 0
    try {
      for (const c of colls) {
        const rows = Array.isArray(obj[c]) ? obj[c] : []
        for (const r of rows) { if (r && r.id) { const { id, ...rest } = r; await fsSet(c, id, rest); n++ } }
      }
      toast(`Geri yükleme tamam: ${n} kayıt`)
      return true
    } catch { toast('Geri yükleme sırasında hata', 'warn'); return false }
  }, [toast])

  // --- Sıfırlama: koleksiyonlardaki belgeleri topluca sil -------------------
  const _wipe = useCallback(async (groups, localSetters, msg) => {
    if (FIREBASE_ENABLED) {
      try { for (const [c, rows] of groups) { for (const r of rows) { if (r && r.id) await fsDelete(c, r.id) } } }
      catch { toast('Silme sırasında hata', 'warn'); return false }
    } else { localSetters.forEach((s) => s([])) }
    toast(msg); return true
  }, [toast])
  // Geçmişi sil: randevu + satış + paket. PRİMLER ve MİSAFİRLER korunur.
  const wipeHistory = useCallback(() => _wipe(
    [['appointments', appointments], ['sales', sales], ['packages', packages]],
    [setAppointments, setSales, setPackages], 'Geçmiş silindi (primler ve misafirler korundu)'
  ), [_wipe, appointments, sales, packages])
  // Her şeyi sıfırla: primler ve misafirler dahil.
  const wipeAll = useCallback(() => _wipe(
    [['appointments', appointments], ['sales', sales], ['packages', packages], ['commissions', commissions], ['guests', guests]],
    [setAppointments, setSales, setPackages, setCommissions, setGuests], 'Tüm veriler sıfırlandı'
  ), [_wipe, appointments, sales, packages, commissions, guests])

  // Adisyon (satış) sil: satışı + ilişkili primleri kaldırır. (Elektra kaydı ayrı; oradan elle silinir.)
  const deleteSale = useCallback((id) => {
    const s = sales.find((x) => x.id === id)
    const cs = commissions.filter((c) => c.saleId === id)
    if (FIREBASE_ENABLED) {
      fsDelete('sales', id).catch(() => toast('Silinemedi', 'warn'))
      cs.forEach((c) => fsDelete('commissions', c.id).catch(() => {}))
    } else {
      setSales((l) => l.filter((x) => x.id !== id))
      setCommissions((l) => l.filter((c) => c.saleId !== id))
    }
    toast('Adisyon silindi' + (s ? ' (#' + s.no + ')' : ''))
  }, [sales, commissions, toast])

  // Bugünün randevuları (takvim tarih modeline göre; kapanmış/gizli hariç)
  const todayAppointments = useMemo(() => {
    const t = ymd()
    return appointments.filter((a) => !a.hidden && a.status !== 'done' && a.status !== 'paid' && apptDay(a) === t)
  }, [appointments])

  // Canlı KPI'lar (statik mock yerine gerçek veriden)
  const liveKpis = useMemo(() => {
    const t = ymd()
    const todaySales = sales.filter((s) => String(s.date || '').slice(0, 10) === t)
    const revenue = todaySales.reduce((x, s) => x + (Number(s.amount) || 0), 0)
    const closed = todaySales.length
    const basket = closed ? Math.round(revenue / closed) : 0
    const apptsToday = appointments.filter((a) => apptDay(a) === t)
    // BUGÜNKÜ benzersiz misafir sayısı — tüm CRM kaydı değil. Aynı misafir gün içinde
    // birden çok randevu alsa bir kez sayılır (guestId varsa ona, yoksa ad+telefona göre).
    const gKey = (a) => a.guestId || `${(a.guest || '').trim().toLocaleLowerCase('tr')}|${String(a.phone || '').replace(/\D/g, '')}`
    const guestsToday = new Set(apptsToday.filter((a) => (a.guest || '').trim()).map(gKey)).size
    return {
      revenue: { label: 'Günlük Ciro', value: mock.fmtTRY(revenue), delta: null },
      occupancy: { label: 'Doluluk', value: '—', delta: null },
      appts: { label: 'Bugünkü Randevu', value: String(apptsToday.length), delta: null },
      guests: { label: 'Bugünkü Misafir', value: String(guestsToday), delta: null },
      basket: { label: 'Ortalama Sepet', value: mock.fmtTRY(basket), delta: null },
    }
  }, [sales, appointments])

  // --- Kullanıcı yönetimi (Ayarlar) -----------------------------------------
  // Görünen kullanıcı listesi = seed ACCOUNTS ⊕ Firestore roster (ekleme/ezme).
  const spaUsers = useMemo(() => {
    const map = new Map()
    for (const a of mock.ACCOUNTS) {
      map.set(a.username.toLowerCase(), {
        username: a.username, name: a.name, role: a.role,
        therapistId: a.therapistId || null, active: true, seed: true,
      })
    }
    for (const r of appUsers) {
      const id = String(r.username || r.id || '').toLowerCase(); if (!id) continue
      const ex = map.get(id)
      if (!ex && !r.role) continue // yalnızca pwChanged bayrağı taşıyan belgeleri atla
      map.set(id, {
        username: (ex && ex.username) || r.username || r.id,
        name: r.name != null ? r.name : (ex ? ex.name : id),
        role: r.role != null ? r.role : (ex ? ex.role : 'reception'),
        therapistId: r.therapistId !== undefined ? (r.therapistId || null) : (ex ? ex.therapistId : null),
        active: r.active !== undefined ? r.active : (ex ? ex.active : true),
        seed: ex ? ex.seed : false,
      })
    }
    return [...map.values()].filter((u) => u.role)
  }, [appUsers])

  const spaAddUser = useCallback(async ({ username, name, role, therapistId, password }) => {
    const uname = String(username || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '')
    if (!uname) return { ok: false, error: 'Kullanıcı adı gerekli' }
    if (!name || !name.trim()) return { ok: false, error: 'Ad Soyad gerekli' }
    if (!mock.ROLES.find((r) => r.id === role)) return { ok: false, error: 'Geçersiz rol' }
    if (String(password || '').length < 4) return { ok: false, error: 'Şifre en az 4 karakter olmalı' }
    if (appUsers.find((u) => String(u.username || u.id || '').toLowerCase() === uname && u.role)) {
      return { ok: false, error: 'Bu kullanıcı adı zaten var' }
    }
    try {
      const d = await srv('saveuser', POST({ username: uname, name: name.trim(), role, therapistId: role === 'therapist' ? (therapistId || null) : null, active: true, pass: password }))
      if (!d || !d.ok) return { ok: false, error: (d && d.error === 'yetki') ? 'Yetkiniz yok' : 'Kayıt yazılamadı' }
      toast('Kullanıcı eklendi: ' + name.trim())
      return { ok: true }
    } catch { return { ok: false, error: 'Kayıt yazılamadı' } }
  }, [appUsers, toast])

  const spaUpdateUser = useCallback(async (username, patch) => {
    const uname = String(username || '').trim().toLowerCase()
    if (!uname) return { ok: false, error: 'Kullanıcı yok' }
    try { const d = await srv('saveuser', POST({ username: uname, ...clean(patch) })); return (d && d.ok) ? { ok: true } : { ok: false, error: 'Güncellenemedi' } }
    catch { return { ok: false, error: 'Güncellenemedi' } }
  }, [])

  const spaSetUserActive = useCallback(async (username, active) => {
    const r = await spaUpdateUser(username, { active: !!active })
    if (r.ok) toast(active ? 'Kullanıcı aktifleştirildi' : 'Kullanıcı pasife alındı — giriş yapamaz')
    else toast(r.error || 'İşlem başarısız', 'warn')
    return r
  }, [spaUpdateUser, toast])

  // Yönetici: başka kullanıcıya yeni şifre ver (Cloud Function — admin yetkisi gerekir).
  // Fonksiyon dağıtılmamışsa anlaşılır bir mesaj döner (kurulum: deploy-functions.yml).
  const spaResetPassword = useCallback(async (username, password) => {
    if (String(password || '').length < 4) return { ok: false, error: 'Şifre en az 4 karakter olmalı' }
    try {
      const d = await srv('saveuser', POST({ username: String(username).toLowerCase(), pass: String(password) }))
      if (!d || !d.ok) return { ok: false, error: (d && d.error === 'yetki') ? 'Bu işlem için yönetici (owner/manager) yetkisi gerekli' : 'Şifre güncellenemedi' }
      toast('Şifre güncellendi ✓')
      return { ok: true }
    } catch { return { ok: false, error: 'Şifre güncellenemedi' } }
  }, [toast])

  // Yönetici: kullanıcıyı tamamen sil (owner).
  const spaDeleteUser = useCallback(async (username) => {
    try {
      const d = await srv('deluser', POST({ username: String(username).toLowerCase() }))
      if (!d || !d.ok) return { ok: false, error: (d && d.error === 'yetki') ? 'Silme için owner yetkisi gerekli' : 'Silinemedi' }
      toast('Kullanıcı silindi ✓')
      return { ok: true }
    } catch { return { ok: false, error: 'Silinemedi' } }
  }, [toast])

  const value = {
    ...mock,
    KPIS: liveKpis, todayAppointments,
    FIREBASE_ENABLED,
    user, login, logout, canAccess, changePassword,
    therapists, setTherapistPhone,
    spaUsers, spaAddUser, spaUpdateUser, spaSetUserActive, spaResetPassword, spaDeleteUser,
    appointments, visibleAppointments, addAppointment, cancelAppointment, updateAppointment, findConflict, closeTicket,
    spaResendElektra,
    services, addService,
    packages, addPackage, activePackageFor,
    guests, addGuest,
    sales, commissions, deleteSale,
    exportBackup, importBackup, wipeHistory, wipeAll,
    toast, toasts,
    sidebarOpen, setSidebarOpen,
  }
  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>
}

import { PageHead, Panel } from '../components/ui.jsx'
import Icon from '../components/icons.jsx'

// BAKIMDA — Primlerim ekranı geçici olarak kapalı.
// Hiçbir prim verisi hesaplanmaz/gösterilmez; yalnızca bakım uyarısı görünür (TR + EN).
export default function MyCommissions() {
  return (
    <div className="page">
      <PageHead title="Primlerim" sub="My Commissions" />

      <Panel>
        <div style={{ padding: '56px 20px', textAlign: 'center', maxWidth: 520, margin: '0 auto' }}>
          <div style={{
            width: 76, height: 76, borderRadius: '50%', margin: '0 auto 22px',
            display: 'grid', placeItems: 'center',
            background: 'var(--gold-soft, #f3ead6)', color: 'var(--gold-deep, #9a7b2e)',
          }}>
            <Icon.settings style={{ width: 36, height: 36 }} />
          </div>

          <div style={{ fontWeight: 800, fontSize: 22, color: 'var(--forest, #1f3a2e)', letterSpacing: '.02em' }}>
            BAKIMDA
          </div>
          <div style={{ marginTop: 10, color: 'var(--muted, #6b7280)', fontSize: 15, lineHeight: 1.55 }}>
            Primler ekranı şu anda bakımdadır. Kısa süre içinde tekrar erişilebilir olacaktır.
          </div>

          <div style={{ height: 1, background: 'var(--line, #e7e3da)', margin: '24px auto', maxWidth: 220 }} />

          <div style={{ fontWeight: 800, fontSize: 18, color: 'var(--forest, #1f3a2e)', letterSpacing: '.02em' }}>
            UNDER MAINTENANCE
          </div>
          <div style={{ marginTop: 10, color: 'var(--muted, #6b7280)', fontSize: 15, lineHeight: 1.55 }}>
            The commissions page is temporarily under maintenance. It will be available again shortly.
          </div>
        </div>
      </Panel>
    </div>
  )
}

import React, { useEffect, useState } from 'react';
import { api } from './api';

type Section = 'dashboard' | 'moderation' | 'users' | 'communities' | 'ads' | 'finance' | 'audit';

export function App() {
  const [user, setUser] = useState<Record<string, any> | null>(null);
  const [section, setSection] = useState<Section>('dashboard');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Auth / bootstrap state
  const [email, setEmail] = useState('miguelitodiaz169@rumora.local');
  const [username, setUsername] = useState('miguelitodiaz169');
  const [googleIdToken, setGoogleIdToken] = useState('');
  const [bootstrapSecret, setBootstrapSecret] = useState('');

  // Data slices
  const [dashboard, setDashboard] = useState<Record<string, any> | null>(null);
  const [reports, setReports] = useState<Array<Record<string, any>>>([]);
  const [appeals, setAppeals] = useState<Array<Record<string, any>>>([]);
  const [users, setUsers] = useState<Array<Record<string, any>>>([]);
  const [communities, setCommunities] = useState<Array<Record<string, any>>>([]);
  const [campaigns, setCampaigns] = useState<Array<Record<string, any>>>([]);
  const [finance, setFinance] = useState<Record<string, any> | null>(null);
  const [entries, setEntries] = useState<Array<Record<string, any>>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, any>>>([]);

  // Finance form
  const [finType, setFinType] = useState<'income' | 'expense'>('income');
  const [finStage, setFinStage] = useState('collected');
  const [finCategory, setFinCategory] = useState('ad_revenue');
  const [finAmount, setFinAmount] = useState('150000');
  const [finDesc, setFinDesc] = useState('');
  const [finMonth, setFinMonth] = useState(new Date().toISOString().slice(0, 7));

  async function refreshSession() {
    if (!api.getToken()) return;
    try {
      const res = await api.me();
      setUser(res.user);
    } catch {
      api.setToken(null);
      setUser(null);
    }
  }

  useEffect(() => {
    void refreshSession();
  }, []);

  async function loadSection(target: Section) {
    if (!user?.isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      if (target === 'dashboard') {
        setDashboard(await api.dashboard());
      } else if (target === 'moderation') {
        const [r, a] = await Promise.all([api.reports(), api.appeals()]);
        setReports(r.reports);
        setAppeals(a.appeals);
      } else if (target === 'users') {
        setUsers((await api.users()).users);
      } else if (target === 'communities') {
        setCommunities((await api.communities()).communities);
      } else if (target === 'ads') {
        setCampaigns((await api.campaigns()).campaigns);
      } else if (target === 'finance') {
        const [s, e] = await Promise.all([api.financeSummary(), api.financeEntries()]);
        setFinance(s);
        setEntries(e.entries);
      } else if (target === 'audit') {
        setAuditLogs((await api.auditLogs()).logs);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al cargar datos');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (user?.isAdmin) void loadSection(section);
  }, [user, section]);

  async function handleDevLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await api.devLogin(email, username);
      api.setToken(res.accessToken);
      setUser(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error de autenticación');
    }
  }

  async function handleGoogleTokenLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await api.googleLogin(googleIdToken.trim());
      api.setToken(res.accessToken);
      setUser(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Token Google inválido');
    }
  }

  async function handleBootstrap(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.bootstrapAdmin(bootstrapSecret);
      await refreshSession();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error en bootstrap');
    }
  }

  async function handleAddFinance(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api.createFinanceEntry({
        entryType: finType,
        stage: finStage,
        category: finCategory,
        amountCop: Number(finAmount),
        description: finDesc,
        referenceMonth: finMonth,
      });
      setFinDesc('');
      await loadSection('finance');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo registrar movimiento');
    }
  }

  if (!user) {
    return (
      <div style={{ maxWidth: 460, margin: '60px auto', padding: 16 }}>
        <div className="brand">RUMORA · Panel Administrativo</div>
        {error && <div className="alert">{error}</div>}
        <div className="card">
          <h3>Acceso con Google OAuth (Producción)</h3>
          <form onSubmit={handleGoogleTokenLogin} style={{ display: 'grid', gap: 10 }}>
            <input
              className="input"
              placeholder="Google ID Token verificado"
              value={googleIdToken}
              onChange={(e) => setGoogleIdToken(e.target.value)}
              required
            />
            <button className="btn" type="submit">Entrar con Google</button>
          </form>
        </div>
        <div className="card">
          <h3>Acceso Local de Desarrollo</h3>
          <p style={{ fontSize: 12, color: 'var(--muted)' }}>
            Disponible únicamente cuando el backend corre en <code>ENVIRONMENT=development</code>.
          </p>
          <form onSubmit={handleDevLogin} style={{ display: 'grid', gap: 10 }}>
            <input className="input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" />
            <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Usuario (ej. miguelitodiaz169)" />
            <button className="btn" type="submit">Iniciar sesión local</button>
          </form>
        </div>
      </div>
    );
  }

  if (!user.isAdmin) {
    return (
      <div style={{ maxWidth: 480, margin: '60px auto', padding: 16 }}>
        <div className="brand">RUMORA · Verificación Administrativa</div>
        {error && <div className="alert">{error}</div>}
        <div className="card">
          <h3>Cuenta autenticada: @{String(user.username)}</h3>
          <p style={{ fontSize: 13, color: 'var(--muted)' }}>
            Esta cuenta aún no posee un rol administrativo en la base de datos. Si eres el superadministrador inicial
            autorizado (<code>miguelitodiaz169</code>), ejecuta el procedimiento único de bootstrap:
          </p>
          <form onSubmit={handleBootstrap} style={{ display: 'grid', gap: 10 }}>
            <input
              className="input"
              type="password"
              placeholder="ADMIN_BOOTSTRAP_SECRET"
              value={bootstrapSecret}
              onChange={(e) => setBootstrapSecret(e.target.value)}
              required
            />
            <button className="btn" type="submit">Activar super_admin (uso único)</button>
          </form>
          <button
            className="btn btn-secondary"
            style={{ marginTop: 12 }}
            onClick={() => {
              api.setToken(null);
              setUser(null);
            }}
          >
            Cerrar sesión
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">RUMORA Admin</div>
        <div style={{ fontSize: 12, color: 'var(--muted)', padding: '0 8px 8px' }}>
          @{String(user.username)} · {(user.adminRoles as string[]).join(', ')}
        </div>
        {(
          [
            ['dashboard', 'Dashboard & Cuotas'],
            ['moderation', 'Moderación & Apelaciones'],
            ['users', 'Usuarios & Roles'],
            ['communities', 'Comunidades'],
            ['ads', 'Publicidad Local'],
            ['finance', 'Sistema Financiero'],
            ['audit', 'Auditoría'],
          ] as Array<[Section, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            className={`nav-btn ${section === key ? 'active' : ''}`}
            onClick={() => setSection(key)}
          >
            {label}
          </button>
        ))}
        <button
          className="nav-btn"
          style={{ marginTop: 'auto', color: 'var(--danger)' }}
          onClick={() => {
            api.setToken(null);
            setUser(null);
          }}
        >
          Cerrar sesión
        </button>
      </aside>

      <main className="main">
        {error && <div className="alert">{error}</div>}
        {loading && <p style={{ color: 'var(--muted)' }}>Cargando datos reales...</p>}

        {section === 'dashboard' && dashboard && (
          <>
            <h2>Dashboard Operativo (Estadísticas Agregadas)</h2>
            <div className="grid-4">
              <div className="card"><div className="kpi-label">DAU</div><div className="kpi-value">{dashboard.engagement.dau}</div></div>
              <div className="card"><div className="kpi-label">WAU</div><div className="kpi-value">{dashboard.engagement.wau}</div></div>
              <div className="card"><div className="kpi-label">MAU</div><div className="kpi-value">{dashboard.engagement.mau}</div></div>
              <div className="card"><div className="kpi-label">Reportes Abiertos</div><div className="kpi-value">{dashboard.moderation.openReports}</div></div>
              <div className="card"><div className="kpi-label">Retención D1 / D7 / D30</div><div className="kpi-value" style={{ fontSize: 18 }}>{dashboard.engagement.retentionD1Percent}% / {dashboard.engagement.retentionD7Percent}% / {dashboard.engagement.retentionD30Percent}%</div></div>
              <div className="card"><div className="kpi-label">Publicaciones (Total / Hoy)</div><div className="kpi-value" style={{ fontSize: 20 }}>{dashboard.totals.totalPosts} / {dashboard.engagement.dailyPosts}</div></div>
              <div className="card"><div className="kpi-label">Comunidades Activas</div><div className="kpi-value">{dashboard.totals.activeCommunities}</div></div>
              <div className="card"><div className="kpi-label">Impresiones / Clics Ads</div><div className="kpi-value" style={{ fontSize: 20 }}>{dashboard.advertising.impressions} / {dashboard.advertising.clicks}</div></div>
            </div>

            <div className="card">
              <h3>Presupuesto Operativo Interno (Protección Capa Gratuita Cloudflare)</h3>
              <p style={{ fontSize: 12, color: 'var(--muted)' }}>{dashboard.quota.disclaimer}</p>
              <table>
                <thead><tr><th>Métrica</th><th>Periodo</th><th>Usado</th><th>Límite</th><th>%</th><th>Estado</th></tr></thead>
                <tbody>
                  {dashboard.quota.metrics.map((m: Record<string, any>) => (
                    <tr key={m.metric}>
                      <td>{m.metric}</td><td>{m.period}</td><td>{m.used}</td><td>{m.limit}</td><td>{m.percent}%</td>
                      <td><span className={`badge ${m.status !== 'ok' ? 'warn' : ''}`}>{m.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {section === 'moderation' && (
          <>
            <h2>Cola Global de Moderación</h2>
            <div className="card">
              <table>
                <thead><tr><th>Categoría</th><th>Tipo</th><th>Riesgo</th><th>Contenido</th><th>Acciones</th></tr></thead>
                <tbody>
                  {reports.map((r) => (
                    <tr key={r.id}>
                      <td><span className="badge warn">{r.category}</span></td>
                      <td>{r.target_type}</td>
                      <td>{r.auto_risk_score}</td>
                      <td>{r.post_content || r.comment_content || r.details}</td>
                      <td style={{ display: 'flex', gap: 6 }}>
                        <button className="btn btn-secondary" onClick={async () => { await api.resolveReport(r.id, 'dismiss', 'Sin infracción de daño'); await loadSection('moderation'); }}>Descartar</button>
                        <button className="btn btn-danger" onClick={async () => { await api.resolveReport(r.id, 'hide_content', 'Infracción de seguridad verificada'); await loadSection('moderation'); }}>Ocultar</button>
                      </td>
                    </tr>
                  ))}
                  {reports.length === 0 && <tr><td colSpan={5}>Sin reportes abiertos.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="card">
              <h3>Apelaciones</h3>
              <table>
                <thead><tr><th>Estado</th><th>Acción original</th><th>Motivo</th><th>Revisión</th></tr></thead>
                <tbody>
                  {appeals.map((a) => (
                    <tr key={a.id}>
                      <td><span className="badge">{a.status}</span></td>
                      <td>{a.action_type}</td>
                      <td>{a.reason}</td>
                      <td>
                        {a.status === 'pending' && (
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button className="btn" onClick={async () => { await api.reviewAppeal(a.id, 'approved', 'Apelación aprobada tras revisión'); await loadSection('moderation'); }}>Aprobar</button>
                            <button className="btn btn-danger" onClick={async () => { await api.reviewAppeal(a.id, 'rejected', 'Se mantiene la sanción'); await loadSection('moderation'); }}>Rechazar</button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                  {appeals.length === 0 && <tr><td colSpan={4}>Sin apelaciones registradas.</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}

        {section === 'users' && (
          <div className="card">
            <h2>Usuarios (Vista Agregada sin PII Innecesaria)</h2>
            <table>
              <thead><tr><th>Usuario</th><th>Nombre</th><th>Municipio</th><th>Estado</th><th>Roles Admin</th></tr></thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td>@{u.username}</td><td>{u.display_name}</td><td>{u.municipality_name || '-'}</td>
                    <td><span className="badge">{u.status}</span></td><td>{u.admin_roles || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {section === 'communities' && (
          <div className="card">
            <h2>Comunidades</h2>
            <table>
              <thead><tr><th>Nombre</th><th>Visibilidad</th><th>Membresía</th><th>Miembros</th><th>Posts</th><th>Estado</th></tr></thead>
              <tbody>
                {communities.map((cm) => (
                  <tr key={cm.id}>
                    <td>{cm.name}</td><td>{cm.visibility}</td><td>{cm.membership_mode}</td>
                    <td>{cm.member_count}</td><td>{cm.post_count}</td>
                    <td>{cm.isAbandoned ? <span className="badge warn">Abandonada</span> : <span className="badge">Activa</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {section === 'ads' && (
          <div className="card">
            <h2>Campañas de Publicidad Local</h2>
            <table>
              <thead><tr><th>Negocio</th><th>Título</th><th>Estado</th><th>Impresiones</th><th>Clics</th><th>CTR</th><th>Control</th></tr></thead>
              <tbody>
                {campaigns.map((c) => (
                  <tr key={c.id}>
                    <td>{c.business_name}</td><td>{c.title}</td><td><span className="badge">{c.status}</span></td>
                    <td>{c.impression_count}</td><td>{c.click_count}</td><td>{c.ctrPercent}%</td>
                    <td style={{ display: 'flex', gap: 6 }}>
                      <button className="btn" onClick={async () => { await api.updateCampaignStatus(c.id, 'active'); await loadSection('ads'); }}>Activar</button>
                      <button className="btn btn-secondary" onClick={async () => { await api.updateCampaignStatus(c.id, 'paused'); await loadSection('ads'); }}>Pausar</button>
                      <button className="btn btn-danger" onClick={async () => { await api.updateCampaignStatus(c.id, 'rejected'); await loadSection('ads'); }}>Rechazar</button>
                    </td>
                  </tr>
                ))}
                {campaigns.length === 0 && <tr><td colSpan={7}>Sin campañas registradas.</td></tr>}
              </tbody>
            </table>
          </div>
        )}

        {section === 'finance' && (
          <>
            <h2>Sistema Financiero (COP)</h2>
            {finance && (
              <div className="grid-4">
                <div className="card"><div className="kpi-label">Ingresos Cobrados</div><div className="kpi-value">${finance.income.collectedCop.toLocaleString('es-CO')}</div></div>
                <div className="card"><div className="kpi-label">Estimados / Facturados</div><div className="kpi-value" style={{ fontSize: 18 }}>${finance.income.estimatedCop.toLocaleString('es-CO')} / ${finance.income.invoicedCop.toLocaleString('es-CO')}</div></div>
                <div className="card"><div className="kpi-label">Gastos Totales (incl. Dev)</div><div className="kpi-value">${finance.expenses.totalOperatingCop.toLocaleString('es-CO')}</div></div>
                <div className="card"><div className="kpi-label">Punto de Equilibrio</div><div className="kpi-value" style={{ fontSize: 18 }}>{finance.balance.breakEvenReached ? 'Alcanzado' : `Faltan $${finance.balance.breakEvenGapCop.toLocaleString('es-CO')}`}</div></div>
              </div>
            )}
            <div className="card">
              <h3>Registrar Movimiento</h3>
              <form onSubmit={handleAddFinance} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
                <select className="select" value={finType} onChange={(e) => { const v = e.target.value as 'income' | 'expense'; setFinType(v); setFinStage(v === 'income' ? 'collected' : 'accrued'); }}>
                  <option value="income">Ingreso</option>
                  <option value="expense">Gasto</option>
                </select>
                <select className="select" value={finStage} onChange={(e) => setFinStage(e.target.value)}>
                  {finType === 'income' ? (
                    <>
                      <option value="estimated">Estimado</option>
                      <option value="invoiced">Facturado</option>
                      <option value="collected">Cobrado</option>
                    </>
                  ) : (
                    <>
                      <option value="estimated">Estimado</option>
                      <option value="accrued">Causado (incl. no remunerado)</option>
                      <option value="paid">Pagado</option>
                    </>
                  )}
                </select>
                <select className="select" value={finCategory} onChange={(e) => setFinCategory(e.target.value)}>
                  <option value="ad_revenue">Publicidad</option>
                  <option value="sponsorship">Patrocinio</option>
                  <option value="infrastructure">Infraestructura</option>
                  <option value="services">Servicios</option>
                  <option value="maintenance">Mantenimiento</option>
                  <option value="labor_development">Mano de obra / Desarrollo</option>
                  <option value="reserves">Reservas</option>
                </select>
                <input className="input" type="number" value={finAmount} onChange={(e) => setFinAmount(e.target.value)} placeholder="Monto COP" required />
                <input className="input" value={finMonth} onChange={(e) => setFinMonth(e.target.value)} placeholder="YYYY-MM" required />
                <input className="input" value={finDesc} onChange={(e) => setFinDesc(e.target.value)} placeholder="Descripción" required />
                <button className="btn" type="submit">Guardar</button>
              </form>
            </div>
            <div className="card">
              <h3>Historial de Movimientos</h3>
              <table>
                <thead><tr><th>Mes</th><th>Tipo</th><th>Etapa</th><th>Categoría</th><th>Monto COP</th><th>Descripción</th></tr></thead>
                <tbody>
                  {entries.map((en) => (
                    <tr key={en.id}>
                      <td>{en.reference_month}</td><td>{en.entry_type}</td><td><span className="badge">{en.stage}</span></td>
                      <td>{en.category}</td><td>${Number(en.amount_cop).toLocaleString('es-CO')}</td><td>{en.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {section === 'audit' && (
          <div className="card">
            <h2>Registro Inmutable de Auditoría</h2>
            <table>
              <thead><tr><th>Fecha</th><th>Actor</th><th>Acción</th><th>Objetivo</th><th>Detalle</th></tr></thead>
              <tbody>
                {auditLogs.map((l) => (
                  <tr key={l.id}>
                    <td>{l.created_at}</td><td>{l.actor_username || l.actor_id || 'sistema'}</td>
                    <td><span className="badge">{l.action}</span></td><td>{l.target_type} {l.target_id || ''}</td>
                    <td><code>{l.metadata_json}</code></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
}

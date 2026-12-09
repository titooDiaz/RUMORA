const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) || 'http://localhost:8787';

export class AdminApiClient {
  private token: string | null = localStorage.getItem('rumora_admin_token');

  setToken(token: string | null) {
    this.token = token;
    if (token) localStorage.setItem('rumora_admin_token', token);
    else localStorage.removeItem('rumora_admin_token');
  }

  getToken(): string | null {
    return this.token;
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(init.headers as Record<string, string> | undefined),
    };
    if (this.token) headers['Authorization'] = `Bearer ${this.token}`;

    const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const errObj = data.error as { message?: string } | undefined;
      throw new Error(errObj?.message || `Error HTTP ${res.status}`);
    }
    return data as T;
  }

  devLogin(email: string, username: string) {
    return this.request<{ accessToken: string; user: Record<string, unknown> }>('/api/v1/auth/dev-login', {
      method: 'POST',
      body: JSON.stringify({ email, username, platform: 'web' }),
    });
  }

  googleLogin(idToken: string) {
    return this.request<{ accessToken: string; user: Record<string, unknown> }>('/api/v1/auth/google', {
      method: 'POST',
      body: JSON.stringify({ idToken, platform: 'web' }),
    });
  }

  bootstrapAdmin(bootstrapSecret: string) {
    return this.request<{ bootstrapped: boolean; role: string }>('/api/v1/admin/bootstrap', {
      method: 'POST',
      body: JSON.stringify({ bootstrapSecret }),
    });
  }

  me() {
    return this.request<{ user: Record<string, unknown> }>('/api/v1/auth/me');
  }

  dashboard() {
    return this.request<Record<string, any>>('/api/v1/admin/dashboard');
  }

  users() {
    return this.request<{ users: Array<Record<string, any>> }>('/api/v1/admin/users');
  }

  communities() {
    return this.request<{ communities: Array<Record<string, any>> }>('/api/v1/communities?limit=40');
  }

  reports() {
    return this.request<{ reports: Array<Record<string, any>> }>('/api/v1/moderation/global/queue');
  }

  resolveReport(reportId: string, actionType: string, reason: string) {
    return this.request(`/api/v1/moderation/reports/${reportId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ actionType, reason }),
    });
  }

  appeals() {
    return this.request<{ appeals: Array<Record<string, any>> }>('/api/v1/moderation/appeals');
  }

  reviewAppeal(id: string, decision: 'approved' | 'rejected', resolutionNote: string) {
    return this.request(`/api/v1/moderation/appeals/${id}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision, resolutionNote }),
    });
  }

  campaigns() {
    return this.request<{ campaigns: Array<Record<string, any>> }>('/api/v1/ads/campaigns');
  }

  updateCampaignStatus(id: string, status: string) {
    return this.request(`/api/v1/ads/campaigns/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  }

  financeSummary(month?: string) {
    const q = month ? `?month=${encodeURIComponent(month)}` : '';
    return this.request<Record<string, any>>(`/api/v1/finance/summary${q}`);
  }

  financeEntries() {
    return this.request<{ entries: Array<Record<string, any>> }>('/api/v1/finance/entries');
  }

  createFinanceEntry(payload: Record<string, unknown>) {
    return this.request('/api/v1/finance/entries', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  auditLogs() {
    return this.request<{ logs: Array<Record<string, any>> }>('/api/v1/admin/audit-logs');
  }

  config() {
    return this.request<{ config: Array<Record<string, any>> }>('/api/v1/admin/config');
  }

  updateConfig(key: string, value: unknown) {
    return this.request('/api/v1/admin/config', {
      method: 'PATCH',
      body: JSON.stringify({ key, value }),
    });
  }
}

export const api = new AdminApiClient();

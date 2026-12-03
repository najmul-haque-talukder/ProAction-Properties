import { createCrmModulesUi } from '/crmModulesUi.js';

const state = {
  user: null,
  meta: null,
  view: 'dashboard',
  pipelineMode: 'kanban',
  selectedPipelineId: 'pip-short-sale',
  selectedTemplatePipelineId: 'pip-short-sale',
  highlightStageId: null,
  search: '',
  selectedPropertyId: null,
  selectedPropertyData: null,
  selectedPropertyTab: 'checklists',
  selectedStageInProperty: null,
  selectedTemplateStageId: 1,
  filterStageId: null,
  ghlEmbed: false,
  latestDashboard: null
};

const crmUi = createCrmModulesUi({
  state,
  api,
  esc,
  fi,
  openModal,
  closeModal,
  showToast,
  fmtDateTime,
  navigate,
  renderPropertyDetail
});

function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fi(name, solid = false) {
  return `<i class="fi ${solid ? 'fi-sr' : 'fi-rr'}-${name}"></i>`;
}

function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function showToast(message, isError = false) {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${isError ? 'error' : ''}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function clearAuthMessages() {
  document.getElementById('authError')?.classList.add('hidden');
  document.getElementById('authSuccess')?.classList.add('hidden');
}

function showAuthError(msg) {
  const errEl = document.getElementById('authError');
  const sucEl = document.getElementById('authSuccess');
  sucEl?.classList.add('hidden');
  errEl.textContent = msg;
  errEl.classList.remove('hidden');
}

function showAuthSuccess(msg) {
  const errEl = document.getElementById('authError');
  const sucEl = document.getElementById('authSuccess');
  errEl?.classList.add('hidden');
  sucEl.textContent = msg;
  sucEl.classList.remove('hidden');
}

function showAuthScreen(needsBootstrap = false) {
  document.getElementById('app').classList.add('hidden');
  document.getElementById('authScreen').classList.remove('hidden');
  clearAuthMessages();

  const notice = document.getElementById('authNotice');
  const roleGroup = document.getElementById('regRoleGroup');
  const regLabel = document.getElementById('regSubmitLabel');

  if (needsBootstrap) {
    notice.textContent = 'First-time setup: Create your Admin account to initialize ProAction Properties CRM.';
    notice.classList.remove('hidden');
    roleGroup.classList.add('hidden');
    regLabel.textContent = 'Create Admin Account';
    switchAuthTab('register');
  } else {
    notice.classList.add('hidden');
    roleGroup.classList.remove('hidden');
    regLabel.textContent = 'Create Account';
    switchAuthTab('login');
  }
}

function showAppShell() {
  document.getElementById('authScreen').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');
}

function switchAuthTab(tab) {
  clearAuthMessages();
  const isLogin = tab === 'login';
  document.getElementById('authTabs').classList.remove('hidden');
  document.getElementById('forgotPanel').classList.add('hidden');
  document.getElementById('tabLoginBtn').classList.toggle('active', isLogin);
  document.getElementById('tabRegisterBtn').classList.toggle('active', !isLogin);
  document.getElementById('loginForm').classList.toggle('hidden', !isLogin);
  document.getElementById('registerForm').classList.toggle('hidden', isLogin);
}

function openForgotPanel() {
  clearAuthMessages();
  document.getElementById('authTabs').classList.add('hidden');
  document.getElementById('loginForm').classList.add('hidden');
  document.getElementById('registerForm').classList.add('hidden');
  document.getElementById('forgotPanel').classList.remove('hidden');
  document.getElementById('resetConfirmForm').classList.add('hidden');
  const existingEmail = document.getElementById('loginEmail').value.trim();
  if (existingEmail) {
    document.getElementById('forgotEmail').value = existingEmail;
  }
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(path, { ...options, credentials: 'same-origin', headers });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    state.user = null;
    const status = await fetch('/api/auth/status').then((r) => r.json()).catch(() => ({ needsBootstrap: false }));
    showAuthScreen(status.needsBootstrap);
    throw new Error(data?.error || 'Session expired. Please sign in.');
  }
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data;
}

function foreclosureBadgeHtml(fc) {
  if (!fc || fc.alertLevel === 'none') {
    return `<span class="badge badge-neutral">${fi('calendar')} No Foreclosure Date</span>`;
  }
  const map = {
    overdue: 'badge-danger',
    critical: 'badge-danger',
    warning: 'badge-warning',
    upcoming: 'badge-info',
    normal: 'badge-neutral'
  };
  const icon = fc.alertLevel === 'critical' || fc.alertLevel === 'overdue' ? 'alarm-exclamation' : 'calendar';
  return `<span class="badge ${map[fc.alertLevel] || 'badge-neutral'}">${fi(icon)} ${esc(fc.label)}</span>`;
}

function closeModal() {
  document.getElementById('modalBackdrop').classList.add('hidden');
  document.getElementById('modalCard').innerHTML = '';
}

function openModal(title, bodyHtml, footerHtml = '', wide = false) {
  const card = document.getElementById('modalCard');
  card.style.width = wide ? 'min(860px, 100%)' : 'min(640px, 100%)';
  card.innerHTML = `
    <div class="modal-header">
      <h3 style="margin:0;font-size:16px;">${esc(title)}</h3>
      <button class="btn btn-secondary btn-sm" id="modalCloseBtn">${fi('cross-small')}</button>
    </div>
    <div class="modal-body">${bodyHtml}</div>
    ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
  `;
  document.getElementById('modalBackdrop').classList.remove('hidden');
  document.getElementById('modalCloseBtn').onclick = closeModal;
}

async function loadMeta() {
  state.meta = await api('/api/meta');
  state.user = state.meta.currentUser;
  const u = state.user;
  if (u) {
    const initials = u.name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase();
    document.getElementById('loggedUserAvatar').textContent = initials;
    document.getElementById('loggedUserName').textContent = u.name;
    document.getElementById('loggedUserRole').textContent = `${u.role}${u.title ? ' · ' + u.title : ''}`;
  }
}

function setActiveNav(view) {
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === view);
  });
}

async function navigate(view, opts = {}) {
  state.view = view;
  if (opts.propertyId !== undefined) state.selectedPropertyId = opts.propertyId;
  if (opts.pipelineId !== undefined) state.selectedPipelineId = opts.pipelineId;
  state.highlightStageId = opts.highlightStageId ?? null;
  state.filterStageId = null;
  setActiveNav(view === 'property' ? 'pipeline' : view);

  const viewEl = document.getElementById('viewContent');
  viewEl.classList.toggle('pipeline-active', view === 'pipeline' && state.pipelineMode === 'kanban');

  const firstName = state.user ? state.user.name.split(' ')[0] : 'Team';
  const activePipeline = state.meta?.pipelines?.find((p) => p.id === state.selectedPipelineId) || state.meta?.pipelines?.[0];
  const stageCount = activePipeline?.stages?.length || 12;

  const titles = {
    dashboard: [`Welcome back, ${firstName}!`, "Here's an overview of your short-sale pipeline, checklists and upcoming deadlines."],
    contacts: ['Contacts & Lead Directory', 'Manage Buyers, Sellers, Investors & General Leads with duplicate checks and multi-deal links.'],
    pipeline: [activePipeline?.name || 'ProAction Properties', `${stageCount}-stage transaction board with live checklist completion and flexible stage movement.`],
    property: ['Property Transaction File', 'Manage stage-specific checklists, documents, lender updates and foreclosure tracking.'],
    templates: ['Stage Checklist Templates', 'Customize standard tasks per stage without altering existing deals unless chosen.'],
    signatures: ['Electronic Signatures', 'Prepare, send, verify, and download executed PDF agreements with full audit trails.'],
    accountability: ['Team, Users & Follow-Up Reminders', 'Manage team accounts, track accountability and handle scheduled follow-ups.'],
    audit: ['Public Forms, Historical Audit & Backups', 'Access all 4 public collection forms, preserved submissions, field-level change logs and DB backups.'],
    ghl: ['GoHighLevel Sync & Blueprint', 'Configure two-way GHL Opportunity sync, stage mappings and inbound webhooks.']
  };

  const [title, subtitle] = titles[view] || ['ProAction Properties', ''];
  document.getElementById('viewTitle').textContent = title;
  document.getElementById('viewSubtitle').textContent = subtitle;

  if (view === 'dashboard') await renderDashboard();
  else if (view === 'contacts') await crmUi.renderContactsView();
  else if (view === 'pipeline') await renderPipeline();
  else if (view === 'property') await renderPropertyDetail(state.selectedPropertyId);
  else if (view === 'templates') await renderTemplates();
  else if (view === 'signatures') await crmUi.renderSignaturesView();
  else if (view === 'accountability') await renderAccountability();
  else if (view === 'audit') await crmUi.renderAuditAndFormsView();
  else if (view === 'ghl') await renderGhlView();
}

function updateTopAlertBell(data) {
  state.latestDashboard = data;
  const s = data.summary;
  const count = (s.totalOverdueTasks || 0) + (s.overdueRemindersCount || 0) + (s.dueSoonRemindersCount || 0) + (s.criticalForeclosuresCount || 0) + (s.unreadNotificationsCount || 0);
  const dot = document.getElementById('topAlertDot');
  if (count > 0) {
    dot.textContent = String(count);
    dot.classList.remove('hidden');
  } else {
    dot.classList.add('hidden');
  }
}

function openAlertsCenterModal() {
  const data = state.latestDashboard;
  if (!data) {
    crmUi.openNotificationsAndAlertsModal([], [], []);
    return;
  }
  const urgentReminders = data.pendingReminders.filter((r) => r.isOverdue || r.isDueSoon);
  const criticalForeclosures = data.upcomingForeclosures.filter((f) => f.alertLevel === 'critical' || f.alertLevel === 'overdue' || f.alertLevel === 'warning');
  crmUi.openNotificationsAndAlertsModal(urgentReminders, criticalForeclosures, data.overdueTasks || []);
}

/* ---------------- DASHBOARD ---------------- */
async function renderDashboard() {
  const activePipeline = state.meta?.pipelines?.find((p) => p.id === state.selectedPipelineId) || state.meta?.pipelines?.[0];
  const pipelineId = activePipeline ? activePipeline.id : 'pip-short-sale';
  state.selectedPipelineId = pipelineId;
  const data = await api(`/api/dashboard?pipelineId=${encodeURIComponent(pipelineId)}`);
  const s = data.summary;
  updateTopAlertBell(data);
  const el = document.getElementById('viewContent');

  const totalDeals = s.activeProperties + s.closedProperties;

  el.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card kpi-violet">
        <div class="kpi-icon-circle">${fi('building', true)}</div>
        <div>
          <div class="kpi-value">${s.activeProperties}</div>
          <div class="kpi-label">Active Short Sales</div>
          <div class="kpi-sub">${s.closedProperties} Closed / Funded</div>
        </div>
      </div>
      <div class="kpi-card kpi-green">
        <div class="kpi-icon-circle">${fi('check-circle', true)}</div>
        <div>
          <div class="kpi-value">${s.pendingRemindersCount}</div>
          <div class="kpi-label">Pending Follow-Ups</div>
          <div class="kpi-sub">${s.overdueRemindersCount} overdue reminder(s)</div>
        </div>
      </div>
      <div class="kpi-card kpi-amber">
        <div class="kpi-icon-circle">${fi('exclamation', true)}</div>
        <div>
          <div class="kpi-value">${s.dealsNeedingAttentionCount}</div>
          <div class="kpi-label">Need Attention</div>
          <div class="kpi-sub">${s.criticalForeclosuresCount} critical foreclosure(s)</div>
        </div>
      </div>
      <div class="kpi-card kpi-blue">
        <div class="kpi-icon-circle">${fi('chart-histogram', true)}</div>
        <div>
          <div class="kpi-value">${s.totalOverdueTasks}</div>
          <div class="kpi-label">Overdue Tasks</div>
          <div class="kpi-sub">Across all active deals</div>
        </div>
      </div>
    </div>

    ${totalDeals === 0 ? `
      <div class="card" style="margin-bottom:18px;">
        <div class="card-body" style="text-align:center;padding:34px 20px;">
          <div class="card-title-icon" style="margin:0 auto 12px;width:48px;height:48px;font-size:22px;">${fi('home', true)}</div>
          <h2 style="margin:0 0 6px;font-size:18px;">Your Short-Sale Pipeline is Ready</h2>
          <p style="margin:0 auto 18px;max-width:500px;color:var(--text-muted);">
            No properties have been added yet. Add your first short-sale property manually, submit one via the public website lead form, or connect GoHighLevel webhooks.
          </p>
          <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;">
            <button class="btn btn-primary" id="emptyNewDealBtn">${fi('plus')} Add First Property Lead</button>
            <a href="/lead-form.html" target="_blank" class="btn btn-secondary">${fi('arrow-up-right-from-square')} Open Public Website Lead Form</a>
          </div>
        </div>
      </div>
    ` : ''}

    <div class="card" style="margin-bottom:18px;">
      <div class="card-header">
        <div class="card-title-group">
          <div class="card-title-icon">${fi('apps', true)}</div>
          <h2 class="card-title">Properties by Pipeline Stage</h2>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <select id="dashPipelineSelect" class="input-select" style="width:210px;padding:6px 10px;font-size:12.5px;">
            ${(state.meta?.pipelines || []).map((pip) => `<option value="${esc(pip.id)}" ${pip.id === pipelineId ? 'selected' : ''}>${esc(pip.name)}</option>`).join('')}
          </select>
          <button class="btn btn-secondary btn-sm" id="dashOpenPipelineBtn">
            <span>View full pipeline</span>
            ${fi('arrow-right')}
          </button>
        </div>
      </div>
      <div class="card-body">
        <div class="stage-mini-grid">
          ${data.stageCounts.map((st, idx) => `
            <div class="stage-mini-card" data-stage-jump="${st.id}">
              <div class="stage-mini-num">STAGE ${idx + 1}</div>
              <div class="stage-mini-name">${esc(st.name)}</div>
              <div class="stage-mini-count">${st.count} <span style="font-size:12px;font-weight:500;color:var(--text-muted)">active</span></div>
            </div>
          `).join('')}
        </div>
      </div>
    </div>

    <div class="grid-2" style="margin-bottom:18px;">
      <div class="card">
        <div class="card-header">
          <div class="card-title-group">
            <div class="card-title-icon">${fi('triangle-warning')}</div>
            <h2 class="card-title">Deals Needing Attention</h2>
          </div>
          <span class="badge badge-warning">${fi('exclamation')} ${data.dealsNeedingAttention.length} deals</span>
        </div>
        <div class="card-body">
          ${data.dealsNeedingAttention.length === 0 ? '<p style="color:var(--text-muted);margin:0;">All active properties are on track.</p>' : `
            <div class="checklist-list">
              ${data.dealsNeedingAttention.map((d) => `
                <div class="checklist-row" style="cursor:pointer" data-open-prop="${esc(d.id)}">
                  <div>
                    <div class="checklist-title">${esc(d.address)} <span style="color:var(--text-muted);font-weight:400;">(${esc(d.city)}, ${esc(d.state)})</span></div>
                    <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">Stage ${d.current_stage_id}: ${esc(d.stage_name)} · Owner: ${esc(d.assigned_member_name || 'Unassigned')}</div>
                    <div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap;">
                      ${d.reasons.map((r) => `<span class="badge badge-danger">${fi('alarm-exclamation')} ${esc(r)}</span>`).join('')}
                    </div>
                  </div>
                  <button class="btn btn-secondary btn-sm"><span>Open</span> ${fi('angle-right')}</button>
                </div>
              `).join('')}
            </div>
          `}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title-group">
            <div class="card-title-icon">${fi('calendar', true)}</div>
            <h2 class="card-title">Foreclosure Date Tracker</h2>
          </div>
          <span class="badge badge-info">${fi('clock')} ${data.upcomingForeclosures.length} tracked</span>
        </div>
        <div class="card-body">
          ${data.upcomingForeclosures.length === 0 ? '<p style="color:var(--text-muted);margin:0;">No foreclosure dates set.</p>' : `
            <div class="table-wrap">
              <table>
                <thead>
                  <tr><th>Property</th><th>Foreclosure Date</th><th>Status</th><th></th></tr>
                </thead>
                <tbody>
                  ${data.upcomingForeclosures.map((f) => `
                    <tr>
                      <td><strong>${esc(f.address)}</strong><br><span style="color:var(--text-muted);font-size:12px;">${esc(f.assigned_member_name || 'Unassigned')}</span></td>
                      <td>${esc(f.foreclosure_date)}</td>
                      <td>${foreclosureBadgeHtml(f)}</td>
                      <td><button class="btn btn-secondary btn-sm" data-open-prop="${esc(f.id)}">${fi('eye')} View</button></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div class="card-title-group">
          <div class="card-title-icon">${fi('list-check', true)}</div>
          <h2 class="card-title">Overdue Checklist Tasks</h2>
        </div>
        <span class="badge badge-danger">${fi('clock')} ${data.overdueTasks.length} overdue</span>
      </div>
      <div class="card-body">
        ${data.overdueTasks.length === 0 ? '<p style="color:var(--text-muted);margin:0;">Zero overdue checklist items right now.</p>' : `
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>Task</th><th>Property</th><th>Stage</th><th>Assigned To</th><th>Due Date</th><th></th></tr>
              </thead>
              <tbody>
                ${data.overdueTasks.map((t) => `
                  <tr>
                    <td><strong>${esc(t.title)}</strong></td>
                    <td>${esc(t.property_address)}</td>
                    <td>Stage ${t.stage_id}: ${esc(t.stage_name)}</td>
                    <td>${esc(t.assigned_to_name || 'Unassigned')}</td>
                    <td><span class="badge badge-danger">${fi('clock')} ${esc(t.due_date)} (${t.daysOverdue}d overdue)</span></td>
                    <td><button class="btn btn-secondary btn-sm" data-open-prop="${esc(t.property_id)}" data-open-stage="${t.stage_id}">${fi('eye')} Inspect</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </div>
    </div>
  `;

  if (document.getElementById('emptyNewDealBtn')) {
    document.getElementById('emptyNewDealBtn').onclick = () => openNewPropertyModal();
  }
  document.getElementById('dashPipelineSelect').onchange = (e) => {
    state.selectedPipelineId = e.target.value;
    renderDashboard();
  };
  document.getElementById('dashOpenPipelineBtn').onclick = () => navigate('pipeline', { pipelineId: pipelineId });
  el.querySelectorAll('[data-stage-jump]').forEach((card) => {
    card.onclick = () => navigate('pipeline', { pipelineId: pipelineId, highlightStageId: Number(card.dataset.stageJump) });
  });
  el.querySelectorAll('[data-open-prop]').forEach((btn) => {
    btn.onclick = () => {
      state.selectedStageInProperty = btn.dataset.openStage ? Number(btn.dataset.openStage) : null;
      state.selectedPropertyTab = 'checklists';
      navigate('property', { propertyId: btn.dataset.openProp });
    };
  });
}

/* ---------------- PIPELINE KANBAN & LIST VIEW ---------------- */
async function renderPipeline() {
  const pipelines = state.meta?.pipelines || [];
  const activePipeline = pipelines.find((p) => p.id === state.selectedPipelineId) || pipelines[0];
  if (activePipeline) state.selectedPipelineId = activePipeline.id;
  const stages = activePipeline ? activePipeline.stages : (state.meta?.stages || []);

  const qs = new URLSearchParams();
  if (activePipeline) qs.set('pipelineId', activePipeline.id);
  if (state.search) qs.set('search', state.search);
  const { properties } = await api(`/api/properties?${qs.toString()}`);

  const el = document.getElementById('viewContent');
  el.classList.toggle('pipeline-active', state.pipelineMode === 'kanban');

  const visibleStages = stages;
  const filteredProps = properties;

  el.innerHTML = `
    <div class="pipeline-toolbar">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <select id="pipelineSelect" class="input-select" style="width:230px;font-weight:600;">
          ${pipelines.map((pip) => `<option value="${esc(pip.id)}" ${pip.id === activePipeline?.id ? 'selected' : ''}>${esc(pip.name)} (${pip.stages.length})</option>`).join('')}
        </select>
        <button type="button" class="btn btn-secondary btn-sm" id="editPipelineBtn" title="Edit Pipeline">${fi('pencil')}</button>
        <button type="button" class="btn btn-primary btn-sm" id="newPipelineBtn">${fi('plus')} New Pipeline</button>
        <button type="button" class="btn btn-secondary btn-sm" id="newStageBtn">${fi('plus')} Add Stage</button>
        <div class="segmented-toggle">
          <button type="button" id="modeKanbanBtn" class="${state.pipelineMode === 'kanban' ? 'active' : ''}">${fi('apps')} Board</button>
          <button type="button" id="modeListBtn" class="${state.pipelineMode === 'list' ? 'active' : ''}">${fi('list-check')} List</button>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:10px;">
        <span style="font-size:13px;font-weight:600;color:var(--text-muted);">${filteredProps.length} Properties · ${visibleStages.length} Stages</span>
        <a href="/api/export/pipeline.csv" class="btn btn-secondary btn-sm">${fi('file-export')} Export CSV</a>
      </div>
    </div>

    ${state.pipelineMode === 'list' ? `
      <div class="card">
        <div class="card-body">
          ${filteredProps.length === 0 ? '<p style="color:var(--text-muted);margin:0;">No properties in this pipeline yet. Click "+ New Property Lead" to add one.</p>' : `
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Property</th>
                    <th>Stage</th>
                    <th>Seller</th>
                    <th>Lender</th>
                    <th>Checklist Progress</th>
                    <th>Foreclosure</th>
                    <th>Owner</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  ${filteredProps.map((p) => `
                    <tr>
                      <td><strong>${esc(p.address)}</strong><br><span style="font-size:12px;color:var(--text-muted);">${esc(p.city)}${p.state ? ', ' + esc(p.state) : ''}</span></td>
                      <td><span class="badge badge-purple">${esc(p.stage_name)}</span></td>
                      <td>${esc(p.seller_name || 'TBD')}<br><span style="font-size:12px;color:var(--text-muted);">${esc(p.seller_phone || '')}</span></td>
                      <td>${esc(p.lender_name || '—')}</td>
                      <td><strong>${p.currentStageProgress.completed} / ${p.currentStageProgress.total}</strong> (${p.currentStageProgress.percent}%)</td>
                      <td>${foreclosureBadgeHtml(p.foreclosure)}</td>
                      <td>${esc(p.assigned_member_name || 'Unassigned')}</td>
                      <td><button class="btn btn-secondary btn-sm" data-open-list-prop="${esc(p.id)}">${fi('eye')} Open</button></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>
      </div>
    ` : `
      <div class="kanban-board" id="kanbanBoard">
        ${visibleStages.map((stage, idx) => {
          const cards = properties.filter((p) => p.current_stage_id === stage.id);
          const isHighlighted = state.highlightStageId && Number(state.highlightStageId) === Number(stage.id);
          return `
            <div class="kanban-col ${isHighlighted ? 'stage-highlight' : ''}" data-stage-col="${stage.id}">
              <div class="kanban-col-header">
                <div class="kanban-col-title">
                  <span>${idx + 1}. ${esc(stage.name)}</span>
                  <div class="stage-header-actions">
                    <span class="badge badge-purple">${cards.length}</span>
                    <button type="button" class="stage-mini-edit-btn" title="Edit Stage" data-edit-stage="${stage.id}">${fi('pencil')}</button>
                  </div>
                </div>
                <div class="kanban-col-desc">${esc(stage.description)}</div>
              </div>
              <div class="kanban-cards">
                ${cards.length === 0 ? '<div class="kanban-empty">No properties in this stage</div>' : cards.map((p) => `
                  <div class="deal-card" draggable="true" data-prop-card="${esc(p.id)}">
                    <div class="deal-address">${esc(p.address)}</div>
                    <div class="deal-meta">${esc(p.city)}${p.state ? ', ' + esc(p.state) : ''} · Seller: ${esc(p.seller_name || 'TBD')}</div>
                    <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:9px;">
                      ${foreclosureBadgeHtml(p.foreclosure)}
                      ${p.overdueTasksCount > 0 ? `<span class="badge badge-danger">${fi('clock')} ${p.overdueTasksCount} overdue</span>` : ''}
                      ${p.pendingRemindersCount > 0 ? `<span class="badge badge-purple">${fi('bell')} ${p.pendingRemindersCount}</span>` : ''}
                    </div>
                    <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:4px;display:flex;justify-content:space-between;">
                      <span>Stage checklist</span>
                      <strong>${p.currentStageProgress.completed} / ${p.currentStageProgress.total}</strong>
                    </div>
                    <div class="progress-track">
                      <div class="progress-fill ${p.currentStageProgress.percent === 100 ? 'complete' : ''}" style="width:${p.currentStageProgress.percent}%"></div>
                    </div>
                    <div style="margin-top:9px;display:flex;justify-content:space-between;align-items:center;font-size:11.5px;color:var(--text-muted);">
                      <span>${fi('user')} ${esc(p.assigned_member_name || 'Unassigned')}</span>
                      <span>${esc(p.referral_source || '')}</span>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>
          `;
        }).join('')}
        <button type="button" class="kanban-add-stage-card" id="addStageEndCard">
          ${fi('plus')}
          <span>Add New Stage</span>
        </button>
      </div>
    `}
  `;

  document.getElementById('pipelineSelect').onchange = async (e) => {
    state.selectedPipelineId = e.target.value;
    state.highlightStageId = null;
    await navigate('pipeline', { pipelineId: state.selectedPipelineId });
  };
  document.getElementById('newPipelineBtn').onclick = () => openNewPipelineModal();
  document.getElementById('editPipelineBtn').onclick = () => openEditPipelineModal(activePipeline);
  document.getElementById('newStageBtn').onclick = () => openNewStageModal(activePipeline);
  if (document.getElementById('addStageEndCard')) {
    document.getElementById('addStageEndCard').onclick = () => openNewStageModal(activePipeline);
  }

  document.getElementById('modeKanbanBtn').onclick = () => { state.pipelineMode = 'kanban'; renderPipeline(); };
  document.getElementById('modeListBtn').onclick = () => { state.pipelineMode = 'list'; renderPipeline(); };

  el.querySelectorAll('[data-edit-stage]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const stage = stages.find((s) => s.id === Number(btn.dataset.editStage));
      if (stage) openEditStageModal(stage, activePipeline);
    };
  });

  if (state.highlightStageId && state.pipelineMode === 'kanban') {
    const highlightedCol = el.querySelector(`[data-stage-col="${state.highlightStageId}"]`);
    if (highlightedCol) {
      highlightedCol.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
    state.highlightStageId = null;
  }

  el.querySelectorAll('[data-open-list-prop]').forEach((btn) => {
    btn.onclick = () => {
      state.selectedStageInProperty = null;
      state.selectedPropertyTab = 'checklists';
      navigate('property', { propertyId: btn.dataset.openListProp });
    };
  });

  let draggedPropId = null;
  el.querySelectorAll('[data-prop-card]').forEach((card) => {
    card.onclick = () => {
      state.selectedStageInProperty = null;
      state.selectedPropertyTab = 'checklists';
      navigate('property', { propertyId: card.dataset.propCard });
    };
    card.ondragstart = (e) => {
      draggedPropId = card.dataset.propCard;
      e.dataTransfer.setData('text/plain', draggedPropId);
    };
  });

  el.querySelectorAll('[data-stage-col]').forEach((col) => {
    col.ondragover = (e) => {
      e.preventDefault();
      col.classList.add('drag-over');
    };
    col.ondragleave = () => col.classList.remove('drag-over');
    col.ondrop = async (e) => {
      e.preventDefault();
      col.classList.remove('drag-over');
      const propId = e.dataTransfer.getData('text/plain') || draggedPropId;
      const targetStageId = Number(col.dataset.stageCol);
      if (!propId || !targetStageId) return;
      try {
        await api(`/api/properties/${propId}/move-stage`, {
          method: 'POST',
          body: JSON.stringify({ targetStageId, reason: 'Moved via pipeline board drag-and-drop' })
        });
        showToast(`Moved property to Stage ${targetStageId}`);
        await renderPipeline();
      } catch (err) {
        showToast(err.message, true);
      }
    };
  });
}

/* ---------------- PIPELINE & STAGE MODALS ---------------- */
function openNewPipelineModal() {
  const draftStages = [
    { name: 'New Lead', description: 'Initial incoming property lead.' },
    { name: 'In Progress', description: 'Active review and follow-up.' },
    { name: 'Closed / Funded', description: 'Transaction completed.' }
  ];

  openModal(
    'Create New Pipeline',
    `
      <div id="npipError" class="auth-error hidden"></div>
      <div class="form-grid">
        <div class="form-group full"><label>Pipeline Name *</label><input id="newPipName" class="input" placeholder="e.g. Wholesale Acquisitions" required /></div>
        <div class="form-group full"><label>Description</label><input id="newPipDesc" class="input" placeholder="What deals does this pipeline track?" /></div>
        <div class="form-group full">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <label style="margin:0;">Pipeline Stages *</label>
            <button type="button" class="btn btn-secondary btn-sm" id="addModalStageRowBtn">${fi('plus')} Add Stage</button>
          </div>
          <div id="modalStagesList" class="checklist-list"></div>
        </div>
      </div>
    `,
    `<button class="btn btn-secondary" id="npipCancel">Cancel</button><button class="btn btn-primary" id="npipSave">${fi('plus')} Create Pipeline</button>`,
    true
  );

  function syncDraftInputs() {
    document.querySelectorAll('[data-draft-stage-idx]').forEach((row) => {
      const idx = Number(row.dataset.draftStageIdx);
      if (draftStages[idx]) {
        draftStages[idx].name = row.querySelector('.draft-stage-name').value;
        draftStages[idx].description = row.querySelector('.draft-stage-desc').value;
      }
    });
  }

  function renderDraftStages() {
    const list = document.getElementById('modalStagesList');
    list.innerHTML = draftStages.map((st, idx) => `
      <div class="checklist-row" data-draft-stage-idx="${idx}" style="align-items:center;">
        <span class="badge badge-purple" style="flex-shrink:0;">Stage ${idx + 1}</span>
        <input class="input draft-stage-name" style="flex:1;min-width:140px;" value="${esc(st.name)}" placeholder="Stage name *" />
        <input class="input draft-stage-desc" style="flex:1.4;min-width:160px;" value="${esc(st.description)}" placeholder="Short description (optional)" />
        <div style="display:flex;gap:4px;flex-shrink:0;">
          <button type="button" class="btn btn-secondary btn-sm" data-draft-up="${idx}" ${idx === 0 ? 'disabled' : ''}>${fi('angle-up')}</button>
          <button type="button" class="btn btn-secondary btn-sm" data-draft-down="${idx}" ${idx === draftStages.length - 1 ? 'disabled' : ''}>${fi('angle-down')}</button>
          <button type="button" class="btn btn-danger btn-sm" data-draft-del="${idx}" ${draftStages.length <= 1 ? 'disabled' : ''}>${fi('trash')}</button>
        </div>
      </div>
    `).join('');

    list.querySelectorAll('[data-draft-up]').forEach((btn) => {
      btn.onclick = () => {
        syncDraftInputs();
        const i = Number(btn.dataset.draftUp);
        if (i > 0) [draftStages[i - 1], draftStages[i]] = [draftStages[i], draftStages[i - 1]];
        renderDraftStages();
      };
    });
    list.querySelectorAll('[data-draft-down]').forEach((btn) => {
      btn.onclick = () => {
        syncDraftInputs();
        const i = Number(btn.dataset.draftDown);
        if (i < draftStages.length - 1) [draftStages[i + 1], draftStages[i]] = [draftStages[i], draftStages[i + 1]];
        renderDraftStages();
      };
    });
    list.querySelectorAll('[data-draft-del]').forEach((btn) => {
      btn.onclick = () => {
        syncDraftInputs();
        const i = Number(btn.dataset.draftDel);
        if (draftStages.length > 1) draftStages.splice(i, 1);
        renderDraftStages();
      };
    });
  }

  renderDraftStages();

  document.getElementById('addModalStageRowBtn').onclick = () => {
    syncDraftInputs();
    draftStages.push({ name: '', description: '' });
    renderDraftStages();
    const inputs = document.querySelectorAll('.draft-stage-name');
    inputs[inputs.length - 1]?.focus();
  };

  document.getElementById('npipCancel').onclick = closeModal;
  document.getElementById('npipSave').onclick = async () => {
    syncDraftInputs();
    const errEl = document.getElementById('npipError');
    errEl.classList.add('hidden');
    const name = document.getElementById('newPipName').value.trim();
    const description = document.getElementById('newPipDesc').value.trim();
    const cleanStages = draftStages
      .map((s) => ({ name: s.name.trim(), description: s.description.trim() }))
      .filter((s) => s.name);

    if (!name) {
      errEl.textContent = 'Pipeline name is required.';
      errEl.classList.remove('hidden');
      return;
    }
    if (cleanStages.length === 0) {
      errEl.textContent = 'Add at least one stage with a name.';
      errEl.classList.remove('hidden');
      return;
    }

    const saveBtn = document.getElementById('npipSave');
    saveBtn.disabled = true;
    try {
      const res = await api('/api/pipelines', {
        method: 'POST',
        body: JSON.stringify({ name, description, stages: cleanStages })
      });
      closeModal();
      await loadMeta();
      showToast(`Pipeline "${res.pipeline.name}" created with ${res.pipeline.stages.length} stages`);
      await navigate('pipeline', { pipelineId: res.pipeline.id });
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
      showToast(err.message, true);
    } finally {
      saveBtn.disabled = false;
    }
  };
}

function openEditPipelineModal(pipeline) {
  if (!pipeline) return;
  openModal(
    `Edit Pipeline — ${pipeline.name}`,
    `
      <div class="form-grid">
        <div class="form-group full"><label>Pipeline Name *</label><input id="epName" class="input" value="${esc(pipeline.name)}" required /></div>
        <div class="form-group full"><label>Description</label><textarea id="epDesc" class="textarea">${esc(pipeline.description || '')}</textarea></div>
      </div>
    `,
    `
      ${pipeline.is_default ? '' : `<button class="btn btn-danger" id="epDelete" style="margin-right:auto;">${fi('trash')} Delete Pipeline</button>`}
      <button class="btn btn-secondary" id="epCancel">Cancel</button>
      <button class="btn btn-primary" id="epSave">Save Pipeline</button>
    `
  );
  document.getElementById('epCancel').onclick = closeModal;
  document.getElementById('epSave').onclick = async () => {
    try {
      await api(`/api/pipelines/${pipeline.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: document.getElementById('epName').value,
          description: document.getElementById('epDesc').value
        })
      });
      closeModal();
      await loadMeta();
      showToast('Pipeline updated');
      await navigate('pipeline', { pipelineId: pipeline.id });
    } catch (err) {
      showToast(err.message, true);
    }
  };
  if (document.getElementById('epDelete')) {
    document.getElementById('epDelete').onclick = async () => {
      try {
        await api(`/api/pipelines/${pipeline.id}`, { method: 'DELETE' });
        closeModal();
        await loadMeta();
        showToast('Pipeline deleted');
        await navigate('pipeline', { pipelineId: 'pip-short-sale' });
      } catch (err) {
        showToast(err.message, true);
      }
    };
  }
}

function openNewStageModal(pipeline) {
  if (!pipeline) return;
  const draftChecklist = [];

  openModal(
    `Add New Stage to ${pipeline.name}`,
    `
      <div id="nsError" class="auth-error hidden"></div>
      <div class="form-grid">
        <div class="form-group full"><label>Stage Name *</label><input id="nsName" class="input" placeholder="e.g. Title Clearance" required /></div>
        <div class="form-group full"><label>Description</label><input id="nsDesc" class="input" placeholder="What happens in this stage?" /></div>
        <div class="form-group full">
          <label>Standard Checklist Items for this Stage (optional)</label>
          <div style="display:flex;gap:8px;margin-bottom:8px;">
            <input id="nsNewChecklistInput" class="input" placeholder="Type a checklist task and click Add..." />
            <button type="button" class="btn btn-secondary btn-sm" id="nsAddChecklistBtn" style="flex-shrink:0;">${fi('plus')} Add</button>
          </div>
          <div id="nsChecklistList" class="checklist-list"></div>
        </div>
        <div class="form-group full">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="checkbox" id="nsApplyExisting" />
            Also add these checklist items to existing properties in this pipeline
          </label>
        </div>
      </div>
    `,
    `<button class="btn btn-secondary" id="nsCancel">Cancel</button><button class="btn btn-primary" id="nsSave">${fi('plus')} Add Stage</button>`
  );

  function renderDraftChecklist() {
    const list = document.getElementById('nsChecklistList');
    if (draftChecklist.length === 0) {
      list.innerHTML = '<div style="font-size:12px;color:var(--text-muted);">No checklist items added yet (you can also add them later in Checklist Templates).</div>';
      return;
    }
    list.innerHTML = draftChecklist.map((title, idx) => `
      <div class="checklist-row" style="padding:8px 12px;">
        <div class="checklist-title">${idx + 1}. ${esc(title)}</div>
        <button type="button" class="btn btn-danger btn-sm" data-ns-del-chk="${idx}">${fi('trash')}</button>
      </div>
    `).join('');
    list.querySelectorAll('[data-ns-del-chk]').forEach((btn) => {
      btn.onclick = () => {
        draftChecklist.splice(Number(btn.dataset.nsDelChk), 1);
        renderDraftChecklist();
      };
    });
  }

  function addChecklistItemFromInput() {
    const inp = document.getElementById('nsNewChecklistInput');
    const val = inp.value.trim();
    if (!val) return;
    draftChecklist.push(val);
    inp.value = '';
    renderDraftChecklist();
    inp.focus();
  }

  renderDraftChecklist();
  document.getElementById('nsAddChecklistBtn').onclick = addChecklistItemFromInput;
  document.getElementById('nsNewChecklistInput').onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addChecklistItemFromInput();
    }
  };

  document.getElementById('nsCancel').onclick = closeModal;
  document.getElementById('nsSave').onclick = async () => {
    const errEl = document.getElementById('nsError');
    errEl.classList.add('hidden');
    addChecklistItemFromInput();
    const name = document.getElementById('nsName').value.trim();
    if (!name) {
      errEl.textContent = 'Stage name is required.';
      errEl.classList.remove('hidden');
      return;
    }
    const saveBtn = document.getElementById('nsSave');
    saveBtn.disabled = true;
    try {
      const res = await api(`/api/pipelines/${pipeline.id}/stages`, {
        method: 'POST',
        body: JSON.stringify({
          name,
          description: document.getElementById('nsDesc').value.trim(),
          checklistItems: draftChecklist,
          applyToExistingDeals: document.getElementById('nsApplyExisting').checked
        })
      });
      closeModal();
      await loadMeta();
      showToast(`Added stage "${res.stage.name}"`);
      await navigate('pipeline', { pipelineId: pipeline.id, highlightStageId: res.stage.id });
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
      showToast(err.message, true);
    } finally {
      saveBtn.disabled = false;
    }
  };
}

function openEditStageModal(stage, pipeline) {
  openModal(
    `Edit Stage — ${stage.name}`,
    `
      <div class="form-grid">
        <div class="form-group full"><label>Stage Name *</label><input id="esName" class="input" value="${esc(stage.name)}" required /></div>
        <div class="form-group full"><label>Description</label><textarea id="esDesc" class="textarea">${esc(stage.description || '')}</textarea></div>
        <div class="form-group"><label>Position Order</label><input id="esOrder" type="number" class="input" value="${stage.sort_order}" /></div>
      </div>
    `,
    `
      <button class="btn btn-danger" id="esDelete" style="margin-right:auto;">${fi('trash')} Delete Stage</button>
      <button class="btn btn-secondary" id="esCancel">Cancel</button>
      <button class="btn btn-primary" id="esSave">Save Stage</button>
    `
  );
  document.getElementById('esCancel').onclick = closeModal;
  document.getElementById('esSave').onclick = async () => {
    try {
      await api(`/api/stages/${stage.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: document.getElementById('esName').value,
          description: document.getElementById('esDesc').value,
          sortOrder: Number(document.getElementById('esOrder').value || stage.sort_order)
        })
      });
      closeModal();
      await loadMeta();
      showToast('Stage updated');
      await navigate('pipeline', { pipelineId: pipeline.id });
    } catch (err) {
      showToast(err.message, true);
    }
  };
  document.getElementById('esDelete').onclick = async () => {
    try {
      await api(`/api/stages/${stage.id}`, { method: 'DELETE' });
      closeModal();
      await loadMeta();
      showToast('Stage removed');
      await navigate('pipeline', { pipelineId: pipeline.id });
    } catch (err) {
      showToast(err.message, true);
    }
  };
}

/* ---------------- PROPERTY DETAIL FILE ---------------- */
async function renderPropertyDetail(propertyId) {
  const data = await api(`/api/properties/${propertyId}`);
  state.selectedPropertyData = data;
  const p = data.property;

  if (!state.selectedStageInProperty) {
    state.selectedStageInProperty = p.current_stage_id;
  }

  const el = document.getElementById('viewContent');
  el.innerHTML = `
    <div class="property-header-bar">
      <div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <button class="btn btn-secondary btn-sm" id="backToPipelineBtn">${fi('arrow-left')} <span>Back to Pipeline</span></button>
          <h2 style="margin:0;font-size:19px;">${esc(p.address)}</h2>
          <span class="badge badge-purple">${fi('apps')} Stage ${p.current_stage_id}: ${esc(p.stage_name)}</span>
          ${foreclosureBadgeHtml(p.foreclosure)}
        </div>
        <div style="font-size:13px;color:var(--text-muted);margin-top:6px;">
          ${esc(p.city)}${p.state ? ', ' + esc(p.state) : ''} ${esc(p.zip)} · Seller: <strong>${esc(p.seller_name || 'N/A')}</strong> (${esc(p.seller_phone || 'No phone')}) · Lender: <strong>${esc(p.lender_name || 'N/A')}</strong> · Referral: <strong>${esc(p.referral_source)}</strong>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <select id="moveStageSelect" class="input-select" style="width:225px;">
          ${data.stages.map((st) => `<option value="${st.id}" ${st.id === p.current_stage_id ? 'selected' : ''}>Stage ${st.id}: ${esc(st.name)}</option>`).join('')}
        </select>
        <button class="btn btn-primary btn-sm" id="moveStageConfirmBtn">${fi('arrow-right')} Move Stage</button>
        <button class="btn btn-secondary btn-sm" id="recordPostponementBtn">${fi('calendar')} Postponement</button>
        <button class="btn btn-secondary btn-sm" id="printPropertyBtn">${fi('print')} Print</button>
        ${state.user?.role === 'Admin' ? `<button class="btn btn-danger btn-sm" id="deletePropertyBtn">${fi('trash')}</button>` : ''}
      </div>
    </div>

    <div class="tabs-bar">
      <button class="tab-btn ${state.selectedPropertyTab === 'checklists' ? 'active' : ''}" data-prop-tab="checklists">${fi('list-check')} Stage Checklists</button>
      <button class="tab-btn ${state.selectedPropertyTab === 'details' ? 'active' : ''}" data-prop-tab="details">${fi('home')} Property &amp; Lender Info</button>
      <button class="tab-btn ${state.selectedPropertyTab === 'documents' ? 'active' : ''}" data-prop-tab="documents">${fi('folder-open')} Documents &amp; Photos (${data.documents.length})</button>
      <button class="tab-btn ${state.selectedPropertyTab === 'history' ? 'active' : ''}" data-prop-tab="history">${fi('comment-alt')} History &amp; Lender Updates (${data.activities.length})</button>
      <button class="tab-btn ${state.selectedPropertyTab === 'reminders' ? 'active' : ''}" data-prop-tab="reminders">${fi('bell')} Follow-Ups &amp; Foreclosure (${data.reminders.filter((r) => r.status === 'pending').length})</button>
    </div>

    <div id="propertyTabBody"></div>
  `;

  document.getElementById('backToPipelineBtn').onclick = () => navigate('pipeline');
  document.getElementById('printPropertyBtn').onclick = () => window.print();
  if (document.getElementById('deletePropertyBtn')) {
    document.getElementById('deletePropertyBtn').onclick = async () => {
      if (!confirm(`Delete property "${p.address}" and all its checklists, documents, and history?`)) return;
      await api(`/api/properties/${p.id}`, { method: 'DELETE' });
      showToast('Property deleted');
      await navigate('pipeline');
    };
  }

  document.getElementById('moveStageConfirmBtn').onclick = async () => {
    const targetStageId = Number(document.getElementById('moveStageSelect').value);
    if (targetStageId === p.current_stage_id) return;
    try {
      await api(`/api/properties/${p.id}/move-stage`, {
        method: 'POST',
        body: JSON.stringify({ targetStageId })
      });
      state.selectedStageInProperty = targetStageId;
      showToast(`Property moved to Stage ${targetStageId} (all checklist progress preserved)`);
      await renderPropertyDetail(p.id);
    } catch (err) {
      showToast(err.message, true);
    }
  };

  document.getElementById('recordPostponementBtn').onclick = () => openPostponementModal(p);

  el.querySelectorAll('[data-prop-tab]').forEach((tabBtn) => {
    tabBtn.onclick = () => {
      state.selectedPropertyTab = tabBtn.dataset.propTab;
      renderPropertyDetail(p.id);
    };
  });

  const tabBody = document.getElementById('propertyTabBody');
  if (state.selectedPropertyTab === 'checklists') renderPropertyChecklistsTab(tabBody, data);
  else if (state.selectedPropertyTab === 'details') renderPropertyDetailsTab(tabBody, data);
  else if (state.selectedPropertyTab === 'documents') renderPropertyDocumentsTab(tabBody, data);
  else if (state.selectedPropertyTab === 'history') renderPropertyHistoryTab(tabBody, data);
  else if (state.selectedPropertyTab === 'reminders') renderPropertyRemindersTab(tabBody, data);
}

function renderPropertyChecklistsTab(container, data) {
  const activeStage = data.stages.find((s) => s.id === state.selectedStageInProperty) || data.stages[0];
  const p = data.property;

  container.innerHTML = `
    <div class="stage-split">
      <div class="stage-rail">
        ${data.stages.map((st) => `
          <button class="stage-rail-btn ${st.id === activeStage.id ? 'selected' : ''} ${st.id === p.current_stage_id ? 'current-stage' : ''}" data-rail-stage="${st.id}">
            <div style="display:flex;justify-content:space-between;align-items:center;font-weight:700;font-size:12.5px;">
              <span>${st.id}. ${esc(st.name)}</span>
              ${st.id === p.current_stage_id ? '<span class="badge badge-purple">Current</span>' : ''}
            </div>
            <div style="font-size:11.5px;color:var(--text-muted);margin:3px 0 5px;">${esc(st.progress.label)}</div>
            <div class="progress-track">
              <div class="progress-fill ${st.progress.percent === 100 ? 'complete' : ''}" style="width:${st.progress.percent}%"></div>
            </div>
          </button>
        `).join('')}
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Stage ${activeStage.id}: ${esc(activeStage.name)}</h3>
            <div style="font-size:12.5px;color:var(--text-muted);margin-top:2px;">${esc(activeStage.description)}</div>
          </div>
          <div style="text-align:right;">
            <span class="badge ${activeStage.progress.percent === 100 ? 'badge-success' : 'badge-purple'}" style="font-size:12.5px;">
              ${fi('check-circle')} ${esc(activeStage.progress.label)} (${activeStage.progress.percent}%)
            </span>
          </div>
        </div>
        <div class="card-body">
          <div class="checklist-list" style="margin-bottom:16px;">
            ${activeStage.items.length === 0 ? '<p style="color:var(--text-muted)">No checklist items in this stage.</p>' : activeStage.items.map((item, idx) => `
              <div class="checklist-row ${item.is_completed ? 'completed' : ''} ${item.isOverdue ? 'overdue' : ''}" data-item-row="${esc(item.id)}">
                <div class="checklist-left">
                  <input type="checkbox" class="checklist-checkbox" data-toggle-item="${esc(item.id)}" ${item.is_completed ? 'checked' : ''} />
                  <div style="min-width:0;flex:1;">
                    <div class="checklist-title">
                      ${esc(item.title)}
                      ${item.is_custom ? '<span class="badge badge-purple" style="margin-left:6px;">Custom</span>' : ''}
                      ${item.isOverdue ? `<span class="badge badge-danger" style="margin-left:6px;">${fi('clock')} Overdue</span>` : ''}
                    </div>
                    ${item.is_completed ? `
                      <div class="checklist-audit">${fi('check-circle')} Completed by <strong>${esc(item.completed_by_name || 'Team Member')}</strong> on ${esc(fmtDateTime(item.completed_at))}</div>
                    ` : ''}
                    ${item.notes ? `<div style="font-size:12px;color:var(--text-muted);margin-top:3px;">Note: ${esc(item.notes)}</div>` : ''}
                  </div>
                </div>
                <div class="checklist-controls">
                  <select class="input-select" style="width:140px;font-size:12px;padding:4px 6px;" data-assign-item="${esc(item.id)}">
                    <option value="">Unassigned</option>
                    ${state.meta.teamMembers.map((tm) => `<option value="${esc(tm.id)}" ${tm.id === item.assigned_to_id ? 'selected' : ''}>${esc(tm.name)}</option>`).join('')}
                  </select>
                  <input type="date" class="input" style="width:130px;font-size:12px;padding:4px 6px;" value="${esc(item.due_date || '')}" data-due-item="${esc(item.id)}" />
                  <button class="btn btn-secondary btn-sm" title="Move Up" data-move-up="${esc(item.id)}" ${idx === 0 ? 'disabled' : ''}>${fi('angle-up')}</button>
                  <button class="btn btn-secondary btn-sm" title="Move Down" data-move-down="${esc(item.id)}" ${idx === activeStage.items.length - 1 ? 'disabled' : ''}>${fi('angle-down')}</button>
                  <button class="btn btn-secondary btn-sm" data-edit-item="${esc(item.id)}">${fi('pencil')}</button>
                  <button class="btn btn-danger btn-sm" data-delete-item="${esc(item.id)}">${fi('trash')}</button>
                </div>
              </div>
            `).join('')}
          </div>

          <form id="addCustomItemForm" style="display:flex;gap:8px;flex-wrap:wrap;padding-top:12px;border-top:1px solid var(--border);">
            <input type="text" id="customItemTitle" class="input" style="flex:2;min-width:220px;" placeholder="Add custom checklist task specific to this property..." required />
            <select id="customItemAssignee" class="input-select" style="width:165px;">
              <option value="">Assign member...</option>
              ${state.meta.teamMembers.map((tm) => `<option value="${esc(tm.id)}">${esc(tm.name)}</option>`).join('')}
            </select>
            <input type="date" id="customItemDue" class="input" style="width:145px;" />
            <button type="submit" class="btn btn-primary">${fi('plus')} Add Task</button>
          </form>
        </div>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-rail-stage]').forEach((btn) => {
    btn.onclick = () => {
      state.selectedStageInProperty = Number(btn.dataset.railStage);
      renderPropertyChecklistsTab(container, state.selectedPropertyData);
    };
  });

  async function reorderItem(itemId, direction) {
    const ids = activeStage.items.map((i) => i.id);
    const idx = ids.indexOf(itemId);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= ids.length) return;
    [ids[idx], ids[targetIdx]] = [ids[targetIdx], ids[idx]];
    await api(`/api/properties/${p.id}/checklists/reorder`, {
      method: 'POST',
      body: JSON.stringify({ orderedIds: ids })
    });
    await renderPropertyDetail(p.id);
  }

  container.querySelectorAll('[data-move-up]').forEach((btn) => {
    btn.onclick = () => reorderItem(btn.dataset.moveUp, -1);
  });
  container.querySelectorAll('[data-move-down]').forEach((btn) => {
    btn.onclick = () => reorderItem(btn.dataset.moveDown, 1);
  });

  container.querySelectorAll('[data-toggle-item]').forEach((cb) => {
    cb.onchange = async () => {
      try {
        await api(`/api/properties/${p.id}/checklists/${cb.dataset.toggleItem}`, {
          method: 'PATCH',
          body: JSON.stringify({ isCompleted: cb.checked })
        });
        await renderPropertyDetail(p.id);
      } catch (err) {
        showToast(err.message, true);
      }
    };
  });

  container.querySelectorAll('[data-assign-item]').forEach((sel) => {
    sel.onchange = async () => {
      try {
        await api(`/api/properties/${p.id}/checklists/${sel.dataset.assignItem}`, {
          method: 'PATCH',
          body: JSON.stringify({ assignedToId: sel.value || null })
        });
        showToast('Task assignee updated');
        await renderPropertyDetail(p.id);
      } catch (err) {
        showToast(err.message, true);
      }
    };
  });

  container.querySelectorAll('[data-due-item]').forEach((inp) => {
    inp.onchange = async () => {
      try {
        await api(`/api/properties/${p.id}/checklists/${inp.dataset.dueItem}`, {
          method: 'PATCH',
          body: JSON.stringify({ dueDate: inp.value || null })
        });
        showToast('Task due date updated');
        await renderPropertyDetail(p.id);
      } catch (err) {
        showToast(err.message, true);
      }
    };
  });

  container.querySelectorAll('[data-delete-item]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/properties/${p.id}/checklists/${btn.dataset.deleteItem}`, { method: 'DELETE' });
        showToast('Checklist item removed');
        await renderPropertyDetail(p.id);
      } catch (err) {
        showToast(err.message, true);
      }
    };
  });

  container.querySelectorAll('[data-edit-item]').forEach((btn) => {
    btn.onclick = () => {
      const item = activeStage.items.find((i) => i.id === btn.dataset.editItem);
      if (!item) return;
      openModal(
        'Edit Checklist Task',
        `
          <div class="form-grid">
            <div class="form-group full">
              <label>Task Title</label>
              <input id="editChkTitle" class="input" value="${esc(item.title)}" />
            </div>
            <div class="form-group">
              <label>Assigned To</label>
              <select id="editChkAssignee" class="input-select">
                <option value="">Unassigned</option>
                ${state.meta.teamMembers.map((tm) => `<option value="${esc(tm.id)}" ${tm.id === item.assigned_to_id ? 'selected' : ''}>${esc(tm.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label>Due Date</label>
              <input id="editChkDue" type="date" class="input" value="${esc(item.due_date || '')}" />
            </div>
            <div class="form-group full">
              <label>Task Notes</label>
              <textarea id="editChkNotes" class="textarea">${esc(item.notes || '')}</textarea>
            </div>
          </div>
        `,
        `<button class="btn btn-secondary" id="cancelEditChk">Cancel</button><button class="btn btn-primary" id="saveEditChk">Save Changes</button>`
      );
      document.getElementById('cancelEditChk').onclick = closeModal;
      document.getElementById('saveEditChk').onclick = async () => {
        try {
          await api(`/api/properties/${p.id}/checklists/${item.id}`, {
            method: 'PATCH',
            body: JSON.stringify({
              title: document.getElementById('editChkTitle').value,
              assignedToId: document.getElementById('editChkAssignee').value || null,
              dueDate: document.getElementById('editChkDue').value || null,
              notes: document.getElementById('editChkNotes').value
            })
          });
          closeModal();
          showToast('Checklist task updated');
          await renderPropertyDetail(p.id);
        } catch (err) {
          showToast(err.message, true);
        }
      };
    };
  });

  document.getElementById('addCustomItemForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(`/api/properties/${p.id}/checklists`, {
        method: 'POST',
        body: JSON.stringify({
          stageId: activeStage.id,
          title: document.getElementById('customItemTitle').value,
          assignedToId: document.getElementById('customItemAssignee').value || null,
          dueDate: document.getElementById('customItemDue').value || null
        })
      });
      showToast('Custom checklist item added');
      await renderPropertyDetail(p.id);
    } catch (err) {
      showToast(err.message, true);
    }
  };
}

function renderPropertyDetailsTab(container, data) {
  const p = data.property;
  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <div class="card-title-group">
          <div class="card-title-icon">${fi('home', true)}</div>
          <h3 class="card-title">Property, Seller, Referral &amp; Lender Information</h3>
        </div>
        <button class="btn btn-primary btn-sm" id="savePropertyInfoBtn">${fi('check')} Save Changes</button>
      </div>
      <div class="card-body">
        <div class="form-grid">
          <div class="form-group"><label>Street Address</label><input id="pfAddress" class="input" value="${esc(p.address)}" /></div>
          <div class="form-group"><label>City</label><input id="pfCity" class="input" value="${esc(p.city)}" /></div>
          <div class="form-group"><label>State</label><input id="pfState" class="input" value="${esc(p.state)}" /></div>
          <div class="form-group"><label>ZIP Code</label><input id="pfZip" class="input" value="${esc(p.zip)}" /></div>
          <div class="form-group"><label>Seller Name</label><input id="pfSellerName" class="input" value="${esc(p.seller_name)}" /></div>
          <div class="form-group"><label>Seller Phone</label><input id="pfSellerPhone" class="input" value="${esc(p.seller_phone)}" /></div>
          <div class="form-group"><label>Seller Email</label><input id="pfSellerEmail" class="input" value="${esc(p.seller_email)}" /></div>
          <div class="form-group"><label>Referral Source</label><input id="pfReferral" class="input" value="${esc(p.referral_source)}" /></div>
          <div class="form-group"><label>Assigned Deal Owner</label>
            <select id="pfOwner" class="input-select">
              <option value="">Unassigned</option>
              ${state.meta.teamMembers.map((tm) => `<option value="${esc(tm.id)}" ${tm.id === p.assigned_member_id ? 'selected' : ''}>${esc(tm.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group"><label>Foreclosure Auction Date</label><input id="pfForeclosureDate" type="date" class="input" value="${esc(p.foreclosure_date || '')}" /></div>
          <div class="form-group"><label>Expected Closing Date</label><input id="pfExpectedClosing" type="date" class="input" value="${esc(p.expected_closing_date || '')}" /></div>
          <div class="form-group"><label>Lender / Servicer Name</label><input id="pfLenderName" class="input" value="${esc(p.lender_name)}" /></div>
          <div class="form-group"><label>Assigned Lender Representative</label><input id="pfLenderRep" class="input" value="${esc(p.lender_rep_name)}" /></div>
          <div class="form-group"><label>Lender Rep Contact</label><input id="pfLenderContact" class="input" value="${esc(p.lender_rep_contact)}" /></div>
          <div class="form-group"><label>Loan Number</label><input id="pfLoanNumber" class="input" value="${esc(p.loan_number)}" /></div>
          <div class="form-group"><label>Estimated Property Value ($)</label><input id="pfValue" type="number" class="input" value="${esc(p.estimated_value ?? '')}" /></div>
          <div class="form-group"><label>Estimated Repairs ($)</label><input id="pfRepairs" type="number" class="input" value="${esc(p.estimated_repairs ?? '')}" /></div>
          <div class="form-group"><label>Mortgage Balance ($)</label><input id="pfBalance" type="number" class="input" value="${esc(p.mortgage_balance ?? '')}" /></div>
          <div class="form-group"><label>Title Company</label><input id="pfTitleCo" class="input" value="${esc(p.title_company)}" /></div>
          <div class="form-group"><label>MLS Number</label><input id="pfMls" class="input" value="${esc(p.mls_number)}" /></div>
          <div class="form-group"><label>Approval Expiration Date</label><input id="pfApprovalExp" type="date" class="input" value="${esc(p.approval_expiration_date || '')}" /></div>
          <div class="form-group"><label>GHL Opportunity ID</label><input id="pfGhlOpp" class="input" value="${esc(p.ghl_opportunity_id || '')}" placeholder="Optional GoHighLevel ID" /></div>
          <div class="form-group"><label>Deal Status</label>
            <select id="pfStatus" class="input-select">
              <option value="active" ${p.status === 'active' ? 'selected' : ''}>Active</option>
              <option value="closed" ${p.status === 'closed' ? 'selected' : ''}>Closed / Funded</option>
              <option value="cancelled" ${p.status === 'cancelled' ? 'selected' : ''}>Cancelled / Dead</option>
            </select>
          </div>
          <div class="form-group full"><label>Foreclosure Notes</label><textarea id="pfForeclosureNotes" class="textarea">${esc(p.foreclosure_notes)}</textarea></div>
        </div>
      </div>
    </div>
  `;

  document.getElementById('savePropertyInfoBtn').onclick = async () => {
    try {
      await api(`/api/properties/${p.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          address: document.getElementById('pfAddress').value,
          city: document.getElementById('pfCity').value,
          state: document.getElementById('pfState').value,
          zip: document.getElementById('pfZip').value,
          sellerName: document.getElementById('pfSellerName').value,
          sellerPhone: document.getElementById('pfSellerPhone').value,
          sellerEmail: document.getElementById('pfSellerEmail').value,
          referralSource: document.getElementById('pfReferral').value,
          assignedMemberId: document.getElementById('pfOwner').value || null,
          foreclosureDate: document.getElementById('pfForeclosureDate').value || null,
          expectedClosingDate: document.getElementById('pfExpectedClosing').value || null,
          lenderName: document.getElementById('pfLenderName').value,
          lenderRepName: document.getElementById('pfLenderRep').value,
          lenderRepContact: document.getElementById('pfLenderContact').value,
          loanNumber: document.getElementById('pfLoanNumber').value,
          estimatedValue: document.getElementById('pfValue').value,
          estimatedRepairs: document.getElementById('pfRepairs').value,
          mortgageBalance: document.getElementById('pfBalance').value,
          titleCompany: document.getElementById('pfTitleCo').value,
          mlsNumber: document.getElementById('pfMls').value,
          approvalExpirationDate: document.getElementById('pfApprovalExp').value || null,
          ghlOpportunityId: document.getElementById('pfGhlOpp').value || null,
          status: document.getElementById('pfStatus').value,
          foreclosureNotes: document.getElementById('pfForeclosureNotes').value
        })
      });
      showToast('Property details saved');
      await renderPropertyDetail(p.id);
    } catch (err) {
      showToast(err.message, true);
    }
  };
  crmUi.appendPropertyContactsAndSubmissionsPanel(container, data);
}

function renderPropertyDocumentsTab(container, data) {
  const p = data.property;
  const accessMap = Object.fromEntries(state.meta.accessLevels.map((a) => [a.id, a.label]));

  container.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <div class="card-title-group">
            <div class="card-title-icon">${fi('cloud-upload')}</div>
            <h3 class="card-title">Upload Document or Photo</h3>
          </div>
        </div>
        <div class="card-body">
          <form id="docUploadForm" class="form-grid">
            <div class="form-group full">
              <label>Select File (Contract, Photo, Repair Estimate, Inspection, Lender Approval, etc.)</label>
              <input id="docFileInput" type="file" class="input" required />
            </div>
            <div class="form-group">
              <label>Document Title</label>
              <input id="docTitleInput" class="input" placeholder="e.g. Executed Purchase Contract" />
            </div>
            <div class="form-group">
              <label>Category</label>
              <select id="docCategorySelect" class="input-select">
                ${state.meta.documentCategories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label>Associated Stage</label>
              <select id="docStageSelect" class="input-select">
                ${state.meta.stages.map((st) => `<option value="${st.id}" ${st.id === p.current_stage_id ? 'selected' : ''}>Stage ${st.id}: ${esc(st.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label>Access Restriction</label>
              <select id="docAccessSelect" class="input-select">
                ${state.meta.accessLevels.map((a) => `<option value="${esc(a.id)}">${esc(a.label)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group full">
              <label>Notes</label>
              <input id="docNotesInput" class="input" placeholder="Optional description..." />
            </div>
            <div class="form-group full">
              <button type="submit" class="btn btn-primary">${fi('cloud-upload')} Upload to Property File</button>
            </div>
          </form>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title-group">
            <div class="card-title-icon">${fi('folder', true)}</div>
            <h3 class="card-title">Property Documents &amp; Photos</h3>
          </div>
          <span class="badge badge-neutral">${data.documents.length} files</span>
        </div>
        <div class="card-body">
          ${data.documents.length === 0 ? '<p style="color:var(--text-muted);margin:0;">No documents uploaded yet for this property.</p>' : `
            <div class="checklist-list">
              ${data.documents.map((doc) => `
                <div class="checklist-row">
                  <div>
                    <div class="checklist-title">${fi('document')} ${esc(doc.title)}</div>
                    <div style="font-size:12px;color:var(--text-muted);margin-top:4px;display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
                      <span class="badge badge-neutral">${esc(doc.category)}</span>
                      <span class="badge ${doc.access_level === 'all' ? 'badge-success' : 'badge-warning'}">${fi(doc.access_level === 'all' ? 'unlock' : 'lock')} ${esc(accessMap[doc.access_level] || doc.access_level)}</span>
                      <span>Stage ${doc.stage_id || '-'} · ${esc(doc.uploaded_by_name)}</span>
                    </div>
                  </div>
                  <div style="display:flex;gap:6px;align-items:center;">
                    ${doc.canAccess
                      ? `<button class="btn btn-secondary btn-sm" data-preview-doc="${esc(doc.id)}">${fi('eye')} Preview</button>
                         <a class="btn btn-secondary btn-sm" href="${esc(doc.downloadUrl)}" target="_blank">${fi('download')}</a>
                         <button class="btn btn-secondary btn-sm" data-edit-doc="${esc(doc.id)}">${fi('pencil')}</button>
                         <button class="btn btn-danger btn-sm" data-del-doc="${esc(doc.id)}">${fi('trash')}</button>`
                      : `<span class="badge badge-danger">${fi('lock')} Restricted</span>`}
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        </div>
      </div>
    </div>
  `;

  document.getElementById('docUploadForm').onsubmit = async (e) => {
    e.preventDefault();
    const file = document.getElementById('docFileInput').files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    fd.append('title', document.getElementById('docTitleInput').value || file.name);
    fd.append('category', document.getElementById('docCategorySelect').value);
    fd.append('stageId', document.getElementById('docStageSelect').value);
    fd.append('accessLevel', document.getElementById('docAccessSelect').value);
    fd.append('notes', document.getElementById('docNotesInput').value);

    try {
      await api(`/api/properties/${p.id}/documents`, { method: 'POST', body: fd });
      showToast('Document uploaded to property file');
      await renderPropertyDetail(p.id);
    } catch (err) {
      showToast(err.message, true);
    }
  };

  container.querySelectorAll('[data-preview-doc]').forEach((btn) => {
    btn.onclick = () => {
      const doc = data.documents.find((d) => d.id === btn.dataset.previewDoc);
      if (!doc) return;
      const isImage = doc.mime_type?.startsWith('image/');
      const previewHtml = isImage
        ? `<img src="${esc(doc.downloadUrl)}" alt="${esc(doc.title)}" style="max-width:100%;max-height:65vh;border-radius:10px;display:block;margin:0 auto;" />`
        : `<iframe src="${esc(doc.downloadUrl)}" style="width:100%;height:65vh;border:1px solid var(--border);border-radius:10px;"></iframe>`;
      openModal(
        `${doc.title} (${doc.original_filename})`,
        `${previewHtml}${doc.notes ? `<p style="margin:12px 0 0;color:var(--text-muted);font-size:13px;">Notes: ${esc(doc.notes)}</p>` : ''}`,
        `<a class="btn btn-secondary" href="${esc(doc.downloadUrl)}" target="_blank">${fi('download')} Open / Download</a><button class="btn btn-primary" id="closePreviewBtn">Close</button>`,
        true
      );
      document.getElementById('closePreviewBtn').onclick = closeModal;
    };
  });

  container.querySelectorAll('[data-edit-doc]').forEach((btn) => {
    btn.onclick = () => {
      const doc = data.documents.find((d) => d.id === btn.dataset.editDoc);
      if (!doc) return;
      openModal(
        'Edit Document Metadata & Access',
        `
          <div class="form-grid">
            <div class="form-group full"><label>Title</label><input id="edDocTitle" class="input" value="${esc(doc.title)}" /></div>
            <div class="form-group"><label>Category</label>
              <select id="edDocCat" class="input-select">
                ${state.meta.documentCategories.map((c) => `<option value="${esc(c)}" ${c === doc.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group"><label>Access Restriction</label>
              <select id="edDocAccess" class="input-select">
                ${state.meta.accessLevels.map((a) => `<option value="${esc(a.id)}" ${a.id === doc.access_level ? 'selected' : ''}>${esc(a.label)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group full"><label>Notes</label><textarea id="edDocNotes" class="textarea">${esc(doc.notes || '')}</textarea></div>
          </div>
        `,
        `<button class="btn btn-secondary" id="edDocCancel">Cancel</button><button class="btn btn-primary" id="edDocSave">Save</button>`
      );
      document.getElementById('edDocCancel').onclick = closeModal;
      document.getElementById('edDocSave').onclick = async () => {
        try {
          await api(`/api/documents/${doc.id}`, {
            method: 'PATCH',
            body: JSON.stringify({
              title: document.getElementById('edDocTitle').value,
              category: document.getElementById('edDocCat').value,
              accessLevel: document.getElementById('edDocAccess').value,
              notes: document.getElementById('edDocNotes').value
            })
          });
          closeModal();
          showToast('Document updated');
          await renderPropertyDetail(p.id);
        } catch (err) {
          showToast(err.message, true);
        }
      };
    };
  });

  container.querySelectorAll('[data-del-doc]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/documents/${btn.dataset.delDoc}`, { method: 'DELETE' });
        showToast('Document deleted');
        await renderPropertyDetail(p.id);
      } catch (err) {
        showToast(err.message, true);
      }
    };
  });
  crmUi.enhancePropertyDocumentsContainer(container, data);
}

function renderPropertyHistoryTab(container, data) {
  const p = data.property;
  container.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <div class="card-title-group">
            <div class="card-title-icon">${fi('comment-alt')}</div>
            <h3 class="card-title">Log Note, Communication or Lender Update</h3>
          </div>
        </div>
        <div class="card-body">
          <form id="addActivityForm" class="form-grid">
            <div class="form-group">
              <label>Entry Type</label>
              <select id="actType" class="input-select">
                <option value="lender_update">Lender Update</option>
                <option value="communication">Seller / Title Communication</option>
                <option value="note">Internal Property Note</option>
              </select>
            </div>
            <div class="form-group">
              <label>Stage Context</label>
              <select id="actStage" class="input-select">
                ${state.meta.stages.map((st) => `<option value="${st.id}" ${st.id === p.current_stage_id ? 'selected' : ''}>Stage ${st.id}: ${esc(st.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group full">
              <label>Summary / Subject</label>
              <input id="actTitle" class="input" placeholder="e.g. Spoke with lender representative regarding BPO status" required />
            </div>
            <div class="form-group full">
              <label>Details</label>
              <textarea id="actBody" class="textarea" placeholder="Record call outcome, counteroffer details, or next steps..."></textarea>
            </div>
            <div class="form-group full">
              <button type="submit" class="btn btn-primary">${fi('check')} Save to Property History</button>
            </div>
          </form>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title-group">
            <div class="card-title-icon">${fi('time-past')}</div>
            <h3 class="card-title">Complete Property Audit History</h3>
          </div>
        </div>
        <div class="card-body" style="max-height:540px;overflow-y:auto;">
          <div class="timeline">
            ${data.activities.map((a) => `
              <div class="timeline-item">
                <div style="display:flex;justify-content:space-between;gap:8px;">
                  <strong>${esc(a.title)}</strong>
                  <span class="badge badge-purple">${esc(a.activity_type)}</span>
                </div>
                ${a.body ? `<div style="margin-top:4px;font-size:13px;">${esc(a.body)}</div>` : ''}
                <div style="margin-top:5px;font-size:11.5px;color:var(--text-muted);">
                  ${esc(a.author_name)} · ${esc(fmtDateTime(a.created_at))}${a.stage_name ? ` · Stage ${a.stage_id}: ${esc(a.stage_name)}` : ''}
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    </div>
  `;

  document.getElementById('addActivityForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(`/api/properties/${p.id}/activities`, {
        method: 'POST',
        body: JSON.stringify({
          activityType: document.getElementById('actType').value,
          stageId: Number(document.getElementById('actStage').value),
          title: document.getElementById('actTitle').value,
          body: document.getElementById('actBody').value
        })
      });
      showToast('Added to property history');
      await renderPropertyDetail(p.id);
    } catch (err) {
      showToast(err.message, true);
    }
  };
  crmUi.appendPropertyFieldAuditLog(container, data);
}

function renderPropertyRemindersTab(container, data) {
  const p = data.property;
  const defaultDue = new Date(Date.now() + 86400000).toISOString().slice(0, 16);

  container.innerHTML = `
    <div class="grid-2" style="margin-bottom:18px;">
      <div class="card">
        <div class="card-header">
          <div class="card-title-group">
            <div class="card-title-icon">${fi('bell', true)}</div>
            <h3 class="card-title">Schedule Follow-Up Reminder</h3>
          </div>
        </div>
        <div class="card-body">
          <form id="addReminderForm" class="form-grid">
            <div class="form-group full">
              <label>Follow-Up Action</label>
              <input id="remTitle" class="input" placeholder="e.g. Call lender negotiator for appraisal value update" required />
            </div>
            <div class="form-group">
              <label>Reminder Type</label>
              <select id="remType" class="input-select">
                <option value="Lender Follow-Up">Lender Follow-Up</option>
                <option value="Appraisal / BPO">Appraisal / BPO</option>
                <option value="Seller Follow-Up">Seller Follow-Up</option>
                <option value="Document Request">Document Request</option>
                <option value="Title / Closing">Title / Closing</option>
              </select>
            </div>
            <div class="form-group">
              <label>Assigned Team Member</label>
              <select id="remAssignee" class="input-select">
                ${state.meta.teamMembers.map((tm) => `<option value="${esc(tm.id)}" ${tm.id === (p.assigned_member_id || state.user?.id) ? 'selected' : ''}>${esc(tm.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label>Due Date &amp; Time</label>
              <input id="remDueAt" type="datetime-local" class="input" value="${esc(defaultDue)}" required />
            </div>
            <div class="form-group">
              <label>Alert Lead Time (minutes before)</label>
              <input id="remBefore" type="number" class="input" value="60" />
            </div>
            <div class="form-group full">
              <label>Notes</label>
              <input id="remNotes" class="input" placeholder="Loan #, questions to ask..." />
            </div>
            <div class="form-group full">
              <button type="submit" class="btn btn-primary">${fi('calendar-clock')} Schedule Automatic Reminder</button>
            </div>
          </form>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title-group">
            <div class="card-title-icon">${fi('calendar-clock')}</div>
            <h3 class="card-title">Property Follow-Up Reminders</h3>
          </div>
        </div>
        <div class="card-body">
          ${data.reminders.length === 0 ? '<p style="color:var(--text-muted);margin:0;">No reminders scheduled for this property.</p>' : `
            <div class="checklist-list">
              ${data.reminders.map((r) => `
                <div class="checklist-row ${r.status === 'completed' ? 'completed' : ''} ${r.isOverdue ? 'overdue' : ''}">
                  <div>
                    <div class="checklist-title">${esc(r.title)}</div>
                    <div style="font-size:12px;color:var(--text-muted);margin-top:4px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                      <span class="badge ${r.isOverdue ? 'badge-danger' : 'badge-info'}">${esc(r.reminder_type)}</span>
                      <span>Due: ${esc(fmtDateTime(r.due_at))} · ${esc(r.assigned_to_name || 'Unassigned')}</span>
                    </div>
                  </div>
                  <div style="display:flex;gap:6px;">
                    ${r.status === 'pending'
                      ? `<button class="btn btn-success btn-sm" data-complete-rem="${esc(r.id)}">${fi('check')} Done</button>`
                      : `<span class="badge badge-success">${fi('check-circle')} Completed</span>`}
                    <button class="btn btn-danger btn-sm" data-del-rem="${esc(r.id)}">${fi('trash')}</button>
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">Foreclosure Date &amp; Verified Postponement Log</h3>
          <div style="font-size:12.5px;color:var(--text-muted);margin-top:4px;">Current Auction Date: <strong>${esc(p.foreclosure_date || 'Not Set')}</strong> · ${foreclosureBadgeHtml(p.foreclosure)}</div>
        </div>
        <button class="btn btn-primary btn-sm" id="tabRecordPostponementBtn">${fi('plus')} Record Verified Postponement</button>
      </div>
      <div class="card-body">
        ${data.postponements.length === 0 ? '<p style="color:var(--text-muted);margin:0;">No verified postponements recorded yet.</p>' : `
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>Previous Date</th><th>New Verified Date</th><th>Verified By</th><th>Verification Source</th><th>Confirmation #</th><th>Recorded By</th></tr>
              </thead>
              <tbody>
                ${data.postponements.map((pp) => `
                  <tr>
                    <td>${esc(pp.previous_date || 'Unset')}</td>
                    <td><strong>${esc(pp.new_date)}</strong></td>
                    <td>${esc(pp.verified_by)}</td>
                    <td>${esc(pp.verification_source)}</td>
                    <td>${esc(pp.confirmation_number || '—')}</td>
                    <td>${esc(pp.recorded_by_name)}<br><span style="font-size:11px;color:var(--text-muted);">${esc(fmtDateTime(pp.created_at))}</span></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </div>
    </div>
  `;

  document.getElementById('tabRecordPostponementBtn').onclick = () => openPostponementModal(p);

  document.getElementById('addReminderForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(`/api/properties/${p.id}/reminders`, {
        method: 'POST',
        body: JSON.stringify({
          title: document.getElementById('remTitle').value,
          reminderType: document.getElementById('remType').value,
          assignedToId: document.getElementById('remAssignee').value || null,
          dueAt: new Date(document.getElementById('remDueAt').value).toISOString(),
          remindBeforeMinutes: Number(document.getElementById('remBefore').value || 60),
          notes: document.getElementById('remNotes').value
        })
      });
      showToast('Follow-up reminder scheduled');
      await renderPropertyDetail(p.id);
    } catch (err) {
      showToast(err.message, true);
    }
  };

  container.querySelectorAll('[data-complete-rem]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/reminders/${btn.dataset.completeRem}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'completed' })
        });
        showToast('Reminder marked completed');
        await renderPropertyDetail(p.id);
      } catch (err) {
        showToast(err.message, true);
      }
    };
  });

  container.querySelectorAll('[data-del-rem]').forEach((btn) => {
    btn.onclick = async () => {
      await api(`/api/reminders/${btn.dataset.delRem}`, { method: 'DELETE' });
      showToast('Reminder deleted');
      await renderPropertyDetail(p.id);
    };
  });
}

function openPostponementModal(property) {
  openModal(
    `Record Verified Foreclosure Postponement — ${property.address}`,
    `
      <div class="form-grid">
        <div class="form-group">
          <label>Current Foreclosure Date</label>
          <input class="input" value="${esc(property.foreclosure_date || 'Not Set')}" disabled />
        </div>
        <div class="form-group">
          <label>New Postponed Date *</label>
          <input id="ppNewDate" type="date" class="input" required />
        </div>
        <div class="form-group">
          <label>Verified By (Person / Attorney / Lender) *</label>
          <input id="ppVerifiedBy" class="input" placeholder="e.g. Loss Mitigation Rep" required />
        </div>
        <div class="form-group">
          <label>Verification Source *</label>
          <input id="ppSource" class="input" placeholder="e.g. Written Lender Portal Notice + County Docket" required />
        </div>
        <div class="form-group">
          <label>Confirmation / Docket Reference #</label>
          <input id="ppConfNum" class="input" placeholder="e.g. PP-2026-9941" />
        </div>
        <div class="form-group full">
          <label>Verification Notes</label>
          <textarea id="ppNotes" class="textarea" placeholder="Details of verified postponement..."></textarea>
        </div>
      </div>
    `,
    `<button class="btn btn-secondary" id="ppCancelBtn">Cancel</button><button class="btn btn-primary" id="ppSaveBtn">${fi('shield-check')} Record Verified Postponement</button>`
  );
  document.getElementById('ppCancelBtn').onclick = closeModal;
  document.getElementById('ppSaveBtn').onclick = async () => {
    try {
      await api(`/api/properties/${property.id}/foreclosure/postponement`, {
        method: 'POST',
        body: JSON.stringify({
          newDate: document.getElementById('ppNewDate').value,
          verifiedBy: document.getElementById('ppVerifiedBy').value,
          verificationSource: document.getElementById('ppSource').value,
          confirmationNumber: document.getElementById('ppConfNum').value,
          notes: document.getElementById('ppNotes').value
        })
      });
      closeModal();
      showToast('Verified postponement recorded and foreclosure date updated');
      if (state.view === 'property') await renderPropertyDetail(property.id);
      else await renderDashboard();
    } catch (err) {
      showToast(err.message, true);
    }
  };
}

/* ---------------- TEMPLATE MANAGER ---------------- */
async function renderTemplates() {
  const pipelines = state.meta?.pipelines || [];
  const activePipeline = pipelines.find((p) => p.id === state.selectedTemplatePipelineId) || pipelines[0];
  if (activePipeline) state.selectedTemplatePipelineId = activePipeline.id;

  const { stages } = await api(`/api/templates?pipelineId=${encodeURIComponent(state.selectedTemplatePipelineId)}`);
  const activeStage = stages.find((s) => s.id === state.selectedTemplateStageId) || stages[0];
  if (activeStage) state.selectedTemplateStageId = activeStage.id;
  const el = document.getElementById('viewContent');

  el.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:14px;flex-wrap:wrap;">
      <div style="display:flex;align-items:center;gap:10px;">
        <label style="font-weight:600;font-size:13px;">Pipeline:</label>
        <select id="tplPipelineSelect" class="input-select" style="width:240px;">
          ${pipelines.map((pip) => `<option value="${esc(pip.id)}" ${pip.id === state.selectedTemplatePipelineId ? 'selected' : ''}>${esc(pip.name)}</option>`).join('')}
        </select>
      </div>
      <div style="font-size:12.5px;color:var(--text-muted);">${stages.length} stages in this pipeline</div>
    </div>

    <div style="background:var(--primary-soft);border:1px solid #dcd3ff;border-radius:12px;padding:13px 16px;margin-bottom:16px;font-size:13px;display:flex;align-items:center;gap:10px;">
      <span style="color:var(--primary);font-size:17px;">${fi('shield-check')}</span>
      <div><strong>Safe Template Versioning:</strong> Editing a stage's standard checklist template applies to <strong>new properties only</strong> by default—existing deals remain untouched unless you check <em>"Also apply to existing active deals"</em> or click <em>"Push Missing Items to Existing Deals"</em>.</div>
    </div>

    <div class="stage-split">
      <div class="stage-rail">
        ${stages.map((st, idx) => `
          <button class="stage-rail-btn ${st.id === activeStage?.id ? 'selected' : ''}" data-tpl-stage="${st.id}">
            <div style="font-weight:700;font-size:12.5px;">${idx + 1}. ${esc(st.name)}</div>
            <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">${st.items.length} standard tasks</div>
          </button>
        `).join('')}
      </div>

      ${activeStage ? `
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">${esc(activeStage.name)} Template</h3>
            <div style="font-size:12.5px;color:var(--text-muted);">${esc(activeStage.description)}</div>
          </div>
          <button class="btn btn-secondary btn-sm" id="syncExistingDealsBtn">${fi('refresh')} Push Missing Items to Existing Deals</button>
        </div>
        <div class="card-body">
          <div class="checklist-list" style="margin-bottom:16px;">
            ${activeStage.items.map((item, idx) => `
              <div class="checklist-row">
                <div>
                  <div class="checklist-title">${idx + 1}. ${esc(item.title)}</div>
                  <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">
                    Default Assignee: ${esc(item.default_assignee_name || 'None')}
                    ${item.default_due_offset_days != null ? ` · Due +${item.default_due_offset_days}d` : ''}
                  </div>
                </div>
                <div style="display:flex;gap:6px;">
                  <button class="btn btn-secondary btn-sm" data-edit-tpl="${esc(item.id)}">${fi('pencil')} Edit</button>
                  <button class="btn btn-danger btn-sm" data-del-tpl="${esc(item.id)}">${fi('trash')} Remove</button>
                </div>
              </div>
            `).join('')}
          </div>

          <form id="addTemplateItemForm" style="border-top:1px solid var(--border);padding-top:14px;">
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
              <input id="tplNewTitle" class="input" style="flex:2;min-width:220px;" placeholder="New standard checklist item for ${esc(activeStage.name)}..." required />
              <select id="tplNewAssignee" class="input-select" style="width:170px;">
                <option value="">Default assignee...</option>
                ${state.meta.teamMembers.map((tm) => `<option value="${esc(tm.id)}">${esc(tm.name)}</option>`).join('')}
              </select>
              <button type="submit" class="btn btn-primary">${fi('plus')} Add to Template</button>
            </div>
            <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--text-muted);cursor:pointer;">
              <input type="checkbox" id="tplApplyExisting" />
              Also add this item to existing active deals (leave unchecked to affect new deals only)
            </label>
          </form>
        </div>
      </div>
      ` : '<div class="card"><div class="card-body">No stages in this pipeline yet.</div></div>'}
    </div>
  `;

  document.getElementById('tplPipelineSelect').onchange = (e) => {
    state.selectedTemplatePipelineId = e.target.value;
    state.selectedTemplateStageId = null;
    renderTemplates();
  };

  el.querySelectorAll('[data-tpl-stage]').forEach((btn) => {
    btn.onclick = () => {
      state.selectedTemplateStageId = Number(btn.dataset.tplStage);
      renderTemplates();
    };
  });

  if (!activeStage) return;

  document.getElementById('addTemplateItemForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await api(`/api/templates/${activeStage.id}/items`, {
        method: 'POST',
        body: JSON.stringify({
          title: document.getElementById('tplNewTitle').value,
          defaultAssigneeId: document.getElementById('tplNewAssignee').value || null,
          applyToExistingDeals: document.getElementById('tplApplyExisting').checked
        })
      });
      showToast(`Added template item${res.updatedDealsCount ? ` and pushed to ${res.updatedDealsCount} existing deal(s)` : ' (new deals only)'}`);
      await renderTemplates();
    } catch (err) {
      showToast(err.message, true);
    }
  };

  document.getElementById('syncExistingDealsBtn').onclick = async () => {
    try {
      const res = await api(`/api/templates/${activeStage.id}/sync-existing`, { method: 'POST', body: '{}' });
      showToast(`Synced Stage ${activeStage.id} template across ${res.syncedDeals} active deal(s) (${res.addedItems} item(s) added)`);
    } catch (err) {
      showToast(err.message, true);
    }
  };

  el.querySelectorAll('[data-del-tpl]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/templates/items/${btn.dataset.delTpl}?applyToExistingDeals=false`, { method: 'DELETE' });
        showToast('Removed from standard template (existing deals untouched)');
        await renderTemplates();
      } catch (err) {
        showToast(err.message, true);
      }
    };
  });

  el.querySelectorAll('[data-edit-tpl]').forEach((btn) => {
    btn.onclick = () => {
      const item = activeStage.items.find((i) => i.id === btn.dataset.editTpl);
      if (!item) return;
      openModal(
        'Edit Standard Template Item',
        `
          <div class="form-grid">
            <div class="form-group full">
              <label>Task Title</label>
              <input id="editTplTitle" class="input" value="${esc(item.title)}" />
            </div>
            <div class="form-group full">
              <label>Default Assignee</label>
              <select id="editTplAssignee" class="input-select">
                <option value="">None</option>
                ${state.meta.teamMembers.map((tm) => `<option value="${esc(tm.id)}" ${tm.id === item.default_assignee_id ? 'selected' : ''}>${esc(tm.name)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group full">
              <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
                <input type="checkbox" id="editTplApplyExisting" />
                Also update uncompleted items on existing active deals
              </label>
            </div>
          </div>
        `,
        `<button class="btn btn-secondary" id="cancelEditTpl">Cancel</button><button class="btn btn-primary" id="saveEditTpl">Save Template</button>`
      );
      document.getElementById('cancelEditTpl').onclick = closeModal;
      document.getElementById('saveEditTpl').onclick = async () => {
        try {
          await api(`/api/templates/items/${item.id}`, {
            method: 'PUT',
            body: JSON.stringify({
              title: document.getElementById('editTplTitle').value,
              defaultAssigneeId: document.getElementById('editTplAssignee').value || null,
              applyToExistingDeals: document.getElementById('editTplApplyExisting').checked
            })
          });
          closeModal();
          showToast('Template updated');
          await renderTemplates();
        } catch (err) {
          showToast(err.message, true);
        }
      };
    };
  });
}

/* ---------------- TEAM ACCOUNTABILITY, USER MANAGEMENT & REMINDERS ---------------- */
async function renderAccountability() {
  const [data, usersRes] = await Promise.all([api('/api/dashboard'), api('/api/users')]);
  updateTopAlertBell(data);
  const isAdmin = state.user?.role === 'Admin';
  const el = document.getElementById('viewContent');

  el.innerHTML = `
    <div class="card" style="margin-bottom:18px;">
      <div class="card-header">
        <div class="card-title-group">
          <div class="card-title-icon">${fi('users', true)}</div>
          <h2 class="card-title">Team Accountability Matrix</h2>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <span class="badge badge-purple">${data.teamAccountability.length} team members</span>
          ${isAdmin ? `<button class="btn btn-primary btn-sm" id="addTeamMemberBtn">${fi('user-add')} Add Team Member</button>` : ''}
        </div>
      </div>
      <div class="card-body">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Team Member</th>
                <th>Role &amp; Status</th>
                <th>Assigned</th>
                <th>Completed</th>
                <th>Pending</th>
                <th>Overdue</th>
                <th>Reminders</th>
                <th>Rate</th>
                ${isAdmin ? '<th>Manage</th>' : ''}
              </tr>
            </thead>
            <tbody>
              ${data.teamAccountability.map((tm) => {
                const usr = usersRes.users.find((u) => u.id === tm.id) || tm;
                return `
                  <tr>
                    <td><strong>${esc(tm.name)}</strong><br><span style="font-size:12px;color:var(--text-muted);">${esc(usr.email || '')} · ${esc(tm.title)}</span></td>
                    <td>
                      <span class="badge badge-neutral">${esc(tm.role)}</span>
                      ${usr.is_active ? '' : '<span class="badge badge-danger" style="margin-left:4px;">Inactive</span>'}
                    </td>
                    <td>${tm.totalAssigned}</td>
                    <td><span class="badge badge-success">${fi('check-circle')} ${tm.completed}</span></td>
                    <td>${tm.pending}</td>
                    <td>${tm.overdue > 0 ? `<span class="badge badge-danger">${fi('clock')} ${tm.overdue} overdue</span>` : `<span class="badge badge-success">${fi('check')} 0</span>`}</td>
                    <td>${tm.openReminders}</td>
                    <td><strong>${tm.completionRate}%</strong></td>
                    ${isAdmin ? `<td><button class="btn btn-secondary btn-sm" data-edit-user="${esc(tm.id)}">${fi('pencil')} Edit</button></td>` : ''}
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div class="card-title-group">
          <div class="card-title-icon">${fi('bell', true)}</div>
          <h2 class="card-title">Active Follow-Up Reminders Queue</h2>
        </div>
        <span class="badge badge-warning">${fi('clock')} ${data.pendingReminders.length} pending</span>
      </div>
      <div class="card-body">
        ${data.pendingReminders.length === 0 ? '<p style="color:var(--text-muted);margin:0;">No pending reminders.</p>' : `
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>Follow-Up</th><th>Property</th><th>Type</th><th>Assigned To</th><th>Due At</th><th>Actions</th></tr>
              </thead>
              <tbody>
                ${data.pendingReminders.map((r) => `
                  <tr>
                    <td><strong>${esc(r.title)}</strong>${r.notes ? `<br><span style="font-size:12px;color:var(--text-muted);">${esc(r.notes)}</span>` : ''}</td>
                    <td><a href="#" data-jump-prop="${esc(r.property_id)}">${esc(r.property_address)}</a></td>
                    <td><span class="badge badge-info">${esc(r.reminder_type)}</span></td>
                    <td>${esc(r.assigned_to_name || 'Unassigned')}</td>
                    <td>${r.isOverdue ? `<span class="badge badge-danger">${fi('alarm-exclamation')} Overdue · ${esc(fmtDateTime(r.due_at))}</span>` : esc(fmtDateTime(r.due_at))}</td>
                    <td style="display:flex;gap:6px;">
                      <button class="btn btn-success btn-sm" data-done-rem="${esc(r.id)}">${fi('check')} Complete</button>
                      <button class="btn btn-secondary btn-sm" data-snooze-rem="${esc(r.id)}">${fi('clock')} +1 Day</button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </div>
    </div>
  `;

  if (document.getElementById('addTeamMemberBtn')) {
    document.getElementById('addTeamMemberBtn').onclick = () => openAddUserModal();
  }

  el.querySelectorAll('[data-edit-user]').forEach((btn) => {
    btn.onclick = () => {
      const usr = usersRes.users.find((u) => u.id === btn.dataset.editUser);
      if (usr) openEditUserModal(usr);
    };
  });

  el.querySelectorAll('[data-jump-prop]').forEach((a) => {
    a.onclick = (e) => {
      e.preventDefault();
      state.selectedPropertyTab = 'reminders';
      navigate('property', { propertyId: a.dataset.jumpProp });
    };
  });

  el.querySelectorAll('[data-done-rem]').forEach((btn) => {
    btn.onclick = async () => {
      await api(`/api/reminders/${btn.dataset.doneRem}`, { method: 'PATCH', body: JSON.stringify({ status: 'completed' }) });
      showToast('Reminder completed');
      await renderAccountability();
    };
  });

  el.querySelectorAll('[data-snooze-rem]').forEach((btn) => {
    btn.onclick = async () => {
      const next = new Date(Date.now() + 86400000).toISOString();
      await api(`/api/reminders/${btn.dataset.snoozeRem}`, { method: 'PATCH', body: JSON.stringify({ dueAt: next }) });
      showToast('Snoozed reminder +24 hours');
      await renderAccountability();
    };
  });
}

function openAddUserModal() {
  openModal(
    'Add Team Member Account',
    `
      <div class="form-grid">
        <div class="form-group"><label>Full Name *</label><input id="nuName" class="input" required /></div>
        <div class="form-group"><label>Email *</label><input id="nuEmail" type="email" class="input" required /></div>
        <div class="form-group"><label>Role *</label>
          <select id="nuRole" class="input-select">
            ${state.meta.teamRoles.map((r) => `<option value="${esc(r)}">${esc(r)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group"><label>Job Title</label><input id="nuTitle" class="input" placeholder="e.g. Acquisitions Specialist" /></div>
        <div class="form-group"><label>Phone</label><input id="nuPhone" class="input" /></div>
        <div class="form-group"><label>Initial Password (min 6 chars) *</label>
          <div class="password-wrap">
            <input id="nuPassword" type="password" class="input" required />
            <button type="button" class="pw-toggle-btn" data-toggle-pw="nuPassword" aria-label="Show password">${fi('eye')}</button>
          </div>
        </div>
      </div>
    `,
    `<button class="btn btn-secondary" id="nuCancel">Cancel</button><button class="btn btn-primary" id="nuSave">${fi('user-add')} Create Member</button>`
  );
  document.getElementById('nuCancel').onclick = closeModal;
  document.getElementById('nuSave').onclick = async () => {
    try {
      await api('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('nuName').value,
          email: document.getElementById('nuEmail').value,
          role: document.getElementById('nuRole').value,
          title: document.getElementById('nuTitle').value,
          phone: document.getElementById('nuPhone').value,
          password: document.getElementById('nuPassword').value
        })
      });
      closeModal();
      await loadMeta();
      showToast('Team member account created');
      await renderAccountability();
    } catch (err) {
      showToast(err.message, true);
    }
  };
}

function openEditUserModal(usr) {
  openModal(
    `Manage Team Member — ${usr.name}`,
    `
      <div class="form-grid">
        <div class="form-group"><label>Full Name</label><input id="euName" class="input" value="${esc(usr.name)}" /></div>
        <div class="form-group"><label>Role</label>
          <select id="euRole" class="input-select">
            ${state.meta.teamRoles.map((r) => `<option value="${esc(r)}" ${r === usr.role ? 'selected' : ''}>${esc(r)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group"><label>Job Title</label><input id="euTitle" class="input" value="${esc(usr.title || '')}" /></div>
        <div class="form-group"><label>Phone</label><input id="euPhone" class="input" value="${esc(usr.phone || '')}" /></div>
        <div class="form-group full"><label>Reset Password (leave blank to keep unchanged)</label>
          <div class="password-wrap">
            <input id="euNewPw" type="password" class="input" placeholder="Min 6 characters" />
            <button type="button" class="pw-toggle-btn" data-toggle-pw="euNewPw" aria-label="Show password">${fi('eye')}</button>
          </div>
        </div>
        <div class="form-group full">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="checkbox" id="euActive" ${usr.is_active ? 'checked' : ''} ${usr.id === state.user?.id ? 'disabled' : ''} />
            Account Active (uncheck to revoke login access)
          </label>
        </div>
      </div>
    `,
    `<button class="btn btn-secondary" id="euCancel">Cancel</button><button class="btn btn-primary" id="euSave">Save Changes</button>`
  );
  document.getElementById('euCancel').onclick = closeModal;
  document.getElementById('euSave').onclick = async () => {
    try {
      await api(`/api/users/${usr.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: document.getElementById('euName').value,
          role: document.getElementById('euRole').value,
          title: document.getElementById('euTitle').value,
          phone: document.getElementById('euPhone').value,
          newPassword: document.getElementById('euNewPw').value || undefined,
          isActive: document.getElementById('euActive').checked
        })
      });
      closeModal();
      await loadMeta();
      showToast('Team member updated');
      await renderAccountability();
    } catch (err) {
      showToast(err.message, true);
    }
  };
}

function openChangePasswordModal() {
  openModal(
    'Change Your Password',
    `
      <div class="form-grid">
        <div class="form-group full"><label>Current Password</label>
          <div class="password-wrap">
            <input id="cpCurrent" type="password" class="input" required />
            <button type="button" class="pw-toggle-btn" data-toggle-pw="cpCurrent" aria-label="Show password">${fi('eye')}</button>
          </div>
        </div>
        <div class="form-group full"><label>New Password (min 6 chars)</label>
          <div class="password-wrap">
            <input id="cpNew" type="password" class="input" required />
            <button type="button" class="pw-toggle-btn" data-toggle-pw="cpNew" aria-label="Show password">${fi('eye')}</button>
          </div>
        </div>
      </div>
    `,
    `<button class="btn btn-secondary" id="cpCancel">Cancel</button><button class="btn btn-primary" id="cpSave">Update Password</button>`
  );
  document.getElementById('cpCancel').onclick = closeModal;
  document.getElementById('cpSave').onclick = async () => {
    try {
      await api('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: document.getElementById('cpCurrent').value,
          newPassword: document.getElementById('cpNew').value
        })
      });
      closeModal();
      showToast('Password updated successfully');
    } catch (err) {
      showToast(err.message, true);
    }
  };
}

/* ---------------- GOHIGHLEVEL INTEGRATION VIEW ---------------- */
async function renderGhlView() {
  const { config, stages, logs } = await api('/api/ghl/config');
  const origin = window.location.origin;
  const isAdmin = state.user?.role === 'Admin';
  const el = document.getElementById('viewContent');

  el.innerHTML = `
    <div class="card" style="margin-bottom:18px;">
      <div class="card-header">
        <div class="card-title-group">
          <div class="card-title-icon">${fi('link-alt', true)}</div>
          <h2 class="card-title">GoHighLevel Native vs. Custom Integration Answer</h2>
        </div>
        <span class="badge badge-purple">Hybrid Architecture</span>
      </div>
      <div class="card-body" style="font-size:13.5px;">
        <p style="margin-top:0;">
          <strong>Can this be done natively in GoHighLevel alone?</strong> <strong>Partially, not completely.</strong> GoHighLevel natively provides the 12-stage Opportunity Pipeline, Custom Fields (foreclosure date, seller/lender info), Contacts, Notes, and Workflow Reminders—<strong>but GHL does not natively support stage-specific interactive checklists</strong> with completion progress (<em>"7 of 10 items completed"</em>), persistent cross-stage checklist state, per-property custom checklist items, or template updates that preserve existing deals.
        </p>
        <p style="margin-bottom:0;">
          <strong>Implemented Solution:</strong> Embed this app directly inside GoHighLevel as a <strong>Custom Menu Link</strong> (<code>${esc(origin)}/?ghl_embed=1&amp;locationId={{location.id}}&amp;opportunityId={{opportunity.id}}</code>) while keeping GHL as your communication &amp; workflow engine via the inbound webhook and two-way GHL API v2 sync below.
        </p>
      </div>
    </div>

    <div class="grid-2" style="margin-bottom:18px;">
      <div class="card">
        <div class="card-header">
          <div class="card-title-group">
            <div class="card-title-icon">${fi('settings')}</div>
            <h3 class="card-title">GHL API &amp; Webhook Configuration</h3>
          </div>
          ${isAdmin ? `<button class="btn btn-primary btn-sm" id="saveGhlConfigBtn">${fi('check')} Save GHL Settings</button>` : '<span class="badge badge-neutral">Admin only to edit</span>'}
        </div>
        <div class="card-body">
          <div class="form-grid">
            <div class="form-group full">
              <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
                <input type="checkbox" id="ghlEnabled" ${config.enabled ? 'checked' : ''} ${isAdmin ? '' : 'disabled'} />
                Enable Outbound Sync to GoHighLevel API v2
              </label>
            </div>
            <div class="form-group"><label>Location ID</label><input id="ghlLocationId" class="input" value="${esc(config.location_id)}" placeholder="e.g. loc_123456" ${isAdmin ? '' : 'disabled'} /></div>
            <div class="form-group"><label>Pipeline ID</label><input id="ghlPipelineId" class="input" value="${esc(config.pipeline_id)}" placeholder="e.g. pip_abcdef" ${isAdmin ? '' : 'disabled'} /></div>
            <div class="form-group full"><label>Private Integration Token / OAuth Key ${config.has_api_token ? '(Configured)' : ''}</label><input id="ghlApiToken" type="password" class="input" placeholder="Leave blank to keep existing token" ${isAdmin ? '' : 'disabled'} /></div>
            <div class="form-group full"><label>Inbound Webhook Secret (Header: x-ghl-secret)</label><input id="ghlSecret" class="input" value="${esc(config.webhook_secret)}" ${isAdmin ? '' : 'disabled'} /></div>
            <div class="form-group full">
              <label>Inbound GHL Webhook URL</label>
              <input class="input" readonly value="${esc(origin)}/api/ghl/webhook" />
            </div>
            <div class="form-group full">
              <label>Public Website Lead Form URL</label>
              <input class="input" readonly value="${esc(origin)}/lead-form.html" />
            </div>
            <div class="form-group full">
              <label>Website Lead Form JSON Intake API</label>
              <input class="input" readonly value="${esc(origin)}/api/leads/intake" />
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title-group">
            <div class="card-title-icon">${fi('workflow')}</div>
            <h3 class="card-title">12-Stage GoHighLevel Stage ID Mapping</h3>
          </div>
        </div>
        <div class="card-body" style="max-height:440px;overflow-y:auto;">
          <table>
            <thead><tr><th>App Stage</th><th>GHL Pipeline Stage ID</th></tr></thead>
            <tbody>
              ${stages.map((st) => `
                <tr>
                  <td><strong>${st.id}. ${esc(st.name)}</strong></td>
                  <td><input class="input" data-ghl-stage-map="${st.id}" value="${esc(st.ghl_stage_id || '')}" placeholder="GHL Stage UUID" ${isAdmin ? '' : 'disabled'} /></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div class="card-title-group">
          <div class="card-title-icon">${fi('time-past')}</div>
          <h3 class="card-title">Recent GHL Sync &amp; Webhook Logs</h3>
        </div>
      </div>
      <div class="card-body">
        ${logs.length === 0 ? '<p style="color:var(--text-muted);margin:0;">No sync events logged yet.</p>' : `
          <div class="table-wrap">
            <table>
              <thead><tr><th>Time</th><th>Direction</th><th>Event</th><th>Status</th><th>Property</th><th>Details</th></tr></thead>
              <tbody>
                ${logs.map((l) => `
                  <tr>
                    <td>${esc(fmtDateTime(l.created_at))}</td>
                    <td><span class="badge badge-neutral">${esc(l.direction)}</span></td>
                    <td>${esc(l.event_type)}</td>
                    <td><span class="badge ${l.status === 'success' ? 'badge-success' : l.status === 'error' ? 'badge-danger' : 'badge-warning'}">${esc(l.status)}</span></td>
                    <td>${esc(l.property_id || '—')}</td>
                    <td style="max-width:300px;overflow:hidden;text-overflow:ellipsis;">${esc(l.response_text)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </div>
    </div>
  `;

  if (document.getElementById('saveGhlConfigBtn')) {
    document.getElementById('saveGhlConfigBtn').onclick = async () => {
      const stageMappings = Array.from(el.querySelectorAll('[data-ghl-stage-map]')).map((inp) => ({
        stageId: Number(inp.dataset.ghlStageMap),
        ghlStageId: inp.value.trim()
      }));
      try {
        await api('/api/ghl/config', {
          method: 'PUT',
          body: JSON.stringify({
            enabled: document.getElementById('ghlEnabled').checked,
            locationId: document.getElementById('ghlLocationId').value.trim(),
            pipelineId: document.getElementById('ghlPipelineId').value.trim(),
            apiToken: document.getElementById('ghlApiToken').value.trim(),
            webhookSecret: document.getElementById('ghlSecret').value.trim(),
            stageMappings
          })
        });
        showToast('GoHighLevel configuration & stage mappings saved');
        await renderGhlView();
      } catch (err) {
        showToast(err.message, true);
      }
    };
  }
}

/* ---------------- MODAL: NEW PROPERTY LEAD ---------------- */
function openNewPropertyModal() {
  const pipelines = state.meta?.pipelines || [];
  const defaultPipId = state.selectedPipelineId || pipelines[0]?.id || 'pip-short-sale';

  openModal(
    'Enter New Property Lead',
    `
      <div class="form-grid">
        <div class="form-group full"><label>Pipeline *</label>
          <select id="npPipeline" class="input-select">
            ${pipelines.map((pip) => `<option value="${esc(pip.id)}" ${pip.id === defaultPipId ? 'selected' : ''}>${esc(pip.name)} (${pip.stages.length} stages)</option>`).join('')}
          </select>
        </div>
        <div class="form-group full"><label>Property Street Address *</label><input id="npAddress" class="input" placeholder="e.g. 512 Biscayne Way" required /></div>
        <div class="form-group"><label>City</label><input id="npCity" class="input" placeholder="Tampa" /></div>
        <div class="form-group"><label>State / ZIP</label><div style="display:flex;gap:8px;"><input id="npState" class="input" placeholder="FL" style="width:70px;" /><input id="npZip" class="input" placeholder="33602" /></div></div>
        <div class="form-group"><label>Seller Full Name</label><input id="npSellerName" class="input" placeholder="Full Name" /></div>
        <div class="form-group"><label>Seller Phone</label><input id="npSellerPhone" class="input" placeholder="(555) 123-4567" /></div>
        <div class="form-group"><label>Seller Email</label><input id="npSellerEmail" class="input" placeholder="seller@example.com" /></div>
        <div class="form-group"><label>Referral Source</label><input id="npReferral" class="input" value="Manual Entry" /></div>
        <div class="form-group"><label>Lender Name</label><input id="npLender" class="input" placeholder="e.g. Mr. Cooper / Wells Fargo" /></div>
        <div class="form-group"><label>Foreclosure Date (if known)</label><input id="npForeclosure" type="date" class="input" /></div>
        <div class="form-group full"><label>Assign Lead To Team Member</label>
          <select id="npAssignee" class="input-select">
            <option value="">Unassigned</option>
            ${state.meta.teamMembers.map((tm) => `<option value="${esc(tm.id)}">${esc(tm.name)} (${esc(tm.role)})</option>`).join('')}
          </select>
        </div>
      </div>
    `,
    `<button class="btn btn-secondary" id="npCancelBtn">Cancel</button><button class="btn btn-primary" id="npSaveBtn">${fi('plus')} Create Property Lead</button>`
  );

  document.getElementById('npCancelBtn').onclick = closeModal;
  document.getElementById('npSaveBtn').onclick = async () => {
    const payload = {
      pipelineId: document.getElementById('npPipeline').value,
      address: document.getElementById('npAddress').value.trim(),
      city: document.getElementById('npCity').value.trim(),
      state: document.getElementById('npState').value.trim(),
      zip: document.getElementById('npZip').value.trim(),
      sellerName: document.getElementById('npSellerName').value.trim(),
      sellerPhone: document.getElementById('npSellerPhone').value.trim(),
      sellerEmail: document.getElementById('npSellerEmail').value.trim(),
      referralSource: document.getElementById('npReferral').value.trim(),
      lenderName: document.getElementById('npLender').value.trim(),
      foreclosureDate: document.getElementById('npForeclosure').value || null,
      assignedMemberId: document.getElementById('npAssignee')?.value || null
    };
    if (!payload.address) {
      showToast('Property address is required', true);
      return;
    }
    try {
      const res = await api('/api/properties', { method: 'POST', body: JSON.stringify(payload) });
      closeModal();
      showToast('New property lead created with full pipeline checklists');
      // Show full pipeline stages by default (not single stage)
      await navigate('pipeline', {
        pipelineId: res.property.pipeline_id,
        highlightStageId: res.property.current_stage_id
      });
    } catch (err) {
      showToast(err.message, true);
    }
  };
}

/* ---------------- BOOTSTRAP ---------------- */
async function startAuthenticatedSession() {
  showAppShell();
  await loadMeta();

  const params = new URLSearchParams(window.location.search);
  if (params.get('ghl_embed') === '1') {
    state.ghlEmbed = true;
    document.getElementById('ghlEmbedBadge').classList.remove('hidden');
  }

  const oppId = params.get('opportunityId');
  const contactId = params.get('contactId');
  if (oppId || contactId) {
    try {
      const lookup = await api(`/api/ghl/embed-lookup?opportunityId=${encodeURIComponent(oppId || '')}&contactId=${encodeURIComponent(contactId || '')}`);
      if (lookup.found && lookup.property) {
        await navigate('property', { propertyId: lookup.property.id });
        return;
      }
    } catch {
      // Fallback to dashboard
    }
  }

  await navigate('dashboard');
}

function bindGlobalListeners() {
  // Password show/hide toggle across all forms and modals
  document.addEventListener('click', (e) => {
    const toggleBtn = e.target.closest('[data-toggle-pw]');
    if (!toggleBtn) return;
    const input = document.getElementById(toggleBtn.dataset.togglePw);
    if (!input) return;
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    toggleBtn.innerHTML = fi(showing ? 'eye' : 'eye-crossed');
    toggleBtn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
  });

  document.getElementById('tabLoginBtn').onclick = () => switchAuthTab('login');
  document.getElementById('tabRegisterBtn').onclick = () => switchAuthTab('register');
  document.getElementById('openForgotPwBtn').onclick = openForgotPanel;
  document.getElementById('backToLoginBtn').onclick = () => switchAuthTab('login');

  document.getElementById('loginForm').onsubmit = async (e) => {
    e.preventDefault();
    clearAuthMessages();
    try {
      await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: document.getElementById('loginEmail').value.trim(),
          password: document.getElementById('loginPassword').value
        })
      });
      await startAuthenticatedSession();
    } catch (err) {
      showAuthError(err.message);
    }
  };

  document.getElementById('registerForm').onsubmit = async (e) => {
    e.preventDefault();
    clearAuthMessages();
    try {
      await api('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('regName').value.trim(),
          email: document.getElementById('regEmail').value.trim(),
          role: document.getElementById('regRole').value,
          title: document.getElementById('regTitle').value.trim(),
          password: document.getElementById('regPassword').value
        })
      });
      await startAuthenticatedSession();
    } catch (err) {
      showAuthError(err.message);
    }
  };

  document.getElementById('forgotRequestForm').onsubmit = async (e) => {
    e.preventDefault();
    clearAuthMessages();
    const email = document.getElementById('forgotEmail').value.trim();
    try {
      const res = await api('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email })
      });
      document.getElementById('resetConfirmForm').classList.remove('hidden');
      if (res.resetCode) {
        showAuthSuccess(`Reset code generated: ${res.resetCode} (expires in ${res.expiresInMinutes} minutes). Enter it below to set a new password.`);
      } else {
        showAuthSuccess(res.message);
      }
    } catch (err) {
      showAuthError(err.message);
    }
  };

  document.getElementById('resetConfirmForm').onsubmit = async (e) => {
    e.preventDefault();
    clearAuthMessages();
    const email = document.getElementById('forgotEmail').value.trim();
    const code = document.getElementById('resetCodeInput').value.trim();
    const newPassword = document.getElementById('resetNewPassword').value;
    try {
      const res = await api('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ email, code, newPassword })
      });
      document.getElementById('resetConfirmForm').reset();
      document.getElementById('forgotRequestForm').reset();
      switchAuthTab('login');
      document.getElementById('loginEmail').value = email;
      document.getElementById('loginPassword').value = '';
      showAuthSuccess(res.message);
    } catch (err) {
      showAuthError(err.message);
    }
  };

  document.getElementById('logoutBtn').onclick = async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    state.user = null;
    state.meta = null;
    const status = await fetch('/api/auth/status').then((r) => r.json());
    showAuthScreen(status.needsBootstrap);
  };

  document.getElementById('changePasswordBtn').onclick = openChangePasswordModal;

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.onclick = () => navigate(btn.dataset.view);
  });

  document.getElementById('newPropertyBtn').onclick = openNewPropertyModal;
  document.getElementById('topAlertsBellBtn').onclick = openAlertsCenterModal;

  let searchTimer = null;
  document.getElementById('globalSearchInput').oninput = (e) => {
    state.search = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      if (state.view === 'pipeline') renderPipeline();
      else navigate('pipeline');
    }, 220);
  };
}

async function init() {
  bindGlobalListeners();
  const status = await fetch('/api/auth/status', { credentials: 'same-origin' }).then((r) => r.json());
  if (!status.authenticated) {
    showAuthScreen(status.needsBootstrap);
    return;
  }
  await startAuthenticatedSession();
}

init().catch((err) => {
  console.error(err);
  showToast(err.message, true);
});

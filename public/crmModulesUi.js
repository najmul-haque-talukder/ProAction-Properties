export function createCrmModulesUi({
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
}) {
  let contactsState = { category: 'all', q: '', sort: 'updated_desc' };
  let signaturesState = { status: 'all' };
  let auditTab = 'submissions';

  function statusBadge(status) {
    const s = String(status || '').toLowerCase();
    if (s === 'signed' || s === 'approved') return `<span class="badge badge-success">${esc(status)}</span>`;
    if (s === 'voided' || s === 'archived') return `<span class="badge badge-danger">${esc(status)}</span>`;
    if (s === 'viewed' || s === 'pending review' || s === 'pending') return `<span class="badge badge-warning">${esc(status)}</span>`;
    return `<span class="badge badge-neutral">${esc(status || 'Draft')}</span>`;
  }

  function categoryBadge(cat) {
    if (cat === 'Seller') return '<span class="badge badge-purple">Seller</span>';
    if (cat === 'Buyer') return '<span class="badge badge-info">Buyer</span>';
    if (cat === 'Investor') return '<span class="badge badge-success">Investor</span>';
    return `<span class="badge badge-neutral">${esc(cat || 'General Lead')}</span>`;
  }

  /* ---------------- CONTACTS & LEAD MANAGEMENT ---------------- */
  async function renderContactsView() {
    const el = document.getElementById('viewContent');
    const qs = new URLSearchParams();
    if (contactsState.category && contactsState.category !== 'all') qs.set('category', contactsState.category);
    if (contactsState.q) qs.set('q', contactsState.q);
    if (contactsState.sort) qs.set('sort', contactsState.sort);

    const data = await api(`/api/contacts?${qs.toString()}`);
    const categories = ['all', ...(state.meta?.contactCategories || ['General Lead', 'Seller', 'Buyer', 'Investor'])];

    el.innerHTML = `
      <div class="card" style="margin-bottom:16px;">
        <div class="card-body" style="display:flex;gap:12px;flex-wrap:wrap;align-items:center;justify-content:space-between;">
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            ${categories.map((cat) => `
              <button class="btn btn-sm ${contactsState.category === cat ? 'btn-primary' : 'btn-secondary'}" data-contact-cat="${esc(cat)}">
                ${cat === 'all' ? 'All Contacts' : esc(cat)}
              </button>
            `).join('')}
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <input id="contactsSearchInput" class="input" style="width:230px;" placeholder="Search name, email, phone..." value="${esc(contactsState.q)}" />
            <select id="contactsSortSelect" class="input-select" style="width:165px;">
              <option value="updated_desc" ${contactsState.sort === 'updated_desc' ? 'selected' : ''}>Recently Updated</option>
              <option value="newest" ${contactsState.sort === 'newest' ? 'selected' : ''}>Newest Created</option>
              <option value="name_asc" ${contactsState.sort === 'name_asc' ? 'selected' : ''}>Name (A–Z)</option>
            </select>
            <button id="openNewContactBtn" class="btn btn-primary btn-sm">${fi('plus')} New Contact</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title-group">
            <div class="card-title-icon">${fi('users', true)}</div>
            <h2 class="card-title">Contacts &amp; Leads Directory</h2>
          </div>
          <span class="badge badge-neutral">${data.contacts.length} contact(s)</span>
        </div>
        <div class="card-body">
          ${data.contacts.length === 0 ? '<p style="color:var(--text-muted);margin:0;">No contacts matched your filter. Add a contact manually or submit one of the 4 public forms.</p>' : `
            <div class="table-wrap">
              <table class="crm-table">
                <thead>
                  <tr>
                    <th>Contact</th>
                    <th>Category</th>
                    <th>Email / Phone</th>
                    <th>Source &amp; Owner</th>
                    <th>Opportunities</th>
                    <th>Updated</th>
                    <th style="text-align:right;">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${data.contacts.map((c) => `
                    <tr>
                      <td>
                        <strong>${esc(c.full_name)}</strong>
                        ${c.company_entity ? `<div style="font-size:12px;color:var(--text-muted);">${esc(c.company_entity)}</div>` : ''}
                      </td>
                      <td>${categoryBadge(c.category)}</td>
                      <td>
                        <div>${c.email ? esc(c.email) : '<span style="color:var(--text-muted);">No email</span>'}</div>
                        <div style="font-size:12px;color:var(--text-muted);">${c.phone ? esc(c.phone) : 'No phone'}</div>
                      </td>
                      <td>
                        <div>${esc(c.lead_source || '-')}</div>
                        <div style="font-size:12px;color:var(--text-muted);">${esc(c.assigned_to_name || 'Unassigned')}</div>
                      </td>
                      <td><span class="badge badge-info">${c.opportunity_count || 0} deal(s)</span></td>
                      <td style="font-size:12px;color:var(--text-muted);">${esc(fmtDateTime(c.updated_at))}</td>
                      <td style="text-align:right;white-space:nowrap;">
                        <button class="btn btn-secondary btn-sm" data-open-contact="${esc(c.id)}">${fi('eye')} Open Profile</button>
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

    el.querySelectorAll('[data-contact-cat]').forEach((btn) => {
      btn.onclick = () => {
        contactsState.category = btn.dataset.contactCat;
        renderContactsView();
      };
    });
    document.getElementById('contactsSearchInput').oninput = (e) => {
      contactsState.q = e.target.value;
    };
    document.getElementById('contactsSearchInput').onkeydown = (e) => {
      if (e.key === 'Enter') renderContactsView();
    };
    document.getElementById('contactsSortSelect').onchange = (e) => {
      contactsState.sort = e.target.value;
      renderContactsView();
    };
    document.getElementById('openNewContactBtn').onclick = openNewContactModal;
    el.querySelectorAll('[data-open-contact]').forEach((btn) => {
      btn.onclick = () => openContactDetail(btn.dataset.openContact);
    });
  }

  function openNewContactModal() {
    const cats = state.meta?.contactCategories || ['General Lead', 'Seller', 'Buyer', 'Investor'];
    openModal(
      'Create New Contact (with Duplicate Check)',
      `
        <div id="dupWarningBox" class="hidden" style="background:var(--warning-soft);border:1px solid #f5d28b;padding:12px;border-radius:10px;margin-bottom:12px;font-size:13px;"></div>
        <div class="form-grid">
          <div class="form-group"><label>Full Name *</label><input id="ncName" class="input" required placeholder="Full Name" /></div>
          <div class="form-group"><label>Category *</label>
            <select id="ncCategory" class="input-select">
              ${cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group"><label>Email</label><input id="ncEmail" type="email" class="input" placeholder="contact@example.com" /></div>
          <div class="form-group"><label>Phone</label><input id="ncPhone" class="input" placeholder="(555) 123-4567" /></div>
          <div class="form-group"><label>Company / LLC Entity</label><input id="ncCompany" class="input" placeholder="Optional LLC or brokerage" /></div>
          <div class="form-group"><label>Lead Source</label><input id="ncSource" class="input" value="Manual Entry" /></div>
          <div class="form-group"><label>Assigned Team Member</label>
            <select id="ncOwner" class="input-select">
              <option value="">Unassigned</option>
              ${(state.meta?.teamMembers || []).map((tm) => `<option value="${esc(tm.id)}">${esc(tm.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group"><label>Mailing Address</label><input id="ncMailing" class="input" placeholder="Street, City, State, ZIP" /></div>
          <div class="form-group full"><label>Notes</label><textarea id="ncNotes" class="textarea" placeholder="Requirements, buying criteria, situation notes..."></textarea></div>
        </div>
      `,
      `<button class="btn btn-secondary" id="ncCancelBtn">Cancel</button>
       <button class="btn btn-secondary hidden" id="ncForceSaveBtn">Create Anyway</button>
       <button class="btn btn-primary" id="ncSaveBtn">${fi('check')} Save Contact</button>`
    );

    async function submitContact(allowDuplicate) {
      const payload = {
        fullName: document.getElementById('ncName').value.trim(),
        category: document.getElementById('ncCategory').value,
        email: document.getElementById('ncEmail').value.trim(),
        phone: document.getElementById('ncPhone').value.trim(),
        companyEntity: document.getElementById('ncCompany').value.trim(),
        leadSource: document.getElementById('ncSource').value.trim(),
        assignedToId: document.getElementById('ncOwner').value || null,
        mailingAddress: document.getElementById('ncMailing').value.trim(),
        notes: document.getElementById('ncNotes').value.trim(),
        allowDuplicate
      };
      if (!payload.fullName) return showToast('Full name is required', true);

      try {
        const res = await fetch('/api/contacts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (res.status === 409 && data.duplicates) {
          const warn = document.getElementById('dupWarningBox');
          warn.classList.remove('hidden');
          warn.innerHTML = `
            <strong>Possible Duplicate Detected:</strong>
            <div style="margin-top:6px;display:flex;flex-direction:column;gap:6px;">
              ${data.duplicates.map((d) => `
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <span>${esc(d.full_name)} (${esc(d.category)}) · ${esc(d.email || d.phone || '')}</span>
                  <button class="btn btn-secondary btn-sm" data-open-dup="${esc(d.id)}">Open Existing</button>
                </div>
              `).join('')}
            </div>
          `;
          warn.querySelectorAll('[data-open-dup]').forEach((b) => {
            b.onclick = () => {
              closeModal();
              openContactDetail(b.dataset.openDup);
            };
          });
          document.getElementById('ncForceSaveBtn').classList.remove('hidden');
          return;
        }
        if (!res.ok) throw new Error(data.error || 'Failed to save contact');
        closeModal();
        showToast('Contact created');
        await openContactDetail(data.contact.id);
      } catch (err) {
        showToast(err.message, true);
      }
    }

    document.getElementById('ncCancelBtn').onclick = closeModal;
    document.getElementById('ncSaveBtn').onclick = () => submitContact(false);
    document.getElementById('ncForceSaveBtn').onclick = () => submitContact(true);
  }

  async function openContactDetail(contactId) {
    const data = await api(`/api/contacts/${encodeURIComponent(contactId)}`);
    const c = data.contact;
    const allPropsRes = await api('/api/properties');
    const allProps = allPropsRes.properties || [];
    const cats = state.meta?.contactCategories || ['General Lead', 'Seller', 'Buyer', 'Investor'];

    const el = document.getElementById('viewContent');
    document.getElementById('viewTitle').textContent = `Contact: ${c.full_name}`;
    document.getElementById('viewSubtitle').textContent = `${c.category} • ${c.email || c.phone || 'No contact info'} • Complete 360° CRM History`;

    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:10px;">
        <button id="backToContactsBtn" class="btn btn-secondary btn-sm">${fi('arrow-left')} Back to Contacts</button>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="sendContactEsignBtn" class="btn btn-primary btn-sm">${fi('file-edit')} Send E-Signature Agreement</button>
          ${state.user?.role === 'Admin' ? `<button id="deleteContactBtn" class="btn btn-danger btn-sm">${fi('trash')} Delete Contact</button>` : ''}
        </div>
      </div>

      <div class="grid-2" style="margin-bottom:16px;">
        <div class="card">
          <div class="card-header">
            <div class="card-title-group">
              <div class="card-title-icon">${fi('user', true)}</div>
              <h3 class="card-title">Contact Profile &amp; Custom Fields</h3>
            </div>
            <button id="saveContactBtn" class="btn btn-primary btn-sm">${fi('check')} Save Changes</button>
          </div>
          <div class="card-body">
            <div class="form-grid">
              <div class="form-group"><label>Full Name</label><input id="cdName" class="input" value="${esc(c.full_name)}" /></div>
              <div class="form-group"><label>Category</label>
                <select id="cdCategory" class="input-select">
                  ${cats.map((cat) => `<option value="${esc(cat)}" ${c.category === cat ? 'selected' : ''}>${esc(cat)}</option>`).join('')}
                </select>
              </div>
              <div class="form-group"><label>Email</label><input id="cdEmail" class="input" value="${esc(c.email)}" /></div>
              <div class="form-group"><label>Phone</label><input id="cdPhone" class="input" value="${esc(c.phone)}" /></div>
              <div class="form-group"><label>Company / LLC</label><input id="cdCompany" class="input" value="${esc(c.company_entity)}" /></div>
              <div class="form-group"><label>Lead Source</label><input id="cdSource" class="input" value="${esc(c.lead_source)}" /></div>
              <div class="form-group"><label>Assigned Owner</label>
                <select id="cdOwner" class="input-select">
                  <option value="">Unassigned</option>
                  ${(state.meta?.teamMembers || []).map((tm) => `<option value="${esc(tm.id)}" ${tm.id === c.assigned_to_id ? 'selected' : ''}>${esc(tm.name)}</option>`).join('')}
                </select>
              </div>
              <div class="form-group"><label>Mailing Address</label><input id="cdMailing" class="input" value="${esc(c.mailing_address)}" /></div>
              <div class="form-group full"><label>Notes</label><textarea id="cdNotes" class="textarea">${esc(c.notes)}</textarea></div>
            </div>
            ${Object.keys(c.customFields || {}).length > 0 ? `
              <div style="margin-top:14px;border-top:1px solid var(--border);padding-top:12px;">
                <strong style="font-size:12.5px;">Captured Form / Custom Information:</strong>
                <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px;margin-top:8px;">
                  ${Object.entries(c.customFields).map(([k, v]) => `
                    <div style="background:#f8f7fd;border:1px solid var(--border);border-radius:8px;padding:7px 9px;font-size:12px;">
                      <div style="color:var(--text-muted);font-weight:600;">${esc(k)}</div>
                      <div style="word-break:break-word;">${esc(typeof v === 'object' ? JSON.stringify(v) : String(v))}</div>
                    </div>
                  `).join('')}
                </div>
              </div>
            ` : ''}
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div class="card-title-group">
              <div class="card-title-icon">${fi('building', true)}</div>
              <h3 class="card-title">Associated Opportunities (${data.opportunities.length})</h3>
            </div>
          </div>
          <div class="card-body">
            <div style="display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;">
              <select id="linkOppSelect" class="input-select" style="flex:1;min-width:180px;">
                <option value="">Select property / opportunity to link...</option>
                ${allProps.map((p) => `<option value="${esc(p.id)}">${esc(p.address)} (${esc(p.stage_name || '')})</option>`).join('')}
              </select>
              <select id="linkOppRole" class="input-select" style="width:120px;">
                <option value="Seller">Seller</option>
                <option value="Buyer">Buyer</option>
                <option value="Investor">Investor</option>
                <option value="Co-Borrower">Co-Borrower</option>
              </select>
              <button id="linkOppBtn" class="btn btn-secondary btn-sm">${fi('plus')} Link</button>
            </div>
            ${data.opportunities.length === 0 ? '<p style="color:var(--text-muted);margin:0;">No opportunities linked yet.</p>' : `
              <div class="checklist-list">
                ${data.opportunities.map((opp) => `
                  <div class="checklist-row">
                    <div>
                      <strong>${esc(opp.address)}</strong>
                      <div style="font-size:12px;color:var(--text-muted);">Role: ${esc(opp.relationship_role || opp.role_in_deal)} · Stage ${opp.current_stage_id}: ${esc(opp.stage_name)}</div>
                    </div>
                    <button class="btn btn-secondary btn-sm" data-nav-prop="${esc(opp.id)}">Open Deal</button>
                  </div>
                `).join('')}
              </div>
            `}
          </div>
        </div>
      </div>

      <div class="grid-2" style="margin-bottom:16px;">
        <div class="card">
          <div class="card-header">
            <div class="card-title-group">
              <div class="card-title-icon">${fi('folder', true)}</div>
              <h3 class="card-title">Contact Documents (${data.documents.length})</h3>
            </div>
          </div>
          <div class="card-body">
            <form id="contactDocUploadForm" style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
              <input id="cdDocFile" type="file" class="input" style="flex:1;min-width:170px;" required />
              <input id="cdDocTitle" class="input" style="width:160px;" placeholder="Title" />
              <button type="submit" class="btn btn-primary btn-sm">${fi('cloud-upload')} Upload</button>
            </form>
            ${data.documents.length === 0 ? '<p style="color:var(--text-muted);margin:0;">No contact documents yet.</p>' : `
              <div class="checklist-list">
                ${data.documents.map((d) => `
                  <div class="checklist-row">
                    <div>
                      <strong>${esc(d.title)}</strong> <span class="badge badge-neutral">v${d.version_number || 1}</span> ${statusBadge(d.status)}
                      <div style="font-size:12px;color:var(--text-muted);">${esc(d.original_filename)} · ${esc(fmtDateTime(d.created_at))}</div>
                    </div>
                    <div style="display:flex;gap:6px;">
                      <a href="${esc(d.downloadUrl)}" target="_blank" class="btn btn-secondary btn-sm">${fi('download')}</a>
                      <button class="btn btn-secondary btn-sm" data-ver-doc="${esc(d.id)}" title="Upload New Version">${fi('plus')} Ver</button>
                    </div>
                  </div>
                `).join('')}
              </div>
            `}
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div class="card-title-group">
              <div class="card-title-icon">${fi('form', true)}</div>
              <h3 class="card-title">Preserved Form Submissions (${(data.submissions || data.formSubmissions || []).length})</h3>
            </div>
          </div>
          <div class="card-body">
            ${(data.submissions || data.formSubmissions || []).length === 0 ? '<p style="color:var(--text-muted);margin:0;">No form submissions linked to this contact yet.</p>' : `
              <div class="checklist-list">
                ${(data.submissions || data.formSubmissions || []).map((s) => `
                  <div class="checklist-row">
                    <div>
                      <strong>${esc(s.form_type.toUpperCase())} Form</strong>
                      <div style="font-size:12px;color:var(--text-muted);">${esc(fmtDateTime(s.created_at))}${s.property_id ? ` · Deal ${esc(s.property_id)}` : ''}</div>
                    </div>
                    <button class="btn btn-secondary btn-sm" data-view-sub="${esc(s.id)}">View Record</button>
                  </div>
                `).join('')}
              </div>
            `}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title-group">
            <div class="card-title-icon">${fi('time-past', true)}</div>
            <h3 class="card-title">Contact Historical Change Log (${data.auditLogs.length})</h3>
          </div>
        </div>
        <div class="card-body">
          ${data.auditLogs.length === 0 ? '<p style="color:var(--text-muted);margin:0;">No audit history recorded yet.</p>' : `
            <div class="timeline">
              ${data.auditLogs.map((a) => `
                <div class="timeline-item">
                  <div style="display:flex;justify-content:space-between;gap:8px;">
                    <strong>${esc(a.summary)}</strong>
                    <span class="badge badge-purple">${esc(a.action)}</span>
                  </div>
                  ${(a.old_value !== null || a.new_value !== null) ? `<div style="font-size:12px;color:var(--text-muted);margin-top:3px;">Before: <code>${esc(a.old_value ?? 'Empty')}</code> → After: <code>${esc(a.new_value ?? 'Empty')}</code></div>` : ''}
                  <div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;">${esc(a.actor_name || 'System')} · ${esc(fmtDateTime(a.created_at))}</div>
                </div>
              `).join('')}
            </div>
          `}
        </div>
      </div>
    `;

    document.getElementById('backToContactsBtn').onclick = () => navigate('contacts');
    document.getElementById('sendContactEsignBtn').onclick = () => openSendSignatureModal({
      contactId: c.id,
      signerName: c.full_name,
      signerEmail: c.email
    });

    if (document.getElementById('deleteContactBtn')) {
      document.getElementById('deleteContactBtn').onclick = async () => {
        if (!confirm(`Delete contact "${c.full_name}"? Preserved submissions stay in database history.`)) return;
        await api(`/api/contacts/${c.id}`, { method: 'DELETE' });
        showToast('Contact deleted');
        navigate('contacts');
      };
    }

    document.getElementById('saveContactBtn').onclick = async () => {
      try {
        await api(`/api/contacts/${c.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            fullName: document.getElementById('cdName').value,
            category: document.getElementById('cdCategory').value,
            email: document.getElementById('cdEmail').value,
            phone: document.getElementById('cdPhone').value,
            companyEntity: document.getElementById('cdCompany').value,
            leadSource: document.getElementById('cdSource').value,
            assignedToId: document.getElementById('cdOwner').value || null,
            mailingAddress: document.getElementById('cdMailing').value,
            notes: document.getElementById('cdNotes').value
          })
        });
        showToast('Contact updated & audit history recorded');
        openContactDetail(c.id);
      } catch (err) {
        showToast(err.message, true);
      }
    };

    document.getElementById('linkOppBtn').onclick = async () => {
      const propId = document.getElementById('linkOppSelect').value;
      const role = document.getElementById('linkOppRole').value;
      if (!propId) return showToast('Select a property to link', true);
      await api(`/api/properties/${propId}/contacts`, {
        method: 'POST',
        body: JSON.stringify({ contactId: c.id, relationshipRole: role })
      });
      showToast('Contact linked to opportunity');
      openContactDetail(c.id);
    };

    document.getElementById('contactDocUploadForm').onsubmit = async (e) => {
      e.preventDefault();
      const file = document.getElementById('cdDocFile').files[0];
      if (!file) return;
      const fd = new FormData();
      fd.append('file', file);
      fd.append('title', document.getElementById('cdDocTitle').value || file.name);
      await api(`/api/contacts/${c.id}/documents`, { method: 'POST', body: fd });
      showToast('Contact document uploaded');
      openContactDetail(c.id);
    };

    el.querySelectorAll('[data-nav-prop]').forEach((btn) => {
      btn.onclick = () => navigate('property', { propertyId: btn.dataset.navProp });
    });
    el.querySelectorAll('[data-view-sub]').forEach((btn) => {
      btn.onclick = () => {
        const sub = (data.submissions || data.formSubmissions || []).find((s) => s.id === btn.dataset.viewSub);
        if (!sub) return;
        openSubmissionInspectModal(sub);
      };
    });
    el.querySelectorAll('[data-ver-doc]').forEach((btn) => {
      btn.onclick = () => openNewVersionModal(btn.dataset.verDoc, () => openContactDetail(c.id));
    });
  }

  function openSubmissionInspectModal(sub) {
    const payload = sub.payload || sub.data || {};
    openModal(
      `Preserved ${sub.form_type.toUpperCase()} Submission`,
      `
        <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:10px;">
          Submission ID: <code>${esc(sub.id)}</code> · Submitted: ${esc(fmtDateTime(sub.created_at))}
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px;max-height:55vh;overflow-y:auto;">
          ${Object.entries(payload).map(([k, v]) => `
            <div style="background:#f8f7fd;border:1px solid var(--border);border-radius:8px;padding:8px 10px;font-size:12.5px;">
              <div style="color:var(--text-muted);font-weight:600;">${esc(k)}</div>
              <div style="word-break:break-word;">${esc(typeof v === 'object' ? JSON.stringify(v) : String(v))}</div>
            </div>
          `).join('')}
        </div>
      `,
      '<button class="btn btn-primary" id="closeSubModal">Close</button>',
      true
    );
    document.getElementById('closeSubModal').onclick = closeModal;
  }

  /* ---------------- DOCUMENT VERSIONING HELPERS ---------------- */
  function openNewVersionModal(docId, onDone) {
    const statuses = state.meta?.documentStatuses || ['Draft', 'Pending Review', 'Approved', 'Signed', 'Archived'];
    openModal(
      'Upload New Document Version',
      `
        <div class="form-grid">
          <div class="form-group full"><label>New Version File *</label><input id="nvFile" type="file" class="input" required /></div>
          <div class="form-group"><label>Status</label>
            <select id="nvStatus" class="input-select">
              ${statuses.map((st) => `<option value="${esc(st)}">${esc(st)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group"><label>Updated Title (Optional)</label><input id="nvTitle" class="input" placeholder="Keep existing title if blank" /></div>
          <div class="form-group full"><label>Version Change Notes</label><input id="nvNotes" class="input" placeholder="e.g. Updated payoff addendum" /></div>
        </div>
      `,
      `<button class="btn btn-secondary" id="nvCancel">Cancel</button><button class="btn btn-primary" id="nvUpload">${fi('cloud-upload')} Upload Version</button>`
    );
    document.getElementById('nvCancel').onclick = closeModal;
    document.getElementById('nvUpload').onclick = async () => {
      const f = document.getElementById('nvFile').files[0];
      if (!f) return showToast('Please choose a file', true);
      const fd = new FormData();
      fd.append('file', f);
      fd.append('status', document.getElementById('nvStatus').value);
      if (document.getElementById('nvTitle').value.trim()) fd.append('title', document.getElementById('nvTitle').value.trim());
      if (document.getElementById('nvNotes').value.trim()) fd.append('notes', document.getElementById('nvNotes').value.trim());
      try {
        await api(`/api/documents/${encodeURIComponent(docId)}/versions`, { method: 'POST', body: fd });
        closeModal();
        showToast('New document version saved');
        if (onDone) await onDone();
      } catch (err) {
        showToast(err.message, true);
      }
    };
  }

  async function openVersionHistoryModal(docId) {
    const data = await api(`/api/documents/${encodeURIComponent(docId)}/versions`);
    openModal(
      `Document Version History (${data.versions.length})`,
      `
        <div class="checklist-list">
          ${data.versions.map((v) => `
            <div class="checklist-row">
              <div>
                <strong>v${v.version_number} — ${esc(v.title)}</strong> ${v.is_latest ? '<span class="badge badge-info">Latest</span>' : ''} ${statusBadge(v.status)}
                <div style="font-size:12px;color:var(--text-muted);">${esc(v.original_filename)} · ${esc(v.uploaded_by_name || 'System')} · ${esc(fmtDateTime(v.created_at))}</div>
                ${v.notes ? `<div style="font-size:12px;margin-top:2px;">${esc(v.notes)}</div>` : ''}
              </div>
              <a href="/api/documents/${esc(v.id)}/download" target="_blank" class="btn btn-secondary btn-sm">${fi('download')} Download</a>
            </div>
          `).join('')}
        </div>
      `,
      '<button class="btn btn-primary" id="vhCloseBtn">Close</button>'
    );
    document.getElementById('vhCloseBtn').onclick = closeModal;
  }

  /* ---------------- E-SIGNATURE MODULE ---------------- */
  async function renderSignaturesView() {
    const el = document.getElementById('viewContent');
    const qs = signaturesState.status && signaturesState.status !== 'all' ? `?status=${encodeURIComponent(signaturesState.status)}` : '';
    const data = await api(`/api/signatures${qs}`);

    el.innerHTML = `
      <div class="card" style="margin-bottom:16px;">
        <div class="card-body" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${['all', 'pending', 'viewed', 'signed', 'voided'].map((st) => `
              <button class="btn btn-sm ${signaturesState.status === st ? 'btn-primary' : 'btn-secondary'}" data-sig-filter="${st}">
                ${st === 'all' ? 'All Requests' : st.charAt(0).toUpperCase() + st.slice(1)}
              </button>
            `).join('')}
          </div>
          <button id="openNewSigBtn" class="btn btn-primary btn-sm">${fi('plus')} Send Signature Request</button>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div class="card-title-group">
            <div class="card-title-icon">${fi('file-edit', true)}</div>
            <h2 class="card-title">Electronic Signatures &amp; Executed Agreements</h2>
          </div>
          <span class="badge badge-neutral">${data.signatureRequests.length} request(s)</span>
        </div>
        <div class="card-body">
          ${data.signatureRequests.length === 0 ? '<p style="color:var(--text-muted);margin:0;">No signature requests created yet. Prepare and send an agreement above.</p>' : `
            <div class="table-wrap">
              <table class="crm-table">
                <thead>
                  <tr>
                    <th>Agreement</th>
                    <th>Signer</th>
                    <th>Linked Contact / Deal</th>
                    <th>Status</th>
                    <th>Created / Signed</th>
                    <th style="text-align:right;">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${data.signatureRequests.map((sr) => {
                    const link = `${window.location.origin}/sign.html?token=${encodeURIComponent(sr.signing_token)}`;
                    return `
                      <tr>
                        <td>
                          <strong>${esc(sr.title)}</strong>
                          <div style="font-size:12px;color:var(--text-muted);">${esc(sr.agreement_type)}</div>
                        </td>
                        <td>
                          <div>${esc(sr.signer_name)}</div>
                          <div style="font-size:12px;color:var(--text-muted);">${esc(sr.signer_email)}</div>
                        </td>
                        <td style="font-size:12.5px;">
                          ${sr.contact_name ? `<div>${esc(sr.contact_name)}</div>` : ''}
                          ${sr.property_address ? `<div style="color:var(--text-muted);">${esc(sr.property_address)}</div>` : (!sr.contact_name ? '—' : '')}
                        </td>
                        <td>${statusBadge(sr.status)}</td>
                        <td style="font-size:12px;color:var(--text-muted);">
                          ${sr.signed_at ? `Signed ${esc(fmtDateTime(sr.signed_at))}` : `Sent ${esc(fmtDateTime(sr.created_at))}`}
                        </td>
                        <td style="text-align:right;white-space:nowrap;">
                          <div style="display:inline-flex;gap:6px;">
                            <button class="btn btn-secondary btn-sm" data-copy-sig="${esc(link)}">${fi('copy')} Copy Link</button>
                            <a href="/sign.html?token=${encodeURIComponent(sr.signing_token)}" target="_blank" class="btn btn-secondary btn-sm">${fi('arrow-up-right-from-square')}</a>
                            ${sr.signed_document_id ? `<a href="/api/documents/${esc(sr.signed_document_id)}/download" target="_blank" class="btn btn-primary btn-sm">${fi('download')} PDF</a>` : ''}
                            <button class="btn btn-secondary btn-sm" data-sig-audit="${esc(sr.id)}">Audit</button>
                            ${sr.status !== 'signed' && sr.status !== 'voided' ? `<button class="btn btn-danger btn-sm" data-void-sig="${esc(sr.id)}">Void</button>` : ''}
                          </div>
                        </td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>
      </div>
    `;

    el.querySelectorAll('[data-sig-filter]').forEach((b) => {
      b.onclick = () => {
        signaturesState.status = b.dataset.sigFilter;
        renderSignaturesView();
      };
    });
    document.getElementById('openNewSigBtn').onclick = () => openSendSignatureModal({});
    el.querySelectorAll('[data-copy-sig]').forEach((b) => {
      b.onclick = () => {
        navigator.clipboard?.writeText(b.dataset.copySig);
        showToast('Signing link copied to clipboard');
      };
    });
    el.querySelectorAll('[data-sig-audit]').forEach((b) => {
      b.onclick = async () => {
        const res = await api(`/api/signatures/${b.dataset.sigAudit}`);
        openModal(
          `Signature Audit Trail — ${res.signatureRequest.title}`,
          `
            <div style="font-size:12.5px;margin-bottom:12px;color:var(--text-muted);">
              SHA-256: <code>${esc(res.signatureRequest.signed_sha256 || res.signatureRequest.document_sha256 || 'N/A')}</code>
            </div>
            <div class="timeline">
              ${res.auditLogs.map((a) => `
                <div class="timeline-item">
                  <strong>${esc(a.event_type.toUpperCase())}</strong> — ${esc(a.details || '')}
                  <div style="font-size:11.5px;color:var(--text-muted);margin-top:3px;">
                    ${esc(a.actor_name)} (${esc(a.actor_email || '')}) · IP: ${esc(a.ip_address || 'N/A')} · ${esc(fmtDateTime(a.created_at))}
                  </div>
                </div>
              `).join('')}
            </div>
          `,
          '<button class="btn btn-primary" id="closeAuditSigBtn">Close</button>'
        );
        document.getElementById('closeAuditSigBtn').onclick = closeModal;
      };
    });
    el.querySelectorAll('[data-void-sig]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('Void this signature request? The signing link will stop working.')) return;
        await api(`/api/signatures/${b.dataset.voidSig}/void`, { method: 'POST', body: JSON.stringify({ reason: 'Voided from CRM' }) });
        showToast('Signature request voided');
        renderSignaturesView();
      };
    });
  }

  async function openSendSignatureModal(defaults = {}) {
    const [contactsRes, propsRes] = await Promise.all([api('/api/contacts'), api('/api/properties')]);
    const types = state.meta?.agreementTypes || [
      'Buyer Representation Agreement',
      'Seller Authorization Agreement',
      'Property Listing Agreement',
      'Investment Agreement',
      'Purchase and Sale Agreement',
      'Property Disclosure Documents'
    ];

    openModal(
      'Prepare & Send Electronic Signature Request',
      `
        <div class="form-grid">
          <div class="form-group"><label>Agreement Type *</label>
            <select id="srType" class="input-select">
              ${types.map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group"><label>Agreement Title *</label><input id="srTitle" class="input" value="${esc(defaults.title || `${types[0]} — ProAction Properties`)}" required /></div>
          <div class="form-group"><label>Signer Full Name *</label><input id="srName" class="input" value="${esc(defaults.signerName || '')}" placeholder="Client Full Name" required /></div>
          <div class="form-group"><label>Signer Email Address *</label><input id="srEmail" type="email" class="input" value="${esc(defaults.signerEmail || '')}" placeholder="client@example.com" required /></div>
          <div class="form-group"><label>Link to Contact</label>
            <select id="srContactId" class="input-select">
              <option value="">Optional...</option>
              ${(contactsRes.contacts || []).map((c) => `<option value="${esc(c.id)}" ${c.id === defaults.contactId ? 'selected' : ''}>${esc(c.full_name)} (${esc(c.category)})</option>`).join('')}
            </select>
          </div>
          <div class="form-group"><label>Link to Property / Opportunity</label>
            <select id="srPropId" class="input-select">
              <option value="">Optional...</option>
              ${(propsRes.properties || []).map((p) => `<option value="${esc(p.id)}" ${p.id === defaults.propertyId ? 'selected' : ''}>${esc(p.address)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group full">
            <label>Upload Source PDF Agreement (Optional — or enter agreement terms below)</label>
            <input id="srPdfFile" type="file" accept=".pdf" class="input" />
          </div>
          <div class="form-group full">
            <label>Agreement Terms / Body</label>
            <textarea id="srBody" class="textarea" rows="5">${esc(defaults.agreementBody || 'By signing below, the undersigned authorizes ProAction Properties to act according to the terms of this agreement and acknowledges receipt of all disclosures.')}</textarea>
          </div>
        </div>
      `,
      `<button class="btn btn-secondary" id="srCancelBtn">Cancel</button><button class="btn btn-primary" id="srSendBtn">${fi('paper-plane')} Create &amp; Send Signing Link</button>`,
      true
    );

    document.getElementById('srType').onchange = (e) => {
      document.getElementById('srTitle').value = `${e.target.value} — ProAction Properties`;
    };
    document.getElementById('srCancelBtn').onclick = closeModal;
    document.getElementById('srSendBtn').onclick = async () => {
      const fd = new FormData();
      fd.append('agreementType', document.getElementById('srType').value);
      fd.append('title', document.getElementById('srTitle').value.trim());
      fd.append('signerName', document.getElementById('srName').value.trim());
      fd.append('signerEmail', document.getElementById('srEmail').value.trim());
      if (document.getElementById('srContactId').value) fd.append('contactId', document.getElementById('srContactId').value);
      if (document.getElementById('srPropId').value) fd.append('propertyId', document.getElementById('srPropId').value);
      if (defaults.sourceDocumentId) fd.append('sourceDocumentId', defaults.sourceDocumentId);
      fd.append('agreementBody', document.getElementById('srBody').value);
      const f = document.getElementById('srPdfFile').files[0];
      if (f) fd.append('file', f);

      try {
        const res = await api('/api/signatures', { method: 'POST', body: fd });
        closeModal();
        showToast('Signature request created!');
        openModal(
          'Signing Link Ready',
          `<p style="margin-top:0;">Share this secure link with <strong>${esc(res.signatureRequest.signer_name)}</strong> (${esc(res.signatureRequest.signer_email)}):</p>
           <input class="input" readonly value="${esc(window.location.origin + res.signingUrl)}" onclick="this.select()" />`,
          `<a href="${esc(res.signingUrl)}" target="_blank" class="btn btn-secondary">Open Signing Portal</a>
           <button class="btn btn-primary" id="doneSigModalBtn">Done</button>`
        );
        document.getElementById('doneSigModalBtn').onclick = () => {
          closeModal();
          if (state.view === 'signatures') renderSignaturesView();
          else if (state.view === 'property' && state.selectedPropertyId) renderPropertyDetail(state.selectedPropertyId);
        };
      } catch (err) {
        showToast(err.message, true);
      }
    };
  }

  /* ---------------- PUBLIC FORMS, HISTORICAL AUDIT & ADMIN BACKUPS ---------------- */
  async function renderAuditAndFormsView() {
    const el = document.getElementById('viewContent');
    const [subsRes, logsRes, outboxRes] = await Promise.all([
      api('/api/form-submissions'),
      api('/api/audit-logs?limit=120'),
      api('/api/emails/outbox')
    ]);

    const forms = [
      { key: 'new-lead', title: 'New Lead Registration Form', path: '/forms/new-lead.html', desc: 'Intake distressed leads & initialize Stage 1 checklists.' },
      { key: 'buyer', title: 'Buyer Information Form', path: '/forms/buyer.html', desc: 'Capture criteria, conditional pre-approval & POF files.' },
      { key: 'seller', title: 'Seller Information Form', path: '/forms/seller.html', desc: 'Mortgage balance, hardship, conditional foreclosure & uploads.' },
      { key: 'investor', title: 'Investor Information Form', path: '/forms/investor.html', desc: 'Entity details, buy-box, ROI targets & capital proof.' }
    ];

    el.innerHTML = `
      <div class="card" style="margin-bottom:16px;">
        <div class="card-header">
          <div class="card-title-group">
            <div class="card-title-icon">${fi('form', true)}</div>
            <h2 class="card-title">4 Independent Public Data Collection Forms</h2>
          </div>
          ${state.user?.role === 'Admin' ? `<button id="downloadDbBackupBtn" class="btn btn-primary btn-sm">${fi('download')} Download Database Backup (.db)</button>` : ''}
        </div>
        <div class="card-body">
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px;">
            ${forms.map((f) => `
              <div style="border:1px solid var(--border);border-radius:12px;padding:14px;background:#faf9ff;">
                <strong style="display:block;margin-bottom:4px;">${esc(f.title)}</strong>
                <div style="font-size:12px;color:var(--text-muted);margin-bottom:10px;">${esc(f.desc)}</div>
                <div style="display:flex;gap:6px;">
                  <a href="${esc(f.path)}" target="_blank" class="btn btn-primary btn-sm">${fi('arrow-up-right-from-square')} Open Form</a>
                  <button class="btn btn-secondary btn-sm" data-copy-form="${esc(window.location.origin + f.path)}">${fi('copy')} Copy URL</button>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>

      <div style="display:flex;gap:8px;margin-bottom:14px;">
        <button class="btn btn-sm ${auditTab === 'submissions' ? 'btn-primary' : 'btn-secondary'}" data-audit-tab="submissions">Preserved Form Submissions (${subsRes.submissions.length})</button>
        <button class="btn btn-sm ${auditTab === 'logs' ? 'btn-primary' : 'btn-secondary'}" data-audit-tab="logs">Field-Level Change Audit Trail (${logsRes.logs.length})</button>
        <button class="btn btn-sm ${auditTab === 'emails' ? 'btn-primary' : 'btn-secondary'}" data-audit-tab="emails">Notification Email Outbox (${outboxRes.emails.length})</button>
      </div>

      <div class="card">
        <div class="card-body" id="auditTabBody"></div>
      </div>
    `;

    el.querySelectorAll('[data-copy-form]').forEach((b) => {
      b.onclick = () => {
        navigator.clipboard?.writeText(b.dataset.copyForm);
        showToast('Public form link copied');
      };
    });
    el.querySelectorAll('[data-audit-tab]').forEach((b) => {
      b.onclick = () => {
        auditTab = b.dataset.auditTab;
        renderAuditAndFormsView();
      };
    });

    if (document.getElementById('downloadDbBackupBtn')) {
      document.getElementById('downloadDbBackupBtn').onclick = () => {
        window.open('/api/admin/backup', '_blank');
      };
    }

    const bodyEl = document.getElementById('auditTabBody');
    if (auditTab === 'submissions') {
      bodyEl.innerHTML = subsRes.submissions.length === 0 ? '<p style="color:var(--text-muted);margin:0;">No form submissions captured yet.</p>' : `
        <div class="checklist-list">
          ${subsRes.submissions.map((s) => `
            <div class="checklist-row">
              <div>
                <strong>${esc(s.form_type.toUpperCase())}</strong> — ${esc(s.contact_name || s.submitter_name || 'Submitter')}
                <div style="font-size:12px;color:var(--text-muted);">${esc(s.submitter_email || '')} ${s.property_address ? `· Deal: ${esc(s.property_address)}` : ''} · ${esc(fmtDateTime(s.created_at))}</div>
              </div>
              <button class="btn btn-secondary btn-sm" data-inspect-sub="${esc(s.id)}">Inspect Payload</button>
            </div>
          `).join('')}
        </div>
      `;
      bodyEl.querySelectorAll('[data-inspect-sub]').forEach((b) => {
        b.onclick = () => {
          const s = subsRes.submissions.find((x) => x.id === b.dataset.inspectSub);
          if (s) openSubmissionInspectModal(s);
        };
      });
    } else if (auditTab === 'logs') {
      bodyEl.innerHTML = logsRes.logs.length === 0 ? '<p style="color:var(--text-muted);margin:0;">No change audit entries recorded yet.</p>' : `
        <div class="timeline">
          ${logsRes.logs.map((a) => `
            <div class="timeline-item">
              <div style="display:flex;justify-content:space-between;gap:8px;">
                <strong>${esc(a.summary)}</strong>
                <span class="badge badge-purple">${esc(a.entity_type)}:${esc(a.action)}</span>
              </div>
              ${(a.old_value !== null || a.new_value !== null) ? `<div style="font-size:12px;color:var(--text-muted);margin-top:3px;"><code>${esc(a.old_value ?? 'Empty')}</code> → <code>${esc(a.new_value ?? 'Empty')}</code></div>` : ''}
              <div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;">${esc(a.actor_name || 'System')} · ${esc(fmtDateTime(a.created_at))}</div>
            </div>
          `).join('')}
        </div>
      `;
    } else {
      bodyEl.innerHTML = outboxRes.emails.length === 0 ? '<p style="color:var(--text-muted);margin:0;">No automated emails triggered yet.</p>' : `
        <div class="checklist-list">
          ${outboxRes.emails.map((m) => `
            <div class="checklist-row">
              <div>
                <strong>${esc(m.subject)}</strong> ${statusBadge(m.status)}
                <div style="font-size:12px;color:var(--text-muted);">To: ${esc(m.recipient_email)} · ${esc(fmtDateTime(m.created_at))}</div>
                <div style="font-size:12px;margin-top:3px;white-space:pre-line;">${esc(m.body_text)}</div>
              </div>
            </div>
          `).join('')}
        </div>
      `;
    }
  }

  /* ---------------- PERSISTENT NOTIFICATIONS CENTER ---------------- */
  async function openNotificationsAndAlertsModal(urgentReminders, criticalForeclosures, overdueTasks) {
    const notifData = await api('/api/notifications?limit=25');
    const items = notifData.notifications || [];

    openModal(
      `Notification & Deadline Center (${notifData.unreadCount} unread)`,
      `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-secondary btn-sm" id="checkDeadlinesNowBtn">${fi('clock')} Scan Deadlines Now</button>
          <button class="btn btn-secondary btn-sm" id="markAllNotifsReadBtn">${fi('check')} Mark All Read</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:14px;max-height:60vh;overflow-y:auto;">
          <div>
            <h4 style="margin:0 0 8px;">${fi('bell')} System &amp; Assignment Notifications (${items.length})</h4>
            ${items.length === 0 ? '<p style="color:var(--text-muted);margin:0;">No notifications yet.</p>' : `
              <div class="checklist-list">
                ${items.map((n) => `
                  <div class="checklist-row" style="${n.is_read ? '' : 'border-left:3px solid var(--primary);background:#faf9ff;'}">
                    <div>
                      <strong>${esc(n.title)}</strong> ${n.is_read ? '' : '<span class="badge badge-info">New</span>'}
                      <div style="font-size:12px;color:var(--text-muted);">${esc(n.message)} · ${esc(fmtDateTime(n.created_at))}</div>
                    </div>
                  </div>
                `).join('')}
              </div>
            `}
          </div>

          <div>
            <h4 style="margin:0 0 8px;">${fi('alarm-exclamation')} Foreclosure &amp; Reminder Alerts (${criticalForeclosures.length + urgentReminders.length + overdueTasks.length})</h4>
            <div class="checklist-list">
              ${criticalForeclosures.map((f) => `
                <div class="checklist-row">
                  <div><strong>${esc(f.address)}</strong> · Foreclosure ${esc(f.foreclosure_date)}</div>
                  <button class="btn btn-secondary btn-sm" data-alert-prop="${esc(f.id)}">Open</button>
                </div>
              `).join('')}
              ${urgentReminders.map((r) => `
                <div class="checklist-row">
                  <div><strong>${esc(r.title)}</strong> <span style="font-size:12px;color:var(--text-muted);">(${esc(r.property_address)})</span></div>
                  <button class="btn btn-secondary btn-sm" data-alert-prop="${esc(r.property_id)}" data-alert-tab="reminders">Open</button>
                </div>
              `).join('')}
              ${overdueTasks.slice(0, 6).map((t) => `
                <div class="checklist-row">
                  <div><strong>${esc(t.title)}</strong> <span style="font-size:12px;color:var(--text-muted);">(${esc(t.property_address)} · ${t.daysOverdue}d overdue)</span></div>
                  <button class="btn btn-secondary btn-sm" data-alert-prop="${esc(t.property_id)}" data-alert-stage="${t.stage_id}">Inspect</button>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
      `,
      `<button class="btn btn-secondary" id="closeAlertsBtn">Close</button><button class="btn btn-primary" id="viewAllRemindersBtn">Open Reminders Queue</button>`,
      true
    );

    document.getElementById('closeAlertsBtn').onclick = closeModal;
    document.getElementById('viewAllRemindersBtn').onclick = () => {
      closeModal();
      navigate('accountability');
    };
    document.getElementById('checkDeadlinesNowBtn').onclick = async () => {
      const r = await api('/api/notifications/check-deadlines', { method: 'POST' });
      showToast(`Checked deadlines (${r.generated} new alert(s))`);
      openNotificationsAndAlertsModal(urgentReminders, criticalForeclosures, overdueTasks);
    };
    document.getElementById('markAllNotifsReadBtn').onclick = async () => {
      await api('/api/notifications/read-all', { method: 'POST' });
      showToast('All notifications marked read');
      openNotificationsAndAlertsModal(urgentReminders, criticalForeclosures, overdueTasks);
    };
    document.getElementById('modalCard').querySelectorAll('[data-alert-prop]').forEach((btn) => {
      btn.onclick = () => {
        closeModal();
        state.selectedPropertyTab = btn.dataset.alertTab || 'checklists';
        state.selectedStageInProperty = btn.dataset.alertStage ? Number(btn.dataset.alertStage) : null;
        navigate('property', { propertyId: btn.dataset.alertProp });
      };
    });
  }

  /* ---------------- PROPERTY WORKSPACE EXTENSIONS ---------------- */
  async function appendPropertyContactsAndSubmissionsPanel(container, data) {
    const p = data.property;
    const contactsRes = await api('/api/contacts');
    const allContacts = contactsRes.contacts || [];

    const wrapper = document.createElement('div');
    wrapper.style.marginTop = '16px';
    wrapper.innerHTML = `
      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <div class="card-title-group">
              <div class="card-title-icon">${fi('users', true)}</div>
              <h3 class="card-title">Associated Contacts (${(data.contacts || []).length})</h3>
            </div>
          </div>
          <div class="card-body">
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
              <select id="propAddContactSel" class="input-select" style="flex:1;min-width:170px;">
                <option value="">Link existing contact...</option>
                ${allContacts.map((c) => `<option value="${esc(c.id)}">${esc(c.full_name)} (${esc(c.category)})</option>`).join('')}
              </select>
              <select id="propAddContactRole" class="input-select" style="width:110px;">
                <option value="Seller">Seller</option>
                <option value="Buyer">Buyer</option>
                <option value="Investor">Investor</option>
                <option value="Lead Contact">Lead</option>
              </select>
              <button id="propLinkContactBtn" class="btn btn-secondary btn-sm">${fi('plus')} Link</button>
            </div>
            ${(data.contacts || []).length === 0 ? '<p style="color:var(--text-muted);margin:0;">No contacts linked yet.</p>' : `
              <div class="checklist-list">
                ${data.contacts.map((c) => `
                  <div class="checklist-row">
                    <div>
                      <strong>${esc(c.full_name)}</strong> ${categoryBadge(c.category)}
                      <div style="font-size:12px;color:var(--text-muted);">${esc(c.role_in_deal || '')} · ${esc(c.email || c.phone || '')}</div>
                    </div>
                    <button class="btn btn-secondary btn-sm" data-prop-open-contact="${esc(c.id)}">Profile</button>
                  </div>
                `).join('')}
              </div>
            `}
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div class="card-title-group">
              <div class="card-title-icon">${fi('form', true)}</div>
              <h3 class="card-title">Property Form Submissions (${(data.formSubmissions || []).length})</h3>
            </div>
          </div>
          <div class="card-body">
            ${(data.formSubmissions || []).length === 0 ? '<p style="color:var(--text-muted);margin:0;">No form submissions attached to this opportunity yet.</p>' : `
              <div class="checklist-list">
                ${data.formSubmissions.map((s) => `
                  <div class="checklist-row">
                    <div>
                      <strong>${esc(s.form_type.toUpperCase())} Form</strong>
                      <div style="font-size:12px;color:var(--text-muted);">${esc(s.submitter_name)} · ${esc(fmtDateTime(s.created_at))}</div>
                    </div>
                    <button class="btn btn-secondary btn-sm" data-prop-sub="${esc(s.id)}">Inspect</button>
                  </div>
                `).join('')}
              </div>
            `}
          </div>
        </div>
      </div>
    `;
    container.appendChild(wrapper);

    document.getElementById('propLinkContactBtn').onclick = async () => {
      const contactId = document.getElementById('propAddContactSel').value;
      const relationshipRole = document.getElementById('propAddContactRole').value;
      if (!contactId) return showToast('Select a contact first', true);
      await api(`/api/properties/${p.id}/contacts`, {
        method: 'POST',
        body: JSON.stringify({ contactId, relationshipRole })
      });
      showToast('Contact linked to opportunity');
      await renderPropertyDetail(p.id);
    };
    wrapper.querySelectorAll('[data-prop-open-contact]').forEach((b) => {
      b.onclick = () => openContactDetail(b.dataset.propOpenContact);
    });
    wrapper.querySelectorAll('[data-prop-sub]').forEach((b) => {
      b.onclick = () => {
        const sub = data.formSubmissions.find((s) => s.id === b.dataset.propSub);
        if (sub) openSubmissionInspectModal(sub);
      };
    });
  }

  function enhancePropertyDocumentsContainer(container, data) {
    const p = data.property;
    const panel = document.createElement('div');
    panel.className = 'card';
    panel.style.marginTop = '16px';
    panel.innerHTML = `
      <div class="card-header">
        <div class="card-title-group">
          <div class="card-title-icon">${fi('file-edit', true)}</div>
          <h3 class="card-title">Document Versioning &amp; Property E-Signatures (${(data.signatureRequests || []).length})</h3>
        </div>
        <button id="propSendEsignBtn" class="btn btn-primary btn-sm">${fi('plus')} Request E-Signature</button>
      </div>
      <div class="card-body">
        ${data.documents.length > 0 ? `
          <div style="margin-bottom:14px;">
            <strong style="font-size:12.5px;">Version Control &amp; Status Actions:</strong>
            <div class="checklist-list" style="margin-top:8px;">
              ${data.documents.map((doc) => `
                <div class="checklist-row">
                  <div>
                    <strong>${esc(doc.title)}</strong> <span class="badge badge-neutral">v${doc.version_number || 1}</span> ${statusBadge(doc.status)}
                    <div style="font-size:12px;color:var(--text-muted);">${esc(doc.original_filename)}</div>
                  </div>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <button class="btn btn-secondary btn-sm" data-doc-newver="${esc(doc.id)}">${fi('plus')} New Version</button>
                    <button class="btn btn-secondary btn-sm" data-doc-history="${esc(doc.id)}">${fi('time-past')} Versions</button>
                    <button class="btn btn-secondary btn-sm" data-doc-esign="${esc(doc.id)}">${fi('file-edit')} E-Sign</button>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}
        ${(data.signatureRequests || []).length === 0 ? '<p style="color:var(--text-muted);margin:0;">No signature requests sent for this opportunity yet.</p>' : `
          <strong style="font-size:12.5px;">Sent Signature Requests:</strong>
          <div class="checklist-list" style="margin-top:8px;">
            ${data.signatureRequests.map((sr) => `
              <div class="checklist-row">
                <div>
                  <strong>${esc(sr.title)}</strong> ${statusBadge(sr.status)}
                  <div style="font-size:12px;color:var(--text-muted);">${esc(sr.signer_name)} (${esc(sr.signer_email)}) · ${sr.signed_at ? `Signed ${esc(fmtDateTime(sr.signed_at))}` : `Sent ${esc(fmtDateTime(sr.created_at))}`}</div>
                </div>
                <div style="display:flex;gap:6px;">
                  <a href="/sign.html?token=${encodeURIComponent(sr.signing_token)}" target="_blank" class="btn btn-secondary btn-sm">Open Link</a>
                  ${sr.signed_document_id ? `<a href="/api/documents/${esc(sr.signed_document_id)}/download" target="_blank" class="btn btn-primary btn-sm">Signed PDF</a>` : ''}
                </div>
              </div>
            `).join('')}
          </div>
        `}
      </div>
    `;
    container.appendChild(panel);

    document.getElementById('propSendEsignBtn').onclick = () => openSendSignatureModal({
      propertyId: p.id,
      contactId: p.primary_contact_id || '',
      signerName: p.seller_name || '',
      signerEmail: p.seller_email || ''
    });
    panel.querySelectorAll('[data-doc-newver]').forEach((b) => {
      b.onclick = () => openNewVersionModal(b.dataset.docNewver, () => renderPropertyDetail(p.id));
    });
    panel.querySelectorAll('[data-doc-history]').forEach((b) => {
      b.onclick = () => openVersionHistoryModal(b.dataset.docHistory);
    });
    panel.querySelectorAll('[data-doc-esign]').forEach((b) => {
      b.onclick = () => {
        const doc = data.documents.find((d) => d.id === b.dataset.docEsign);
        openSendSignatureModal({
          propertyId: p.id,
          contactId: doc?.contact_id || p.primary_contact_id || '',
          signerName: p.seller_name || '',
          signerEmail: p.seller_email || '',
          sourceDocumentId: doc?.id,
          title: doc ? doc.title : undefined
        });
      };
    });
  }

  function appendPropertyFieldAuditLog(container, data) {
    const logs = data.auditLogs || [];
    if (logs.length === 0) return;
    const card = document.createElement('div');
    card.className = 'card';
    card.style.marginTop = '16px';
    card.innerHTML = `
      <div class="card-header">
        <div class="card-title-group">
          <div class="card-title-icon">${fi('shield-check', true)}</div>
          <h3 class="card-title">Field-Level Change Audit History (${logs.length})</h3>
        </div>
      </div>
      <div class="card-body">
        <div class="timeline">
          ${logs.map((a) => `
            <div class="timeline-item">
              <strong>${esc(a.summary)}</strong>
              ${(a.old_value !== null || a.new_value !== null) ? `<div style="font-size:12px;color:var(--text-muted);margin-top:2px;"><code>${esc(a.old_value ?? 'Empty')}</code> → <code>${esc(a.new_value ?? 'Empty')}</code></div>` : ''}
              <div style="font-size:11.5px;color:var(--text-muted);margin-top:3px;">${esc(a.actor_name || 'System')} · ${esc(fmtDateTime(a.created_at))}</div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
    container.appendChild(card);
  }

  return {
    renderContactsView,
    openContactDetail,
    renderSignaturesView,
    renderAuditAndFormsView,
    openNotificationsAndAlertsModal,
    appendPropertyContactsAndSubmissionsPanel,
    enhancePropertyDocumentsContainer,
    appendPropertyFieldAuditLog
  };
}

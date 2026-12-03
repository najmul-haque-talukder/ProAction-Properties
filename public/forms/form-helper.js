(function () {
  function getQueryParam(key) {
    return new URLSearchParams(window.location.search).get(key) || '';
  }

  function initConditionalSections(form) {
    function sync() {
      form.querySelectorAll('[data-show-when]').forEach((el) => {
        const spec = el.getAttribute('data-show-when') || '';
        const [fieldName, rawValues] = spec.split('=');
        const accepted = (rawValues || '').split('|').map((v) => v.trim());
        let actual = '';
        const inputs = form.querySelectorAll(`[name="${fieldName}"]`);
        inputs.forEach((inp) => {
          if (inp.type === 'radio' || inp.type === 'checkbox') {
            if (inp.checked) actual = inp.value;
          } else {
            actual = inp.value;
          }
        });
        const visible = accepted.includes(actual);
        el.classList.toggle('hidden', !visible);
        el.querySelectorAll('input, select, textarea').forEach((child) => {
          if (child.hasAttribute('data-req-when-visible')) {
            child.required = visible;
          }
        });
      });
    }
    form.addEventListener('change', sync);
    sync();
  }

  function bindPublicForm(formId, formType, options = {}) {
    const form = document.getElementById(formId);
    if (!form) return;

    const prePropId = getQueryParam('propertyId');
    if (prePropId && form.querySelector('[name="propertyId"]')) {
      form.querySelector('[name="propertyId"]').value = prePropId;
    }

    initConditionalSections(form);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('formError');
      const okBox = document.getElementById('formSuccess');
      if (errBox) errBox.classList.add('hidden');
      if (okBox) okBox.classList.add('hidden');

      const email = (form.querySelector('[name="email"]')?.value || '').trim();
      const phone = (form.querySelector('[name="phone"]')?.value || '').trim();
      if (!email && !phone) {
        if (errBox) {
          errBox.textContent = 'Please provide at least an email address or a phone number so our team can contact you.';
          errBox.classList.remove('hidden');
          errBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        return;
      }

      const btn = form.querySelector('button[type="submit"]');
      const origHtml = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = '<i class="fi fi-rr-spinner"></i> Submitting...';

      try {
        const fd = new FormData();
        const checkboxesByName = new Map();
        Array.from(form.elements).forEach((el) => {
          if (!el.name || el.disabled) return;
          if (el.type === 'file') {
            Array.from(el.files || []).forEach((f) => fd.append('files', f));
            return;
          }
          if (el.type === 'checkbox') {
            if (!checkboxesByName.has(el.name)) checkboxesByName.set(el.name, []);
            if (el.checked) checkboxesByName.get(el.name).push(el.value || 'Yes');
            return;
          }
          if (el.type === 'radio') {
            if (el.checked) fd.append(el.name, el.value);
            return;
          }
          if (el.value !== '') {
            fd.append(el.name, el.value.trim ? el.value.trim() : el.value);
          }
        });
        checkboxesByName.forEach((vals, name) => {
          if (vals.length > 0) fd.append(name, vals.join(', '));
        });

        const res = await fetch(`/api/forms/${encodeURIComponent(formType)}`, {
          method: 'POST',
          body: fd
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Submission failed.');

        if (okBox) {
          const detail = document.getElementById('formSuccessMeta');
          if (detail) {
            detail.textContent = `Reference: ${data.submissionId} • Contact: ${data.contact?.full_name || 'Saved'}${data.propertyId ? ` • Opportunity Created: ${data.propertyId}` : ''}${data.attachments?.length ? ` • ${data.attachments.length} file(s) uploaded` : ''}`;
          }
          okBox.classList.remove('hidden');
          okBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        form.reset();
        initConditionalSections(form);
        if (options.onSuccess) options.onSuccess(data);
      } catch (err) {
        if (errBox) {
          errBox.textContent = err.message;
          errBox.classList.remove('hidden');
          errBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else {
          alert(err.message);
        }
      } finally {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    });
  }

  window.ProActionPublicForms = { bindPublicForm };
})();

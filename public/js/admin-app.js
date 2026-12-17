(function () {
  'use strict';

  // Reorganize into 4 clean tabs: daily / approvals / studies / settings.
  // Move the daily-expenses section, ledger card and commissions card into the daily tab.
  const dailyPanel = document.getElementById('adminTabDashboard');
  dailyPanel.appendChild(document.getElementById('expenseSection'));
  const ledgerPanel = document.getElementById('adminTabLedger');
  if (ledgerPanel) {
    [...ledgerPanel.children].forEach((child) => {
      if (child.id !== 'expenseMount') dailyPanel.appendChild(child);
    });
  }
  // Studies & prices tab.
  document.getElementById('adminTabPresets').appendChild(document.getElementById('templateSection'));
  // Settings & security tab.
  const usersPanel = document.getElementById('adminTabUsers');
  usersPanel.classList.remove('hidden');
  document.getElementById('adminTabBranding').append(usersPanel, document.getElementById('backupSection'));
  document.querySelectorAll('[data-admin-tab]').forEach(button => {
    const panel = document.getElementById(button.getAttribute('aria-controls'));
    button.id = 'tab-' + button.dataset.adminTab;
    if (panel) { panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', button.id); }
    button.addEventListener('keydown', event => {
      const tabs = [...document.querySelectorAll('[data-admin-tab]')];
      let index = tabs.indexOf(button);
      if (event.key === 'ArrowLeft') index = (index + 1) % tabs.length;
      else if (event.key === 'ArrowRight') index = (index + tabs.length - 1) % tabs.length;
      else if (event.key === 'Home') index = 0;
      else if (event.key === 'End') index = tabs.length - 1;
      else return;
      event.preventDefault(); tabs[index].click(); tabs[index].focus();
    });
  });

  const MODALITY_COLORS = {
    'X-Ray': '#0d9488',
    'CT': '#0284c7',
    'MRI': '#4f46e5',
    'US': '#d97706',
    'LAB': '#0f766e',
    'CLINIC': '#1d4ed8',
    'PHYSIO': '#059669'
  };

  const state = {
    period: 'today',
    templates: [],
    templatesMap: new Map(),
    expenses: []
  };

  const els = {
    statStudiesCount: document.getElementById('statStudiesCount'),
    statPatientsCount: document.getElementById('statPatientsCount'),
    statTotalRevenue: document.getElementById('statTotalRevenue'),
    statRemaining: document.getElementById('statRemaining'),
    statCollected: document.getElementById('statCollected'),
    statExpenses: document.getElementById('statExpenses'),
    statExpensesCount: document.getElementById('statExpensesCount'),
    statNetProfit: document.getElementById('statNetProfit'),
    statNetCash: document.getElementById('statNetCash'),
    statRefunds: document.getElementById('statRefunds'),
    modalityDonutSvg: document.getElementById('modalityDonutSvg'),
    donutCenterCount: document.getElementById('donutCenterCount'),
    modalityBreakdown: document.getElementById('modalityBreakdown'),
    paymentBreakdown: document.getElementById('paymentBreakdown'),
    networkAddressesList: document.getElementById('networkAddressesList'),

    expenseForm: document.getElementById('expenseForm'),
    expTitle: document.getElementById('exp_title'),
    expAmount: document.getElementById('exp_amount'),
    expCategory: document.getElementById('exp_category'),
    expensesTableBody: document.getElementById('expensesTableBody'),
    expensesTableTotal: document.getElementById('expensesTableTotal'),

    adminTplModFilter: document.getElementById('adminTplModFilter'),
    adminTplCount: document.getElementById('adminTplCount'),
    adminTemplatesBody: document.getElementById('adminTemplatesBody'),
    openNewTemplateBtn: document.getElementById('openNewTemplateBtn'),
    tplFormHeading: document.getElementById('tplFormHeading'),
    cancelTplEditBtn: document.getElementById('cancelTplEditBtn'),
    templateForm: document.getElementById('templateForm'),
    tplId: document.getElementById('tpl_id'),
    tplModality: document.getElementById('tpl_modality'),
    tplTitle: document.getElementById('tpl_title'),
    tplBody: document.getElementById('tpl_body'),
    saveTplBtn: document.getElementById('saveTplBtn'),

    restoreForm: document.getElementById('restoreForm'),
    restoreFileInput: document.getElementById('restoreFileInput'),
    restoreBtn: document.getElementById('restoreBtn')
  };

  async function loadStats() { return refreshFinancial(); }

  function renderModalityCharts(byModality, totalStudies) {
    const order = ['X-Ray', 'CT', 'MRI', 'US'];
    els.donutCenterCount.textContent = totalStudies;

    // Render SVG Donut
    const radius = 66;
    const circumference = 2 * Math.PI * radius;
    let svgContent = `<circle cx="90" cy="90" r="${radius}" fill="none" stroke="#e2e8f0" stroke-width="18" />`;

    if (totalStudies > 0) {
      let offset = 0;
      for (const mod of order) {
        const count = (byModality[mod] && byModality[mod].count) || 0;
        if (count <= 0) continue;
        const fraction = count / totalStudies;
        const dash = fraction * circumference;
        const gap = circumference - dash;
        svgContent += `<circle cx="90" cy="90" r="${radius}" fill="none" stroke="${MODALITY_COLORS[mod]}" stroke-width="18" stroke-dasharray="${dash.toFixed(2)} ${gap.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" stroke-linecap="butt" />`;
        offset += dash;
      }
    }
    els.modalityDonutSvg.innerHTML = svgContent;

    // Render Bars
    els.modalityBreakdown.innerHTML = order.map((mod) => {
      const item = byModality[mod] || { count: 0, revenue: 0 };
      const pct = totalStudies > 0 ? Math.round((item.count / totalStudies) * 100) : 0;
      const color = MODALITY_COLORS[mod];
      return `
        <div>
          <div class="flex items-center justify-between text-xs mb-1.5">
            <div class="font-bold text-[#0B1F3A] flex items-center gap-2">
              <span class="w-2.5 h-2.5 rounded-sm inline-block shrink-0" style="background:${color}"></span>
              <span class="font-mono">${RIS.escapeHtml(mod)}</span>
              <span class="text-slate-400 font-normal">·</span>
              <span class="font-medium text-slate-600">${RIS.escapeHtml(RIS.modalityTitle(mod))}</span>
            </div>
            <div class="font-mono tabular-nums text-slate-700">
              <span class="font-bold text-[#0B1F3A]">${item.count}</span> (${pct}%)
              <span class="text-slate-300 mx-1">·</span>
              <span>${RIS.escapeHtml(RIS.formatCurrency(item.revenue))}</span>
            </div>
          </div>
          <div class="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div class="h-full rounded-full transition-all duration-500" style="width:${pct}%; background:${color}"></div>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderPaymentBreakdown(byPayment) {
    const methods = ['Cash', 'InstaPay', 'Vodafone Cash', 'Insurance'];
    els.paymentBreakdown.innerHTML = methods.map((m) => {
      const item = byPayment[m] || { count: 0, collected: 0 };
      return `
        <div class="border border-slate-200/80 rounded-xl p-3.5 bg-slate-50/70">
          <div class="text-xs text-slate-500 font-medium">${RIS.escapeHtml(RIS.paymentMethodLabel(m))}</div>
          <div class="font-display text-lg font-extrabold text-[#0B1F3A] font-mono tabular-nums mt-1">${RIS.escapeHtml(RIS.formatCurrency(item.collected))}</div>
          <div class="text-[11px] text-slate-500 mt-0.5 tabular-nums">${item.count} فحص</div>
        </div>
      `;
    }).join('');
  }

  async function loadNetworkInfo() {
    try {
      const info = await RIS.apiFetch('/api/network-info');
      if (!info.lan_addresses || !info.lan_addresses.length) {
        els.networkAddressesList.innerHTML = `
          <div class="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            <span>${RIS.escapeHtml(info.localhost)}</span>
            <button type="button" data-copy-url="${RIS.escapeHtml(info.localhost)}" class="text-teal-700 font-sans font-bold text-[11px] hover:underline">نسخ</button>
          </div>
        `;
        return;
      }
      els.networkAddressesList.innerHTML = info.lan_addresses.map((net) => `
        <div class="bg-slate-50 border border-slate-200/80 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
          <div class="min-w-0">
            <div class="text-[#0B1F3A] font-bold truncate">${RIS.escapeHtml(net.doctor_url)}</div>
            <div class="text-[10px] text-slate-500 truncate">${RIS.escapeHtml(net.interface)} · Admin: ${RIS.escapeHtml(net.admin_url)}</div>
          </div>
          <button type="button" data-copy-url="${RIS.escapeHtml(net.doctor_url)}" class="px-2.5 py-1 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg text-teal-700 font-sans font-bold text-[11px] shrink-0">
            نسخ رابط الطبيب
          </button>
        </div>
      `).join('');
    } catch (_err) {
      els.networkAddressesList.textContent = window.location.origin;
    }
  }

  els.networkAddressesList?.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-copy-url]');
    if (!btn) return;
    try {
      await navigator.clipboard.writeText(btn.dataset.copyUrl);
      RIS.showToast('تم نسخ رابط الشبكة المحلية بنجاح', 'success', 2200);
    } catch (_err) {
      RIS.showToast(btn.dataset.copyUrl, 'info', 3500);
    }
  });

  // ─── Expenses CRUD ──────────────────────────────────────────────────────

  async function loadExpenses() {
    try {
      await refreshFinancial();
      const rows = finance.expenses;
      state.expenses = rows;
      const total = rows.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
      els.expensesTableTotal.textContent = `إجمالي المعروض: ${RIS.formatCurrency(total)}`;

      if (!rows.length) {
        els.expensesTableBody.innerHTML = `<tr><td colspan="5" class="py-10 text-center text-xs text-slate-400">لا توجد مصروفات مسجلة في هذه الفترة.</td></tr>`;
        return;
      }

      els.expensesTableBody.innerHTML = rows.map((ex) => `
        <tr class="hover:bg-slate-50/80 transition-colors">
          <td class="py-3 px-3.5 text-xs text-slate-500 whitespace-nowrap tabular-nums">${RIS.escapeHtml(RIS.formatDateTime(ex.created_at))}</td>
          <td class="py-3 px-3.5 font-semibold text-[#0B1F3A]">${RIS.escapeHtml(ex.title)}</td>
          <td class="py-3 px-3.5 text-xs text-slate-600 whitespace-nowrap">${RIS.escapeHtml(ex.category)}</td>
          <td class="py-3 px-3.5 font-mono font-bold text-rose-700 whitespace-nowrap tabular-nums">${RIS.escapeHtml(RIS.formatCurrency(ex.amount))}</td>
          <td class="py-3 px-3.5 text-left whitespace-nowrap">
            ${ex.doctor_payout_id ? `<span class="text-xs text-slate-500">صرف طبيب #${ex.doctor_payout_id} — محفوظ نهائياً</span>` : `<button type="button" data-exp-del="${ex.id}" class="text-xs font-semibold text-rose-600 hover:text-rose-800 hover:underline">حذف</button>`}
          </td>
        </tr>
      `).join('');
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  }

  els.expenseForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await RIS.apiFetch('/api/expenses', {
        method: 'POST',
        body: {
          title: [els.expTitle.value.trim(), document.getElementById('exp_note').value.trim()].filter(Boolean).join(' — '),
          amount: Number(els.expAmount.value),
          category: els.expCategory.value
        }
      });
      els.expenseForm.reset();
      RIS.showToast('تم تسجيل المصروف بنجاح', 'success');
      await Promise.all([loadExpenses(), loadStats()]);
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  });

  els.expensesTableBody?.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-exp-del]');
    if (!btn) return;
    const ok = await RIS.showConfirmModal({
      title: 'حذف المصروف',
      message: 'هل تريد حذف هذا المصروف من السجل المالي؟',
      confirmLabel: 'حذف',
      dangerous: true
    });
    if (!ok) return;
    try {
      await RIS.apiFetch(`/api/expenses/${btn.dataset.expDel}`, { method: 'DELETE' });
      RIS.showToast('تم حذف المصروف', 'success');
      await Promise.all([loadExpenses(), loadStats()]);
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  });

  // ─── Templates CRUD ─────────────────────────────────────────────────────

  async function loadTemplates() {
    try {
      const rows = await RIS.apiFetch('/api/templates');
      state.templates = rows;
      state.templatesMap = new Map(rows.map((t) => [String(t.id), t]));
      renderTemplatesTable();
      syncPresetTemplateSelect();
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  }

  function renderTemplatesTable() {
    const modFilter = els.adminTplModFilter.value;
    const filtered = modFilter
      ? state.templates.filter((t) => t.modality === modFilter)
      : state.templates;
    els.adminTplCount.textContent = `${filtered.length} قالب`;

    if (!filtered.length) {
      els.adminTemplatesBody.innerHTML = `<tr><td colspan="3" class="py-10 text-center text-xs text-slate-400">لا توجد قوالب لهذا الجهاز.</td></tr>`;
      return;
    }

    els.adminTemplatesBody.innerHTML = filtered.map((t) => `
      <tr class="hover:bg-teal-50/35 transition-colors">
        <td class="py-3 px-3.5 font-mono text-xs font-bold text-teal-700 whitespace-nowrap">${RIS.escapeHtml(t.modality)}</td>
        <td class="py-3 px-3.5 text-xs font-semibold text-[#0B1F3A]" dir="ltr">${RIS.escapeHtml(t.title)}</td>
        <td class="py-3 px-3.5 text-left whitespace-nowrap">
          <div class="flex items-center justify-end gap-3">
            <button type="button" data-tpl-edit="${t.id}" class="text-xs font-bold text-teal-700 hover:underline">تعديل</button>
            <button type="button" data-tpl-del="${t.id}" class="text-xs font-semibold text-rose-600 hover:underline">حذف</button>
          </div>
        </td>
      </tr>
    `).join('');
  }

  function resetTemplateForm() {
    els.tplId.value = '';
    els.templateForm.reset();
    els.tplFormHeading.textContent = 'إضافة قالب جديد';
    els.saveTplBtn.textContent = 'حفظ القالب';
    els.cancelTplEditBtn.classList.add('hidden');
  }

  els.openNewTemplateBtn?.addEventListener('click', () => {
    resetTemplateForm();
    els.tplTitle.focus();
  });
  els.cancelTplEditBtn?.addEventListener('click', resetTemplateForm);
  els.adminTplModFilter?.addEventListener('change', renderTemplatesTable);

  els.adminTemplatesBody?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('button[data-tpl-edit]');
    if (editBtn) {
      const tpl = state.templatesMap.get(editBtn.dataset.tplEdit);
      if (!tpl) return;
      els.tplId.value = tpl.id;
      els.tplModality.value = tpl.modality;
      els.tplTitle.value = tpl.title;
      els.tplBody.value = tpl.template_body;
      els.tplFormHeading.textContent = `تعديل القالب (#${tpl.id})`;
      els.saveTplBtn.textContent = 'تحديث القالب';
      els.cancelTplEditBtn.classList.remove('hidden');
      els.tplTitle.focus();
      return;
    }

    const delBtn = e.target.closest('button[data-tpl-del]');
    if (delBtn) {
      const tpl = state.templatesMap.get(delBtn.dataset.tplDel);
      if (!tpl) return;
      const ok = await RIS.showConfirmModal({
        title: 'حذف قالب التقرير',
        message: `هل تريد حذف القالب "${tpl.title}"؟`,
        confirmLabel: 'حذف القالب',
        dangerous: true
      });
      if (!ok) return;
      try {
        await RIS.apiFetch(`/api/templates/${tpl.id}`, { method: 'DELETE' });
        RIS.showToast('تم حذف القالب بنجاح', 'success');
        if (String(els.tplId.value) === String(tpl.id)) resetTemplateForm();
        await loadTemplates();
      } catch (err) {
        RIS.showToast(err.message, 'error');
      }
    }
  });

  els.templateForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = els.tplId.value;
    const payload = {
      modality: els.tplModality.value,
      title: els.tplTitle.value.trim(),
      template_body: els.tplBody.value.trim()
    };

    try {
      if (editId) {
        await RIS.apiFetch(`/api/templates/${editId}`, { method: 'PUT', body: payload });
        RIS.showToast('تم تحديث قالب التقرير بنجاح', 'success');
      } else {
        await RIS.apiFetch('/api/templates', { method: 'POST', body: payload });
        RIS.showToast('تمت إضافة القالب الجديد بنجاح', 'success');
      }
      resetTemplateForm();
      await loadTemplates();
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  });

  // ─── Database Restore ───────────────────────────────────────────────────

  els.restoreForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const file = els.restoreFileInput.files && els.restoreFileInput.files[0];
    if (!file) {
      RIS.showToast('اختر نسخة شاملة (.zip) أولاً', 'warning');
      return;
    }

    if (!/\.zip$/i.test(file.name)) {
      RIS.showToast('تقبل الاستعادة النسخ الشاملة بصيغة ZIP فقط.', 'warning'); return;
    }
    const ok = await RIS.showConfirmModal({
      title: 'تأكيد الاستعادة الشاملة',
      message: `سيتم استبدال قاعدة البيانات والمرفقات وهوية المركز بالنسخة "${file.name}" وحذف الملفات الأحدث، وستُغلق الجلسات وتُعاد تهيئة الشاشات المفتوحة. احتفظ بأي عمل غير محفوظ أولاً. يحتفظ النظام بنسخة أمان شاملة تلقائية. هل تريد المتابعة؟`,
      confirmLabel: 'نعم، استعادة الآن', dangerous: true
    });
    if (!ok) return;

    els.restoreBtn.disabled = true;
    els.restoreBtn.textContent = 'جاري الاستعادة...';
    try {
      const formData = new FormData();
      formData.append('backup', file);
      const result = await RIS.apiFetch('/api/restore/full', {
        method: 'POST',
        body: formData
      });
      els.restoreForm.reset();
      RIS.showToast(result.message || 'تمت استعادة قاعدة البيانات بنجاح', 'success');
      window.location.reload();
    } catch (err) {
      RIS.showToast(err.message, 'error');
    } finally {
      els.restoreBtn.disabled = false;
      els.restoreBtn.textContent = 'استعادة النسخة المحددة';
    }
  });

  // ─── Period Switching ───────────────────────────────────────────────────

  document.querySelectorAll('.period-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.period === 'custom') {
        document.getElementById('customDateForm').classList.remove('hidden');
        document.getElementById('financeFrom').focus();
        return;
      }
      document.getElementById('customDateForm').classList.add('hidden');
      state.period = btn.dataset.period;
      loadExpenses();
      loadDurableFinance();

    });
  });

  // ─── Admin Tabs & Branding Settings Studio ──────────────────────────────

  const SAMPLE_PREVIEW_STUDY = {
    include_signature: true,
    full_name: 'أحمد محمد عبد الله',
    age: 42,
    gender: 'ذكر',
    phone: '01012345678',
    patient_code: '1001',
    accession_number: 'ACC-2026-0891',
    modality: 'CT',
    study_name: 'CT Brain (Non-Contrast)',
    referring_doctor: 'د. خالد عبد العزيز',
    price: 650,
    paid_amount: 650,
    remaining_amount: 0,
    payment_method: 'Cash',
    created_at: new Date().toISOString(),
    report_text:
      '<h3>TECHNIQUE</h3><p>Non-contrast axial helical CT images of the brain were obtained from skull base to vertex.</p>' +
      '<h3>FINDINGS</h3><ul><li>Normal gray-white matter differentiation with no acute intracranial hemorrhage or mass effect.</li>' +
      '<li>Ventricular system and basal cisterns are normal in size and configuration.</li>' +
      '<li>Visualized paranasal sinuses and mastoid air cells are clear.</li></ul>' +
      '<h3>IMPRESSION</h3><p><b>Normal non-contrast CT study of the brain.</b></p>'
  };

  const brandingEls = {
    tabDashboard: document.getElementById('adminTabDashboard'),
    tabPresets: document.getElementById('adminTabPresets'),
    tabBranding: document.getElementById('adminTabBranding'),
    tabUsers: document.getElementById('adminTabUsers'),
    tabChanges: document.getElementById('adminTabChanges'),
    managerPinInput: document.getElementById('set_manager_pin'),
    managerPinConfirm: document.getElementById('set_manager_pin_confirm'),
    pendingApprovalsCount: document.getElementById('pendingApprovalsCount'),
    reloadApprovalsBtn: document.getElementById('reloadApprovalsBtn'),
    approvalsAlert: document.getElementById('approvalsAlert'),
    approvalsBody: document.getElementById('approvalsBody'),
    reloadAuditBtn: document.getElementById('reloadAuditBtn'),
    auditBody: document.getElementById('auditBody'),
    adminDailyExpenseTotal: document.getElementById('adminDailyExpenseTotal'),
    adminDailyExpenseBody: document.getElementById('adminDailyExpenseBody'),
    reloadDailyExpensesBtn: document.getElementById('reloadDailyExpensesBtn'),
    form: document.getElementById('brandingSettingsForm'),
    reloadBtn: document.getElementById('reloadBrandingBtn'),
    saveBtn: document.getElementById('saveBrandingBtn'),
    centerNameAr: document.getElementById('set_center_name_ar'),
    centerNameEn: document.getElementById('set_center_name_en'),
    tagline: document.getElementById('set_tagline'),
    licenseHardwareId: document.getElementById('licenseHardwareIdDisplay'),
    copyHardwareIdBtn: document.getElementById('copyHardwareIdBtn'),
    licenseActiveMode: document.getElementById('licenseActiveModeDisplay'),
    licenseExpiryBadge: document.getElementById('licenseExpiryStatusBadge'),
    licenseValidityDate: document.getElementById('licenseValidityDateDisplay'),
    licenseDetailSummary: document.getElementById('licenseDetailSummary'),
    licenseForm: document.getElementById('licenseActivateForm'),
    licenseKeyInput: document.getElementById('licenseKeyInput'),
    pasteLicenseKeyBtn: document.getElementById('pasteLicenseKeyBtn'),
    activateLicenseBtn: document.getElementById('activateLicenseBtn'),
    licenseFeedbackMsg: document.getElementById('licenseFeedbackMsg'),
    address: document.getElementById('set_address'),
    phones: document.getElementById('set_phones'),
    doctorName: document.getElementById('set_doctor_name'),
    doctorTitle: document.getElementById('set_doctor_title'),
    receiptFooterNote: document.getElementById('set_receipt_footer_note'),
    logoPreview: document.getElementById('brandingLogoPreview'),
    logoInput: document.getElementById('brandingLogoInput'),
    pickLogoBtn: document.getElementById('pickLogoBtn'),
    resetLogoBtn: document.getElementById('resetLogoBtn'),
    logoStatus: document.getElementById('brandingLogoStatus'),
    modeRadios: document.querySelectorAll('input[name="use_custom_letterhead"]'),
    modeCardAuto: document.getElementById('modeCardAuto'),
    modeCardCustom: document.getElementById('modeCardCustom'),
    customControls: document.getElementById('customLetterheadControls'),
    letterheadInput: document.getElementById('brandingLetterheadInput'),
    pickLetterheadBtn: document.getElementById('pickLetterheadBtn'),
    clearLetterheadBtn: document.getElementById('clearLetterheadBtn'),
    letterheadStatus: document.getElementById('brandingLetterheadStatus'),
    topMargin: document.getElementById('set_top_margin_mm'),
    topMarginValue: document.getElementById('topMarginValue'),
    bottomMargin: document.getElementById('set_bottom_margin_mm'),
    bottomMarginValue: document.getElementById('bottomMarginValue'),
    previewSummary: document.getElementById('previewModeSummary'),
    previewViewport: document.getElementById('brandingPreviewViewport'),
    previewScaleOuter: document.getElementById('brandingPreviewScaleOuter'),
    previewScaleInner: document.getElementById('brandingPreviewScaleInner')
  };

  const brandingState = {
    activeTab: ({users:'settings', licenseSystemCard:'settings'}[location.hash.slice(1)] || (['daily','debts','commissions','approvals','studies','settings'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'daily')),
    previewType: 'a4',
    saved: RIS.getCenterSettings(),
    authoritativeLicense: null,
    logoFile: null,
    logoObjectUrl: '',
    removeLogo: false,
    letterheadFile: null,
    letterheadObjectUrl: '',
    removeLetterhead: false
  };

  function switchAdminTab(tabName) {
    brandingState.activeTab = ['daily', 'debts', 'commissions', 'approvals', 'studies', 'settings', 'system'].includes(tabName) ? tabName : 'daily';
    for (const [key, id] of Object.entries({daily:'adminTabDashboard', debts:'adminTabDebts', commissions:'adminTabCommissions', approvals:'adminTabChanges', studies:'adminTabPresets', settings:'adminTabBranding', system:'adminTabSystem'})) {
      document.getElementById(id)?.classList.toggle('hidden', key !== brandingState.activeTab);
    }
    document.querySelectorAll('.admin-tab-btn').forEach((btn) => {
      const isActive = btn.dataset.adminTab === brandingState.activeTab;
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      btn.tabIndex = isActive ? 0 : -1;
      btn.className = isActive
        ? 'admin-tab-btn is-active px-4 py-2.5 text-sm font-extrabold rounded-xl bg-[#0F766E] text-white border-[1.5px] border-[#0F766E] shadow-md transition-colors whitespace-nowrap'
        : 'admin-tab-btn px-4 py-2.5 text-sm font-bold rounded-xl bg-[#F8FAFC] text-[#1E293B] border-[1.5px] border-[#94A3B8] hover:bg-white hover:border-[#0F766E] hover:text-[#0F766E] transition-colors whitespace-nowrap';
    });

    history.replaceState(null, '', '#' + brandingState.activeTab);
    if (brandingState.activeTab === 'settings') requestAnimationFrame(renderBrandingPreview);
    if (brandingState.activeTab === 'debts' && typeof loadAdminDebtsHub === 'function') loadAdminDebtsHub(true);
    if (brandingState.activeTab === 'commissions' && typeof loadReferringCommissions === 'function') loadReferringCommissions();
    if (brandingState.activeTab === 'system' && window.MedCoreSystemAdmin && typeof window.MedCoreSystemAdmin.load === 'function') window.MedCoreSystemAdmin.load();
  }
  window.addEventListener('hashchange', () => switchAdminTab(location.hash.slice(1)));

  document.querySelectorAll('.admin-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchAdminTab(btn.dataset.adminTab));
  });

  function revokeObjectUrl(key) {
    if (brandingState[key]) {
      try {
        URL.revokeObjectURL(brandingState[key]);
      } catch (_) {}
      brandingState[key] = '';
    }
  }

  function getSelectedLetterheadMode() {
    const checked = document.querySelector('input[name="use_custom_letterhead"]:checked');
    return checked && checked.value === '1' ? 1 : 0;
  }

  function syncModeCardsUi() {
    const isCustom = getSelectedLetterheadMode() === 1;
    brandingEls.modeCardAuto.className = !isCustom
      ? 'cursor-pointer rounded-xl border-2 border-teal-600 bg-teal-50/50 p-3.5 transition-all block'
      : 'cursor-pointer rounded-xl border-2 border-slate-200 bg-white hover:border-slate-300 p-3.5 transition-all block';
    brandingEls.modeCardCustom.className = isCustom
      ? 'cursor-pointer rounded-xl border-2 border-teal-600 bg-teal-50/50 p-3.5 transition-all block'
      : 'cursor-pointer rounded-xl border-2 border-slate-200 bg-white hover:border-slate-300 p-3.5 transition-all block';
    brandingEls.customControls.classList.remove('hidden');
  }

  function buildDraftSettings() {
    const activeLogoPath = brandingState.logoObjectUrl
      ? brandingState.logoObjectUrl
      : brandingState.removeLogo
        ? RIS.DEFAULT_CENTER_SETTINGS.logo_path
        : brandingState.saved.logo_path || RIS.DEFAULT_CENTER_SETTINGS.logo_path;

    const activeLetterheadPath = brandingState.letterheadObjectUrl
      ? brandingState.letterheadObjectUrl
      : brandingState.removeLetterhead
        ? ''
        : brandingState.saved.letterhead_path || '';

    return {
      receipt_paper_size: document.getElementById('set_receipt_paper_size').value,
      report_paper_size: document.getElementById('set_report_paper_size').value,
      print_mode: document.getElementById('set_print_mode').value,
      center_name_ar: brandingEls.centerNameAr.value.trim() || RIS.DEFAULT_CENTER_SETTINGS.center_name_ar,
      center_name_en: brandingEls.centerNameEn.value.trim() || RIS.DEFAULT_CENTER_SETTINGS.center_name_en,
      facility_type: brandingState.saved.facility_mode || brandingState.saved.facility_type || 'radiology',
      tagline: brandingEls.tagline.value.trim(),
      address: brandingEls.address.value.trim(),
      phones: brandingEls.phones.value.trim(),
      logo_path: activeLogoPath,
      letterhead_path: activeLetterheadPath,
      use_custom_letterhead: getSelectedLetterheadMode(),
      top_margin_mm: Number(brandingEls.topMargin.value) || 0,
      bottom_margin_mm: Number(brandingEls.bottomMargin.value) || 0,
      default_doctor_name: brandingEls.doctorName.value.trim() || RIS.DEFAULT_CENTER_SETTINGS.default_doctor_name,
      default_doctor_title: brandingEls.doctorTitle.value.trim() || RIS.DEFAULT_CENTER_SETTINGS.default_doctor_title,
      receipt_footer_note: brandingEls.receiptFooterNote.value.trim()
    };
  }

  function renderLicensePanel(licenseOrSettings) {
    const licenseCard = document.getElementById('licenseSystemCard');
    if (licenseCard) licenseCard.classList.add('hidden');
    const src = licenseOrSettings || RIS.getCenterSettings();
    const rawMode = String(src.facility_mode || src.facility_type || 'radiology').trim().toLowerCase();
    const mode = ['radiology', 'lab', 'clinic', 'physio', 'polyclinic'].includes(rawMode) ? rawMode : 'radiology';
    if (RIS.facilityMode) {
      RIS.facilityMode.applyAdminModeUI(document, {
        ...RIS.getCenterSettings(),
        facility_mode: mode,
        facility_type: mode,
        licensed_features: Array.isArray(src.features) ? src.features : RIS.getCenterSettings().licensed_features,
        license_active: true
      });
    }
  }

  async function refreshLicenseStatus() {
    try {
      const lic = await RIS.apiFetch('/api/license/status');
      brandingState.authoritativeLicense = lic;
      renderLicensePanel(lic);
    } catch (_) {
      renderLicensePanel(RIS.getCenterSettings());
    }
  }

  if (brandingEls.copyHardwareIdBtn) {
    brandingEls.copyHardwareIdBtn.addEventListener('click', async () => {
      const hwText = brandingEls.licenseHardwareId ? brandingEls.licenseHardwareId.textContent.trim() : '';
      if (!hwText) return;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(hwText);
        }
        RIS.showToast(`تم نسخ بصمة الجهاز: ${hwText}`, 'success');
      } catch (_) {
        RIS.showToast(`بصمة الجهاز: ${hwText}`, 'info');
      }
    });
  }

  // "لصق المفتاح" helper: the License Key input itself always stays fully
  // paste-friendly (Ctrl+V / right-click -> Paste, no readonly/disabled);
  // this button additionally reads the clipboard via navigator.clipboard.readText()
  // and feeds the value into the same visible input with input/change events.
  if (brandingEls.pasteLicenseKeyBtn && brandingEls.licenseKeyInput) {
    const showLicenseFeedback = (message, tone) => {
      if (brandingEls.licenseFeedbackMsg) {
        brandingEls.licenseFeedbackMsg.textContent = message;
        brandingEls.licenseFeedbackMsg.className = tone === 'success'
          ? 'text-xs font-bold pt-1 text-emerald-700'
          : tone === 'warning'
            ? 'text-xs font-bold pt-1 text-amber-700'
            : 'text-xs font-bold pt-1 text-rose-700';
      }
      RIS.showToast(message, tone === 'success' ? 'success' : tone === 'warning' ? 'warning' : 'error', 5000);
    };

    brandingEls.pasteLicenseKeyBtn.addEventListener('click', async () => {
      const input = brandingEls.licenseKeyInput;
      try {
        if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
          throw new Error('clipboard-read-unavailable');
        }
        const pasted = await navigator.clipboard.readText();
        const value = (pasted || '').trim();
        if (!value) {
          showLicenseFeedback('الحافظة فارغة — انسخ مفتاح الترخيص أولاً ثم اضغط "لصق المفتاح" مرة أخرى.', 'warning');
          return;
        }
        input.focus();
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        showLicenseFeedback('تم لصق مفتاح الترخيص من الحافظة بنجاح.', 'success');
      } catch (_) {
        showLicenseFeedback('تم رفض إذن الوصول إلى الحافظة — اسمح للمتصفح بالوصول للحافظة أو الصق المفتاح يدوياً داخل الخانة (Ctrl+V).', 'error');
      }
    });
  }

  if (brandingEls.licenseForm) {
    brandingEls.licenseForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const rawKey = brandingEls.licenseKeyInput ? brandingEls.licenseKeyInput.value.trim() : '';
      if (!rawKey) {
        RIS.showToast('يرجى لصق مفتاح التفعيل (License Key) أولاً', 'warning');
        return;
      }
      const origBtnText = brandingEls.activateLicenseBtn.textContent;
      brandingEls.activateLicenseBtn.disabled = true;
      brandingEls.activateLicenseBtn.textContent = 'جاري التحقق الرقمي...';
      if (brandingEls.licenseFeedbackMsg) brandingEls.licenseFeedbackMsg.classList.add('hidden');

      try {
        const resp = await RIS.apiFetch('/api/license/activate', {
          method: 'POST',
          credentials: 'include',
          body: JSON.stringify({ license_key: rawKey })
        });
        if (resp.settings) {
          RIS.setCenterSettings(resp.settings, true);
          populateBrandingForm(resp.settings);
        }
        if (resp.license) {
          brandingState.authoritativeLicense = resp.license;
          renderLicensePanel(resp.license);
        }
        if (brandingEls.licenseKeyInput) brandingEls.licenseKeyInput.value = '';
        if (brandingEls.licenseFeedbackMsg) {
          brandingEls.licenseFeedbackMsg.textContent = resp.message || 'تم التفعيل بنجاح!';
          brandingEls.licenseFeedbackMsg.className = 'text-xs font-bold pt-1 text-emerald-700';
        }
        RIS.showToast(resp.message || 'تم تفعيل الترخيص وتحديث وضع المنشأة بنجاح!', 'success', 4500);
      } catch (err) {
        const errMsg = err.message || 'مفتاح الترخيص غير صالح أو غير مطابق لبصمة هذا الجهاز';
        if (brandingEls.licenseFeedbackMsg) {
          brandingEls.licenseFeedbackMsg.textContent = errMsg;
          brandingEls.licenseFeedbackMsg.className = 'text-xs font-bold pt-1 text-rose-700';
        }
        RIS.showToast(errMsg, 'error', 4800);
      } finally {
        brandingEls.activateLicenseBtn.disabled = false;
        brandingEls.activateLicenseBtn.textContent = origBtnText;
      }
    });
  }

  function populateBrandingForm(settings) {
    const s = RIS.getCenterSettings(settings);
    brandingState.saved = s;
    populateSocialQr(s);
    renderLicensePanel(s);
    for (const key of ['receipt_paper_size','report_paper_size','print_mode']) document.getElementById('set_' + key).value = s[key] || ({receipt_paper_size:'a4_split', report_paper_size:'A4', print_mode:'digital_letterhead'}[key]);
    brandingState.logoFile = null;
    brandingState.removeLogo = false;
    brandingState.letterheadFile = null;
    brandingState.removeLetterhead = false;
    revokeObjectUrl('logoObjectUrl');
    revokeObjectUrl('letterheadObjectUrl');
    brandingEls.logoInput.value = '';
    brandingEls.letterheadInput.value = '';

    brandingEls.centerNameAr.value = s.center_name_ar;
    brandingEls.centerNameEn.value = s.center_name_en;
    brandingEls.tagline.value = s.tagline;
    brandingEls.address.value = s.address;
    brandingEls.phones.value = s.phones;
    brandingEls.doctorName.value = s.default_doctor_name;
    brandingEls.doctorTitle.value = s.default_doctor_title;
    brandingEls.receiptFooterNote.value = s.receipt_footer_note;

    brandingEls.logoPreview.src = s.logo_path || '/app-icon-192.png';
    brandingEls.logoStatus.textContent = s.logo_path || 'لم يتم رفع شعار بعد';

    const hasLetterhead = Boolean(s.letterhead_path);
    brandingEls.letterheadStatus.textContent = hasLetterhead ? s.letterhead_path : 'لم يتم رفع صورة فورمة بعد';
    brandingEls.clearLetterheadBtn.classList.toggle('hidden', !hasLetterhead);

    brandingEls.topMargin.value = String(Math.round(Number(s.top_margin_mm) || 0));
    brandingEls.bottomMargin.value = String(Math.round(Number(s.bottom_margin_mm) || 0));
    brandingEls.topMarginValue.textContent = `${brandingEls.topMargin.value} mm`;
    brandingEls.bottomMarginValue.textContent = `${brandingEls.bottomMargin.value} mm`;
    const preprintedToggleEl = document.getElementById('set_preprinted_toggle');
    const preprintedTopEl = document.getElementById('set_preprinted_top_margin_mm');
    const preprintedBottomEl = document.getElementById('set_preprinted_bottom_margin_mm');
    if (preprintedToggleEl) preprintedToggleEl.checked = (s.print_mode === 'preprinted_paper');
    if (preprintedTopEl) preprintedTopEl.value = brandingEls.topMargin.value;
    if (preprintedBottomEl) preprintedBottomEl.value = brandingEls.bottomMargin.value;

    // Manager PIN: never echo the stored value; only indicate whether it is set.
    brandingEls.managerPinInput.value = '';
    brandingEls.managerPinConfirm.value = '';
    brandingEls.managerPinInput.title = s.manager_pin_set
      ? 'رمز المدير مُعيَّن حالياً. أدخل رمزاً جديداً لتغييره، أو اتركه فارغاً للإبقاء عليه.'
      : 'لم يتم تعيين رمز المدير بعد.';

    brandingEls.modeRadios.forEach((r) => {
      r.checked = String(s.use_custom_letterhead ? 1 : 0) === r.value;
    });
    syncModeCardsUi();
    renderBrandingPreview();
  }

  function updateBrandingPreviewScale() {
    if (brandingState.activeTab !== 'settings') return;
    const inner = brandingEls.previewScaleInner;
    const outer = brandingEls.previewScaleOuter;
    const viewport = brandingEls.previewViewport;

    const first = inner.firstElementChild;
    if (!first) return;
    inner.style.transform = 'none';
    inner.style.width = 'max-content';
    const paperW = first.scrollWidth || 794;
    const paperH = first.scrollHeight || 1123;
    const scale = Math.min(1, Math.max(200, viewport.clientWidth - 40) / paperW);
    inner.style.width = `${paperW}px`;
    inner.style.transform = `scale(${scale})`;
    outer.style.width = `${paperW * scale}px`;
    outer.style.height = `${paperH * scale}px`;
  }

  function renderBrandingPreview() {
    const draft = buildDraftSettings();
    document.querySelector('[data-preview-type="a4"]').textContent = `ورقة التقرير (${draft.report_paper_size})`;
    document.querySelector('[data-preview-type="receipt"]').textContent = `الإيصال (${draft.receipt_paper_size})`;
    brandingEls.topMarginValue.textContent = `${draft.top_margin_mm} mm`;
    brandingEls.bottomMarginValue.textContent = `${draft.bottom_margin_mm} mm`;

    if (brandingState.previewType === 'receipt') {
      brandingEls.previewSummary.textContent = 'معاينة الإيصال الحراري (80mm) — جاهز للطباعة من شاشة الريسبشن';
      brandingEls.previewScaleInner.innerHTML = `<div class="bg-white rounded-xl shadow-lg border border-slate-200 overflow-hidden">${RIS.buildThermalReceiptHtml(SAMPLE_PREVIEW_STUDY, 14, draft)}</div>`;
    } else {
      const isCustomActive = draft.use_custom_letterhead === 1 && Boolean(draft.letterhead_path);
      if (draft.print_mode !== 'preprinted_paper' && draft.use_custom_letterhead === 1 && !draft.letterhead_path) {
        brandingEls.previewSummary.textContent = 'الوضع المخصص محدد — ارفع صورة فورمة A4 لتطبيق الخلفية المخصصة (يُعرض الوضع التلقائي مؤقتاً)';
      } else if (isCustomActive) {
        brandingEls.previewSummary.textContent = `فورمة A4 مخصصة · الهامش العلوي ${draft.top_margin_mm}mm · الهامش السفلي ${draft.bottom_margin_mm}mm`;
      } else {
        brandingEls.previewSummary.textContent = 'الوضع التلقائي · ترويسة وعلامة مائية وتذييل مولّد تلقائياً من بيانات المركز';
      }
      brandingEls.previewScaleInner.innerHTML = RIS.buildA4ReportHtml(
        SAMPLE_PREVIEW_STUDY,
        draft.default_doctor_name,
        draft,
        { showMarginGuides: true }
      );
    }

    brandingEls.previewSummary.textContent = `${draft.report_paper_size} · ${draft.receipt_paper_size} · ${draft.print_mode === 'preprinted_paper' ? 'ورق مطبوع مسبقاً — نص فقط' : 'فورمة رقمية'}`;
    requestAnimationFrame(updateBrandingPreviewScale);
  }

  async function loadBrandingSettings(force = true) {
    try {
      const settings = await RIS.loadCenterSettings(force);
      populateBrandingForm(settings);
    } catch (err) {
      RIS.showToast(err.message || 'تعذر تحميل إعدادات الهوية', 'error');
    }
  }

  // Bind live preview updates on every text input and slider
  [
    brandingEls.centerNameAr,
    brandingEls.centerNameEn,
    brandingEls.tagline,
    brandingEls.address,
    brandingEls.phones,
    brandingEls.doctorName,
    brandingEls.doctorTitle,
    brandingEls.receiptFooterNote,
    brandingEls.topMargin,
    brandingEls.bottomMargin
  ].forEach((inputEl) => {
    inputEl.addEventListener('input', renderBrandingPreview);
  });
  if (brandingEls.facilityType) {
    brandingEls.facilityType?.addEventListener('change', renderBrandingPreview);
  }

  brandingEls.modeRadios.forEach((radio) => {
    radio.addEventListener('change', () => {
      syncModeCardsUi();
      renderBrandingPreview();
    });
  });

  document.querySelectorAll('.branding-preview-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      brandingState.previewType = btn.dataset.previewType === 'receipt' ? 'receipt' : 'a4';
      document.querySelectorAll('.branding-preview-btn').forEach((b) => {
        const active = b.dataset.previewType === brandingState.previewType;
        b.className = active
          ? 'branding-preview-btn px-3 py-1 text-xs font-bold rounded-lg bg-white text-[#0B1F3A] shadow-sm whitespace-nowrap'
          : 'branding-preview-btn px-3 py-1 text-xs font-semibold rounded-lg text-slate-600 hover:text-[#0B1F3A] whitespace-nowrap';
      });
      renderBrandingPreview();
    });
  });

  // Logo file picker & reset
  brandingEls.pickLogoBtn?.addEventListener('click', () => brandingEls.logoInput.click());
  brandingEls.logoInput?.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    revokeObjectUrl('logoObjectUrl');
    brandingState.logoFile = file;
    brandingState.removeLogo = false;
    brandingState.logoObjectUrl = URL.createObjectURL(file);
    brandingEls.logoPreview.src = brandingState.logoObjectUrl;
    brandingEls.logoStatus.textContent = `${file.name} (جاهز للحفظ)`;
    renderBrandingPreview();
  });

  brandingEls.resetLogoBtn?.addEventListener('click', () => {
    revokeObjectUrl('logoObjectUrl');
    brandingState.logoFile = null;
    brandingState.removeLogo = true;
    brandingEls.logoInput.value = '';
    brandingEls.logoPreview.src = '/app-icon-192.png';
    brandingEls.logoStatus.textContent = 'إزالة الشعار — اضغط حفظ';
    renderBrandingPreview();
  });

  // Custom A4 Letterhead file picker & clear
  brandingEls.pickLetterheadBtn?.addEventListener('click', () => brandingEls.letterheadInput.click());
  brandingEls.letterheadInput?.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    revokeObjectUrl('letterheadObjectUrl');
    brandingState.letterheadFile = file;
    brandingState.removeLetterhead = false;
    brandingState.letterheadObjectUrl = URL.createObjectURL(file);
    brandingEls.letterheadStatus.textContent = `${file.name} (جاهز للحفظ)`;
    brandingEls.clearLetterheadBtn.classList.remove('hidden');
    renderBrandingPreview();
  });

  brandingEls.clearLetterheadBtn?.addEventListener('click', () => {
    revokeObjectUrl('letterheadObjectUrl');
    brandingState.letterheadFile = null;
    brandingState.removeLetterhead = true;
    brandingEls.letterheadInput.value = '';
    brandingEls.letterheadStatus.textContent = 'تم تحديد الحذف (اضغط حفظ لتأكيد إزالة الفورمة)';
    brandingEls.clearLetterheadBtn.classList.add('hidden');
    renderBrandingPreview();
  });

  brandingEls.reloadBtn?.addEventListener('click', async () => {
    await loadBrandingSettings(true);
    RIS.showToast('تم تحميل الإعدادات المحفوظة من قاعدة البيانات', 'info', 2200);
  });

  const socialQrForm = document.getElementById('socialQrForm');
  const socialQrMode = document.getElementById('socialQrMode');
  const socialQrUrl = document.getElementById('socialQrUrl');
  const socialQrImage = document.getElementById('socialQrImage');
  const socialQrLabel = document.getElementById('socialQrLabel');
  const socialQrPreview = document.getElementById('socialQrPreview');
  function syncSocialQrMode() {
    const mode = socialQrMode.value;
    document.getElementById('socialQrUrlRow').classList.toggle('hidden', mode !== 'url');
    document.getElementById('socialQrImageRow').classList.toggle('hidden', mode !== 'image');
    document.getElementById('socialQrLabelRow').classList.toggle('hidden', mode === 'disabled');
    socialQrUrl.required = false;
    socialQrImage.required = mode === 'image' && !(brandingState.saved.social_qr_mode === 'image' && brandingState.saved.social_qr_path);
  }
  function populateSocialQr(settings) {
    socialQrMode.value = settings.social_qr_mode || 'disabled';
    socialQrUrl.value = settings.social_qr_url || '';
    socialQrLabel.value = settings.social_qr_label || '';
    socialQrImage.value = '';
    socialQrPreview.classList.toggle('hidden', !settings.social_qr_path);
    if (settings.social_qr_path) socialQrPreview.src = settings.social_qr_path;
    else socialQrPreview.removeAttribute('src');
    document.getElementById('socialQrStatus').textContent = settings.social_qr_path ? 'الرمز المحفوظ حالياً' : 'الرمز مخفي';
    syncSocialQrMode();
  }
  socialQrMode.addEventListener('change', syncSocialQrMode);
  socialQrForm.addEventListener('submit', async e => {
    e.preventDefault();
    const button = document.getElementById('saveSocialQrBtn');
    const formData = new FormData();
    formData.append('mode', socialQrMode.value);
    formData.append('label', socialQrLabel.value.trim());
    if (socialQrMode.value === 'url') formData.append('url', socialQrUrl.value.trim());
    if (socialQrMode.value === 'image' && socialQrImage.files[0]) formData.append('qr_image', socialQrImage.files[0]);
    button.disabled = true;
    try {
      const saved = await RIS.apiFetch('/api/admin/social-qr', { method: 'PUT', body: formData });
      RIS.setCenterSettings(saved, true);
      brandingState.saved = saved;
      populateSocialQr(saved);
      renderBrandingPreview();
      RIS.showToast('تم حفظ رمز التواصل وتطبيقه على التقارير الجديدة.', 'success');
    } catch (err) { RIS.showToast(err.message || 'تعذر حفظ رمز التواصل.', 'error'); }
    finally { button.disabled = false; }
  });

  // Save Branding & Stationery Settings to SQLite
  brandingEls.form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const centerNameAr = brandingEls.centerNameAr.value.trim();
    if (!centerNameAr) {
      RIS.showToast('يرجى إدخال اسم المركز بالعربي أولاً', 'warning');
      brandingEls.centerNameAr.focus();
      return;
    }

    const useCustom = getSelectedLetterheadMode();
    const hasLetterheadAfterSave =
      Boolean(brandingState.letterheadFile) ||
      (!brandingState.removeLetterhead && Boolean(brandingState.saved.letterhead_path));

    if (document.getElementById('set_print_mode').value !== 'preprinted_paper' && useCustom === 1 && !hasLetterheadAfterSave) {
      RIS.showToast('يرجى رفع صورة فورمة A4 أولاً عند اختيار الوضع المخصص', 'warning');
      return;
    }

    const originalText = brandingEls.saveBtn.textContent;
    brandingEls.saveBtn.disabled = true;
    brandingEls.saveBtn.textContent = 'جاري الحفظ والتطبيق...';

    try {
      const formData = new FormData();
      for (const key of ['receipt_paper_size','report_paper_size','print_mode']) formData.append(key, document.getElementById('set_' + key).value);
      formData.append('center_name_ar', centerNameAr);
      formData.append('center_name_en', brandingEls.centerNameEn.value.trim());
      formData.append('tagline', brandingEls.tagline.value.trim());
      formData.append('address', brandingEls.address.value.trim());
      formData.append('phones', brandingEls.phones.value.trim());
      formData.append('default_doctor_name', brandingEls.doctorName.value.trim());
      formData.append('default_doctor_title', brandingEls.doctorTitle.value.trim());
      formData.append('receipt_footer_note', brandingEls.receiptFooterNote.value.trim());
      formData.append('use_custom_letterhead', String(useCustom));
      formData.append('top_margin_mm', String(Number(brandingEls.topMargin.value) || 0));
      formData.append('bottom_margin_mm', String(Number(brandingEls.bottomMargin.value) || 0));

      const mpNew = brandingEls.managerPinInput.value.trim();
      const mpConfirm = brandingEls.managerPinConfirm.value.trim();
      if (mpNew || mpConfirm) {
        if (!mpNew) {
          RIS.showToast('أدخل رمز المدير الجديد', 'warning');
          brandingEls.saveBtn.disabled = false;
          brandingEls.saveBtn.textContent = originalText;
          return;
        }
        if (mpNew.length < 4) {
          RIS.showToast('رمز المدير يجب أن يتكون من 4 أحرف أو أكثر', 'warning');
          brandingEls.saveBtn.disabled = false;
          brandingEls.saveBtn.textContent = originalText;
          return;
        }
        if (mpNew !== mpConfirm) {
          RIS.showToast('رمز المدير وتأكيده غير متطابقين', 'warning');
          brandingEls.saveBtn.disabled = false;
          brandingEls.saveBtn.textContent = originalText;
          return;
        }
        formData.append('manager_pin', mpNew);
      }

      if (brandingState.removeLogo) formData.append('remove_logo', '1');
      if (brandingState.removeLetterhead) formData.append('remove_letterhead', '1');
      if (brandingState.logoFile) formData.append('logo', brandingState.logoFile);
      if (brandingState.letterheadFile) formData.append('letterhead', brandingState.letterheadFile);

      const updated = await RIS.apiFetch('/api/settings', {
        method: 'POST',
        body: formData
      });

      RIS.setCenterSettings(updated, true);
      populateBrandingForm(updated);
      RIS.showToast('تم حفظ الإعدادات وتطبيقها تلقائياً على جميع شاشات النظام والمطبوعات', 'success', 4200);
    } catch (err) {
      RIS.showToast(err.message || 'فشل حفظ الإعدادات', 'error');
    } finally {
      brandingEls.saveBtn.disabled = false;
      brandingEls.saveBtn.textContent = originalText;
    }
  });

  refreshLicenseStatus();
  window.addEventListener('ris:settings-updated', (ev) => {
    if (ev && ev.detail) renderLicensePanel(ev.detail);
  });
  window.addEventListener('ris:license-updated', (ev) => {
    if (ev && ev.detail) {
      brandingState.authoritativeLicense = ev.detail;
      renderLicensePanel(ev.detail);
    }
  });

  // Sync Pre-printed Letterhead controls & Smart Image-Only Pruning UI
  const preprintedToggleEl = document.getElementById('set_preprinted_toggle');
  const printModeSelectEl = document.getElementById('set_print_mode');
  const preprintedTopEl = document.getElementById('set_preprinted_top_margin_mm');
  const preprintedBottomEl = document.getElementById('set_preprinted_bottom_margin_mm');

  if (preprintedToggleEl && printModeSelectEl) {
    preprintedToggleEl.addEventListener('change', () => {
      printModeSelectEl.value = preprintedToggleEl.checked ? 'preprinted_paper' : 'digital_letterhead';
      renderBrandingPreview();
    });
    printModeSelectEl.addEventListener('change', () => {
      preprintedToggleEl.checked = printModeSelectEl.value === 'preprinted_paper';
      renderBrandingPreview();
    });
  }
  if (preprintedTopEl && brandingEls.topMargin) {
    preprintedTopEl.addEventListener('input', () => {
      const v = Math.max(0, Math.min(120, Math.round(Number(preprintedTopEl.value) || 0)));
      brandingEls.topMargin.max = '120';
      brandingEls.topMargin.value = String(v);
      renderBrandingPreview();
    });
    brandingEls.topMargin.addEventListener('input', () => {
      preprintedTopEl.value = brandingEls.topMargin.value;
    });
  }
  if (preprintedBottomEl && brandingEls.bottomMargin) {
    preprintedBottomEl.addEventListener('input', () => {
      const v = Math.max(0, Math.min(120, Math.round(Number(preprintedBottomEl.value) || 0)));
      brandingEls.bottomMargin.max = '120';
      brandingEls.bottomMargin.value = String(v);
      renderBrandingPreview();
    });
    brandingEls.bottomMargin.addEventListener('input', () => {
      preprintedBottomEl.value = brandingEls.bottomMargin.value;
    });
  }

  const pruneAutoEl = document.getElementById('pruneAutoEnableInput');
  const pruneMinFreeGbEl = document.getElementById('pruneMinFreeGbInput');
  const pruneMinAgeDaysEl = document.getElementById('pruneMinAgeDaysInput');
  const pruneBadgeEl = document.getElementById('pruneStorageStatusBadge');
  const savePruneBtn = document.getElementById('savePruneSettingsBtn');
  const runPruneNowBtn = document.getElementById('runSmartPruneNowBtn');

  async function loadSmartPruningStatus() {
    if (!pruneBadgeEl) return;
    try {
      const st = await RIS.apiFetch('/api/admin/storage-pruning/status');
      if (pruneAutoEl) pruneAutoEl.checked = Boolean(st.auto_prune_images);
      if (pruneMinFreeGbEl) pruneMinFreeGbEl.value = String(st.min_free_disk_gb || 15);
      if (pruneMinAgeDaysEl) pruneMinAgeDaysEl.value = String(st.prune_min_age_days || 180);
      const freeGb = st.storage ? st.storage.free_gb : 0;
      pruneBadgeEl.textContent = `المساحة الحرة: ${freeGb} GB · حالات قديمة مؤهلة: ${st.eligible_completed_studies || 0} · مؤرشف سابقاً: ${st.already_purged_studies || 0}`;
    } catch (_) {
      pruneBadgeEl.textContent = 'جاهز لإدارة مساحة التخزين';
    }
  }

  if (savePruneBtn) {
    savePruneBtn.addEventListener('click', async () => {
      savePruneBtn.disabled = true;
      try {
        const resp = await RIS.apiFetch('/api/admin/storage-pruning/settings', {
          method: 'PUT',
          body: JSON.stringify({
            auto_prune_images: Boolean(pruneAutoEl && pruneAutoEl.checked),
            min_free_disk_gb: Number(pruneMinFreeGbEl ? pruneMinFreeGbEl.value : 15) || 15,
            prune_min_age_days: Number(pruneMinAgeDaysEl ? pruneMinAgeDaysEl.value : 180) || 180
          })
        });
        RIS.showToast(resp.message || 'تم حفظ إعدادات الأرشفة الذكية بنجاح', 'success');
        await loadSmartPruningStatus();
      } catch (err) {
        RIS.showToast(err.message || 'تعذر حفظ إعدادات المساحة', 'error');
      } finally {
        savePruneBtn.disabled = false;
      }
    });
  }

  if (runPruneNowBtn) {
    runPruneNowBtn.addEventListener('click', async () => {
      runPruneNowBtn.disabled = true;
      const prevLabel = runPruneNowBtn.textContent;
      runPruneNowBtn.textContent = 'جاري تنظيف الصور الخام فقط...';
      try {
        const resp = await RIS.apiFetch('/api/admin/storage-pruning/run', {
          method: 'POST',
          body: JSON.stringify({
            manual: true,
            prune_min_age_days: Number(pruneMinAgeDaysEl ? pruneMinAgeDaysEl.value : 180) || 180
          })
        });
        RIS.showToast(resp.message || 'تمت مراجعة وتنظيف الصور القديمة بنجاح', 'success', 4800);
        await loadSmartPruningStatus();
      } catch (err) {
        RIS.showToast(err.message || 'تعذر تشغيل تنظيف الصور القديمة', 'error');
      } finally {
        runPruneNowBtn.disabled = false;
        runPruneNowBtn.textContent = prevLabel;
      }
    });
  }

  loadSmartPruningStatus();
  window.addEventListener('resize', updateBrandingPreviewScale);
  if (typeof ResizeObserver !== 'undefined') {
    const previewRo = new ResizeObserver(updateBrandingPreviewScale);
    previewRo.observe(brandingEls.previewViewport);
  }

  // ─── Quick Registration Exam Presets CRUD ───────────────────────────────

  const presetState = {
    presets: [],
    presetsMap: new Map()
  };

  const presetEls = {
    modFilter: document.getElementById('adminPresetModFilter'),
    count: document.getElementById('adminPresetCount'),
    tbody: document.getElementById('adminPresetsBody'),
    openNewBtn: document.getElementById('openNewPresetBtn'),
    heading: document.getElementById('presetFormHeading'),
    cancelBtn: document.getElementById('cancelPresetEditBtn'),
    form: document.getElementById('examPresetForm'),
    id: document.getElementById('preset_id'),
    name: document.getElementById('preset_name'),
    modality: document.getElementById('preset_modality'),
    price: document.getElementById('preset_price'),
    studyName: document.getElementById('preset_study_name'),
    notes: document.getElementById('preset_notes'),
    commissionPercent: document.getElementById('preset_commission_percent'),
    commissionFixed: document.getElementById('preset_commission_fixed'),
    referringCommissionPercent: document.getElementById('preset_referring_commission_percent'),
    referringCommissionFixed: document.getElementById('preset_referring_commission_fixed'),
    templateId: document.getElementById('preset_template_id'),
    sortOrder: document.getElementById('preset_sort_order'),
    saveBtn: document.getElementById('savePresetBtn')
  };

  function syncPresetTemplateSelect() {
    if (!presetEls.templateId) return;
    const current = presetEls.templateId.value;
    presetEls.templateId.innerHTML =
      '<option value="">-- بدون ربط قالب --</option>' +
      state.templates.map((t) => `<option value="${t.id}">[${RIS.escapeHtml(t.modality)}] ${RIS.escapeHtml(t.title)}</option>`).join('');
    presetEls.templateId.value = current;
  }

  async function loadExamPresets() {
    try {
      const rows = await RIS.apiFetch('/api/presets');
      presetState.presets = rows;
      presetState.presetsMap = new Map(rows.map((p) => [String(p.id), p]));
      renderExamPresetsTable();
    } catch (err) {
      RIS.showToast(err.message || 'تعذر تحميل الفورمات الجاهزة', 'error');
    }
  }

  function renderExamPresetsTable() {
    const modFilter = presetEls.modFilter.value;
    const filtered = modFilter
      ? presetState.presets.filter((p) => p.modality === modFilter)
      : presetState.presets;
    presetEls.count.textContent = `${filtered.length} فورمة`;

    if (!filtered.length) {
      presetEls.tbody.innerHTML = `<tr><td colspan="4" class="py-10 text-center text-xs text-slate-400">لا توجد فورمات جاهزة لهذا الجهاز بعد — أضف أول فورمة من النموذج المجاور.</td></tr>`;
      return;
    }

    presetEls.tbody.innerHTML = filtered.map((p) => {
      const perfRule = Number(p.commission_fixed) > 0
        ? `عمولة منفذ: ${p.commission_fixed} ج.م`
        : (Number(p.commission_percent) > 0 ? `عمولة منفذ: ${p.commission_percent}%` : '');
      const refRule = Number(p.referring_commission_fixed) > 0
        ? `محوّل: ${p.referring_commission_fixed} ج.م`
        : (Number(p.referring_commission_percent) > 0 ? `محوّل: ${p.referring_commission_percent}%` : '');
      const commTag = [perfRule, refRule].filter(Boolean).join(' · ');
      return `
      <tr class="hover:bg-teal-50/35 transition-colors align-top">
        <td class="py-3 px-3 font-mono text-xs font-bold text-teal-700 whitespace-nowrap">${RIS.escapeHtml(p.modality)}</td>
        <td class="py-3 px-3">
          <div class="text-xs font-bold text-[#0B1F3A]">${RIS.escapeHtml(p.preset_name)}</div>
          <div class="text-[11px] text-slate-500 font-mono mt-0.5" dir="ltr">${RIS.escapeHtml(p.study_name)}</div>
          ${p.default_notes ? `<div class="text-[11px] text-slate-500 mt-0.5">${RIS.escapeHtml(p.default_notes)}</div>` : ''}
          ${commTag ? `<div class="inline-block mt-1 px-2 py-0.5 rounded-md bg-teal-50 border border-teal-200 text-[10.5px] font-bold text-teal-800">${RIS.escapeHtml(commTag)}</div>` : ''}
        </td>
        <td class="py-3 px-3 font-mono text-xs font-bold text-[#0B1F3A] whitespace-nowrap tabular-nums">${RIS.escapeHtml(RIS.formatCurrency(p.default_price))}</td>
        <td class="py-3 px-3 text-left whitespace-nowrap">
          <div class="flex items-center justify-end gap-3">
            <button type="button" data-preset-edit="${p.id}" class="text-xs font-bold text-teal-700 hover:underline">تعديل</button>
            <button type="button" data-preset-del="${p.id}" class="text-xs font-semibold text-rose-600 hover:underline">حذف</button>
          </div>
        </td>
      </tr>
    `;
    }).join('');
  }

  function resetPresetForm() {
    presetEls.id.value = '';
    presetEls.form.reset();
    if (presetEls.commissionPercent) presetEls.commissionPercent.value = '0';
    if (presetEls.commissionFixed) presetEls.commissionFixed.value = '0';
    if (presetEls.referringCommissionPercent) presetEls.referringCommissionPercent.value = '0';
    if (presetEls.referringCommissionFixed) presetEls.referringCommissionFixed.value = '0';
    presetEls.sortOrder.value = String((presetState.presets.length || 0) + 1);
    presetEls.heading.textContent = 'إضافة فورمة تسجيل سريعة';
    presetEls.saveBtn.textContent = 'حفظ الفورمة الجاهزة';
    presetEls.cancelBtn.classList.add('hidden');
  }

  presetEls.openNewBtn?.addEventListener('click', () => {
    resetPresetForm();
    presetEls.name.focus();
  });
  presetEls.cancelBtn?.addEventListener('click', resetPresetForm);
  presetEls.modFilter?.addEventListener('change', renderExamPresetsTable);

  presetEls.tbody?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('button[data-preset-edit]');
    if (editBtn) {
      const item = presetState.presetsMap.get(editBtn.dataset.presetEdit);
      if (!item) return;
      presetEls.id.value = item.id;
      presetEls.name.value = item.preset_name;
      presetEls.modality.value = item.modality;
      presetEls.price.value = item.default_price;
      presetEls.studyName.value = item.study_name;
      presetEls.notes.value = item.default_notes || '';
      if (presetEls.commissionPercent) presetEls.commissionPercent.value = String(item.commission_percent ?? 0);
      if (presetEls.commissionFixed) presetEls.commissionFixed.value = String(item.commission_fixed ?? 0);
      if (presetEls.referringCommissionPercent) presetEls.referringCommissionPercent.value = String(item.referring_commission_percent ?? 0);
      if (presetEls.referringCommissionFixed) presetEls.referringCommissionFixed.value = String(item.referring_commission_fixed ?? 0);
      presetEls.templateId.value = item.default_template_id ? String(item.default_template_id) : '';
      presetEls.sortOrder.value = String(item.sort_order ?? 0);
      presetEls.heading.textContent = `تعديل الفورمة (#${item.id})`;
      presetEls.saveBtn.textContent = 'تحديث الفورمة';
      presetEls.cancelBtn.classList.remove('hidden');
      presetEls.name.focus();
      return;
    }

    const delBtn = e.target.closest('button[data-preset-del]');
    if (delBtn) {
      const item = presetState.presetsMap.get(delBtn.dataset.presetDel);
      if (!item) return;
      const ok = await RIS.showConfirmModal({
        title: 'حذف الفورمة الجاهزة',
        message: `هل تريد حذف الفورمة "${item.preset_name}" من أزرار التسجيل السريع؟`,
        confirmLabel: 'حذف الفورمة',
        dangerous: true
      });
      if (!ok) return;
      try {
        await RIS.apiFetch(`/api/presets/${item.id}`, { method: 'DELETE' });
        RIS.showToast('تم حذف الفورمة الجاهزة بنجاح', 'success');
        if (String(presetEls.id.value) === String(item.id)) resetPresetForm();
        await loadExamPresets();
      } catch (err) {
        RIS.showToast(err.message, 'error');
      }
    }
  });

  presetEls.form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = presetEls.id.value;
    const payload = {
      preset_name: presetEls.name.value.trim(),
      modality: presetEls.modality.value,
      study_name: presetEls.studyName.value.trim(),
      default_price: Number(presetEls.price.value),
      default_notes: presetEls.notes.value.trim(),
      commission_percent: Number(presetEls.commissionPercent?.value || 0),
      commission_fixed: Number(presetEls.commissionFixed?.value || 0),
      referring_commission_percent: Number(presetEls.referringCommissionPercent?.value || 0),
      referring_commission_fixed: Number(presetEls.referringCommissionFixed?.value || 0),
      default_template_id: presetEls.templateId.value ? Number(presetEls.templateId.value) : null,
      sort_order: Number(presetEls.sortOrder.value) || 0
    };

    try {
      if (editId) {
        await RIS.apiFetch(`/api/presets/${editId}`, { method: 'PUT', body: payload });
        RIS.showToast('تم تحديث الفورمة الجاهزة وظهرت فوراً في الريسبشن', 'success');
      } else {
        await RIS.apiFetch('/api/presets', { method: 'POST', body: payload });
        RIS.showToast('تمت إضافة الفورمة الجاهزة وظهرت فوراً في شاشة الريسبشن', 'success');
      }
      resetPresetForm();
      await loadExamPresets();
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  });

  // ─── Staff Accounts & Permissions Management (RBAC) ────────────────────

  const userState = {
    currentAdminId: null,
    users: [],
    usersMap: new Map()
  };

  const userEls = {
    tbody: document.getElementById('adminUsersBody'),
    count: document.getElementById('adminUsersCount'),
    reloadBtn: document.getElementById('reloadUsersBtn'),
    createForm: document.getElementById('createUserForm'),
    fullName: document.getElementById('new_user_full_name'),
    username: document.getElementById('new_user_username'),
    role: document.getElementById('new_user_role'),
    password: document.getElementById('new_user_password'),
    passwordConfirm: document.getElementById('new_user_password_confirm'),
    createBtn: document.getElementById('createUserBtn'),
    permsModal: document.getElementById('recordPermissionsModal'),
    permsTargetLabel: document.getElementById('recordPermissionsTargetLabel'),
    permsList: document.getElementById('recordPermissionsList'),
    permsCloseBtn: document.getElementById('closeRecordPermissionsBtn'),
    permsCancelBtn: document.getElementById('cancelRecordPermissionsBtn'),
    permsSaveBtn: document.getElementById('saveRecordPermissionsBtn'),
    permsResetBtn: document.getElementById('resetRecordPermissionsBtn'),
    permsDepartment: document.getElementById('recordDepartmentSelect'),
    pwdModal: document.getElementById('changePasswordModal'),
    pwdTargetLabel: document.getElementById('changePasswordTargetLabel'),
    pwdCloseBtn: document.getElementById('closeChangePasswordModalBtn'),
    pwdCancelBtn: document.getElementById('cancelChangePasswordBtn'),
    pwdForm: document.getElementById('changePasswordForm'),
    pwdUserId: document.getElementById('change_pwd_user_id'),
    pwdInput: document.getElementById('change_pwd_input'),
    pwdConfirm: document.getElementById('change_pwd_confirm'),
    pwdSaveBtn: document.getElementById('saveChangePasswordBtn')
  };

  async function loadUsers() {
    try {
      const rows = await RIS.apiFetch('/api/users');
      userState.users = rows;
      userState.usersMap = new Map(rows.map((u) => [String(u.id), u]));
      renderUsersTable();
    } catch (err) {
      RIS.showToast(err.message || 'تعذر تحميل قائمة المستخدمين', 'error');
    }
  }

  function renderUsersTable() {
    userEls.count.textContent = `${userState.users.length} مستخدم`;
    if (!userState.users.length) {
      userEls.tbody.innerHTML = `<tr><td colspan="4" class="py-8 text-center text-xs text-slate-400">لا توجد حسابات مسجلة.</td></tr>`;
      return;
    }

    userEls.tbody.innerHTML = userState.users.map((u) => {
      const isActive = Number(u.is_active) === 1;
      const isSelf = Number(u.id) === Number(userState.currentAdminId);
      const roleColor = u.role === 'admin'
        ? 'text-[#0B1F3A] font-bold'
        : u.role === 'doctor'
          ? 'text-indigo-700 font-bold'
          : 'text-teal-700 font-bold';
      const statusClass = isActive ? 'text-emerald-700 font-bold' : 'text-rose-600 font-bold';
      const statusText = isActive ? 'نشط' : 'معطّل';

      return `
        <tr class="hover:bg-slate-50/80 transition-colors">
          <td class="py-3 px-3">
            <div class="text-sm font-bold text-[#0B1F3A]">
              ${RIS.escapeHtml(u.full_name)}
              ${isSelf ? '<span class="text-[11px] font-medium text-teal-700 mr-1">(حسابك الحالي)</span>' : ''}
            </div>
            <div class="text-xs font-mono text-slate-500 mt-0.5" dir="ltr">@${RIS.escapeHtml(u.username)}</div>
          </td>
          <td class="py-3 px-3 text-xs ${roleColor} whitespace-nowrap">
            ${RIS.escapeHtml(RIS.roleLabel(u.role))}
          </td>
          <td class="py-3 px-3 text-xs ${statusClass} whitespace-nowrap">
            ${statusText}
          </td>
          <td class="py-3 px-3 text-left whitespace-nowrap">
            <div class="flex flex-wrap items-center justify-end gap-3">
              <button type="button" data-user-pwd="${u.id}" class="text-xs font-bold text-teal-700 hover:underline">
                تغيير كلمة المرور
              </button>
              <button type="button" data-user-perms="${u.id}" class="text-xs font-bold text-indigo-700 hover:underline">
                صلاحيات ملف المريض
              </button>
              ${!isSelf ? `
                <button type="button" data-user-toggle="${u.id}" class="text-xs font-bold ${isActive ? 'text-rose-600' : 'text-emerald-700'} hover:underline">
                  ${isActive ? 'تعطيل الحساب' : 'تفعيل الحساب'}
                </button>
                <button type="button" data-user-delete="${u.id}" class="text-xs font-bold text-rose-700 hover:underline">حذف الحساب نهائياً</button>
              ` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  // ─── Granular patient-record permissions (per user) ──────────────────
  // The catalog and the ROLE defaults come from the server; the modal only
  // edits the per-user override map. Everything is enforced server-side.
  const permissionState = { user: null, catalog: [], roleDefaults: {}, values: {} };

  async function openRecordPermissionsModal(user) {
    permissionState.user = user;
    permissionState.values = Object.assign({}, user.record_permission_overrides || {});
    userEls.permsTargetLabel.textContent = `${user.full_name} (@${user.username}) · ${RIS.roleLabel(user.role)}`;
    if (userEls.permsDepartment) userEls.permsDepartment.value = user.department || '';
    userEls.permsList.innerHTML = '<div class="text-center text-xs text-slate-400 py-6">جاري تحميل الصلاحيات...</div>';
    userEls.permsModal.classList.remove('hidden');
    try {
      const data = await RIS.apiFetch(`/api/admin/record-permissions?role=${encodeURIComponent(user.role)}`);
      permissionState.catalog = Array.isArray(data.permissions) ? data.permissions : [];
      permissionState.roleDefaults = {};
      permissionState.catalog.forEach((item) => { permissionState.roleDefaults[item.key] = Boolean(item.default_value); });
      renderRecordPermissionsList(user);
    } catch (err) {
      userEls.permsList.innerHTML = `<div class="text-center text-xs text-rose-600 py-6">${RIS.escapeHtml(err.message || 'تعذر تحميل قائمة الصلاحيات')}</div>`;
    }
  }

  function effectivePermissionValue(user, key) {
    if (typeof permissionState.values[key] === 'boolean') return permissionState.values[key];
    return Boolean(permissionState.roleDefaults[key]);
  }

  function renderRecordPermissionsList(user) {
    if (!permissionState.catalog.length) {
      userEls.permsList.innerHTML = '<div class="text-center text-xs text-slate-400 py-6">لا توجد صلاحيات قابلة للضبط.</div>';
      return;
    }
    userEls.permsList.innerHTML = permissionState.catalog.map((item) => {
      const value = effectivePermissionValue(user, item.key);
      const overridden = typeof permissionState.values[item.key] === 'boolean';
      return `
        <label class="flex items-start gap-3 p-3 rounded-xl border ${value ? 'border-teal-300 bg-teal-50/60' : 'border-slate-200 bg-white'} cursor-pointer transition-colors">
          <input type="checkbox" data-perm-key="${RIS.escapeHtml(item.key)}" ${value ? 'checked' : ''} class="mt-0.5 w-4 h-4 accent-teal-600">
          <span class="min-w-0">
            <span class="block text-xs font-bold text-[#0B1F3A]">
              ${RIS.escapeHtml(item.label_ar)}
              ${overridden ? '<span class="text-[10px] font-bold text-indigo-700">· مخصص</span>' : ''}
            </span>
            <span class="block text-[11px] text-slate-500 mt-0.5 leading-relaxed">${RIS.escapeHtml(item.desc_ar)}</span>
            <span class="block text-[10px] text-slate-400 mt-0.5">الافتراضي لهذا الدور: ${item.default_value ? 'مسموح' : 'غير مسموح'}</span>
          </span>
        </label>`;
    }).join('');
    userEls.permsList.querySelectorAll('[data-perm-key]').forEach((input) => {
      input.addEventListener('change', () => {
        const key = input.getAttribute('data-perm-key');
        permissionState.values[key] = Boolean(input.checked);
        renderRecordPermissionsList(user);
      });
    });
  }

  function closeRecordPermissionsModal() {
    userEls.permsModal.classList.add('hidden');
    permissionState.user = null;
    permissionState.values = {};
  }

  userEls.permsCloseBtn?.addEventListener('click', closeRecordPermissionsModal);
  userEls.permsCancelBtn?.addEventListener('click', closeRecordPermissionsModal);
  userEls.permsModal?.addEventListener('click', (e) => {
    if (e.target === userEls.permsModal) closeRecordPermissionsModal();
  });
  userEls.permsResetBtn?.addEventListener('click', () => {
    if (!permissionState.user) return;
    permissionState.values = {};
    renderRecordPermissionsList(permissionState.user);
  });
  userEls.permsSaveBtn?.addEventListener('click', async () => {
    if (!permissionState.user) return;
    const btn = userEls.permsSaveBtn;
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'جاري الحفظ...';
    try {
      const res = await RIS.apiFetch(`/api/users/${encodeURIComponent(permissionState.user.id)}/record-permissions`, {
        method: 'PUT',
        body: {
          permissions: permissionState.values,
          department: userEls.permsDepartment ? userEls.permsDepartment.value : undefined
        }
      });
      RIS.showToast(res.message || 'تم حفظ صلاحيات الملف الطبي', 'success');
      closeRecordPermissionsModal();
      await loadUsers();
    } catch (err) {
      RIS.showToast(err.message || 'تعذر حفظ الصلاحيات', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  });

  function openChangePasswordModal(user) {
    userEls.pwdUserId.value = String(user.id);
    userEls.pwdTargetLabel.textContent = `${user.full_name} (@${user.username}) · ${RIS.roleLabel(user.role)}`;
    userEls.pwdInput.value = '';
    userEls.pwdConfirm.value = '';
    userEls.pwdModal.classList.remove('hidden');
    userEls.pwdInput.focus();
  }

  function closeChangePasswordModal() {
    userEls.pwdModal.classList.add('hidden');
    userEls.pwdForm.reset();
  }

  userEls.reloadBtn?.addEventListener('click', loadUsers);
  userEls.pwdCloseBtn?.addEventListener('click', closeChangePasswordModal);
  userEls.pwdCancelBtn?.addEventListener('click', closeChangePasswordModal);
  userEls.pwdModal?.addEventListener('click', (e) => {
    if (e.target === userEls.pwdModal) closeChangePasswordModal();
  });

  userEls.tbody?.addEventListener('click', async (e) => {
    const permsBtn = e.target.closest('button[data-user-perms]');
    if (permsBtn) {
      const target = userState.usersMap.get(permsBtn.dataset.userPerms);
      if (target) void openRecordPermissionsModal(target);
      return;
    }

    const pwdBtn = e.target.closest('button[data-user-pwd]');
    if (pwdBtn) {
      const target = userState.usersMap.get(pwdBtn.dataset.userPwd);
      if (target) openChangePasswordModal(target);
      return;
    }

    const deleteBtn = e.target.closest('button[data-user-delete]');
    if (deleteBtn) {
      const target = userState.usersMap.get(deleteBtn.dataset.userDelete);
      if (!target || deleteBtn.disabled) return;
      deleteBtn.disabled = true;
      try {
        const ok = await RIS.showConfirmModal({
          title: 'حذف حساب نهائياً',
          message: `هل تريد حذف حساب "${target.full_name}" (@${target.username}) نهائياً؟ لا يمكن التراجع. ستنتهي جلساته وتُحذف رسائل واتساب المؤجلة الخاصة به. سيُرفض الحذف إذا كان مرتبطاً بسجلات طبية أو مالية أو سجل مراجعة.`,
          confirmLabel: 'حذف الحساب نهائياً',
          dangerous: true
        });
        if (!ok) return;
        const result = await RIS.apiFetch(`/api/users/${encodeURIComponent(target.id)}`, { method: 'DELETE' });
        RIS.showToast(result.message || 'تم حذف الحساب', 'success');
        await loadUsers();
      } catch (err) {
        RIS.showToast(err.message || 'تعذر حذف الحساب', 'error');
      } finally {
        deleteBtn.disabled = false;
      }
      return;
    }

    const toggleBtn = e.target.closest('button[data-user-toggle]');
    if (toggleBtn) {
      const target = userState.usersMap.get(toggleBtn.dataset.userToggle);
      if (!target) return;
      const currentlyActive = Number(target.is_active) === 1;
      const ok = await RIS.showConfirmModal({
        title: currentlyActive ? 'تعطيل حساب موظف' : 'تفعيل حساب موظف',
        message: currentlyActive
          ? `هل تريد تعطيل حساب "${target.full_name}" (@${target.username})؟ سيتم إنهاء جلساته النشطة فوراً.`
          : `هل تريد إعادة تفعيل حساب "${target.full_name}" (@${target.username})؟`,
        confirmLabel: currentlyActive ? 'تعطيل الحساب' : 'تفعيل الحساب',
        dangerous: currentlyActive
      });
      if (!ok) return;

      try {
        const res = await RIS.apiFetch(`/api/users/${target.id}/toggle`, {
          method: 'PUT',
          body: { is_active: currentlyActive ? 0 : 1 }
        });
        RIS.showToast(res.message || 'تم تحديث حالة الحساب', 'success');
        await loadUsers();
      } catch (err) {
        RIS.showToast(err.message, 'error');
      }
    }
  });

  userEls.createForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const full_name = userEls.fullName.value.trim();
    const username = userEls.username.value.trim().toLowerCase();
    const role = userEls.role.value;
    const password = userEls.password.value;
    const confirm = userEls.passwordConfirm.value;

    if (password !== confirm) {
      RIS.showToast('كلمتا المرور غير متطابقتين.', 'warning');
      userEls.passwordConfirm.focus();
      return;
    }

    const origText = userEls.createBtn.textContent;
    userEls.createBtn.disabled = true;
    userEls.createBtn.textContent = 'جاري إنشاء الحساب...';

    try {
      const created = await RIS.apiFetch('/api/users', {
        method: 'POST',
        body: { full_name, username, role, password }
      });
      RIS.showToast(created.message || 'تم إنشاء الحساب بنجاح', 'success');
      userEls.createForm.reset();
      await loadUsers();
    } catch (err) {
      RIS.showToast(err.message, 'error');
    } finally {
      userEls.createBtn.disabled = false;
      userEls.createBtn.textContent = origText;
    }
  });

  userEls.pwdForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const userId = userEls.pwdUserId.value;
    const password = userEls.pwdInput.value;
    const confirm = userEls.pwdConfirm.value;

    if (password !== confirm) {
      RIS.showToast('كلمتا المرور غير متطابقتين.', 'warning');
      userEls.pwdConfirm.focus();
      return;
    }

    const origText = userEls.pwdSaveBtn.textContent;
    userEls.pwdSaveBtn.disabled = true;
    userEls.pwdSaveBtn.textContent = 'جاري الحفظ...';

    try {
      const res = await RIS.apiFetch(`/api/users/${encodeURIComponent(userId)}/password`, {
        method: 'PUT',
        body: { password }
      });
      RIS.showToast(res.message || 'تم تحديث كلمة المرور بنجاح', 'success');
      closeChangePasswordModal();
    } catch (err) {
      RIS.showToast(err.message, 'error');
    } finally {
      userEls.pwdSaveBtn.disabled = false;
      userEls.pwdSaveBtn.textContent = origText;
    }
  });

  // Cash movement totals and the ledger come from one server-side period snapshot.
  const finance = { durableReady:false, shiftRows:new Map(), ledger: [], expenses: [], pending: null, revision: 0, doctors: [], debts: new Map(), complete: false };
  const byId = id => (typeof document !== 'undefined' && document ? document.getElementById(id) : null);
  const esc = RIS.escapeHtml;
  const money = value => esc(RIS.formatCurrency(value));
  const localDay = date => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
  function dateBounds() {
    const end = new Date(), start = new Date();
    if (state.period === 'week') start.setDate(start.getDate() - (start.getDay() + 1) % 7); // Saturday, local calendar
    if (state.period === 'month') start.setDate(1);
    return state.period === 'custom' ? [byId('financeFrom').value, byId('financeTo').value] : [localDay(start), localDay(end)];
  }
  function refreshFinancial() {
    const [from, to] = dateBounds();
    const key = `${from}:${to}`;
    if (finance.pending && finance.key === key) return finance.pending;
    const revision = ++finance.revision;
    finance.key = key;
    const task = (async () => {
      try {
        const start = new Date(from + 'T12:00:00'), end = new Date(to + 'T12:00:00');
        if (!/^\d{4}-\d\d-\d\d$/.test(from || '') || !/^\d{4}-\d\d-\d\d$/.test(to || '') || !Number.isFinite(+start) || !Number.isFinite(+end) || start > end || (end-start)/86400000 > 365) throw new Error('اختر فترة صحيحة بحد أقصى 366 يوماً.');
        byId('financeScope').textContent = 'جاري تحميل الفترة…';
        const data = await RIS.apiFetch(`/api/admin/finance-period?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
        if (revision !== finance.revision) return;
        finance.ledger = data.ledger;
        finance.complete = data.complete;
        finance.expenses = data.ledger.filter(row => row.source === 'expense').map(row => ({
          id:row.id, created_at:row.date, title:row.title, category:row.category, amount:row.amount, doctor_payout_id:row.doctor_payout_id
        }));
        const totals = data.totals;
        renderModalityCharts(data.by_modality || {}, totals.studies_count || 0);
        renderPaymentBreakdown(data.by_payment_method || {});
        for (const [id, value] of Object.entries({
          statTotalRevenue: totals.total_collection, statCollected: totals.cash_collection,
          statExpenses: totals.total_expenses, statNetProfit: totals.net_profit,
          statNetCash: totals.net_cash, statRefunds: totals.refunds
        })) byId(id).textContent = RIS.formatCurrency(value);
        els.statRemaining.textContent = 'متبقي حالي للفحوص المنشأة بالفترة: ' + RIS.formatCurrency(totals.remaining_amount);
        if (els.statStudiesCount) els.statStudiesCount.textContent = totals.studies_count;
        els.statExpensesCount.textContent = (totals.expenses_count || 0) + ' بند';
        if (els.statPatientsCount) els.statPatientsCount.textContent = `الفحوص المنشأة: ${totals.studies_count}`;
        const scope = `${from} ← ${to} · الأسبوع يبدأ السبت. التحصيل والمستردات حسب تاريخ الحركة؛ المصروف اليومي حسب تاريخه المحاسبي. المتبقي وتوزيع الأجهزة أرصدة حالية لفحوص منشأة بالفترة.`;
        byId('financeScope').textContent = scope + (finance.complete ? '' : ' التفاصيل محدودة بأول 10000 حركة؛ الإجماليات شاملة.');
        byId('ledgerScope').textContent = scope + (finance.complete ? '' : ' السجل جزئي — التصدير معطّل.');
        byId('exportLedgerBtn').disabled = !finance.complete;
        byId('exportLedgerBtn').classList.toggle('opacity-40', !finance.complete);
        document.querySelectorAll('.period-btn').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.period === state.period)));
        renderLedger();
      } catch (error) {
        if (revision !== finance.revision) return;
        finance.complete = false; finance.ledger = []; finance.expenses = [];
        ['statTotalRevenue','statCollected','statExpenses','statNetProfit','statNetCash','statRefunds'].forEach(id => byId(id).textContent = 'غير متاح');
        els.statRemaining.textContent = '';
        byId('financeScope').textContent = error.message;
        byId('ledgerScope').textContent = 'تعذر تحميل البيانات؛ لا توجد نتائج موثوقة.';
        byId('exportLedgerBtn').disabled = true;
        renderLedger();
        throw error;
      }
    })();
    finance.pending = task;
    task.finally(() => { if (finance.pending === task) finance.pending = null; }).catch(() => {});
    return task;
  }
  function ledgerRows() {
    const kinds = {collection:'تحصيل', correction:'تصحيح', refund:'مسترد', legacy:'رصيد قديم (تاريخ تقديري)', legacy_refund:'مسترد قديم (تاريخ تقديري)'};
    return finance.ledger.map(row => {
      if (row.source === 'payment') return {date:row.date, title:`${row.full_name} — ${row.study_name} (${row.accession_number}) · ${kinds[row.kind] || row.kind} · ${row.actor_name || 'غير منسوب'}`,
        category:RIS.paymentMethodLabel(row.category), incoming:Math.max(0, Number(row.amount)), outgoing:Math.max(0, -Number(row.amount))};
      return {date:row.date, title:row.title || (row.source === 'daily_expense' ? 'مصروف يومي' : 'مصروف'), category:row.category, incoming:0, outgoing:Number(row.amount)};
    });
  }
  function renderLedger() {
    byId('ledgerBody').innerHTML = ledgerRows().map(row => `<tr class="border-b"><td class="p-3">${esc(RIS.formatDateTime(row.date))}</td><td class="p-3">${esc(row.title)}</td><td>${esc(row.category)}</td><td>${money(row.incoming)}</td><td>${money(row.outgoing)}</td></tr>`).join('') || '<tr><td colspan="5" class="p-5">لا توجد بيانات معروضة.</td></tr>';
  }
  byId('refreshFinanceBtn')?.addEventListener('click', () => {loadExpenses(); loadDebts(); loadDurableFinance();});
  byId('customDateForm')?.addEventListener('submit', event => {
    event.preventDefault(); state.period = 'custom'; loadExpenses(); loadDurableFinance();
  });
  byId('exportLedgerBtn')?.addEventListener('click', () => {
    if (!finance.complete) return;
    // Formula injection protection for spreadsheet programs; quoting alone is insufficient.
    const csvCell = value => '"' + String(value ?? '').replace(/^[\s]*[=+@\-]/, match => "'" + match).replace(/"/g, '""') + '"';
    const rows = [['التاريخ','البيان','التصنيف / الوسيلة','وارد (حركة)','منصرف'], ...ledgerRows().map(row => [row.date,row.title,row.category,row.incoming,row.outgoing])];
    const blob = new Blob(['\uFEFF', rows.map(row => row.map(csvCell).join(',')).join('\r\n')], {type:'text/csv;charset=utf-8'});
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = `ledger_${finance.key.replace(':','_')}.csv`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  async function loadDebts() {
    byId('debtScope').textContent = 'جاري تحميل المديونيات…';
    try {
      const rows = await RIS.apiFetch('/api/studies?q=' + encodeURIComponent(byId('debtSearch').value.trim()));
      finance.debts = new Map(rows.filter(row => Number(row.remaining_amount) > 0).map(row => [String(row.id), row]));
      byId('debtScope').textContent = `جميع التواريخ، مستقلة عن فلتر الفترة. أحدث ${rows.length} فحص مطابق (حد API: 500 فحص، ثم تُستخرج المديونيات منها). ${rows.length === 500 ? 'النتائج قد لا تشمل كل المديونيات؛ ضيّق البحث بالاسم أو رقم الملف.' : ''}`;
      byId('debtBody').innerHTML = [...finance.debts.values()].map(row => `<tr class="border-b"><td class="p-3">${esc(row.full_name)}<br><small>${esc(row.patient_code)}</small></td><td>${esc(row.study_name)}<br><small>${esc(RIS.formatDateTime(row.created_at))}</small></td><td>${money(row.price)}</td><td>${money(row.paid_amount)}</td><td>${money(row.remaining_amount)}</td><td><button data-collect="${row.id}" class="btn-atelier-primary px-3 py-2">تحصيل المتبقي</button></td></tr>`).join('') || '<tr><td colspan="6" class="p-5">لا توجد مديونيات ضمن النتائج المسترجعة.</td></tr>';
    } catch (error) {
      byId('debtScope').textContent = error.message; byId('debtBody').innerHTML = ''; RIS.showToast(error.message,'error');
    }
  }
  byId('debtSearchForm')?.addEventListener('submit', event => {event.preventDefault(); loadDebts();});
  byId('debtBody')?.addEventListener('click', async event => {
    const button = event.target.closest('[data-collect]'); if (!button || button.disabled) return;
    button.disabled = true;
    try {
      const current = await RIS.apiFetch('/api/studies/' + button.dataset.collect);
      const remaining = Math.max(0, Math.round((Number(current.price)-Number(current.paid_amount))*100)/100);
      if (!remaining) { await loadDebts(); return; }
      const ok = await RIS.showConfirmModal({title:'تحصيل كامل المتبقي', message:`تأكيد استلام ${RIS.formatCurrency(remaining)} من ${current.full_name}؟ سيتم تحديث رصيد الفحص بنفس وسيلة السداد (${RIS.paymentMethodLabel(current.payment_method)}). تُسجل الدفعة باسم المستخدم الحالي وورديته تلقائياً، ويمنع الخادم تعارض تعديل الرصيد.`, confirmLabel:'تأكيد الاستلام والتحصيل'});
      if (!ok) return;
      const fresh = await RIS.apiFetch('/api/studies/' + button.dataset.collect);
      if (Number(fresh.paid_amount) !== Number(current.paid_amount) || Number(fresh.price) !== Number(current.price)) throw new Error('تغير رصيد الفحص أثناء التأكيد، أعد تحميل البيانات وحاول مجدداً.');
      await RIS.apiFetch('/api/studies/' + current.id + '/edit-details', {method:'PUT', body:{paid_amount:Number(current.price),expected_paid_amount:Number(current.paid_amount),expected_price:Number(current.price),reason:'تحصيل المتبقي'}});
      RIS.showToast('تم تحديث المدفوع وتحصيل المتبقي','success');
      await Promise.all([loadDebts(), loadExpenses(), loadDurableFinance()]);
    } catch (error) { RIS.showToast(error.message,'error'); }
    finally { button.disabled = false; }
  });
  let financeViewRevision = 0;
  const payoutKeys = new Map();
  async function loadDurableFinance() {
    const revision = ++financeViewRevision;
    finance.durableReady = false;
    document.querySelectorAll('[data-save-commission],[data-payout],[data-close-shift]').forEach(button => button.disabled = true);
    const [from,to] = dateBounds(), query = new URLSearchParams({from,to}).toString();
    byId('commissionScope').textContent = 'جاري تحميل المستحقات المحفوظة…';
    byId('shiftScope').textContent = 'جاري تحميل الورديات…';
    try {
      const [summary,shiftData,history] = await Promise.all([
        RIS.apiFetch('/api/finance/doctors?' + query), RIS.apiFetch('/api/finance/shifts?' + query), RIS.apiFetch('/api/doctor-payouts?' + query)
      ]);
      if (revision !== financeViewRevision || typeof document === 'undefined' || !document || !byId('commissionScope')) return;
      finance.doctors = summary.doctors;
      finance.shiftRows = new Map(shiftData.shifts.map(shift => [String(shift.id),shift]));
      finance.durablePeriod = {from,to};
      finance.durableReady = true;
      renderCommissions(); renderShifts();
      byId('commissionScope').textContent = `${from} ← ${to} · تاريخ إنشاء الفحص. المستحقات للحالات المعتمدة غير المسوّاة فقط؛ النسبة الحالية تطبق عليها، ولا تغير الصرف السابق. إجمالي المصروف السابق لكل طبيب يشمل كل التواريخ.`;
      byId('shiftScope').textContent = `${shiftData.message} · كل الورديات المفتوحة + الورديات المقفلة خلال ${from} ← ${to}. أرصدة قبل الترحيل غير منسوبة: ${RIS.formatCurrency(shiftData.legacy.amount)} (${shiftData.legacy.payments_count} رصيد). المصروفات العامة مستقلة ولا تُنسب لهذه الورديات.`;
      byId('payoutHistoryBody').innerHTML = history.payouts.map(payout => `<tr class="border-b"><td class="p-3">#${payout.id}</td><td>${esc(payout.doctor_name)}</td><td>${money(payout.amount)}</td><td>${payout.cases_count}</td><td>${esc(payout.period_note || '—')}</td><td>${esc(RIS.formatDateTime(payout.paid_at))}</td><td>${esc(payout.paid_by_name)}</td><td>#${payout.expense_id}</td></tr>`).join('') || '<tr><td colspan="8" class="p-4">لا يوجد صرف في الفترة المحددة.</td></tr>';
      byId('payoutHistoryScope').textContent = `أحدث ${history.limit} عملية كحد أقصى، حسب تاريخ الصرف الفعلي وليس تاريخ الحالات.`;
    } catch (error) {
      if (revision !== financeViewRevision || typeof document === 'undefined' || !document || !byId('commissionScope')) return;
      finance.durableReady = false;
      byId('commissionScope').textContent = error.message;
      byId('shiftScope').textContent = error.message;
      byId('payoutHistoryBody').innerHTML = '';
      byId('commissionsBody').innerHTML = '<tr><td colspan="8" class="p-4">تعذر تحميل المستحقات؛ الصرف غير متاح حتى التحديث.</td></tr>';
      byId('shiftsBody').innerHTML = '<tr><td colspan="9" class="p-4">تعذر تحميل الورديات.</td></tr>';
      RIS.showToast(error.message,'error');
    }
  }
  function renderCommissions() {
    if (!finance.durableReady) return;
    byId('commissionsBody').innerHTML = finance.doctors.map(doctor => `<tr data-doctor="${doctor.id}" class="border-b">
      <td class="p-3">${esc(doctor.full_name)}${doctor.is_active ? '' : ' (موقوف)'}</td>
      <td><select data-rate-type aria-label="نوع حساب ${esc(doctor.full_name)}" class="atelier-input"><option value="percentage" ${doctor.commission_type==='percentage'?'selected':''}>نسبة من قيمة الفحص %</option><option value="fixed" ${doctor.commission_type==='fixed'?'selected':''}>مبلغ لكل حالة</option></select></td>
      <td><input data-rate-value aria-label="قيمة عمولة ${esc(doctor.full_name)}" class="atelier-input" style="width:100px" type="number" min="0" max="${doctor.commission_type==='percentage'?100:1000000}" step="0.01" required value="${doctor.commission_value}"><button data-save-commission class="text-teal-800 px-3 py-2 font-bold">حفظ النسبة / المبلغ</button><small data-rate-state class="block text-slate-500">محفوظ</small></td>
      <td>${doctor.approved_cases}<small class="block">غير مسوّاة: ${doctor.unpaid_cases}</small></td><td>${money(doctor.approved_revenue)}</td>
      <td>${money(doctor.due_amount)}</td><td>${money(doctor.paid_total)}</td>
      <td><button data-payout ${doctor.due_amount > 0 ? '' : 'disabled'} class="btn-atelier-primary px-3 py-2 disabled:opacity-40">تسوية وصرف المستحقات</button></td></tr>`).join('') || '<tr><td colspan="8" class="p-5">لا توجد حسابات أطباء.</td></tr>';
  }
  function renderShifts() {
    byId('shiftsBody').innerHTML = [...finance.shiftRows.values()].map(shift => `<tr class="border-b">
      <td class="p-3">${esc(shift.employee_name)}<small class="block">${esc(shift.username)}</small></td>
      <td>#${shift.id}<small class="block">${esc(RIS.formatDateTime(shift.opened_at))}${shift.closed_at ? '<br>إغلاق: ' + esc(RIS.formatDateTime(shift.closed_at)) : ''}</small></td>
      <td>${money(shift.collected_total)}<small class="block">${shift.payments_count} حركة</small></td><td>${money(shift.cash_total)}</td><td>${money(shift.electronic_total)}</td>
      <td>${shift.closed_at ? money(shift.handed_amount) : '—'}</td><td>${shift.closed_at ? money(shift.difference) : '—'}</td>
      <td>${shift.closed_at ? 'مقفلة بواسطة ' + esc(shift.closed_by_name) : 'مفتوحة'}<small class="block">${esc(shift.close_note || '')}</small></td>
      <td>${shift.closed_at ? 'مقفلة نهائياً' : `<button data-close-shift="${shift.id}" class="btn-atelier-primary px-3 py-2">تقفيل وتسليم النقدية</button>`}</td></tr>`).join('') || '<tr><td colspan="9" class="p-4">لم تُسجّل ورديات بعد؛ تبدأ تلقائياً مع أول تحصيل بعد التحديث.</td></tr>';
  }
  // A real form rather than prompt(): numeric validation, explicit confirmation,
  // and no mutation until the authenticated API accepts the operation.
  function financialDialog({title,details,amount,label,readonly=false,confirmLabel}) {
    return new Promise(resolve => {
      const overlay = document.createElement('div');
      overlay.className='fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4';
      overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label',title);
      overlay.innerHTML=`<form class="bg-white p-6 rounded-2xl max-w-lg w-full space-y-4"><h3 class="font-bold">${esc(title)}</h3><p class="text-sm whitespace-pre-line">${esc(details)}</p><label class="block text-sm">${esc(label)}<input data-amount type="number" min="0" max="1000000000" step="0.01" required ${readonly?'readonly':''} value="${amount}" class="atelier-input"></label><label class="block text-sm">ملاحظة / بيان الفترة<input data-note maxlength="300" class="atelier-input"></label><div class="flex gap-3"><button type="submit" class="btn-atelier-primary px-4 py-2">${esc(confirmLabel)}</button><button type="button" data-cancel class="px-4 py-2 bg-slate-100 rounded-xl">إلغاء</button></div></form>`;
      const previous=document.activeElement;
      const close=value=>{overlay.remove();document.removeEventListener('keydown',keydown);previous?.focus();resolve(value);};
      const keydown=event=>{
        if(event.key==='Escape') close(null);
        if(event.key==='Tab') {
          const items=[...overlay.querySelectorAll('input,button')],first=items[0],last=items.at(-1);
          if(event.shiftKey && document.activeElement===first){event.preventDefault();last.focus();}
          if(!event.shiftKey && document.activeElement===last){event.preventDefault();first.focus();}
        }
      };
      overlay.querySelector('form').onsubmit=event=>{event.preventDefault();close({amount:Number(overlay.querySelector('[data-amount]').value),note:overlay.querySelector('[data-note]').value.trim()});};
      overlay.querySelector('[data-cancel]').onclick=()=>close(null);
      document.addEventListener('keydown',keydown);document.body.appendChild(overlay);overlay.querySelector('[data-amount]').focus();
    });
  }
  byId('commissionsBody')?.addEventListener('input', event => {
    const row=event.target.closest('[data-doctor]');if(!row)return;
    const input=row.querySelector('[data-rate-value]');input.max=row.querySelector('[data-rate-type]').value==='percentage'?'100':'1000000';
    row.dataset.dirty='1';row.querySelector('[data-payout]').disabled=true;
    row.querySelector('[data-rate-state]').textContent='تعديل غير محفوظ — احفظ قبل الصرف';
  });
  byId('commissionsBody')?.addEventListener('click',async event => {
    const row=event.target.closest('[data-doctor]');if(!row || !finance.durableReady)return;
    const save=event.target.closest('[data-save-commission]'),payout=event.target.closest('[data-payout]');
    if(!save && !payout)return;
    const button=save || payout;if(button.disabled)return;
    button.disabled=true;
    try {
      if(save) {
        const input=row.querySelector('[data-rate-value]');
        if(!input.reportValidity())return;
        await RIS.apiFetch(`/api/users/${row.dataset.doctor}/commission`,{method:'PUT',body:{commission_type:row.querySelector('[data-rate-type]').value,commission_value:Number(input.value)}});
        RIS.showToast('تم حفظ العمولة في قاعدة البيانات','success');
      } else {
        if(row.dataset.dirty)return;
        const doctor=finance.doctors.find(item=>String(item.id)===row.dataset.doctor),period={...finance.durablePeriod};
        const answer=await financialDialog({title:'تأكيد صرف مستحقات الطبيب',details:`${doctor.full_name}\nعدد الحالات غير المسوّاة: ${doctor.unpaid_cases}\nالفترة حسب إنشاء الحالات: ${period.from} ← ${period.to}\nسيُسجّل الصرف ومصروف الخزينة معاً، ولن تُصرف الحالات نفسها مرتين.`,amount:doctor.due_amount,label:'مبلغ الصرف المحسوب من الخادم',readonly:true,confirmLabel:'تأكيد الصرف الفعلي'});
        if(!answer)return;
        const fingerprint=JSON.stringify([doctor.id,period,doctor.due_amount,doctor.unpaid_cases,answer.note]);
        if(!payoutKeys.has(fingerprint)) payoutKeys.set(fingerprint,crypto.randomUUID ? crypto.randomUUID() : 'payout_'+Date.now()+'_'+Math.random().toString(36).slice(2));
        await RIS.apiFetch('/api/doctor-payouts',{method:'POST',body:{doctor_id:doctor.id,amount:doctor.due_amount,cases_count:doctor.unpaid_cases,period_note:answer.note,request_key:payoutKeys.get(fingerprint),...period}});
        payoutKeys.delete(fingerprint);
        RIS.showToast('تم صرف المستحقات وتسجيل المصروف بالخزينة','success');
        await loadExpenses();
      }
      await loadDurableFinance();
    } catch(error) {RIS.showToast(error.message,'error');await loadDurableFinance();}
    finally {button.disabled=false;}
  });
  byId('shiftsBody')?.addEventListener('click',async event=>{
    const button=event.target.closest('[data-close-shift]');if(!button || button.disabled)return;
    const shift=finance.shiftRows.get(button.dataset.closeShift);if(!shift || !finance.durableReady)return;
    button.disabled=true;
    try {
      const answer=await financialDialog({title:'تقفيل الوردية وتسليم النقدية',details:`${shift.employee_name} — وردية #${shift.id}\nالنقدية المتوقعة: ${RIS.formatCurrency(shift.cash_total)}\nالتحويلات لا تدخل في التسليم النقدي. يسجل الفرق ولا يسجل التسليم إيراداً أو مصروفاً جديداً. لا يمكن تعديل الوردية بعد التقفيل.`,amount:Math.max(0,shift.cash_total),label:'النقدية المستلمة فعلياً من الموظف',confirmLabel:'تأكيد التقفيل النهائي'});
      if(!answer)return;
      await RIS.apiFetch(`/api/finance/shifts/${shift.id}/close`,{method:'POST',body:{handed_amount:answer.amount,expected_cash:shift.cash_total,payments_count:shift.payments_count,note:answer.note}});
      RIS.showToast('تم تقفيل الوردية وحفظ التسليم والفرق','success');await loadDurableFinance();
    } catch(error){RIS.showToast(error.message,'error');await loadDurableFinance();}
    finally{button.disabled=false;}
  });
  byId('reloadDurableFinance')?.addEventListener('click',loadDurableFinance);
  byId('reloadShifts')?.addEventListener('click',loadDurableFinance);

  for (const key of ['receipt_paper_size','report_paper_size','print_mode']) byId('set_' + key)?.addEventListener('change', renderBrandingPreview);
  byId('testReportPrint')?.addEventListener('click', () => RIS.printConfiguredReport({...SAMPLE_PREVIEW_STUDY, report_text:'<h3>PRINT TEST — اختبار الطباعة</h3><p>هذه ورقة اختبار فقط. تحقق من المقاس والهوامش ووضوح النص وعدم ظهور الترويسة على الورق المطبوع مسبقاً.</p>'}, '', buildDraftSettings()).catch(error => RIS.showToast(error.message,'error')));
  byId('testReceiptPrint')?.addEventListener('click', () => RIS.previewConfiguredReceipt({...SAMPLE_PREVIEW_STUDY, full_name:'نسخة اختبار — ليست إيصال سداد'},14,buildDraftSettings()));

  // ─── Pending Approvals & Audit Log (Manager console) ─────────────────────

  let approvalsAudioCtx = null;
  function playApprovalAlert() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      approvalsAudioCtx = approvalsAudioCtx || new Ctx();
      const ctx = approvalsAudioCtx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.setValueAtTime(1175, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.5);
      osc.start();
      osc.stop(ctx.currentTime + 0.5);
    } catch (_) {}
  }

  function approvalTypeLabel(t) {
    if (t === 'edit') return { label: 'تعديل', cls: 'text-teal-800 bg-teal-50 border border-teal-200' };
    if (t === 'cancel') return { label: 'إلغاء', cls: 'text-rose-800 bg-rose-50 border border-rose-200' };
    if (t === 'reschedule') return { label: 'تأجيل', cls: 'text-amber-800 bg-amber-50 border border-amber-200' };
    return { label: t, cls: 'text-slate-700 bg-slate-100' };
  }

  function fmtAuditValues(obj) {
    let parsed = obj;
    if (typeof obj === 'string') { try { parsed = JSON.parse(obj); } catch (_) { parsed = {}; } }
    const parts = [];
    for (const [k, v] of Object.entries(parsed || {})) {
      if (v === undefined || v === null || v === '') continue;
      if (k === 'patient' && typeof v === 'object') {
        parts.push(`${k}: ${Object.entries(v).filter(([kk, vv]) => vv !== undefined).map(([kk, vv]) => `${kk}=${vv}`).join('، ')}`);
      } else {
        parts.push(`${k}: ${v}`);
      }
    }
    return parts.join(' · ') || '—';
  }

  async function loadApprovals() {
    try {
      const data = await RIS.apiFetch('/api/admin/approvals?status=pending');
      const rows = (data && data.approvals) ? data.approvals : [];
      const count = rows.length;
      brandingEls.pendingApprovalsCount.textContent = `${count} طلب${count === 1 ? '' : 'ات'} معلقة`;
      if (!count) {
        brandingEls.approvalsBody.innerHTML = `<tr><td colspan="7" class="py-10 text-center text-xs text-slate-400">لا توجد طلبات معلقة</td></tr>`;
        return;
      }
      brandingEls.approvalsBody.innerHTML = rows.map((r) => {
        const meta = approvalTypeLabel(r.request_type);
        let detail = '';
        try {
          const p = JSON.parse(r.payload_json || '{}');
          if (r.request_type === 'edit') {
            const changes = [];
            if (p.modality) changes.push(`جهاز: ${p.modality}`);
            if (p.study_name) changes.push(`فحص: ${p.study_name}`);
            if (p.price !== undefined) changes.push(`تكلفة: ${p.price}`);
            if (p.paid_amount !== undefined) changes.push(`مدفوع: ${p.paid_amount}`);
            if (p.payment_method) changes.push(`سداد: ${p.payment_method}`);
            if (p.patient && typeof p.patient === 'object') {
              const pch = Object.entries(p.patient).filter(([k, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`).join('، ');
              changes.push(`مريض: ${pch}`);
            }
            detail = changes.join(' · ') || 'تعديل البيانات';
          } else if (r.request_type === 'cancel') {
            detail = `استرداد: ${p.refund_amount || 0} ج.م · ${p.refund_payment_method ? RIS.paymentMethodLabel(p.refund_payment_method) : 'وسيلة الفحص'}`;
          } else if (r.request_type === 'reschedule') {
            detail = `التاريخ الجديد: ${p.scheduled_date || '—'}`;
          }
        } catch (_) { detail = ''; }
        return `
          <tr class="align-top">
            <td class="py-3 px-2">
              <div class="font-semibold text-[#0B1F3A] text-xs">${RIS.escapeHtml(r.patient_name || `فحص #${r.study_id}`)}</div>
              <div class="text-[11px] text-slate-500">${RIS.escapeHtml(r.study_study_name || '')} · ${RIS.escapeHtml(r.study_accession_number || '')}</div>
            </td>
            <td class="py-3 px-2"><span class="inline-flex px-2 py-0.5 text-[11px] font-bold rounded-lg ${meta.cls}">${meta.label}</span></td>
            <td class="py-3 px-2 text-xs text-slate-700 max-w-[220px]">${RIS.escapeHtml(r.reason || '—')}</td>
            <td class="py-3 px-2 text-xs text-slate-600">${RIS.escapeHtml(r.requested_by_name || '—')}</td>
            <td class="py-3 px-2 text-[11px] text-slate-500 max-w-[200px]">${RIS.escapeHtml(detail)}</td>
            <td class="py-3 px-2 text-[11px] text-slate-500 whitespace-nowrap">${RIS.escapeHtml(RIS.formatDateTime(r.created_at))}</td>
            <td class="py-3 px-2 whitespace-nowrap">
              <button type="button" data-approve="${r.id}" class="btn-atelier-primary px-3 py-1.5 text-[11px] font-bold whitespace-nowrap">موافقة</button>
              <button type="button" data-reject="${r.id}" class="px-3 py-1.5 text-[11px] font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg whitespace-nowrap">رفض</button>
            </td>
          </tr>`;
      }).join('');
    } catch (err) {
      RIS.showToast(err.message || 'تعذر تحميل طلبات الموافقة', 'error');
    }
  }

  async function loadAuditLogs() {
    try {
      const data = await RIS.apiFetch('/api/admin/audit-logs');
      const rows = (data && data.logs) ? data.logs : [];
      if (!rows.length) {
        brandingEls.auditBody.innerHTML = `<tr><td colspan="7" class="py-10 text-center text-xs text-slate-400">لا توجد سجلات</td></tr>`;
        return;
      }
      const actionMeta = {
        edit: { label: 'تعديل', cls: 'text-teal-800 bg-teal-50' },
        cancel: { label: 'إلغاء', cls: 'text-rose-800 bg-rose-50' },
        reschedule: { label: 'تأجيل', cls: 'text-amber-800 bg-amber-50' },
        delete: { label: 'حذف', cls: 'text-slate-800 bg-slate-100' }
      };
      brandingEls.auditBody.innerHTML = rows.map((r) => {
        const a = actionMeta[r.action_type] || { label: r.action_type, cls: 'text-slate-700 bg-slate-100' };
        return `
          <tr class="align-top">
            <td class="py-3 px-2 text-[11px] text-slate-500 whitespace-nowrap">${RIS.escapeHtml(RIS.formatDateTime(r.created_at))}</td>
            <td class="py-3 px-2 text-xs font-semibold text-[#0B1F3A]">فحص #${RIS.escapeHtml(r.study_id)}</td>
            <td class="py-3 px-2"><span class="inline-flex px-2 py-0.5 text-[11px] font-bold rounded-lg ${a.cls}">${a.label}</span></td>
            <td class="py-3 px-2 text-[11px] text-slate-600 max-w-[260px]">
              <span class="text-slate-400">قبل:</span> ${RIS.escapeHtml(fmtAuditValues(r.old_values))}<br>
              <span class="text-slate-400">بعد:</span> ${RIS.escapeHtml(fmtAuditValues(r.new_values))}
            </td>
            <td class="py-3 px-2 text-xs text-slate-700 max-w-[180px]">${RIS.escapeHtml(r.reason || '—')}</td>
            <td class="py-3 px-2 text-[11px] text-slate-600">${RIS.escapeHtml(r.changed_by_name || '—')}</td>
            <td class="py-3 px-2 text-[11px] text-slate-600">${RIS.escapeHtml(r.approved_by_name || '—')}</td>
          </tr>`;
      }).join('');
    } catch (err) {
      RIS.showToast(err.message || 'تعذر تحميل سجل المراقبة', 'error');
    }
  }

  brandingEls.reloadApprovalsBtn?.addEventListener('click', () => { loadApprovals(); loadAuditLogs(); });
  brandingEls.reloadAuditBtn?.addEventListener('click', () => { loadAuditLogs(); });

  // ─── Daily Expenses management (admin) ─────────────────────────────────

  async function loadAdminDailyExpenses() {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const data = await RIS.apiFetch(`/api/daily-expenses?date=${today}`);
      const rows = (data && data.expenses) ? data.expenses : [];
      const total = (data && data.total) || 0;
      brandingEls.adminDailyExpenseTotal.textContent = `الإجمالي: ${RIS.formatCurrency(total)}`;
      if (!rows.length) {
        brandingEls.adminDailyExpenseBody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-xs text-slate-400">لا توجد مصروفات اليوم</td></tr>`;
        return;
      }
      brandingEls.adminDailyExpenseBody.innerHTML = rows.map((e) => `
        <tr class="align-top">
          <td class="py-2.5 px-2 text-[11px] text-slate-500 whitespace-nowrap">${RIS.escapeHtml(e.expense_date)}</td>
          <td class="py-2.5 px-2 text-xs font-semibold text-[#0B1F3A]">${RIS.escapeHtml(e.category)}</td>
          <td class="py-2.5 px-2 text-xs text-slate-600 max-w-[240px]">${RIS.escapeHtml(e.description || '—')}</td>
          <td class="py-2.5 px-2 text-[11px] text-slate-600">${RIS.escapeHtml(e.recorded_by || '—')}</td>
          <td class="py-2.5 px-2 text-xs font-mono font-bold text-rose-700 tabular-nums">${RIS.formatCurrency(e.amount)}</td>
          <td class="py-2.5 px-2 whitespace-nowrap">
            <button type="button" data-delete-expense="${e.id}" class="px-2.5 py-1 text-[11px] font-bold text-red-600 bg-red-50 hover:bg-red-100 rounded-lg">حذف</button>
          </td>
        </tr>`).join('');
    } catch (err) {
      RIS.showToast(err.message || 'تعذر تحميل المصروفات اليومية', 'error');
    }
  }

  brandingEls.reloadDailyExpensesBtn?.addEventListener('click', () => { loadAdminDailyExpenses(); });

  brandingEls.adminDailyExpenseBody?.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-delete-expense]');
    if (!btn) return;
    const id = btn.dataset.deleteExpense;
    try {
      const confirmed = await RIS.showConfirmModal({
        title: 'حذف المصروف',
        message: 'هل أنت متأكد من حذف هذا المصروف؟ سيتم تسجيل الحذف في سجل الرقابة.',
        confirmLabel: 'حذف نهائي',
        dangerous: true
      });
      if (!confirmed) return;
      await RIS.apiFetch(`/api/daily-expenses/${id}`, { method: 'DELETE', body: { reason: 'حذف مصروف' } });
      RIS.showToast('تم حذف المصروف بنجاح', 'success');
      await Promise.all([loadAdminDailyExpenses(), loadDurableFinance()]);
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  });

  brandingEls.approvalsBody?.addEventListener('click', async (event) => {
    const approveBtn = event.target.closest('[data-approve]');
    const rejectBtn = event.target.closest('[data-reject]');
    if (!approveBtn && !rejectBtn) return;
    const id = approveBtn ? approveBtn.dataset.approve : rejectBtn.dataset.reject;
    try {
      if (approveBtn) {
        const confirmed = await RIS.showConfirmModal({
          title: 'تأكيد الموافقة',
          message: 'سيتم تنفيذ الطلب فوراً وتسجيله في سجل المراقبة. هل تريد المتابعة؟',
          confirmLabel: 'تأكيد الموافقة',
          dangerous: false
        });
        if (!confirmed) return;
        await RIS.apiFetch(`/api/admin/approvals/${id}/approve`, { method: 'POST' });
        RIS.showToast('تمت الموافقة وتنفيذ الطلب بنجاح', 'success');
      } else {
        await RIS.apiFetch(`/api/admin/approvals/${id}/reject`, { method: 'POST' });
        RIS.showToast('تم رفض الطلب', 'success');
      }
      await Promise.all([loadApprovals(), loadAuditLogs()]);
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  });

  // ─── Unified Debts, Contracted Entities, Claim PDFs & Collection Audit Hub ──

  const admDebtsState = {
    entities: [],
    ledgerRows: [],
    activeEntityId: null,
    activeStatement: null
  };

  function getStmtQueryParams() {
    const from = byId('stmtFromDate')?.value || '';
    const to = byId('stmtToDate')?.value || '';
    if (from && to) return new URLSearchParams({ period: 'custom', from, to });
    return new URLSearchParams({ period: 'all' });
  }

  async function loadAdminDebtsHub(silent = true) {
    try {
      const lFrom = byId('ledgerAuditFrom')?.value || '';
      const lTo = byId('ledgerAuditTo')?.value || '';
      const ledgerParams = (lFrom && lTo)
        ? new URLSearchParams({ period: 'custom', from: lFrom, to: lTo })
        : new URLSearchParams({ period: 'all' });

      const [openRes, entRes, ledgerRes] = await Promise.all([
        RIS.apiFetch('/api/debts/open'),
        RIS.apiFetch('/api/contracted-entities'),
        RIS.apiFetch(`/api/debts/ledger?${ledgerParams.toString()}`)
      ]);

      const summary = openRes?.summary || {};
      const pTotal = Number(summary.patient_debts_total) || 0;
      const eTotal = Number(summary.entity_claims_total) || 0;
      const grand = Math.round((pTotal + eTotal) * 100) / 100;
      const openCount = (Number(summary.patient_debts_count) || 0) + (Number(summary.entity_claims_count) || 0);

      if (byId('admDebtPatientTotal')) byId('admDebtPatientTotal').textContent = RIS.formatCurrency(pTotal);
      if (byId('admDebtEntityTotal')) byId('admDebtEntityTotal').textContent = RIS.formatCurrency(eTotal);
      if (byId('admDebtGrandTotal')) byId('admDebtGrandTotal').textContent = RIS.formatCurrency(grand);
      if (byId('admDebtOpenCountNote')) byId('admDebtOpenCountNote').textContent = `${openCount} ذمة مفتوحة غير مسددة`;

      admDebtsState.entities = Array.isArray(entRes?.entities) ? entRes.entities : [];
      if (byId('admEntitiesActiveCount')) {
        byId('admEntitiesActiveCount').textContent = String(admDebtsState.entities.filter((x) => x.is_active).length);
      }
      renderAdminEntitiesTable();

      admDebtsState.ledgerRows = Array.isArray(ledgerRes?.ledger) ? ledgerRes.ledger : [];
      renderAdminPaymentsLedger();

      if (admDebtsState.activeEntityId) {
        await openEntityStatement(admDebtsState.activeEntityId, true);
      }
    } catch (err) {
      if (!silent) RIS.showToast(err.message || 'تعذر تحميل بيانات المديونيات والجهات', 'error');
    }
  }

  function renderAdminEntitiesTable() {
    const tbody = byId('adminEntitiesTableBody');
    if (!tbody) return;
    const typeLabels = { company: 'شركة / تأمين طبي', syndicate: 'نقابة مهنية', doctor: 'طبيب متعاقد' };
    if (!admDebtsState.entities.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="py-8 text-center text-xs text-slate-400">لا توجد جهات متعاقدة مسجلة بعد — أضف أول شركة أو نقابة من النموذج الجانبي</td></tr>`;
      return;
    }
    tbody.innerHTML = admDebtsState.entities.map((ent) => {
      const openBal = Number(ent.open_balance) || 0;
      const claimUrl = `/api/debts/entities/${ent.id}/claim-pdf?period=all`;
      return `
        <tr class="hover:bg-teal-50/30 transition-colors ${ent.is_active ? '' : 'opacity-55'}">
          <td class="py-3 px-3.5">
            <div class="font-bold text-[#0B1F3A] flex items-center gap-2">
              <span>${esc(ent.name)}</span>
              <span class="px-2 py-0.5 rounded bg-slate-100 text-[10.5px] font-semibold text-slate-600">${esc(typeLabels[ent.entity_type] || ent.entity_type)}</span>
              ${!ent.is_active ? '<span class="px-1.5 py-0.5 rounded bg-rose-100 text-[10px] font-bold text-rose-700">موقوفة</span>' : ''}
            </div>
            <div class="text-[11px] text-slate-500 mt-0.5">
              ${ent.contact_person ? `${esc(ent.contact_person)} · ` : ''}
              ${ent.phone ? `<span class="font-mono">${esc(ent.phone)}</span> · ` : ''}
              خصم تعاقدي: ${esc(ent.discount_percent || 0)}%
            </div>
          </td>
          <td class="py-3 px-3.5 font-mono text-xs text-slate-500" colspan="2">
            ${ent.notes ? esc(ent.notes) : 'كشف حساب ومطالبة مجمعة'}
          </td>
          <td class="py-3 px-3.5 whitespace-nowrap">
            ${openBal > 0
              ? `<span class="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 font-mono font-extrabold text-amber-900 text-xs">${esc(RIS.formatCurrency(openBal))}</span>`
              : `<span class="text-xs font-bold text-emerald-700">خالص (0 ج.م)</span>`}
          </td>
          <td class="py-3 px-3.5 whitespace-nowrap text-left">
            <div class="flex items-center justify-end gap-1.5">
              <button type="button" data-ent-stmt="${ent.id}" class="btn-atelier-primary px-3 py-1.5 text-xs font-extrabold">كشف حساب وتسوية</button>
              <a href="${esc(claimUrl)}" target="_blank" rel="noopener" class="btn-atelier-sapphire px-3 py-1.5 text-xs font-bold">PDF مطالبة</a>
              <button type="button" data-ent-edit="${ent.id}" class="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">تعديل</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  function resetContractedEntityForm() {
    byId('contractedEntityForm')?.reset();
    byId('entity_edit_id').value = '';
    byId('entityFormTitle').textContent = 'إضافة جهة متعاقدة جديدة';
    byId('saveEntityBtn').textContent = 'حفظ الجهة المتعاقدة';
    byId('resetEntityFormBtn')?.classList.add('hidden');
  }

  byId('resetEntityFormBtn')?.addEventListener('click', resetContractedEntityForm);
  byId('refreshAdminDebtsTabBtn')?.addEventListener('click', () => loadAdminDebtsHub(false));

  byId('contractedEntityForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = byId('entity_edit_id')?.value || '';
    const body = {
      name: byId('entity_name_input')?.value?.trim(),
      entity_type: byId('entity_type_select')?.value || 'company',
      discount_percent: Number(byId('entity_discount_input')?.value) || 0,
      contact_person: byId('entity_contact_input')?.value?.trim() || '',
      phone: byId('entity_phone_input')?.value?.trim() || '',
      notes: byId('entity_notes_input')?.value?.trim() || ''
    };
    const btn = byId('saveEntityBtn');
    if (btn) btn.disabled = true;
    try {
      if (editId) {
        await RIS.apiFetch(`/api/contracted-entities/${editId}`, { method: 'PUT', body });
        RIS.showToast('تم تحديث بيانات الجهة المتعاقدة بنجاح', 'success');
      } else {
        await RIS.apiFetch('/api/contracted-entities', { method: 'POST', body });
        RIS.showToast('تم تسجيل الجهة المتعاقدة بنجاح', 'success');
      }
      resetContractedEntityForm();
      await loadAdminDebtsHub(true);
    } catch (err) {
      RIS.showToast(err.message || 'تعذر حفظ الجهة', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  async function openEntityStatement(entityId, silent = false) {
    admDebtsState.activeEntityId = Number(entityId);
    try {
      const params = getStmtQueryParams();
      const stmt = await RIS.apiFetch(`/api/debts/entities/${entityId}/statement?${params.toString()}`);
      admDebtsState.activeStatement = stmt;

      const panel = byId('entityStatementPanel');
      panel?.classList.remove('hidden');
      byId('entityStatementTitle').textContent = `${stmt.entity.name} — (${stmt.from ? `من ${stmt.from} إلى ${stmt.to}` : 'جميع الفترات'})`;

      const pdfLink = byId('stmtExportPdfLink');
      if (pdfLink) pdfLink.href = `/api/debts/entities/${entityId}/claim-pdf?${params.toString()}`;

      const settleBtn = byId('stmtSettleBtn');
      if (settleBtn) settleBtn.disabled = !(Number(stmt.remaining_amount) > 0);

      byId('stmtTotalsBar').innerHTML = `
        <div>إجمالي المعاملات بالكشف: <span class="font-mono text-[#0B1F3A]">${esc(RIS.formatCurrency(stmt.total_amount))}</span></div>
        <div>المسدد سابقاً: <span class="font-mono text-emerald-700">${esc(RIS.formatCurrency(stmt.paid_amount))}</span></div>
        <div>صافي المطالبة المستحقة: <span class="font-mono text-rose-700 text-sm">${esc(RIS.formatCurrency(stmt.remaining_amount))} (${esc(stmt.open_items_count || 0)} بند مفتوح)</span></div>
      `;

      const statusFilter = byId('stmtStatusSelect')?.value || 'unpaid';
      const filteredItems = statusFilter === 'unpaid'
        ? (stmt.items || []).filter((x) => Number(x.remaining_amount) > 0)
        : (stmt.items || []);

      byId('entityStatementBody').innerHTML = filteredItems.length
        ? filteredItems.map((it) => `
          <tr>
            <td class="py-2.5 px-3 font-mono text-xs text-slate-500">${esc(RIS.formatDateEn(it.created_at))}</td>
            <td class="py-2.5 px-3">
              <div class="font-bold text-[#0B1F3A]">${esc(it.patient_name)}</div>
              <div class="font-mono text-[11px] text-slate-500">ID ${esc(it.patient_code)} · ${esc(it.ref_code)}</div>
            </td>
            <td class="py-2.5 px-3 font-semibold text-slate-800">${esc(it.service_name)}</td>
            <td class="py-2.5 px-3 font-mono">${esc(RIS.formatCurrency(it.total_amount))}</td>
            <td class="py-2.5 px-3 font-mono text-emerald-700">${esc(RIS.formatCurrency(it.paid_amount))}</td>
            <td class="py-2.5 px-3 font-mono font-extrabold ${Number(it.remaining_amount) > 0 ? 'text-rose-700' : 'text-emerald-700'}">${esc(RIS.formatCurrency(it.remaining_amount))}</td>
          </tr>
        `).join('')
        : `<tr><td colspan="6" class="py-8 text-center text-xs text-slate-400">لا توجد معاملات مطابقة في هذا النطاق</td></tr>`;
    } catch (err) {
      if (!silent) RIS.showToast(err.message || 'تعذر تحميل كشف الحساب', 'error');
    }
  }

  byId('adminEntitiesTableBody')?.addEventListener('click', (e) => {
    const stmtBtn = e.target.closest('button[data-ent-stmt]');
    if (stmtBtn) {
      void openEntityStatement(stmtBtn.dataset.entStmt, false);
      byId('entityStatementPanel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    const editBtn = e.target.closest('button[data-ent-edit]');
    if (editBtn) {
      const ent = admDebtsState.entities.find((x) => String(x.id) === String(editBtn.dataset.entEdit));
      if (!ent) return;
      byId('entity_edit_id').value = String(ent.id);
      byId('entity_name_input').value = ent.name || '';
      byId('entity_type_select').value = ent.entity_type || 'company';
      byId('entity_discount_input').value = ent.discount_percent ?? 0;
      byId('entity_contact_input').value = ent.contact_person || '';
      byId('entity_phone_input').value = ent.phone || '';
      byId('entity_notes_input').value = ent.notes || '';
      byId('entityFormTitle').textContent = `تعديل جهة: ${ent.name}`;
      byId('saveEntityBtn').textContent = 'حفظ التعديلات';
      byId('resetEntityFormBtn')?.classList.remove('hidden');
      byId('contractedEntityForm')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });

  byId('stmtFilterApplyBtn')?.addEventListener('click', () => {
    if (admDebtsState.activeEntityId) void openEntityStatement(admDebtsState.activeEntityId, false);
  });
  byId('stmtStatusSelect')?.addEventListener('change', () => {
    if (admDebtsState.activeEntityId) void openEntityStatement(admDebtsState.activeEntityId, true);
  });
  byId('stmtCloseBtn')?.addEventListener('click', () => {
    admDebtsState.activeEntityId = null;
    admDebtsState.activeStatement = null;
    byId('entityStatementPanel')?.classList.add('hidden');
  });

  byId('stmtSettleBtn')?.addEventListener('click', async () => {
    const stmt = admDebtsState.activeStatement;
    if (!stmt || !(Number(stmt.remaining_amount) > 0)) return;
    const ok = await RIS.showConfirmModal({
      title: `تسوية وتحصيل مطالبة: ${stmt.entity.name}`,
      message: `سيتم تحصيل وتسوية كامل المطالبة المفتوحة للفترة المحددة بقيمة (${RIS.formatCurrency(stmt.remaining_amount)}) وإدراجها في وردية التحصيل الحالية مع حفظ سجل رقابي كامل. هل تريد المتابعة؟`,
      confirmLabel: 'تأكيد التسوية والتحصيل'
    });
    if (!ok) return;
    const from = byId('stmtFromDate')?.value || '';
    const to = byId('stmtToDate')?.value || '';
    try {
      await RIS.apiFetch(`/api/debts/entities/${stmt.entity.id}/settle`, {
        method: 'POST',
        body: {
          ...(from && to ? { period: 'custom', from, to } : { period: 'all' }),
          amount: Number(stmt.remaining_amount),
          payment_method: 'Cash',
          notes: `تسوية مطالبة مجمعة — ${stmt.entity.name}`
        }
      });
      RIS.showToast('تمت تسوية مطالبة الجهة المتعاقدة بنجاح وتحديث الخزينة', 'success');
      await Promise.all([loadAdminDebtsHub(true), loadDebts(), loadDurableFinance(), refreshFinancial()]);
    } catch (err) {
      RIS.showToast(err.message || 'تعذر تسوية المطالبة', 'error');
    }
  });

  function renderAdminPaymentsLedger() {
    const tbody = byId('adminPaymentsLedgerBody');
    if (!tbody) return;
    const q = (byId('ledgerAuditSearch')?.value || '').trim().toLowerCase();
    const rows = q
      ? admDebtsState.ledgerRows.filter((r) =>
          [r.receipt_number, r.patient_name, r.patient_code, r.service_name, r.collector_full_name, r.contracted_entity_name]
            .some((v) => String(v || '').toLowerCase().includes(q))
        )
      : admDebtsState.ledgerRows;

    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="py-8 text-center text-xs text-slate-400">لا توجد حركات تحصيل مطابقة في هذا النطاق</td></tr>`;
      return;
    }

    const kindMap = {
      initial: 'دفعة حجز أولى',
      collection: 'تحصيل',
      installment: 'تحصيل قسط / متبقي',
      entity_settlement: 'تسوية جهة متعاقدة',
      refund: 'استرداد',
      correction: 'تصحيح مالي'
    };

    tbody.innerHTML = rows.map((r, idx) => `
      <tr class="hover:bg-slate-50/80">
        <td class="py-2.5 px-3 font-mono text-xs text-slate-600 whitespace-nowrap">${esc(RIS.formatDateTime(r.created_at))}</td>
        <td class="py-2.5 px-3 font-mono text-xs font-bold text-teal-800 whitespace-nowrap">${esc(r.receipt_number || `#${r.id}`)}</td>
        <td class="py-2.5 px-3">
          <div class="font-bold text-[#0B1F3A]">${esc(r.patient_name || '—')} <span class="font-mono text-[11px] text-slate-400">${r.patient_code ? `(ID ${esc(r.patient_code)})` : ''}</span></div>
          <div class="text-[11px] text-slate-500">${esc(r.service_name || '')} · <span class="font-semibold text-teal-700">${esc(kindMap[r.entry_kind] || r.entry_kind)}</span>${r.contracted_entity_name ? ` · جهة: ${esc(r.contracted_entity_name)}` : ''}</div>
        </td>
        <td class="py-2.5 px-3 font-mono font-extrabold ${Number(r.amount) < 0 ? 'text-rose-700' : 'text-emerald-700'} whitespace-nowrap">${esc(RIS.formatCurrency(r.amount))}</td>
        <td class="py-2.5 px-3 text-xs font-semibold">${esc(RIS.paymentMethodLabel ? RIS.paymentMethodLabel(r.payment_method) : r.payment_method)}</td>
        <td class="py-2.5 px-3 text-xs">
          <div class="font-bold text-slate-800">${esc(r.collector_full_name || 'النظام')}</div>
          <div class="text-[10.5px] font-mono text-slate-400">وردية #${esc(r.shift_id || '—')}</div>
        </td>
        <td class="py-2.5 px-3 text-left whitespace-nowrap">
          <button type="button" data-reprint-ledger-idx="${idx}" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold">طباعة إيصال</button>
        </td>
      </tr>
    `).join('');

    tbody.dataset.filteredCount = String(rows.length);
    admDebtsState.filteredLedgerRows = rows;
  }

  byId('ledgerAuditFilterBtn')?.addEventListener('click', () => loadAdminDebtsHub(false));
  byId('ledgerAuditSearch')?.addEventListener('input', renderAdminPaymentsLedger);
  byId('adminPaymentsLedgerBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-reprint-ledger-idx]');
    if (!btn || !RIS.previewInstallmentReceipt) return;
    const row = (admDebtsState.filteredLedgerRows || admDebtsState.ledgerRows)[Number(btn.dataset.reprintLedgerIdx)];
    if (row) RIS.previewInstallmentReceipt(row);
  });

  // ─── Operational Feature Toggles, Referring Commissions & Auto-Backups ─

  const opsAdminState = {
    availableToggles: [],
    featureToggles: {},
    referringDoctors: []
  };

  async function loadFeatureTogglesUI() {
    const grid = byId('featureTogglesGrid');
    if (!grid) return;
    try {
      const s = await RIS.apiFetch('/api/settings');
      if (typeof document === 'undefined' || !document || !byId('featureTogglesGrid')) return;
      if (window.RISFacilityMode && typeof window.RISFacilityMode.applyAdminModeUI === 'function') {
        window.RISFacilityMode.applyAdminModeUI(document, s);
      }
      opsAdminState.availableToggles = Array.isArray(s.available_feature_toggles) ? s.available_feature_toggles : [];
      opsAdminState.featureToggles = s.feature_toggles || {};
      const refSection = byId('referringCommissionsSection');
      if (refSection) {
        refSection.classList.toggle('hidden', opsAdminState.featureToggles.enable_referring_commissions === false);
      }
      if (!opsAdminState.availableToggles.length) {
        grid.innerHTML = `<div class="text-xs text-slate-400 py-3">لا توجد ميزات إضافية متاحة حالياً.</div>`;
        return;
      }
      grid.innerHTML = opsAdminState.availableToggles.map((item) => {
        const checked = Boolean(opsAdminState.featureToggles[item.key]);
        return `
          <label class="flex items-start gap-3 p-3.5 rounded-xl border ${checked ? 'border-teal-300 bg-teal-50/40' : 'border-slate-200 bg-slate-50/50'} cursor-pointer transition-colors hover:border-teal-400">
            <input type="checkbox" data-feature-toggle-key="${esc(item.key)}" ${checked ? 'checked' : ''} class="mt-1 w-4 h-4 accent-teal-700 rounded">
            <span class="space-y-0.5">
              <span class="block text-xs font-extrabold text-[#0B1F3A]">${esc(item.label_ar)}</span>
              <span class="block text-[11px] text-slate-500 leading-relaxed">${esc(item.desc_ar || '')}</span>
            </span>
          </label>
        `;
      }).join('');
    } catch (err) {
      grid.innerHTML = `<div class="text-xs text-rose-600 py-3">${esc(err.message || 'تعذر تحميل ميزات التشغيل')}</div>`;
    }
  }

  byId('saveFeatureTogglesBtn')?.addEventListener('click', async () => {
    const btn = byId('saveFeatureTogglesBtn');
    const payload = {};
    document.querySelectorAll('input[data-feature-toggle-key]').forEach((chk) => {
      payload[chk.dataset.featureToggleKey] = Boolean(chk.checked);
    });
    btn.disabled = true;
    try {
      const resp = await RIS.apiFetch('/api/admin/feature-toggles', {
        method: 'PUT',
        body: { feature_toggles: payload }
      });
      RIS.showToast(resp.message || 'تم حفظ ميزات التشغيل بنجاح', 'success');
      await RIS.loadCenterSettings(true).catch(() => {});
      await loadFeatureTogglesUI();
      await loadAdminBackups();
    } catch (err) {
      RIS.showToast(err.message || 'تعذر حفظ ميزات التشغيل', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  function syncStatementTargetSelect() {
    const kind = byId('stmt_kind')?.value || 'performing';
    const sel = byId('stmt_target_select');
    if (!sel) return;
    const prev = sel.value;
    if (kind === 'performing') {
      const docs = (finance.doctors && finance.doctors.length)
        ? finance.doctors
        : userState.users.filter((u) => u.role === 'doctor' || u.role === 'admin');
      sel.innerHTML = docs.map((d) => `<option value="${esc(String(d.id))}">${esc(d.full_name)}</option>`).join('')
        || '<option value="">— لا يوجد أطباء / أخصائيون —</option>';
    } else {
      sel.innerHTML = opsAdminState.referringDoctors.map((r) => `<option value="${esc(r.name)}">${esc(r.name)} (${r.cases_count} حالة)</option>`).join('')
        || '<option value="">— لا يوجد أطباء محولون —</option>';
    }
    if (prev && Array.from(sel.options).some((o) => o.value === prev)) sel.value = prev;
  }

  async function loadReferringCommissions() {
    const tbody = byId('referringCommissionsBody');
    if (!tbody) return;
    const [from, to] = dateBounds();
    const q = new URLSearchParams({ from, to }).toString();
    try {
      const data = await RIS.apiFetch('/api/referring-doctors/commissions?' + q);
      if (typeof document === 'undefined' || !document || !byId('referringCommissionsBody')) return;
      opsAdminState.referringDoctors = data.referring_doctors || [];
      syncStatementTargetSelect();
      if (!opsAdminState.referringDoctors.length) {
        tbody.innerHTML = `<tr><td colspan="7" class="py-6 text-center text-xs text-slate-400">لا توجد حالات مرتبطة بأطباء محولين خلال الفترة — يمكنك إضافة طبيب محول أعلاه.</td></tr>`;
        return;
      }
      tbody.innerHTML = opsAdminState.referringDoctors.map((doc) => `
        <tr data-ref-name="${esc(doc.name)}" class="hover:bg-slate-50/80">
          <td class="py-2.5 px-3 font-bold text-xs text-[#0B1F3A]">${esc(doc.name)}</td>
          <td class="py-2.5 px-3">
            <select data-ref-type class="atelier-input text-xs py-1">
              <option value="percentage" ${doc.commission_type === 'percentage' ? 'selected' : ''}>نسبة %</option>
              <option value="fixed" ${doc.commission_type === 'fixed' ? 'selected' : ''}>مبلغ ثابت</option>
            </select>
          </td>
          <td class="py-2.5 px-3">
            <input type="number" data-ref-val min="0" step="0.01" value="${Number(doc.commission_value || 0)}" class="atelier-input text-xs font-mono py-1 w-24">
          </td>
          <td class="py-2.5 px-3 font-mono text-xs">${Number(doc.cases_count || 0)}</td>
          <td class="py-2.5 px-3 font-mono text-xs">${money(doc.total_revenue || 0)}</td>
          <td class="py-2.5 px-3 font-mono text-xs font-extrabold text-teal-800">${money(doc.due_amount || 0)}</td>
          <td class="py-2.5 px-3 whitespace-nowrap">
            <button type="button" data-save-ref-comm class="text-xs font-bold text-teal-700 hover:underline ml-2">حفظ</button>
            <button type="button" data-open-ref-stmt="${esc(doc.name)}" class="text-xs font-bold text-[#0B1F3A] hover:underline">كشف PDF</button>
          </td>
        </tr>
      `).join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="7" class="py-4 text-center text-xs text-rose-600">${esc(err.message)}</td></tr>`;
    }
  }

  byId('reloadReferringCommissionsBtn')?.addEventListener('click', loadReferringCommissions);
  byId('addReferringCommissionForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = byId('ref_doc_name').value.trim();
    const commission_type = byId('ref_doc_comm_type').value;
    const commission_value = Number(byId('ref_doc_comm_val').value || 0);
    if (!name) return;
    try {
      await RIS.apiFetch('/api/referring-doctors/commission', {
        method: 'PUT',
        body: { name, commission_type, commission_value }
      });
      byId('ref_doc_name').value = '';
      RIS.showToast('تم حفظ عمولة الطبيب المحول بنجاح', 'success');
      await loadReferringCommissions();
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  });

  byId('referringCommissionsBody')?.addEventListener('click', async (e) => {
    const saveBtn = e.target.closest('button[data-save-ref-comm]');
    if (saveBtn) {
      const tr = saveBtn.closest('tr[data-ref-name]');
      if (!tr) return;
      const name = tr.dataset.refName;
      const commission_type = tr.querySelector('[data-ref-type]').value;
      const commission_value = Number(tr.querySelector('[data-ref-val]').value || 0);
      try {
        await RIS.apiFetch('/api/referring-doctors/commission', {
          method: 'PUT',
          body: { name, commission_type, commission_value }
        });
        RIS.showToast('تم تحديث عمولة الطبيب المحول', 'success');
        await loadReferringCommissions();
      } catch (err) {
        RIS.showToast(err.message, 'error');
      }
      return;
    }
    const pdfBtn = e.target.closest('button[data-open-ref-stmt]');
    if (pdfBtn) {
      const [from, to] = dateBounds();
      const qs = new URLSearchParams({ kind: 'referring', doctor_name: pdfBtn.dataset.openRefStmt, from, to }).toString();
      window.open('/api/commissions/statement-pdf?' + qs, '_blank', 'noopener');
    }
  });

  byId('stmt_kind')?.addEventListener('change', syncStatementTargetSelect);

  function buildStatementQueryParams() {
    const kind = byId('stmt_kind')?.value || 'performing';
    const target = byId('stmt_target_select')?.value || '';
    const [defFrom, defTo] = dateBounds();
    const from = byId('stmt_from')?.value || defFrom;
    const to = byId('stmt_to')?.value || defTo;
    const params = { kind, from, to };
    if (kind === 'performing') params.provider_id = target;
    else params.doctor_name = target;
    return params;
  }

  byId('commissionStatementForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const params = buildStatementQueryParams();
    if ((params.kind === 'performing' && !params.provider_id) || (params.kind === 'referring' && !params.doctor_name)) {
      RIS.showToast('يرجى اختيار الطبيب / الأخصائي أولاً', 'warning');
      return;
    }
    try {
      const qs = new URLSearchParams(params).toString();
      const st = await RIS.apiFetch('/api/commissions/statement?' + qs);
      const wrap = byId('commissionStatementPreviewWrap');
      const bar = byId('commissionStatementSummaryBar');
      const tbody = byId('commissionStatementBody');
      wrap.classList.remove('hidden');
      bar.innerHTML = `
        <div class="p-3 rounded-xl bg-slate-50 border border-slate-200"><div class="text-[11px] text-slate-500">المستفيد</div><div class="text-xs font-extrabold text-[#0B1F3A] mt-0.5">${esc(st.subject_name)}</div></div>
        <div class="p-3 rounded-xl bg-slate-50 border border-slate-200"><div class="text-[11px] text-slate-500">عدد الحالات</div><div class="text-xs font-extrabold font-mono text-[#0B1F3A] mt-0.5">${Number(st.cases_count || 0)}</div></div>
        <div class="p-3 rounded-xl bg-slate-50 border border-slate-200"><div class="text-[11px] text-slate-500">إجمالي قيمة الخدمات</div><div class="text-xs font-extrabold font-mono text-[#0B1F3A] mt-0.5">${money(st.total_revenue || 0)}</div></div>
        <div class="p-3 rounded-xl bg-teal-50 border border-teal-200"><div class="text-[11px] text-teal-700 font-bold">إجمالي المستحقات بالفترة</div><div class="text-sm font-black font-mono text-teal-900 mt-0.5">${money(st.total_commission || 0)}</div></div>
      `;
      tbody.innerHTML = (st.items || []).map((it) => `
        <tr>
          <td class="py-2 px-3 font-mono">${esc(it.ref_code)}</td>
          <td class="py-2 px-3 font-mono">${esc(it.date)}</td>
          <td class="py-2 px-3 font-bold">${esc(it.patient_name)}</td>
          <td class="py-2 px-3">[${esc(it.modality)}] ${esc(it.service_name)}</td>
          <td class="py-2 px-3 font-mono">${money(it.service_price)}</td>
          <td class="py-2 px-3">${esc(it.rule_label)}</td>
          <td class="py-2 px-3 font-mono font-extrabold text-teal-800">${money(it.commission_amount)}</td>
          <td class="py-2 px-3">${it.settled ? '<span class="text-emerald-700 font-bold">تم الصرف</span>' : '<span class="text-amber-700 font-bold">غير مسوّى</span>'}</td>
        </tr>
      `).join('') || '<tr><td colspan="8" class="py-6 text-center text-slate-400">لا توجد حالات ضمن الفترة المختارة.</td></tr>';
    } catch (err) {
      RIS.showToast(err.message, 'error');
    }
  });

  byId('exportCommissionStatementPdfBtn')?.addEventListener('click', () => {
    const params = buildStatementQueryParams();
    if ((params.kind === 'performing' && !params.provider_id) || (params.kind === 'referring' && !params.doctor_name)) {
      RIS.showToast('يرجى اختيار الطبيب / الأخصائي أولاً لتصدير PDF', 'warning');
      return;
    }
    const qs = new URLSearchParams(params).toString();
    window.open('/api/commissions/statement-pdf?' + qs, '_blank', 'noopener');
  });

  async function loadAdminBackups() {
    const badge = byId('autoBackupStatusBadge');
    const listEl = byId('storedAutoBackupsList');
    if (!badge || !listEl) return;
    try {
      const data = await RIS.apiFetch('/api/admin/backups');
      if (typeof document === 'undefined' || !document || !byId('autoBackupStatusBadge')) return;
      const statusText = data.auto_backup_enabled
        ? (data.has_today_backup
          ? `النسخ التلقائي اليومي مفعل — نسخة اليوم (${data.today}) محفوظة بنجاح`
          : `النسخ التلقائي اليومي مفعل — الاحتفاظ بآخر ${data.retention_days} يوماً`)
        : 'النسخ الاحتياطي التلقائي اليومي متوقف من ميزات التشغيل';
      badge.textContent = statusText;
      const items = (data.backups || []).slice(0, 6);
      listEl.innerHTML = items.map((b) => {
        const kb = Math.max(1, Math.round((Number(b.size_bytes) || 0) / 1024));
        return `
          <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200">
            <span class="font-mono text-[11px] text-slate-700 truncate" dir="ltr">${esc(b.filename)} (${kb} KB)</span>
            <a href="/api/admin/backups/${encodeURIComponent(b.filename)}" class="text-[11px] font-bold text-teal-700 hover:underline shrink-0">تحميل</a>
          </div>
        `;
      }).join('');
    } catch (_) {
      badge.textContent = 'النسخ الاحتياطي اليدوي والشامل جاهز';
    }
  }

  byId('runImmediateAutoBackupBtn')?.addEventListener('click', async () => {
    const btn = byId('runImmediateAutoBackupBtn');
    btn.disabled = true;
    try {
      const resp = await RIS.apiFetch('/api/admin/backups/run-now', { method: 'POST', body: {} });
      RIS.showToast(resp.message || 'تم حفظ لقطة احتياطية فورية', 'success');
      await loadAdminBackups();
    } catch (err) {
      RIS.showToast(err.message || 'تعذر حفظ اللقطة الفورية', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  async function bootAdminPage() {
    const user = await RIS.initAuthGuard({ allowedRoles: ['admin'] });
    if (!user) return;
    userState.currentAdminId = user.id;

    const realtime = RIS.subscribeRealtime({
      onSettingsUpdated: (freshSettings) => {
        if (!brandingState.logoFile && !brandingState.letterheadFile) {
          populateBrandingForm(freshSettings);
        }
      },
      onPresetsUpdated: () => {
        loadExamPresets();
      },
      onApprovalNew: (data) => {
        playApprovalAlert();
        brandingEls.approvalsAlert.classList.remove('hidden');
        brandingEls.approvalsAlert.innerHTML = `⏳ تلقى النظام طلب تعديل/إلغاء جديد${data && data.requested_by ? ` من ${RIS.escapeHtml(data.requested_by)}` : ''} — استعرضه في قسم الطلبات المعلقة.`;
        loadApprovals();
      },
      onApprovalResolved: () => {
        loadApprovals();
        loadAuditLogs();
      },
      onStudyCreated: () => { refreshFinancial(); loadDurableFinance(); loadAdminDebtsHub(true); },
      onStudyUpdated: () => { refreshFinancial(); loadDurableFinance(); loadAdminDebtsHub(true); },
      onStudyDeleted: () => { refreshFinancial(); loadDurableFinance(); loadAdminDebtsHub(true); },
      onPhysioUpdated: () => { refreshFinancial(); loadDurableFinance(); loadAdminDebtsHub(true); },
      onFinanceUpdated: () => { refreshFinancial(); loadDurableFinance(); loadAdminDebtsHub(true); },
      onExpenseCreated: () => {
        loadAdminDailyExpenses();
        loadDurableFinance();
        refreshFinancial();
      },
      onExpenseDeleted: () => {
        loadAdminDailyExpenses();
        loadDurableFinance();
        refreshFinancial();
      }
    });

    if (realtime) realtime.addEventListener('finance:updated', () => {
      byId('commissionScope').textContent = 'تغيرت بيانات مالية؛ اضغط تحديث المستحقات لجلب أحدث الأرصدة قبل الصرف.';
      byId('shiftScope').textContent = 'تغيرت بيانات مالية؛ حدّث الورديات قبل التقفيل.';
    });

    switchAdminTab(location.hash ? location.hash.slice(1) : brandingState.activeTab);
    loadBrandingSettings(true);
    loadFeatureTogglesUI();
    loadAdminBackups();
    loadExamPresets();
    loadUsers().then(() => syncStatementTargetSelect());
    loadExpenses();
    loadDebts();
    loadAdminDebtsHub(true);
    loadDurableFinance().then(() => syncStatementTargetSelect());
    loadReferringCommissions();
    loadTemplates();
    loadNetworkInfo();
    loadApprovals();
    loadAuditLogs();
    loadAdminDailyExpenses();
    initPacsAdminSettings();
  }

  async function initPacsAdminSettings() {
    const urlEl = byId('pacsOrthancUrl');
    const orthancEnabledEl = byId('pacsOrthancEnabled');
    const mwlEnabledEl = byId('pacsMwlEnabled');
    const pubEl = byId('pacsOrthancPublicUrl');
    const userEl = byId('pacsOrthancUser');
    const passEl = byId('pacsOrthancPass');
    const mwlEl = byId('pacsMwlDir');
    const aetEl = byId('pacsDefaultAet');
    const tplEl = byId('pacsViewerTemplate');
    const typeEl = byId('pacsViewerType');
    const ohifEl = byId('pacsOhifUrl');
    const watchEl = byId('pacsWatchDir');
    const badgeEl = byId('pacsConfigStatusBadge');
    if (!urlEl) return;

    try {
      const data = await RIS.apiFetch('/api/admin/pacs/config');
      const saved = (data && data.saved) || {};
      const eff = (data && data.effective) || {};
      if (orthancEnabledEl) orthancEnabledEl.checked = Boolean(saved.orthanc_enabled);
      if (mwlEnabledEl) mwlEnabledEl.checked = Boolean(saved.mwl_enabled);
      urlEl.value = saved.orthanc_base_url || eff.orthanc_url || '';
      pubEl.value = eff.orthanc_public_url || '';
      userEl.value = saved.orthanc_username || eff.orthanc_user || '';
      if (eff.orthanc_pass_set && passEl) passEl.placeholder = 'كلمة المرور محفوظة (اتركها فارغة للإبقاء عليها)';
      mwlEl.value = saved.mwl_worklist_dir || eff.orthanc_mwl_dir || '';
      if (aetEl) aetEl.value = saved.dicom_default_aet || 'ORTHANC';
      if (tplEl) tplEl.value = saved.orthanc_viewer_url_template || '/stone-webviewer/index.html?study={studyUid}';
      typeEl.value = eff.pacs_viewer_type || 'ohif';
      ohifEl.value = eff.ohif_viewer_url || '';
      watchEl.value = eff.pacs_watch_dir || '';
    } catch (err) {
      if (badgeEl) badgeEl.textContent = err?.message ? 'تعذر تحميل الإعدادات' : 'غير مفحوص';
    }

    byId('pacsSaveConfigBtn')?.addEventListener('click', async () => {
      try {
        await RIS.apiFetch('/api/admin/pacs/config', {
          method: 'PUT',
          body: {
            orthanc_enabled: Boolean(orthancEnabledEl && orthancEnabledEl.checked),
            mwl_enabled: Boolean(mwlEnabledEl && mwlEnabledEl.checked),
            orthanc_base_url: urlEl.value.trim(),
            orthanc_url: urlEl.value.trim(),
            orthanc_public_url: pubEl.value.trim(),
            orthanc_username: userEl.value.trim(),
            orthanc_user: userEl.value.trim(),
            orthanc_password: passEl.value,
            orthanc_pass: passEl.value,
            mwl_worklist_dir: mwlEl.value.trim(),
            orthanc_mwl_dir: mwlEl.value.trim(),
            dicom_default_aet: aetEl ? aetEl.value.trim() : 'ORTHANC',
            orthanc_viewer_url_template: tplEl ? tplEl.value.trim() : '/stone-webviewer/index.html?study={studyUid}',
            pacs_viewer_type: typeEl.value,
            ohif_viewer_url: ohifEl.value.trim(),
            pacs_watch_dir: watchEl.value.trim()
          }
        });
        RIS.showToast('تم حفظ إعدادات Orthanc PACS والـ Worklist بنجاح.', 'success');
      } catch (err) {
        RIS.showToast(err.message || 'تعذر حفظ إعدادات PACS.', 'error');
      }
    });

    byId('pacsTestConnectionBtn')?.addEventListener('click', async () => {
      if (badgeEl) badgeEl.textContent = 'جاري الفحص...';
      try {
        const res = await RIS.apiFetch('/api/orthanc/test', {
          method: 'POST',
          body: {
            orthanc_base_url: urlEl.value.trim(),
            orthanc_username: userEl.value.trim(),
            orthanc_password: passEl.value
          }
        });
        const ok = Boolean(res && res.connected);
        if (badgeEl) {
          badgeEl.textContent = ok ? `متصل بـ Orthanc ${res.version ? `(${res.version})` : '✓'}` : 'غير متصل / غير مضبوط';
          badgeEl.className = ok
            ? 'px-3 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800'
            : 'px-3 py-1 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800';
        }
        if (ok) RIS.showToast(`تم الاتصال بخادم Orthanc بنجاح (${res.name || 'Orthanc'} ${res.version || ''}).`, 'success');
      } catch (err) {
        if (badgeEl) {
          badgeEl.textContent = 'غير متصل';
          badgeEl.className = 'px-3 py-1 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800';
        }
        RIS.showToast(err.message || 'خادم Orthanc غير متصل حالياً.', 'warning');
      }
    });

    byId('pacsDownloadBundleBtn')?.addEventListener('click', () => {
      window.location.href = '/api/admin/pacs/setup-bundle';
      RIS.showToast('بدأ تحميل حزمة إعداد Orthanc (ZIP)...', 'info', 2500);
    });
  }

  async function loadAdminSmartAlerts() {
    const listEl = byId('smartRadarList');
    const badgeEl = byId('smartRadarCountBadge');
    const periodEl = byId('smartRadarPeriod');
    if (!listEl) return;
    const period = periodEl ? periodEl.value : 'today';
    try {
      const data = await RIS.apiFetch(`/api/admin/smart-alerts?period=${encodeURIComponent(period)}`);
      const total = Number(data && data.total_alerts) || 0;
      if (badgeEl) {
        badgeEl.textContent = total === 0 ? 'لا توجد تنبيهات ✓' : `${total} تنبيه`;
        badgeEl.className = total === 0
          ? 'inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-emerald-100 text-emerald-800'
          : 'inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-rose-100 text-rose-800';
      }
      if (!total) {
        listEl.innerHTML = '<div class="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 text-emerald-800 font-semibold">جميع المؤشرات المالية والتشغيلية سليمة تماماً خلال الفترة المحددة.</div>';
        return;
      }
      const alerts = Array.isArray(data.alerts) ? data.alerts : [];
      listEl.innerHTML = alerts.slice(0, 15).map((a) => {
        const tone = a.severity === 'critical'
          ? 'bg-rose-50 border-rose-300 text-rose-900'
          : a.severity === 'high'
            ? 'bg-amber-50 border-amber-300 text-amber-950'
            : 'bg-slate-50 border-slate-200 text-slate-800';
        const actionBtn = a.patient_code
          ? `<button type="button" data-radar-debt="${RIS.escapeHtml(a.patient_code)}" class="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-[11px] font-bold text-[#0B1F3A] shrink-0">عرض / تحصيل</button>`
          : (a.shift_id
            ? `<button type="button" data-radar-shift="${Number(a.shift_id)}" class="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-[11px] font-bold text-[#0B1F3A] shrink-0">مراجعة الوردية</button>`
            : '');
        return `
          <div class="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border ${tone}">
            <div class="min-w-0">
              <div class="font-bold text-xs">${RIS.escapeHtml(a.title)}</div>
              <div class="text-[11px] opacity-85 mt-0.5">${RIS.escapeHtml(a.detail)}</div>
            </div>
            ${actionBtn}
          </div>
        `;
      }).join('');
    } catch (err) {
      listEl.innerHTML = `<div class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700">${RIS.escapeHtml(err.message || 'تعذر تحميل تنبيهات الرادار الذكي.')}</div>`;
    }
  }

  byId('refreshSmartRadarBtn')?.addEventListener('click', loadAdminSmartAlerts);
  byId('smartRadarPeriod')?.addEventListener('change', loadAdminSmartAlerts);
  byId('smartRadarList')?.addEventListener('click', (ev) => {
    const debtBtn = ev.target.closest('[data-radar-debt]');
    if (debtBtn) {
      const code = debtBtn.getAttribute('data-radar-debt') || '';
      const searchInput = byId('debtSearch');
      if (searchInput) {
        searchInput.value = code;
        searchInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
        byId('debtSearchForm')?.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      }
      return;
    }
    const shiftBtn = ev.target.closest('[data-radar-shift]');
    if (shiftBtn) {
      byId('shiftsBody')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });

  bootAdminPage().then(() => {
    void loadAdminSmartAlerts();
  }).catch(() => {});
})();
